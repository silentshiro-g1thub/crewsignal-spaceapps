# Contributing to CrewSignal

Thank you for helping improve CrewSignal. Use synthetic profiles (`SIM-01`, `SIM-SCHEDULE`, `SIM-EMPTY`) and fixtures for all development, screenshots, and verification records. Never commit real personal health data.

## Workspace Setup

CrewSignal uses pnpm workspaces defined in [pnpm-workspace.yaml](pnpm-workspace.yaml) covering `@crewsignal/shared`, `@crewsignal/application`, `@crewsignal/ui`, `@crewsignal/web`, and `@crewsignal/desktop`. Legacy mobile tooling under `mobile/` is excluded from normal onboarding.

```sh
nvm use
pnpm install --frozen-lockfile
pnpm run dev:web
```

Common root commands matching CI:

| Command | What it runs |
| --- | --- |
| `pnpm run dev:web` | Starts the `@crewsignal/web` development server |
| `pnpm run dev:desktop` | Starts the `@crewsignal/desktop` Vite dev server |
| `pnpm run build:web` | Builds the production web bundle (`web/dist`) |
| `pnpm run typecheck` | Type-checks all five workspace packages |
| `pnpm run test` | Runs unit and integration suites across shared, application, web, and desktop |
| `pnpm run test:migrations` | Runs the legacy v0.1/v0.2 migration and interchange suite |
| `pnpm run check` | Runs `typecheck`, `test`, and `node scripts/verify-clean-source.mjs` |
| `pnpm run test:e2e` | Runs the `@crewsignal/web` Playwright end-to-end tests |

## Worked Example: Updating or Adding a Shared Metric

Because `@crewsignal/web` and `@crewsignal/desktop` depend directly on `@crewsignal/shared` through pnpm workspaces, you do **not** run a copy or sync script to share metric definitions. One change in `shared/src/` is picked up automatically by both targets.

Suppose you want to update a unit rule or add a new indicator:

1. **Update the contract in `shared/src/contracts.ts`.**
   Add the new identifier to `MetricIdSchema` (for example, right after `'fatigue'`), and extend any unit enum or observation value schema if the metric introduces a new unit type.
2. **Add the conversion helper in `shared/src/conversions.ts`.**
   Reuse `roundToDecimals` and define the exact named constant (following `GLUCOSE_MMOL_TO_MGDL_FACTOR`, `FLUID_OZ_TO_ML`, and `LB_TO_KG`). Throw a `RangeError` for non-finite or out-of-domain inputs.
3. **Register metadata and validation in `shared/src/metrics.ts`.**
   Add the entry to `METRIC_DEFINITIONS` (typed as `Record<MetricId, MetricDefinition>`, so TypeScript flags missing entries immediately) and place its ID in `METRIC_ORDER`.
4. **Update guidance or fixtures only if affected.**
   Keep `shared/src/guidance.ts` rules conservative with noise guards and verified source IDs, and keep frozen legacy readers in `shared/src/migrations/v1.ts` unchanged unless fixing a reader defect.
5. **Verify across every workspace (matching CI):**

```sh
pnpm run typecheck
pnpm run test
pnpm run test:migrations
node scripts/verify-clean-source.mjs
pnpm run check
```

If you also touch UI components in `packages/ui`, `web`, or `desktop`, run `pnpm run build:web` and, when Playwright browsers are installed, `pnpm run test:e2e`.

## Troubleshooting

- **Node or pnpm version mismatch:** Run `nvm use` to switch to Node `24.18.0` from `.nvmrc` (root `engines.node` requires `>=22.22.0`). Ensure `pnpm` `>=10.0.0` (pinned to `12.21.0` in `packageManager`) is active, then run `pnpm install --frozen-lockfile` at the repository root.
- **Rust / Tauri desktop prerequisites:** Building native installers (`pnpm run package:desktop`) requires Rust/Cargo plus platform dependencies: MSVC and WebView2 SDK on Windows, Xcode Command Line Tools on macOS, or WebKitGTK/libappindicator libraries on Ubuntu. Web-only contributors can run `pnpm run check` and `pnpm run build:web` without installing Rust.
- **Playwright browsers missing:** If `pnpm run test:e2e` reports missing browser executables, install them once with `pnpm --filter @crewsignal/web exec playwright install chromium` (or the browser targeted by the test config).
- **Clean-source boundary failures:** `node scripts/verify-clean-source.mjs` enforces package isolation: `shared/src/**` may not import React, DOM, SQL, Node `fs`, or Tauri; `packages/application/src/**` may only depend on `@crewsignal/shared` and standard Web Crypto; `desktop/src/**` may not violate clean-source rules. It also checks for secrets, committed database files, and license hygiene. Fix the offending import instead of bypassing the script.

## Issues, Commits, and Pull Requests

- **Issues:** Use a short title naming the problem or outcome, apply a type label (`bug`, `enhancement`, `documentation`, or `accessibility`) and a priority label, include the inspected revision, reproduction steps, affected components, and separate measured results from pending device checks.
- **Commits:** Follow [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/) with plain-language descriptions (for example, `fix(web): preserve draft unit on reload` or `docs: update migration verification notes`). Do not include private email addresses or AI cleanup notes in commit messages.
- **Pull requests:** Target `main`, link the issue (`Closes #N` or `Refs #N`), describe compatibility or legacy-data impact, and record exact verification results in [EVIDENCE.md](EVIDENCE.md). Clearly distinguish automated harness checks from installed-app and physical-device checks.
