# Itonami OSDK React template

Use this starter from `templates/osdk-react` for an offline review workflow. It
generates a typed action from the local ontology definition using Maker and
the OSDK generator, and exercises the action with the real OSDK React hook
and an in-memory transport. The mock handles the metadata request,
`VALIDATE_ONLY`, and `VALIDATE_AND_EXECUTE`. The preview snapshots the
validated parameters. Cancel discards them, and confirmation consumes the
snapshot once. The mock begins with empty state on each load.

## Build and preview

Use Node 22.18 or later and the pnpm version pinned in `package.json`.

```sh
pnpm install --frozen-lockfile
pnpm run check
pnpm test
pnpm run build
pnpm run preview
```

The built `dist/` is the web and Tauri frontend. Open the URL from the preview
command in a browser supporting native modal dialogs. The preview host serves
local assets. Dependencies are needed for the initial package install. The
generated ontology, SDK and Vite output are reproducible build inputs or
outputs and are excluded from version control.

The build checks the package and source policy before generating the SDK.
Vite also checks the policy and requires a single classic script and a single
stylesheet. The emitted artifact contains the existing verified restricted
runtime and broker, an opaque-origin iframe with `allow-scripts`, and a guest
document pinned by digest and exact script and style hashes. The broker's
operation list is empty. Preserve these defaults when extending the template
until a host-owned operation has separate approval.

Use imports from specific OSDK component subpaths. This default uses the
theme provider with local CSS tokens. The bundle gate checks rendered modules
for viewers and enforces 800 KiB of raw JS, 48 KiB of raw CSS, and 225 KiB of
combined gzip. The build emits exact byte counts and digests in
`dist/template-build.json`.

## Stage the shared Tauri shell

From the template directory, build first and stage into a fresh directory.
The stage command verifies the artifact digests and installs the same
restricted CSP in the shared Tauri v3 shell.

```sh
pnpm run build
pnpm run tauri:stage "/absolute/path/to/new-fixture"
```

Run the template's `node_modules/.bin/tauri build --no-bundle` from the staged
fixture's `app/` directory. The fixture uses the shared host and its existing
versions. The existing Android manifest preparation and APK verification
tools live in the library's `scripts/` directory.

To run from a separate build directory, copy this template and set
`ITONAMI_LIB_ROOT` to the absolute path of the matching library checkout. The
build uses its vendor pins, shell and Git revision. If using a library archive,
also set `ITONAMI_SOURCE_COMMIT` and `ITONAMI_SOURCE_DIRTY` to the provenance
of that archive.
