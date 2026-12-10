use itonami_host_session::{
    Actor, Denial, HostSession, NativeProof, NativeProvider, Operation, ProviderClaims,
    SessionBinding, VerifiedPrincipal,
};
use std::collections::HashSet;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};

#[derive(Default)]
struct ProviderState {
    consumed: HashSet<String>,
    revoked: HashSet<String>,
    unavailable: bool,
}

#[derive(Default)]
struct SyntheticProvider {
    state: Arc<Mutex<ProviderState>>,
}

impl NativeProvider for SyntheticProvider {
    fn verify_and_consume(
        &mut self,
        proof: NativeProof<'_>,
        expected: &SessionBinding,
        now: SystemTime,
    ) -> Result<ProviderClaims, Denial> {
        let claims = match proof.as_bytes() {
            b"human" => claims("proof-human", human()),
            b"bot" => claims("proof-bot", bot()),
            _ => return Err(Denial::InvalidProof),
        };
        if &claims.binding != expected {
            return Err(Denial::BindingMismatch);
        }
        if claims.expires_at <= now {
            return Err(Denial::Expired);
        }
        let mut state = self.state.lock().unwrap();
        state.check_live(&claims.proof_id)?;
        if !state.consumed.insert(claims.proof_id.clone()) {
            return Err(Denial::Replay);
        }
        Ok(claims)
    }

    fn check_live(&mut self, proof_id: &str, _: SystemTime) -> Result<(), Denial> {
        self.state.lock().unwrap().check_live(proof_id)
    }
}

impl ProviderState {
    fn check_live(&self, proof_id: &str) -> Result<(), Denial> {
        if self.unavailable {
            return Err(Denial::ProviderUnavailable);
        }
        if self.revoked.contains(proof_id) {
            return Err(Denial::Revoked);
        }
        Ok(())
    }
}

fn at(second: u64) -> SystemTime {
    SystemTime::UNIX_EPOCH + Duration::from_secs(second)
}

fn binding() -> SessionBinding {
    SessionBinding {
        audience: "example.app".into(),
        session_id: "launch-1".into(),
        challenge: "challenge-1".into(),
    }
}

fn human() -> Actor {
    Actor::Human {
        actor_id: "human-1".into(),
    }
}

fn bot() -> Actor {
    Actor::DelegatedBot {
        actor_id: "bot-1".into(),
        bot_profile_id: "profile-1".into(),
        delegation_id: "delegation-1".into(),
    }
}

fn claims(proof_id: &str, actor: Actor) -> ProviderClaims {
    ProviderClaims {
        binding: binding(),
        actor,
        scopes: vec!["object:read".into()],
        expires_at: at(100),
        proof_id: proof_id.into(),
    }
}

fn provider() -> SyntheticProvider {
    SyntheticProvider::default()
}

fn operation() -> Operation {
    Operation {
        name: "get-object".into(),
        binding: "object-store".into(),
        required_scope: "object:read".into(),
        input: b"object-1".to_vec(),
    }
}

fn bind<'a>(
    session: &'a mut HostSession<SyntheticProvider>,
    bytes: &[u8],
) -> Result<&'a VerifiedPrincipal, Denial> {
    session.verify_and_bind(NativeProof::from_native(bytes), at(1))
}

#[test]
fn human_and_delegated_bot_dispatch_with_verified_actor() {
    let mut session = HostSession::new(binding(), Some(provider()));
    for proof in [b"human".as_slice(), b"bot"] {
        bind(&mut session, proof).unwrap();
        let authorization = session.authorize(operation(), at(1), |_, _| true).unwrap();
        session
            .dispatch(authorization, &operation(), at(2), |principal, op| {
                assert_eq!(op.input, b"object-1");
                match principal.actor() {
                    Actor::Human { actor_id } => {
                        assert_eq!(proof, b"human");
                        assert_eq!(actor_id, "human-1");
                    }
                    Actor::DelegatedBot {
                        actor_id,
                        bot_profile_id,
                        delegation_id,
                    } => {
                        assert_eq!(proof, b"bot");
                        assert_eq!(actor_id, "bot-1");
                        assert_eq!(bot_profile_id, "profile-1");
                        assert_eq!(delegation_id, "delegation-1");
                    }
                }
            })
            .unwrap();
    }
}

#[test]
fn rejects_wrong_audience_session_or_challenge() {
    for expected in [
        SessionBinding {
            audience: "other-app".into(),
            ..binding()
        },
        SessionBinding {
            session_id: "other-session".into(),
            ..binding()
        },
        SessionBinding {
            challenge: "other-challenge".into(),
            ..binding()
        },
    ] {
        let mut session = HostSession::new(expected, Some(provider()));
        assert_eq!(
            bind(&mut session, b"human").err(),
            Some(Denial::BindingMismatch)
        );
    }
}

#[test]
fn rejects_unconfigured_provider_and_unverified_principal() {
    let mut session = HostSession::<SyntheticProvider>::new(binding(), None);
    assert_eq!(
        session
            .authorize(operation(), at(1), |_, _| panic!("must not prompt"))
            .err(),
        Some(Denial::MissingActorPrincipal)
    );
    assert_eq!(
        bind(&mut session, b"human").err(),
        Some(Denial::ProviderUnavailable)
    );
}

#[test]
fn expiry_denies_binding_and_dispatch_at_the_boundary() {
    let mut session = HostSession::new(binding(), Some(provider()));
    assert_eq!(
        session
            .verify_and_bind(NativeProof::from_native(b"human"), at(100))
            .err(),
        Some(Denial::Expired)
    );
    bind(&mut session, b"human").unwrap();
    let authorization = session.authorize(operation(), at(99), |_, _| true).unwrap();
    assert_eq!(
        session.dispatch(authorization, &operation(), at(100), |_, _| panic!(
            "must not dispatch"
        )),
        Err(Denial::Expired)
    );
    assert_eq!(
        session
            .authorize(operation(), at(100), |_, _| panic!("must not prompt"))
            .err(),
        Some(Denial::MissingActorPrincipal)
    );
}

#[test]
fn revocation_denies_binding_and_dispatch() {
    let provider = provider();
    let state = Arc::clone(&provider.state);
    state.lock().unwrap().revoked.insert("proof-bot".into());
    let mut session = HostSession::new(binding(), Some(provider));
    assert_eq!(bind(&mut session, b"bot").err(), Some(Denial::Revoked));
    bind(&mut session, b"human").unwrap();
    let authorization = session.authorize(operation(), at(1), |_, _| true).unwrap();
    state.lock().unwrap().revoked.insert("proof-human".into());
    assert_eq!(
        session.dispatch(authorization, &operation(), at(2), |_, _| panic!(
            "must not dispatch"
        )),
        Err(Denial::Revoked)
    );
}

#[test]
fn replay_is_rejected_across_providers_with_shared_consumption_state() {
    let first = provider();
    let second = SyntheticProvider {
        state: Arc::clone(&first.state),
    };
    let mut original = HostSession::new(binding(), Some(first));
    let mut replay = HostSession::new(binding(), Some(second));
    bind(&mut original, b"human").unwrap();
    assert_eq!(bind(&mut original, b"human").err(), Some(Denial::Replay));
    assert_eq!(bind(&mut replay, b"human").err(), Some(Denial::Replay));
}

#[test]
fn invalidation_and_failed_reauthentication_clear_the_principal() {
    for reauthenticate in [false, true] {
        let mut session = HostSession::new(binding(), Some(provider()));
        bind(&mut session, b"human").unwrap();
        let authorization = session.authorize(operation(), at(1), |_, _| true).unwrap();
        if reauthenticate {
            assert_eq!(
                bind(&mut session, b"unknown").err(),
                Some(Denial::InvalidProof)
            );
        } else {
            session.invalidate();
        }
        assert_eq!(
            session.dispatch(authorization, &operation(), at(2), |_, _| panic!(
                "must not dispatch"
            )),
            Err(Denial::MissingActorPrincipal)
        );
    }
}

#[test]
fn switched_principal_cannot_use_a_pending_authorization() {
    let mut session = HostSession::new(binding(), Some(provider()));
    bind(&mut session, b"human").unwrap();
    let authorization = session.authorize(operation(), at(1), |_, _| true).unwrap();
    bind(&mut session, b"bot").unwrap();
    assert_eq!(
        session.dispatch(authorization, &operation(), at(2), |_, _| panic!(
            "must not dispatch"
        )),
        Err(Denial::AuthorizationMismatch)
    );
}

#[test]
fn operation_requires_scope_consent_and_matching_dispatch_inputs() {
    let mut session = HostSession::new(binding(), Some(provider()));
    bind(&mut session, b"human").unwrap();
    assert_eq!(
        session
            .authorize(
                Operation {
                    required_scope: "object:write".into(),
                    ..operation()
                },
                at(1),
                |_, _| panic!("must not prompt")
            )
            .err(),
        Some(Denial::MissingScope)
    );
    assert_eq!(
        session.authorize(operation(), at(1), |_, _| false).err(),
        Some(Denial::ConsentRequired)
    );
    for changed in [
        Operation {
            name: "list-objects".into(),
            ..operation()
        },
        Operation {
            binding: "other-store".into(),
            ..operation()
        },
        Operation {
            input: b"object-2".to_vec(),
            ..operation()
        },
    ] {
        let authorization = session.authorize(operation(), at(1), |_, _| true).unwrap();
        assert_eq!(
            session.dispatch(authorization, &changed, at(2), |_, _| panic!(
                "must not dispatch"
            )),
            Err(Denial::AuthorizationMismatch)
        );
    }
}

#[test]
fn provider_outage_at_dispatch_invalidates_pending_authorizations() {
    let provider = provider();
    let state = Arc::clone(&provider.state);
    let mut session = HostSession::new(binding(), Some(provider));
    bind(&mut session, b"human").unwrap();
    let authorization = session.authorize(operation(), at(1), |_, _| true).unwrap();
    state.lock().unwrap().unavailable = true;
    assert_eq!(
        session.dispatch(authorization, &operation(), at(2), |_, _| panic!(
            "must not dispatch"
        )),
        Err(Denial::ProviderUnavailable)
    );
    state.lock().unwrap().unavailable = false;
    assert_eq!(
        session
            .authorize(operation(), at(3), |_, _| panic!("must not prompt"))
            .err(),
        Some(Denial::MissingActorPrincipal)
    );
}
