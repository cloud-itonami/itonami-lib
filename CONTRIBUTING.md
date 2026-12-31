# Contributing to `cloud-itonami/itonami-lib`

Thank you for contributing to `@itonami/series-app` (`cloud-itonami/itonami-lib`), the shared library, CLI, on-device Foundry host, and visualization package pinned by commit SHA across the Itonami classification-series repositories.

## 1. Scope & Public Repository Guardrails

- **Owned organizations only**: `kotoba-lang`, `com-junkawasaki`, `cloud-itonami`, and `network-awai`. Zero GFTD or mithril writes (`JUN-1836`).
- **Public repository**: every tracked file is scanned by `scripts/check-public.ts` (run inside `pnpm test` and `.awai/ci.json`). Any secret, internal host, private IP, machine path, or internal tracker URL fails verification.
- Stay focused on one change per PR, branched from current `origin/main`. Never force-push or pass `--admin`.

## 2. Issue Linkage & Pull Request Template

- Link every PR to a **Kotoba Labs** Linear issue using plain identifiers (`AWAI-XXXX`, `KOTOBA-XXXX`, or `JUN-XXXX`) rather than internal tracker URLs. Include the parent issue and Bot Item (`#XXXX`) when applicable.
- Complete all 8 sections of [`.github/pull_request_template.md`](.github/pull_request_template.md), including `## ELI5`, `## Problem & Linked Issue`, `## Before / After`, `## DesignDecision & OSDK Receipt`, `## Testing & Golden Journey`, `## Performance Contract`, `## Risk & Rollback`, and `## Handan Scope`.
- For series-app behavior changes or lib pin moves, include the feature parity table from [`templates/parity-table.md`](templates/parity-table.md) (see `README.md`).
- Use Conventional Commit prefixes (`feat:`, `fix:`, `perf:`, `test:`, `docs:`, `chore:`).

## 3. AI-Assisted Contribution Disclosure

- Disclose AI agent or LLM assistance in the PR description (tool/role, what was drafted vs verified, and which checks remain `"unmeasured"`).
- Deterministic safety gates, static ratchets, and tests remain mandatory regardless of model tier.
- Automated evaluations, digests, and `DesignDecision` scores are proposal-only (`proposalOnly: true`, `grantsAuthority: false`, `dataEqualsAuthority: false`) and never substitute owner consent on `requiresOwner: true` gates.

## 4. Contributor Credit

- Preserve `Co-Authored-By:` trailers when collaborating with humans or automated tooling.
- Maintainers may rework or re-implement submissions cleanly to satisfy security, ontology, public-repo, or ratchet invariants while preserving explicit attribution to the original contributor and linked issue (without exposing private contact data).

## 5. Automation Language & 7 Static Ratchets

- **Zero `.sh` and zero `.mjs` scripts**: write operational, CI, contract, and verification scripts in typed TypeScript (`.mts`/`.ts`) run via `node` and `pnpm`, or Rust in `crates/`.
- Keep new source and script files at or under `800` lines.
- All PRs must pass `scripts/static-ratchets.mts` against the monotonic baseline `contracts/ratchet-baseline.json` (counts may only decrease; reaching `0` promotes a ratchet to `strict-zero`):
  1. `ratchet-zero-sh-mjs` (`zero-sh-mjs`): forbids `.sh` and `.mjs` scripts.
  2. `ratchet-no-broad-find-grep-du` (`AWAI-4545`): forbids direct `find`, `du`, `grep`, `egrep`, and `fgrep` invocations; use scoped `fd`, `rg`, or `git ls-files`.
  3. `ratchet-adr-0093-secrets-pii` (`ADR-0093`): forbids high-confidence token and PEM private-key patterns.
  4. `ratchet-sync-io-and-polling` (`JUN-1876`): freezes sync I/O (`*Sync(`), `setInterval(`, and `Atomics.wait(` in runtime `src/` modules.
  5. `ratchet-max-file-lines` (`DevEx`, limit `800`): pins pre-existing files over 800 lines monotonically and rejects new oversized files or growth.
  6. `ratchet-unapproved-runtime-dep` (`KOTOBA-262`): forbids Hermes dependencies and unapproved runtime dependencies in npm/Cargo/deps.edn/MODULE.bazel manifests.
  7. `ratchet-unmeasured-not-zero` (`AWAI-4687` / `AWAI-18`): forbids coercing unmeasured or telemetry fields to `0` or `"pass"`.

## 6. Secrets, PII, Safety & Execution Plane (`ADR-0093`)

- Never commit secrets, API tokens, private keys, credentials, PII, private/loopback IP literals, internal hostnames, machine home paths, or internal tracker URLs.
- Keep Credential Cards in host/VM keystores only; never expose them in prompts, logs, tests, or PR descriptions.
- Construct synthetic test strings dynamically in `*.test.mts` when testing secret scanners so tracked files remain clean under `scripts/check-public.ts`.
- Never bind, restart, or interfere with port `8788`.
- **Execution plane**: run verification headless or inside **Awai OS (`gad` Android 17 Cuttlefish VM / WebView 157)** (`awai-vm-android`). Do **not** run macOS GUI, Keychain, or TCC verification.
- **Honest measurement (`AWAI-18`)**: leave unverified timings, live Cuttlefish execution, crash rates, and CFR explicitly as `"unmeasured"`.

## 7. Local Verification

CI executes from `.awai/ci.json` on the Awai VM plane (`AWAI-4466`); `.github/workflows/ci.yml` is manual dispatch only. Before opening a PR, run:

```sh
pnpm install --frozen-lockfile
pnpm run ratchets:check
pnpm run ratchets:test
pnpm run perf:contract
pnpm run perf:contract:test
pnpm typecheck
pnpm test
node scripts/check-public.ts
```

When modifying Rust crates under `crates/`, also run `cargo test --workspace --locked`. Report any skipped or unavailable check honestly as `"unmeasured"`.
