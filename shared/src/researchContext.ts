import type { BodySystemId, MetricId } from './contracts';

export const MISSION_RESEARCH_SOURCE_IDS = [
  'nasa-hrp-hazards',
  'nasa-hrp-risks',
  'nasa-ongoing-hrp-research',
  'csa-radiation-monitoring',
  'csa-iss-experiments',
] as const;

type MissionResearchSourceId = typeof MISSION_RESEARCH_SOURCE_IDS[number];

export interface ResearchContext {
  sourceId: MissionResearchSourceId;
  text: string;
}

export interface NasaHrpHazardEntry {
  id:
    | 'spaceflight_radiation'
    | 'isolation_and_confinement'
    | 'distance_from_earth'
    | 'gravity_fields'
    | 'hostile_closed_environments';
  title: string;
  sourceId: MissionResearchSourceId;
  summary: string;
  crewSignalBoundary: string;
}

export interface CsaRadiationMonitoringEntry {
  id: 'radi_n2_bubble_detectors' | 'cans_neutron_spectrometer';
  title: string;
  sourceId: MissionResearchSourceId;
  summary: string;
  crewSignalBoundary: string;
}

export interface CsaSpaceExperimentEntry {
  id: 'bio_monitor' | 'vascular_echo' | 'marrow';
  title: string;
  sourceId: MissionResearchSourceId;
  summary: string;
  relatedMetrics: readonly MetricId[];
}

export const NASA_HRP_HAZARDS: readonly NasaHrpHazardEntry[] = [
  {
    id: 'spaceflight_radiation',
    title: 'Spaceflight radiation',
    sourceId: 'nasa-hrp-hazards',
    summary:
      'Beyond Earth’s protective magnetosphere and atmosphere, crews encounter galactic cosmic rays and solar particle events tracked by dedicated dosimetry.',
    crewSignalBoundary:
      'CrewSignal does not measure, estimate, or infer radiation dose or radiation risk from self-logged health readings.',
  },
  {
    id: 'isolation_and_confinement',
    title: 'Isolation and confinement',
    sourceId: 'nasa-ongoing-hrp-research',
    summary:
      'Extended stays in small, isolated crews can influence sleep continuity, mood, alertness, and interpersonal dynamics. NASA ARCHeR pairs wearable signals with crew feedback.',
    crewSignalBoundary:
      'Sleep duration, mood, and fatigue entries capture self-reported context only and do not diagnose psychological or behavioral conditions.',
  },
  {
    id: 'distance_from_earth',
    title: 'Distance from Earth',
    sourceId: 'nasa-hrp-hazards',
    summary:
      'Long communication delays and limited resupply require crews to organize reliable local records and follow mission-authorized medical procedures.',
    crewSignalBoundary:
      'CrewSignal operates offline-first to prepare structured logs for human review, never replacing flight surgeon guidance or mission clearance.',
  },
  {
    id: 'gravity_fields',
    title: 'Gravity fields',
    sourceId: 'nasa-hrp-risks',
    summary:
      'Transitions across microgravity, lunar/Martian gravity, and Earth gravity drive fluid shifts and cardiovascular, musculoskeletal, and balance adaptations.',
    crewSignalBoundary:
      'Heart rate, blood pressure, and body weight entries record point-in-time context; bone density, muscle strength, and orthostatic tolerance remain unassessed.',
  },
  {
    id: 'hostile_closed_environments',
    title: 'Hostile or closed environments',
    sourceId: 'nasa-hrp-hazards',
    summary:
      'Spacecraft cabin atmosphere, CO2 levels, noise, lighting, water recycling, and microbiome balance can affect comfort, sleep, hydration, and respiratory health.',
    crewSignalBoundary:
      'Fluid intake, oxygen saturation, respiratory rate, and temperature logs do not assess cabin air quality, CO2, or microbial hazards.',
  },
] as const;

export const CSA_RADIATION_MONITORING: readonly CsaRadiationMonitoringEntry[] = [
  {
    id: 'radi_n2_bubble_detectors',
    title: 'Radi-N2 (Neutron Bubble Detectors)',
    sourceId: 'csa-radiation-monitoring',
    summary:
      'CSA’s Radi-N2 experiment uses portable bubble detectors aboard the ISS to characterize neutron radiation levels across different station modules.',
    crewSignalBoundary:
      'CrewSignal has no sensor integration with Radi-N2 and cannot infer neutron exposure.',
  },
  {
    id: 'cans_neutron_spectrometer',
    title: 'Canadian Active Neutron Spectrometer (CANS)',
    sourceId: 'csa-radiation-monitoring',
    summary:
      'CSA’s CANS is a dedicated active instrument designed to measure neutron energy spectra in spaceflight environments.',
    crewSignalBoundary:
      'CrewSignal check-ins leave radiation exposure unassessed.',
  },
] as const;

export const CSA_SPACE_EXPERIMENTS: readonly CsaSpaceExperimentEntry[] = [
  {
    id: 'bio_monitor',
    title: 'Bio-Monitor',
    sourceId: 'csa-iss-experiments',
    summary:
      'A wearable smart-shirt system developed for CSA to monitor astronaut heart rate, breathing rate, blood pressure estimates, skin temperature, and physical activity during daily routines.',
    relatedMetrics: [
      'heart_rate',
      'respiratory_rate',
      'blood_pressure',
      'body_temperature',
      'physical_activity',
      'oxygen_saturation',
    ],
  },
  {
    id: 'vascular_echo',
    title: 'Vascular Echo',
    sourceId: 'csa-iss-experiments',
    summary:
      'CSA research examining changes in blood vessel stiffness and cardiac function during and after long-duration spaceflight.',
    relatedMetrics: ['blood_pressure', 'heart_rate', 'physical_activity'],
  },
  {
    id: 'marrow',
    title: 'MARROW',
    sourceId: 'csa-iss-experiments',
    summary:
      'CSA study investigating bone marrow fat changes, red blood cell production, and bone recovery linked to prolonged weightlessness and physical activity.',
    relatedMetrics: ['physical_activity', 'body_weight', 'fatigue'],
  },
] as const;

export const BODY_SYSTEM_RESEARCH: Record<BodySystemId, ResearchContext> = {
  sleep_cognition: {
    sourceId: 'nasa-ongoing-hrp-research',
    text: 'Isolation, disrupted sleep and changing schedules can affect crew performance. ARCHeR pairs wearable data with crew feedback. Sleep periods, mood, and fatigue check-ins provide self-reported context.',
  },
  cardiovascular: {
    sourceId: 'nasa-hrp-risks',
    text: 'The cardiovascular system adapts to altered gravity. Record the device and method, posture and rest before heart rate, blood pressure, or oxygen saturation readings so you can compare readings taken under similar conditions.',
  },
  musculoskeletal: {
    sourceId: 'csa-iss-experiments',
    text: 'Researchers study how weightlessness affects muscles and bones (for example, CSA’s MARROW study). CrewSignal check-ins leave muscle strength and bone health unassessed.',
  },
  immune_context: {
    sourceId: 'nasa-hrp-risks',
    text: 'NASA studies immune changes during spaceflight. CrewSignal check-ins leave immune function unassessed.',
  },
  nutrition_metabolism: {
    sourceId: 'nasa-hrp-hazards',
    text: 'Food, hydration, schedules and the closed spacecraft environment can affect a crew member’s routine. Glucose, temperature, fluid intake, or body weight entries record measurements with context. Nutritional status remains unassessed.',
  },
};

export const MEASUREMENT_RESEARCH: Record<MetricId, ResearchContext> = {
  sleep: BODY_SYSTEM_RESEARCH.sleep_cognition,
  mood: BODY_SYSTEM_RESEARCH.sleep_cognition,
  fatigue: BODY_SYSTEM_RESEARCH.sleep_cognition,
  heart_rate: BODY_SYSTEM_RESEARCH.cardiovascular,
  blood_pressure: BODY_SYSTEM_RESEARCH.cardiovascular,
  oxygen_saturation: BODY_SYSTEM_RESEARCH.cardiovascular,
  respiratory_rate: BODY_SYSTEM_RESEARCH.cardiovascular,
  blood_glucose: BODY_SYSTEM_RESEARCH.nutrition_metabolism,
  body_temperature: BODY_SYSTEM_RESEARCH.nutrition_metabolism,
  fluid_intake: BODY_SYSTEM_RESEARCH.nutrition_metabolism,
  body_weight: BODY_SYSTEM_RESEARCH.nutrition_metabolism,
  physical_activity: BODY_SYSTEM_RESEARCH.musculoskeletal,
};

export const RADIATION_RESEARCH: ResearchContext = {
  sourceId: 'csa-radiation-monitoring',
  text: 'CSA’s Radi-N2 bubble detectors and Canadian Active Neutron Spectrometer (CANS) are dedicated instruments designed to measure neutron exposure. CrewSignal check-ins leave radiation exposure unassessed.',
};
