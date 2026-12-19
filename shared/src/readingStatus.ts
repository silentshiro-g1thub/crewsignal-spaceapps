import type { Observation } from './contracts';
import type { ObservationComparisonResult } from './references';
import type { ScheduleFreshnessResult } from './timing';

export const READING_STATUSES = {
  near: { label: 'Near reference', icon: '=', description: 'Matches the personal reference at the comparison precision.' },
  differs: { label: 'Differs from reference', icon: '≠', description: 'The comparison shows a difference from the personal reference.' },
  no_reference: { label: 'No reference', icon: '?', description: 'A comparable personal reference is unavailable. Self-report ordinal scales do not use a numeric reference.' },
  stale: { label: 'Stale', icon: '◷', description: 'The optional check-in interval has elapsed since this reading.' },
  not_logged: { label: 'Not logged', icon: '—', description: 'There is no saved reading for this indicator.' },
} as const;

export type ReadingStatus = keyof typeof READING_STATUSES;
export const READING_STATUS_ORDER = Object.keys(READING_STATUSES) as ReadingStatus[];

/**
 * All 12 canonical health indicators supported in CrewSignal v1.
 * Uses existing contracts MetricId names for sleep and body_temperature.
 */
export const ALL_TWELVE_METRIC_IDS = [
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
] as const;

/**
 * Ordinal self-report scales that do not compare against a numeric personal reference.
 */
export const SELF_REPORT_ONLY_METRICS: ReadonlySet<string> = new Set([
  'mood',
  'fatigue',
]);

export type EntryValidationStatus = 'valid' | 'questionable' | 'missing';
export type ReviewedActionStatus = 'none' | 'active_guidance' | 'reviewed';

export interface ReadingStatusBreakdown {
  /** Strictly entry quality/completeness validation, separate from personal comparison. */
  entryValidation: EntryValidationStatus;
  /** Comparison against personal reference or schedule freshness. */
  personalComparison: ReadingStatus;
  /** Whether a reviewed guidance/action item exists for this reading. */
  reviewedAction: ReviewedActionStatus;
}

export function getReadingStatus(
  observation: Pick<Observation, 'metricId' | 'quality'> | null | undefined,
  comparison: ObservationComparisonResult | null,
  schedule: ScheduleFreshnessResult,
): ReadingStatus {
  if (!observation) return 'not_logged';
  if (SELF_REPORT_ONLY_METRICS.has(observation.metricId)) return 'no_reference';
  if (schedule.status === 'past_interval') return 'stale';
  if (!comparison?.comparisonAvailable || comparison.deltaNumeric === null) return 'no_reference';
  return comparison.deltaNumeric === 0 && (comparison.diastolicDeltaNumeric ?? 0) === 0 ? 'near' : 'differs';
}

/**
 * Evaluates entry validation, personal comparison, and reviewed actions as
 * strictly separate layers for any of the 12 health indicators.
 */
export function evaluateReadingStatusBreakdown(params: {
  observation: Pick<Observation, 'metricId' | 'quality'> | null | undefined;
  comparison: ObservationComparisonResult | null;
  schedule: ScheduleFreshnessResult;
  hasActiveGuidance?: boolean;
  isGuidanceReviewed?: boolean;
}): ReadingStatusBreakdown {
  const { observation, comparison, schedule, hasActiveGuidance = false, isGuidanceReviewed = false } = params;

  const entryValidation: EntryValidationStatus = !observation
    ? 'missing'
    : observation.quality === 'valid'
      ? 'valid'
      : 'questionable';

  const personalComparison = getReadingStatus(observation, comparison, schedule);

  const reviewedAction: ReviewedActionStatus = isGuidanceReviewed
    ? 'reviewed'
    : hasActiveGuidance
      ? 'active_guidance'
      : 'none';

  return {
    entryValidation,
    personalComparison,
    reviewedAction,
  };
}
