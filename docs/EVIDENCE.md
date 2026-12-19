# CrewSignal Evidence Register

This register maps CrewSignal v1.0.0 guidance rules, measurement units, and educational context to public sources listed in the NASA Space Apps 2026 Health Monitoring Software challenge resources:
`https://www.spaceappschallenge.org/2026/challenges/health-monitoring-software/?tab=resources`

Source definitions live in `shared/src/guidance.ts` (`EVIDENCE_REGISTRY` and `GUIDANCE_RULES`) and `shared/src/researchContext.ts` (`NASA_HRP_HAZARDS`, `CSA_RADIATION_MONITORING`, `CSA_SPACE_EXPERIMENTS`, and `MEASUREMENT_RESEARCH`).

## Boundary Statement

CrewSignal is a local-first, non-diagnostic health journaling and pattern-review tool. It does not:

- Diagnose, screen for, confirm, or rule out any medical, psychological, or behavioral condition.
- Recommend, initiate, adjust, or replace medical treatment, medication, or flight surgeon instructions.
- Measure, estimate, or infer radiation dose or radiation risk from self-logged health readings.
- Grant, withhold, or inform medical qualification, mission readiness, EVA readiness, or fitness-for-duty clearance.

The runtime constant `GUIDANCE_DISCLAIMER` in `shared/src/guidance.ts` attaches this boundary to every evaluated guidance output.

## Challenge Resource Register

### NASA Human Research Program (HRP)

| Source ID | Title | URL | Scope in CrewSignal |
| :--- | :--- | :--- | :--- |
| `nasa-hrp-hazards` | Five Hazards of Human Spaceflight | `https://www.nasa.gov/hrp/hazards/` | Context for spaceflight radiation, isolation and confinement, distance from Earth, gravity fields, and hostile/closed environments. |
| `nasa-hrp-risks` | Risks of Human Spaceflight | `https://www.nasa.gov/hrp/risks/` | Contextualizes physiological monitoring across cardiovascular, sleep, fluid, and musculoskeletal domains. |
| `nasa-ongoing-hrp-research` | Ongoing HRP Research | `https://www.nasa.gov/hrp/ongoing-hrp-research/` | Behavioral and fatigue self-report context (for example, ARCHeR pairing wearable data with crew feedback). |
| `nasa-human-research-roadmap` | NASA Human Research Roadmap: Risks | `https://humanresearchroadmap.nasa.gov/risks/` | Structured index of open human spaceflight research risks; informational only. |
| `nasa-standard-measures` | NASA Standard Measures | `https://www.nasa.gov/reference/standard-measures/` | Supports consistent measurement logging, repeatability, and metadata capture across indicators. |
| `nasa-sleep-risk` | Risk from Inadequate Sleep and Irregular Schedules | `https://www.nasa.gov/reference/risk-from-inadequate-sleep-and-irregular-schedules/` | Explains why sleep duration and circadian timing matter as self-logged context. |
| `nasa-seven-ways-sleep` | Seven Ways Astronauts Improve Sleep | `https://www.nasa.gov/missions/station/seven-ways-astronauts-improve-sleep-may-help-you-snooze-better-on-earth/` | Non-clinical sleep hygiene next-step prompts (light, noise, schedule consistency). |
| `nasa-isolation-standard-measures` | Isolation Standard Measures Manuscript (IAC 2022) | `https://ntrs.nasa.gov/api/citations/20220013722/downloads/IAC_ISM-2022-manuscript-final.pdf` | Reference context for isolated and confined analog environments. |

#### Five HRP Hazards Mapped in `NASA_HRP_HAZARDS`

1. **Spaceflight radiation (`spaceflight_radiation`)**: Galactic cosmic rays and solar particle events require dedicated dosimetry. CrewSignal has no dosimetry integration and leaves radiation dose unassessed.
2. **Isolation and confinement (`isolation_and_confinement`)**: Extended isolated stays can affect sleep continuity, mood, and fatigue. Logs capture self-report context only.
3. **Distance from Earth (`distance_from_earth`)**: Communication delays increase the value of reliable offline records for human review. CrewSignal does not replace flight surgeon direction.
4. **Gravity fields (`gravity_fields`)**: Transitions across microgravity, lunar/Martian gravity, and Earth gravity drive fluid shifts and cardiovascular/musculoskeletal adaptation. Bone density, muscle strength, and orthostatic tolerance remain unassessed.
5. **Hostile or closed environments (`hostile_closed_environments`)**: Cabin atmosphere, CO2, noise, lighting, water recycling, and microbiome conditions are outside self-logged vitals and remain unassessed.

### Canadian Space Agency (CSA)

| Source ID | Title / Experiment | URL | Scope in CrewSignal |
| :--- | :--- | :--- | :--- |
| `csa-radiation-monitoring` | Monitoring radiation for astronaut health (Radi-N2 neutron bubble detectors; Canadian Active Neutron Spectrometer / CANS) | `https://www.asc-csa.gc.ca/eng/news/articles/2026/2026-02-26-monitoring-radiation-astronaut-health.asp` | Educational context explaining that neutron radiation requires dedicated instruments (Radi-N2, CANS). No sensor integration or dose inference exists in CrewSignal. |
| `csa-iss-experiments` | Why do we conduct science experiments in space? (Bio-Monitor, Vascular Echo, MARROW) | `https://www.asc-csa.gc.ca/eng/iss/science/why-do-we-conduct-science-experiments-in-space.asp` | Background on Bio-Monitor (wearable heart rate, breathing rate, blood pressure estimate, skin temperature, activity), Vascular Echo (vessel stiffness and cardiac function), and MARROW (bone marrow, red blood cell production, activity/recovery). |

### Clinical and Measurement References

| Source ID | Title | URL | Scope in CrewSignal |
| :--- | :--- | :--- | :--- |
| `cdc-nhanes-glucose` | CDC NHANES 2021-2022 Laboratory Procedure Manual (GLU-L-MET-508) | `https://wwwn.cdc.gov/nchs/data/nhanes/public/2021/labmethods/GLU-L-MET-508.pdf` | Unit conversion factor `mmol/L * 18.02 = mg/dL` (canonical `mmol/L`). |
| `nist-temperature-units` | NIST SI Units: Temperature | `https://www.nist.gov/pml/owm/si-units-temperature` | Exact Fahrenheit/Celsius conversion (`C = (F - 32) * 5/9`, canonical `C`). |
| MedlinePlus (Pulse) | Pulse | `https://medlineplus.gov/ency/article/003399.htm` | Measurement context for resting heart rate. |
| MedlinePlus (Temperature) | Temperature Measurement | `https://medlineplus.gov/ency/article/003400.htm` | Measurement site and technique notes for body temperature. |
| AHA | Home Blood Pressure Monitoring | `https://www.heart.org/en/health-topics/high-blood-pressure/understanding-blood-pressure-readings/monitoring-your-blood-pressure-at-home` | Posture, cuff fit, and rest context for blood pressure logging. |
| NHLBI | Sleep Diary | `https://www.nhlbi.nih.gov/resources/sleep-diary` | Structured self-reported sleep period capture. |
| FDA | Blood Glucose Monitoring Devices | `https://www.fda.gov/medical-devices/in-vitro-diagnostics/blood-glucose-monitoring-devices` | Meter context, calibration, and meal-timing notes. |

Additional NASA reference briefs registered in `EVIDENCE_REGISTRY` cover orthostatic intolerance (`https://www.nasa.gov/wp-content/uploads/2023/03/orthostatic-intolerance-technical-brief-ochmo.pdf`), human adaptation to spaceflight (`https://www.nasa.gov/wp-content/uploads/2024/08/human-adaptation-2021-final-b.pdf`), practical body temperature monitoring (`https://www.nasa.gov/help-nasa-find-practical-ways-to-monitor-astronaut-body-temperature-in-low-earth-orbit/`), and standardized behavioral measures (`https://humanresearchroadmap.nasa.gov/Tasks/task.aspx?i=1623`).

## GuidanceRuleSpec Mapping Table

Every entry in `GUIDANCE_RULES` (`shared/src/guidance.ts`) declares explicit coverage, thresholds, exclusions, cooldowns, source IDs, review date, applicability, heuristic flag, and subject-review approval state. All v1.0.0 rules are currently **heuristic** (`isHeuristic: true`) and **awaiting subject-matter review** (`subjectReviewApproved: false`).

| `ruleId` | `ruleVersion` | Eligible Metrics | Min Coverage (obs / days / window) | Meaningful Difference | Cooldown (h) | `sourceIds` | `reviewDate` | `applicability` | Status (Heuristic / Subject-Reviewed) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `rule-sleep-variation-v1` | `1.0.0` | `sleep`, `sleep_duration` | 3 / 3 / 14d | >= 30 min | 24 | `nasa-sleep-risk`, `nasa-seven-ways-sleep`, `nasa-standard-measures` | `2026-12-20` | `both` | Heuristic (`true`) / Not approved (`false`) |
| `rule-fluid-intake-v1` | `1.0.0` | `fluid_intake` | 3 / 2 / 7d | >= 250 ml | 12 | `nasa-hrp-hazards`, `nasa-standard-measures` | `2026-12-20` | `both` | Heuristic (`true`) / Not approved (`false`) |
| `rule-fatigue-shift-v1` | `1.0.0` | `fatigue` | 3 / 2 / 7d | >= 2 ordinal steps | 24 | `nasa-ongoing-hrp-research`, `nasa-hrp-risks` | `2026-12-20` | `both` | Heuristic (`true`) / Not approved (`false`) |
| `rule-blood-pressure-shift-v1` | `1.0.0` | `blood_pressure` | 2 / 1 / 14d | >= 10 mmHg sys or >= 5 mmHg dia | 12 | `nasa-hrp-risks`, `csa-iss-experiments` | `2026-12-20` | `both` | Heuristic (`true`) / Not approved (`false`) |
| `rule-oxygen-saturation-v1` | `1.0.0` | `oxygen_saturation` | 2 / 1 / 7d | >= 2 % | 6 | `nasa-hrp-risks`, `csa-iss-experiments` | `2026-12-20` | `both` | Heuristic (`true`) / Not approved (`false`) |
| `rule-body-temperature-v1` | `1.0.0` | `body_temperature`, `temperature` | 2 / 1 / 7d | >= 0.5 C | 12 | `nist-temperature-units`, `nasa-hrp-hazards` | `2026-12-20` | `both` | Heuristic (`true`) / Not approved (`false`) |
| `rule-heart-rate-v1` | `1.0.0` | `heart_rate` | 2 / 1 / 7d | >= 10 bpm | 12 | `nasa-hrp-risks`, `csa-iss-experiments` | `2026-12-20` | `both` | Heuristic (`true`) / Not approved (`false`) |
| `rule-respiratory-rate-v1` | `1.0.0` | `respiratory_rate` | 2 / 1 / 7d | >= 4 breaths/min | 12 | `nasa-standard-measures`, `csa-iss-experiments` | `2026-12-20` | `both` | Heuristic (`true`) / Not approved (`false`) |
| `rule-blood-glucose-v1` | `1.0.0` | `blood_glucose` | 2 / 1 / 14d | >= 18 mg/dL (1.0 mmol/L) | 12 | `cdc-nhanes-glucose`, `nasa-hrp-hazards` | `2026-12-20` | `both` | Heuristic (`true`) / Not approved (`false`) |
| `rule-physical-activity-v1` | `1.0.0` | `physical_activity` | 3 / 2 / 7d | >= 30 min | 24 | `csa-iss-experiments`, `nasa-hrp-risks` | `2026-12-20` | `both` | Heuristic (`true`) / Not approved (`false`) |
| `rule-body-weight-v1` | `1.0.0` | `body_weight` | 2 / 2 / 14d | >= 1.5 kg | 24 | `nasa-hrp-risks`, `nasa-hrp-hazards` | `2026-12-20` | `both` | Heuristic (`true`) / Not approved (`false`) |

Note on `mood`: `mood` is tracked as a self-report ordinal (`1..5`) with original label preserved. It has no automated escalation rule and is excluded from `buildRaiseReadingPrompt` and default report exports.

## Noise Guard and Suppression Behavior

`evaluateDefensibleGuidance` in `shared/src/guidance.ts` enforces deterministic suppression rules before emitting any recommendation:

- **Source retirement**: Every `EvidenceReference` carries `status: "active" | "retired"`. If any source cited in `rule.sourceIds` is missing or marked `retired`, the rule is suppressed and produces no recommendation.
- **Subject-review gating**: Rules with `subjectReviewApproved: false` are surfaced with an explicit heuristic label and are gated whenever strict subject-review mode is required.
- **Quality and context exclusions**: Records flagged `quality_questionable`, `stale_outside_window`, `unconfirmed_method`, `nap_or_other_sleep`, or `contradictory_same_day` are excluded per rule specification.
- **Cooldowns and dismissal**: Repeated triggers inside `cooldownHours` or rules dismissed by the user do not re-fire.
- **Noise guard**: Small fluctuations below `meaningfulDifference.absoluteThreshold` (for example, 1 minute of variation across 3 sleep logs) do not escalate.
- **Traceable output**: Each emitted item includes `triggeringObservationIds`, `comparisonWindow`, `uncertainty`, `proposedNextStep`, `offlineSourceSummary`, available actions (`recheck`, `dismiss`, `prepare_report`), and `GUIDANCE_DISCLAIMER`.
