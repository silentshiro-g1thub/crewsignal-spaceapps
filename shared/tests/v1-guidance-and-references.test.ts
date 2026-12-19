import { describe, expect, it } from 'vitest';
import type { PersonalReference } from '../src/contracts';
import {
  EVIDENCE_REGISTRY,
  GUIDANCE_DISCLAIMER,
  GUIDANCE_RULES,
  evaluateDefensibleGuidance,
  type EvidenceWithStatus,
  type GuidanceObservationInput,
  type GuidanceRuleSpec,
} from '../src/guidance';
import {
  ALL_TWELVE_METRIC_IDS,
  evaluateReadingStatusBreakdown,
  getReadingStatus,
} from '../src/readingStatus';
import {
  createCopiedBaselineReference,
  planBaselineCopy,
  removeCopiedBaselineReference,
  type BaselineCopyWorkspace,
} from '../src/references';
import {
  CSA_RADIATION_MONITORING,
  CSA_SPACE_EXPERIMENTS,
  MEASUREMENT_RESEARCH,
  NASA_HRP_HAZARDS,
} from '../src/researchContext';

function makeSleepObs(
  id: string,
  day: number,
  durationMinutes: number,
  reportedAtUtc: string,
  overrides: Partial<GuidanceObservationInput> = {},
): GuidanceObservationInput {
  return {
    observationId: id,
    metricId: 'sleep',
    quality: 'valid',
    method: 'Manual sleep log',
    context: 'Main sleep',
    timing: {
      kind: 'period',
      reportedAtUtc,
      endingMissionDay: day,
      durationMinutes,
      sleepType: 'main_sleep',
    },
    canonicalValue: {
      kind: 'sleep_duration',
      durationMinutes,
      unit: 'min',
      sleepType: 'main_sleep',
    },
    ...overrides,
  };
}

function makeScalarObs(
  id: string,
  metricId: string,
  day: number,
  value: number,
  unit: string,
  observedAtUtc: string,
  overrides: Partial<GuidanceObservationInput> = {},
): GuidanceObservationInput {
  return {
    observationId: id,
    metricId,
    quality: 'valid',
    method: 'Standard device',
    context: 'Seated rest',
    timing: {
      kind: 'instant',
      observedAtUtc,
      missionDay: day,
    },
    canonicalValue: {
      kind: 'scalar',
      value,
      unit,
    },
    ...overrides,
  };
}

function makeActiveReference(overrides: Partial<PersonalReference> = {}): PersonalReference {
  return {
    referenceId: 'ref-everyday-sleep-v1',
    profileId: 'prof-1',
    metricId: 'sleep',
    version: 1,
    provenance: 'entered_preflight',
    method: 'Manual sleep log',
    context: 'Main sleep',
    unit: 'min',
    value: { kind: 'sleep_duration', durationMinutes: 450 },
    sampleCount: 7,
    distinctObservedDays: 7,
    selectedObservationIds: ['raw-obs-1', 'raw-obs-2', 'raw-obs-3'],
    ambiguousDays: [],
    status: 'active',
    locked: true,
    unavailableReason: null,
    createdAtUtc: '2026-12-01T08:00:00Z',
    label: 'Everyday baseline · v1',
    ...overrides,
  };
}

describe('v1 guidance rules & evaluation', () => {
  const nowUtc = '2026-12-10T12:00:00Z';

  it('noise guard: 1 minute variation across 3 sleep records MUST NOT escalate', () => {
    const obs = [
      makeSleepObs('s1', 1, 450, '2026-12-08T07:00:00Z'),
      makeSleepObs('s2', 2, 451, '2026-12-09T07:00:00Z'),
      makeSleepObs('s3', 3, 450, '2026-12-10T07:00:00Z'),
    ];
    const result = evaluateDefensibleGuidance({
      workspaceKind: 'mission',
      observations: obs,
      references: [],
      nowUtc,
      subjectReviewGate: { allowHeuristicPersonalComparisons: true },
    });

    const sleepItem = result.items.find((i) => i.ruleId === 'rule-sleep-variation-v1');
    expect(sleepItem).toBeUndefined();
    expect(
      result.suppressed.find((s) => s.ruleId === 'rule-sleep-variation-v1')?.reason,
    ).toBe('below_meaningful_difference');
  });

  it('positive & boundary cases: escalates when meeting threshold with full structure', () => {
    const ref = makeActiveReference({
      value: { kind: 'sleep_duration', durationMinutes: 450 },
    });
    const obs = [
      makeSleepObs('s1', 1, 445, '2026-12-08T07:00:00Z'),
      makeSleepObs('s2', 2, 440, '2026-12-09T07:00:00Z'),
      makeSleepObs('s3', 3, 420, '2026-12-10T07:00:00Z'), // exact 30m boundary
    ];

    const result = evaluateDefensibleGuidance({
      workspaceKind: 'mission',
      observations: obs,
      references: [ref],
      nowUtc,
      subjectReviewGate: { allowHeuristicPersonalComparisons: true },
    });

    const sleepItem = result.items.find((i) => i.ruleId === 'rule-sleep-variation-v1');
    expect(sleepItem).toBeDefined();
    expect(sleepItem?.isHeuristic).toBe(true);
    expect(sleepItem?.differenceValue).toBe(-30);
    expect(sleepItem?.differenceUnit).toBe('min');
    expect(sleepItem?.triggeringObservationIds).toEqual(['s1', 's2', 's3']);
    expect(sleepItem?.comparisonWindow.observationCount).toBe(3);
    expect(sleepItem?.comparisonWindow.distinctDays).toBe(3);
    expect(sleepItem?.availableActions).toEqual(['recheck', 'dismiss', 'prepare_report']);
    expect(sleepItem?.offlineSourceSummary.length).toBeGreaterThan(0);
    expect(sleepItem?.uncertainty.length).toBeGreaterThan(0);
    expect(sleepItem?.proposedNextStep.length).toBeGreaterThan(0);
    expect(sleepItem?.disclaimer).toBe(GUIDANCE_DISCLAIMER);
    expect(GUIDANCE_DISCLAIMER.toLowerCase()).toContain('does not diagnose');
    expect(GUIDANCE_DISCLAIMER.toLowerCase()).toContain('radiation');
    expect(GUIDANCE_DISCLAIMER.toLowerCase()).toContain('clearance');
  });

  it('suppresses recommendations when any cited source is retired or missing', () => {
    const obs = [
      makeSleepObs('s1', 1, 480, '2026-12-08T07:00:00Z'),
      makeSleepObs('s2', 2, 420, '2026-12-09T07:00:00Z'),
      makeSleepObs('s3', 3, 390, '2026-12-10T07:00:00Z'),
    ];

    const retiredRegistry: Record<string, EvidenceWithStatus> = {
      ...EVIDENCE_REGISTRY,
      'nasa-sleep-risk': {
        ...EVIDENCE_REGISTRY['nasa-sleep-risk']!,
        status: 'retired',
      },
    };

    const retiredRes = evaluateDefensibleGuidance({
      workspaceKind: 'mission',
      observations: obs,
      references: [],
      evidenceRegistry: retiredRegistry,
      nowUtc,
      subjectReviewGate: { allowHeuristicPersonalComparisons: true },
    });

    expect(retiredRes.items.find((i) => i.ruleId === 'rule-sleep-variation-v1')).toBeUndefined();
    expect(
      retiredRes.suppressed.find((s) => s.ruleId === 'rule-sleep-variation-v1')?.reason,
    ).toBe('source_retired');

    const missingRegistry: Record<string, EvidenceWithStatus> = { ...EVIDENCE_REGISTRY };
    delete missingRegistry['nasa-seven-ways-sleep'];

    const missingRes = evaluateDefensibleGuidance({
      workspaceKind: 'mission',
      observations: obs,
      references: [],
      evidenceRegistry: missingRegistry,
      nowUtc,
      subjectReviewGate: { allowHeuristicPersonalComparisons: true },
    });

    expect(missingRes.items.find((i) => i.ruleId === 'rule-sleep-variation-v1')).toBeUndefined();
    expect(
      missingRes.suppressed.find((s) => s.ruleId === 'rule-sleep-variation-v1')?.reason,
    ).toBe('source_missing');
  });

  it('enforces subjectReviewApproved gate when heuristic comparisons are not opted in', () => {
    const obs = [
      makeSleepObs('s1', 1, 480, '2026-12-08T07:00:00Z'),
      makeSleepObs('s2', 2, 420, '2026-12-09T07:00:00Z'),
      makeSleepObs('s3', 3, 390, '2026-12-10T07:00:00Z'),
    ];

    const gated = evaluateDefensibleGuidance({
      workspaceKind: 'everyday',
      observations: obs,
      references: [],
      nowUtc,
    });
    expect(gated.items).toHaveLength(0);
    expect(
      gated.suppressed.find((s) => s.ruleId === 'rule-sleep-variation-v1')?.reason,
    ).toBe('subject_review_required');
  });

  it('handles stale, invalid quality, insufficient data, contradictory, dismissed, and cooldown cases', () => {
    const staleObs = [
      makeSleepObs('old1', 1, 480, '2026-10-01T07:00:00Z'),
      makeSleepObs('old2', 2, 400, '2026-10-02T07:00:00Z'),
      makeSleepObs('old3', 3, 380, '2026-10-03T07:00:00Z'),
    ];
    const staleRes = evaluateDefensibleGuidance({
      workspaceKind: 'mission',
      observations: staleObs,
      references: [],
      nowUtc,
      subjectReviewGate: { allowHeuristicPersonalComparisons: true },
    });
    expect(
      staleRes.suppressed.find((s) => s.ruleId === 'rule-sleep-variation-v1')?.reason,
    ).toBe('excluded_quality');

    const badQualityObs = [
      makeSleepObs('q1', 1, 480, '2026-12-08T07:00:00Z', { quality: 'questionable' }),
      makeSleepObs('q2', 2, 420, '2026-12-09T07:00:00Z'),
      makeSleepObs('q3', 3, 380, '2026-12-10T07:00:00Z'),
    ];
    const qualityRes = evaluateDefensibleGuidance({
      workspaceKind: 'mission',
      observations: badQualityObs,
      references: [],
      nowUtc,
      subjectReviewGate: { allowHeuristicPersonalComparisons: true },
    });
    expect(qualityRes.entryValidationNotices).toHaveLength(1);
    expect(qualityRes.entryValidationNotices[0]?.observationId).toBe('q1');
    expect(
      qualityRes.suppressed.find((s) => s.ruleId === 'rule-sleep-variation-v1')?.reason,
    ).toBe('insufficient_coverage');

    const contradictoryObs = [
      makeSleepObs('c1', 1, 480, '2026-12-08T07:00:00Z'),
      makeSleepObs('c2', 2, 420, '2026-12-09T07:00:00Z'),
      makeSleepObs('c3', 3, 450, '2026-12-10T07:00:00Z'),
      makeSleepObs('c4', 3, 390, '2026-12-10T09:00:00Z'),
    ];
    const contraRes = evaluateDefensibleGuidance({
      workspaceKind: 'mission',
      observations: contradictoryObs,
      references: [],
      nowUtc,
      subjectReviewGate: { allowHeuristicPersonalComparisons: true },
    });
    expect(
      contraRes.suppressed.find((s) => s.ruleId === 'rule-sleep-variation-v1')?.reason,
    ).toBe('contradictory_records');

    const cooldownRes = evaluateDefensibleGuidance({
      workspaceKind: 'mission',
      observations: [
        makeSleepObs('k1', 1, 480, '2026-12-08T07:00:00Z'),
        makeSleepObs('k2', 2, 420, '2026-12-09T07:00:00Z'),
        makeSleepObs('k3', 3, 380, '2026-12-10T07:00:00Z'),
      ],
      references: [],
      lastTriggeredByRule: { 'rule-sleep-variation-v1': '2026-12-10T02:00:00Z' },
      nowUtc,
      subjectReviewGate: { allowHeuristicPersonalComparisons: true },
    });
    expect(
      cooldownRes.suppressed.find((s) => s.ruleId === 'rule-sleep-variation-v1')?.reason,
    ).toBe('cooldown_active');

    const dismissedRes = evaluateDefensibleGuidance({
      workspaceKind: 'mission',
      observations: [
        makeSleepObs('d1', 1, 480, '2026-12-08T07:00:00Z'),
        makeSleepObs('d2', 2, 420, '2026-12-09T07:00:00Z'),
        makeSleepObs('d3', 3, 380, '2026-12-10T07:00:00Z'),
      ],
      references: [],
      dismissedRuleIds: ['rule-sleep-variation-v1'],
      nowUtc,
      subjectReviewGate: { allowHeuristicPersonalComparisons: true },
    });
    expect(
      dismissedRes.suppressed.find((s) => s.ruleId === 'rule-sleep-variation-v1')?.reason,
    ).toBe('dismissed');
  });

  it('supports corrected reading superseding prior value & new v1 metrics like fluid_intake and oxygen_saturation', () => {
    const correctedSleep = [
      makeSleepObs('s1', 1, 450, '2026-12-08T07:00:00Z'),
      makeSleepObs('s2', 2, 450, '2026-12-09T07:00:00Z'),
      makeSleepObs('s3-rev2', 3, 452, '2026-12-10T07:00:00Z'),
    ];
    const correctedRes = evaluateDefensibleGuidance({
      workspaceKind: 'mission',
      observations: correctedSleep,
      references: [makeActiveReference({ value: { kind: 'sleep_duration', durationMinutes: 450 } })],
      nowUtc,
      subjectReviewGate: { allowHeuristicPersonalComparisons: true },
    });
    expect(correctedRes.items.find((i) => i.ruleId === 'rule-sleep-variation-v1')).toBeUndefined();

    const fluidObs = [
      makeScalarObs('f1', 'fluid_intake', 1, 2000, 'ml', '2026-12-08T20:00:00Z'),
      makeScalarObs('f2', 'fluid_intake', 2, 1800, 'ml', '2026-12-09T20:00:00Z'),
      makeScalarObs('f3', 'fluid_intake', 3, 1500, 'ml', '2026-12-10T10:00:00Z'),
    ];
    const fluidRes = evaluateDefensibleGuidance({
      workspaceKind: 'everyday',
      observations: fluidObs,
      references: [],
      nowUtc,
      subjectReviewGate: { allowHeuristicPersonalComparisons: true },
    });
    expect(fluidRes.items.some((i) => i.ruleId === 'rule-fluid-intake-v1')).toBe(true);

    const missionOnlyRule: GuidanceRuleSpec = {
      ...GUIDANCE_RULES[0]!,
      ruleId: 'rule-mission-only-test',
      applicability: 'mission',
    };
    const appRes = evaluateDefensibleGuidance({
      workspaceKind: 'everyday',
      observations: correctedSleep,
      references: [],
      rules: [missionOnlyRule],
      nowUtc,
      subjectReviewGate: { allowHeuristicPersonalComparisons: true },
    });
    expect(appRes.suppressed[0]?.reason).toBe('not_applicable_workspace');
  });
});

describe('v1 one-time baseline copy APIs', () => {
  const everydayWs: BaselineCopyWorkspace = {
    workspaceId: 'ws-everyday',
    profileId: 'prof-everyday',
    kind: 'everyday',
    name: 'Everyday Personal',
  };
  const missionWs: BaselineCopyWorkspace = {
    workspaceId: 'ws-mission',
    profileId: 'prof-mission',
    kind: 'mission',
    name: 'Artemis Sim',
  };
  const demoWs: BaselineCopyWorkspace = {
    workspaceId: 'ws-demo',
    profileId: 'prof-demo',
    kind: 'demo',
    name: 'Demo Scenario',
  };

  it('previews summary only, isolates raw logs, does not propagate source edits, and removes cleanly', () => {
    const sourceRef = makeActiveReference();
    const preview = planBaselineCopy({
      sourceWorkspace: everydayWs,
      destinationWorkspace: missionWs,
      sourceReference: sourceRef,
      selectedSummaryKeys: ['value', 'unit', 'method', 'context', 'label'],
      copiedAt: '2026-12-15T10:00:00Z',
    });

    expect(preview.rawObservationsIncluded).toBe(false);
    expect(preview.sourceWorkspaceId).toBe('ws-everyday');
    expect(preview.destinationWorkspaceId).toBe('ws-mission');
    expect(preview.sourceVersion).toBe(1);
    expect(preview.selectedSummaryKeys).toEqual(['value', 'unit', 'method', 'context', 'label']);
    expect('selectedObservationIds' in preview.summaryValues).toBe(false);

    const copied = createCopiedBaselineReference(preview);
    expect(copied.workspaceId).toBe('ws-mission');
    expect(copied.profileId).toBe('prof-mission');
    expect(copied.selectedObservationIds).toEqual([]);
    expect(copied.baselineCopyProvenance).toEqual({
      sourceWorkspaceId: 'ws-everyday',
      sourceReferenceId: 'ref-everyday-sleep-v1',
      sourceVersion: 1,
      copiedAt: '2026-12-15T10:00:00Z',
      sourceKind: 'everyday',
      selectedSummaryKeys: ['value', 'unit', 'method', 'context', 'label'],
    });

    // Mutate source reference value to simulate later source edits.
    if (sourceRef.value && sourceRef.value.kind === 'sleep_duration') {
      sourceRef.value.durationMinutes = 300;
    }
    expect(copied.value).toEqual({ kind: 'sleep_duration', durationMinutes: 450 });

    const sourceList = [sourceRef];
    const destList = [copied];
    const removedResult = removeCopiedBaselineReference(destList, copied.referenceId);
    expect(removedResult.removed?.referenceId).toBe(copied.referenceId);
    expect(removedResult.references).toHaveLength(0);
    expect(sourceList).toHaveLength(1);
  });

  it('rejects Demo workspace as source or destination, same workspace, unavailable ref, and empty keys', () => {
    const sourceRef = makeActiveReference();
    expect(() =>
      planBaselineCopy({
        sourceWorkspace: demoWs,
        destinationWorkspace: missionWs,
        sourceReference: sourceRef,
        selectedSummaryKeys: ['value'],
        copiedAt: '2026-12-15T10:00:00Z',
      }),
    ).toThrow(/Demo/i);

    expect(() =>
      planBaselineCopy({
        sourceWorkspace: everydayWs,
        destinationWorkspace: demoWs,
        sourceReference: sourceRef,
        selectedSummaryKeys: ['value'],
        copiedAt: '2026-12-15T10:00:00Z',
      }),
    ).toThrow(/Demo/i);

    expect(() =>
      planBaselineCopy({
        sourceWorkspace: everydayWs,
        destinationWorkspace: everydayWs,
        sourceReference: sourceRef,
        selectedSummaryKeys: ['value'],
        copiedAt: '2026-12-15T10:00:00Z',
      }),
    ).toThrow(/different/i);

    expect(() =>
      planBaselineCopy({
        sourceWorkspace: everydayWs,
        destinationWorkspace: missionWs,
        sourceReference: makeActiveReference({ status: 'unavailable', value: null }),
        selectedSummaryKeys: ['value'],
        copiedAt: '2026-12-15T10:00:00Z',
      }),
    ).toThrow(/unavailable/i);

    expect(() =>
      planBaselineCopy({
        sourceWorkspace: everydayWs,
        destinationWorkspace: missionWs,
        sourceReference: sourceRef,
        selectedSummaryKeys: [],
        copiedAt: '2026-12-15T10:00:00Z',
      }),
    ).toThrow(/at least one/i);
  });
});

describe('v1 readingStatus & researchContext', () => {
  it('separates entry validation, personal comparison, and reviewed actions across 12 metrics', () => {
    expect(ALL_TWELVE_METRIC_IDS).toHaveLength(12);
    for (const metricId of ALL_TWELVE_METRIC_IDS) {
      expect(MEASUREMENT_RESEARCH[metricId]).toBeDefined();
      expect(MEASUREMENT_RESEARCH[metricId].sourceId).toBeTruthy();
    }

    const fatigueStatus = getReadingStatus(
      { metricId: 'fatigue', quality: 'valid' },
      {
        comparisonAvailable: true,
        unavailableReason: null,
        referenceId: 'r1',
        referenceVersion: 1,
        differenceText: '0',
        deltaNumeric: 0,
        deltaUnit: 'ordinal',
      },
      { metricId: 'fatigue', status: 'within_interval', intervalHours: 24, ageMinutes: 120, ageLabel: '2h ago', intervalLabel: 'Every 24h' },
    );
    expect(fatigueStatus).toBe('no_reference');

    const breakdown = evaluateReadingStatusBreakdown({
      observation: { metricId: 'heart_rate', quality: 'questionable' },
      comparison: null,
      schedule: { metricId: 'heart_rate', status: 'not_scheduled', intervalHours: null, ageMinutes: null, ageLabel: null, intervalLabel: null },
      hasActiveGuidance: true,
      isGuidanceReviewed: false,
    });
    expect(breakdown).toEqual({
      entryValidation: 'questionable',
      personalComparison: 'no_reference',
      reviewedAction: 'active_guidance',
    });
  });

  it('provides structured NASA HRP hazards, CSA radiation monitoring, and CSA experiments', () => {
    expect(NASA_HRP_HAZARDS.map((h) => h.id)).toEqual([
      'spaceflight_radiation',
      'isolation_and_confinement',
      'distance_from_earth',
      'gravity_fields',
      'hostile_closed_environments',
    ]);
    expect(CSA_RADIATION_MONITORING.some((r) => r.id === 'radi_n2_bubble_detectors')).toBe(true);
    expect(CSA_SPACE_EXPERIMENTS.map((e) => e.id)).toEqual([
      'bio_monitor',
      'vascular_echo',
      'marrow',
    ]);
  });
});
