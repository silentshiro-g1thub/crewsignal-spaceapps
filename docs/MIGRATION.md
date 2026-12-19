# CrewSignal Legacy Migration Guide

CrewSignal v1.0.0 separates frozen legacy readers from v1 writers so older Windows and Android data can be inspected, verified, and migrated without mutating the original source.

## Architecture: Frozen Legacy Readers vs v1 Writers

Legacy parsing lives in `shared/src/migrations/v1.ts`. Each reader is strictly read-only and returns normalized intermediate records that never write directly to a live v1 store:

| Legacy Format | Reader Function | Fixture Reference |
| :--- | :--- | :--- |
| v0.1 Windows JSON export | `readLegacyV01Windows` | `shared/fixtures/legacy/v01-windows.json` |
| v0.2 Windows JSON export | `readLegacyV02Windows` | `shared/fixtures/legacy/v02-windows.json` |
| Legacy Windows JSON backup | `readLegacyWindowsBackup` | (JSON backup envelope) |
| Legacy Android JSON backup | `readLegacyAndroidBackup` | `shared/fixtures/legacy/legacy-android-backup.json` |

`detectLegacyFormat` identifies the payload shape and version. Corrupt, partial, truncated, or unknown-version payloads throw a typed `LegacyMigrationError` and abort cleanly without activating a new v1 workspace.

## Windows Legacy Detection and Safe Snapshot

When migrating an existing Windows SQLite installation:

1. **Detect legacy database**: Locate the existing v0.1/v0.2 SQLite database file in the legacy app data directory without opening it in read-write mode.
2. **Create a consistent copy with `VACUUM INTO`**: Snapshot the source database to a temporary staging file using SQLite's `VACUUM INTO '<snapshot-path>'` command (never copy a live WAL database file byte-for-byte while writers may be active, and never alter the original database in place).
3. **Import a JSON export**. Desktop keeps the snapshot for rollback and opens a separate `crewsignal-v1.db`. Use the prior app to export a JSON backup. In More, open Settings & Vault and choose the legacy JSON file. Review the preview before committing. Opening v1 does not automatically import SQLite rows.
4. **Retain original untouched**: Keep the original v0.1/v0.2 database untouched until the user verifies the migrated v1 workspace and confirms rollback safety.

## Preview and Mapping (`previewLegacyMigration`)

Before committing any v1 writes, `previewLegacyMigration(rawPayload)` displays:

- Detected format and legacy schema version.
- Counts of profiles, observations, corrections, schedules, references, notes, and historical insights.
- Personal profiles eligible for mapping.
- Explicit **Demo isolation notice** for any synthetic/demo profile found in the source.
- **Baseline review items** flagged for manual confirmation before locking in v1.
- **Draft recovery separation notice** distinguishing incomplete drafts from full backups.

## Mapping Rules: Personal to Everyday / Mission

- Legacy **Personal** profiles map explicitly by user choice to either an `everyday` workspace (local date + IANA timezone) or a `mission` workspace (mission start UTC + mission day clock).
- Historical clock records, observation revisions/corrections, preferences, schedules, notes, and historical insights preserve provenance links to their source IDs.
- Repeat execution of `executeLegacyMigration(rawPayload, mappingChoices)` with the same source is idempotent and does not duplicate records.

## Demo Isolation

- Legacy demo/sample data maps exclusively to a `kind: "demo"` workspace.
- Demo records are never merged into an `everyday` or `mission` workspace and cannot be selected as a baseline copy source (`planBaselineCopy` rejects Demo sources).

## Baseline Review

- Migrated `PersonalReference` baselines are flagged for review before active comparison resumes.
- Users confirm, adjust, or keep references unlocked while inspecting the migrated observation window.

## Draft Recovery vs Full Backup Restore

CrewSignal keeps two distinct recovery concepts separate:

- **Draft recovery**: Restores an uncommitted, in-progress check-in draft only. It never overwrites committed observations, schedules, references, or audit history.
- **Full backup restore**: Imports a complete `BackupBundle` through `StoragePort.restoreBackup(workspaceId, bundle, mode)` supporting `"merge"` (preserves existing records without duplicating IDs) or `"replace"` (explicitly wipes target workspace records after confirmation before inserting the backup).

## Integrity Verification and Rollback Proof

After `executeLegacyMigration` produces candidate v1 records:

1. **Automated integrity check (`verifyMigrationIntegrity`)**: Verifies record counts (observations, schedules, references, insights), workspace ownership (no cross-workspace foreign IDs), Demo isolation, canonical unit validity, correction chain preservation, and timestamp validity.
2. **All-or-nothing activation**: The new v1 workspace is activated only when `verifyMigrationIntegrity` passes with zero blocking errors.
3. **Rollback proof**: If migration fails or the user chooses to revert, the staging snapshot and any uncommitted v1 workspace are discarded while the original v0.1/v0.2 database and backup file remain unmodified and readable by the prior release.
