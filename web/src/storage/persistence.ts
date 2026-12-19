export interface StoragePersistenceStatus {
  supported: boolean;
  persisted: boolean;
  usageBytes: number | null;
  quotaBytes: number | null;
  browserClearWarning: string | null;
  recommendEncryptedExport: boolean;
}

const DEFAULT_UNSUPPORTED_WARNING =
  'Browser storage persistence API is unavailable. Stored data may be cleared under storage pressure or when site data is deleted.';

const DEFAULT_BEST_EFFORT_WARNING =
  'Browser storage is best-effort and may be cleared automatically under storage pressure or when site data is wiped. Keep an encrypted backup export.';

function getStorageManager(): StorageManager | null {
  if (typeof navigator === 'undefined') {
    return null;
  }
  return navigator.storage ?? null;
}

export async function getStoragePersistenceStatus(): Promise<StoragePersistenceStatus> {
  const manager = getStorageManager();
  if (!manager) {
    return {
      supported: false,
      persisted: false,
      usageBytes: null,
      quotaBytes: null,
      browserClearWarning: DEFAULT_UNSUPPORTED_WARNING,
      recommendEncryptedExport: true,
    };
  }

  const supported =
    typeof manager.persisted === 'function' || typeof manager.persist === 'function';

  let persisted = false;
  if (typeof manager.persisted === 'function') {
    try {
      persisted = await manager.persisted();
    } catch {
      persisted = false;
    }
  }

  let usageBytes: number | null = null;
  let quotaBytes: number | null = null;
  if (typeof manager.estimate === 'function') {
    try {
      const estimate = await manager.estimate();
      usageBytes = typeof estimate.usage === 'number' ? estimate.usage : null;
      quotaBytes = typeof estimate.quota === 'number' ? estimate.quota : null;
    } catch {
      usageBytes = null;
      quotaBytes = null;
    }
  }

  return {
    supported,
    persisted,
    usageBytes,
    quotaBytes,
    browserClearWarning: !supported
      ? DEFAULT_UNSUPPORTED_WARNING
      : persisted
        ? null
        : DEFAULT_BEST_EFFORT_WARNING,
    recommendEncryptedExport: !persisted,
  };
}

export async function requestPersistentStorage(): Promise<StoragePersistenceStatus> {
  const manager = getStorageManager();
  let granted = false;

  if (manager && typeof manager.persist === 'function') {
    try {
      granted = await manager.persist();
    } catch {
      granted = false;
    }
  }

  const status = await getStoragePersistenceStatus();
  if (granted && !status.persisted) {
    return {
      ...status,
      persisted: true,
      browserClearWarning: null,
      recommendEncryptedExport: false,
    };
  }
  return status;
}
