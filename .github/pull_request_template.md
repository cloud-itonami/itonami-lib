## ELI5
<!-- 2-3 plain-language lines explaining the user/system value and blast radius. -->

## Problem & Linked Issue
- Linear: `AWAI-XXXX` (parent: `AWAI-XXXX`)
- Bot Item: `#XXXX`
- Problem:

## Before / After
- Before:
- After:

## DesignDecision & OSDK Receipt
- `decisionId` / `inputsDigest` / winning option (if applicable):
- `VALIDATE_ONLY` -> `VALIDATE_AND_EXECUTE` receipt digest (if applicable):
- `dataEqualsAuthority: false` / `proposalOnly: true`:

## Testing & Golden Journey
- Static ratchets (`pnpm run ratchets:check && pnpm run ratchets:test`):
- Performance contract (`pnpm run perf:contract && pnpm run perf:contract:test`):
- Typecheck & test suite (`pnpm typecheck && pnpm test`):
- Public repo scan (`node scripts/check-public.ts`):
- Execution plane (`gad` Android OS Cuttlefish VM / headless CLI; no macOS GUI/Keychain/TCC):

## Performance Contract
- N / 10N count delta (N=5 / 10N=50 spaces/items, aligned with `perf-itonami-manimani-ipc-llm` — IPC / Store / LLM / wake-ups / single-write CID mutations):
- Unmeasured items (explicitly list as `unmeasured`; never coerce to `0` or `pass`):

## Risk & Rollback
- Failure modes and remaining risks / known gaps:
- Feature parity table (`templates/parity-table.md`, required for series-app behavior or pin moves):
- Rollback (1 command or revert target PR): `git revert <merge-commit-sha>`
- `requiresOwner`: `false` / `true` (reason):

## Handan Scope
- Linear: `AWAI-XXXX`
- Scope: `codex:AWAI-XXXX`
- Handan `work-cycle` / `routes` readback status:
