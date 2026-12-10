//! Opt-in session state for a trusted Rust host. Keep the provider, expected
//! binding, proofs and authorizations behind the native boundary. The host
//! obtains proofs from its native adapter and resolves declarations, destinations
//! and consent in trusted code before dispatching operations.
//! The host supplies its current time and serializes lifecycle transitions and
//! dispatch through the session's exclusive Rust borrow.

use std::sync::Arc;
use std::time::SystemTime;

/// Opaque proof received by the trusted native adapter.
pub struct NativeProof<'a>(&'a [u8]);

impl<'a> NativeProof<'a> {
    pub fn from_native(bytes: &'a [u8]) -> Self {
        Self(bytes)
    }

    pub fn as_bytes(&self) -> &[u8] {
        self.0
    }
}

/// The host creates its expected binding from its native app identity and
/// launch state. It must allocate a fresh session and challenge for each launch.
#[derive(Clone, PartialEq, Eq)]
pub struct SessionBinding {
    pub audience: String,
    pub session_id: String,
    pub challenge: String,
}

pub enum Actor {
    Human {
        actor_id: String,
    },
    DelegatedBot {
        actor_id: String,
        bot_profile_id: String,
        delegation_id: String,
    },
}

/// Authenticated claims supplied by the configured Rust provider.
pub struct ProviderClaims {
    pub binding: SessionBinding,
    pub actor: Actor,
    pub scopes: Vec<String>,
    pub expires_at: SystemTime,
    pub proof_id: String,
}

/// Implemented by a trusted native adapter. The host selects this provider
/// when constructing the session and keeps it out of guest IPC.
pub trait NativeProvider {
    /// Verify authenticity against configured trust, the expected binding,
    /// validity and current revocation state, and bot registration and delegation.
    /// Atomically consume the proof once across all applicable host sessions.
    fn verify_and_consume(
        &mut self,
        proof: NativeProof<'_>,
        expected: &SessionBinding,
        now: SystemTime,
    ) -> Result<ProviderClaims, Denial>;

    /// Recheck the proof's revocation status, including current bot delegation.
    /// Return an error when status is unavailable or insufficiently fresh.
    fn check_live(&mut self, proof_id: &str, now: SystemTime) -> Result<(), Denial>;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Denial {
    MissingActorPrincipal,
    ProviderUnavailable,
    InvalidProof,
    BindingMismatch,
    Expired,
    Revoked,
    Replay,
    MissingScope,
    ConsentRequired,
    AuthorizationMismatch,
}

/// Created by the Rust session boundary after provider verification and binding.
///
/// ```compile_fail,E0451
/// use itonami_host_session::{Actor, VerifiedPrincipal};
/// use std::time::SystemTime;
///
/// let _ = VerifiedPrincipal {
///     actor: Actor::Human { actor_id: "human-1".into() },
///     scopes: vec!["object:read".into()],
///     expires_at: SystemTime::UNIX_EPOCH,
///     proof_id: "proof-1".into(),
/// };
/// ```
pub struct VerifiedPrincipal {
    actor: Actor,
    scopes: Vec<String>,
    expires_at: SystemTime,
    proof_id: String,
}

impl VerifiedPrincipal {
    pub fn actor(&self) -> &Actor {
        &self.actor
    }
}

/// Native code resolves the operation name, binding and required scope from the
/// declaration and freezes the exact input bytes that would reach the handler.
#[derive(PartialEq, Eq)]
pub struct Operation {
    pub name: String,
    pub binding: String,
    pub required_scope: String,
    pub input: Vec<u8>,
}

/// A native-only authorization. Dropping it cancels it. Taking it by value at
/// dispatch makes each authorization usable at most once.
///
/// ```compile_fail,E0382
/// use itonami_host_session::{Authorization, HostSession, NativeProvider, Operation};
/// use std::time::SystemTime;
///
/// fn reuse<P: NativeProvider>(
///     session: &mut HostSession<P>,
///     grant: Authorization,
///     operation: &Operation,
/// ) {
///     let _ = session.dispatch(grant, operation, SystemTime::now(), |_, _| ());
///     let _ = session.dispatch(grant, operation, SystemTime::now(), |_, _| ());
/// }
/// ```
pub struct Authorization {
    generation: Arc<()>,
    operation: Operation,
}

struct BoundSession {
    generation: Arc<()>,
    principal: VerifiedPrincipal,
}

pub struct HostSession<P> {
    expected: SessionBinding,
    provider: Option<P>,
    bound: Option<BoundSession>,
}

impl<P: NativeProvider> HostSession<P> {
    pub fn new(expected: SessionBinding, provider: Option<P>) -> Self {
        Self {
            expected,
            provider,
            bound: None,
        }
    }

    /// Lock, disconnect or revocation notifications must call this before
    /// the host accepts any more protected operations.
    pub fn invalidate(&mut self) {
        self.bound = None;
    }

    /// Starts a new authenticated generation. Any previous session and its
    /// authorizations are invalidated even if verification fails.
    pub fn verify_and_bind(
        &mut self,
        proof: NativeProof<'_>,
        now: SystemTime,
    ) -> Result<&VerifiedPrincipal, Denial> {
        self.invalidate();
        let claims = self
            .provider
            .as_mut()
            .ok_or(Denial::ProviderUnavailable)?
            .verify_and_consume(proof, &self.expected, now)?;
        if claims.binding != self.expected
            || self.expected.audience.is_empty()
            || self.expected.session_id.is_empty()
            || self.expected.challenge.is_empty()
        {
            return Err(Denial::BindingMismatch);
        }
        if claims.expires_at <= now {
            return Err(Denial::Expired);
        }
        let actor_valid = match &claims.actor {
            Actor::Human { actor_id } => !actor_id.is_empty(),
            Actor::DelegatedBot {
                actor_id,
                bot_profile_id,
                delegation_id,
            } => !actor_id.is_empty() && !bot_profile_id.is_empty() && !delegation_id.is_empty(),
        };
        if !actor_valid || claims.proof_id.is_empty() {
            return Err(Denial::InvalidProof);
        }
        let bound = self.bound.insert(BoundSession {
            generation: Arc::new(()),
            principal: VerifiedPrincipal {
                actor: claims.actor,
                scopes: claims.scopes,
                expires_at: claims.expires_at,
                proof_id: claims.proof_id,
            },
        });
        Ok(&bound.principal)
    }

    /// Obtain consent in trusted UI while holding this session exclusively.
    /// Consent is bound to the current principal and the exact operation shown.
    pub fn authorize(
        &mut self,
        operation: Operation,
        now: SystemTime,
        consent: impl FnOnce(&VerifiedPrincipal, &Operation) -> bool,
    ) -> Result<Authorization, Denial> {
        let bound = self.check_operation(&operation, now)?;
        if !consent(&bound.principal, &operation) {
            return Err(Denial::ConsentRequired);
        }
        Ok(Authorization {
            generation: Arc::clone(&bound.generation),
            operation,
        })
    }

    /// Check the current session and exact authorization immediately before
    /// dispatch. The callback receives the checked principal and frozen input.
    /// Dispatch must happen inside the callback. Deferred execution needs its
    /// own authorization check where the operation actually executes.
    pub fn dispatch<T>(
        &mut self,
        authorization: Authorization,
        operation: &Operation,
        now: SystemTime,
        execute: impl FnOnce(&VerifiedPrincipal, &Operation) -> T,
    ) -> Result<T, Denial> {
        let bound = self.check_operation(operation, now)?;
        if !Arc::ptr_eq(&bound.generation, &authorization.generation)
            || *operation != authorization.operation
        {
            return Err(Denial::AuthorizationMismatch);
        }
        Ok(execute(&bound.principal, &authorization.operation))
    }

    fn check_operation(
        &mut self,
        operation: &Operation,
        now: SystemTime,
    ) -> Result<&BoundSession, Denial> {
        let bound = self.bound.as_ref().ok_or(Denial::MissingActorPrincipal)?;
        let live = if bound.principal.expires_at <= now {
            Err(Denial::Expired)
        } else {
            self.provider
                .as_mut()
                .ok_or(Denial::ProviderUnavailable)
                .and_then(|provider| provider.check_live(&bound.principal.proof_id, now))
        };
        if let Err(denial) = live {
            self.invalidate();
            return Err(denial);
        }
        let bound = self.bound.as_ref().ok_or(Denial::MissingActorPrincipal)?;
        if operation.name.is_empty()
            || operation.binding.is_empty()
            || operation.required_scope.is_empty()
            || !bound.principal.scopes.contains(&operation.required_scope)
        {
            return Err(Denial::MissingScope);
        }
        Ok(bound)
    }
}
