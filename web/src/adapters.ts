import type {
  FileOpenOptions,
  FileOpenResult,
  FilePort,
  FileSaveOptions,
  LocalReminderOptions,
  NotificationPermissionState,
  NotificationPort,
  ReminderDeliveryLimits,
} from '@crewsignal/application';

export class BrowserFileAdapter implements FilePort {
  async saveTextFile(opts: FileSaveOptions): Promise<{ saved: boolean; location?: string }> {
    if (typeof document === 'undefined' || typeof URL === 'undefined') {
      return { saved: false };
    }

    const blob = new Blob([opts.content], {
      type: opts.mimeType || 'text/plain;charset=utf-8',
    });
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = opts.suggestedName;
    link.rel = 'noopener';
    link.style.display = 'none';

    document.body.appendChild(link);
    try {
      link.click();
      return { saved: true, location: opts.suggestedName };
    } finally {
      document.body.removeChild(link);
      window.setTimeout(() => {
        URL.revokeObjectURL(objectUrl);
      }, 1_000);
    }
  }

  async openTextFile(opts?: FileOpenOptions): Promise<FileOpenResult | null> {
    if (typeof document === 'undefined') {
      return null;
    }

    return new Promise<FileOpenResult | null>((resolve, reject) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.style.display = 'none';

      const acceptTokens: string[] = [];
      if (opts?.acceptExtensions) {
        for (const ext of opts.acceptExtensions) {
          acceptTokens.push(ext.startsWith('.') ? ext : `.${ext}`);
        }
      }
      if (opts?.acceptMimeTypes) {
        acceptTokens.push(...opts.acceptMimeTypes);
      }
      if (acceptTokens.length > 0) {
        input.accept = acceptTokens.join(',');
      }

      let settled = false;
      const cleanup = () => {
        input.removeEventListener('change', onChange);
        input.removeEventListener('cancel', onCancel);
        if (input.parentNode) {
          input.parentNode.removeChild(input);
        }
      };

      const finish = (result: FileOpenResult | null) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(result);
      };

      const onCancel = () => {
        finish(null);
      };

      const onChange = async () => {
        const file = input.files?.[0];
        if (!file) {
          finish(null);
          return;
        }

        if (opts?.maxBytes !== undefined && file.size > opts.maxBytes) {
          settled = true;
          cleanup();
          reject(
            new Error(
              `Selected file exceeds the maximum allowed size (${opts.maxBytes} bytes).`,
            ),
          );
          return;
        }

        try {
          const content = await file.text();
          finish({
            name: file.name,
            content,
            byteLength: file.size,
          });
        } catch (err) {
          settled = true;
          cleanup();
          reject(err);
        }
      };

      input.addEventListener('change', () => {
        void onChange();
      });
      input.addEventListener('cancel', onCancel);

      document.body.appendChild(input);
      input.click();
    });
  }
}

export class BrowserNotificationAdapter implements NotificationPort {
  async getPermission(): Promise<NotificationPermissionState> {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return 'unsupported';
    }
    return window.Notification.permission;
  }

  async requestPermission(): Promise<NotificationPermissionState> {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return 'unsupported';
    }
    try {
      return await window.Notification.requestPermission();
    } catch {
      return window.Notification.permission;
    }
  }

  async showLocalReminder(
    opts: LocalReminderOptions,
  ): Promise<{ delivered: boolean; reason?: string }> {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return {
        delivered: false,
        reason: 'Browser notifications are not supported in this environment.',
      };
    }

    if (window.Notification.permission !== 'granted') {
      return {
        delivered: false,
        reason: 'Notification permission has not been granted.',
      };
    }

    try {
      new window.Notification(opts.title, {
        body: opts.body,
        tag: opts.id,
      });
      return { delivered: true };
    } catch (err) {
      return {
        delivered: false,
        reason:
          err instanceof Error
            ? err.message
            : 'Browser blocked displaying the notification.',
      };
    }
  }

  getDeliveryLimits(): ReminderDeliveryLimits {
    return {
      supportsBackgroundScheduling: false,
      supportsExactTiming: false,
      requiresAppOpen: true,
      maxScheduledCount: null,
      note: 'Browser notifications only fire while CrewSignal is active and notification permission is granted. Delivery is not guaranteed when the tab or browser is closed.',
    };
  }
}

export interface ServiceWorkerRegistrationHandle {
  applyUpdate: () => void;
  unregister?: () => Promise<boolean>;
}

export function registerAppServiceWorker(
  onUpdateStaged: (applyUpdate: () => void) => void,
): ServiceWorkerRegistrationHandle {
  let waitingWorker: ServiceWorker | null = null;
  let requestedActivation = false;

  const applyUpdate = () => {
    if (!waitingWorker) {
      return;
    }
    requestedActivation = true;
    waitingWorker.postMessage({ type: 'APPLY_STAGED_UPDATE' });
  };

  if (
    typeof window === 'undefined' ||
    !('serviceWorker' in navigator) ||
    !import.meta.env.PROD
  ) {
    return { applyUpdate };
  }

  const baseUrl = import.meta.env.BASE_URL ?? '/';
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const swUrl = `${normalizedBase}sw.js`;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!requestedActivation) {
      return;
    }
    requestedActivation = false;
    window.location.reload();
  });

  const stageWorker = (worker: ServiceWorker | null) => {
    if (!worker) {
      return;
    }
    waitingWorker = worker;
    onUpdateStaged(applyUpdate);
  };

  void navigator.serviceWorker
    .register(swUrl)
    .then((registration) => {
      if (registration.waiting) {
        stageWorker(registration.waiting);
      }

      registration.addEventListener('updatefound', () => {
        const installing = registration.installing;
        if (!installing) {
          return;
        }
        installing.addEventListener('statechange', () => {
          if (
            installing.state === 'installed' &&
            navigator.serviceWorker.controller
          ) {
            stageWorker(registration.waiting ?? installing);
          }
        });
      });
    })
    .catch(() => {
      // Service worker registration is optional; app remains functional without it.
    });

  return { applyUpdate };
}
