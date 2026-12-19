# CrewSignal Releasing & Verification Matrix

This document defines target platforms, credential isolation rules, artifact integrity checks, rollback compatibility, and release sign-off criteria for CrewSignal v1.0.0.

## Tested OS and Browser Matrix

### Desktop Installers (Tauri 2)

| OS / Architecture | Package Format | Notes |
| :--- | :--- | :--- |
| Windows 11 x64 | NSIS installer (offline WebView2 bootstrapper bundled) | Must install and launch without active internet access. |
| macOS 14+ (Apple silicon, `arm64`) | Signed and notarized `.dmg` | Hardened runtime enabled; Gatekeeper passes without warnings. |
| macOS 14+ (Intel, `x86_64`) | Signed and notarized `.dmg` | Hardened runtime enabled; Gatekeeper passes without warnings. |
| Ubuntu 22.04 LTS / 24.04 LTS x64 | `.deb` and `.AppImage` | Smoke-test SQLite read/write, native file dialogs, and AppImage launch permissions. |

### Web / PWA Browsers

| Platform | Browser | Key Verification Areas |
| :--- | :--- | :--- |
| iOS / iPadOS | Safari | Responsive reflow (`320px` to Split View), IndexedDB persistence warnings, offline shell launch, add-to-home-screen behavior. |
| Android | Chrome | Touch targets (`>= 44px`), offline service worker updates, file import/export pickers, PWA install prompt. |
| Desktop | Chrome, Edge, Firefox, Safari | 400% zoom reflow, keyboard navigation and focus restoration, forced-colors mode, reduced motion, Web Crypto vault lock/unlock, IndexedDB atomic commits. |

## PR vs Release Credential Isolation

- **Pull request CI**: Runs with zero signing keys, zero notarization credentials, zero store tokens, and zero release write permissions. PR builds produce unsigned test bundles only and verify `scripts/verify-clean-source.mjs`, typechecks, unit tests, and build compilation.
- **Release pipelines**: Trigger only from protected release tags on the default branch (or approved manual release dispatch). Signing certificates, Apple notarization credentials, and Windows code-signing secrets live strictly in protected release environments and are never exposed to forked PRs or printed in build logs.
- **Repository hygiene**: `scripts/verify-clean-source.mjs` blocks committing `.jks`, `.keystore`, `.p12`, `.mobileprovision`, `.cer`, `.key`, `.pem`, `.env`, and private key blocks.

## Artifact Checksums

Every published release artifact ships with a matching SHA-256 checksum recorded in `SHA256SUMS.txt`:

- Generate checksums over the final signed/notarized binaries (after signing completes, never before).
- Publish `SHA256SUMS.txt` alongside installers on the release page.
- Verify downloaded artifacts locally before distribution or rollback testing:
  - Linux/macOS: `shasum -a 256 -c SHA256SUMS.txt` (or `sha256sum -c SHA256SUMS.txt`)
  - Windows PowerShell: `Get-FileHash <artifact> -Algorithm SHA256`

## Rollback Build Compatibility

- Maintain the previous stable signed installer and its SHA-256 checksums until the new release clears post-release verification.
- Legacy v0.1/v0.2 databases are never modified in place during upgrade; desktop retains a `VACUUM INTO` snapshot and imports legacy JSON exports (`docs/MIGRATION.md`).
- If a critical regression appears after release:
  1. Halt staged rollout / mark the affected release pre-release or yanked with a short advisory.
  2. Direct affected users to the previous stable build and note whether their backup (`BackupBundle`) requires merge/restore.
  3. Confirm no schema incompatibility blocks reopening the untouched pre-migration snapshot.

## Release Sign-Off Checklist

- [ ] `node scripts/verify-clean-source.mjs` passes with zero boundary, secret, or forbidden-file violations.
- [ ] Workspace typecheck passes cleanly across `shared`, `packages/application`, `packages/ui`, `web`, and `desktop`.
- [ ] Unit tests pass, including guidance noise guards, source retirement, atomic `commitCheckIn` idempotency, vault encrypt/decrypt/auto-lock, CSV formula escaping, and legacy migration integrity.
- [ ] Desktop installers verified on Windows 11 x64 (offline WebView2), macOS 14+ Apple silicon/Intel (signed & notarized), and Ubuntu 22.04/24.04 (`.deb` and `.AppImage`).
- [ ] Web/PWA verified on iOS/iPadOS Safari, Android Chrome, and desktop Chrome, Edge, Firefox, and Safari.
- [ ] Accessibility spot-check completed: `320px`/400% zoom reflow, `44px` touch targets, keyboard tab/focus restoration, `prefers-reduced-motion`, `forced-colors`, and table/list alternatives for charts and Body Explorer.
- [ ] `docs/EVIDENCE.md` reflects current `GUIDANCE_RULES` (`ruleVersion`, `reviewDate`, heuristic status) and zero em-dashes appear in docs.
- [ ] Final signed artifacts have verified SHA-256 entries in `SHA256SUMS.txt`.
- [ ] Rollback build and checksum remain accessible and verified.
