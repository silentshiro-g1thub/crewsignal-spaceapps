# CrewSignal Architecture

CrewSignal v1.0.0 is structured as an npm workspaces monorepo with strict one-way dependencies. Domain rules, cryptographic helpers, and transaction semantics remain pure and portable across web and desktop shells.

## Workspace Dependency Graph

```text
@crewsignal/shared (shared/)
        |
        v
@crewsignal/application (packages/application/)
        |
        v
@crewsignal/ui (packages/ui/)
     /        \
    v          v
@crewsignal/web   @crewsignal/desktop
   (web/)            (desktop/)
```

- **`@crewsignal/shared` (`shared/`)**: Pure TypeScript and Zod schemas, metric definitions (12 `MetricId` indicators), unit conversions, timing helpers, evidence/guidance rules, interchange serializers, and frozen legacy migration readers (`shared/src/migrations/v1.ts`).
- **`@crewsignal/application` (`packages/application/`)**: Use-case services (`CheckInService`, `WorkspaceService`, `InterchangeService`), port interfaces (`StoragePort`, `CryptoPort`, `ClockPort`, `FilePort`, `NotificationPort`), `WebCryptoVault` (Web Crypto `globalThis.crypto.subtle`), and `InMemoryStorageAdapter` for non-durable tests/demos.
- **`@crewsignal/ui` (`packages/ui/`)**: Shared React UI components, routes, accessible charts, and body explorer consuming `@crewsignal/shared` and `@crewsignal/application` via context-injected ports.
- **`@crewsignal/web` (`web/`)**: Browser/PWA shell wiring IndexedDB storage (`web/src/storage/indexedDb.ts`), persistence guards (`web/src/storage/persistence.ts`), adapters (`web/src/adapters.ts`), and offline service worker (`web/src/sw.ts`).
- **`@crewsignal/desktop` (`desktop/`)**: Tauri 2 shell wiring `desktop/src/bridge/desktopBridge.ts` and `desktop/src/bridge/applicationAdapter.ts` to the Rust SQLite backend (`desktop/src-tauri/src/db.rs`, `storage.rs`, `files.rs`).

## Boundary Rules (`scripts/verify-clean-source.mjs`)

`scripts/verify-clean-source.mjs` runs automated static checks against the repository to enforce architectural isolation and clean packaging:

1. **`shared/src/` forbidden imports**: `react`, `react-dom`, `@tauri-apps/*`, `indexeddb`, `rusqlite`, `better-sqlite3`, and `node:fs`.
2. **`packages/application/src/` forbidden imports**: `react`, `react-dom`, `@tauri-apps/*`, `indexeddb`, `rusqlite`, and `better-sqlite3`. Only `@crewsignal/shared` and standard ES2022 / `globalThis.crypto.subtle` are permitted.
3. **`desktop/src/` vendored-shared guard**: Blocks relative imports to vendored `shared/` copies; code must import `@crewsignal/shared`.
4. **Workspace path hygiene**: Rejects imports referencing parent `docs/` or `plan/` directories outside the source tree.
5. **Secret and local-data hygiene**: Rejects `.jks`, `.keystore`, `.p12`, `.mobileprovision`, `.cer`, `.key`, `.pem`, `.env` (except `.env.example`), local SQLite database files (`.sqlite`, `.sqlite3`, `.db`, `.db-wal`, `.db-shm`, `.db-journal`), personal backups/exports outside allowed fixtures, and known credential patterns (PEM private keys, AWS keys, GitHub/Slack/Google tokens).
6. **Required root files**: Confirms presence of `.gitignore`, `LICENSE`, `CREDITS.md`, `THIRD-PARTY-NOTICES.md`, `README.md`, `shared/package.json`, `shared/src/index.ts`, and `shared/assets/fonts/FONT-MANIFEST.json`.

## Time Basis: Everyday vs Mission

Every `Workspace` carries a `kind` (`"everyday" | "mission" | "demo"`), an IANA `timezone`, and a `clockVersion`. Observations preserve timing metadata suited to their workspace kind:

- **Everyday**: Instant and period readings anchor to `localDate` plus IANA `timezone`, preserving local calendar days across travel and daylight saving transitions.
- **Mission**: Instant and period readings anchor to `missionDay` (derived from `missionStartUtc` and `clockVersion`) plus UTC timestamps (`observedAtUtc` or `startUtc`/`endUtc`), allowing unambiguous longitudinal comparison when crew clocks shift.
- **Demo**: Isolated synthetic sandbox (`kind: "demo"`). Demo data cannot be copied into Everyday or Mission baselines and is visually labeled across every view.

## Atomic `commitCheckIn` Transaction Flow

Check-ins commit through `CheckInService.commitCheckIn` (`packages/application/src/checkins.ts`) using `planCommitCheckIn` validation (`shared/src/transactions.ts`) and `StoragePort.commitCheckIn`.

```text
User submits check-in
        |
        v
planCommitCheckIn validation
  - non-empty (readings.length > 0 || skipped.length > 0)
  - all observation & draft workspaceIds match input.workspaceId
  - expectedRevision matches current draft revision (reject stale edits)
  - skipped entries contain zero numeric values
        |
        v
StoragePort.getOperationReceipt(workspaceId, operationId)
  |-- found --> return existing CommitCheckInReceipt (replayed: true)
  |-- not found --> begin single atomic transaction
                        1. Insert observations
                        2. Insert skipped/unavailable events
                        3. Close/delete referenced draft (if draftId present)
                        4. Append audit events
                        5. Persist CommitCheckInReceipt keyed by operationId
                    commit all or roll back all
        |
        v
Return CommitCheckInReceipt (replayed: false)
```

Key invariants:

- **Idempotency**: Re-submitting the same `operationId` returns the persisted `CommitCheckInReceipt` with `replayed: true` without duplicating observations, skips, or audit records.
- **Durability**: `CheckInService` checks `StorageHealth.durable` and rejects memory-only saves unless the caller explicitly opts into demo/test mode. A failed write never presents as a saved check-in.
- **Interruption recovery**: If the app closes mid-submit, `resolveInterruptedCommit` checks `getOperationReceipt` to reconcile whether the transaction committed before offering retry.

## Storage Adapters

Both durable adapters implement the same `StoragePort` contract (`packages/application/src/ports.ts`).

| Concern | Web (`web/src/storage/indexedDb.ts`) | Desktop (`desktop/src-tauri/src/db.rs`) |
| :--- | :--- | :--- |
| Engine | Browser IndexedDB | Embedded SQLite via Rust (`rusqlite`) |
| Atomicity | Single multi-store `readwrite` transaction | `BEGIN IMMEDIATE` SQLite transaction |
| Durability | Requests `navigator.storage.persist()` via `persistence.ts`; reports `durable` honestly | Local filesystem database with WAL journaling |
| Key/Vault Storage | In-memory passphrase-unlocked key (`WebCryptoVault`); never written to IndexedDB | OS credential store or protected local keyfile bridged through Tauri |
| Isolation | Scoped by `workspaceId` on every object store query and mutation | Scoped by `workspaceId` column and foreign-key checks in SQL queries |
| Export/Import | `FilePort` download/upload dialogs with size bounds | Native OS save/open dialogs via `desktop/src-tauri/src/files.rs` |
