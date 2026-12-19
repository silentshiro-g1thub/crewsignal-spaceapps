## Summary

Describe the user-visible problem, resulting behavior, and scope of this change. Include `Closes #N` for completed work or `Refs #N` for partial work.

## Upgrade Rehearsal

Document migration rehearsal results from legacy fixtures before merging schema, storage, or interchange changes.

- [ ] Windows v0.1 SQLite/JSON backup upgrade rehearsed (counts, provenance, and demo isolation verified)
- [ ] Windows v0.2 SQLite/JSON backup upgrade rehearsed (counts, provenance, and demo isolation verified)
- [ ] Android legacy JSON backup upgrade rehearsed (metric units, timestamps, and duplicate prevention verified)
- [ ] Repeat import idempotency verified (no duplicated observations or workspaces)
- [ ] Corrupt or unknown-version payloads fail cleanly without overwriting active storage

Notes and counts:

## UI Captures

Attach screenshots or short recordings for visual or workflow changes across supported breakpoints.

- Desktop (1440x900 or packaged app window):
- Tablet (768x1024):
- Mobile (390x844):

## Verification Results

Separate automated checks from installed-app manual verification. List exact commands, environments, and outcomes.

### Automated checks
- [ ] `pnpm run check` (typecheck, unit tests, and clean-source verification)
- [ ] `pnpm run test:migrations`
- [ ] `pnpm run build:web` and `VITE_DEMO_ONLY=true pnpm run build:web`
- [ ] `cargo test --locked --manifest-path desktop/src-tauri/Cargo.toml`
- [ ] `git --no-pager diff --check`

### Installed-app checks
- [ ] Tested installed/packaged binary (specify OS, architecture, installer type, and version):
- [ ] Offline check-in, workspace switching, and backup/restore verified on target device
- [ ] Evidence entry linked in `docs/EVIDENCE.md` (when applicable)

## Limitations

List known gaps, untested OS targets, deferred issues, or environmental constraints honestly.

## Rollback Plan

Describe how to revert this change safely, including any schema/storage migration compatibility notes and how users recover previous backups if needed.
