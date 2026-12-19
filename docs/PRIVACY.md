# CrewSignal Privacy & Security Model

CrewSignal is local-first by design. Health logs stay on the user's device unless the user explicitly exports a backup or report file.

## Local-First Security Architecture

- **No backend required**: All check-ins, baselines, schedules, guidance evaluations, and reports run locally on device.
- **No telemetry or tracking**: CrewSignal sends zero analytics, crash reports containing user state, or reading data over the network.
- **Explicit data ownership**: Every record is scoped to a single `workspaceId` (`everyday`, `mission`, or `demo`), preventing accidental cross-profile mixing.

## Encryption Vault (`WebCryptoVault`)

Application-layer encryption in `packages/application/src/crypto.ts` uses standard Web Crypto (`globalThis.crypto.subtle`):

- **Cipher**: **AES-256-GCM** authenticated encryption with fresh random initialization vectors per payload.
- **Key derivation**: **PBKDF2-SHA256** with a default of **600,000 iterations** (enforced minimum: **100,000 iterations**) and a random per-vault salt.
- **Plain-JS helpers**: UTF-8 and base64 encoding/decoding require no DOM or Node globals.

### Platform Key Storage

| Platform | Key Handling | Rest Storage |
| :--- | :--- | :--- |
| **Desktop (Tauri 2)** | OS credential store where available, or a protected local keyfile scoped to the user profile with restrictive file permissions | Local SQLite database bridged via `desktop/src-tauri/src/` |
| **Web / PWA** | Passphrase-unlocked **in-memory session key only**. The raw key and passphrase are never written to `localStorage`, `sessionStorage`, `IndexedDB`, or service worker caches. | Browser IndexedDB (`web/src/storage/indexedDb.ts`) |

## Auto-Lock and Key Wipe

- `CryptoPort` tracks inactivity via `autoLockMinutes`, `touchActivity()`, and `checkAutoLock()`.
- When the auto-lock timeout expires or the user locks manually, `wipeSessionKey()` clears the in-memory key reference and requires re-unlocking with the passphrase.
- Web users should lock the vault when stepping away from a shared device.

## Recovery Instructions

Because CrewSignal has no remote server or passphrase escrow:

- A lost passphrase **cannot** be reset by CrewSignal maintainers.
- Users should maintain an up-to-date exported backup stored in a separate safe location (for example, an encrypted removable drive or trusted password manager attachment).
- `formatRecoveryGuidance()` surfaces these instructions inside the vault setup and recovery UI.

## Encrypted Portable Backups

- `sealBackup` encrypts a full `BackupBundle` into an authenticated AES-256-GCM envelope derived from a user-chosen backup passphrase via PBKDF2-SHA256.
- `openBackup` validates integrity before handing data to `StoragePort.restoreBackup`. Any tampering or wrong passphrase fails decryption cleanly without modifying stored workspace records.

## Explicit Deletion

- `StoragePort.wipeWorkspaceData(workspaceId)` explicitly deletes all observations, drafts, skips, schedules, references, audit events, and receipts belonging to that workspace.
- Deleting a `demo` workspace never affects `everyday` or `mission` workspaces.
- On web, deleting the workspace also clears its corresponding IndexedDB records; users who wish to remove browser site data entirely can clear site storage in browser settings.

## Zero Readings in External Surfaces

CrewSignal enforces strict hygiene so health values never leak outside the vault:

- **Logs**: No observation values, notes, or passphrases written to console or diagnostic logs.
- **URLs**: Route paths and query strings contain navigation context only, never metric values, dates, or notes.
- **Notifications**: Local reminder notifications (`NotificationPort.showLocalReminder`) display generic check-in reminders only, never stored values or mood labels.
- **Caches**: The PWA service worker (`web/src/sw.ts`) caches static application assets only, never user data or exported files.
- **Telemetry**: Disabled / absent.

## Report Privacy and Default Exclusions

`buildReportBundle` (`shared/src/interchange.ts`) applies privacy-by-default exclusions whenever preparing a report for sharing:

- **Mood entries**: Excluded by default.
- **Fatigue notes**: Excluded by default (`includeFatigueNotes: false`).
- **Private observation notes**: Excluded by default.
- **Sensitive-field preview**: `previewReportSensitiveFields(observations, options)` shows the exact count and types of sensitive fields that would be included or omitted before the user confirms and exports the report.
