import { useMemo } from "react";
import { SystemClock, WebCryptoVault } from "@crewsignal/application";
import { CrewSignalApp, CrewSignalProvider } from "@crewsignal/ui";
import {
  DesktopFileAdapter,
  DesktopNotificationAdapter,
  DesktopStorageAdapter,
  createDesktopVaultMetadataStore,
} from "./bridge/applicationAdapter";

/**
 * Production desktop entry point executing the shared `@crewsignal/application`
 * and `@crewsignal/ui` workflows through native Tauri SQLite, file, notification,
 * and passphrase-derived encryption adapters.
 */
export function App() {
  const services = useMemo(() => {
    const clock = new SystemClock();
    const metadataStore = createDesktopVaultMetadataStore();
    const crypto = new WebCryptoVault({ clock, metadataStore });
    const storage = new DesktopStorageAdapter({
      cryptoPort: crypto,
      metadataStore,
    });
    const files = new DesktopFileAdapter();
    const notifications = new DesktopNotificationAdapter();
    return { storage, crypto, clock, files, notifications };
  }, []);

  return (
    <CrewSignalProvider
      storage={services.storage}
      crypto={services.crypto}
      clock={services.clock}
      files={services.files}
      notifications={services.notifications}
    >
      <CrewSignalApp />
    </CrewSignalProvider>
  );
}

export default App;
