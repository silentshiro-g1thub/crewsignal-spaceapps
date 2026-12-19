/**
 * CrewSignal v1 legacy migration module.
 *
 * Frozen legacy readers (v0.1 Windows, v0.2 Windows, legacy Windows backup,
 * legacy Android backup) are strictly separated from v1 workspace writers.
 * Zero React, DOM, browser, SQL, Node fs, or Tauri dependencies.
 */

export type LegacyFormat =
  | 'v0.1-windows'
  | 'v0.2-windows'
  | 'legacy-windows-backup'
  | 'legacy-android-backup'
  | 'unknown';

export type LegacyMigrationErrorCode =
  | 'CORRUPT_PAYLOAD'
  | 'PARTIAL_PAYLOAD'
  | 'UNKNOWN_VERSION'
  | 'UNSUPPORTED_FORMAT'
  | 'INVALID_MAPPING'
  | 'SIZE_LIMIT_EXCEEDED';

export class LegacyMigrationError extends Error {
  readonly code: LegacyMigrationErrorCode;

  constructor(code: LegacyMigrationErrorCode, message: string) {
    super(message);
    this.name = 'LegacyMigrationError';
    this.code = code;
  }
}

export type LegacyProfileMode = 'personal' | 'demo';
export type TargetPersonalWorkspaceKind = 'everyday' | 'mission';
export type TargetWorkspaceKind = 'everyday' | 'mission' | 'demo';

export interface LegacyProfileRecord {
  profileId: string;
  label: string;
  mode: LegacyProfileMode;
  timezone: string;
  missionName?: string;
  missionEpochUtc?: string;
  clockVersion: number;
  createdAtUtc: string;
  updatedAtUtc: string;
}

export interface LegacyObservationRecord {
  observationId: string;
  profileId: string;
  metricId: string;
  value: number | string | Record<string, unknown>;
  unit: string;
  timestampUtc: string;
  missionDay?: number;
  provenance: string;
  quality: string;
  note: string | null;
  correctionIds?: string[];
  raw: Record<string, unknown>;
}

export interface LegacyDraftRecord {
  draftId: string;
  profileId: string;
  metricId: string;
  stage: string;
  updatedAtUtc: string;
  uncommitted: true;
  raw: Record<string, unknown>;
}

export interface LegacyCorrectionRecord {
  correctionId: string;
  observationId: string;
  profileId: string;
  correctedAtUtc: string;
  reason: string;
  raw: Record<string, unknown>;
}

export interface LegacyClockHistoryRecord {
  clockVersion: number;
  profileId: string;
  changedAtUtc: string;
  previousEpochUtc?: string;
  nextEpochUtc?: string;
  timezone?: string;
  reason?: string;
}

export interface LegacyReferenceRecord {
  referenceId: string;
  profileId: string;
  metricId: string;
  version: number;
  status: string;
  createdAtUtc: string;
  raw: Record<string, unknown>;
}

export interface LegacyScheduleRecord {
  scheduleId: string;
  profileId: string;
  metricId: string;
  cadence: string;
  enabled: boolean;
  raw: Record<string, unknown>;
}

export interface LegacyInsightRecord {
  insightId: string;
  profileId: string;
  metricId?: string;
  createdAtUtc: string;
  summary: string;
  raw: Record<string, unknown>;
}

export interface LegacyCounts {
  profiles: number;
  observations: number;
  drafts: number;
  corrections: number;
  clockHistory: number;
  references: number;
  schedules: number;
  insights: number;
}

export interface LegacyNormalizedSource {
  format: Exclude<LegacyFormat, 'unknown'>;
  sourceVersion: string;
  profiles: LegacyProfileRecord[];
  observations: LegacyObservationRecord[];
  drafts: LegacyDraftRecord[];
  corrections: LegacyCorrectionRecord[];
  clockHistory: LegacyClockHistoryRecord[];
  references: LegacyReferenceRecord[];
  schedules: LegacyScheduleRecord[];
  insights: LegacyInsightRecord[];
  preferences: Record<string, unknown>;
  counts: LegacyCounts;
}

export interface LegacySourceSummary {
  format: Exclude<LegacyFormat, 'unknown'>;
  sourceVersion: string;
  counts: LegacyCounts;
  profileIds: string[];
  observationIds: string[];
  observationTimestampsById: Record<string, string>;
  observationUnitsById: Record<string, string>;
  observationProfileById: Record<string, string>;
  referenceIds: string[];
  draftIds: string[];
  correctionIds: string[];
  insightIds: string[];
}

export interface LegacyMigrationPreview {
  detectedFormat: Exclude<LegacyFormat, 'unknown'>;
  sourceVersion: string;
  counts: LegacyCounts;
  personalProfiles: Array<{
    profileId: string;
    label: string;
    eligibleTargets: TargetPersonalWorkspaceKind[];
  }>;
  demoProfiles: Array<{
    profileId: string;
    label: string;
    isolatedWorkspaceKind: 'demo';
  }>;
  demoIsolationNotice: string;
  baselineReviewItems: Array<{
    referenceId: string;
    profileId: string;
    metricId: string;
    reason: string;
    requiresReviewBeforeReuse: true;
  }>;
  draftRecoveryNotice: string;
  warnings: string[];
}

export interface ExecuteLegacyMigrationOptions {
  profileMapping: Record<string, TargetPersonalWorkspaceKind>;
  existingWorkspaceIds?: string[];
  existingObservationIds?: string[];
  migratedAtUtc?: string;
}

export interface MigratedWorkspace {
  workspaceId: string;
  profileId: string;
  kind: TargetWorkspaceKind;
  name: string;
  timezone: string;
  missionName?: string;
  missionStartUtc?: string;
  clockVersion: number;
  createdAt: string;
  updatedAt: string;
  migratedFromFormat: Exclude<LegacyFormat, 'unknown'>;
  migratedFromVersion: string;
}

export interface MigratedObservation {
  observationId: string;
  workspaceId: string;
  profileId: string;
  metricId: string;
  value: number | string | Record<string, unknown>;
  unit: string;
  timestampUtc: string;
  missionDay?: number;
  provenance: string;
  quality: string;
  note: string | null;
  correctionIds: string[];
  migratedFromFormat: Exclude<LegacyFormat, 'unknown'>;
}

export interface MigratedDraft extends LegacyDraftRecord {
  workspaceId: string;
  recoveryKind: 'draft_recovery';
}

export interface MigratedCorrection extends LegacyCorrectionRecord {
  workspaceId: string;
}

export interface MigratedClockHistory extends LegacyClockHistoryRecord {
  workspaceId: string;
}

export interface MigratedReference extends LegacyReferenceRecord {
  workspaceId: string;
  reviewRequired: true;
  reviewReason: string;
}

export interface MigratedSchedule extends LegacyScheduleRecord {
  workspaceId: string;
}

export interface MigratedInsight extends LegacyInsightRecord {
  workspaceId: string;
  historical: true;
}

export interface MigrationIntegrityIssue {
  category: 'count' | 'id' | 'timestamp' | 'unit' | 'link' | 'isolation';
  entityId?: string;
  message: string;
}

export interface MigrationIntegrityReport {
  ok: boolean;
  issues: MigrationIntegrityIssue[];
  rollbackRequired: boolean;
}

export interface LegacyMigrationResult {
  sourceSummary: LegacySourceSummary;
  workspaces: MigratedWorkspace[];
  observations: MigratedObservation[];
  drafts: MigratedDraft[];
  corrections: MigratedCorrection[];
  clockHistory: MigratedClockHistory[];
  preferences: Record<string, unknown>;
  schedules: MigratedSchedule[];
  references: MigratedReference[];
  insights: MigratedInsight[];
  skippedWorkspaceIds: string[];
  skippedObservationIds: string[];
  verification: MigrationIntegrityReport;
}

const KNOWN_WINDOWS_LEGACY_BACKUP_VERSIONS = new Set(['0.1', '0.1.0', '0.2', '0.2.0', '1', '1.0']);
const KNOWN_ANDROID_LEGACY_VERSIONS = new Set(['0.1', '0.2', '1', '1.0', 'legacy-android-v1']);

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function parseRawObject(raw: unknown): Record<string, unknown> {
  let candidate = raw;
  if (typeof raw === 'string') {
    try {
      candidate = JSON.parse(raw);
    } catch {
      throw new LegacyMigrationError(
        'CORRUPT_PAYLOAD',
        'Legacy payload could not be parsed as valid JSON.',
      );
    }
  }
  if (!isRecord(candidate)) {
    throw new LegacyMigrationError(
      'CORRUPT_PAYLOAD',
      'Legacy payload must be a JSON object.',
    );
  }
  return deepClone(candidate);
}

function asArray(val: unknown, fieldName: string): Record<string, unknown>[] {
  if (val === undefined || val === null) return [];
  if (!Array.isArray(val)) {
    throw new LegacyMigrationError(
      'PARTIAL_PAYLOAD',
      `Legacy field "${fieldName}" must be an array.`,
    );
  }
  return val.map((item, idx) => {
    if (!isRecord(item)) {
      throw new LegacyMigrationError(
        'PARTIAL_PAYLOAD',
        `Legacy entry ${fieldName}[${idx}] must be an object.`,
      );
    }
    return item;
  });
}

function requireNonEmptyString(obj: Record<string, unknown>, key: string, ctx: string): string {
  const val = obj[key];
  if (typeof val !== 'string' || val.trim().length === 0) {
    throw new LegacyMigrationError(
      'PARTIAL_PAYLOAD',
      `Missing or invalid required string "${key}" in ${ctx}.`,
    );
  }
  return val.trim();
}

function optionalString(obj: Record<string, unknown>, key: string): string | undefined {
  const val = obj[key];
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : undefined;
}

function computeCounts(source: {
  profiles: LegacyProfileRecord[];
  observations: LegacyObservationRecord[];
  drafts: LegacyDraftRecord[];
  corrections: LegacyCorrectionRecord[];
  clockHistory: LegacyClockHistoryRecord[];
  references: LegacyReferenceRecord[];
  schedules: LegacyScheduleRecord[];
  insights: LegacyInsightRecord[];
}): LegacyCounts {
  return {
    profiles: source.profiles.length,
    observations: source.observations.length,
    drafts: source.drafts.length,
    corrections: source.corrections.length,
    clockHistory: source.clockHistory.length,
    references: source.references.length,
    schedules: source.schedules.length,
    insights: source.insights.length,
  };
}

function normalizeCommonProfile(raw: Record<string, unknown>, idx: number): LegacyProfileRecord {
  const profileId =
    optionalString(raw, 'profileId') ??
    optionalString(raw, 'id') ??
    requireNonEmptyString(raw, 'profile_id', `profiles[${idx}]`);
  const label =
    optionalString(raw, 'label') ??
    optionalString(raw, 'name') ??
    profileId;
  const rawMode = (optionalString(raw, 'mode') ?? 'personal').toLowerCase();
  const mode: LegacyProfileMode = rawMode === 'demo' ? 'demo' : 'personal';
  const timezone =
    optionalString(raw, 'timezone') ??
    optionalString(raw, 'displayTimezone') ??
    'UTC';
  const missionName = optionalString(raw, 'missionName') ?? optionalString(raw, 'mission_name');
  const missionEpochUtc =
    optionalString(raw, 'missionEpochUtc') ?? optionalString(raw, 'mission_epoch_utc');
  const clockVersion = typeof raw.clockVersion === 'number' && Number.isFinite(raw.clockVersion)
    ? raw.clockVersion
    : typeof raw.clock_version === 'number' && Number.isFinite(raw.clock_version)
      ? raw.clock_version
      : 1;
  const createdAtUtc =
    optionalString(raw, 'createdAtUtc') ??
    optionalString(raw, 'created_at_utc') ??
    missionEpochUtc ??
    '2026-01-01T00:00:00Z';
  const updatedAtUtc =
    optionalString(raw, 'updatedAtUtc') ??
    optionalString(raw, 'updated_at_utc') ??
    createdAtUtc;

  return {
    profileId,
    label,
    mode,
    timezone,
    missionName,
    missionEpochUtc,
    clockVersion,
    createdAtUtc,
    updatedAtUtc,
  };
}

function normalizeCommonObservation(
  raw: Record<string, unknown>,
  idx: number,
  defaultProfileId: string,
): LegacyObservationRecord {
  const observationId =
    optionalString(raw, 'observationId') ??
    optionalString(raw, 'id') ??
    requireNonEmptyString(raw, 'observation_id', `observations[${idx}]`);
  const profileId =
    optionalString(raw, 'profileId') ??
    optionalString(raw, 'profile_id') ??
    defaultProfileId;
  const metricId =
    optionalString(raw, 'metricId') ??
    optionalString(raw, 'metric_id') ??
    optionalString(raw, 'metric') ??
    requireNonEmptyString(raw, 'type', `observations[${idx}]`);
  const enteredKind = isRecord(raw.entered) && typeof raw.entered.kind === 'string'
    ? raw.entered.kind
    : '';
  const inferredUnit =
    enteredKind === 'mood_ordinal' || enteredKind === 'fatigue_ordinal'
      ? 'ordinal'
      : enteredKind === 'sleep_duration'
        ? 'min'
        : enteredKind === 'blood_pressure'
          ? 'mmHg'
          : enteredKind === 'physical_activity'
            ? 'min'
            : metricId === 'mood' || metricId === 'fatigue'
              ? 'ordinal'
              : metricId === 'sleep'
                ? 'min'
                : metricId === 'blood_pressure'
                  ? 'mmHg'
                  : '';
  const unit =
    optionalString(raw, 'unit') ??
    (isRecord(raw.entered) && typeof raw.entered.unit === 'string' ? raw.entered.unit : undefined) ??
    inferredUnit;
  if (!unit) {
    throw new LegacyMigrationError(
      'PARTIAL_PAYLOAD',
      `Missing unit for observation "${observationId}".`,
    );
  }
  const timestampUtc =
    optionalString(raw, 'timestampUtc') ??
    optionalString(raw, 'observedAtUtc') ??
    optionalString(raw, 'observed_at_utc') ??
    optionalString(raw, 'reportedAtUtc') ??
    optionalString(raw, 'recordedAtUtc') ??
    optionalString(raw, 'timestamp') ??
    (isRecord(raw.timing) && typeof raw.timing.observedAtUtc === 'string'
      ? raw.timing.observedAtUtc
      : isRecord(raw.timing) && typeof raw.timing.reportedAtUtc === 'string'
        ? raw.timing.reportedAtUtc
        : undefined);
  if (!timestampUtc) {
    throw new LegacyMigrationError(
      'PARTIAL_PAYLOAD',
      `Missing timestamp for observation "${observationId}".`,
    );
  }

  let value: number | string | Record<string, unknown>;
  if (raw.value !== undefined) {
    value =
      typeof raw.value === 'number' || typeof raw.value === 'string' || isRecord(raw.value)
        ? raw.value
        : String(raw.value);
  } else if (isRecord(raw.entered)) {
    value = raw.entered;
  } else {
    throw new LegacyMigrationError(
      'PARTIAL_PAYLOAD',
      `Missing value for observation "${observationId}".`,
    );
  }

  const missionDay =
    typeof raw.missionDay === 'number'
      ? raw.missionDay
      : typeof raw.mission_day === 'number'
        ? raw.mission_day
        : undefined;
  const provenance =
    optionalString(raw, 'provenance') ??
    optionalString(raw, 'source') ??
    'legacy_import';
  const quality = optionalString(raw, 'quality') ?? 'valid';
  const note = typeof raw.note === 'string' ? raw.note : typeof raw.notes === 'string' ? raw.notes : null;
  const correctionIds = Array.isArray(raw.correctionIds)
    ? raw.correctionIds.filter((c): c is string => typeof c === 'string')
    : Array.isArray(raw.correctionHistory)
      ? raw.correctionHistory
          .filter(isRecord)
          .map((c) => optionalString(c, 'correctionId'))
          .filter((c): c is string => Boolean(c))
      : [];

  return {
    observationId,
    profileId,
    metricId,
    value,
    unit,
    timestampUtc,
    missionDay,
    provenance,
    quality,
    note,
    correctionIds,
    raw: deepClone(raw),
  };
}

function normalizeCommonExtras(
  obj: Record<string, unknown>,
  defaultProfileId: string,
): Pick<
  LegacyNormalizedSource,
  'drafts' | 'corrections' | 'clockHistory' | 'references' | 'schedules' | 'insights' | 'preferences'
> {
  const draftsRaw = asArray(obj.drafts, 'drafts');
  const drafts: LegacyDraftRecord[] = draftsRaw.map((d, idx) => ({
    draftId:
      optionalString(d, 'draftId') ??
      optionalString(d, 'id') ??
      `legacy-draft-${idx + 1}`,
    profileId: optionalString(d, 'profileId') ?? optionalString(d, 'profile_id') ?? defaultProfileId,
    metricId: optionalString(d, 'metricId') ?? optionalString(d, 'metric_id') ?? 'unknown',
    stage: optionalString(d, 'stage') ?? 'in_progress',
    updatedAtUtc: optionalString(d, 'updatedAtUtc') ?? optionalString(d, 'updated_at_utc') ?? '2026-01-01T00:00:00Z',
    uncommitted: true,
    raw: deepClone(d),
  }));

  const correctionsRaw = asArray(obj.corrections, 'corrections');
  const corrections: LegacyCorrectionRecord[] = correctionsRaw.map((c, idx) => ({
    correctionId:
      optionalString(c, 'correctionId') ??
      optionalString(c, 'id') ??
      `legacy-corr-${idx + 1}`,
    observationId:
      optionalString(c, 'observationId') ??
      optionalString(c, 'observation_id') ??
      requireNonEmptyString(c, 'targetId', `corrections[${idx}]`),
    profileId: optionalString(c, 'profileId') ?? optionalString(c, 'profile_id') ?? defaultProfileId,
    correctedAtUtc:
      optionalString(c, 'correctedAtUtc') ??
      optionalString(c, 'corrected_at_utc') ??
      '2026-01-01T00:00:00Z',
    reason: optionalString(c, 'reason') ?? 'Legacy correction',
    raw: deepClone(c),
  }));

  const clockHistoryRaw = asArray(obj.clockHistory ?? obj.clock_history, 'clockHistory');
  const clockHistory: LegacyClockHistoryRecord[] = clockHistoryRaw.map((ch) => ({
    clockVersion: typeof ch.clockVersion === 'number' ? ch.clockVersion : typeof ch.version === 'number' ? ch.version : 1,
    profileId: optionalString(ch, 'profileId') ?? optionalString(ch, 'profile_id') ?? defaultProfileId,
    changedAtUtc: optionalString(ch, 'changedAtUtc') ?? optionalString(ch, 'changed_at_utc') ?? '2026-01-01T00:00:00Z',
    previousEpochUtc: optionalString(ch, 'previousEpochUtc'),
    nextEpochUtc: optionalString(ch, 'nextEpochUtc'),
    timezone: optionalString(ch, 'timezone'),
    reason: optionalString(ch, 'reason'),
  }));

  const referencesRaw = asArray(obj.references ?? obj.baselines, 'references');
  const references: LegacyReferenceRecord[] = referencesRaw.map((r, idx) => ({
    referenceId:
      optionalString(r, 'referenceId') ??
      optionalString(r, 'id') ??
      `legacy-ref-${idx + 1}`,
    profileId: optionalString(r, 'profileId') ?? optionalString(r, 'profile_id') ?? defaultProfileId,
    metricId: optionalString(r, 'metricId') ?? optionalString(r, 'metric_id') ?? 'unknown',
    version: typeof r.version === 'number' ? r.version : 1,
    status: optionalString(r, 'status') ?? 'active',
    createdAtUtc: optionalString(r, 'createdAtUtc') ?? optionalString(r, 'created_at_utc') ?? '2026-01-01T00:00:00Z',
    raw: deepClone(r),
  }));

  const schedulesRaw = asArray(obj.schedules, 'schedules');
  const schedules: LegacyScheduleRecord[] = schedulesRaw.map((s, idx) => ({
    scheduleId:
      optionalString(s, 'scheduleId') ??
      optionalString(s, 'id') ??
      `legacy-sched-${idx + 1}`,
    profileId: optionalString(s, 'profileId') ?? optionalString(s, 'profile_id') ?? defaultProfileId,
    metricId: optionalString(s, 'metricId') ?? optionalString(s, 'metric_id') ?? 'unknown',
    cadence: optionalString(s, 'cadence') ?? 'daily',
    enabled: typeof s.enabled === 'boolean' ? s.enabled : true,
    raw: deepClone(s),
  }));

  const insightsRaw = asArray(obj.insights, 'insights');
  const insights: LegacyInsightRecord[] = insightsRaw.map((ins, idx) => ({
    insightId:
      optionalString(ins, 'insightId') ??
      optionalString(ins, 'id') ??
      `legacy-insight-${idx + 1}`,
    profileId: optionalString(ins, 'profileId') ?? optionalString(ins, 'profile_id') ?? defaultProfileId,
    metricId: optionalString(ins, 'metricId') ?? optionalString(ins, 'metric_id'),
    createdAtUtc: optionalString(ins, 'createdAtUtc') ?? optionalString(ins, 'created_at_utc') ?? '2026-01-01T00:00:00Z',
    summary: optionalString(ins, 'summary') ?? optionalString(ins, 'title') ?? 'Historical insight',
    raw: deepClone(ins),
  }));

  const preferences = isRecord(obj.preferences) ? deepClone(obj.preferences) : {};

  return {
    drafts,
    corrections,
    clockHistory,
    references,
    schedules,
    insights,
    preferences,
  };
}

/**
 * Detects which frozen legacy format a raw payload matches.
 */
export function detectLegacyFormat(raw: unknown): LegacyFormat {
  let obj: Record<string, unknown>;
  try {
    obj = parseRawObject(raw);
  } catch {
    return 'unknown';
  }

  const format = optionalString(obj, 'format')?.toLowerCase();
  const platform = optionalString(obj, 'platform')?.toLowerCase();
  const kind = optionalString(obj, 'kind')?.toLowerCase();
  const appVersion = String(obj.appVersion ?? obj.app_version ?? obj.schemaVersion ?? '');

  if (format === 'v0.1-windows' || (platform === 'windows' && (appVersion === '0.1' || appVersion === '0.1.0'))) {
    return 'v0.1-windows';
  }
  if (format === 'v0.2-windows' || (platform === 'windows' && (appVersion === '0.2' || appVersion === '0.2.0'))) {
    return 'v0.2-windows';
  }
  if (
    format === 'legacy-android-backup' ||
    kind === 'crewsignal-android-backup' ||
    platform === 'android'
  ) {
    return 'legacy-android-backup';
  }
  if (
    format === 'legacy-windows-backup' ||
    kind === 'crewsignal-backup' ||
    kind === 'crewsignal-windows-backup'
  ) {
    return 'legacy-windows-backup';
  }
  return 'unknown';
}

/**
 * Frozen reader for CrewSignal v0.1 Windows SQLite/JSON exports.
 */
export function readLegacyV01Windows(raw: unknown): LegacyNormalizedSource {
  const obj = parseRawObject(raw);
  const version = String(obj.appVersion ?? obj.app_version ?? obj.schemaVersion ?? '');
  if (version !== '0.1' && version !== '0.1.0') {
    throw new LegacyMigrationError(
      'UNKNOWN_VERSION',
      `Expected v0.1 Windows version, received "${version || 'missing'}".`,
    );
  }
  const profilesRaw = asArray(obj.profiles, 'profiles');
  if (profilesRaw.length === 0) {
    throw new LegacyMigrationError('PARTIAL_PAYLOAD', 'v0.1 Windows export contains no profiles.');
  }
  const profiles = profilesRaw.map(normalizeCommonProfile);
  const defaultPid = profiles[0]!.profileId;
  const observations = asArray(obj.observations, 'observations').map((o, i) =>
    normalizeCommonObservation(o, i, defaultPid),
  );
  const extras = normalizeCommonExtras(obj, defaultPid);
  const result: LegacyNormalizedSource = {
    format: 'v0.1-windows',
    sourceVersion: version,
    profiles,
    observations,
    ...extras,
    counts: computeCounts({ profiles, observations, ...extras }),
  };
  return result;
}

/**
 * Frozen reader for CrewSignal v0.2 Windows SQLite/JSON exports.
 */
export function readLegacyV02Windows(raw: unknown): LegacyNormalizedSource {
  const obj = parseRawObject(raw);
  const version = String(obj.appVersion ?? obj.app_version ?? obj.schemaVersion ?? '');
  if (version !== '0.2' && version !== '0.2.0') {
    throw new LegacyMigrationError(
      'UNKNOWN_VERSION',
      `Expected v0.2 Windows version, received "${version || 'missing'}".`,
    );
  }
  const profilesRaw = asArray(obj.profiles, 'profiles');
  if (profilesRaw.length === 0) {
    throw new LegacyMigrationError('PARTIAL_PAYLOAD', 'v0.2 Windows export contains no profiles.');
  }
  const profiles = profilesRaw.map(normalizeCommonProfile);
  const defaultPid = profiles[0]!.profileId;
  const observations = asArray(obj.observations, 'observations').map((o, i) =>
    normalizeCommonObservation(o, i, defaultPid),
  );
  const extras = normalizeCommonExtras(obj, defaultPid);
  return {
    format: 'v0.2-windows',
    sourceVersion: version,
    profiles,
    observations,
    ...extras,
    counts: computeCounts({ profiles, observations, ...extras }),
  };
}

/**
 * Frozen reader for legacy Windows JSON backups (single-profile or multi-profile).
 */
export function readLegacyWindowsBackup(raw: unknown): LegacyNormalizedSource {
  const obj = parseRawObject(raw);
  const version = String(obj.schemaVersion ?? obj.appVersion ?? '1');
  if (!KNOWN_WINDOWS_LEGACY_BACKUP_VERSIONS.has(version)) {
    throw new LegacyMigrationError(
      'UNKNOWN_VERSION',
      `Unsupported legacy Windows backup version "${version}".`,
    );
  }

  let profiles: LegacyProfileRecord[];
  if (Array.isArray(obj.profiles)) {
    profiles = asArray(obj.profiles, 'profiles').map(normalizeCommonProfile);
  } else if (isRecord(obj.profile)) {
    profiles = [normalizeCommonProfile(obj.profile, 0)];
  } else {
    throw new LegacyMigrationError(
      'PARTIAL_PAYLOAD',
      'Legacy Windows backup is missing "profile" or "profiles".',
    );
  }
  if (profiles.length === 0) {
    throw new LegacyMigrationError('PARTIAL_PAYLOAD', 'Legacy Windows backup contains no profiles.');
  }

  const defaultPid = profiles[0]!.profileId;
  const observations = asArray(obj.observations, 'observations').map((o, i) =>
    normalizeCommonObservation(o, i, defaultPid),
  );
  const extras = normalizeCommonExtras(obj, defaultPid);
  return {
    format: 'legacy-windows-backup',
    sourceVersion: version,
    profiles,
    observations,
    ...extras,
    counts: computeCounts({ profiles, observations, ...extras }),
  };
}

/**
 * Frozen reader for legacy Android JSON backups.
 */
export function readLegacyAndroidBackup(raw: unknown): LegacyNormalizedSource {
  const obj = parseRawObject(raw);
  const version = String(obj.schemaVersion ?? obj.appVersion ?? obj.formatVersion ?? '');
  if (!KNOWN_ANDROID_LEGACY_VERSIONS.has(version)) {
    throw new LegacyMigrationError(
      'UNKNOWN_VERSION',
      `Unsupported legacy Android backup version "${version || 'missing'}".`,
    );
  }

  let profiles: LegacyProfileRecord[];
  if (Array.isArray(obj.profiles)) {
    profiles = asArray(obj.profiles, 'profiles').map(normalizeCommonProfile);
  } else if (isRecord(obj.profile)) {
    profiles = [normalizeCommonProfile(obj.profile, 0)];
  } else {
    throw new LegacyMigrationError(
      'PARTIAL_PAYLOAD',
      'Legacy Android backup is missing "profile" or "profiles".',
    );
  }
  if (profiles.length === 0) {
    throw new LegacyMigrationError('PARTIAL_PAYLOAD', 'Legacy Android backup contains no profiles.');
  }

  const defaultPid = profiles[0]!.profileId;
  const obsList = obj.observations ?? obj.records;
  const observations = asArray(obsList, 'observations').map((o, i) =>
    normalizeCommonObservation(o, i, defaultPid),
  );
  const extras = normalizeCommonExtras(obj, defaultPid);
  return {
    format: 'legacy-android-backup',
    sourceVersion: version,
    profiles,
    observations,
    ...extras,
    counts: computeCounts({ profiles, observations, ...extras }),
  };
}

function readByDetectedFormat(raw: unknown): LegacyNormalizedSource {
  const format = detectLegacyFormat(raw);
  switch (format) {
    case 'v0.1-windows':
      return readLegacyV01Windows(raw);
    case 'v0.2-windows':
      return readLegacyV02Windows(raw);
    case 'legacy-windows-backup':
      return readLegacyWindowsBackup(raw);
    case 'legacy-android-backup':
      return readLegacyAndroidBackup(raw);
    default: {
      // Distinguish corrupt JSON from unknown format/version.
      const obj = parseRawObject(raw);
      if (obj.schemaVersion !== undefined || obj.appVersion !== undefined) {
        throw new LegacyMigrationError(
          'UNKNOWN_VERSION',
          `Unknown legacy schema/app version "${String(obj.schemaVersion ?? obj.appVersion)}".`,
        );
      }
      throw new LegacyMigrationError(
        'UNSUPPORTED_FORMAT',
        'Payload does not match any supported CrewSignal legacy format.',
      );
    }
  }
}

function summarizeSource(source: LegacyNormalizedSource): LegacySourceSummary {
  const observationTimestampsById: Record<string, string> = {};
  const observationUnitsById: Record<string, string> = {};
  const observationProfileById: Record<string, string> = {};
  for (const obs of source.observations) {
    observationTimestampsById[obs.observationId] = obs.timestampUtc;
    observationUnitsById[obs.observationId] = obs.unit;
    observationProfileById[obs.observationId] = obs.profileId;
  }
  return {
    format: source.format,
    sourceVersion: source.sourceVersion,
    counts: { ...source.counts },
    profileIds: source.profiles.map((p) => p.profileId),
    observationIds: source.observations.map((o) => o.observationId),
    observationTimestampsById,
    observationUnitsById,
    observationProfileById,
    referenceIds: source.references.map((r) => r.referenceId),
    draftIds: source.drafts.map((d) => d.draftId),
    correctionIds: source.corrections.map((c) => c.correctionId),
    insightIds: source.insights.map((i) => i.insightId),
  };
}

/**
 * Validates a legacy payload and returns a non-mutating migration preview.
 */
export function previewLegacyMigration(raw: unknown): LegacyMigrationPreview {
  const source = readByDetectedFormat(raw);
  const personalProfiles = source.profiles
    .filter((p) => p.mode === 'personal')
    .map((p) => ({
      profileId: p.profileId,
      label: p.label,
      eligibleTargets: ['everyday', 'mission'] as TargetPersonalWorkspaceKind[],
    }));
  const demoProfiles = source.profiles
    .filter((p) => p.mode === 'demo')
    .map((p) => ({
      profileId: p.profileId,
      label: p.label,
      isolatedWorkspaceKind: 'demo' as const,
    }));

  const baselineReviewItems = source.references.map((r) => ({
    referenceId: r.referenceId,
    profileId: r.profileId,
    metricId: r.metricId,
    reason: 'Legacy baseline requires review before reuse in v1 comparisons.',
    requiresReviewBeforeReuse: true as const,
  }));

  const warnings: string[] = [];
  if (demoProfiles.length > 0) {
    warnings.push(
      `${demoProfiles.length} demo profile(s) will be isolated into dedicated "demo" workspace(s).`,
    );
  }
  if (source.drafts.length > 0) {
    warnings.push(
      `${source.drafts.length} uncommitted draft(s) will be staged for draft recovery, not committed to the log.`,
    );
  }
  if (baselineReviewItems.length > 0) {
    warnings.push(
      `${baselineReviewItems.length} legacy baseline(s) flagged for review before reuse.`,
    );
  }

  return {
    detectedFormat: source.format,
    sourceVersion: source.sourceVersion,
    counts: { ...source.counts },
    personalProfiles,
    demoProfiles,
    demoIsolationNotice:
      'Demo profiles are always isolated into a separate "demo" workspace and never merged into personal Everyday or Mission workspaces.',
    baselineReviewItems,
    draftRecoveryNotice:
      'Uncommitted drafts are handled as draft recovery items and are strictly separate from full backup restore.',
    warnings,
  };
}

/**
 * Pure, idempotent legacy migration on a deep copy of the input payload.
 * Never mutates `raw`.
 */
export function executeLegacyMigration(
  raw: unknown,
  options: ExecuteLegacyMigrationOptions,
): LegacyMigrationResult {
  const source = readByDetectedFormat(raw);
  const sourceSummary = summarizeSource(source);
  const migratedAtUtc = options.migratedAtUtc ?? '2026-12-20T00:00:00Z';
  const existingWorkspaceSet = new Set(options.existingWorkspaceIds ?? []);
  const existingObservationSet = new Set(options.existingObservationIds ?? []);

  const workspaceIdByProfileId = new Map<string, string>();
  const workspaces: MigratedWorkspace[] = [];
  const skippedWorkspaceIds: string[] = [];

  for (const profile of source.profiles) {
    let targetKind: TargetWorkspaceKind;
    if (profile.mode === 'demo') {
      targetKind = 'demo';
    } else {
      const mapped = options.profileMapping[profile.profileId];
      if (!mapped) {
        throw new LegacyMigrationError(
          'INVALID_MAPPING',
          `Personal profile "${profile.profileId}" requires a mapping to "everyday" or "mission".`,
        );
      }
      targetKind = mapped;
    }

    const workspaceId = `ws-${targetKind}-${profile.profileId}`;
    workspaceIdByProfileId.set(profile.profileId, workspaceId);

    if (existingWorkspaceSet.has(workspaceId)) {
      skippedWorkspaceIds.push(workspaceId);
      continue;
    }

    workspaces.push({
      workspaceId,
      profileId: profile.profileId,
      kind: targetKind,
      name: profile.label,
      timezone: profile.timezone,
      missionName: profile.missionName,
      missionStartUtc: profile.missionEpochUtc,
      clockVersion: profile.clockVersion,
      createdAt: profile.createdAtUtc,
      updatedAt: migratedAtUtc,
      migratedFromFormat: source.format,
      migratedFromVersion: source.sourceVersion,
    });
  }

  const resolveWorkspaceId = (profileId: string): string => {
    const wsId = workspaceIdByProfileId.get(profileId);
    if (!wsId) {
      throw new LegacyMigrationError(
        'PARTIAL_PAYLOAD',
        `Orphan record references unknown profile "${profileId}".`,
      );
    }
    return wsId;
  };

  const observations: MigratedObservation[] = [];
  const skippedObservationIds: string[] = [];
  for (const obs of source.observations) {
    const workspaceId = resolveWorkspaceId(obs.profileId);
    if (existingObservationSet.has(obs.observationId)) {
      skippedObservationIds.push(obs.observationId);
      continue;
    }
    observations.push({
      observationId: obs.observationId,
      workspaceId,
      profileId: obs.profileId,
      metricId: obs.metricId,
      value: deepClone(obs.value),
      unit: obs.unit,
      timestampUtc: obs.timestampUtc,
      missionDay: obs.missionDay,
      provenance: obs.provenance,
      quality: obs.quality,
      note: obs.note,
      correctionIds: [...(obs.correctionIds ?? [])],
      migratedFromFormat: source.format,
    });
  }

  const drafts: MigratedDraft[] = source.drafts.map((d) => ({
    ...deepClone(d),
    workspaceId: resolveWorkspaceId(d.profileId),
    recoveryKind: 'draft_recovery' as const,
  }));

  const corrections: MigratedCorrection[] = source.corrections.map((c) => ({
    ...deepClone(c),
    workspaceId: resolveWorkspaceId(c.profileId),
  }));

  const clockHistory: MigratedClockHistory[] = source.clockHistory.map((ch) => ({
    ...deepClone(ch),
    workspaceId: resolveWorkspaceId(ch.profileId),
  }));

  const references: MigratedReference[] = source.references.map((r) => ({
    ...deepClone(r),
    workspaceId: resolveWorkspaceId(r.profileId),
    reviewRequired: true as const,
    reviewReason: 'Legacy baseline requires review before reuse in v1 comparisons.',
  }));

  const schedules: MigratedSchedule[] = source.schedules.map((s) => ({
    ...deepClone(s),
    workspaceId: resolveWorkspaceId(s.profileId),
  }));

  const insights: MigratedInsight[] = source.insights.map((ins) => ({
    ...deepClone(ins),
    workspaceId: resolveWorkspaceId(ins.profileId),
    historical: true as const,
  }));

  const draftResult: LegacyMigrationResult = {
    sourceSummary,
    workspaces,
    observations,
    drafts,
    corrections,
    clockHistory,
    preferences: deepClone(source.preferences),
    schedules,
    references,
    insights,
    skippedWorkspaceIds,
    skippedObservationIds,
    verification: { ok: true, issues: [], rollbackRequired: false },
  };

  draftResult.verification = verifyMigrationIntegrity(sourceSummary, draftResult);
  return draftResult;
}

/**
 * Verifies IDs, counts, timestamps, units, and profile/workspace links between
 * the source summary and a migrated result. Signals rollback when any mismatch is found.
 */
export function verifyMigrationIntegrity(
  sourceSummary: LegacySourceSummary,
  migratedResult: LegacyMigrationResult,
): MigrationIntegrityReport {
  const issues: MigrationIntegrityIssue[] = [];

  const totalWorkspacesAccounted =
    migratedResult.workspaces.length + migratedResult.skippedWorkspaceIds.length;
  if (totalWorkspacesAccounted !== sourceSummary.counts.profiles) {
    issues.push({
      category: 'count',
      message: `Workspace count mismatch: expected ${sourceSummary.counts.profiles}, got ${totalWorkspacesAccounted}.`,
    });
  }

  const totalObservationsAccounted =
    migratedResult.observations.length + migratedResult.skippedObservationIds.length;
  if (totalObservationsAccounted !== sourceSummary.counts.observations) {
    issues.push({
      category: 'count',
      message: `Observation count mismatch: expected ${sourceSummary.counts.observations}, got ${totalObservationsAccounted}.`,
    });
  }

  const migratedObsById = new Map<string, MigratedObservation>();
  for (const obs of migratedResult.observations) {
    if (migratedObsById.has(obs.observationId)) {
      issues.push({
        category: 'id',
        entityId: obs.observationId,
        message: `Duplicate observationId "${obs.observationId}" found in migrated result.`,
      });
    }
    migratedObsById.set(obs.observationId, obs);
  }

  const skippedObsSet = new Set(migratedResult.skippedObservationIds);
  for (const id of sourceSummary.observationIds) {
    if (skippedObsSet.has(id)) continue;
    const migrated = migratedObsById.get(id);
    if (!migrated) {
      issues.push({
        category: 'id',
        entityId: id,
        message: `Observation "${id}" is missing from migrated result.`,
      });
      continue;
    }
    if (migrated.timestampUtc !== sourceSummary.observationTimestampsById[id]) {
      issues.push({
        category: 'timestamp',
        entityId: id,
        message: `Timestamp mismatch for observation "${id}": expected "${sourceSummary.observationTimestampsById[id]}", got "${migrated.timestampUtc}".`,
      });
    }
    if (migrated.unit !== sourceSummary.observationUnitsById[id]) {
      issues.push({
        category: 'unit',
        entityId: id,
        message: `Unit mismatch for observation "${id}": expected "${sourceSummary.observationUnitsById[id]}", got "${migrated.unit}".`,
      });
    }
    if (migrated.profileId !== sourceSummary.observationProfileById[id]) {
      issues.push({
        category: 'link',
        entityId: id,
        message: `Profile link mismatch for observation "${id}": expected "${sourceSummary.observationProfileById[id]}", got "${migrated.profileId}".`,
      });
    }
  }

  const validWorkspaceIds = new Set([
    ...migratedResult.workspaces.map((w) => w.workspaceId),
    ...migratedResult.skippedWorkspaceIds,
  ]);
  for (const obs of migratedResult.observations) {
    if (!validWorkspaceIds.has(obs.workspaceId)) {
      issues.push({
        category: 'link',
        entityId: obs.observationId,
        message: `Observation "${obs.observationId}" links to unknown workspace "${obs.workspaceId}".`,
      });
    }
  }

  if (migratedResult.references.length !== sourceSummary.counts.references) {
    issues.push({
      category: 'count',
      message: `Reference count mismatch: expected ${sourceSummary.counts.references}, got ${migratedResult.references.length}.`,
    });
  }
  if (migratedResult.insights.length !== sourceSummary.counts.insights) {
    issues.push({
      category: 'count',
      message: `Insight count mismatch: expected ${sourceSummary.counts.insights}, got ${migratedResult.insights.length}.`,
    });
  }

  const ok = issues.length === 0;
  return {
    ok,
    issues,
    rollbackRequired: !ok,
  };
}
