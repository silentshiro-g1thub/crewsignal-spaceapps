import { describe, expect, it } from 'vitest';
import {
  ActionReviewSchema,
  AuditEventSchema,
  BaselineCopyProvenanceSchema,
  CommitCheckInInputSchema,
  CommitCheckInSkipSchema,
  EncryptedVaultEnvelopeSchema,
  EvidenceReferenceSchema,
  METRIC_DEFINITIONS,
  METRIC_ORDER,
  BODY_SYSTEM_DEFINITIONS,
  FATIGUE_SCALE_SPEC,
  ACTIVITY_TYPE_LABELS,
  GLUCOSE_CONTEXT_LABELS,
  FLUID_OZ_TO_ML,
  LB_TO_KG,
  MetricIdSchema,
  ObservationSchema,
  WorkspaceSchema,
  convertFluidToMl,
  convertKgToWeight,
  convertMlToFluid,
  convertWeightToKg,
  createBlankDraft,
  evaluateReminderCatchUp,
  formatLocalCalendarDate,
  formatObservationDisplay,
  isWithinQuietHours,
  planCommitCheckIn,
  resolveEverydayTiming,
  resolveMissionTiming,
  validateCommitCheckInSelection,
  validateDraftForReview,
  type AppPreferences,
  type Observation,
} from '../src/index';

const EPOCH = '2026-10-03T00:00:00Z';
const NOW = '2026-10-10T08:00:00Z';
const DEFAULT_UNITS: AppPreferences['displayUnits'] = {
  blood_glucose: 'mg/dL',
  body_temperature: 'C',
  fluid_intake: 'ml',
  body_weight: 'kg',
};

function makeObservationFromDraft(
  metricId: (typeof METRIC_ORDER)[number],
  configure: (draft: ReturnType<typeof createBlankDraft>) => ReturnType<typeof createBlankDraft>,
  overrides?: Partial<Observation>,
): Observation {
  const base = createBlankDraft({
    draftId: `draft-${metricId}`,
    profileId: 'prof-1',
    mode: 'personal',
    metricId,
    missionEpochUtc: EPOCH,
    proposedMissionDay: 8,
    proposedTimeHHMM: '08:00',
    nowUtc: NOW,
  });
  const draft = configure(base);
  const validated = validateDraftForReview(draft, NOW);
  if (!validated.validationState.valid || !validated.entered || !validated.canonical || !validated.timing) {
    throw new Error(`Fixture draft invalid for ${metricId}: ${validated.validationState.announcement}`);
  }
  return {
    observationId: `obs-${metricId}`,
    profileId: draft.profileId,
    workspaceId: 'ws-everyday-1',
    revision: 1,
    metricId,
    timing: validated.timing,
    recordedAtUtc: NOW,
    entered: validated.entered,
    canonical: validated.canonical,
    method: draft.method,
    context: draft.context,
    provenance: draft.provenance,
    quality: 'valid',
    qualityNote: null,
    note: null,
    sourceDraftId: draft.draftId,
    importBatchId: null,
    correctionHistory: [],
    status: 'recorded',
    ...overrides,
  };
}

describe('v1 shared contracts and 12 indicators', () => {
  it('exposes all 12 canonical indicators preserving existing 6 IDs', () => {
    expect(METRIC_ORDER).toHaveLength(12);
    expect(MetricIdSchema.options).toEqual([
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
    for (const id of METRIC_ORDER) {
      expect(METRIC_DEFINITIONS[id].id).toBe(id);
    }
    const covered = new Set(BODY_SYSTEM_DEFINITIONS.flatMap((s) => s.metricIds));
    for (const id of METRIC_ORDER) {
      expect(covered.has(id)).toBe(true);
    }
    expect(FATIGUE_SCALE_SPEC.choices).toHaveLength(5);
    expect(ACTIVITY_TYPE_LABELS.eva_prep).toBe('EVA prep');
    expect(GLUCOSE_CONTEXT_LABELS.fasting).toBe('Fasting');
  });

  it('validates new v1 schemas (Workspace, BaselineCopyProvenance, AuditEvent, ActionReview, EncryptedVaultEnvelope)', () => {
    expect(
      WorkspaceSchema.parse({
        workspaceId: 'ws-1',
        profileId: 'prof-1',
        kind: 'everyday',
        name: 'Everyday Health',
        timezone: 'America/New_York',
        clockVersion: 1,
        createdAt: NOW,
        updatedAt: NOW,
      }).kind,
    ).toBe('everyday');

    expect(
      BaselineCopyProvenanceSchema.parse({
        sourceWorkspaceId: 'ws-everyday',
        sourceReferenceId: 'ref-1',
        sourceVersion: 2,
        copiedAt: NOW,
        sourceKind: 'everyday',
        selectedSummaryKeys: ['heart_rate', 'sleep'],
      }).sourceVersion,
    ).toBe(2);

    expect(
      AuditEventSchema.parse({
        auditEventId: 'audit-1',
        workspaceId: 'ws-1',
        operationId: 'op-1',
        eventType: 'check_in_committed',
        entityType: 'observation',
        entityId: 'obs-1',
        summary: 'Committed heart_rate.',
        occurredAtUtc: NOW,
      }).eventType,
    ).toBe('check_in_committed');

    expect(
      ActionReviewSchema.parse({
        reviewId: 'rev-1',
        workspaceId: 'ws-1',
        profileId: 'prof-1',
        actionId: 'action-1',
        decision: 'recheck',
        reviewedAtUtc: NOW,
      }).decision,
    ).toBe('recheck');

    expect(
      EvidenceReferenceSchema.parse({
        sourceId: 'src-1',
        title: 'Example Source',
        shortTitle: 'Example',
        publisher: 'NASA',
        url: 'https://www.nasa.gov/',
        checkedDate: '2026-11-01',
        sourceUpdatedDate: null,
        summaryVersion: 'v1',
        summaryText: 'Summary.',
        limitations: 'Limitations.',
        cachedAvailable: true,
        offlineAccessNote: 'Cached.',
        knownUpdateAvailableVersion: null,
        knownUpdateCheckedDate: null,
        relatedMetricIds: ['oxygen_saturation'],
        relatedActionIds: [],
        status: 'retired',
      }).status,
    ).toBe('retired');

    expect(
      EncryptedVaultEnvelopeSchema.parse({
        format: 'crewsignal-vault-v1',
        algorithm: 'AES-GCM',
        kdf: 'PBKDF2',
        hash: 'SHA-256',
        iterations: 310_000,
        saltBase64: 'c2FsdA==',
        ivBase64: 'aXY=',
        ciphertextBase64: 'Y2lwaGVy',
        createdAtUtc: NOW,
      }).algorithm,
    ).toBe('AES-GCM');
  });
});

describe('v1 conversions and display formatting', () => {
  it('converts fluid volumes between ml, l, and fl_oz accurately', () => {
    expect(FLUID_OZ_TO_ML).toBe(29.5735);
    expect(convertFluidToMl(1.5, 'l').exact).toBeCloseTo(1500, 4);
    expect(convertFluidToMl(8, 'fl_oz').exact).toBeCloseTo(8 * 29.5735, 3);
    expect(convertMlToFluid(1500, 'l').exact).toBeCloseTo(1.5, 4);
    expect(convertMlToFluid(295.735, 'fl_oz').exact).toBeCloseTo(10, 3);
    expect(convertFluidToMl(0, 'ml').exact).toBe(0);
  });

  it('converts body weight between kg and lb accurately', () => {
    expect(LB_TO_KG).toBe(0.45359237);
    expect(convertWeightToKg(150, 'lb').exact).toBeCloseTo(68.038855, 4);
    expect(convertKgToWeight(68.0388555, 'lb').rounded1).toBe(150.0);
    expect(convertKgToWeight(72.5, 'kg').exact).toBe(72.5);
  });

  it('formats all 12 indicators cleanly including converted fluid and weight display', () => {
    const observations: Observation[] = [
      makeObservationFromDraft('heart_rate', (d) => ({ ...d, rawFields: { ...d.rawFields, primary: '64' } })),
      makeObservationFromDraft('blood_pressure', (d) => ({
        ...d,
        rawFields: { ...d.rawFields, primary: '118', secondary: '76' },
      })),
      makeObservationFromDraft('blood_glucose', (d) => ({
        ...d,
        selectedUnit: 'mmol/L',
        rawFields: { ...d.rawFields, primary: '5.5', glucoseContext: 'fasting' },
      })),
      makeObservationFromDraft('body_temperature', (d) => ({
        ...d,
        selectedUnit: 'F',
        rawFields: { ...d.rawFields, primary: '98.6' },
      })),
      makeObservationFromDraft('sleep', (d) => ({
        ...d,
        rawFields: { ...d.rawFields, hours: '7', minutes: '30', endingMissionDay: '8' },
      })),
      makeObservationFromDraft('mood', (d) => ({
        ...d,
        rawFields: { ...d.rawFields, moodScore: 4 },
      })),
      makeObservationFromDraft('oxygen_saturation', (d) => ({
        ...d,
        rawFields: { ...d.rawFields, primary: '98' },
      })),
      makeObservationFromDraft('respiratory_rate', (d) => ({
        ...d,
        rawFields: { ...d.rawFields, primary: '14' },
      })),
      makeObservationFromDraft('fluid_intake', (d) => ({
        ...d,
        selectedUnit: 'fl_oz',
        rawFields: { ...d.rawFields, primary: '10' },
      })),
      makeObservationFromDraft('physical_activity', (d) => ({
        ...d,
        rawFields: { ...d.rawFields, primary: '45', activityType: 'eva_prep' },
      })),
      makeObservationFromDraft('body_weight', (d) => ({
        ...d,
        selectedUnit: 'lb',
        rawFields: { ...d.rawFields, primary: '150' },
      })),
      makeObservationFromDraft('fatigue', (d) => ({
        ...d,
        rawFields: { ...d.rawFields, fatigueScore: 2 },
      })),
    ];

    for (const obs of observations) {
      expect(ObservationSchema.safeParse(obs).success).toBe(true);
    }

    expect(formatObservationDisplay(observations[6]!, DEFAULT_UNITS).primaryText).toBe('98 %');
    expect(formatObservationDisplay(observations[7]!, DEFAULT_UNITS).primaryText).toBe('14 breaths/min');
    const fluidDisplay = formatObservationDisplay(observations[8]!, DEFAULT_UNITS);
    expect(fluidDisplay.isConvertedDisplay).toBe(true);
    expect(fluidDisplay.primaryText).toBe('296 ml');
    expect(fluidDisplay.enteredText).toBe('10 fl oz');

    const activityDisplay = formatObservationDisplay(observations[9]!, DEFAULT_UNITS);
    expect(activityDisplay.primaryText).toBe('45 min');
    expect(activityDisplay.unitLabel).toContain('EVA prep');

    const weightDisplay = formatObservationDisplay(observations[10]!, DEFAULT_UNITS);
    expect(weightDisplay.isConvertedDisplay).toBe(true);
    expect(weightDisplay.primaryText).toBe('68.0 kg');
    expect(weightDisplay.enteredText).toBe('150 lb');

    const fatigueDisplay = formatObservationDisplay(observations[11]!, DEFAULT_UNITS);
    expect(fatigueDisplay.primaryText).toBe('2 / 5');
    expect(fatigueDisplay.unitLabel).toBe('Mildly tired');
  });
});

describe('draft validation: 0 vs missing vs invalid across new metrics', () => {
  it('treats 0 as valid for fluid_intake and physical_activity, rejects blank and negative', () => {
    const fluidZero = createBlankDraft({
      draftId: 'd-fluid-0',
      profileId: 'p1',
      mode: 'personal',
      metricId: 'fluid_intake',
      missionEpochUtc: EPOCH,
      proposedMissionDay: 8,
      proposedTimeHHMM: '09:00',
      nowUtc: NOW,
    });
    const fluidZeroRes = validateDraftForReview({
      ...fluidZero,
      rawFields: { ...fluidZero.rawFields, primary: '0' },
    });
    expect(fluidZeroRes.validationState.valid).toBe(true);
    expect(fluidZeroRes.canonical?.kind).toBe('scalar');
    if (fluidZeroRes.canonical?.kind === 'scalar') {
      expect(fluidZeroRes.canonical.value).toBe(0);
    }

    const fluidBlankRes = validateDraftForReview(fluidZero);
    expect(fluidBlankRes.validationState.valid).toBe(false);
    expect(fluidBlankRes.validationState.firstInvalidField).toBe('primary');

    const fluidNegRes = validateDraftForReview({
      ...fluidZero,
      rawFields: { ...fluidZero.rawFields, primary: '-50' },
    });
    expect(fluidNegRes.validationState.valid).toBe(false);

    const activityZero = createBlankDraft({
      draftId: 'd-act-0',
      profileId: 'p1',
      mode: 'personal',
      metricId: 'physical_activity',
      missionEpochUtc: EPOCH,
      proposedMissionDay: 8,
      proposedTimeHHMM: '09:00',
      nowUtc: NOW,
    });
    const actZeroRes = validateDraftForReview({
      ...activityZero,
      rawFields: { ...activityZero.rawFields, primary: '0', activityType: 'walking' },
    });
    expect(actZeroRes.validationState.valid).toBe(true);
    expect(actZeroRes.entered?.kind).toBe('physical_activity');
    if (actZeroRes.entered?.kind === 'physical_activity') {
      expect(actZeroRes.entered.minutes).toBe(0);
      expect(actZeroRes.entered.activityType).toBe('walking');
    }

    const actBlankRes = validateDraftForReview(activityZero);
    expect(actBlankRes.validationState.valid).toBe(false);
  });

  it('warns on low oxygen saturation (<90%) and requires fatigue selection', () => {
    const spo2Draft = createBlankDraft({
      draftId: 'd-spo2',
      profileId: 'p1',
      mode: 'personal',
      metricId: 'oxygen_saturation',
      missionEpochUtc: EPOCH,
      proposedMissionDay: 8,
      proposedTimeHHMM: '09:00',
      nowUtc: NOW,
    });
    const lowRes = validateDraftForReview({
      ...spo2Draft,
      rawFields: { ...spo2Draft.rawFields, primary: '88' },
    });
    expect(lowRes.validationState.valid).toBe(true);
    expect(lowRes.warning).toContain('below 90%');

    const overRes = validateDraftForReview({
      ...spo2Draft,
      rawFields: { ...spo2Draft.rawFields, primary: '105' },
    });
    expect(overRes.validationState.valid).toBe(false);

    const fatigueDraft = createBlankDraft({
      draftId: 'd-fat',
      profileId: 'p1',
      mode: 'personal',
      metricId: 'fatigue',
      missionEpochUtc: EPOCH,
      proposedMissionDay: 8,
      proposedTimeHHMM: '09:00',
      nowUtc: NOW,
    });
    expect(validateDraftForReview(fatigueDraft).validationState.valid).toBe(false);
    const chosen = validateDraftForReview({
      ...fatigueDraft,
      rawFields: { ...fatigueDraft.rawFields, fatigueScore: 5 },
    });
    expect(chosen.validationState.valid).toBe(true);
    expect(chosen.entered?.kind).toBe('fatigue_ordinal');
    if (chosen.entered?.kind === 'fatigue_ordinal') {
      expect(chosen.entered.label).toBe('Exhausted');
    }
  });
});

describe('Everyday & Mission timing helpers', () => {
  it('handles midnight rollover, DST shift, and timezone travel', () => {
    // 2026-03-08 is US DST spring-forward day (EST -05:00 -> EDT -04:00 at 07:00Z).
    expect(resolveEverydayTiming('2026-03-08T06:30:00Z', 'America/New_York')).toEqual({
      utcIso: '2026-03-08T06:30:00Z',
      timeZone: 'America/New_York',
      localDate: '2026-03-08',
      localTimeHHMM: '01:30',
    });
    expect(resolveEverydayTiming('2026-03-08T07:30:00Z', 'America/New_York')).toEqual({
      utcIso: '2026-03-08T07:30:00Z',
      timeZone: 'America/New_York',
      localDate: '2026-03-08',
      localTimeHHMM: '03:30',
    });
    // Same UTC instant is next calendar day in Manila (+08:00) vs previous day in New York (-05:00).
    const instant = '2026-12-20T02:30:00Z';
    expect(formatLocalCalendarDate(instant, 'Asia/Manila')).toBe('2026-12-20');
    expect(formatLocalCalendarDate(instant, 'America/New_York')).toBe('2026-12-19');
  });

  it('resolves pre-mission M-N, active M+N, and post-mission dates', () => {
    const pre = resolveMissionTiming('2026-09-30T12:00:00Z', '2026-10-03T00:00:00Z', '2026-11-02T00:00:00Z');
    expect(pre.label).toBe('M-3');
    expect(pre.phase).toBe('pre_mission');

    const start = resolveMissionTiming('2026-10-03T08:00:00Z', '2026-10-03T00:00:00Z', '2026-11-02T00:00:00Z');
    expect(start.label).toBe('M+0');
    expect(start.missionDay).toBe(1);
    expect(start.phase).toBe('active');

    const post = resolveMissionTiming('2026-11-03T00:01:00Z', '2026-10-03T00:00:00Z', '2026-11-02T00:00:00Z');
    expect(post.label).toBe('M+31');
    expect(post.phase).toBe('post_mission');
  });

  it('evaluates quiet hours (overnight wrap) and reminder catch-up', () => {
    const quiet = { enabled: true, startHHMM: '22:00', endHHMM: '07:00' };
    // 2026-12-20T15:00:00Z is 23:00 in Asia/Manila (inside quiet hours)
    expect(isWithinQuietHours('2026-12-20T15:00:00Z', 'Asia/Manila', quiet)).toBe(true);
    // 2026-12-20T04:00:00Z is 12:00 in Asia/Manila (outside quiet hours)
    expect(isWithinQuietHours('2026-12-20T04:00:00Z', 'Asia/Manila', quiet)).toBe(false);

    expect(
      evaluateReminderCatchUp({
        dueAtUtc: '2026-12-20T14:00:00Z',
        nowUtc: '2026-12-20T15:00:00Z',
        timeZone: 'Asia/Manila',
        quietHours: quiet,
      }).action,
    ).toBe('defer_quiet_hours');

    expect(
      evaluateReminderCatchUp({
        dueAtUtc: '2026-12-20T03:00:00Z',
        nowUtc: '2026-12-20T04:00:00Z',
        timeZone: 'Asia/Manila',
        quietHours: quiet,
      }).action,
    ).toBe('deliver_now');

    expect(
      evaluateReminderCatchUp({
        dueAtUtc: '2026-12-18T00:00:00Z',
        nowUtc: '2026-12-20T04:00:00Z',
        timeZone: 'Asia/Manila',
      }).action,
    ).toBe('missed_stale');
  });
});

describe('planCommitCheckIn & validateCommitCheckInSelection', () => {
  const obs = makeObservationFromDraft('heart_rate', (d) => ({
    ...d,
    rawFields: { ...d.rawFields, primary: '68' },
  }));

  const draft = {
    ...createBlankDraft({
      draftId: 'draft-1',
      profileId: 'prof-1',
      mode: 'personal',
      metricId: 'heart_rate',
      missionEpochUtc: EPOCH,
      proposedMissionDay: 8,
      proposedTimeHHMM: '08:00',
      nowUtc: NOW,
    }),
    workspaceId: 'ws-everyday-1',
    revision: 3,
  };

  it('rejects empty submissions', () => {
    const res = planCommitCheckIn(
      {
        workspaceId: 'ws-everyday-1',
        operationId: 'op-empty',
        readings: [],
        skipped: [],
      },
      { committedAtUtc: NOW },
    );
    expect(res.ok).toBe(false);
    expect(res.outcome).toBe('validation_error');
    expect(res.errors[0]).toMatch(/cannot be empty/i);
  });

  it('rejects foreign workspace IDs on readings and drafts', () => {
    const resReading = validateCommitCheckInSelection({
      workspaceId: 'ws-everyday-1',
      operationId: 'op-foreign-reading',
      readings: [{ observation: { ...obs, workspaceId: 'ws-other' } }],
      skipped: [],
    });
    expect(resReading.ok).toBe(false);
    expect(resReading.errors.some((e) => e.includes('foreign workspace'))).toBe(true);

    const resDraft = validateCommitCheckInSelection(
      {
        workspaceId: 'ws-everyday-1',
        operationId: 'op-foreign-draft',
        draftId: draft.draftId,
        readings: [{ observation: obs }],
        skipped: [],
      },
      { existingDraft: { ...draft, workspaceId: 'ws-mission-9' } },
    );
    expect(resDraft.ok).toBe(false);
    expect(resDraft.errors.some((e) => e.includes('foreign workspace'))).toBe(true);
  });

  it('rejects stale draft revisions', () => {
    const res = planCommitCheckIn(
      {
        workspaceId: 'ws-everyday-1',
        operationId: 'op-stale',
        draftId: draft.draftId,
        expectedRevision: 2,
        readings: [{ observation: obs }],
        skipped: [],
      },
      { committedAtUtc: NOW, existingDraft: draft },
    );
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes('Stale draft revision'))).toBe(true);
  });

  it('forbids numeric value on skipped entries in both schema and planner', () => {
    const badSkip = {
      eventId: 'skip-1',
      metric: 'blood_pressure' as const,
      kind: 'skipped' as const,
      createdAt: NOW,
      value: 120,
    };
    expect(CommitCheckInSkipSchema.safeParse(badSkip).success).toBe(false);
    expect(
      CommitCheckInInputSchema.safeParse({
        workspaceId: 'ws-everyday-1',
        operationId: 'op-bad-skip',
        readings: [],
        skipped: [badSkip],
      }).success,
    ).toBe(false);

    const res = planCommitCheckIn(
      {
        workspaceId: 'ws-everyday-1',
        operationId: 'op-bad-skip',
        readings: [],
        skipped: [badSkip as unknown as { eventId: string; metric: 'blood_pressure'; kind: 'skipped'; createdAt: string }],
      },
      { committedAtUtc: NOW },
    );
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes('must not carry a value'))).toBe(true);
  });

  it('produces deterministic receipt, draft closure, audit events, and replays idempotently', () => {
    const input = {
      workspaceId: 'ws-everyday-1',
      operationId: 'op-123',
      draftId: draft.draftId,
      expectedRevision: 3,
      readings: [{ observation: obs }],
      skipped: [
        {
          eventId: 'skip-1',
          metric: 'body_temperature' as const,
          kind: 'unavailable' as const,
          reason: 'No thermometer nearby',
          createdAt: NOW,
        },
      ],
    };

    const first = planCommitCheckIn(input, {
      committedAtUtc: NOW,
      existingDraft: draft,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    expect(first.outcome).toBe('commit');
    expect(first.receipt.replayed).toBe(false);
    expect(first.receipt.observationIds).toEqual([obs.observationId]);
    expect(first.receipt.skippedEventIds).toEqual(['skip-1']);
    expect(first.receipt.closedDraftId).toBe(draft.draftId);
    expect(first.auditEvents).toHaveLength(3);
    expect(first.receipt.auditEventIds).toEqual(first.auditEvents.map((a) => a.auditEventId));

    const replay = planCommitCheckIn(input, {
      committedAtUtc: '2026-10-10T09:00:00Z',
      existingDraft: null,
      existingReceipt: first.receipt,
    });
    expect(replay.ok).toBe(true);
    if (!replay.ok) return;
    expect(replay.outcome).toBe('replayed');
    expect(replay.observationsToInsert).toHaveLength(0);
    expect(replay.skipsToInsert).toHaveLength(0);
    expect(replay.auditEvents).toHaveLength(0);
    expect(replay.receipt).toEqual({ ...first.receipt, replayed: true });
  });
});
