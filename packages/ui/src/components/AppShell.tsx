import { useLayoutEffect, type ReactNode } from 'react';
import {
  Activity,
  CalendarCheck,
  Database,
  Lightbulb,
  Lock,
  Moon,
  MoreHorizontal,
  RefreshCw,
  ShieldAlert,
  Sun,
  TrendingUp,
  Unlock,
  X,
} from 'lucide-react';
import type { WorkspaceKind } from '@crewsignal/shared';
import { useCrewSignal, type CrewSignalRoute } from '../context/CrewSignalContext';

interface NavItem {
  id: CrewSignalRoute;
  label: string;
  icon: typeof CalendarCheck;
}

const NAV_ITEMS: readonly NavItem[] = [
  { id: 'today', label: 'Today', icon: CalendarCheck },
  { id: 'check_in', label: 'Check-in', icon: Activity },
  { id: 'trends', label: 'Trends', icon: TrendingUp },
  { id: 'insights', label: 'Insights', icon: Lightbulb },
  { id: 'more', label: 'More', icon: MoreHorizontal },
];

const WORKSPACE_KIND_LABELS: Record<WorkspaceKind, string> = {
  everyday: 'Everyday',
  mission: 'Mission',
  demo: 'Demo',
};

export interface AppShellProps {
  children: ReactNode;
  detailPane?: ReactNode;
}

export function AppShell({ children, detailPane }: AppShellProps) {
  const {
    route,
    setRoute,
    navigate,
    theme,
    toggleTheme,
    workspaces,
    activeWorkspace,
    selectWorkspace,
    storageHealth,
    storagePersistenceBanner,
    stagedUpdateAvailable,
    onApplyUpdate,
    hasUnsavedDraft,
    vaultStatus,
    lockVault,
    toast,
    dismissToast,
    error,
    clearError,
  } = useCrewSignal();

  useLayoutEffect(() => {
    window.scrollTo(0, 0);
    document.getElementById('main-content')?.focus({ preventScroll: true });
  }, [route]);

  const workspaceKind: WorkspaceKind = activeWorkspace?.kind ?? 'everyday';
  const isDurable = storageHealth?.durable === true && !storageHealth.isMemoryOnly;
  const storageLabel = !storageHealth
    ? 'Checking storage'
    : !storageHealth.available
      ? 'Storage unavailable'
      : isDurable
        ? 'On device'
        : 'Temporary memory';
  const storageTone = !storageHealth
    ? ''
    : !storageHealth.available
      ? 'cs-chip--danger'
      : isDurable
        ? 'cs-chip--ok'
        : 'cs-chip--warn';

  const bodyFrameClass = detailPane
    ? 'cs-body-frame cs-body-frame--with-detail'
    : 'cs-body-frame';

  return (
    <div className="cs-shell">
      <a className="cs-skip-link" href="#main-content">
        Skip to main content
      </a>

      <header className="cs-topbar" role="banner">
        <div className="cs-topbar-brand">
          <span className="cs-brand-mark">
            <span className="cs-symbol" aria-hidden="true" />
            <span>CrewSignal</span>
          </span>
        </div>
        <nav className="cs-nav" aria-label="Primary navigation">
          <ul className="cs-nav-list">
            {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
              const isCurrent = route === id;
              return (
                <li key={id} className="cs-nav-item">
                  <button
                    type="button"
                    className="cs-nav-link"
                    aria-current={isCurrent ? 'page' : undefined}
                    onClick={() => setRoute(id)}
                  >
                    <Icon size={20} aria-hidden="true" />
                    <span className="cs-nav-label">{label}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="cs-topbar-controls">
          {workspaces.length <= 1 ? (
            <span
              className={`cs-badge cs-badge--${workspaceKind}`}
              data-testid="active-workspace-badge"
              title={activeWorkspace?.name}
            >
              {WORKSPACE_KIND_LABELS[workspaceKind]}
              {activeWorkspace && activeWorkspace.name !== WORKSPACE_KIND_LABELS[workspaceKind] && (
                <span className="cs-workspace-name">: {activeWorkspace.name}</span>
              )}
            </span>
          ) : (
            <div className="cs-workspace-switcher">
              <label htmlFor="cs-workspace-select" className="cs-sr-only">
                Switch active workspace
              </label>
              <select
                id="cs-workspace-select"
                className="cs-select cs-select--compact"
                value={activeWorkspace?.workspaceId ?? ''}
                onChange={(event) => {
                  const nextId = event.target.value;
                  if (nextId) {
                    void selectWorkspace(nextId);
                  }
                }}
              >
                {workspaces.map((ws) => (
                  <option key={ws.workspaceId} value={ws.workspaceId}>
                    {WORKSPACE_KIND_LABELS[ws.kind]}: {ws.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <button
            type="button"
            className="cs-btn cs-btn--ghost"
            onClick={vaultStatus.unlocked ? lockVault : () => navigate('more', 'settings')}
            aria-label={
              vaultStatus.unlocked ? 'Lock vault and clear session key' : vaultStatus.configured ? 'Vault is locked. Open settings' : 'Vault is off. Open settings'
            }
          >
            {vaultStatus.unlocked ? (
              <Unlock size={16} aria-hidden="true" />
            ) : (
              <Lock size={16} aria-hidden="true" />
            )}
            <span>{vaultStatus.unlocked ? 'Lock vault' : vaultStatus.configured ? 'Locked' : 'Vault off'}</span>
          </button>

          <button
            type="button"
            className="cs-btn cs-btn--ghost"
            onClick={toggleTheme}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          >
            {theme === 'dark' ? (
              <Sun size={16} aria-hidden="true" />
            ) : (
              <Moon size={16} aria-hidden="true" />
            )}
            <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
          </button>
        </div>
      </header>

      <div className="cs-storage" role="region" aria-label="Local storage">
        <span className={`cs-chip ${storageTone}`} title={storageHealth?.message}>
          <Database size={14} aria-hidden="true" />
          <span>{storageLabel}</span>
        </span>
        {storagePersistenceBanner && (
          <div className="cs-storage-warning" role="alert">
            <span className="cs-row">
              <ShieldAlert size={16} aria-hidden="true" />
              <span>{storagePersistenceBanner}</span>
            </span>
          </div>
        )}
      </div>
      <div
        className="cs-toast-region"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {toast ? (
          <div className={`cs-toast cs-toast--${toast.tone}`}>
            <span>{toast.message}</span>
            <button
              type="button"
              className="cs-icon-btn"
              onClick={dismissToast}
              aria-label="Dismiss notification"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        ) : null}
      </div>

      {stagedUpdateAvailable ? (
        hasUnsavedDraft ? (
          <div className="cs-banner cs-banner--warn" role="status">
            <span>
              An app update is ready. Finish or clear your unsaved draft before applying the
              update so no entered readings are lost.
            </span>
          </div>
        ) : (
          <div className="cs-banner cs-banner--info" role="status">
            <span>An app update is ready to apply.</span>
            {onApplyUpdate ? (
              <button type="button" className="cs-btn cs-btn--primary" onClick={onApplyUpdate}>
                <RefreshCw size={16} aria-hidden="true" />
                <span>Apply update</span>
              </button>
            ) : null}
          </div>
        )
      ) : null}

      {error ? (
        <div className="cs-banner cs-banner--danger" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="cs-icon-btn"
            onClick={clearError}
            aria-label="Dismiss error"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      ) : null}

      <div className={bodyFrameClass}>
        <div className="cs-main-wrapper">
          <main id="main-content" tabIndex={-1} className="cs-main">
            {children}
          </main>
        </div>

        {detailPane ? (
          <aside className="cs-detail-pane" aria-label="Details">
            {detailPane}
          </aside>
        ) : null}
      </div>

    </div>
  );
}
