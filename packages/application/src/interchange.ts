import {
  CONVERSION_RULE_VERSION,
  EncryptedVaultEnvelopeSchema,
  FATIGUE_QUESTION_TEXT,
  FATIGUE_SCALE_ID,
  FATIGUE_SCALE_VERSION,
  MOOD_QUESTION_TEXT,
  MOOD_SCALE_ID,
  MOOD_SCALE_VERSION,
  ObservationSchema,
  WorkspaceSchema,
  MetricScheduleSchema,
  CheckInDraftSchema,
  convertFluidToMl,
  convertWeightToKg,
  mmolLToMgDl,
  fahrenheitToCelsius,
  buildBackupBundle,
  buildCsvCommitPlan,
  buildReportBundle,
  convertMappedCsvToCanonicalCsv,
  executeLegacyMigration,
  getActiveObservations,
  getFatigueLabel,
  getMoodLabel,
  parseAndReconcileCsv,
  previewLegacyMigration,
  previewReportSensitiveFields,
  validateBackupImport,
  verifyMigrationIntegrity,
  type BackupBundle,
  type BackupValidationResult,
  type CsvCommitPlanResult,
  type CsvConflictChoice,
  type CsvDateOrder,
  type CsvPossibleDuplicateChoice,
  type CsvReconciliationPreview,
  type CsvUserColumnMapping,
  type EncryptedVaultEnvelope,
  type ExecuteLegacyMigrationOptions,
  type LegacyMigrationPreview,
  type LegacyMigrationResult,
  type MetricId,
  type MigratedObservation,
  type MigrationIntegrityReport,
  type Observation,
  type ProfileConfig,
  type ReportBundle,
  type ReportSensitiveFieldsPreview,
  type Workspace,
} from '@crewsignal/shared';
import type { ClockPort, CryptoPort, StoragePort } from './ports';
import { StorageUnavailableError, SystemClock } from './ports';

export interface InterchangeServiceOptions {
  storage: StoragePort;
  crypto?: CryptoPort;
  clock?: ClockPort;
}

export interface PreviewCsvImportParams {
  workspaceId: string;
  csvText: string;
  importBatchId: string;
  columnMapping?: CsvUserColumnMapping;
  dateOrder?: CsvDateOrder;
}

export interface CommitCsvImportParams {
  workspaceId: string;
  preview: CsvReconciliationPreview;
  conflictChoices: Record<string, CsvConflictChoice>;
  possibleDuplicateChoices: Record<string, CsvPossibleDuplicateChoice>;
  acknowledgedExclusions: boolean;
  confirmedUnusualValues?: boolean;
  importBatchId: string;
}

export interface ExportBackupParams {
  workspaceId: string;
  profile: ProfileConfig;
  preferences: BackupBundle['preferences'];
  confirmedIncludeAllProfileData: boolean;
  passphrase?: string;
}

export interface ExportBackupResult {
  encrypted: boolean;
  serializedJson: string;
  bundle: BackupBundle;
  envelope?: EncryptedVaultEnvelope;
}

export interface RestoreBackupParams {
  targetWorkspaceId: string;
  rawPayload: string;
  mode: 'merge' | 'replace';
  passphrase?: string;
  rejectPersonalInPublicDemo?: boolean;
}

export interface RestoreBackupResult {
  validation: BackupValidationResult;
  restoredCount: number;
  encryptedSource: boolean;
}

export interface PreviewReportParams {
  workspaceId: string;
  profile: ProfileConfig;
  startDay: number;
  endDay: number;
  selectedMetricIds?: readonly MetricId[];
  includeMood?: boolean;
  includeNotes?: boolean;
  includeFatigueNotes?: boolean;
  includeIdentifiers?: boolean;
}

export interface RunMigrationResult {
  migration: LegacyMigrationResult;
  integrity: MigrationIntegrityReport;
}

export interface PersistMigrationResult {
  workspacesCreated: number;
  workspacesSkipped: number;
  observationsInserted: number;
  observationsSkipped: number;
  integrity: MigrationIntegrityReport;
}

function toV1ObservationFromMigrated(
  obs: MigratedObservation,
  workspace: Workspace,
  nowIso: string,
): Observation | null {
  const validMetrics = new Set<string>([
    'heart_rate',
    'blood_pressure',
    'blood_glucose',
    'body_temperature',
    'sleep',
    'mood',
    'oxygen_saturation',
    'respiratory_rate',
    'fluid_intake',
    'physical_activity',
    'body_weight',
    'fatigue',
  ]);
  if (!validMetrics.has(obs.metricId)) {
    return null;
  }
  const metricId = obs.metricId as MetricId;
  const ts = obs.timestampUtc;
  const localDate = /^\d{4}-\d{2}-\d{2}/.test(ts) ? ts.slice(0, 10) : nowIso.slice(0, 10);
  const timeLabel = /T(\d{2}:\d{2})/.exec(ts)?.[1] ?? '00:00';
  const epochUtc = workspace.missionStartUtc ?? workspace.createdAt;
  const missionDay = Math.max(1, obs.missionDay ?? 1);
  const rawVal = obs.value;

  if (rawVal == null || typeof rawVal === 'boolean' || String(rawVal).trim() === '') return null;
  const isObj = rawVal !== null && typeof rawVal === 'object';
  let entered: Observation['entered'];
  let canonical: Observation['canonical'];
  if (metricId === 'mood') {
    const scoreRaw = isObj && typeof rawVal.score === 'number' ? rawVal.score : Number(rawVal);
    if (!Number.isInteger(scoreRaw) || scoreRaw < 1 || scoreRaw > 5) return null;
    const score = scoreRaw as 1 | 2 | 3 | 4 | 5;
    entered = {
      kind: 'mood_ordinal',
      score,
      label: getMoodLabel(score),
      scaleId: MOOD_SCALE_ID,
      scaleVersion: MOOD_SCALE_VERSION,
      questionText: MOOD_QUESTION_TEXT,
    };
    canonical = { ...entered, conversionVersion: CONVERSION_RULE_VERSION };
  } else if (metricId === 'fatigue') {
    const scoreRaw = isObj && typeof rawVal.score === 'number' ? rawVal.score : Number(rawVal);
    if (!Number.isInteger(scoreRaw) || scoreRaw < 1 || scoreRaw > 5) return null;
    const score = scoreRaw as 1 | 2 | 3 | 4 | 5;
    entered = {
      kind: 'fatigue_ordinal',
      score,
      label: getFatigueLabel(score),
      scaleId: FATIGUE_SCALE_ID,
      scaleVersion: FATIGUE_SCALE_VERSION,
      questionText: FATIGUE_QUESTION_TEXT,
    };
    canonical = { ...entered, conversionVersion: CONVERSION_RULE_VERSION };
  } else if (metricId === 'sleep') {
    const mins = isObj && typeof rawVal.durationMinutes === 'number'
      ? rawVal.durationMinutes : Number(rawVal);
    if (!Number.isInteger(mins) || mins < 0) return null;
    entered = {
      kind: 'sleep_duration',
      durationMinutes: mins,
      reportedNoSleep: mins === 0,
      unit: 'min',
    };
    canonical = { ...entered, conversionVersion: CONVERSION_RULE_VERSION };
  } else if (metricId === 'blood_pressure') {
    const sys = isObj && typeof rawVal.systolic === 'number' ? rawVal.systolic : NaN;
    const dia = isObj && typeof rawVal.diastolic === 'number' ? rawVal.diastolic : NaN;
    if (!Number.isFinite(sys) || !Number.isFinite(dia)) return null;
    entered = { kind: 'blood_pressure', systolic: sys, diastolic: dia, unit: 'mmHg', precision: 0 };
    canonical = { ...entered, conversionVersion: CONVERSION_RULE_VERSION };
  } else if (metricId === 'physical_activity') {
    const mins = isObj && typeof rawVal.minutes === 'number'
      ? rawVal.minutes : Number(rawVal);
    if (!Number.isInteger(mins) || mins < 0) return null;
    entered = { kind: 'physical_activity', minutes: mins, activityType: 'aerobic', unit: 'min', precision: 0 };
    canonical = { ...entered, conversionVersion: CONVERSION_RULE_VERSION };
  } else {
    const numVal = isObj && typeof rawVal.value === 'number' ? rawVal.value : Number(rawVal);
    if (!Number.isFinite(numVal)) {
      return null;
    }
    const unit = obs.unit;
    entered = {
      kind: 'scalar',
      value: numVal,
      unit: unit as Extract<Observation['entered'], { kind: 'scalar' }>['unit'],
      precision: 1,
    };
    const [value, canonicalUnit] = unit === 'F' ? [fahrenheitToCelsius(numVal), 'C']
      : unit === 'mmol/L' ? [mmolLToMgDl(numVal), 'mg/dL']
      : unit === 'lb' ? [convertWeightToKg(numVal, unit).exact, 'kg']
      : unit === 'l' || unit === 'fl_oz' ? [convertFluidToMl(numVal, unit).exact, 'ml']
      : [numVal, unit];
    canonical = {
      kind: 'scalar',
      value,
      unit: canonicalUnit as Extract<Observation['canonical'], { kind: 'scalar' }>['unit'],
      precision: 1,
      conversionVersion: CONVERSION_RULE_VERSION,
    };
  }

  return {
    observationId: obs.observationId,
    profileId: obs.profileId,
    workspaceId: obs.workspaceId,
    metricId,
    timing:
      metricId === 'sleep' && entered.kind === 'sleep_duration'
        ? {
            kind: 'period',
            sleepType: 'main_sleep',
            endingMissionDay: missionDay,
            durationMinutes: entered.durationMinutes,
            reportedAtUtc: ts,
            reportedMissionDay: missionDay,
            reportedTimeLabel: timeLabel,
            missionEpochUtc: epochUtc,
            originalTimezone: workspace.timezone || 'UTC',
            precision: 'minute',
            windowStartUtc: null,
            windowEndUtc: null,
            windowStartMissionDay: null,
            windowStartTimeLabel: null,
            windowEndMissionDay: null,
            windowEndTimeLabel: null,
          }
        : {
            kind: 'instant',
            observedAtUtc: ts,
            missionEpochUtc: epochUtc,
            missionDay,
            missionTimeLabel: timeLabel,
            originalTimezone: workspace.timezone || 'UTC',
            precision: 'minute',
          },
    recordedAtUtc: ts,
    entered,
    canonical,
    method: 'legacy_import',
    context: 'Migrated from legacy backup',
    provenance: 'backup_restore',
    quality: obs.quality === 'questionable' ? 'questionable' : 'valid',
    qualityNote: `Migrated from ${obs.migratedFromFormat}`,
    note: obs.note,
    sourceDraftId: null,
    importBatchId: `legacy_${obs.migratedFromFormat}`,
    correctionHistory: [],
    localDate,
    timezone: workspace.timezone || 'UTC',
    revision: 1,
    recordStatus: 'active',
  };
}

/**
 * Orchestrates CSV preview/atomic commit, plain or encrypted JSON backup export/restore,
 * sensitive-field report preview, and legacy v0.1/v0.2 migration with integrity checks.
 */
export class InterchangeService {
  private readonly storage: StoragePort;
  private readonly crypto?: CryptoPort;
  private readonly clock: ClockPort;

  constructor(options: InterchangeServiceOptions) {
    this.storage = options.storage;
    this.crypto = options.crypto;
    this.clock = options.clock ?? new SystemClock();
  }

  async previewCsvImport(
    params: PreviewCsvImportParams,
  ): Promise<CsvReconciliationPreview> {
    const bundle = await this.storage.loadWorkspaceBundle(params.workspaceId);
    const activeObs = getActiveObservations(bundle.observations);
    let csvText = params.csvText;
    let missionEpochUtc =
      bundle.workspace.missionStartUtc ?? bundle.workspace.createdAt;

    if (params.columnMapping && Object.keys(params.columnMapping).length > 0) {
      const converted = convertMappedCsvToCanonicalCsv({
        csvText: params.csvText,
        columnMapping: params.columnMapping,
        dateOrder: params.dateOrder,
        missionEpochUtc,
        importBatchId: params.importBatchId,
      });
      csvText = converted.canonicalCsv;
      if (
        converted.earliestTimestampUtc &&
        Date.parse(converted.earliestTimestampUtc) < Date.parse(missionEpochUtc)
      ) {
        missionEpochUtc = converted.earliestTimestampUtc;
      }
    }

    return parseAndReconcileCsv({
      csvText,
      existingObservations: activeObs,
      profileId: bundle.workspace.profileId,
      missionEpochUtc,
      importBatchId: params.importBatchId,
      nowUtc: this.clock.nowIso(),
    });
  }

  async commitCsvImport(params: CommitCsvImportParams): Promise<{
    plan: CsvCommitPlanResult;
    inserted: number;
    skipped: number;
  }> {
    const bundle = await this.storage.loadWorkspaceBundle(params.workspaceId);
    const activeObs = getActiveObservations(bundle.observations);
    const plan = buildCsvCommitPlan({
      preview: params.preview,
      existingObservations: activeObs,
      conflictChoices: params.conflictChoices,
      possibleDuplicateChoices: params.possibleDuplicateChoices,
      acknowledgedExclusions: params.acknowledgedExclusions,
      confirmedUnusualValues: params.confirmedUnusualValues,
      nowUtc: this.clock.nowIso(),
    });
    if (!plan.ready || !plan.nextObservations) {
      throw new StorageUnavailableError(
        'VALIDATION_ERROR',
        plan.error ?? 'CSV import plan is not ready to commit.',
      );
    }

    const existingIds = new Set(activeObs.map((o) => o.observationId));
    const replacedIds = Object.entries(params.conflictChoices)
      .filter(([, choice]) => choice === 'use_imported')
      .map(([id]) => id);
    const replacedSet = new Set(replacedIds);

    const toWrite: Observation[] = plan.nextObservations
      .filter((o) => !existingIds.has(o.observationId) || replacedSet.has(o.observationId))
      .map((o) => ({ ...o, workspaceId: params.workspaceId }));

    const result = await this.storage.commitBatchObservations(
      params.workspaceId,
      toWrite,
      params.importBatchId,
      replacedIds.length > 0 ? { replaceObservationIds: replacedIds } : undefined,
    );
    return { plan, ...result };
  }

  async exportBackup(params: ExportBackupParams): Promise<ExportBackupResult> {
    const bundleData = await this.storage.loadWorkspaceBundle(params.workspaceId);
    const backupBundle = buildBackupBundle({
      confirmedIncludeAllProfileData: params.confirmedIncludeAllProfileData,
      exportedAtUtc: this.clock.nowIso(),
      profile: {
        ...params.profile,
        schedules: {
          ...params.profile.schedules,
          ...Object.fromEntries(bundleData.schedules.filter(s => s.metricId).map(s => [s.metricId, s])),
        },
      },
      preferences: params.preferences,
      observations: bundleData.observations,
      checkInEvents: bundleData.checkInEvents,
      references: bundleData.references,
      insights: bundleData.insights,
      history: {
        recovery: bundleData.recovery,
        corrections: bundleData.corrections ?? [],
        clockHistory: bundleData.clockHistory ?? [],
        actionReviews: bundleData.actionReviews.map((r) => ({ ...r })),
      },
    });
    const plainJson = JSON.stringify(backupBundle);

    if (params.passphrase && params.passphrase.length > 0) {
      if (!this.crypto) {
        throw new StorageUnavailableError(
          'STORAGE_UNAVAILABLE',
          'Encrypted backup export requires a configured CryptoPort.',
        );
      }
      const envelope = await this.crypto.sealBackup(plainJson, params.passphrase);
      return {
        encrypted: true,
        serializedJson: JSON.stringify(envelope),
        bundle: backupBundle,
        envelope,
      };
    }

    return {
      encrypted: false,
      serializedJson: plainJson,
      bundle: backupBundle,
    };
  }

  async restoreBackup(params: RestoreBackupParams): Promise<RestoreBackupResult> {
    let plaintext = params.rawPayload;
    let encryptedSource = false;

    let parsedRaw: unknown;
    try {
      parsedRaw = JSON.parse(params.rawPayload);
    } catch {
      throw new StorageUnavailableError(
        'VALIDATION_ERROR',
        'Backup file is not valid JSON.',
      );
    }

    const maybeEnvelope = EncryptedVaultEnvelopeSchema.safeParse(parsedRaw);
    if (maybeEnvelope.success) {
      encryptedSource = true;
      if (!this.crypto) {
        throw new StorageUnavailableError(
          'STORAGE_UNAVAILABLE',
          'Encrypted backup restore requires a configured CryptoPort.',
        );
      }
      if (!params.passphrase) {
        throw new StorageUnavailableError(
          'VALIDATION_ERROR',
          'A passphrase is required to unlock this encrypted backup.',
        );
      }
      plaintext = await this.crypto.openBackup(maybeEnvelope.data, params.passphrase);
    }

    const validation = validateBackupImport(plaintext, {
      rejectPersonalInPublicDemo: params.rejectPersonalInPublicDemo,
    });
    if (!validation.valid || !validation.bundle) {
      throw new StorageUnavailableError(
        'VALIDATION_ERROR',
        validation.error ?? 'Backup validation failed.',
      );
    }

    const { restoredCount } = await this.storage.restoreBackup(
      params.targetWorkspaceId,
      validation.bundle,
      params.mode,
    );

    return { validation, restoredCount, encryptedSource };
  }

  async previewReport(params: PreviewReportParams): Promise<{
    sensitiveFields: ReportSensitiveFieldsPreview;
    report: ReportBundle;
  }> {
    const bundle = await this.storage.loadWorkspaceBundle(params.workspaceId);
    const sensitiveFields = previewReportSensitiveFields(bundle.observations, {
      includeMood: params.includeMood,
      includeNotes: params.includeNotes,
      includeFatigueNotes: params.includeFatigueNotes,
      includeIdentifiers: params.includeIdentifiers,
    });
    const report = buildReportBundle({
      profile: params.profile,
      observations: bundle.observations,
      references: bundle.references,
      startDay: params.startDay,
      endDay: params.endDay,
      selectedMetricIds: params.selectedMetricIds,
      includeMood: params.includeMood,
      includeNotes: params.includeNotes,
      includeFatigueNotes: params.includeFatigueNotes,
      generatedAtUtc: this.clock.nowIso(),
    });
    return { sensitiveFields, report };
  }

  previewMigration(rawPayload: unknown): LegacyMigrationPreview {
    return previewLegacyMigration(rawPayload);
  }

  runMigration(
    rawPayload: unknown,
    options: ExecuteLegacyMigrationOptions,
  ): RunMigrationResult {
    const migration = executeLegacyMigration(rawPayload, options);
    const integrity = verifyMigrationIntegrity(migration.sourceSummary, migration);
    if (!integrity.ok) {
      throw new StorageUnavailableError(
        'VALIDATION_ERROR',
        `Migration integrity verification failed with ${integrity.issues.length} issue(s).`,
      );
    }
    return { migration, integrity };
  }

  async persistMigration(
    rawPayload: unknown,
    options: ExecuteLegacyMigrationOptions,
  ): Promise<PersistMigrationResult> {
    const existingWorkspaces = await this.storage.listWorkspaces();
    const existingWorkspaceIds = existingWorkspaces.map((w) => w.workspaceId);
    const { migration, integrity } = this.runMigration(rawPayload, {
      ...options,
      existingWorkspaceIds: [...new Set([...existingWorkspaceIds, ...(options.existingWorkspaceIds ?? [])])],
      migratedAtUtc: options.migratedAtUtc ?? this.clock.nowIso(),
    });

    const workspaceMap = new Map<string, Workspace>();


    let workspacesCreated = 0;
    const workspacesSkipped = migration.skippedWorkspaceIds.length;
    for (const mWs of migration.workspaces) {
      const ws: Workspace = {
        workspaceId: mWs.workspaceId,
        profileId: mWs.profileId,
        kind: mWs.kind,
        name: mWs.name,
        timezone: mWs.timezone,
        missionName: mWs.missionName,
        missionStartUtc: mWs.missionStartUtc,
        clockVersion: mWs.clockVersion,
        createdAt: mWs.createdAt,
        updatedAt: mWs.updatedAt,
        archived: false,
      };
      if (existingWorkspaceIds.includes(ws.workspaceId) || workspaceMap.has(ws.workspaceId)) {
        throw new Error('Migration requires a new workspace.');
      }
      workspaceMap.set(ws.workspaceId, WorkspaceSchema.parse(ws));
    }

    const obsByWorkspace = new Map<string, Observation[]>();
    const nowIso = this.clock.nowIso();
    for (const mObs of migration.observations) {
      const ws = workspaceMap.get(mObs.workspaceId);
      if (!ws && migration.skippedWorkspaceIds.includes(mObs.workspaceId)) continue;
      if (!ws) throw new Error('Missing migration workspace.');
      const converted = toV1ObservationFromMigrated(mObs, ws, nowIso);
      if (!converted) throw new Error('Invalid legacy observation: ' + mObs.observationId);
      const list = obsByWorkspace.get(ws.workspaceId) ?? [];
      list.push(ObservationSchema.parse(converted));
      obsByWorkspace.set(ws.workspaceId, list);
    }

    let observationsInserted = 0;
    let observationsSkipped = migration.skippedObservationIds.length;
    const batchId = `legacy-migration-${migration.sourceSummary.format}-${nowIso}`;
    const created: string[] = [];
    try {
      for (const [workspaceId, ws] of workspaceMap) {
        const readings = obsByWorkspace.get(workspaceId) ?? [];
        await this.storage.saveWorkspace(ws);
        created.push(workspaceId);
        if (readings.length) {
          const result = await this.storage.commitBatchObservations(workspaceId, readings, batchId);
          if (result.inserted !== readings.length) throw new Error('Incomplete migration batch.');
          observationsInserted += result.inserted;
        }
        for (const item of migration.schedules.filter(item => item.workspaceId === workspaceId)) {
          await this.storage.upsertSchedule(workspaceId, MetricScheduleSchema.parse({
            ...item.raw, workspaceId, metricId: item.metricId, enabled: item.enabled,
            configuredAtUtc: item.raw.configuredAtUtc ?? nowIso,
            intervalHours: item.raw.intervalHours ?? (item.cadence === 'daily' ? 24 : undefined),
          }));
        }
        const drafts = migration.drafts.filter(item => item.workspaceId === workspaceId);
        for (const item of drafts) {
          const draft = CheckInDraftSchema.safeParse({
            ...item.raw, workspaceId, profileId: ws.profileId, draftId: item.draftId,
          });
          if (draft.success) await this.storage.saveDraft(workspaceId, draft.data);
        }
        // Never activate unreviewed legacy baselines or invent missing draft fields.
        const recovery = {
          workspaceId, format: migration.sourceSummary.format, migratedAtUtc: nowIso,
          drafts,
          references: migration.references.filter(item => item.workspaceId === workspaceId),
          insights: migration.insights.filter(item => item.workspaceId === workspaceId),
          corrections: migration.corrections.filter(item => item.workspaceId === workspaceId),
          clockHistory: migration.clockHistory.filter(item => item.workspaceId === workspaceId),
          preferences: ws.kind === 'demo' ? {} : migration.preferences,
        };
        if (!this.storage.saveRecovery) throw new Error('Storage cannot retain migration history.');
        await this.storage.saveRecovery(workspaceId, recovery);
        const reopened = await this.storage.loadWorkspaceBundle(workspaceId);
        if (!reopened.recovery?.some(item => item.migratedAtUtc === nowIso)) {
          throw new Error('Migration history could not be verified.');
        }
        const ids = new Set(reopened.observations.map(o => o.observationId));
        if (ids.size !== readings.length || readings.some(o => !ids.has(o.observationId))) {
          throw new Error('Migration verification failed after reopening the workspace.');
        }
        workspacesCreated += 1;
      }
    } catch (error) {
      await Promise.all(created.map(id => this.storage.deleteWorkspace(id)));
      throw error;
    }

    return {
      workspacesCreated,
      workspacesSkipped,
      observationsInserted,
      observationsSkipped,
      integrity,
    };
  }
}
