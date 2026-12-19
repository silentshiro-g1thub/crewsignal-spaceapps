import React, { useMemo, useState } from 'react';
import {
  CSV_MAPPABLE_TARGETS,
  CSA_RADIATION_MONITORING,
  CSA_SPACE_EXPERIMENTS,
  EVIDENCE_LIST,
  METRIC_DEFINITIONS,
  METRIC_ORDER,
  NASA_HRP_HAZARDS,
  buildReportBundle,
  getActiveObservations,
  previewCsvMapping,
  previewLegacyMigration,
  previewReportSensitiveFields,
  serializeObservationsToCsv,
  type AppPreferences,
  type CsvConflictChoice,
  type CsvDateOrder,
  type CsvMappingPreview,
  type CsvPossibleDuplicateChoice,
  type CsvReconciliationPreview,
  type CsvUserColumnMapping,
  type LegacyMigrationPreview,
  type MetricId,
  type ProfileConfig,
  type TargetPersonalWorkspaceKind,
  type Workspace,
  type WorkspaceKind,
} from '@crewsignal/shared';

function toProfileConfig(workspace: Workspace, fallbackIso: string): ProfileConfig {
  return {
    profileId: workspace.profileId,
    label: workspace.name,
    alias: null,
    mode: workspace.kind === 'demo' ? 'demo' : 'personal',
    scenarioId: null,
    missionName: workspace.missionName ?? workspace.name,
    missionEpochUtc: workspace.missionStartUtc ?? fallbackIso,
    displayTimezone: workspace.timezone || 'UTC',
    snapshotUtc: null,
    createdAtUtc: workspace.createdAt,
    clockVersion: 1,
    schedules: {
      heart_rate: null,
      blood_pressure: null,
      blood_glucose: null,
      body_temperature: null,
      sleep: null,
      mood: null,
      oxygen_saturation: null,
      respiratory_rate: null,
      fluid_intake: null,
      physical_activity: null,
      body_weight: null,
      fatigue: null,
    },
  };
}

function toAppPreferences(activeProfileId: string, theme: 'dark' | 'light'): AppPreferences {
  return {
    appearance: theme,
    activeProfileId,
    displayUnits: {
      blood_glucose: 'mmol/L',
      body_temperature: 'C',
      fluid_intake: 'ml',
      body_weight: 'kg',
    },
    helpMode: 'unconfigured',
  };
}
import {
  AlertTriangle,
  Archive,
  BookOpen,
  Download,
  FileSpreadsheet,
  Lock,
  Settings,
  ShieldAlert,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react';
import { BodyExplorerPanel } from '../components/BodyExplorerPanel';
import { useCrewSignal } from '../context/CrewSignalContext';

type MoreTabId = 'interchange' | 'reports' | 'sources' | 'body' | 'settings';

const MORE_TABS: Array<{ id: MoreTabId; label: string }> = [
  { id: 'interchange', label: 'Import & export' },
  { id: 'reports', label: 'Reports' },
  { id: 'sources', label: 'Sources' },
  { id: 'body', label: 'Body explorer' },
  { id: 'settings', label: 'Settings & vault' },
];

export const MoreRoute: React.FC = () => {
  const {
    workspaces,
    activeWorkspace,
    bundle,
    vaultStatus,
    crypto,
    files: filePort,
    notifications: notificationPort,
    interchangeService,
    workspaceService,
    storage,
    clock,
    theme,
    setTheme,
    demoOnly,
    refreshWorkspace,
    refreshWorkspaceBundle,
    selectWorkspace: switchWorkspace,
    refreshVaultStatus,
    target,
    navigate,
    setSelectedMetricId,
    unlockVault: contextUnlockVault,
    lockVault,
  } = useCrewSignal();

  const refreshWorkspaces = async () => {
    await refreshWorkspace();
  };

  const unlockVault = async (passphrase: string) => {
    clearFeedback();
    try {
      setVaultPassphrase('');
      await contextUnlockVault(passphrase);
      setNotice('Vault unlocked and workspace records reloaded.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to unlock vault.');
      refreshVaultStatus();
    }
  };

  const activeTab = MORE_TABS.find(tab => tab.id === target)?.id ??
    (vaultStatus.configured && !vaultStatus.unlocked ? 'settings' : 'interchange');
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  React.useEffect(() => {
    if (errorMsg) document.querySelector('.cs-more-route [role="alert"]')?.scrollIntoView({ block: 'center' });
  }, [errorMsg]);

  // Import & export state
  const [csvText, setCsvText] = useState<string>('');
  const [csvPreview, setCsvPreview] = useState<CsvMappingPreview | null>(null);
  const [csvColumnMapping, setCsvColumnMapping] = useState<CsvUserColumnMapping>({});
  const [csvDateOrder, setCsvDateOrder] = useState<CsvDateOrder>('ISO');
  const [csvBatchId, setCsvBatchId] = useState<string>('');
  const [csvRecon, setCsvRecon] = useState<CsvReconciliationPreview | null>(null);
  const [csvConflictChoices, setCsvConflictChoices] = useState<Record<string, CsvConflictChoice>>({});
  const [csvPossibleDupChoices, setCsvPossibleDupChoices] = useState<
    Record<string, CsvPossibleDuplicateChoice>
  >({});
  const [ackCsvExclusions, setAckCsvExclusions] = useState<boolean>(false);
  const [confirmAmbiguousCsv, setConfirmAmbiguousCsv] = useState<boolean>(false);
  const [backupPassphrase, setBackupPassphrase] = useState<string>('');
  const [restoreMode, setRestoreMode] = useState<'merge' | 'replace'>('merge');

  // Reports state (default excludes mood, fatigue notes, private notes)
  const [includeMood, setIncludeMood] = useState<boolean>(false);
  const [includeFatigueNotes, setIncludeFatigueNotes] = useState<boolean>(false);
  const [includeNotes, setIncludeNotes] = useState<boolean>(false);
  const [includeIdentifiers, setIncludeIdentifiers] = useState<boolean>(true);

  // Settings & vault state
  const [newWsName, setNewWsName] = useState<string>('');
  const [newWsKind, setNewWsKind] = useState<WorkspaceKind>('everyday');
  const [newWsMissionStart, setNewWsMissionStart] = useState<string>('');
  const [vaultPassphrase, setVaultPassphrase] = useState<string>('');
  const [autoLockMinutes, setAutoLockMinutes] = useState<number>(
    vaultStatus?.autoLockMinutes ?? 15,
  );
  const [baselineSourceId, setBaselineSourceId] = useState<string>('');
  const [baselinePreviewText, setBaselinePreviewText] = useState<string | null>(null);
  const [migrationRaw, setMigrationRaw] = useState<string>('');
  const [migrationPreview, setMigrationPreview] = useState<LegacyMigrationPreview | null>(null);
  const [migrationMappings, setMigrationMappings] = useState<
    Record<string, TargetPersonalWorkspaceKind>
  >({});

  const isDemoOnly = demoOnly || activeWorkspace?.kind === 'demo';
  const observations = useMemo(
    () => getActiveObservations(bundle?.observations ?? []),
    [bundle?.observations],
  );
  const scheduleDraftByMetric = useMemo(() => {
    const map: Partial<Record<MetricId, { enabled: boolean; intervalHours: number }>> = {};
    for (const sched of bundle?.schedules ?? []) {
      if (sched.metricId) {
        map[sched.metricId] = { enabled: sched.enabled, intervalHours: sched.intervalHours };
      }
    }
    return map;
  }, [bundle?.schedules]);
  const [routineIntervals, setRoutineIntervals] = useState<Partial<Record<MetricId, number>>>({});
  const [quietHoursStart, setQuietHoursStart] = useState(activeWorkspace?.quietHours?.startHHMM ?? '22:00');
  const [quietHoursEnd, setQuietHoursEnd] = useState(activeWorkspace?.quietHours?.endHHMM ?? '07:00');

  const handleToggleRoutine = async (metricId: MetricId, enabled: boolean, intervalHours: number) => {
    clearFeedback();
    if (!activeWorkspace) return;
    if (enabled && (!Number.isInteger(intervalHours) || intervalHours < 1 || intervalHours > 720)) {
      setErrorMsg('Enter a whole number of hours between 1 and 720.');
      return;
    }
    const validHours = enabled ? intervalHours : scheduleDraftByMetric[metricId]?.intervalHours ?? 24;
    try {
      await workspaceService.upsertSchedule(activeWorkspace.workspaceId, {
        metricId,
        enabled,
        intervalHours: validHours,
        configuredAtUtc: clock.nowIso(),
        workspaceId: activeWorkspace.workspaceId,
      });
      await refreshWorkspaceBundle();
      setNotice(
        `${METRIC_DEFINITIONS[metricId].shortLabel} routine ${enabled ? `set to every ${validHours}h` : 'disabled'}.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save routine schedule.');
    }
  };

  const sensitivePreview = useMemo(
    () =>
      previewReportSensitiveFields(observations, {
        includeMood,
        includeNotes,
        includeFatigueNotes,
        includeIdentifiers,
      }),
    [includeFatigueNotes, includeIdentifiers, includeMood, includeNotes, observations],
  );

  const deliveryLimits = useMemo(() => {
    try {
      return notificationPort.getDeliveryLimits();
    } catch {
      return null;
    }
  }, [notificationPort]);

  const clearFeedback = () => {
    setNotice(null);
    setErrorMsg(null);
  };

  const handleCsvUpload = async (file: File | null) => {
    clearFeedback();
    if (!file) return;
    try {
      const text = await file.text();
      setCsvText(text);
      const preview = previewCsvMapping(text, {
        defaultTimezone: activeWorkspace?.timezone ?? clock.localTimezone(),
        existingObservations: observations,
        profileId: activeWorkspace?.profileId,
      });
      setCsvPreview(preview);
      setCsvDateOrder(preview.dateOrder === 'ambiguous' ? 'ISO' : preview.dateOrder);
      const initialMapping: CsvUserColumnMapping = {};
      if (preview.format !== 'crewsignal-template') {
        for (const col of preview.detectedColumns) {
          initialMapping[col.columnIndex] = col.recognized ? col.mappedField : 'ignore';
        }
      }
      setCsvColumnMapping(initialMapping);
      setCsvRecon(null);
      setCsvConflictChoices({});
      setCsvPossibleDupChoices({});
      setAckCsvExclusions(false);
      setConfirmAmbiguousCsv(false);
      setCsvBatchId(`csv_${Date.now()}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to inspect CSV.');
    }
  };

  const handlePreviewReconciliation = async () => {
    clearFeedback();
    if (!activeWorkspace || !csvText || !csvPreview) return;
    try {
      const batchId = csvBatchId || `csv_${Date.now()}`;
      setCsvBatchId(batchId);
      const useUserMapping =
        csvPreview.format !== 'crewsignal-template' || Object.keys(csvColumnMapping).length > 0;
      const recon = await interchangeService.previewCsvImport({
        workspaceId: activeWorkspace.workspaceId,
        csvText,
        importBatchId: batchId,
        ...(useUserMapping ? { columnMapping: csvColumnMapping, dateOrder: csvDateOrder } : {}),
      });
      setCsvRecon(recon);
      setCsvConflictChoices({});
      setCsvPossibleDupChoices({});
      setAckCsvExclusions(false);
      if (!recon.validHeader) {
        setErrorMsg(recon.headerError ?? 'CSV column mapping did not produce a valid header.');
      } else {
        setNotice(`Reconciled rows: ${recon.summaryLine}`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to reconcile CSV rows.');
    }
  };

  const handleCommitCsv = async () => {
    clearFeedback();
    if (!activeWorkspace || !csvText || !csvPreview) return;
    if (isDemoOnly) {
      setErrorMsg('Imports are disabled in Demo workspaces.');
      return;
    }
    if (csvPreview.requiresConfirmation && !confirmAmbiguousCsv) {
      setErrorMsg('Confirm the ambiguous mapping warning before importing.');
      return;
    }
    try {
      const batchId = csvBatchId || `csv_${Date.now()}`;
      const useUserMapping =
        csvPreview.format !== 'crewsignal-template' || Object.keys(csvColumnMapping).length > 0;
      const recon =
        csvRecon ??
        (await interchangeService.previewCsvImport({
          workspaceId: activeWorkspace.workspaceId,
          csvText,
          importBatchId: batchId,
          ...(useUserMapping ? { columnMapping: csvColumnMapping, dateOrder: csvDateOrder } : {}),
        }));
      setCsvRecon(recon);
      const result = await interchangeService.commitCsvImport({
        workspaceId: activeWorkspace.workspaceId,
        preview: recon,
        conflictChoices: csvConflictChoices,
        possibleDuplicateChoices: csvPossibleDupChoices,
        acknowledgedExclusions: ackCsvExclusions,
        confirmedUnusualValues: confirmAmbiguousCsv,
        importBatchId: batchId,
      });
      setNotice(`CSV import committed (${result.inserted} written, ${result.skipped} skipped).`);
      setCsvPreview(null);
      setCsvRecon(null);
      setCsvText('');
      setCsvColumnMapping({});
      setCsvConflictChoices({});
      setCsvPossibleDupChoices({});
      setAckCsvExclusions(false);
      await refreshWorkspaceBundle();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to commit CSV import.');
    }
  };

  const handleExportBackup = async (encrypted: boolean) => {
    clearFeedback();
    if (!activeWorkspace) return;
    if (isDemoOnly) {
      setErrorMsg('Backup export is disabled in Demo workspaces.');
      return;
    }
    if (encrypted && !backupPassphrase.trim()) {
      setErrorMsg('Enter a passphrase to seal an encrypted backup.');
      return;
    }
    try {
      const res = await interchangeService.exportBackup({
        workspaceId: activeWorkspace.workspaceId,
        profile: toProfileConfig(activeWorkspace, clock.nowIso()),
        preferences: toAppPreferences(activeWorkspace.profileId, theme),
        confirmedIncludeAllProfileData: true,
        ...(encrypted ? { passphrase: backupPassphrase } : {}),
      });
      await filePort.saveTextFile({
        suggestedName: encrypted
          ? `crewsignal-backup-${activeWorkspace.workspaceId}.encrypted.json`
          : `crewsignal-backup-${activeWorkspace.workspaceId}.json`,
        content: res.serializedJson,
        mimeType: 'application/json',
        extensions: ['json'],
      });
      setNotice(encrypted ? 'Encrypted backup exported.' : 'Plain JSON backup exported.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Backup export failed.');
    }
  };

  const handleRestoreBackup = async (file: File | null) => {
    clearFeedback();
    if (!file || !activeWorkspace) return;
    if (isDemoOnly) {
      setErrorMsg('Restore is disabled in Demo workspaces.');
      return;
    }
    if (
      restoreMode === 'replace' &&
      !window.confirm(
        `Replace all existing records in "${activeWorkspace.name}" with this backup?`,
      )
    ) {
      return;
    }
    try {
      const rawPayload = await file.text();
      const res = await interchangeService.restoreBackup({
        targetWorkspaceId: activeWorkspace.workspaceId,
        rawPayload,
        mode: restoreMode,
        ...(backupPassphrase.trim() ? { passphrase: backupPassphrase } : {}),
        rejectPersonalInPublicDemo: isDemoOnly,
      });
      const appearance = res.validation.bundle?.preferences.appearance;
      if (restoreMode === 'replace' && (appearance === 'dark' || appearance === 'light')) setTheme(appearance);
      setNotice(`Restored ${res.restoredCount} records into ${activeWorkspace.name} (${restoreMode}).`);
      await refreshWorkspaceBundle();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Backup restore failed.');
    }
  };

  const handleExportReport = async (format: 'json' | 'csv') => {
    clearFeedback();
    if (!activeWorkspace) return;
    try {
      const days = observations.map((o) =>
        o.timing.kind === 'period' ? o.timing.endingMissionDay : o.timing.missionDay,
      );
      const startDay = days.length > 0 ? Math.min(...days) : 0;
      const endDay = days.length > 0 ? Math.max(...days) : 0;
      const report = buildReportBundle({
        profile: toProfileConfig(activeWorkspace, clock.nowIso()),
        observations,
        references: bundle?.references ?? [],
        startDay: Math.max(1, startDay),
        endDay: Math.max(1, endDay),
        includeMood,
        includeNotes,
        includeFatigueNotes,
        generatedAtUtc: clock.nowIso(),
      });

      const content =
        format === 'json'
          ? JSON.stringify(report, null, 2)
          : serializeObservationsToCsv(
              report.observations ?? observations,
              { includeNotes },
            );

      await filePort.saveTextFile({
        suggestedName: `crewsignal-report.${format}`,
        content,
        mimeType: format === 'json' ? 'application/json' : 'text/csv',
        extensions: [format],
      });
      setNotice(`Exported ${format.toUpperCase()} report.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Report export failed.');
    }
  };

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (demoOnly) return;
    if (!newWsName.trim()) {
      setErrorMsg('Enter a workspace name.');
      return;
    }
    try {
      const created = await workspaceService.createWorkspace({
        workspaceId: `ws_${Date.now()}`,
        profileId: activeWorkspace?.profileId ?? 'profile_default',
        kind: newWsKind,
        name: newWsName.trim(),
        timezone: clock.localTimezone(),
        ...(newWsKind === 'mission'
          ? {
              missionName: newWsName.trim(),
              missionStartUtc: newWsMissionStart
                ? new Date(newWsMissionStart).toISOString()
                : clock.nowIso(),
            }
          : {}),
      });
      setNewWsName('');
      await refreshWorkspaces();
      await switchWorkspace(created.workspaceId);
      setNotice(`Created and switched to "${created.name}".`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create workspace.');
    }
  };

  const handlePreviewBaselineCopy = async () => {
    clearFeedback();
    if (!activeWorkspace || !baselineSourceId) return;
    try {
      const preview = await workspaceService.previewBaselineCopy(
        baselineSourceId,
        activeWorkspace.workspaceId,
      );
      setBaselinePreviewText(
        `${preview.references.length} baseline reference(s) available. ${preview.summary}`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Cannot preview baseline copy.');
    }
  };

  const handleCopyBaselineOnce = async () => {
    clearFeedback();
    if (!activeWorkspace || !baselineSourceId) return;
    try {
      const copied = await workspaceService.copyBaselineOnce({
        sourceWorkspaceId: baselineSourceId,
        targetWorkspaceId: activeWorkspace.workspaceId,
      });
      setBaselinePreviewText(null);
      setNotice(`Copied ${copied.length} baseline summary record(s) into this workspace.`);
      await refreshWorkspaceBundle();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Baseline copy failed.');
    }
  };

  const handleRemoveCopiedBaseline = async () => {
    clearFeedback();
    if (!activeWorkspace || !bundle) return;
    const copied = bundle.references.filter((r) => r.baselineCopyProvenance !== undefined);
    if (copied.length === 0) {
      setNotice('No copied baseline references exist in this workspace.');
      return;
    }
    try {
      for (const ref of copied) {
        await workspaceService.removeBaseline(activeWorkspace.workspaceId, ref.referenceId);
      }
      setNotice(`Removed ${copied.length} copied baseline reference(s).`);
      await refreshWorkspaceBundle();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to remove copied baseline.');
    }
  };

  const handleLegacyFile = async (file: File | null) => {
    clearFeedback();
    if (!file) return;
    try {
      const raw = await file.text();
      setMigrationRaw(raw);
      const parsed: unknown = JSON.parse(raw);
      const preview = previewLegacyMigration(parsed);
      setMigrationPreview(preview);
      const defaults: Record<string, TargetPersonalWorkspaceKind> = {};
      for (const prof of preview.personalProfiles ?? []) {
        defaults[prof.profileId] = 'everyday';
      }
      setMigrationMappings(defaults);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Invalid legacy migration file.');
    }
  };

  const handleRunMigration = async () => {
    if (demoOnly) return setErrorMsg('Personal migrations are disabled in the public demo.');
    clearFeedback();
    if (!migrationRaw) return;
    try {
      const parsed: unknown = JSON.parse(migrationRaw);
      const persisted = await interchangeService.persistMigration(parsed, {
        profileMapping: migrationMappings,
      });
      await refreshWorkspace();
      setNotice(
        `Migration saved (${persisted.integrity.ok ? 'verified' : 'warnings'}): ${persisted.workspacesCreated} workspace(s) created (${persisted.workspacesSkipped} skipped), ${persisted.observationsInserted} observation(s) saved (${persisted.observationsSkipped} skipped).`,
      );
      setMigrationPreview(null);
      setMigrationRaw('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Legacy migration failed.');
    }
  };

  const handleWipeWorkspace = async () => {
    clearFeedback();
    if (!activeWorkspace) return;
    const confirmed = window.confirm(
      `Permanently wipe all records in "${activeWorkspace.name}"? This cannot be undone.`,
    );
    if (!confirmed) return;
    try {
      await storage.wipeWorkspaceData(activeWorkspace.workspaceId);
      setNotice(`All records wiped from "${activeWorkspace.name}".`);
      await refreshWorkspaceBundle();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to wipe workspace data.');
    }
  };

  return (
    <section className="cs-route cs-more-route" aria-labelledby="more-heading">
      <header className="cs-route-header cs-card">
        <div>
          <h1 id="more-heading" className="cs-heading-1">
            Tools & settings
          </h1>
          <p className="cs-text-supporting">
            Manage your workspace, move your data and explore the research.
          </p>
        </div>
      </header>

      <div className="cs-tablist" role="tablist" aria-label="More sections">
        {MORE_TABS.map((tab, index) => {
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={'tab-' + tab.id}
              aria-selected={selected}
              aria-controls={selected ? 'tools-panel' : undefined}
              tabIndex={selected ? 0 : -1}
              onKeyDown={(event) => {
                const count = MORE_TABS.length;
                const next = {
                  Home: 0, End: count - 1,
                  ArrowRight: (index + 1) % count,
                  ArrowLeft: (index + count - 1) % count,
                }[event.key];
                if (next === undefined) return;
                event.preventDefault();
                const button = document.getElementById('tab-' + MORE_TABS[next]?.id);
                button?.focus();
                button?.click();
              }}
              className={`cs-btn cs-touch-target ${
                selected ? 'cs-btn-primary' : 'cs-btn-secondary'
              }`}
              onClick={() => {
                clearFeedback();
                navigate('more', tab.id);
              }}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {errorMsg && (
        <div className="cs-alert cs-alert-error" role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      {notice && (
        <div className="cs-alert cs-alert-success" role="status">
          <span>{notice}</span>
        </div>
      )}

      {activeTab === 'interchange' && (
        <div className="cs-stack" role="tabpanel" id="tools-panel" aria-labelledby={'tab-' + activeTab} tabIndex={0}>
          {isDemoOnly && (
            <div className="cs-alert cs-alert-warning" role="status">
              <ShieldAlert size={16} aria-hidden="true" />
              <span>
                Import and export are disabled in Demo workspaces to keep synthetic data isolated.
              </span>
            </div>
          )}

          <section className="cs-card">
            <h2 className="cs-heading-2">
              <FileSpreadsheet size={16} aria-hidden="true" />
              <span>CSV Import</span>
            </h2>
            <label className="cs-field">
              <span className="cs-label">Upload CSV file</span>
              <input
                type="file"
                accept=".csv,text/csv"
                disabled={isDemoOnly}
                onChange={(e) => void handleCsvUpload(e.target.files?.[0] ?? null)}
              />
            </label>

            {csvPreview && (
              <div className="cs-preview-box">
                <p className="cs-text-body">
                  Detected {csvPreview.rowCount} rows, date order:{' '}
                  <strong>{csvPreview.dateOrder}</strong>, timezone:{' '}
                  <strong>{csvPreview.timezonePreview.join(', ')}</strong>, duplicates:{' '}
                  {csvPreview.duplicateCount}, conflicts: {csvPreview.conflictCount}.
                </p>

                {csvPreview.format !== 'crewsignal-template' && (
                  <div className="cs-stack">
                    <label className="cs-field">
                      <span className="cs-label">Date order</span>
                      <select
                        className="cs-input"
                        value={csvDateOrder}
                        onChange={(e) => {
                          setCsvDateOrder(e.target.value as CsvDateOrder);
                          setCsvRecon(null);
                        }}
                      >
                        <option value="ISO">YYYY-MM-DD (ISO)</option>
                        <option value="MDY">MM/DD/YYYY (MDY)</option>
                        <option value="DMY">DD/MM/YYYY (DMY)</option>
                      </select>
                    </label>
                    <div className="cs-stack">
                      <span className="cs-label">Column mapping</span>
                      {csvPreview.detectedColumns.map((col) => (
                        <label key={col.columnIndex} className="cs-inline-fields">
                          <span>{col.rawHeader}</span>
                          <select
                            className="cs-input"
                            aria-label={`Map column ${col.rawHeader}`}
                            value={csvColumnMapping[col.columnIndex] ?? 'ignore'}
                            onChange={(e) => {
                              const nextVal = e.target.value;
                              setCsvColumnMapping((prev) => ({
                                ...prev,
                                [col.columnIndex]: nextVal,
                              }));
                              setCsvRecon(null);
                            }}
                          >
                            {CSV_MAPPABLE_TARGETS.map((target) => (
                              <option key={target} value={target}>
                                {target}
                              </option>
                            ))}
                          </select>
                        </label>
                      ))}
                    </div>
                  </div>
                )}

                <div className="cs-action-row">
                  <button
                    type="button"
                    className="cs-btn cs-btn-secondary cs-touch-target"
                    disabled={isDemoOnly}
                    onClick={() => void handlePreviewReconciliation()}
                  >
                    Preview Reconciled Rows
                  </button>
                </div>

                {csvRecon && (
                  <div className="cs-stack">
                    <p className="cs-text-supporting">{csvRecon.summaryLine}</p>
                    {csvRecon.rows.filter(row => row.classification === 'rejected').map(row => (
                      <p key={row.rowIndex} className="cs-text-supporting">
                        Row {row.rowIndex}: {row.reason}
                      </p>
                    ))}
                    {csvRecon.rows
                      .filter((r) => r.classification === 'conflict')
                      .map((r) => (
                        <div key={`conflict-${r.rowIndex}-${r.observationId}`} className="cs-inline-fields">
                          <span>Conflict: {r.observationId} ({r.metricId})</span>
                          <select
                            className="cs-input"
                            aria-label={`Resolve conflict for ${r.observationId}`}
                            value={csvConflictChoices[r.observationId] ?? ''}
                            onChange={(e) =>
                              setCsvConflictChoices((prev) => ({
                                ...prev,
                                [r.observationId]: e.target.value as CsvConflictChoice,
                              }))
                            }
                          >
                            <option value="">Choose resolution</option>
                            <option value="keep_current">Keep current</option>
                            <option value="use_imported">Use imported</option>
                          </select>
                        </div>
                      ))}
                    {csvRecon.rows
                      .filter((r) => r.classification === 'possible_duplicate')
                      .map((r) => (
                        <div key={`dup-${r.rowIndex}-${r.observationId}`} className="cs-inline-fields">
                          <span>Possible duplicate: {r.observationId} ({r.metricId})</span>
                          <select
                            className="cs-input"
                            aria-label={`Resolve possible duplicate for ${r.observationId}`}
                            value={csvPossibleDupChoices[r.observationId] ?? ''}
                            onChange={(e) =>
                              setCsvPossibleDupChoices((prev) => ({
                                ...prev,
                                [r.observationId]: e.target.value as CsvPossibleDuplicateChoice,
                              }))
                            }
                          >
                            <option value="">Choose resolution</option>
                            <option value="keep_separate">Keep separate</option>
                            <option value="skip">Skip</option>
                          </select>
                        </div>
                      ))}
                    {(csvRecon.counts.duplicate > 0 ||
                      csvRecon.counts.rejected > 0 ||
                      Object.values(csvConflictChoices).includes('keep_current') ||
                      Object.values(csvPossibleDupChoices).includes('skip')) && (
                      <label className="cs-checkbox-row">
                        <input
                          type="checkbox"
                          checked={ackCsvExclusions}
                          onChange={(e) => setAckCsvExclusions(e.target.checked)}
                        />
                        <span>Acknowledge excluded, duplicate, or skipped rows before committing.</span>
                      </label>
                    )}
                  </div>
                )}

                {csvPreview.requiresConfirmation && (
                  <label className="cs-checkbox-row">
                    <input
                      type="checkbox"
                      checked={confirmAmbiguousCsv}
                      onChange={(e) => setConfirmAmbiguousCsv(e.target.checked)}
                    />
                    <span>I reviewed the ambiguous columns/units/date order and confirm import.</span>
                  </label>
                )}
                <button
                  type="button"
                  className="cs-btn cs-btn-primary cs-touch-target"
                  disabled={isDemoOnly}
                  onClick={() => void handleCommitCsv()}
                >
                  <Upload size={14} aria-hidden="true" />
                  <span>Commit CSV Import</span>
                </button>
              </div>
            )}
          </section>

          <section className="cs-card">
            <h2 className="cs-heading-2">
              <Archive size={16} aria-hidden="true" />
              <span>JSON Backup & Restore</span>
            </h2>
            <label className="cs-field">
              <span className="cs-label">Backup passphrase (for encrypted export/restore)</span>
              <input
                type="password"
                className="cs-input"
                disabled={isDemoOnly}
                value={backupPassphrase}
                onChange={(e) => setBackupPassphrase(e.target.value)}
                placeholder="Optional for plain JSON"
              />
            </label>
            <div className="cs-action-row">
              <button
                type="button"
                className="cs-btn cs-btn-primary cs-touch-target"
                disabled={isDemoOnly}
                onClick={() => void handleExportBackup(true)}
              >
                <Lock size={14} aria-hidden="true" />
                <span>Export Encrypted Backup</span>
              </button>
              <button
                type="button"
                className="cs-btn cs-btn-secondary cs-touch-target"
                disabled={isDemoOnly}
                onClick={() => void handleExportBackup(false)}
              >
                <Download size={14} aria-hidden="true" />
                <span>Export Plain JSON</span>
              </button>
            </div>
            <label className="cs-field">
              <span className="cs-label">Restore mode</span>
              <select
                className="cs-input"
                disabled={isDemoOnly}
                value={restoreMode}
                onChange={(e) => setRestoreMode(e.target.value as 'merge' | 'replace')}
              >
                <option value="merge">Merge with existing records</option>
                <option value="replace">Replace workspace records</option>
              </select>
            </label>
            <label className="cs-field">
              <span className="cs-label">Restore backup JSON</span>
              <input
                type="file"
                accept=".json,application/json"
                disabled={isDemoOnly}
                onChange={(e) => void handleRestoreBackup(e.target.files?.[0] ?? null)}
              />
            </label>
          </section>
        </div>
      )}

      {activeTab === 'reports' && (
        <section className="cs-card" role="tabpanel" id="tools-panel" aria-labelledby={'tab-' + activeTab} tabIndex={0}>
          <h2 className="cs-heading-2">Privacy-checked Report Builder</h2>
          <p className="cs-text-supporting">
            Mood readings, fatigue notes, and private notes are excluded by default.
          </p>

          <div className="cs-stack">
            <label className="cs-checkbox-row">
              <input
                type="checkbox"
                checked={includeMood}
                onChange={(e) => setIncludeMood(e.target.checked)}
              />
              <span>Include mood readings ({sensitivePreview.counts.mood})</span>
            </label>
            <label className="cs-checkbox-row">
              <input
                type="checkbox"
                checked={includeFatigueNotes}
                onChange={(e) => setIncludeFatigueNotes(e.target.checked)}
              />
              <span>Include fatigue notes ({sensitivePreview.counts.fatigueNotes})</span>
            </label>
            <label className="cs-checkbox-row">
              <input
                type="checkbox"
                checked={includeNotes}
                onChange={(e) => setIncludeNotes(e.target.checked)}
              />
              <span>Include private notes ({sensitivePreview.counts.privateNotes})</span>
            </label>
            <label className="cs-checkbox-row">
              <input
                type="checkbox"
                checked={includeIdentifiers}
                onChange={(e) => setIncludeIdentifiers(e.target.checked)}
              />
              <span>Include record identifiers ({sensitivePreview.counts.identifiers})</span>
            </label>
          </div>

          <div className="cs-preview-box">
            <h3 className="cs-label">Sensitive field preview ({sensitivePreview.fields.length})</h3>
            {sensitivePreview.fields.length === 0 ? (
              <p className="cs-text-supporting">No sensitive fields found in current workspace.</p>
            ) : (
              <ul className="cs-plain-list">
                {sensitivePreview.fields.slice(0, 12).map((field, idx) => (
                  <li key={`${field.fieldPath}-${idx}`} className="cs-text-supporting">
                    [{field.included ? 'INCLUDED' : 'EXCLUDED'}] {field.summary}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="cs-action-row">
            <button
              type="button"
              className="cs-btn cs-btn-primary cs-touch-target"
              onClick={() => void handleExportReport('json')}
            >
              <Download size={14} aria-hidden="true" />
              <span>Export JSON Report</span>
            </button>
            <button
              type="button"
              className="cs-btn cs-btn-secondary cs-touch-target"
              onClick={() => void handleExportReport('csv')}
            >
              <Download size={14} aria-hidden="true" />
              <span>Export CSV Report</span>
            </button>
          </div>
        </section>
      )}

      {activeTab === 'sources' && (
        <div className="cs-stack" role="tabpanel" id="tools-panel" aria-labelledby={'tab-' + activeTab} tabIndex={0}>
          <section className="cs-card">
            <h2 className="cs-heading-2">
              <BookOpen size={16} aria-hidden="true" />
              <span>Offline Evidence Registry ({EVIDENCE_LIST.length})</span>
            </h2>
            <ul className="cs-obs-list">
              {EVIDENCE_LIST.map((src) => {
                const status = (src as { status?: string }).status ?? 'active';
                return (
                  <li key={src.sourceId} className="cs-obs-row">
                    <div className="cs-badge-row">
                      <strong>{src.shortTitle}</strong>
                      <span
                        className={`cs-badge ${
                          status === 'retired' ? 'cs-badge-warning' : 'cs-badge-accent'
                        }`}
                      >
                        {status}
                      </span>
                    </div>
                    <p className="cs-text-supporting">
                      {src.sourceId} · {src.summaryVersion} · Checked {src.checkedDate}
                    </p>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="cs-card">
            <h2 className="cs-heading-2">NASA HRP Hazards</h2>
            <ul className="cs-obs-list">
              {NASA_HRP_HAZARDS.map((hazard) => (
                <li key={hazard.id} className="cs-obs-row">
                  <strong>{hazard.title}</strong>
                  <p className="cs-text-body">{hazard.summary}</p>
                  <p className="cs-text-supporting">{hazard.crewSignalBoundary}</p>
                </li>
              ))}
            </ul>
          </section>

          <section className="cs-card">
            <h2 className="cs-heading-2">CSA Radiation Monitoring</h2>
            <ul className="cs-obs-list">
              {CSA_RADIATION_MONITORING.map((item) => (
                <li key={item.id} className="cs-obs-row">
                  <strong>{item.title}</strong>
                  <p className="cs-text-body">{item.summary}</p>
                  <p className="cs-text-supporting">{item.crewSignalBoundary}</p>
                </li>
              ))}
            </ul>
          </section>

          <section className="cs-card">
            <h2 className="cs-heading-2">CSA Space Experiments</h2>
            <ul className="cs-obs-list">
              {CSA_SPACE_EXPERIMENTS.map((exp) => (
                <li key={exp.id} className="cs-obs-row">
                  <strong>{exp.title}</strong>
                  <p className="cs-text-body">{exp.summary}</p>
                  <p className="cs-text-supporting">
                    Related indicators: {exp.relatedMetrics.join(', ')}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}

      {activeTab === 'body' && (
        <div role="tabpanel" id="tools-panel" aria-labelledby={'tab-' + activeTab} tabIndex={0}>
          <BodyExplorerPanel observations={observations} onSelectMetric={(metricId) => {
            setSelectedMetricId(metricId);
            navigate('trends');
          }} />
        </div>
      )}

      {activeTab === 'settings' && (
        <div className="cs-stack" role="tabpanel" id="tools-panel" aria-labelledby={'tab-' + activeTab} tabIndex={0}>
          <section className="cs-card">
            <h2 className="cs-heading-2">
              <Settings size={16} aria-hidden="true" />
              <span>Workspaces</span>
            </h2>
            <div className="cs-badge-row">
              {workspaces.map((ws) => (
                <button
                  key={ws.workspaceId}
                  type="button"
                  className={`cs-btn cs-touch-target ${
                    ws.workspaceId === activeWorkspace?.workspaceId
                      ? 'cs-btn-primary'
                      : 'cs-btn-secondary'
                  }`}
                  onClick={() => void switchWorkspace(ws.workspaceId)}
                >
                  {ws.name} ({ws.kind})
                </button>
              ))}
            </div>

            {!demoOnly && <form className="cs-inline-fields" onSubmit={(e) => void handleCreateWorkspace(e)}>
              <label className="cs-field">
                <span className="cs-label">New workspace name</span>
                <input
                  type="text"
                  className="cs-input"
                  value={newWsName}
                  onChange={(e) => setNewWsName(e.target.value)}
                  placeholder="Lunar Analog 2026"
                />
              </label>
              <label className="cs-field">
                <span className="cs-label">Kind</span>
                <select
                  className="cs-input"
                  value={newWsKind}
                  onChange={(e) => setNewWsKind(e.target.value as WorkspaceKind)}
                >
                  <option value="everyday">Everyday</option>
                  <option value="mission">Mission</option>
                </select>
              </label>
              {newWsKind === 'mission' && (
                <label className="cs-field">
                  <span className="cs-label">Mission start (UTC)</span>
                  <input
                    type="date"
                    className="cs-input"
                    value={newWsMissionStart}
                    onChange={(e) => setNewWsMissionStart(e.target.value)}
                  />
                </label>
              )}
              <button type="submit" className="cs-btn cs-btn-primary cs-touch-target">
                Create Workspace
              </button>
            </form>}
          </section>

          <section className="cs-card">
            <h2 className="cs-heading-2">One-time Baseline Copy</h2>
            <p className="cs-text-supporting">
              Copies summary baselines only, never raw observations or Demo data.
            </p>
            <div className="cs-inline-fields">
              <label className="cs-field">
                <span className="cs-label">Source workspace</span>
                <select
                  className="cs-input"
                  value={baselineSourceId}
                  onChange={(e) => setBaselineSourceId(e.target.value)}
                >
                  <option value="">Select workspace</option>
                  {workspaces
                    .filter((ws) => ws.workspaceId !== activeWorkspace?.workspaceId && ws.kind !== 'demo')
                    .map((ws) => (
                      <option key={ws.workspaceId} value={ws.workspaceId}>
                        {ws.name} ({ws.kind})
                      </option>
                    ))}
                </select>
              </label>
              <button
                type="button"
                className="cs-btn cs-btn-secondary cs-touch-target"
                onClick={() => void handlePreviewBaselineCopy()}
              >
                Preview Copy
              </button>
              <button
                type="button"
                className="cs-btn cs-btn-primary cs-touch-target"
                onClick={() => void handleCopyBaselineOnce()}
              >
                Copy Baseline Once
              </button>
              <button
                type="button"
                className="cs-btn cs-btn-ghost cs-touch-target"
                onClick={() => void handleRemoveCopiedBaseline()}
              >
                Remove Copied Baseline
              </button>
            </div>
            {baselinePreviewText && <p className="cs-text-body">{baselinePreviewText}</p>}
          </section>

          <section className="cs-card">
            <h2 className="cs-heading-2">
              {vaultStatus?.unlocked ? <Unlock size={16} /> : <Lock size={16} />}
              <span>Encryption Vault</span>
            </h2>
            <div className="cs-inline-fields">
              <label className="cs-field">
                <span className="cs-label">Vault passphrase</span>
                <input
                  type="password"
                  className="cs-input"
                  value={vaultPassphrase}
                  onChange={(e) => setVaultPassphrase(e.target.value)}
                />
              </label>
              <label className="cs-field">
                <span className="cs-label">Auto-lock (minutes)</span>
                <input
                  type="number"
                  min={1}
                  max={120}
                  className="cs-input"
                  value={autoLockMinutes}
                  onChange={(e) => {
                    const mins = Number(e.target.value);
                    setAutoLockMinutes(mins);
                    if (Number.isFinite(mins) && mins >= 1) {
                      crypto.setAutoLockMinutes(mins);
                    }
                  }}
                />
              </label>
            </div>
            <div className="cs-action-row">
              {vaultStatus?.unlocked ? (
                <button
                  type="button"
                  className="cs-btn cs-btn-secondary cs-touch-target"
                  onClick={() => lockVault()}
                >
                  <Lock size={14} aria-hidden="true" />
                  <span>Lock Vault</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="cs-btn cs-btn-primary cs-touch-target"
                  onClick={() => void unlockVault(vaultPassphrase)}
                >
                  <Unlock size={14} aria-hidden="true" />
                  <span>{vaultStatus.configured ? 'Unlock Vault' : 'Enable Vault'}</span>
                </button>
              )}
              <button
                type="button"
                className="cs-btn cs-btn-danger cs-touch-target"
                onClick={() => void handleWipeWorkspace()}
              >
                <Trash2 size={14} aria-hidden="true" />
                <span>Wipe Workspace Data</span>
              </button>
            </div>
            <p className="cs-text-supporting">{crypto.formatRecoveryGuidance()}</p>
          </section>

          {!demoOnly && <section className="cs-card">
            {!!bundle?.recovery?.length && (
              <details>
                <summary>Review recovered legacy data</summary>
                <p>Archived items are excluded from current readings and guidance.</p>
                <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{JSON.stringify(bundle.recovery, null, 2)}</pre>
              </details>
            )}
            <h2 className="cs-heading-2">Legacy v0.1 / v0.2 Migration</h2>
            <label className="cs-field">
              <span className="cs-label">Upload legacy JSON payload</span>
              <input
                type="file"
                accept=".json,application/json"
                onChange={(e) => void handleLegacyFile(e.target.files?.[0] ?? null)}
              />
            </label>
            {migrationPreview && (
              <div className="cs-preview-box">
                <p className="cs-text-body">
                  Detected version: <strong>{migrationPreview.detectedFormat}</strong>
                </p>
                <ul className="cs-plain-list">
                  {(migrationPreview.personalProfiles ?? []).map((prof) => (
                    <li key={prof.profileId} className="cs-inline-fields">
                      <span>{prof.label || prof.profileId}</span>
                      <select
                        className="cs-input"
                        value={migrationMappings[prof.profileId] ?? 'everyday'}
                        onChange={(e) =>
                          setMigrationMappings((prev) => ({
                            ...prev,
                            [prof.profileId]: e.target.value as TargetPersonalWorkspaceKind,
                          }))
                        }
                      >
                        <option value="everyday">Everyday</option>
                        <option value="mission">Mission</option>
                      </select>
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  className="cs-btn cs-btn-primary cs-touch-target"
                  onClick={() => void handleRunMigration()}
                >
                  Execute Legacy Migration
                </button>
              </div>
            )}
          </section>}

          <section className="cs-card" aria-labelledby="routines-heading">
            <h2 id="routines-heading" className="cs-heading-2">Check-in Routines & Schedules</h2>
            <p className="cs-text-supporting">
              Choose which indicators belong in this workspace routine and how often they appear as due on Today.
            </p>
            <ul className="cs-plain-list">
              {METRIC_ORDER.map((metricId) => {
                const def = METRIC_DEFINITIONS[metricId];
                const saved = scheduleDraftByMetric[metricId];
                const enabled = saved?.enabled ?? false;
                const intervalHours = routineIntervals[metricId] ?? saved?.intervalHours ?? 24;
                return (
                  <li key={metricId} className="cs-inline-fields">
                    <label className="cs-checkbox-row">
                      <input
                        type="checkbox"
                        checked={enabled}
                        onChange={(e) =>
                          void handleToggleRoutine(metricId, e.target.checked, intervalHours)
                        }
                      />
                      <span>{def.shortLabel}</span>
                    </label>
                    <label className="cs-field">
                      <span className="cs-label">Every (hours)</span>
                      <input
                        type="number"
                        min={1}
                        max={720}
                        aria-label={def.shortLabel + ' interval in hours'}
                        className="cs-input"
                        value={intervalHours}
                        onChange={(e) => {
                          const hours = Number(e.target.value);
                          setRoutineIntervals((prev) => ({
                            ...prev,
                            [metricId]: hours,
                          }));
                        }}
                        onBlur={(e) => {
                          if (enabled) {
                            void handleToggleRoutine(metricId, true, Number(e.target.value));
                          }
                        }}
                      />
                    </label>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="cs-card">
            <h2 className="cs-heading-2">Quiet Hours & Reminder Limits</h2>
            <div className="cs-inline-fields">
              <label className="cs-field">
                <span className="cs-label">Quiet hours start</span>
                <input
                  type="time"
                  className="cs-input"
                  value={quietHoursStart}
                  onChange={(e) => setQuietHoursStart(e.target.value)}
                />
              </label>
              <label className="cs-field">
                <span className="cs-label">Quiet hours end</span>
                <input
                  type="time"
                  className="cs-input"
                  value={quietHoursEnd}
                  onChange={(e) => setQuietHoursEnd(e.target.value)}
                />
              </label>
            </div>
            <p className="cs-text-supporting">
              <button type="button" className="cs-btn cs-btn-secondary" disabled={!activeWorkspace || !quietHoursStart || !quietHoursEnd}
                onClick={async () => {
                  if (!activeWorkspace) return;
                  clearFeedback();
                  try {
                    await storage.saveWorkspace({
                      ...activeWorkspace,
                      updatedAt: clock.nowIso(),
                      quietHours: { enabled: quietHoursStart !== quietHoursEnd, startHHMM: quietHoursStart, endHHMM: quietHoursEnd },
                    });
                    await refreshWorkspaceBundle();
                    setNotice(quietHoursStart === quietHoursEnd ? 'Quiet hours disabled.' : 'Quiet hours saved.');
                  } catch {
                    setErrorMsg('Unable to save quiet hours.');
                  }
                }}>Save quiet hours</button> Use matching times to disable quiet hours.
            </p>
            <p className="cs-text-supporting">
              {deliveryLimits?.note ??
                'Local reminders depend on platform permissions and may require the app to remain open in browser environments.'}
            </p>
          </section>
        </div>
      )}
    </section>
  );
};
