import {
  RULE_VERSION_SLEEP_ACTION,
  type ActionContent,
  type AppPreferences,
  type EvidenceReference,
  type HelpProcedureCard,
  type Insight,
  type MetricId,
  type Observation,
  type PersonalReference,
} from './contracts';
import { compareObservationToReference, isObservationQualityEligible } from './references';
import { getObservationSortTimestampMs, getObservedMissionDay } from './timing';
import { METRIC_DEFINITIONS } from './metrics';
import { formatObservationDisplay, roundToDecimals } from './conversions';

export const RULE_VERSION_RAISE_READING = 'crewsignal-raise-reading-v1' as const;
export const RAISE_READING_SUGGESTION = 'Consider sharing a scoped report with your crew medical officer or flight surgeon.';
export const RAISE_READING_LIMIT = 'This reflects a pattern in self-logged data and cannot diagnose a health condition.';

export interface ReadingReportScope {
  profileId: string;
  observationIds: string[];
  metricIds: MetricId[];
  startDay: number;
  endDay: number;
}

export interface ReadingToRaise {
  observation: Observation;
  referenceId: string;
  referenceVersion: number;
  differenceText: string;
}

export const RAISE_READING_REASONS = {
  sustained: 'An indicator differed from its personal reference on three consecutive mission days.',
  multiple: 'Multiple indicators differed from their personal references on the same mission day.',
  recheck: 'A flagged reading and its repeat differed from the personal reference in the same direction.',
} as const;

/** Compare current patterns using stored, locked references and observed mission days. */
export function buildRaiseReadingPrompt(params: {
  profileId: string;
  observations: readonly Observation[];
  references: readonly PersonalReference[];
  rechecks?: readonly { flaggedObservationId: string; repeatObservationId: string }[];
}) {
  const observations = params.observations.filter((o) => o.profileId === params.profileId);
  if (observations.length === 0) return null;

  const references = new Map(params.references
    .filter((r) => r.profileId === params.profileId && r.status === 'active' && r.locked)
    .map((r) => [r.metricId, r]));
  const latestDay = observations.reduce((day, o) => Math.max(day, getObservedMissionDay(o)), 1);
  const latestByDay = new Map<number, Map<MetricId, Observation>>();
  const byId = new Map(observations.map((o) => [o.observationId, o]));
  for (const observation of observations) {
    const day = getObservedMissionDay(observation);
    if (observation.metricId === 'mood' || day < latestDay - 2) continue;
    if (observation.timing.kind === 'period' && observation.timing.sleepType !== 'main_sleep') continue;
    const byMetric = latestByDay.get(day) ?? new Map<MetricId, Observation>();
    latestByDay.set(day, byMetric);
    const previous = byMetric.get(observation.metricId);
    if (!previous || getObservationSortTimestampMs(observation) > getObservationSortTimestampMs(previous)
      || (getObservationSortTimestampMs(observation) === getObservationSortTimestampMs(previous)
        && observation.observationId < previous.observationId)) {
      byMetric.set(observation.metricId, observation);
    }
  }

  function difference(observation: Observation, flagged = false) {
    const reference = references.get(observation.metricId);
    if (!reference || reference.selectedObservationIds.includes(observation.observationId)) return null;
    const result = compareObservationToReference(
      flagged ? { ...observation, quality: 'valid' } : observation,
      reference,
    );
    if (!result.comparisonAvailable || !result.differenceText || result.deltaNumeric === null) return null;
    const diastolic = observation.canonical.kind === 'blood_pressure' && reference.value?.kind === 'blood_pressure'
      ? Math.sign(roundToDecimals(observation.canonical.diastolic - reference.value.diastolic, 1))
      : 0;
    const direction = `${Math.sign(result.deltaNumeric)}/${diastolic}`;
    if (direction === '0/0') return null;
    const reading: ReadingToRaise = {
      observation,
      referenceId: reference.referenceId,
      referenceVersion: reference.version,
      differenceText: result.differenceText,
    };
    return { reading, direction };
  }

  const reasons = new Set<keyof typeof RAISE_READING_REASONS>();
  const readings = new Map<string, ReadingToRaise>();
  function add(reason: keyof typeof RAISE_READING_REASONS, ...items: ReadingToRaise[]) {
    reasons.add(reason);
    for (const item of items) readings.set(item.observation.observationId, item);
  }

  const differingToday: ReadingToRaise[] = [];
  for (const observation of latestByDay.get(latestDay)?.values() ?? []) {
    const latest = difference(observation);
    if (!latest) continue;
    differingToday.push(latest.reading);
    const previous = latestByDay.get(latestDay - 1)?.get(observation.metricId);
    const earliest = latestByDay.get(latestDay - 2)?.get(observation.metricId);
    const middle = previous && difference(previous);
    const first = earliest && difference(earliest);
    if (middle?.direction === latest.direction && first?.direction === latest.direction) {
      add('sustained', first.reading, middle.reading, latest.reading);
    }
  }
  if (differingToday.length >= 2) add('multiple', ...differingToday);

  for (const pair of params.rechecks ?? []) {
    const flagged = byId.get(pair.flaggedObservationId);
    const repeat = byId.get(pair.repeatObservationId);
    if (!flagged || !repeat || flagged.metricId !== repeat.metricId
      || getObservedMissionDay(repeat) !== latestDay
      || getObservationSortTimestampMs(flagged) >= getObservationSortTimestampMs(repeat)) continue;
    const initialDifference = difference(flagged, true);
    const repeatedDifference = difference(repeat);
    if (initialDifference && initialDifference.direction === repeatedDifference?.direction) {
      add('recheck', initialDifference.reading, repeatedDifference.reading);
    }
  }

  if (readings.size === 0) return null;
  const sortedReadings = [...readings.values()].sort((a, b) =>
    getObservationSortTimestampMs(a.observation) - getObservationSortTimestampMs(b.observation)
    || a.observation.observationId.localeCompare(b.observation.observationId));
  const reportScope: ReadingReportScope = {
    profileId: params.profileId,
    observationIds: sortedReadings.map(({ observation }) => observation.observationId),
    metricIds: [...new Set(sortedReadings.map(({ observation }) => observation.metricId))],
    startDay: getObservedMissionDay(sortedReadings[0]!.observation),
    endDay: latestDay,
  };
  return { ruleVersion: RULE_VERSION_RAISE_READING, reasons: [...reasons], readings: sortedReadings, reportScope };
}

export const EVIDENCE_CHECKED_DATE = '2026-11-13' as const;

export const METRIC_ACTION_IDS = {
  heart_rate: 'action-review-pulse',
  blood_pressure: 'action-review-blood-pressure',
  blood_glucose: 'action-review-glucose',
  body_temperature: 'action-review-temperature',
  sleep: 'action-review-sleep-routine',
  mood: 'action-review-mood-context',
  oxygen_saturation: 'action-review-oxygen-saturation',
  respiratory_rate: 'action-review-respiratory-rate',
  fluid_intake: 'action-review-fluid-intake',
  physical_activity: 'action-review-physical-activity',
  body_weight: 'action-review-body-weight',
  fatigue: 'action-review-fatigue-context',
} as const satisfies Record<MetricId, string>;

/**
 * Canonical offline evidence registry. Each record carries its verification date.
 * The app bundles original attributed summaries and links to the publishers.
 */
export const EVIDENCE_REGISTRY: Record<string, EvidenceReference> = {
  'nasa-sleep-risk': {
    sourceId: 'nasa-sleep-risk',
    title: 'Risk from Inadequate Sleep and Irregular Schedules',
    shortTitle: 'NASA sleep & schedules',
    publisher: 'NASA Human Research Program',
    url: 'https://www.nasa.gov/reference/risk-from-inadequate-sleep-and-irregular-schedules/',
    checkedDate: EVIDENCE_CHECKED_DATE,
    sourceUpdatedDate: '2025-05-16',
    summaryVersion: 'Version 1',
    summaryText:
      'NASA research describes how irregular schedules, shifting work demands, and disrupted sleep environments can reduce total sleep and affect crew performance.',
    limitations:
      'General spaceflight research context only; not individualized medical diagnosis, duty-fitness clearance, or schedule authorization.',
    cachedAvailable: true,
    offlineAccessNote: 'Available offline: summary',
    knownUpdateAvailableVersion: null,
    knownUpdateCheckedDate: null,
    relatedMetricIds: ['sleep', 'mood'],
    relatedActionIds: ['action-review-sleep-routine'],
  },
  'nasa-seven-ways-sleep': {
    sourceId: 'nasa-seven-ways-sleep',
    title: 'Seven Ways Astronauts Improve Sleep',
    shortTitle: 'Seven ways astronauts improve sleep',
    publisher: 'NASA Station Mission Feature',
    url: 'https://www.nasa.gov/missions/station/seven-ways-astronauts-improve-sleep-may-help-you-snooze-better-on-earth/',
    checkedDate: EVIDENCE_CHECKED_DATE,
    sourceUpdatedDate: null,
    summaryVersion: 'Version 1',
    summaryText:
      'Educational NASA mission guidance highlighting consistent sleep schedules, light/dark cues, quiet rest environments, and noting sleep interruptions.',
    limitations:
      'Educational habit context only; does not prescribe hours, lighting doses, caffeine timing, or medications.',
    cachedAvailable: true,
    offlineAccessNote: 'Available offline: summary',
    knownUpdateAvailableVersion: null,
    knownUpdateCheckedDate: null,
    relatedMetricIds: ['sleep'],
    relatedActionIds: ['action-review-sleep-routine'],
  },
  'nasa-standard-measures': {
    sourceId: 'nasa-standard-measures',
    title: 'NASA Standard Measures',
    shortTitle: 'NASA Standard Measures',
    publisher: 'NASA Human Research Program',
    url: 'https://www.nasa.gov/reference/standard-measures/',
    checkedDate: EVIDENCE_CHECKED_DATE,
    sourceUpdatedDate: null,
    summaryVersion: 'Version 1',
    summaryText:
      'Defines core physiological, behavioral, and sleep-wake observation domains collected across spaceflight research campaigns so distinct indicators stay contextualized.',
    limitations:
      'Research campaign framework; CrewSignal is an independent manual-entry prototype and does not adopt full study cadence or clinical validation.',
    cachedAvailable: true,
    offlineAccessNote: 'Available offline: summary',
    knownUpdateAvailableVersion: null,
    knownUpdateCheckedDate: null,
    relatedMetricIds: [
      'heart_rate',
      'blood_pressure',
      'blood_glucose',
      'body_temperature',
      'sleep',
      'mood',
      'respiratory_rate',
    ],
    relatedActionIds: [
      'action-review-sleep-routine',
      'action-check-measurement-context',
      'action-review-respiratory-rate',
    ],
  },
  'nasa-hrp-hazards': {
    sourceId: 'nasa-hrp-hazards',
    title: 'Five Hazards of Human Spaceflight',
    shortTitle: 'NASA HRP hazards',
    publisher: 'NASA Human Research Program',
    url: 'https://www.nasa.gov/hrp/hazards/',
    checkedDate: EVIDENCE_CHECKED_DATE,
    sourceUpdatedDate: null,
    summaryVersion: 'Version 1',
    summaryText:
      'Frames spaceflight health risks across radiation, isolation and confinement, distance from Earth, gravity fields, and hostile closed environments.',
    limitations:
      'High-level mission hazard framing; does not establish autonomous diagnosis or EVA readiness.',
    cachedAvailable: true,
    offlineAccessNote: 'Available offline: summary',
    knownUpdateAvailableVersion: null,
    knownUpdateCheckedDate: null,
    relatedMetricIds: ['heart_rate', 'blood_pressure', 'sleep', 'mood', 'fluid_intake'],
    relatedActionIds: ['action-review-fluid-intake'],
  },
  'nasa-hrp-risks': {
    sourceId: "nasa-hrp-risks",
    title: "Risks of Human Spaceflight",
    shortTitle: "NASA HRP risks",
    publisher: "NASA Human Research Program",
    url: "https://www.nasa.gov/hrp/risks/",
    checkedDate: "2026-11-14",
    sourceUpdatedDate: null,
    summaryVersion: "Version 1",
    summaryText: "NASA groups the risks it studies by the ways spaceflight can affect crew health and performance, including changes to the cardiovascular, immune and musculoskeletal systems.",
    limitations: "The overview describes risks across missions. It cannot determine a crew member's risk from a check-in.",
    cachedAvailable: true,
    offlineAccessNote: "Available offline: summary",
    knownUpdateAvailableVersion: null,
    knownUpdateCheckedDate: null,
    relatedMetricIds: ['oxygen_saturation', 'body_weight'],
    relatedActionIds: ['action-review-oxygen-saturation', 'action-review-body-weight'],
  },
  'nasa-ongoing-hrp-research': {
    sourceId: "nasa-ongoing-hrp-research",
    title: "Ongoing HRP Research",
    shortTitle: "NASA HRP research",
    publisher: "NASA Human Research Program",
    url: "https://www.nasa.gov/hrp/ongoing-hrp-research/",
    checkedDate: "2026-11-14",
    sourceUpdatedDate: null,
    summaryVersion: "Version 1",
    summaryText: "NASA lists studies that collect crew health and performance data. ARCHeR combines wearable activity and sleep data with crew feedback to study sleep in flight.",
    limitations: "Study methods and equipment differ from self-reported sleep and mood check-ins.",
    cachedAvailable: true,
    offlineAccessNote: "Available offline: summary",
    knownUpdateAvailableVersion: null,
    knownUpdateCheckedDate: null,
    relatedMetricIds: ['fatigue'],
    relatedActionIds: ['action-review-fatigue-context'],
  },
  'csa-radiation-monitoring': {
    sourceId: "csa-radiation-monitoring",
    title: "Monitoring radiation for astronaut health",
    shortTitle: "CSA radiation monitoring",
    publisher: "Canadian Space Agency",
    url: "https://www.asc-csa.gc.ca/eng/news/articles/2026/2026-02-26-monitoring-radiation-astronaut-health.asp",
    checkedDate: "2026-11-14",
    sourceUpdatedDate: "2026-02-26",
    summaryVersion: "Version 1",
    summaryText: "The Canadian Active Neutron Spectrometer (CANS) is a dedicated instrument designed to measure neutron radiation exposure in space.",
    limitations: "The instrument measures the neutron component of radiation. CrewSignal has no radiation measurement or exposure estimate.",
    cachedAvailable: true,
    offlineAccessNote: "Available offline: summary",
    knownUpdateAvailableVersion: null,
    knownUpdateCheckedDate: null,
    relatedMetricIds: [],
    relatedActionIds: [],
  },
  'csa-iss-experiments': {
    sourceId: "csa-iss-experiments",
    title: "Why do we conduct science experiments in space?",
    shortTitle: "CSA space experiments",
    publisher: "Canadian Space Agency",
    url: "https://www.asc-csa.gc.ca/eng/iss/science/why-do-we-conduct-science-experiments-in-space.asp",
    checkedDate: "2026-11-14",
    sourceUpdatedDate: null,
    summaryVersion: "Version 1",
    summaryText: "Researchers use the International Space Station to study health changes in weightlessness and prepare for longer missions, with some findings also informing research on Earth.",
    limitations: "The explainer describes research goals. It provides no interpretation thresholds for individual check-ins.",
    cachedAvailable: true,
    offlineAccessNote: "Available offline: summary",
    knownUpdateAvailableVersion: null,
    knownUpdateCheckedDate: null,
    relatedMetricIds: ['physical_activity'],
    relatedActionIds: ['action-review-physical-activity'],
  },
  'nasa-human-research-roadmap': {
    sourceId: 'nasa-human-research-roadmap',
    title: 'NASA Human Research Roadmap — Risks',
    shortTitle: 'Human Research Roadmap',
    publisher: 'NASA Human Research Program',
    url: 'https://humanresearchroadmap.nasa.gov/risks/',
    checkedDate: EVIDENCE_CHECKED_DATE,
    sourceUpdatedDate: null,
    summaryVersion: 'Version 1',
    summaryText:
      'Catalogs documented spaceflight human-system risks and research gaps, informing conservative separation between observation logging and clinical claims.',
    limitations:
      'Research gap inventory; hazard documentation does not authorize an individual clinical recommendation.',
    cachedAvailable: true,
    offlineAccessNote: 'Available offline: summary',
    knownUpdateAvailableVersion: null,
    knownUpdateCheckedDate: null,
    relatedMetricIds: ['heart_rate', 'blood_pressure', 'sleep', 'mood'],
    relatedActionIds: [],
  },
  'nasa-isolation-standard-measures': {
    sourceId: 'nasa-isolation-standard-measures',
    title: 'Isolation Standard Measures Manuscript (IAC 2022)',
    shortTitle: 'Isolation Standard Measures',
    publisher: 'NASA Technical Reports Server (NTRS)',
    url: 'https://ntrs.nasa.gov/api/citations/20220013722/downloads/IAC_ISM-2022-manuscript-final.pdf',
    checkedDate: EVIDENCE_CHECKED_DATE,
    sourceUpdatedDate: null,
    summaryVersion: 'Version 1',
    summaryText:
      'Describes sleep diaries and distinct psychological/cognitive instruments used in analog isolation studies, motivating period-only sleep logging and honest custom mood scope.',
    limitations:
      'CrewSignal uses a custom single-item mood scale (crewsignal-mood-v1) rather than POMS/PANAS or validated cognitive batteries.',
    cachedAvailable: true,
    offlineAccessNote: 'Available offline: summary',
    knownUpdateAvailableVersion: null,
    knownUpdateCheckedDate: null,
    relatedMetricIds: ['sleep', 'mood'],
    relatedActionIds: [],
  },
  'cdc-nhanes-glucose': {
    sourceId: 'cdc-nhanes-glucose',
    title: 'CDC NHANES 2021–2022 Laboratory Procedure Manual — GLU-L-MET-508',
    shortTitle: 'CDC NHANES glucose units',
    publisher: 'Centers for Disease Control and Prevention (CDC)',
    url: 'https://wwwn.cdc.gov/nchs/data/nhanes/public/2021/labmethods/GLU-L-MET-508.pdf',
    checkedDate: EVIDENCE_CHECKED_DATE,
    sourceUpdatedDate: null,
    summaryVersion: 'Version 1',
    summaryText:
      'Establishes the unit conversion factor used in CrewSignal: mmol/L × 18.02 = mg/dL (and exact reciprocal for mg/dL to mmol/L).',
    limitations:
      'Supports unit conversion arithmetic only; not a clinical threshold, sampling protocol, or mission-applicability rule.',
    cachedAvailable: true,
    offlineAccessNote: 'Available offline: summary',
    knownUpdateAvailableVersion: null,
    knownUpdateCheckedDate: null,
    relatedMetricIds: ['blood_glucose'],
    relatedActionIds: ['action-check-measurement-context'],
  },
  'nist-temperature-units': {
    sourceId: 'nist-temperature-units',
    title: 'NIST SI Units: Temperature',
    shortTitle: 'NIST temperature units',
    publisher: 'National Institute of Standards and Technology (NIST)',
    url: 'https://www.nist.gov/pml/owm/si-units-temperature',
    checkedDate: EVIDENCE_CHECKED_DATE,
    sourceUpdatedDate: null,
    summaryVersion: 'Version 1',
    summaryText:
      'Defines the exact Celsius/Fahrenheit equations used in CrewSignal: F = C × 1.8 + 32 and C = (F − 32) / 1.8.',
    limitations:
      'Unit conversion standard only; does not validate thermometer site compatibility or clinical fever cutoffs.',
    cachedAvailable: true,
    offlineAccessNote: 'Available offline: summary',
    knownUpdateAvailableVersion: null,
    knownUpdateCheckedDate: null,
    relatedMetricIds: ['body_temperature'],
    relatedActionIds: ['action-check-measurement-context'],
  },
  "nlm-pulse": {
    sourceId: "nlm-pulse",
    title: "Pulse",
    shortTitle: "Pulse",
    publisher: "MedlinePlus",
    url: "https://medlineplus.gov/ency/article/003399.htm",
    checkedDate: "2026-11-14",
    sourceUpdatedDate: null,
    summaryVersion: "Version 1",
    summaryText: "Describes what pulse measures and how to count it at the wrist.",
    limitations: "Background for the check-in. Follow approved mission procedures for measurements.",
    cachedAvailable: true,
    offlineAccessNote: "Available offline: summary",
    knownUpdateAvailableVersion: null,
    knownUpdateCheckedDate: null,
    relatedMetricIds: [
      "heart_rate"
    ],
    relatedActionIds: [METRIC_ACTION_IDS.heart_rate]
  },
  "aha-blood-pressure": {
    sourceId: "aha-blood-pressure",
    title: "Home Blood Pressure Monitoring",
    shortTitle: "Home Blood Pressure Monitoring",
    publisher: "American Heart Association",
    url: "https://www.heart.org/en/health-topics/high-blood-pressure/understanding-blood-pressure-readings/monitoring-your-blood-pressure-at-home",
    checkedDate: "2026-11-14",
    sourceUpdatedDate: null,
    summaryVersion: "Version 1",
    summaryText: "Explains upper-arm cuff use and the two blood pressure numbers.",
    limitations: "Background for the check-in. Follow approved mission procedures for measurements.",
    cachedAvailable: true,
    offlineAccessNote: "Available offline: summary",
    knownUpdateAvailableVersion: null,
    knownUpdateCheckedDate: null,
    relatedMetricIds: [
      "blood_pressure"
    ],
    relatedActionIds: [METRIC_ACTION_IDS.blood_pressure]
  },
  "nasa-standing-risk": {
    sourceId: "nasa-standing-risk",
    title: "Orthostatic Intolerance Technical Brief",
    shortTitle: "Orthostatic Intolerance Technical Brief",
    publisher: "NASA",
    url: "https://www.nasa.gov/wp-content/uploads/2023/03/orthostatic-intolerance-technical-brief-ochmo.pdf",
    checkedDate: "2026-11-14",
    sourceUpdatedDate: null,
    summaryVersion: "Version 1",
    summaryText: "Describes heart rate and blood pressure responses when returning to gravity.",
    limitations: "Background for the check-in. Follow approved mission procedures for measurements.",
    cachedAvailable: true,
    offlineAccessNote: "Available offline: summary",
    knownUpdateAvailableVersion: null,
    knownUpdateCheckedDate: null,
    relatedMetricIds: [
      "heart_rate",
      "blood_pressure"
    ],
    relatedActionIds: []
  },
  "fda-glucose-meter": {
    sourceId: "fda-glucose-meter",
    title: "Blood Glucose Monitoring Devices",
    shortTitle: "Blood Glucose Monitoring Devices",
    publisher: "FDA",
    url: "https://www.fda.gov/medical-devices/in-vitro-diagnostics/blood-glucose-monitoring-devices",
    checkedDate: "2026-11-14",
    sourceUpdatedDate: null,
    summaryVersion: "Version 1",
    summaryText: "Explains what glucose meters measure and how to use a meter and test strip.",
    limitations: "Background for the check-in. Follow approved mission procedures for measurements.",
    cachedAvailable: true,
    offlineAccessNote: "Available offline: summary",
    knownUpdateAvailableVersion: null,
    knownUpdateCheckedDate: null,
    relatedMetricIds: [
      "blood_glucose"
    ],
    relatedActionIds: [METRIC_ACTION_IDS.blood_glucose]
  },
  "nasa-human-adaptation": {
    sourceId: "nasa-human-adaptation",
    title: "Human Adaptation to Spaceflight",
    shortTitle: "Human Adaptation to Spaceflight",
    publisher: "NASA",
    url: "https://www.nasa.gov/wp-content/uploads/2024/08/human-adaptation-2021-final-b.pdf",
    checkedDate: "2026-11-14",
    sourceUpdatedDate: null,
    summaryVersion: "Version 1",
    summaryText: "Reviews limited evidence on changes in how the body handles blood sugar during spaceflight.",
    limitations: "Background for the check-in. Follow approved mission procedures for measurements.",
    cachedAvailable: true,
    offlineAccessNote: "Available offline: summary",
    knownUpdateAvailableVersion: null,
    knownUpdateCheckedDate: null,
    relatedMetricIds: [
      "blood_glucose"
    ],
    relatedActionIds: []
  },
  "nlm-temperature": {
    sourceId: "nlm-temperature",
    title: "Temperature Measurement",
    shortTitle: "Temperature Measurement",
    publisher: "MedlinePlus",
    url: "https://medlineplus.gov/ency/article/003400.htm",
    checkedDate: "2026-11-14",
    sourceUpdatedDate: null,
    summaryVersion: "Version 1",
    summaryText: "Explains how to measure body temperature and why measurement site matters.",
    limitations: "Background for the check-in. Follow approved mission procedures for measurements.",
    cachedAvailable: true,
    offlineAccessNote: "Available offline: summary",
    knownUpdateAvailableVersion: null,
    knownUpdateCheckedDate: null,
    relatedMetricIds: [
      "body_temperature"
    ],
    relatedActionIds: [METRIC_ACTION_IDS.body_temperature]
  },
  "nasa-body-temperature": {
    sourceId: "nasa-body-temperature",
    title: "Monitoring Astronaut Body Temperature",
    shortTitle: "Monitoring Astronaut Body Temperature",
    publisher: "NASA",
    url: "https://www.nasa.gov/help-nasa-find-practical-ways-to-monitor-astronaut-body-temperature-in-low-earth-orbit/",
    checkedDate: "2026-11-14",
    sourceUpdatedDate: null,
    summaryVersion: "Version 1",
    summaryText: "Summarizes early evidence about temperature changes during exercise in low gravity.",
    limitations: "Background for the check-in. Follow approved mission procedures for measurements.",
    cachedAvailable: true,
    offlineAccessNote: "Available offline: summary",
    knownUpdateAvailableVersion: null,
    knownUpdateCheckedDate: null,
    relatedMetricIds: [
      "body_temperature"
    ],
    relatedActionIds: []
  },
  "nih-sleep-diary": {
    sourceId: "nih-sleep-diary",
    title: "Sleep Diary",
    shortTitle: "Sleep Diary",
    publisher: "NHLBI, NIH",
    url: "https://www.nhlbi.nih.gov/resources/sleep-diary",
    checkedDate: "2026-11-14",
    sourceUpdatedDate: null,
    summaryVersion: "Version 1",
    summaryText: "Provides a diary for recording how much and how well you slept.",
    limitations: "Background for the check-in. Follow approved mission procedures for measurements.",
    cachedAvailable: true,
    offlineAccessNote: "Available offline: summary",
    knownUpdateAvailableVersion: null,
    knownUpdateCheckedDate: null,
    relatedMetricIds: [
      "sleep"
    ],
    relatedActionIds: []
  },
  "nasa-behavioral-measures": {
    sourceId: "nasa-behavioral-measures",
    title: "Standardized Behavioral Measures for Exploration Missions",
    shortTitle: "Standardized Behavioral Measures for Exploration Missions",
    publisher: "NASA Human Research Roadmap",
    url: "https://humanresearchroadmap.nasa.gov/Tasks/task.aspx?i=1623",
    checkedDate: "2026-11-14",
    sourceUpdatedDate: null,
    summaryVersion: "Version 1",
    summaryText: "Identifies self-reported mood as one of several behavioral health indicators.",
    limitations: "Background for the check-in. Follow approved mission procedures for measurements.",
    cachedAvailable: true,
    offlineAccessNote: "Available offline: summary",
    knownUpdateAvailableVersion: null,
    knownUpdateCheckedDate: null,
    relatedMetricIds: [
      "mood"
    ],
    relatedActionIds: [METRIC_ACTION_IDS.mood]
  },
};

export const EVIDENCE_LIST: readonly EvidenceReference[] = Object.values(EVIDENCE_REGISTRY);

function measurementAction(
  metricId: Exclude<MetricId, 'sleep'>,
  title: string,
  applicability: string,
  steps: string[],
  sourceId: string,
): ActionContent {
  const actionId = METRIC_ACTION_IDS[metricId];
  return {
    actionId,
    title,
    category: 'educational',
    badgeLabel: 'Educational · Prototype',
    enabled: true,
    disabledReason: null,
    applicability,
    limitation: 'For reviewing your log. This step cannot diagnose a condition or determine treatment.',
    triggerSummary: metricId === 'mood'
      ? 'Review context alongside your mood history.'
      : 'Use this step to review how you logged the reading. A personalized comparison requires a compatible reference.',
    steps,
    sourceIds: [sourceId],
    sourceVersion: 'Version 1',
    ruleId: `rule-${metricId.replaceAll('_', '-')}-context`,
    ruleVersion: `crewsignal-${metricId.replaceAll('_', '-')}-guidance-v1`,
    reviewStatus: 'reviewed_educational',
  };
}

export const ACTION_CONTENT_REGISTRY: Record<string, ActionContent> = {
  'action-review-sleep-routine': {
    actionId: 'action-review-sleep-routine',
    title: 'Review sleep routine',
    category: 'educational',
    badgeLabel: 'Educational · Prototype',
    enabled: true,
    disabledReason: null,
    applicability: 'Use your approved mission procedures for individual decisions.',
    limitation:
      'This comparison describes your entry; it does not assess fitness for duty or prescribe hours, medications, caffeine, lighting doses, or schedule changes.',
    triggerSummary: 'Compare a Main sleep entry with your personal sleep reference when the method and context match.',
    steps: [
      'Check the recorded sleep period and whether any sleep window included awake time.',
      'Review your approved rest schedule for recent shift changes or irregular timing.',
      'Note interruptions or environmental context for your available mission support.',
    ],
    sourceIds: ['nasa-sleep-risk', 'nasa-seven-ways-sleep', 'nasa-standard-measures'],
    sourceVersion: 'Version 1',
    ruleId: 'rule-sleep-vs-reference',
    ruleVersion: RULE_VERSION_SLEEP_ACTION,
    reviewStatus: 'reviewed_educational',
  },
  [METRIC_ACTION_IDS.heart_rate]: measurementAction(
    'heart_rate', 'Review pulse measurement',
    'Activity and the way you count your pulse can affect how comparable readings are.',
    ['If you repeat the reading, rest first and use the same counting method. Note recent activity in the log.'],
    'nlm-pulse',
  ),
  [METRIC_ACTION_IDS.blood_pressure]: measurementAction(
    'blood_pressure', 'Review cuff setup',
    'Cuff placement, arm support and posture affect the measurement context.',
    ['Check the cuff placement and arm support. Record the posture and keep both numbers together.'],
    'aha-blood-pressure',
  ),
  [METRIC_ACTION_IDS.blood_glucose]: measurementAction(
    'blood_glucose', 'Review glucose measurement context',
    'Meter technique and meal timing help you compare entries taken under similar conditions.',
    ['Check the meter and test-strip instructions. Note when you last ate and keep the original unit in the log.'],
    'fda-glucose-meter',
  ),
  [METRIC_ACTION_IDS.body_temperature]: measurementAction(
    'body_temperature', 'Review temperature measurement site',
    'Readings taken at different sites can differ.',
    ['Record the thermometer type and measurement site. Use the same site and method if you repeat the reading.'],
    'nlm-temperature',
  ),
  [METRIC_ACTION_IDS.mood]: measurementAction(
    'mood', 'Review mood context',
    'A note about recent sleep or workload can help you remember the context of a self-report.',
    ['Review your mood history and note relevant sleep or workload changes alongside the entry.'],
    'nasa-behavioral-measures',
  ),
  [METRIC_ACTION_IDS.oxygen_saturation]: measurementAction(
    'oxygen_saturation', 'Review oxygen saturation reading context',
    'Sensor placement, motion, and extremity warmth affect pulse oximetry readings.',
    ['Confirm sensor fit, warm hands if cold, stay still, and log a repeat reading under the same method.'],
    'nasa-hrp-risks',
  ),
  [METRIC_ACTION_IDS.respiratory_rate]: measurementAction(
    'respiratory_rate', 'Review respiratory rate reading context',
    'Recent exertion and short counting windows can shift breathing rate readings.',
    ['Sit calmly for a few minutes and repeat using the same counting window or wearable method.'],
    'nasa-standard-measures',
  ),
  [METRIC_ACTION_IDS.fluid_intake]: measurementAction(
    'fluid_intake', 'Review fluid intake log completeness',
    'Incomplete entries can make daily hydration appear lower than actual intake.',
    ['Check whether all drinks for the day were recorded with the correct volume unit.'],
    'nasa-hrp-hazards',
  ),
  [METRIC_ACTION_IDS.physical_activity]: measurementAction(
    'physical_activity', 'Review physical activity context',
    'Schedule changes and equipment availability affect daily movement and exercise logs.',
    ['Note the activity type and any schedule or equipment constraints affecting this period.'],
    'csa-iss-experiments',
  ),
  [METRIC_ACTION_IDS.body_weight]: measurementAction(
    'body_weight', 'Review body weight measurement context',
    'Time of day, hydration, clothing, and device calibration affect weight comparisons.',
    ['Record the device and conditions, and review changes across multiple days rather than a single entry.'],
    'nasa-hrp-risks',
  ),
  [METRIC_ACTION_IDS.fatigue]: measurementAction(
    'fatigue', 'Review fatigue self-report context',
    'Perceived fatigue is shaped by sleep continuity, workload, and recovery windows.',
    ['Review your fatigue history alongside recent sleep duration and workload notes.'],
    'nasa-ongoing-hrp-research',
  ),
  'action-check-measurement-context': {
    actionId: 'action-check-measurement-context',
    title: 'Check measurement context',
    category: 'data_quality',
    badgeLabel: 'Data quality',
    enabled: true,
    disabledReason: null,
    applicability:
      'Applies whenever measurement method, resting context, or input units are missing or differ from your reference.',
    limitation:
      'Improves log comparability only; does not interpret values clinically.',
    triggerSummary:
      'Triggered when an entry has method "Not specified" or differs from active reference context.',
    steps: [
      'Confirm the instrument method and resting/post-exercise context if known.',
      'Keep original entered units and timestamps intact when reviewing conversions.',
      'Only compare observations recorded with compatible methods and contexts.',
    ],
    sourceIds: ['nasa-standard-measures', 'cdc-nhanes-glucose', 'nist-temperature-units'],
    sourceVersion: 'Version 1',
    ruleId: 'rule-measurement-quality',
    ruleVersion: 'crewsignal-quality-v1',
    reviewStatus: 'reviewed_educational',
  },
  'action-clinical-procedure-slot': {
    actionId: 'action-clinical-procedure-slot',
    title: 'Mission procedures',
    category: 'clinical_procedure',
    badgeLabel: 'Not configured',
    enabled: false,
    disabledReason:
      'Clinical treatment or mission-specific procedure guidance remains disabled unless applicable reviewed mission content is supplied.',
    applicability: 'Requires applicable reviewed content from your mission operations team.',
    limitation:
      'No clinical triage, dosing, or unreviewed medical procedure is included in the default prototype.',
    triggerSummary: 'Disabled until reviewed mission-specific procedures are configured.',
    steps: [],
    sourceIds: [],
    sourceVersion: 'Unconfigured',
    ruleId: 'rule-clinical-slot-disabled',
    ruleVersion: 'crewsignal-clinical-gate-v1',
    reviewStatus: 'disabled_unreviewed',
  },
};

export const ACTION_CONTENT_LIST: readonly ActionContent[] = Object.values(
  ACTION_CONTENT_REGISTRY,
);

export function getMetricAction(metricId: MetricId): ActionContent {
  return ACTION_CONTENT_REGISTRY[METRIC_ACTION_IDS[metricId]]!;
}

export const DEFAULT_UNCONFIGURED_HELP: HelpProcedureCard = {
  mode: 'unconfigured',
  statusTitle: 'Mission-specific guidance not configured',
  fixtureBanner: null,
  versionLabel: null,
  cachedAvailable: true,
  body: 'Use your approved onboard procedures and available mission support. This prototype cannot assess urgency or contact support.',
  steps: [
    'Consult your approved onboard medical and flight-crew procedures.',
    'Use your available mission support channel outside this prototype if needed.',
    'Help stays available offline without completing a check-in or baseline.',
  ],
  limitation:
    'No diagnosis, clinician directory, phone number, chat channel, or Send delivery is configured in CrewSignal.',
  offlineFacts: [
    'Cached research summaries are available offline.',
    'No mission procedure is stored.',
    'No check-in or reference is required to open Help.',
  ],
};

export const CONFIGURED_HELP_TEST_FIXTURE: HelpProcedureCard = {
  mode: 'configured_fixture',
  statusTitle: 'Configured Help',
  fixtureBanner: 'Example procedure card · Test fixture',
  versionLabel: 'Version demo 1 · Cached example',
  cachedAvailable: true,
  body: 'Example content for navigation and offline access testing only. Real mission guidance requires supplied applicable reviewed content before enabling it.',
  contactRoute: 'Example contact route (test fixture only): use the onboard mission communications channel to reach the crew medical officer.',
  steps: [
    'Verify the local cached procedure version and check date before relying on offline copy.',
    'Follow your team-supplied onboard procedure document rather than this test placeholder.',
  ],
  limitation:
    'Test fixture only: no approved medical steps, clinician contact, or authority are fabricated.',
  offlineFacts: [
    'Example procedure card · Test fixture is cached locally.',
    'Cached research summaries are available offline.',
    'Real mission guidance requires supplied reviewed content.',
  ],
};

export function resolveHelpContent(
  helpMode: AppPreferences['helpMode'],
): HelpProcedureCard {
  return helpMode === 'configured_fixture'
    ? CONFIGURED_HELP_TEST_FIXTURE
    : DEFAULT_UNCONFIGURED_HELP;
}

export function describeMissionContact(helpMode: AppPreferences['helpMode']): string {
  return resolveHelpContent(helpMode).contactRoute ?? 'No mission contact route is configured in Help.';
}

/**
 * Builds version-pinned guidance when the reading has a compatible reference.
 */
export function buildMetricInsight(metricId: MetricId, params: {
  observation: Observation;
  reference: PersonalReference | null;
  createdAtUtc: string;
}): Insight | null {
  const { observation, reference, createdAtUtc } = params;
  if (observation.metricId !== metricId || !reference || reference.metricId !== metricId ||
      reference.profileId !== observation.profileId) return null;
  const cmp = compareObservationToReference(observation, reference);
  if (!cmp.comparisonAvailable) return null;
  const action = getMetricAction(metricId);

  const sourceVersions: Record<string, string> = {};
  for (const sid of action.sourceIds) {
    const version = EVIDENCE_REGISTRY[sid]?.summaryVersion;
    if (!version?.trim()) return null;
    sourceVersions[sid] = version;
  }

  const display = formatObservationDisplay(observation, { blood_glucose: 'mg/dL', body_temperature: 'C' });
  const reading = metricId === 'sleep' ? display.valueOnlyText : display.enteredText;
  const difference = metricId === 'sleep' && cmp.deltaNumeric === 0
    ? 'Matches personal reference'
    : cmp.differenceText;

  return {
    insightId: `insight-${observation.observationId}-refv${cmp.referenceVersion ?? 0}-${action.ruleVersion}`,
    profileId: observation.profileId,
    metricId,
    observationId: observation.observationId,
    referenceId: cmp.referenceId,
    referenceVersion: cmp.referenceVersion,
    ruleId: action.ruleId,
    ruleVersion: action.ruleVersion,
    sourceIds: action.sourceIds,
    sourceVersions,
    comparisonAvailable: cmp.comparisonAvailable,
    unavailableReason: cmp.unavailableReason,
    summary: `${METRIC_DEFINITIONS[metricId].name} ${reading} · ${difference}`,
    differenceText: cmp.differenceText,
    deltaNumeric: cmp.deltaNumeric,
    deltaUnit: cmp.deltaUnit,
    status: 'active',
    reviewedAtUtc: null,
    createdAtUtc,
  };
}

export function buildSleepInsight(params: Parameters<typeof buildMetricInsight>[1]): Insight | null {
  return buildMetricInsight('sleep', params);
}

/**
 * Marks an Insight as reviewed for its specific observation/reference/rule/source version.
 * Never alters observations, clears health risk, or suppresses future observations.
 */
export function markInsightReviewed(
  insight: Insight,
  reviewedAtUtc: string,
): Insight {
  const identity = guidanceReviewIdentity(insight);
  if (!identity) throw new Error('Cannot review guidance with incomplete identity or source versions.');
  return {
    ...insight,
    sourceIds: [...insight.sourceIds],
    sourceVersions: { ...insight.sourceVersions },
    insightId: identity,
    status: 'reviewed',
    reviewedAtUtc,
  };
}

/**
 * Checks whether a saved review acknowledgement applies to a newer observation or version.
 * Canonical profile/observation/reference/rule/source identity. Incomplete legacy tuples
 * remain history and cannot establish a current acknowledgement.
 */
export function guidanceReviewIdentity(insight: Partial<Insight>): string | null {
  const { profileId, observationId, referenceId, referenceVersion, ruleId, ruleVersion, sourceIds, sourceVersions } = insight;
  if (!profileId || !observationId || !ruleId || !ruleVersion || !sourceIds?.length || !sourceVersions) return null;
  if (!(referenceId === null && referenceVersion === null) &&
      !(typeof referenceId === 'string' && referenceId.length > 0 && typeof referenceVersion === 'number' && Number.isInteger(referenceVersion) && referenceVersion > 0)) return null;
  const ids = [...new Set(sourceIds)].sort();
  if (ids.length !== sourceIds.length || Object.keys(sourceVersions).length !== ids.length ||
      ids.some(id => !id || typeof sourceVersions[id] !== 'string' || !sourceVersions[id]!.trim())) return null;
  return 'guidance-review:' + encodeURIComponent(JSON.stringify([
    profileId, observationId, referenceId, referenceVersion, ruleId, ruleVersion,
    ids.map(id => [id, sourceVersions[id]]),
  ]));
}

export function isInsightReviewCurrent(reviewed: Partial<Insight>, current: Insight): boolean {
  const identity = guidanceReviewIdentity(current);
  return !!identity && reviewed.status === 'reviewed' && !!reviewed.reviewedAtUtc &&
    guidanceReviewIdentity(reviewed) === identity;
}

export function findCurrentInsightReview(reviews: readonly Partial<Insight>[], current: Insight | null): Partial<Insight> | null {
  return current ? reviews.find(review => isInsightReviewCurrent(review, current)) ?? null : null;
}

export type GuidanceApplicability = 'everyday' | 'mission' | 'both';
export type GuidanceWorkspaceKind = 'everyday' | 'mission' | 'demo';
export type GuidanceLayer = 'entry_validation' | 'personal_comparison' | 'reviewed_action';
export type GuidanceAvailableAction = 'recheck' | 'dismiss' | 'prepare_report';
export type EvidenceWithStatus = EvidenceReference & { status?: 'active' | 'retired' };

export interface GuidanceRuleSpec {
  ruleId: string;
  ruleVersion: string;
  eligibleMetrics: readonly string[];
  minimumCoverage: {
    minObservations: number;
    minDistinctDays?: number;
    windowDays: number;
  };
  meaningfulDifference: {
    metricUnit: string;
    absoluteThreshold: number;
    diastolicThreshold?: number;
    description: string;
  };
  exclusions: readonly string[];
  cooldownHours: number;
  sourceIds: readonly string[];
  reviewDate: string;
  applicability: GuidanceApplicability;
  isHeuristic: boolean;
  subjectReviewApproved: boolean;
  layer: GuidanceLayer;
  title: string;
  proposedNextStep: string;
  uncertaintyNote: string;
}

export const GUIDANCE_DISCLAIMER =
  'Non-diagnostic informational guidance only. This does not diagnose or treat any medical condition, does not measure or infer radiation exposure, and does not grant medical or mission clearance.' as const;

export const GUIDANCE_RULES: readonly GuidanceRuleSpec[] = [
  {
    ruleId: 'rule-sleep-variation-v1',
    ruleVersion: '1.0.0',
    eligibleMetrics: ['sleep', 'sleep_duration'],
    minimumCoverage: { minObservations: 3, minDistinctDays: 3, windowDays: 14 },
    meaningfulDifference: {
      metricUnit: 'min',
      absoluteThreshold: 30,
      description: 'At least 30 minutes difference from the personal reference or spread across eligible sleep records.',
    },
    exclusions: ['quality_questionable', 'stale_outside_window', 'unconfirmed_method', 'nap_or_other_sleep', 'contradictory_same_day'],
    cooldownHours: 24,
    sourceIds: ['nasa-sleep-risk', 'nasa-seven-ways-sleep', 'nasa-standard-measures'],
    reviewDate: '2026-12-20',
    applicability: 'both',
    isHeuristic: true,
    subjectReviewApproved: false,
    layer: 'personal_comparison',
    title: 'Sleep duration differs from your recent baseline',
    proposedNextStep: 'Review recent sleep timing, cabin light/noise, and schedule shifts, then log the next main sleep period under the same method.',
    uncertaintyNote: 'Heuristic comparison on self-logged sleep periods. Small fluctuations (for example 1 minute across 3 logs) are expected noise and do not escalate.',
  },
  {
    ruleId: 'rule-fluid-intake-v1',
    ruleVersion: '1.0.0',
    eligibleMetrics: ['fluid_intake'],
    minimumCoverage: { minObservations: 3, minDistinctDays: 2, windowDays: 7 },
    meaningfulDifference: {
      metricUnit: 'ml',
      absoluteThreshold: 250,
      description: 'At least 250 ml difference from personal fluid intake reference.',
    },
    exclusions: ['quality_questionable', 'stale_outside_window', 'unconfirmed_method'],
    cooldownHours: 12,
    sourceIds: ['nasa-hrp-hazards', 'nasa-standard-measures'],
    reviewDate: '2026-12-20',
    applicability: 'both',
    isHeuristic: true,
    subjectReviewApproved: false,
    layer: 'personal_comparison',
    title: 'Fluid intake differs from your baseline',
    proposedNextStep: 'Check whether all drinks for the period were logged and compare with your routine hydration plan.',
    uncertaintyNote: 'Self-logged volume depends on complete entry; missing entries can mimic lower intake.',
  },
  {
    ruleId: 'rule-fatigue-shift-v1',
    ruleVersion: '1.0.0',
    eligibleMetrics: ['fatigue'],
    minimumCoverage: { minObservations: 3, minDistinctDays: 2, windowDays: 7 },
    meaningfulDifference: {
      metricUnit: 'ordinal',
      absoluteThreshold: 2,
      description: 'At least 2 steps of shift across self-reported fatigue ratings.',
    },
    exclusions: ['quality_questionable', 'stale_outside_window'],
    cooldownHours: 24,
    sourceIds: ['nasa-ongoing-hrp-research', 'nasa-hrp-risks'],
    reviewDate: '2026-12-20',
    applicability: 'both',
    isHeuristic: true,
    subjectReviewApproved: false,
    layer: 'personal_comparison',
    title: 'Self-reported fatigue shifted across recent logs',
    proposedNextStep: 'Compare recent fatigue notes alongside sleep duration and workload, and prepare a summary report if persistent.',
    uncertaintyNote: 'Ordinal self-report captures perceived state only and is not a clinical fatigue score.',
  },
  {
    ruleId: 'rule-blood-pressure-shift-v1',
    ruleVersion: '1.0.0',
    eligibleMetrics: ['blood_pressure'],
    minimumCoverage: { minObservations: 2, minDistinctDays: 1, windowDays: 14 },
    meaningfulDifference: {
      metricUnit: 'mmHg',
      absoluteThreshold: 10,
      diastolicThreshold: 5,
      description: 'At least 10 mmHg systolic or 5 mmHg diastolic difference from personal reference.',
    },
    exclusions: ['quality_questionable', 'stale_outside_window', 'unconfirmed_method', 'contradictory_same_day'],
    cooldownHours: 12,
    sourceIds: ['nasa-hrp-risks', 'csa-iss-experiments'],
    reviewDate: '2026-12-20',
    applicability: 'both',
    isHeuristic: true,
    subjectReviewApproved: false,
    layer: 'personal_comparison',
    title: 'Blood pressure differs from your baseline',
    proposedNextStep: 'Confirm cuff fit, posture, and rest before repeating the measurement under the same conditions.',
    uncertaintyNote: 'Single readings vary with posture, caffeine, activity, and cuff placement.',
  },
  {
    ruleId: 'rule-oxygen-saturation-v1',
    ruleVersion: '1.0.0',
    eligibleMetrics: ['oxygen_saturation'],
    minimumCoverage: { minObservations: 2, minDistinctDays: 1, windowDays: 7 },
    meaningfulDifference: {
      metricUnit: '%',
      absoluteThreshold: 2,
      description: 'At least 2 percentage points difference from personal SpO2 reference.',
    },
    exclusions: ['quality_questionable', 'stale_outside_window', 'unconfirmed_method'],
    cooldownHours: 6,
    sourceIds: ['nasa-hrp-risks', 'csa-iss-experiments'],
    reviewDate: '2026-12-20',
    applicability: 'both',
    isHeuristic: true,
    subjectReviewApproved: false,
    layer: 'personal_comparison',
    title: 'Oxygen saturation differs from your baseline',
    proposedNextStep: 'Recheck sensor placement, hand warmth, and motion stillness, then log a repeat reading.',
    uncertaintyNote: 'Pulse oximetry readings can be affected by motion, cold extremities, or poor sensor contact.',
  },
  {
    ruleId: 'rule-body-temperature-v1',
    ruleVersion: '1.0.0',
    eligibleMetrics: ['body_temperature', 'temperature'],
    minimumCoverage: { minObservations: 2, minDistinctDays: 1, windowDays: 7 },
    meaningfulDifference: {
      metricUnit: 'C',
      absoluteThreshold: 0.5,
      description: 'At least 0.5 C difference from personal temperature reference.',
    },
    exclusions: ['quality_questionable', 'stale_outside_window', 'unconfirmed_method'],
    cooldownHours: 12,
    sourceIds: ['nist-temperature-units', 'nasa-hrp-hazards'],
    reviewDate: '2026-12-20',
    applicability: 'both',
    isHeuristic: true,
    subjectReviewApproved: false,
    layer: 'personal_comparison',
    title: 'Body temperature differs from your baseline',
    proposedNextStep: 'Verify thermometer site and time of day, then recheck under consistent conditions.',
    uncertaintyNote: 'Measurement site and circadian timing shift temperature readings substantially.',
  },
  {
    ruleId: 'rule-heart-rate-v1',
    ruleVersion: '1.0.0',
    eligibleMetrics: ['heart_rate'],
    minimumCoverage: { minObservations: 2, minDistinctDays: 1, windowDays: 7 },
    meaningfulDifference: {
      metricUnit: 'bpm',
      absoluteThreshold: 10,
      description: 'At least 10 bpm difference from personal resting heart rate reference.',
    },
    exclusions: ['quality_questionable', 'stale_outside_window', 'unconfirmed_method'],
    cooldownHours: 12,
    sourceIds: ['nasa-hrp-risks', 'csa-iss-experiments'],
    reviewDate: '2026-12-20',
    applicability: 'both',
    isHeuristic: true,
    subjectReviewApproved: false,
    layer: 'personal_comparison',
    title: 'Heart rate differs from your baseline',
    proposedNextStep: 'Check rest context and activity immediately prior, then recheck after seated rest.',
    uncertaintyNote: 'Resting heart rate fluctuates with sleep, hydration, stress, and posture.',
  },
  {
    ruleId: 'rule-respiratory-rate-v1',
    ruleVersion: '1.0.0',
    eligibleMetrics: ['respiratory_rate'],
    minimumCoverage: { minObservations: 2, minDistinctDays: 1, windowDays: 7 },
    meaningfulDifference: {
      metricUnit: 'breaths/min',
      absoluteThreshold: 4,
      description: 'At least 4 breaths/min difference from personal reference.',
    },
    exclusions: ['quality_questionable', 'stale_outside_window', 'unconfirmed_method'],
    cooldownHours: 12,
    sourceIds: ['nasa-standard-measures', 'csa-iss-experiments'],
    reviewDate: '2026-12-20',
    applicability: 'both',
    isHeuristic: true,
    subjectReviewApproved: false,
    layer: 'personal_comparison',
    title: 'Respiratory rate differs from your baseline',
    proposedNextStep: 'Recount or remeasure while seated and calm under the same method.',
    uncertaintyNote: 'Short counting windows and recent exertion can introduce several breaths/min variation.',
  },
  {
    ruleId: 'rule-blood-glucose-v1',
    ruleVersion: '1.0.0',
    eligibleMetrics: ['blood_glucose'],
    minimumCoverage: { minObservations: 2, minDistinctDays: 1, windowDays: 14 },
    meaningfulDifference: {
      metricUnit: 'mg/dL',
      absoluteThreshold: 18,
      description: 'At least 18 mg/dL (1.0 mmol/L) difference from personal reference in the same meal context.',
    },
    exclusions: ['quality_questionable', 'stale_outside_window', 'unconfirmed_method'],
    cooldownHours: 12,
    sourceIds: ['cdc-nhanes-glucose', 'nasa-hrp-hazards'],
    reviewDate: '2026-12-20',
    applicability: 'both',
    isHeuristic: true,
    subjectReviewApproved: false,
    layer: 'personal_comparison',
    title: 'Blood glucose differs from your baseline',
    proposedNextStep: 'Verify meal context (fasting vs. post-meal) and meter calibration before logging a follow-up reading.',
    uncertaintyNote: 'Comparisons require matching meal timing and device context.',
  },
  {
    ruleId: 'rule-physical-activity-v1',
    ruleVersion: '1.0.0',
    eligibleMetrics: ['physical_activity'],
    minimumCoverage: { minObservations: 3, minDistinctDays: 2, windowDays: 7 },
    meaningfulDifference: {
      metricUnit: 'min',
      absoluteThreshold: 30,
      description: 'At least 30 minutes difference from personal activity baseline.',
    },
    exclusions: ['quality_questionable', 'stale_outside_window'],
    cooldownHours: 24,
    sourceIds: ['csa-iss-experiments', 'nasa-hrp-risks'],
    reviewDate: '2026-12-20',
    applicability: 'both',
    isHeuristic: true,
    subjectReviewApproved: false,
    layer: 'personal_comparison',
    title: 'Physical activity duration differs from your baseline',
    proposedNextStep: 'Note whether schedule or exercise equipment changed during this window.',
    uncertaintyNote: 'Self-logged minutes do not capture exercise intensity or load.',
  },
  {
    ruleId: 'rule-body-weight-v1',
    ruleVersion: '1.0.0',
    eligibleMetrics: ['body_weight'],
    minimumCoverage: { minObservations: 2, minDistinctDays: 2, windowDays: 14 },
    meaningfulDifference: {
      metricUnit: 'kg',
      absoluteThreshold: 1.5,
      description: 'At least 1.5 kg difference from personal reference.',
    },
    exclusions: ['quality_questionable', 'stale_outside_window', 'unconfirmed_method'],
    cooldownHours: 24,
    sourceIds: ['nasa-hrp-risks', 'nasa-hrp-hazards'],
    reviewDate: '2026-12-20',
    applicability: 'both',
    isHeuristic: true,
    subjectReviewApproved: false,
    layer: 'personal_comparison',
    title: 'Body weight differs from your baseline',
    proposedNextStep: 'Confirm weighing time, clothing, and instrument calibration, then review across multiple days.',
    uncertaintyNote: 'Daily hydration and meal shifts commonly move body weight without indicating a trend.',
  },
] as const;

export interface GuidanceObservationInput {
  observationId: string;
  metricId: string;
  quality: string;
  method?: string;
  context?: string;
  localDate?: string | null;
  timing:
    | {
        kind: 'instant';
        observedAtUtc: string;
        missionDay: number;
      }
    | {
        kind: 'period';
        reportedAtUtc: string;
        endingMissionDay: number;
        durationMinutes: number;
        sleepType?: string;
      };
  canonicalValue:
    | { kind: 'scalar'; value: number; unit: string }
    | { kind: 'blood_pressure'; systolic: number; diastolic: number; unit: 'mmHg' }
    | { kind: 'sleep_duration'; durationMinutes: number; unit: 'min'; sleepType?: string }
    | { kind: 'mood_ordinal'; value: number; label: string; unit: 'ordinal' };
}

export interface DefensibleGuidanceItem {
  ruleId: string;
  ruleVersion: string;
  metricId: string;
  layer: GuidanceLayer;
  isHeuristic: boolean;
  subjectReviewApproved: boolean;
  title: string;
  summary: string;
  triggeringObservationIds: string[];
  comparisonWindow: {
    startUtc: string | null;
    endUtc: string | null;
    observationCount: number;
    distinctDays: number;
  };
  differenceValue: number | null;
  differenceUnit: string | null;
  uncertainty: string;
  proposedNextStep: string;
  offlineSourceSummary: Array<{
    sourceId: string;
    shortTitle: string;
    summaryVersion: string;
    checkedDate: string;
    status: 'active';
  }>;
  availableActions: ['recheck', 'dismiss', 'prepare_report'];
  disclaimer: string;
}

export interface DefensibleGuidanceSuppressed {
  ruleId: string;
  reason:
    | 'source_retired'
    | 'source_missing'
    | 'subject_review_required'
    | 'not_applicable_workspace'
    | 'dismissed'
    | 'cooldown_active'
    | 'insufficient_coverage'
    | 'below_meaningful_difference'
    | 'excluded_quality'
    | 'no_reference'
    | 'contradictory_records';
  detail: string;
}

export interface EntryValidationNotice {
  observationId: string;
  metricId: string;
  reason: string;
}

export interface DefensibleGuidanceResult {
  items: DefensibleGuidanceItem[];
  suppressed: DefensibleGuidanceSuppressed[];
  entryValidationNotices: EntryValidationNotice[];
  disclaimer: string;
}

function getGuidanceObsTimestamp(obs: GuidanceObservationInput): string {
  return obs.timing.kind === 'period' ? obs.timing.reportedAtUtc : obs.timing.observedAtUtc;
}

function getGuidanceObsDayKey(
  obs: GuidanceObservationInput,
  workspaceKind: GuidanceWorkspaceKind,
): string {
  if (workspaceKind === 'everyday') {
    if (obs.localDate && /^\d{4}-\d{2}-\d{2}$/.test(obs.localDate)) {
      return `local:${obs.localDate}`;
    }
    return `utc:${getGuidanceObsTimestamp(obs).slice(0, 10)}`;
  }
  const day = obs.timing.kind === 'period' ? obs.timing.endingMissionDay : obs.timing.missionDay;
  return `mission:${day}`;
}

function getGuidanceNumericValue(obs: GuidanceObservationInput): number | null {
  if (obs.canonicalValue.kind === 'sleep_duration') return obs.canonicalValue.durationMinutes;
  if (obs.canonicalValue.kind === 'scalar') return obs.canonicalValue.value;
  if (obs.canonicalValue.kind === 'mood_ordinal') return obs.canonicalValue.value;
  if (obs.canonicalValue.kind === 'blood_pressure') return obs.canonicalValue.systolic;
  return null;
}

function isRuleApplicableToWorkspace(
  applicability: GuidanceApplicability,
  workspaceKind: GuidanceWorkspaceKind,
): boolean {
  if (applicability === 'both') return true;
  if (applicability === 'everyday') return workspaceKind === 'everyday';
  return workspaceKind === 'mission';
}

function roundGuidanceDelta(val: number): number {
  return Math.round(val * 100) / 100;
}

/**
 * Evaluates declarative guidance rules with strict separation between:
 * 1. entry validation notices (invalid/questionable/unconfirmed entries),
 * 2. heuristic personal comparisons (labeled isHeuristic: true), and
 * 3. subject-reviewed actions.
 *
 * Enforces source retirement suppression, subject review gating, minimum
 * coverage, meaningful difference thresholds (including the 1-minute sleep
 * variation noise guard), exclusions, and cooldown hours.
 */
export function evaluateDefensibleGuidance(params: {
  workspaceKind: GuidanceWorkspaceKind;
  observations: readonly GuidanceObservationInput[];
  references: readonly PersonalReference[];
  evidenceRegistry?: Record<string, EvidenceWithStatus>;
  rules?: readonly GuidanceRuleSpec[];
  dismissedRuleIds?: readonly string[];
  lastTriggeredByRule?: Record<string, string>;
  nowUtc: string;
  subjectReviewGate?: {
    allowHeuristicPersonalComparisons?: boolean;
  };
}): DefensibleGuidanceResult {
  const {
    workspaceKind,
    observations,
    references,
    evidenceRegistry = EVIDENCE_REGISTRY as Record<string, EvidenceWithStatus>,
    rules = GUIDANCE_RULES,
    dismissedRuleIds = [],
    lastTriggeredByRule = {},
    nowUtc,
    subjectReviewGate,
  } = params;

  const nowMs = Date.parse(nowUtc);
  const dismissedSet = new Set(dismissedRuleIds);
  const items: DefensibleGuidanceItem[] = [];
  const suppressed: DefensibleGuidanceSuppressed[] = [];
  const entryValidationNotices: EntryValidationNotice[] = [];

  for (const obs of observations) {
    if (obs.quality !== 'valid') {
      entryValidationNotices.push({
        observationId: obs.observationId,
        metricId: obs.metricId,
        reason: `Entry quality is "${obs.quality}" and excluded from personal comparisons and guidance.`,
      });
    }
  }

  for (const rule of rules) {
    if (!isRuleApplicableToWorkspace(rule.applicability, workspaceKind)) {
      suppressed.push({
        ruleId: rule.ruleId,
        reason: 'not_applicable_workspace',
        detail: `Rule applies to "${rule.applicability}" workspaces, not "${workspaceKind}".`,
      });
      continue;
    }

    if (dismissedSet.has(rule.ruleId)) {
      suppressed.push({
        ruleId: rule.ruleId,
        reason: 'dismissed',
        detail: 'Rule has been dismissed by the user.',
      });
      continue;
    }

    let sourceProblem: DefensibleGuidanceSuppressed | null = null;
    const offlineSourceSummary: DefensibleGuidanceItem['offlineSourceSummary'] = [];
    for (const sourceId of rule.sourceIds) {
      const source = evidenceRegistry[sourceId];
      if (!source) {
        sourceProblem = {
          ruleId: rule.ruleId,
          reason: 'source_missing',
          detail: `Cited source "${sourceId}" is missing from the evidence registry.`,
        };
        break;
      }
      if (source.status === 'retired') {
        sourceProblem = {
          ruleId: rule.ruleId,
          reason: 'source_retired',
          detail: `Cited source "${sourceId}" is retired; dependent guidance is suppressed.`,
        };
        break;
      }
      offlineSourceSummary.push({
        sourceId: source.sourceId,
        shortTitle: source.shortTitle,
        summaryVersion: source.summaryVersion,
        checkedDate: source.checkedDate,
        status: 'active',
      });
    }
    if (sourceProblem) {
      suppressed.push(sourceProblem);
      continue;
    }

    const heuristicAllowed =
      rule.isHeuristic && subjectReviewGate?.allowHeuristicPersonalComparisons === true;
    if (!rule.subjectReviewApproved && !heuristicAllowed) {
      suppressed.push({
        ruleId: rule.ruleId,
        reason: 'subject_review_required',
        detail: 'Rule requires subject-matter review approval before firing.',
      });
      continue;
    }

    const lastTriggeredIso = lastTriggeredByRule[rule.ruleId];
    if (lastTriggeredIso && Number.isFinite(nowMs)) {
      const lastMs = Date.parse(lastTriggeredIso);
      const cooldownMs = rule.cooldownHours * 3600 * 1000;
      if (Number.isFinite(lastMs) && nowMs - lastMs < cooldownMs) {
        suppressed.push({
          ruleId: rule.ruleId,
          reason: 'cooldown_active',
          detail: `Rule is within its ${rule.cooldownHours}h cooldown window.`,
        });
        continue;
      }
    }

    const windowMs = rule.minimumCoverage.windowDays * 24 * 3600 * 1000;
    const metricObs = observations.filter((obs) => rule.eligibleMetrics.includes(obs.metricId));
    const eligibleObs = metricObs.filter((obs) => {
      if (rule.exclusions.includes('quality_questionable') && obs.quality !== 'valid') {
        return false;
      }
      if (
        rule.exclusions.includes('unconfirmed_method') &&
        obs.method === 'Not specified'
      ) {
        return false;
      }
      if (rule.exclusions.includes('nap_or_other_sleep')) {
        const sleepType =
          obs.timing.kind === 'period'
            ? obs.timing.sleepType
            : obs.canonicalValue.kind === 'sleep_duration'
              ? obs.canonicalValue.sleepType
              : undefined;
        if (sleepType && sleepType !== 'main_sleep') return false;
      }
      if (rule.exclusions.includes('stale_outside_window') && Number.isFinite(nowMs)) {
        const obsMs = Date.parse(getGuidanceObsTimestamp(obs));
        if (!Number.isFinite(obsMs) || nowMs - obsMs > windowMs) return false;
      }
      return true;
    });

    if (eligibleObs.length === 0) {
      if (metricObs.length > 0) {
        suppressed.push({
          ruleId: rule.ruleId,
          reason: 'excluded_quality',
          detail: 'All matching observations were excluded due to quality, method, or staleness.',
        });
      } else {
        suppressed.push({
          ruleId: rule.ruleId,
          reason: 'insufficient_coverage',
          detail: `Requires at least ${rule.minimumCoverage.minObservations} eligible observations.`,
        });
      }
      continue;
    }

    const distinctDays = new Set(eligibleObs.map((obs) => getGuidanceObsDayKey(obs, workspaceKind)));
    if (
      eligibleObs.length < rule.minimumCoverage.minObservations ||
      (rule.minimumCoverage.minDistinctDays !== undefined &&
        distinctDays.size < rule.minimumCoverage.minDistinctDays)
    ) {
      suppressed.push({
        ruleId: rule.ruleId,
        reason: 'insufficient_coverage',
        detail: `Observed ${eligibleObs.length} record(s) across ${distinctDays.size} day(s); requires ${rule.minimumCoverage.minObservations} record(s) and ${rule.minimumCoverage.minDistinctDays ?? 1} day(s).`,
      });
      continue;
    }

    if (rule.exclusions.includes('contradictory_same_day')) {
      const byDay = new Map<string, GuidanceObservationInput[]>();
      for (const obs of eligibleObs) {
        const day = getGuidanceObsDayKey(obs, workspaceKind);
        const list = byDay.get(day) ?? [];
        list.push(obs);
        byDay.set(day, list);
      }
      let hasContradiction = false;
      for (const dayObs of byDay.values()) {
        if (dayObs.length < 2) continue;
        const vals = dayObs
          .map(getGuidanceNumericValue)
          .filter((v): v is number => v !== null);
        if (vals.length >= 2) {
          const spread = Math.max(...vals) - Math.min(...vals);
          if (spread >= rule.meaningfulDifference.absoluteThreshold) {
            hasContradiction = true;
            break;
          }
        }
      }
      if (hasContradiction) {
        suppressed.push({
          ruleId: rule.ruleId,
          reason: 'contradictory_records',
          detail: 'Same-day eligible records conflict beyond the meaningful difference threshold.',
        });
        continue;
      }
    }

    const numericValues = eligibleObs
      .map(getGuidanceNumericValue)
      .filter((v): v is number => v !== null);
    if (numericValues.length < rule.minimumCoverage.minObservations) {
      suppressed.push({
        ruleId: rule.ruleId,
        reason: 'insufficient_coverage',
        detail: 'Not enough numeric values available for comparison.',
      });
      continue;
    }

    const activeRef = references.find(
      (ref) =>
        ref.status === 'active' &&
        ref.value !== null &&
        rule.eligibleMetrics.includes(ref.metricId),
    );

    const latestObs = [...eligibleObs].sort(
      (a, b) =>
        Date.parse(getGuidanceObsTimestamp(b)) - Date.parse(getGuidanceObsTimestamp(a)),
    )[0]!;

    let differenceValue = 0;
    let comparisonLabel = '';

    if (activeRef && activeRef.value) {
      const latestVal = getGuidanceNumericValue(latestObs);
      if (activeRef.value.kind === 'blood_pressure' && latestObs.canonicalValue.kind === 'blood_pressure') {
        const sysDelta = Math.abs(latestObs.canonicalValue.systolic - activeRef.value.systolic);
        const diaDelta = Math.abs(latestObs.canonicalValue.diastolic - activeRef.value.diastolic);
        const meetsSys = sysDelta >= rule.meaningfulDifference.absoluteThreshold;
        const meetsDia =
          rule.meaningfulDifference.diastolicThreshold !== undefined &&
          diaDelta >= rule.meaningfulDifference.diastolicThreshold;
        differenceValue = roundGuidanceDelta(meetsDia && !meetsSys ? diaDelta : sysDelta);
        comparisonLabel = `differs from active reference (systolic Δ${roundGuidanceDelta(sysDelta)}, diastolic Δ${roundGuidanceDelta(diaDelta)} ${rule.meaningfulDifference.metricUnit})`;
        if (!meetsSys && !meetsDia) {
          suppressed.push({
            ruleId: rule.ruleId,
            reason: 'below_meaningful_difference',
            detail: `Difference (systolic ${sysDelta}, diastolic ${diaDelta} ${rule.meaningfulDifference.metricUnit}) is below the meaningful threshold.`,
          });
          continue;
        }
      } else if (latestVal !== null) {
        const refNumeric =
          activeRef.value.kind === 'sleep_duration'
            ? activeRef.value.durationMinutes
            : activeRef.value.kind === 'scalar'
              ? activeRef.value.value
              : null;
        if (refNumeric === null) {
          suppressed.push({
            ruleId: rule.ruleId,
            reason: 'no_reference',
            detail: 'Active reference format does not match the observation.',
          });
          continue;
        }
        differenceValue = roundGuidanceDelta(latestVal - refNumeric);
        if (Math.abs(differenceValue) < rule.meaningfulDifference.absoluteThreshold) {
          suppressed.push({
            ruleId: rule.ruleId,
            reason: 'below_meaningful_difference',
            detail: `Absolute delta ${Math.abs(differenceValue)} ${rule.meaningfulDifference.metricUnit} is below threshold ${rule.meaningfulDifference.absoluteThreshold} ${rule.meaningfulDifference.metricUnit}.`,
          });
          continue;
        }
        comparisonLabel = `${differenceValue > 0 ? '+' : ''}${differenceValue} ${rule.meaningfulDifference.metricUnit} vs active reference`;
      }
    } else {
      // No active reference: only evaluate within-window spread across eligible records.
      const spread = roundGuidanceDelta(Math.max(...numericValues) - Math.min(...numericValues));
      differenceValue = spread;
      if (spread < rule.meaningfulDifference.absoluteThreshold) {
        suppressed.push({
          ruleId: rule.ruleId,
          reason: 'below_meaningful_difference',
          detail: `Variation of ${spread} ${rule.meaningfulDifference.metricUnit} across ${eligibleObs.length} record(s) is below threshold ${rule.meaningfulDifference.absoluteThreshold} ${rule.meaningfulDifference.metricUnit}.`,
        });
        continue;
      }
      comparisonLabel = `${spread} ${rule.meaningfulDifference.metricUnit} spread across ${eligibleObs.length} recent record(s)`;
    }

    const timestamps = eligibleObs
      .map(getGuidanceObsTimestamp)
      .filter((ts) => Number.isFinite(Date.parse(ts)))
      .sort((a, b) => Date.parse(a) - Date.parse(b));

    items.push({
      ruleId: rule.ruleId,
      ruleVersion: rule.ruleVersion,
      metricId: latestObs.metricId,
      layer: rule.layer,
      isHeuristic: rule.isHeuristic,
      subjectReviewApproved: rule.subjectReviewApproved,
      title: rule.title,
      summary: `${rule.isHeuristic ? '[Heuristic personal comparison] ' : ''}${rule.title}: ${comparisonLabel}.`,
      triggeringObservationIds: eligibleObs.map((obs) => obs.observationId),
      comparisonWindow: {
        startUtc: timestamps[0] ?? null,
        endUtc: timestamps[timestamps.length - 1] ?? null,
        observationCount: eligibleObs.length,
        distinctDays: distinctDays.size,
      },
      differenceValue,
      differenceUnit: rule.meaningfulDifference.metricUnit,
      uncertainty: rule.uncertaintyNote,
      proposedNextStep: rule.proposedNextStep,
      offlineSourceSummary,
      availableActions: ['recheck', 'dismiss', 'prepare_report'],
      disclaimer: GUIDANCE_DISCLAIMER,
    });
  }

  return {
    items,
    suppressed,
    entryValidationNotices,
    disclaimer: GUIDANCE_DISCLAIMER,
  };
}
