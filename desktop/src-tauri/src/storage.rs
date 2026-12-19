//! Holds the SQLite database behind a recoverable slot.
//!
//! Startup never panics on storage problems: if the app-data directory cannot be
//! resolved or the database cannot be opened (denied, locked, unreadable), the
//! app still launches with bundled Help and a recovery screen. The original
//! database file is never renamed, deleted or recreated here; `retry` simply
//! tries to open the same path again once access returns.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};

use rusqlite::{params, Connection, OpenFlags};

use crate::db::Database;
use crate::models::{CommandError, LegacySnapshotOutcome, StorageStatus};

pub struct StorageSlot {
    path: Option<PathBuf>,
    db: RwLock<Option<Arc<Database>>>,
    last_error: Mutex<Option<CommandError>>,
}

/// Returns true if `path` is an existing SQLite database created before the v1
/// workspace schema (has `profiles` table but no `workspaces` table).
/// Opens strictly read-only and never modifies the file.
fn is_legacy_pre_v1_db(path: &Path) -> rusqlite::Result<bool> {
    if !path.is_file() {
        return Ok(false);
    }
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='profiles')
         AND NOT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspaces')",
        [],
        |row| row.get(0),
    )
}

impl StorageSlot {
    /// Attempts to open `path`. A `None` path means the app-data directory could
    /// not be resolved; `path_error` then explains why.
    pub fn open(path: Option<PathBuf>, path_error: Option<CommandError>) -> Self {
        let slot = Self {
            path,
            db: RwLock::new(None),
            last_error: Mutex::new(path_error),
        };
        slot.try_open();
        slot
    }

    fn try_open(&self) {
        let Some(path) = self.path.as_ref() else {
            return;
        };
        let separate = path.with_file_name("crewsignal-v1.db");
        let live_path = if separate.exists() {
            &separate
        } else {
            match is_legacy_pre_v1_db(path) {
                Ok(false) => path,
                Ok(true) => {
                    let dest = path.with_file_name("snapshots").join("crewsignal-pre-v1-snapshot.db");
                    let snap = snapshot_sqlite_file_consistent(path, &dest);
                    if !matches!(snap.status.as_str(), "created" | "already_exists") {
                        if let Ok(mut err) = self.last_error.lock() {
                            *err = Some(CommandError::with_detail(
                                "LEGACY_SNAPSHOT_FAILED",
                                "Could not back up the legacy database. Your original file was left untouched.",
                                snap.message.unwrap_or_else(|| "snapshot error".to_string()),
                            ));
                        }
                        return;
                    }
                    &separate
                }
                Err(cause) => {
                    if let Ok(mut err) = self.last_error.lock() {
                        *err = Some(CommandError::with_detail(
                            "STORAGE_UNAVAILABLE",
                            "Could not inspect the existing database. Your original file was left untouched.",
                            cause.to_string(),
                        ));
                    }
                    return;
                }
            }
        };
        match Database::open_file(live_path) {
            Ok(db) => {
                if let Ok(mut guard) = self.db.write() {
                    *guard = Some(Arc::new(db));
                }
                if let Ok(mut err) = self.last_error.lock() {
                    *err = None;
                }
            }
            Err(e) => {
                if let Ok(mut err) = self.last_error.lock() {
                    *err = Some(e);
                }
            }
        }
    }

    /// Returns the open database or a typed `STORAGE_UNAVAILABLE` error that the
    /// frontend routes to its recovery screen.
    pub fn get(&self) -> Result<Arc<Database>, CommandError> {
        if let Ok(guard) = self.db.read() {
            if let Some(db) = guard.as_ref() {
                return Ok(Arc::clone(db));
            }
        }
        let cause = self
            .last_error
            .lock()
            .ok()
            .and_then(|e| e.clone())
            .map(|e| match e.detail {
                Some(d) => format!("{}: {}", e.code, d),
                None => e.code,
            })
            .unwrap_or_else(|| "UNKNOWN".to_string());
        Err(CommandError::with_detail(
            "STORAGE_UNAVAILABLE",
            "Local storage could not be opened. Your saved file was left unchanged.",
            cause,
        ))
    }

    pub fn status(&self) -> StorageStatus {
        let available = self.db.read().map(|g| g.is_some()).unwrap_or(false);
        let err = self.last_error.lock().ok().and_then(|e| e.clone());
        StorageStatus {
            available,
            code: if available { None } else { err.as_ref().map(|e| e.code.clone()) },
            message: if available { None } else { err.as_ref().map(|e| e.message.clone()) },
            detail: if available { None } else { err.and_then(|e| e.detail) },
            db_path: self.get().ok().map(|db| db.db_path_display())
                .or_else(|| self.path.as_ref().map(|p| p.display().to_string())),
        }
    }

    /// Re-attempts opening the same file. Already-open storage is left as is.
    pub fn retry(&self) -> StorageStatus {
        let available = self.db.read().map(|g| g.is_some()).unwrap_or(false);
        if !available {
            self.try_open();
        }
        self.status()
    }
}

/// Checks known legacy Windows database locations under `app_data_dir` without
/// opening, renaming, or modifying any file.
pub fn detect_legacy_windows_db(app_data_dir: &Path) -> Option<PathBuf> {
    let candidates = [
        app_data_dir.join("crewsignal.db"),
        app_data_dir.join("crewsignal-v0.2.db"),
        app_data_dir.join("crewsignal-v0.1.db"),
        app_data_dir.join("legacy").join("crewsignal.db"),
    ];
    candidates.into_iter().find(|p| p.is_file())
}

/// Creates a standalone, consistent SQLite snapshot of `source_path` at `dest_path`
/// using `VACUUM INTO`. Never modifies `source_path` and refuses to overwrite `dest_path`.
pub fn snapshot_sqlite_file_consistent(
    source_path: &Path,
    dest_path: &Path,
) -> LegacySnapshotOutcome {
    let source_display = source_path.display().to_string();
    let dest_display = dest_path.display().to_string();

    if !source_path.is_file() {
        return LegacySnapshotOutcome {
            status: "not_found".to_string(),
            source_path: Some(source_display),
            snapshot_path: None,
            bytes_copied: None,
            message: Some("No legacy database file was found at the expected location.".to_string()),
        };
    }

    if dest_path.exists() {
        return LegacySnapshotOutcome {
            status: "already_exists".to_string(),
            source_path: Some(source_display),
            snapshot_path: Some(dest_display),
            bytes_copied: std::fs::metadata(dest_path).ok().map(|m| m.len()),
            message: Some("Snapshot destination already exists; existing file was left unchanged.".to_string()),
        };
    }

    if let Some(parent) = dest_path.parent() {
        if let Err(err) = std::fs::create_dir_all(parent) {
            return LegacySnapshotOutcome {
                status: "error".to_string(),
                source_path: Some(source_display),
                snapshot_path: Some(dest_display),
                bytes_copied: None,
                message: Some(format!("Could not prepare snapshot directory: {err}")),
            };
        }
    }

    let Some(dest_str) = dest_path.to_str() else {
        return LegacySnapshotOutcome {
            status: "error".to_string(),
            source_path: Some(source_display),
            snapshot_path: Some(dest_display),
            bytes_copied: None,
            message: Some("Snapshot path is not valid UTF-8.".to_string()),
        };
    };

    let conn = match Connection::open_with_flags(source_path, OpenFlags::SQLITE_OPEN_READ_ONLY) {
        Ok(c) => c,
        Err(err) => {
            return LegacySnapshotOutcome {
                status: "error".to_string(),
                source_path: Some(source_display),
                snapshot_path: Some(dest_display),
                bytes_copied: None,
                message: Some(format!("Could not open source database read-only: {err}")),
            };
        }
    };

    if let Err(err) = conn.execute("VACUUM INTO ?1", params![dest_str]) {
        return LegacySnapshotOutcome {
            status: "error".to_string(),
            source_path: Some(source_display),
            snapshot_path: Some(dest_display),
            bytes_copied: None,
            message: Some(format!("Could not create consistent snapshot: {err}")),
        };
    }

    let bytes_copied = std::fs::metadata(dest_path).ok().map(|m| m.len());
    LegacySnapshotOutcome {
        status: "created".to_string(),
        source_path: Some(source_display),
        snapshot_path: Some(dest_display),
        bytes_copied,
        message: Some("Consistent SQLite snapshot created without modifying the source file.".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn legacy_startup_keeps_source_unchanged_across_reopens() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("crewsignal.db");
        Connection::open(&path).unwrap().execute_batch("CREATE TABLE profiles(id TEXT);").unwrap();
        let original = std::fs::read(&path).unwrap();
        for _ in 0..2 {
            let slot = StorageSlot::open(Some(path.clone()), None);
            assert!(slot.status().available);
            assert!(slot.status().db_path.unwrap().ends_with("crewsignal-v1.db"));
            assert!(dir.path().join("snapshots/crewsignal-pre-v1-snapshot.db").is_file());
            assert_eq!(std::fs::read(&path).unwrap(), original);
        }
    }

    #[test]
    fn unreadable_database_leaves_file_untouched_and_reports_unavailable() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("crewsignal.db");
        let garbage = b"this is not a sqlite database, it must survive startup".repeat(64);
        std::fs::write(&path, &garbage).unwrap();

        let slot = StorageSlot::open(Some(path.clone()), None);
        let status = slot.status();
        assert!(!status.available);
        assert!(status.code.is_some());
        let err = slot.get().err().expect("storage must be unavailable");
        assert_eq!(err.code, "STORAGE_UNAVAILABLE");

        // The original file is preserved byte for byte.
        assert_eq!(std::fs::read(&path).unwrap(), garbage);
        // A retry against the same unreadable file stays unavailable and still preserves it.
        assert!(!slot.retry().available);
        assert_eq!(std::fs::read(&path).unwrap(), garbage);
    }

    #[test]
    fn denied_storage_recovers_on_retry_when_access_returns() {
        let dir = tempdir().unwrap();
        // A plain file where the app-data folder should be makes the directory unusable.
        let blocker = dir.path().join("appdata");
        std::fs::write(&blocker, b"blocking file").unwrap();
        let path = blocker.join("crewsignal.db");

        let slot = StorageSlot::open(Some(path.clone()), None);
        assert!(!slot.status().available);
        assert_eq!(slot.get().err().unwrap().code, "STORAGE_UNAVAILABLE");

        // Access returns: the blocking file is gone, so the folder can be created.
        std::fs::remove_file(&blocker).unwrap();
        let status = slot.retry();
        assert!(status.available, "retry should open storage: {status:?}");
        assert!(slot.get().is_ok());
        assert!(path.exists());
    }

    #[test]
    fn missing_app_data_directory_is_reported_without_panicking() {
        let slot = StorageSlot::open(
            None,
            Some(CommandError::new("APP_DATA_DIR_UNAVAILABLE", "No app data directory.")),
        );
        let status = slot.status();
        assert!(!status.available);
        assert_eq!(status.code.as_deref(), Some("APP_DATA_DIR_UNAVAILABLE"));
        assert!(!slot.retry().available);
    }
}
