import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SystemClock, WebCryptoVault } from '@crewsignal/application';
import { CrewSignalApp, CrewSignalProvider } from '@crewsignal/ui';
import { BrowserFileAdapter, BrowserNotificationAdapter, registerAppServiceWorker } from './adapters';
import { DEFAULT_DB_NAME, IndexedDbStorageAdapter } from './storage/indexedDb';
import {
  getStoragePersistenceStatus,
  requestPersistentStorage,
  type StoragePersistenceStatus,
} from './storage/persistence';

const DEMO_DB_NAME = 'crewsignal_demo_v1';
const IS_DEMO_ONLY = import.meta.env.MODE === 'sandbox' || import.meta.env.VITE_DEMO_ONLY === 'true';

function formatStorageBanner(status: StoragePersistenceStatus | null): string | null {
  if (!status) {
    return null;
  }
  if (status.browserClearWarning) {
    return status.browserClearWarning;
  }
  if (status.persisted) {
    return 'Persistent browser storage is enabled on this device.';
  }
  return null;
}

export function App() {
  const [persistenceStatus, setPersistenceStatus] = useState<StoragePersistenceStatus | null>(null);
  const [stagedUpdateReady, setStagedUpdateReady] = useState(false);
  const [hasUnsavedDraft, setHasUnsavedDraft] = useState(false);
  const applyUpdateRef = useRef<(() => void) | null>(null);

  const services = useMemo(() => {
    const clock = new SystemClock();
    let storageRef: IndexedDbStorageAdapter | null = null;
    const crypto = new WebCryptoVault({
      clock,
      metadataStore: {
        load: async () => (storageRef ? storageRef.getVaultMetadata() : null),
        save: async (meta, seal) => {
          if (!storageRef) {
            throw new Error('Storage adapter is not initialized yet.');
          }
          await storageRef.saveVaultMetadata(meta, seal);
        },
        clear: async () => {
          if (!storageRef) return;
          await storageRef.clearVaultMetadata();
        },
      },
    });
    const storage = new IndexedDbStorageAdapter({
      dbName: IS_DEMO_ONLY ? DEMO_DB_NAME : DEFAULT_DB_NAME,
      cryptoPort: crypto,
      nowIso: () => clock.nowIso(),
    });
    storageRef = storage;
    const files = new BrowserFileAdapter();
    const notifications = new BrowserNotificationAdapter();

    return { storage, crypto, clock, files, notifications };
  }, []);

  useEffect(() => {
    let active = true;
    void getStoragePersistenceStatus().then((status) => {
      if (active) {
        setPersistenceStatus(status);
      }
    });

    const handle = registerAppServiceWorker((applyUpdate) => {
      if (!active) {
        return;
      }
      applyUpdateRef.current = applyUpdate;
      setStagedUpdateReady(true);
    });
    applyUpdateRef.current = handle.applyUpdate;

    return () => {
      active = false;
    };
  }, []);

  const handleRequestPersistence = useCallback(async () => {
    const updated = await requestPersistentStorage();
    setPersistenceStatus(updated);
    return updated;
  }, []);

  const handleApplyStagedUpdate = useCallback(() => {
    // Never swap the service worker while an unsaved check-in draft is open.
    if (hasUnsavedDraft || !stagedUpdateReady) {
      return;
    }
    applyUpdateRef.current?.();
  }, [hasUnsavedDraft, stagedUpdateReady]);

  const storageBannerMessage = formatStorageBanner(persistenceStatus);

  return (
    <CrewSignalProvider
      storage={services.storage}
      crypto={services.crypto}
      clock={services.clock}
      files={services.files}
      notifications={services.notifications}
      demoOnly={IS_DEMO_ONLY}
      storagePersistenceBanner={storageBannerMessage ?? undefined}
      stagedUpdateAvailable={stagedUpdateReady && !hasUnsavedDraft}
      onApplyUpdate={handleApplyStagedUpdate}
      onHasUnsavedDraftChange={setHasUnsavedDraft}
    >
      <CrewSignalApp />
    </CrewSignalProvider>
  );
}

export default App;
