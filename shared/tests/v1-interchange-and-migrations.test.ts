import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ALL_INDICATOR_IDS,
  LegacyMigrationError,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
  SIM_01_EPOCH_UTC,
  SIM_01_OBSERVATIONS,
  SIM_01_PREFERENCES,
  SIM_01_PROFILE,
  SIM_01_PROFILE_ID,
  SIM_01_REFERENCES,
  SIM_01_SNAPSHOT_UTC,
  buildBackupBundle,
  buildCsvCommitPlan,
  buildReportBundle,
  convertMappedCsvToCanonicalCsv,
  detectLegacyFormat,
  escapeCsvCell,
  evaluateDefensibleGuidance,
  executeLegacyMigration,
  generateCsvTemplate,
  getActiveObservations,
  parseAndReconcileCsv,
  previewCsvMapping,
  previewLegacyMigration,
  previewReportSensitiveFields,
  readLegacyAndroidBackup,
  readLegacyV01Windows,
  readLegacyV02Windows,
  resolveMetricIdFromHeader,
  serializeObservationsToCsv,
  validateBackupImport,
  verifyMigrationIntegrity,
  type Observation,
} from '../src/index';

const FIXTURES_DIR = path.resolve(import.meta.dirname, '../fixtures/legacy');
const loadFixture = (filename: string): unknown =>
  JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, filename), 'utf8'));

describe('v1 interchange: formula escaping, bounds, 12 indicators, mapping preview, privacy', () => {
  it('escapes spreadsheet formula injection prefixes and applies them in CSV export', () => {
    expect(escapeCsvCell('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(escapeCsvCell('+1+2')).toBe("'+1+2");
    expect(escapeCsvCell('-10')).toBe("'-10");
    expect(escapeCsvCell('@cmd')).toBe("'@cmd");
    expect(escapeCsvCell('\tleading-tab')).toBe("'\tleading-tab");
    expect(escapeCsvCell('\rleading-cr')).toBe('"\'\rleading-cr"');
    expect(escapeCsvCell('safe value')).toBe('safe value');
    expect(escapeCsvCell('has,comma')).toBe('"has,comma"');

    const base = SIM_01_OBSERVATIONS.find((o) => o.metricId === 'heart_rate')!;
    const injected: Observation = { ...base, note: '=HYPERLINK("https://evil.example")' };
    const csv = serializeObservationsToCsv([injected], { includeNotes: true });
    expect(csv).toContain(`"'=HYPERLINK(""https://evil.example"")"`);
  });

  it('recognizes common headers for all 12 indicators in CSV mapping preview', () => {
    const headerRow = [
      'id',
      'timestamp',
      'timezone',
      'heart_rate',
      'blood_pressure',
      'glucose',
      'temperature',
      'sleep_duration',
      'mood',
      'spo2',
      'resp_rate',
      'water_ml',
      'activity_min',
      'weight',
      'fatigue',
      'notes',
    ].join(',');
    const dataRow = [
      'row-1',
      '2026-12-01T08:00:00Z',
      'UTC',
      '68',
      '118/76',
      '92',
      '36.7',
      '450',
      '4',
      '98',
      '14',
      '1500',
      '35',
      '70.2',
      '2',
      'All 12 synthetic indicators',
    ].join(',');
    const preview = previewCsvMapping(`${headerRow}\n${dataRow}\n`);

    expect(preview.format).toBe('wide-indicators');
    expect(preview.dateOrder).toBe('ISO');
    expect(preview.timezonePreview).toContain('UTC');
    expect(preview.rowCount).toBe(1);
    expect(preview.errors).toEqual([]);

    const detectedMetrics = new Set(
      preview.detectedColumns.map((c) => c.metricId).filter(Boolean),
    );
    for (const metricId of ALL_INDICATOR_IDS) {
      expect(detectedMetrics.has(metricId)).toBe(true);
    }

    expect(resolveMetricIdFromHeader('oxygen_saturation')).toBe('oxygen_saturation');
    expect(resolveMetricIdFromHeader('respiratory_rate')).toBe('respiratory_rate');
    expect(resolveMetricIdFromHeader('fluid')).toBe('fluid_intake');
    expect(resolveMetricIdFromHeader('fluid_intake')).toBe('fluid_intake');
    expect(resolveMetricIdFromHeader('physical_activity')).toBe('physical_activity');
    expect(resolveMetricIdFromHeader('body_weight')).toBe('body_weight');
    expect(resolveMetricIdFromHeader('fatigue')).toBe('fatigue');
  });

  it('round-trips observations through CSV and JSON backup without loss', () => {
    const csv = serializeObservationsToCsv(SIM_01_OBSERVATIONS);
    const reconciled = parseAndReconcileCsv({
      csvText: csv,
      existingObservations: [],
      profileId: SIM_01_PROFILE_ID,
      missionEpochUtc: SIM_01_EPOCH_UTC,
      importBatchId: 'batch-rt',
      nowUtc: SIM_01_SNAPSHOT_UTC,
    });
    expect(reconciled.validHeader).toBe(true);
    expect(reconciled.counts.rejected).toBe(0);
    expect(reconciled.counts.valid).toBe(SIM_01_OBSERVATIONS.length);

    const backup = buildBackupBundle({
      confirmedIncludeAllProfileData: true,
      exportedAtUtc: SIM_01_SNAPSHOT_UTC,
      profile: SIM_01_PROFILE,
      preferences: SIM_01_PREFERENCES,
      observations: SIM_01_OBSERVATIONS,
      checkInEvents: [],
      references: SIM_01_REFERENCES,
      insights: [],
    });
    const validated = validateBackupImport(JSON.stringify(backup));
    expect(validated.valid).toBe(true);
    expect(validated.bundle?.observations).toHaveLength(SIM_01_OBSERVATIONS.length);
  });

  it('enforces MAX_IMPORT_BYTES and MAX_IMPORT_ROWS without partial plans', () => {
    expect(MAX_IMPORT_BYTES).toBe(5 * 1024 * 1024);
    expect(MAX_IMPORT_ROWS).toBe(10_000);

    const oversizedCsv = 'x'.repeat(MAX_IMPORT_BYTES + 10);
    const oversizedPreview = parseAndReconcileCsv({
      csvText: oversizedCsv,
      existingObservations: [],
      profileId: SIM_01_PROFILE_ID,
      missionEpochUtc: SIM_01_EPOCH_UTC,
      importBatchId: 'batch-big',
      nowUtc: SIM_01_SNAPSHOT_UTC,
    });
    expect(oversizedPreview.validHeader).toBe(false);
    expect(oversizedPreview.rows).toEqual([]);
    expect(oversizedPreview.headerError).toContain('maximum allowed size');

    const mapBig = previewCsvMapping(oversizedCsv);
    expect(mapBig.requiresConfirmation).toBe(true);
    expect(mapBig.errors[0]).toContain('maximum allowed size');

    const header = generateCsvTemplate();
    const row =
      'id-1,heart_rate,instant,2026-11-13T07:05:00Z,42,,,,,,,70,,bpm,Manual pulse count,At rest,csv_import,,valid\n';
    const tooManyRowsCsv = header + row.repeat(MAX_IMPORT_ROWS + 1);
    const tooManyPreview = parseAndReconcileCsv({
      csvText: tooManyRowsCsv,
      existingObservations: [],
      profileId: SIM_01_PROFILE_ID,
      missionEpochUtc: SIM_01_EPOCH_UTC,
      importBatchId: 'batch-rows',
      nowUtc: SIM_01_SNAPSHOT_UTC,
    });
    expect(tooManyPreview.validHeader).toBe(false);
    expect(tooManyPreview.rows).toEqual([]);
    expect(tooManyPreview.headerError).toContain('maximum allowed');

    expect(validateBackupImport('x'.repeat(MAX_IMPORT_BYTES + 1)).valid).toBe(false);
  });

  it('flags ambiguous date order and unknown units as requiring confirmation', () => {
    const ambiguousCsv = [
      'id,date,spo2,unit',
      'obs-a,03/04/2026,98,%',
    ].join('\n');
    const preview = previewCsvMapping(ambiguousCsv);
    expect(preview.dateOrder).toBe('ambiguous');
    expect(preview.requiresConfirmation).toBe(true);
    expect(preview.errors.some((e) => e.toLowerCase().includes('ambiguous'))).toBe(true);

    const unknownUnitCsv = [
      'id,timestamp,unit,fluid',
      'obs-u,2026-12-01T08:00:00Z,gallons,1',
    ].join('\n');
    const unitPreview = previewCsvMapping(unknownUnitCsv);
    expect(unitPreview.requiresConfirmation).toBe(true);
    expect(unitPreview.unitPreview[0]?.known).toBe(false);
  });

  it('re-imports a mixed CSV twice without unintended duplicates and rejects malformed CSV cleanly', () => {
    const mixedCsv =
      generateCsvTemplate() +
      'obs-new-hr-1,heart_rate,instant,2026-11-12T07:05:00Z,41,,,,,,,66,,bpm,Manual pulse count,At rest,csv_import,,valid\n' +
      'obs-bad-unit,blood_glucose,instant,2026-11-12T07:06:00Z,41,,,,,,,100,,mg,Fingerstick,Fasting,csv_import,,valid\n';

    const firstPass = parseAndReconcileCsv({
      csvText: mixedCsv,
      existingObservations: SIM_01_OBSERVATIONS,
      profileId: SIM_01_PROFILE_ID,
      missionEpochUtc: SIM_01_EPOCH_UTC,
      importBatchId: 'batch-mix-1',
      nowUtc: SIM_01_SNAPSHOT_UTC,
    });
    expect(firstPass.counts.valid).toBe(1);
    expect(firstPass.counts.rejected).toBe(1);

    const firstPlan = buildCsvCommitPlan({
      preview: firstPass,
      existingObservations: SIM_01_OBSERVATIONS,
      conflictChoices: {},
      possibleDuplicateChoices: {},
      acknowledgedExclusions: true,
      nowUtc: SIM_01_SNAPSHOT_UTC,
    });
    expect(firstPlan.ready).toBe(true);
    expect(firstPlan.insertedCount).toBe(1);
    const afterFirst = firstPlan.nextObservations!;
    expect(afterFirst).toHaveLength(SIM_01_OBSERVATIONS.length + 1);

    const secondPass = parseAndReconcileCsv({
      csvText: mixedCsv,
      existingObservations: afterFirst,
      profileId: SIM_01_PROFILE_ID,
      missionEpochUtc: SIM_01_EPOCH_UTC,
      importBatchId: 'batch-mix-2',
      nowUtc: SIM_01_SNAPSHOT_UTC,
    });
    expect(secondPass.counts.valid).toBe(0);
    expect(secondPass.counts.duplicate).toBe(1);
    expect(secondPass.counts.rejected).toBe(1);

    const secondPlan = buildCsvCommitPlan({
      preview: secondPass,
      existingObservations: afterFirst,
      conflictChoices: {},
      possibleDuplicateChoices: {},
      acknowledgedExclusions: true,
      nowUtc: SIM_01_SNAPSHOT_UTC,
    });
    expect(secondPlan.ready).toBe(true);
    expect(secondPlan.insertedCount).toBe(0);
    expect(secondPlan.nextObservations).toHaveLength(afterFirst.length);

    const malformed = parseAndReconcileCsv({
      csvText: `${generateCsvTemplate()}"unterminated`,
      existingObservations: SIM_01_OBSERVATIONS,
      profileId: SIM_01_PROFILE_ID,
      missionEpochUtc: SIM_01_EPOCH_UTC,
      importBatchId: 'batch-malformed',
      nowUtc: SIM_01_SNAPSHOT_UTC,
    });
    expect(malformed.validHeader).toBe(false);
    const malformedPlan = buildCsvCommitPlan({
      preview: malformed,
      existingObservations: SIM_01_OBSERVATIONS,
      conflictChoices: {},
      possibleDuplicateChoices: {},
      acknowledgedExclusions: true,
      nowUtc: SIM_01_SNAPSHOT_UTC,
    });
    expect(malformedPlan.ready).toBe(false);
    expect(malformedPlan.nextObservations).toBeNull();
  });

  it('excludes mood, fatigue notes, and private notes by default and previews sensitive fields', () => {
    const withSensitive = SIM_01_OBSERVATIONS.map((obs, idx) =>
      idx === 0 ? { ...obs, note: 'PRIVATE_NOTE_TEST', qualityNote: 'QUALITY_NOTE_TEST' } : obs,
    );
    const fatigueObs = {
      ...SIM_01_OBSERVATIONS[0]!,
      observationId: 'obs-fatigue-01',
      metricId: 'fatigue' as unknown as Observation['metricId'],
      note: 'FATIGUE_PRIVATE_NOTE',
      qualityNote: null,
    };

    const preview = previewReportSensitiveFields([...withSensitive, fatigueObs]);
    expect(preview.counts.mood).toBe(1);
    expect(preview.counts.fatigue).toBe(1);
    expect(preview.counts.fatigueNotes).toBe(1);
    expect(preview.counts.privateNotes).toBe(1);
    expect(preview.counts.qualityNotes).toBe(1);
    expect(preview.counts.identifiers).toBe(withSensitive.length + 1);
    expect(preview.hasExcludedSensitiveFields).toBe(true);

    const defaultReport = buildReportBundle({
      profile: SIM_01_PROFILE,
      observations: withSensitive,
      references: SIM_01_REFERENCES,
      startDay: 36,
      endDay: 42,
      generatedAtUtc: SIM_01_SNAPSHOT_UTC,
    });
    const text = JSON.stringify(defaultReport);
    expect(text).not.toContain('PRIVATE_NOTE_TEST');
    expect(text).not.toContain('QUALITY_NOTE_TEST');
    expect(defaultReport.excludedMetricIds).toContain('mood');
  });
});

describe('v1 legacy migrations: readers, preview, execution, isolation, integrity, idempotency', () => {
  it('migrates v0.1 Windows fixture cleanly without mutating source input', () => {
    const raw = loadFixture('v01-windows.json');
    const snapshot = JSON.stringify(raw);

    expect(detectLegacyFormat(raw)).toBe('v0.1-windows');
    const source = readLegacyV01Windows(raw);
    expect(source.counts.observations).toBe(2);

    const preview = previewLegacyMigration(raw);
    expect(preview.detectedFormat).toBe('v0.1-windows');
    expect(preview.personalProfiles).toHaveLength(1);
    expect(preview.baselineReviewItems).toHaveLength(1);
    expect(preview.draftRecoveryNotice.toLowerCase()).toContain('separate');

    const result = executeLegacyMigration(raw, {
      profileMapping: { 'win-v01-personal-01': 'mission' },
    });
    expect(result.verification).toEqual({ ok: true, issues: [], rollbackRequired: false });
    expect(result.workspaces[0]?.kind).toBe('mission');
    expect(result.observations).toHaveLength(2);
    expect(result.drafts[0]?.recoveryKind).toBe('draft_recovery');
    expect(result.references[0]?.reviewRequired).toBe(true);
    expect(result.insights[0]?.historical).toBe(true);
    expect(JSON.stringify(raw)).toBe(snapshot);
  });

  it('migrates v0.2 Windows fixture, isolates Demo profile, and is idempotent on repeat', () => {
    const raw = loadFixture('v02-windows.json');
    expect(detectLegacyFormat(raw)).toBe('v0.2-windows');
    expect(readLegacyV02Windows(raw).counts.profiles).toBe(2);

    const preview = previewLegacyMigration(raw);
    expect(preview.demoProfiles).toHaveLength(1);
    expect(preview.demoIsolationNotice.toLowerCase()).toContain('demo');

    const first = executeLegacyMigration(raw, {
      profileMapping: { 'win-v02-personal-01': 'everyday' },
    });
    expect(first.verification.ok).toBe(true);
    expect(first.workspaces.find((w) => w.profileId === 'win-v02-demo-01')?.kind).toBe('demo');
    expect(first.workspaces.find((w) => w.profileId === 'win-v02-personal-01')?.kind).toBe('everyday');

    const second = executeLegacyMigration(raw, {
      profileMapping: { 'win-v02-personal-01': 'everyday' },
      existingWorkspaceIds: first.workspaces.map((w) => w.workspaceId),
      existingObservationIds: first.observations.map((o) => o.observationId),
    });
    expect(second.workspaces).toHaveLength(0);
    expect(second.observations).toHaveLength(0);
    expect(second.skippedWorkspaceIds).toHaveLength(2);
    expect(second.skippedObservationIds).toHaveLength(3);
    expect(second.verification.ok).toBe(true);
  });

  it('migrates legacy Android JSON backup and verifies integrity', () => {
    const raw = loadFixture('legacy-android-backup.json');
    expect(detectLegacyFormat(raw)).toBe('legacy-android-backup');
    expect(readLegacyAndroidBackup(raw).counts.observations).toBe(2);

    const result = executeLegacyMigration(raw, {
      profileMapping: { 'android-personal-01': 'everyday' },
    });
    expect(result.verification.ok).toBe(true);
    expect(result.observations.map((o) => o.unit)).toEqual(['mmHg', 'lb']);
    expect(result.workspaces[0]?.timezone).toBe('Asia/Manila');
  });

  it('rejects corrupt, partial, and unknown-version payloads with typed errors', () => {
    expect(() => previewLegacyMigration('{not-json')).toThrow(LegacyMigrationError);
    try {
      previewLegacyMigration('{not-json');
    } catch (err) {
      expect((err as LegacyMigrationError).code).toBe('CORRUPT_PAYLOAD');
    }

    expect(() =>
      previewLegacyMigration({ format: 'v0.1-windows', appVersion: '0.1.0', profiles: [] }),
    ).toThrow(LegacyMigrationError);

    try {
      previewLegacyMigration({ platform: 'windows', appVersion: '9.9.9', profiles: [] });
    } catch (err) {
      expect((err as LegacyMigrationError).code).toBe('UNKNOWN_VERSION');
    }

    const v01 = loadFixture('v01-windows.json');
    expect(() => executeLegacyMigration(v01, { profileMapping: {} })).toThrow(LegacyMigrationError);
  });

  it('detects tampering in verifyMigrationIntegrity and signals rollbackRequired', () => {
    const raw = loadFixture('v01-windows.json');
    const result = executeLegacyMigration(raw, {
      profileMapping: { 'win-v01-personal-01': 'mission' },
    });

    const tampered = {
      ...result,
      observations: result.observations.map((obs, idx) =>
        idx === 0 ? { ...obs, unit: 'invalid-unit', timestampUtc: '1999-01-01T00:00:00Z' } : obs,
      ),
    };
    const report = verifyMigrationIntegrity(result.sourceSummary, tampered);
    expect(report.ok).toBe(false);
    expect(report.rollbackRequired).toBe(true);
    expect(report.issues.some((i) => i.category === 'unit')).toBe(true);
    expect(report.issues.some((i) => i.category === 'timestamp')).toBe(true);
  });

  it('migrates shared/fixtures/example-backup.json including unitless mood ordinal observation', () => {
    const raw: unknown = JSON.parse(
      fs.readFileSync(path.resolve(import.meta.dirname, '../fixtures/example-backup.json'), 'utf8'),
    );
    const preview = previewLegacyMigration(raw);
    expect(preview.detectedFormat).toBeDefined();

    const result = executeLegacyMigration(raw, {
      profileMapping: { 'sim-01-crew-01': 'everyday' },
    });
    expect(result.verification).toEqual({ ok: true, issues: [], rollbackRequired: false });
    const moodObs = result.observations.find((o) => o.observationId === 'obs-sim01-mood-01');
    expect(moodObs).toBeDefined();
    expect(moodObs?.unit).toBe('ordinal');
  });

  it('H6: evaluates multi-day Everyday guidance using localDate even when missionDay is 1', () => {
    const hrRef = SIM_01_REFERENCES.find((r) => r.metricId === 'heart_rate')!;
    const evalResult = evaluateDefensibleGuidance({
      workspaceKind: 'everyday',
      observations: [
        {
          observationId: 'obs-ev-1',
          metricId: 'heart_rate',
          quality: 'valid',
          localDate: '2026-12-18',
          timing: { kind: 'instant', observedAtUtc: '2026-12-18T08:00:00Z', missionDay: 1 },
          canonicalValue: { kind: 'scalar', value: 92, unit: 'bpm' },
        },
        {
          observationId: 'obs-ev-2',
          metricId: 'heart_rate',
          quality: 'valid',
          localDate: '2026-12-19',
          timing: { kind: 'instant', observedAtUtc: '2026-12-19T08:00:00Z', missionDay: 1 },
          canonicalValue: { kind: 'scalar', value: 94, unit: 'bpm' },
        },
        {
          observationId: 'obs-ev-3',
          metricId: 'heart_rate',
          quality: 'valid',
          localDate: '2026-12-20',
          timing: { kind: 'instant', observedAtUtc: '2026-12-20T08:00:00Z', missionDay: 1 },
          canonicalValue: { kind: 'scalar', value: 95, unit: 'bpm' },
        },
      ],
      references: [{ ...hrRef, metricId: 'heart_rate', status: 'active', value: { kind: 'scalar', value: 65 } }],
      nowUtc: '2026-12-20T10:00:00Z',
      subjectReviewGate: { allowHeuristicPersonalComparisons: true },
    });
    expect(evalResult.items.some((item) => item.metricId === 'heart_rate')).toBe(true);
    const hrItem = evalResult.items.find((item) => item.metricId === 'heart_rate');
    expect(hrItem?.comparisonWindow.distinctDays).toBe(3);
  });

  it('H7: getActiveObservations excludes superseded observations across status, link, and :rev:N lineage', () => {
    const base = SIM_01_OBSERVATIONS[0]!;
    const v1: Observation = { ...base, observationId: 'obs-lineage-1' };
    const v2: Observation = { ...base, observationId: 'obs-lineage-1:rev:2', revision: 2 };
    const v3: Observation = { ...base, observationId: 'obs-lineage-1:rev:3', revision: 3 };
    const explicitOld: Observation = { ...base, observationId: 'obs-exp-old', recordStatus: 'superseded' };
    const explicitNew: Observation = {
      ...base,
      observationId: 'obs-exp-new',
      supersedesObservationId: 'obs-exp-old',
      recordStatus: 'active',
    };
    const active = getActiveObservations([v1, v2, v3, explicitOld, explicitNew]);
    expect(active.map((o) => o.observationId).sort()).toEqual(['obs-exp-new', 'obs-lineage-1:rev:3']);
  });

  it('H8: convertMappedCsvToCanonicalCsv maps non-canonical wide CSVs including BP pairs and MDY dates', () => {
    const rawCsv = [
      'id,Date,HR,BP,Temp,Sleep',
      'row-1,12/18/2026,72,118/76,36.7,450',
    ].join('\n');
    const converted = convertMappedCsvToCanonicalCsv({
      csvText: rawCsv,
      columnMapping: {
        0: 'observation_id',
        1: 'observed_at_utc',
        2: 'heart_rate',
        3: 'blood_pressure',
        4: 'body_temperature',
        5: 'sleep',
      },
      dateOrder: 'MDY',
      missionEpochUtc: '2026-12-01T00:00:00Z',
      importBatchId: 'batch-mapped',
    });
    const reconciled = parseAndReconcileCsv({
      csvText: converted.canonicalCsv,
      existingObservations: [],
      profileId: SIM_01_PROFILE_ID,
      missionEpochUtc: '2026-12-01T00:00:00Z',
      importBatchId: 'batch-mapped',
      nowUtc: SIM_01_SNAPSHOT_UTC,
    });
    expect(reconciled.validHeader).toBe(true);
    expect(reconciled.counts.rejected).toBe(0);
    expect(reconciled.counts.valid).toBe(4);
  });
});
