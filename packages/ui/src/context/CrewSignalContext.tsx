import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  CheckInService,
  InterchangeService,
  WorkspaceService,
  type ClockPort,
  type CreateWorkspaceInput,
  type CryptoPort,
  type FilePort,
  type NotificationPort,
  type StorageHealth,
  type StoragePort,
  type VaultStatus,
  type WorkspaceBundle,
} from '@crewsignal/application';
import type { MetricId, Workspace } from '@crewsignal/shared';

export type CrewSignalRoute = 'today' | 'check_in' | 'trends' | 'insights' | 'more';

export type CrewSignalTheme = 'dark' | 'light';

export type ToastTone = 'info' | 'ok' | 'warn' | 'danger';

export interface ToastMessage {
  id: number;
  message: string;
  tone: ToastTone;
}

export type DraftValueMap = Record<string, string>;

export interface CrewSignalProviderProps {
  storage: StoragePort;
  crypto: CryptoPort;
  clock: ClockPort;
  files: FilePort;
  notifications: NotificationPort;
  demoOnly?: boolean;
  storagePersistenceBanner?: string;
  stagedUpdateAvailable?: boolean;
  onApplyUpdate?: () => void;
  onHasUnsavedDraftChange?: (hasDraft: boolean) => void;
  initialRoute?: CrewSignalRoute;
  initialTheme?: CrewSignalTheme;
  children: ReactNode;
}

export interface CrewSignalContextValue {
  // Navigation & UI state
  route: CrewSignalRoute;
  setRoute: (route: CrewSignalRoute) => void;
  navigate: (route: CrewSignalRoute, target?: MetricId | 'settings' | 'interchange' | 'reports' | 'body' | 'sources') => void;
  target?: MetricId | 'settings' | 'interchange' | 'reports' | 'body' | 'sources';
  theme: CrewSignalTheme;
  setTheme: (theme: CrewSignalTheme) => void;
  toggleTheme: () => void;
  selectedMetricId: MetricId;
  setSelectedMetricId: (metricId: MetricId) => void;

  // Workspaces & loaded bundle
  workspaces: Workspace[];
  activeWorkspace: Workspace | null;
  bundle: WorkspaceBundle | null;
  selectWorkspace: (workspaceId: string) => Promise<void>;
  refreshWorkspace: (workspaceId?: string) => Promise<void>;
  refreshWorkspaceBundle: (workspaceId?: string) => Promise<void>;
  createWorkspace: (input: CreateWorkspaceInput) => Promise<Workspace>;

  // Preserved draft state (survives route switches, resizes, orientation changes)
  draftValues: DraftValueMap;
  hasUnsavedDraft: boolean;
  setHasUnsavedDraft: (hasDraft: boolean) => void;
  setDraftValue: (key: string, value: string) => void;
  setDraftValues: (values: DraftValueMap) => void;
  clearDraft: () => void;

  // Guidance dismissal state
  dismissedRuleIds: string[];
  dismissRule: (ruleId: string) => void;
  undismissRule: (ruleId: string) => void;

  // Notifications, vault, and storage health
  toast: ToastMessage | null;
  showToast: (message: string, tone?: ToastTone) => void;
  dismissToast: () => void;
  vaultStatus: VaultStatus;
  vaultLockVersion: number;
  refreshVaultStatus: () => void;
  unlockVault: (passphrase: string) => Promise<void>;
  lockVault: () => void;
  storageHealth: StorageHealth | null;

  // Async feedback
  isLoading: boolean;
  error: string | null;
  clearError: () => void;

  // Runtime flags & callbacks
  demoOnly: boolean;
  storagePersistenceBanner?: string;
  stagedUpdateAvailable: boolean;
  onApplyUpdate?: () => void;

  // Injected ports & application services
  storage: StoragePort;
  crypto: CryptoPort;
  clock: ClockPort;
  files: FilePort;
  notifications: NotificationPort;
  checkInService: CheckInService;
  workspaceService: WorkspaceService;
  interchangeService: InterchangeService;
}

const DEFAULT_PROFILE_ID = 'local-default';
const DEFAULT_EVERYDAY_WORKSPACE_ID = 'everyday-default';
const DEFAULT_DEMO_WORKSPACE_ID = 'demo-default';

const CrewSignalContext = createContext<CrewSignalContextValue | null>(null);

function readInitialTheme(fallback: CrewSignalTheme): CrewSignalTheme {
  if (typeof window === 'undefined') return fallback;
  try {
    const stored = window.localStorage.getItem('crewsignal-theme');
    if (stored === 'dark' || stored === 'light') return stored;
  } catch {
    // Ignore storage access errors in restricted environments.
  }
  return fallback;
}

function hasAnyDraftValue(values: DraftValueMap): boolean {
  return Object.values(values).some((val) => val.trim().length > 0);
}

export function CrewSignalProvider({
  storage,
  crypto,
  clock,
  files,
  notifications,
  demoOnly = false,
  storagePersistenceBanner,
  stagedUpdateAvailable = false,
  onApplyUpdate,
  onHasUnsavedDraftChange,
  initialRoute = 'today',
  initialTheme = 'dark',
  children,
}: CrewSignalProviderProps) {
  const checkInService = useMemo(
    () =>
      new CheckInService({
        storage,
        clock,
        allowMemoryOnly: demoOnly,
      }),
    [storage, clock, demoOnly],
  );

  const workspaceService = useMemo(
    () =>
      new WorkspaceService({
        storage,
        clock,
      }),
    [storage, clock],
  );

  const interchangeService = useMemo(
    () =>
      new InterchangeService({
        storage,
        crypto,
        clock,
      }),
    [storage, crypto, clock],
  );

  const [route, setRoute] = useState<CrewSignalRoute>(initialRoute);
  const [theme, setThemeState] = useState<CrewSignalTheme>(() =>
    readInitialTheme(initialTheme),
  );
  const [target, setTarget] = useState<CrewSignalContextValue['target']>();
  const navigate = useCallback<CrewSignalContextValue['navigate']>((next, destination) => {
    setTarget(destination);
    setRoute(next);
  }, []);

  const [selectedMetricId, setSelectedMetricId] = useState<MetricId>('heart_rate');

  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWorkspace, setActiveWorkspace] = useState<Workspace | null>(null);
  const [bundle, setBundle] = useState<WorkspaceBundle | null>(null);

  const [draftValues, setDraftValuesState] = useState<DraftValueMap>({});
  const [manualUnsavedDraft, setManualUnsavedDraft] = useState(false);

  const [dismissedRuleIds, setDismissedRuleIds] = useState<string[]>([]);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastSeqRef = useRef(1);

  const [vaultStatus, setVaultStatus] = useState<VaultStatus>(() => crypto.getStatus());
  const [vaultLockVersion, setVaultLockVersion] = useState<number>(0);
  const [storageHealth, setStorageHealth] = useState<StorageHealth | null>(null);

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const hasUnsavedDraft = manualUnsavedDraft || hasAnyDraftValue(draftValues);

  useEffect(() => {
    onHasUnsavedDraftChange?.(hasUnsavedDraft);
  }, [hasUnsavedDraft, onHasUnsavedDraftChange]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = theme;
    }
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem('crewsignal-theme', theme);
      } catch {
        // Ignore storage access errors in restricted environments.
      }
    }
  }, [theme]);

  const setTheme = useCallback((next: CrewSignalTheme) => {
    setThemeState(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const showToast = useCallback((message: string, tone: ToastTone = 'info') => {
    const id = toastSeqRef.current;
    toastSeqRef.current += 1;
    setToast({ id, message, tone });
  }, []);

  const dismissToast = useCallback(() => {
    setToast(null);
  }, []);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  const refreshVaultStatus = useCallback(() => {
    setVaultStatus(crypto.getStatus());
  }, [crypto]);

  const lockVault = useCallback(() => {
    crypto.lock();
    setVaultStatus(crypto.getStatus());
    setVaultLockVersion((v) => v + 1);
    setBundle(null);
    setDraftValuesState({});
    setManualUnsavedDraft(false);
    setError(null);
    showToast('Vault locked. Session key and in-memory records cleared.', 'info');
  }, [crypto, showToast]);

  // Monitor idle auto-lock and clear sensitive in-memory state when auto-lock triggers.
  useEffect(() => {
    if (!vaultStatus.unlocked) {
      return;
    }
    const timer = window.setInterval(() => {
      if (crypto.checkAutoLock()) {
        setVaultStatus(crypto.getStatus());
        setVaultLockVersion((v) => v + 1);
        setBundle(null);
        setDraftValuesState({});
        setManualUnsavedDraft(false);
        setError(null);
        showToast('Vault auto-locked after inactivity. Records cleared from memory.', 'info');
      }
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [crypto, showToast, vaultStatus.unlocked]);

  const setDraftValue = useCallback((key: string, value: string) => {
    setDraftValuesState((prev) => {
      if (prev[key] === value) return prev;
      return { ...prev, [key]: value };
    });
  }, []);

  const setDraftValues = useCallback((values: DraftValueMap) => {
    setDraftValuesState(values);
  }, []);

  const clearDraft = useCallback(() => {
    setDraftValuesState({});
    setManualUnsavedDraft(false);
  }, []);

  const dismissRule = useCallback((ruleId: string) => {
    setDismissedRuleIds((prev) => (prev.includes(ruleId) ? prev : [...prev, ruleId]));
  }, []);

  const undismissRule = useCallback((ruleId: string) => {
    setDismissedRuleIds((prev) => prev.filter((id) => id !== ruleId));
  }, []);

  const refreshWorkspace = useCallback(
    async (workspaceId?: string) => {
      try {
        const health = await storage.getStatus();
        setStorageHealth(health);

        const list = await workspaceService.listWorkspaces();
        const visibleList = demoOnly ? list.filter((w) => w.kind === 'demo') : list;
        setWorkspaces(visibleList);

        const targetId = workspaceId ?? activeWorkspace?.workspaceId;
        const target =
          (targetId ? visibleList.find((w) => w.workspaceId === targetId) : undefined) ??
          visibleList[0] ??
          null;

        if (!target) {
          setActiveWorkspace(null);
          setBundle(null);
          return;
        }

        const loaded = await storage.loadWorkspaceBundle(target.workspaceId);
        setActiveWorkspace(loaded.workspace);
        setBundle(loaded);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to refresh workspace.';
        setError(message);
      }
    },
    [storage, workspaceService, demoOnly, activeWorkspace?.workspaceId],
  );

  const unlockVault = useCallback(
    async (passphrase: string) => {
      await crypto.unlock(passphrase);
      setError(null);
      setVaultStatus(crypto.getStatus());
      await refreshWorkspace();
      showToast('Vault unlocked.', 'ok');
    },
    [crypto, refreshWorkspace, showToast],
  );

  const selectWorkspace = useCallback(
    async (workspaceId: string) => {
      setIsLoading(true);
      setError(null);
      try {
        const loaded = await storage.loadWorkspaceBundle(workspaceId);
        if (demoOnly && loaded.workspace.kind !== 'demo') {
          throw new Error('This session is isolated to Demo workspaces only.');
        }
        setDraftValuesState({});
        setManualUnsavedDraft(false);
        setActiveWorkspace(loaded.workspace);
        setBundle(loaded);
        showToast(`Switched to ${loaded.workspace.name}.`, 'info');
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to switch workspace.';
        setError(message);
        showToast(message, 'danger');
      } finally {
        setIsLoading(false);
      }
    },
    [storage, demoOnly, showToast],
  );

  const createWorkspace = useCallback(
    async (input: CreateWorkspaceInput): Promise<Workspace> => {
      const created = await workspaceService.createWorkspace(input);
      await refreshWorkspace(created.workspaceId);
      showToast(`Created workspace "${created.name}".`, 'ok');
      return created;
    },
    [workspaceService, refreshWorkspace, showToast],
  );

  // Bootstrap storage health and seed a default workspace on first run (no account required).
  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      setIsLoading(true);
      setError(null);
      try {
        await crypto.hydrateMetadata?.();
        if (cancelled) return;
        setVaultStatus(crypto.getStatus());

        const health = await storage.getStatus();
        if (cancelled) return;
        setStorageHealth(health);

        let existing = await workspaceService.listWorkspaces();
        if (demoOnly) {
          existing = existing.filter((w) => w.kind === 'demo');
        }

        let initialWorkspace = existing[0] ?? null;

        if (!initialWorkspace) {
          const defaultKind = demoOnly ? 'demo' : 'everyday';
          const defaultId = demoOnly
            ? DEFAULT_DEMO_WORKSPACE_ID
            : DEFAULT_EVERYDAY_WORKSPACE_ID;
          const defaultName = demoOnly ? 'Demo Sandbox' : 'Everyday Health';

          initialWorkspace = await workspaceService.createWorkspace({
            workspaceId: defaultId,
            profileId: DEFAULT_PROFILE_ID,
            kind: defaultKind,
            name: defaultName,
            timezone: clock.localTimezone(),
          });
          existing = [initialWorkspace];
        }

        if (cancelled) return;
        setWorkspaces(existing);
        setActiveWorkspace(initialWorkspace);

        const loaded = await storage.loadWorkspaceBundle(initialWorkspace.workspaceId);
        if (cancelled) return;
        setActiveWorkspace(loaded.workspace);
        setBundle(loaded);
      } catch (err) {
        if (cancelled) return;
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code)
            : '';
        if (code.toLowerCase() === 'encryption_locked') {
          setBundle(null);
          setError('Vault is locked. Open More > Settings to unlock your encrypted records.');
        } else {
          const message =
            err instanceof Error ? err.message : 'Unable to initialize CrewSignal workspace.';
          setError(message);
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, [storage, workspaceService, crypto, clock, demoOnly]);

  const value = useMemo<CrewSignalContextValue>(
    () => ({
      route,
      setRoute: navigate,
      navigate,
      target,
      theme,
      setTheme,
      toggleTheme,
      selectedMetricId,
      setSelectedMetricId,
      workspaces,
      activeWorkspace,
      bundle,
      selectWorkspace,
      refreshWorkspace,
      refreshWorkspaceBundle: refreshWorkspace,
      createWorkspace,
      draftValues,
      hasUnsavedDraft,
      setHasUnsavedDraft: setManualUnsavedDraft,
      setDraftValue,
      setDraftValues,
      clearDraft,
      dismissedRuleIds,
      dismissRule,
      undismissRule,
      toast,
      showToast,
      dismissToast,
      vaultStatus,
      vaultLockVersion,
      refreshVaultStatus,
      unlockVault,
      lockVault,
      storageHealth,
      isLoading,
      error,
      clearError,
      demoOnly,
      storagePersistenceBanner,
      stagedUpdateAvailable,
      onApplyUpdate,
      storage,
      crypto,
      clock,
      files,
      notifications,
      checkInService,
      workspaceService,
      interchangeService,
    }),
    [
      route,
      navigate,
      target,
      theme,
      setTheme,
      toggleTheme,
      selectedMetricId,
      workspaces,
      activeWorkspace,
      bundle,
      selectWorkspace,
      refreshWorkspace,
      createWorkspace,
      draftValues,
      hasUnsavedDraft,
      setDraftValue,
      setDraftValues,
      clearDraft,
      dismissedRuleIds,
      dismissRule,
      undismissRule,
      toast,
      showToast,
      dismissToast,
      vaultStatus,
      vaultLockVersion,
      refreshVaultStatus,
      unlockVault,
      lockVault,
      storageHealth,
      isLoading,
      error,
      clearError,
      demoOnly,
      storagePersistenceBanner,
      stagedUpdateAvailable,
      onApplyUpdate,
      storage,
      crypto,
      clock,
      files,
      notifications,
      checkInService,
      workspaceService,
      interchangeService,
    ],
  );

  return (
    <CrewSignalContext.Provider value={value}>{children}</CrewSignalContext.Provider>
  );
}

export function useCrewSignal(): CrewSignalContextValue {
  const ctx = useContext(CrewSignalContext);
  if (!ctx) {
    throw new Error('useCrewSignal must be used within a CrewSignalProvider.');
  }
  return ctx;
}
