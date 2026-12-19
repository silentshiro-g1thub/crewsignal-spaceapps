import { MetricIcon } from '../components/MetricIcon';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ACTIVITY_TYPE_LABELS,
  CONVERSION_RULE_VERSION,
  FATIGUE_QUESTION_TEXT,
  FATIGUE_SCALE_ID,
  FATIGUE_SCALE_SPEC,
  FATIGUE_SCALE_VERSION,
  GLUCOSE_CONTEXT_LABELS,
  METRIC_DEFINITIONS,
  METRIC_ORDER,
  MOOD_QUESTION_TEXT,
  MOOD_SCALE_ID,
  MOOD_SCALE_SPEC,
  MOOD_SCALE_VERSION,
  SLEEP_TYPE_LABELS,
  convertFluidToMl,
  convertGlucose,
  convertTemperature,
  convertWeightToKg,
  getEntryWarning,
  getFatigueLabel,
  getMoodLabel,
  resolveEverydayTiming,
  resolveMissionTiming,
  type ActivityType,
  type CanonicalObservationValue,
  type CheckInDraft,
  type CommitCheckInSkip,
  type DraftMetricEntry,
  type EnteredObservationValue,
  type FluidUnit,
  type GlucoseContext,
  type GlucoseUnit,
  type MetricId,
  type Observation,
  type ObservationTiming,
  type SleepType,
  type TemperatureUnit,
  type WeightUnit,
} from '@crewsignal/shared';
import { AlertTriangle, CheckCircle2, RotateCcw, Save, SkipForward } from 'lucide-react';
import { useCrewSignal } from '../context/CrewSignalContext';

interface MetricFormEntry {
  skipped: boolean;
  skipReason: string;
  value: string;
  systolic: string;
  diastolic: string;
  hours: string;
  minutes: string;
  glucoseUnit: GlucoseUnit;
  glucoseContext: GlucoseContext;
  temperatureUnit: TemperatureUnit;
  sleepType: SleepType;
  fluidUnit: FluidUnit;
  activityType: ActivityType;
  weightUnit: WeightUnit;
  ordinalScore: 1 | 2 | 3 | 4 | 5 | null;
  note: string;
}

type FormState = Record<MetricId, MetricFormEntry>;

function createDefaultEntry(): MetricFormEntry {
  return {
    skipped: false,
    skipReason: '',
    value: '',
    systolic: '',
    diastolic: '',
    hours: '',
    minutes: '',
    glucoseUnit: 'mmol/L',
    glucoseContext: 'unspecified',
    temperatureUnit: 'C',
    sleepType: 'main_sleep',
    fluidUnit: 'ml',
    activityType: 'aerobic',
    weightUnit: 'kg',
    ordinalScore: null,
    note: '',
  };
}

function createInitialFormState(): FormState {
  return METRIC_ORDER.reduce((acc, metricId) => {
    acc[metricId] = createDefaultEntry();
    return acc;
  }, {} as FormState);
}

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function buildEnteredAndCanonical(
  metricId: MetricId,
  entry: MetricFormEntry,
): {
  entered: EnteredObservationValue;
  canonical: CanonicalObservationValue;
  context: string;
} | null {
  switch (metricId) {
    case 'heart_rate': {
      if (entry.value.trim() === '') return null;
      const num = Number(entry.value);
      if (!Number.isFinite(num)) return null;
      const entered: EnteredObservationValue = {
        kind: 'scalar',
        value: num,
        unit: 'bpm',
        precision: 0,
      };
      return {
        entered,
        canonical: { ...entered, conversionVersion: CONVERSION_RULE_VERSION },
        context: 'resting',
      };
    }
    case 'blood_pressure': {
      if (entry.systolic.trim() === '' || entry.diastolic.trim() === '') return null;
      const sys = Number(entry.systolic);
      const dia = Number(entry.diastolic);
      if (!Number.isFinite(sys) || !Number.isFinite(dia) || sys <= 0 || dia <= 0) return null;
      const entered: EnteredObservationValue = {
        kind: 'blood_pressure',
        systolic: sys,
        diastolic: dia,
        unit: 'mmHg',
        precision: 0,
      };
      return {
        entered,
        canonical: { ...entered, conversionVersion: CONVERSION_RULE_VERSION },
        context: 'seated_rest',
      };
    }
    case 'blood_glucose': {
      if (entry.value.trim() === '') return null;
      const num = Number(entry.value);
      if (!Number.isFinite(num) || num < 0) return null;
      const converted = convertGlucose(num, entry.glucoseUnit, 'mmol/L');
      const entered: EnteredObservationValue = {
        kind: 'scalar',
        value: num,
        unit: entry.glucoseUnit,
        precision: entry.glucoseUnit === 'mmol/L' ? 1 : 0,
      };
      const canonical: CanonicalObservationValue = {
        kind: 'scalar',
        value: converted.exact,
        unit: 'mmol/L',
        precision: 2,
        conversionVersion: converted.conversionVersion,
      };
      return { entered, canonical, context: entry.glucoseContext };
    }
    case 'body_temperature': {
      if (entry.value.trim() === '') return null;
      const num = Number(entry.value);
      if (!Number.isFinite(num)) return null;
      const converted = convertTemperature(num, entry.temperatureUnit, 'C');
      const entered: EnteredObservationValue = {
        kind: 'scalar',
        value: num,
        unit: entry.temperatureUnit,
        precision: 1,
      };
      const canonical: CanonicalObservationValue = {
        kind: 'scalar',
        value: converted.exact,
        unit: 'C',
        precision: 2,
        conversionVersion: converted.conversionVersion,
      };
      return { entered, canonical, context: 'oral' };
    }
    case 'sleep': {
      if (entry.hours.trim() === '' && entry.minutes.trim() === '') return null;
      const h = entry.hours.trim() === '' ? 0 : Number(entry.hours);
      const m = entry.minutes.trim() === '' ? 0 : Number(entry.minutes);
      if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || m < 0) return null;
      const totalMinutes = Math.round(h * 60 + m);
      const entered: EnteredObservationValue = {
        kind: 'sleep_duration',
        durationMinutes: totalMinutes,
        reportedNoSleep: totalMinutes === 0,
        unit: 'min',
      };
      return {
        entered,
        canonical: { ...entered, conversionVersion: CONVERSION_RULE_VERSION },
        context: entry.sleepType,
      };
    }
    case 'mood': {
      if (entry.ordinalScore === null) return null;
      const entered: EnteredObservationValue = {
        kind: 'mood_ordinal',
        score: entry.ordinalScore,
        label: getMoodLabel(entry.ordinalScore),
        scaleId: MOOD_SCALE_ID,
        scaleVersion: MOOD_SCALE_VERSION,
        questionText: MOOD_QUESTION_TEXT,
      };
      return {
        entered,
        canonical: { ...entered, conversionVersion: CONVERSION_RULE_VERSION },
        context: 'self_report',
      };
    }
    case 'oxygen_saturation': {
      if (entry.value.trim() === '') return null;
      const num = Number(entry.value);
      if (!Number.isFinite(num)) return null;
      const entered: EnteredObservationValue = {
        kind: 'scalar',
        value: num,
        unit: '%',
        precision: 0,
      };
      return {
        entered,
        canonical: { ...entered, conversionVersion: CONVERSION_RULE_VERSION },
        context: 'resting',
      };
    }
    case 'respiratory_rate': {
      if (entry.value.trim() === '') return null;
      const num = Number(entry.value);
      if (!Number.isFinite(num)) return null;
      const entered: EnteredObservationValue = {
        kind: 'scalar',
        value: num,
        unit: 'breaths/min',
        precision: 0,
      };
      return {
        entered,
        canonical: { ...entered, conversionVersion: CONVERSION_RULE_VERSION },
        context: 'resting',
      };
    }
    case 'fluid_intake': {
      if (entry.value.trim() === '') return null;
      const num = Number(entry.value);
      if (!Number.isFinite(num) || num < 0) return null;
      const converted = convertFluidToMl(num, entry.fluidUnit);
      const entered: EnteredObservationValue = {
        kind: 'scalar',
        value: num,
        unit: entry.fluidUnit,
        precision: entry.fluidUnit === 'l' ? 2 : 0,
      };
      const canonical: CanonicalObservationValue = {
        kind: 'scalar',
        value: converted.exact,
        unit: 'ml',
        precision: 1,
        conversionVersion: converted.conversionVersion,
      };
      return { entered, canonical, context: 'daily_log' };
    }
    case 'physical_activity': {
      if (entry.minutes.trim() === '' && entry.value.trim() === '') return null;
      const raw = entry.minutes.trim() !== '' ? entry.minutes : entry.value;
      const num = Number(raw);
      if (!Number.isFinite(num) || num < 0) return null;
      const entered: EnteredObservationValue = {
        kind: 'physical_activity',
        minutes: num,
        activityType: entry.activityType,
        unit: 'min',
        precision: 0,
      };
      return {
        entered,
        canonical: { ...entered, conversionVersion: CONVERSION_RULE_VERSION },
        context: entry.activityType,
      };
    }
    case 'body_weight': {
      if (entry.value.trim() === '') return null;
      const num = Number(entry.value);
      if (!Number.isFinite(num) || num <= 0) return null;
      const converted = convertWeightToKg(num, entry.weightUnit);
      const entered: EnteredObservationValue = {
        kind: 'scalar',
        value: num,
        unit: entry.weightUnit,
        precision: 1,
      };
      const canonical: CanonicalObservationValue = {
        kind: 'scalar',
        value: converted.exact,
        unit: 'kg',
        precision: 2,
        conversionVersion: converted.conversionVersion,
      };
      return { entered, canonical, context: 'morning' };
    }
    case 'fatigue': {
      if (entry.ordinalScore === null) return null;
      const entered: EnteredObservationValue = {
        kind: 'fatigue_ordinal',
        score: entry.ordinalScore,
        label: getFatigueLabel(entry.ordinalScore),
        scaleId: FATIGUE_SCALE_ID,
        scaleVersion: FATIGUE_SCALE_VERSION,
        questionText: FATIGUE_QUESTION_TEXT,
      };
      return {
        entered,
        canonical: { ...entered, conversionVersion: CONVERSION_RULE_VERSION },
        context: 'self_report',
      };
    }
  }
}

function hasAnyFormInput(state: FormState): boolean {
  return METRIC_ORDER.some((metricId) => {
    const entry = state[metricId];
    return (
      entry.skipped ||
      entry.skipReason.trim() !== '' ||
      entry.value.trim() !== '' ||
      entry.systolic.trim() !== '' ||
      entry.diastolic.trim() !== '' ||
      entry.hours.trim() !== '' ||
      entry.minutes.trim() !== '' ||
      entry.ordinalScore !== null ||
      entry.note.trim() !== ''
    );
  });
}

function computeEverydayDayNumber(localDate: string, workspaceCreatedAtIso: string): number {
  const startDate = /^\d{4}-\d{2}-\d{2}/.test(workspaceCreatedAtIso)
    ? workspaceCreatedAtIso.slice(0, 10)
    : localDate;
  const startMs = Date.parse(`${startDate}T00:00:00Z`);
  const curMs = Date.parse(`${localDate}T00:00:00Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(curMs)) {
    return 1;
  }
  return Math.max(1, Math.floor((curMs - startMs) / 86_400_000) + 1);
}

export const CheckInRoute: React.FC = () => {
  const {
    activeWorkspace,
    checkInService,
    clock,
    refreshWorkspaceBundle,
    setHasUnsavedDraft,
    vaultLockVersion,
    target,
  } = useCrewSignal();

  const jumpToMetric = (metricId: string) => {
    const group = document.getElementById('entry-' + metricId);
    group?.scrollIntoView({ block: 'center' });
    group?.focus({ preventScroll: true });
  };

  useEffect(() => {
    if (target) jumpToMetric(target);
  }, [target]);

  const [formState, setFormState] = useState<FormState>(createInitialFormState);
  const [draftId, setDraftId] = useState<string>(() => makeId('draft'));
  const [draftRevision, setDraftRevision] = useState<number>(1);
  const [operationId, setOperationId] = useState<string>(() => makeId('op'));
  const [autosaveNote, setAutosaveNote] = useState<string>('Draft ready');
  const [saving, setSaving] = useState<boolean>(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [saveFailed, setSaveFailed] = useState<boolean>(false);
  const [receiptMessage, setReceiptMessage] = useState<string | null>(null);

  const hydratedDraftRef = useRef<string | null>(null);
  const activeWorkspaceIdRef = useRef<string | null>(activeWorkspace?.workspaceId ?? null);
  const draftPersistedRef = useRef<boolean>(false);
  const autosaveTimerRef = useRef<number | null>(null);
  const skipNextAutosaveRef = useRef<boolean>(false);

  // Sync dirty draft state up to provider so SW update / close guards know a draft is open.
  useEffect(() => {
    setHasUnsavedDraft(hasAnyFormInput(formState));
    return () => {
      setHasUnsavedDraft(false);
    };
  }, [formState, setHasUnsavedDraft]);

  // Clear in-memory form immediately when the vault locks or auto-locks.
  useEffect(() => {
    if (vaultLockVersion === 0) return;
    if (autosaveTimerRef.current !== null) {
      window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    hydratedDraftRef.current = null;
    draftPersistedRef.current = false;
    skipNextAutosaveRef.current = true;
    setFormState(createInitialFormState());
    setDraftId(makeId('draft'));
    setDraftRevision(1);
    setOperationId(makeId('op'));
    setErrors([]);
    setSaveFailed(false);
    setReceiptMessage(null);
    setAutosaveNote('Draft cleared (vault locked)');
  }, [vaultLockVersion]);

  // Reset form state completely when switching workspaces and recover that workspace's draft only.
  useEffect(() => {
    const wsId = activeWorkspace?.workspaceId ?? null;
    activeWorkspaceIdRef.current = wsId;
    if (autosaveTimerRef.current !== null) {
      window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    if (!activeWorkspace || !wsId) return;
    if (hydratedDraftRef.current === wsId) return;
    hydratedDraftRef.current = wsId;

    // Reset immediately so previous workspace fields never leak or autosave into the new workspace.
    draftPersistedRef.current = false;
    skipNextAutosaveRef.current = true;
    setFormState(createInitialFormState());
    setDraftId(makeId('draft'));
    setDraftRevision(1);
    setOperationId(makeId('op'));
    setErrors([]);
    setSaveFailed(false);
    setReceiptMessage(null);
    setAutosaveNote('Draft ready');

    let cancelled = false;
    void checkInService
      .recoverDraft(wsId)
      .then((recovered) => {
        if (cancelled || activeWorkspaceIdRef.current !== wsId) return;
        if (!recovered) return;
        if (recovered.workspaceId && recovered.workspaceId !== wsId) return;

        draftPersistedRef.current = true;
        skipNextAutosaveRef.current = true;
        setDraftId(recovered.draftId);
        setDraftRevision((recovered.revision ?? 1) + 1);
        setAutosaveNote('Recovered saved draft');
        const next = createInitialFormState();

        if (recovered.entries) {
          for (const metricId of METRIC_ORDER) {
            const savedEntry = recovered.entries[metricId] as DraftMetricEntry | undefined;
            if (savedEntry) {
              next[metricId] = { ...createDefaultEntry(), ...savedEntry };
            }
          }
        } else {
          // Legacy single-metric draft compatibility fallback.
          const metricId = recovered.metricId;
          const target = next[metricId];
          if (target) {
            const raw = recovered.rawFields;
            if (metricId === 'blood_pressure') {
              target.systolic = raw.primary;
              target.diastolic = raw.secondary ?? '';
            } else {
              target.value = raw.primary;
            }
            if (raw.hours !== undefined) target.hours = raw.hours;
            if (raw.minutes !== undefined) target.minutes = raw.minutes;
            if (raw.moodScore !== null) target.ordinalScore = raw.moodScore;
            else if (raw.fatigueScore !== undefined && raw.fatigueScore !== null) {
              target.ordinalScore = raw.fatigueScore;
            }
            if (raw.glucoseContext) target.glucoseContext = raw.glucoseContext;
            if (raw.activityType) target.activityType = raw.activityType;
            if (raw.sleepType) target.sleepType = raw.sleepType;
            target.note = recovered.note;
          }
        }
        setFormState(next);
      })
      .catch(() => {
        // Ignore recovery errors when storage is locked or empty.
      });

    return () => {
      cancelled = true;
    };
  }, [activeWorkspace, checkInService]);

  useEffect(() => {
    if (!activeWorkspace) return;
    if (skipNextAutosaveRef.current) {
      skipNextAutosaveRef.current = false;
      return;
    }
    if (!hasAnyFormInput(formState)) {
      return;
    }
    const targetWorkspaceId = activeWorkspace.workspaceId;
    const handle = window.setTimeout(() => {
      if (activeWorkspaceIdRef.current !== targetWorkspaceId) {
        return;
      }
      const nowIso = clock.nowIso();
      const everydayTiming = resolveEverydayTiming(
        nowIso,
        activeWorkspace.timezone || clock.localTimezone(),
      );
      const isMission = activeWorkspace.kind === 'mission' && Boolean(activeWorkspace.missionStartUtc);
      const missionDay = isMission
        ? Math.max(
            1,
            resolveMissionTiming(
              nowIso,
              activeWorkspace.missionStartUtc as string,
              activeWorkspace.missionEndUtc,
            ).missionDay,
          )
        : computeEverydayDayNumber(everydayTiming.localDate, activeWorkspace.createdAt);

      const activeMetricId: MetricId =
        METRIC_ORDER.find((metricId) => {
          const entry = formState[metricId];
          return (
            entry.skipped ||
            entry.value.trim() !== '' ||
            entry.systolic.trim() !== '' ||
            entry.diastolic.trim() !== '' ||
            entry.hours.trim() !== '' ||
            entry.minutes.trim() !== '' ||
            entry.ordinalScore !== null ||
            entry.note.trim() !== ''
          );
        }) ?? 'heart_rate';
      const entry = formState[activeMetricId];
      const def = METRIC_DEFINITIONS[activeMetricId];
      const timeHHMM = nowIso.slice(11, 16);
      const entriesSnapshot: Record<string, DraftMetricEntry> = {};
      for (const metricId of METRIC_ORDER) {
        entriesSnapshot[metricId] = { ...formState[metricId] };
      }

      const draft: CheckInDraft = {
        draftId,
        profileId: activeWorkspace.profileId,
        workspaceId: targetWorkspaceId,
        revision: draftRevision,
        mode: activeWorkspace.kind === 'demo' ? 'demo' : 'personal',
        metricId: activeMetricId,
        stage: 'record',
        rawFields: {
          primary: activeMetricId === 'blood_pressure' ? entry.systolic : entry.value,
          ...(activeMetricId === 'blood_pressure' ? { secondary: entry.diastolic } : {}),
          ...(activeMetricId === 'sleep' ? { hours: entry.hours, minutes: entry.minutes, sleepType: entry.sleepType } : {}),
          ...(activeMetricId === 'blood_glucose' ? { glucoseContext: entry.glucoseContext } : {}),
          ...(activeMetricId === 'physical_activity' ? { activityType: entry.activityType } : {}),
          moodScore: activeMetricId === 'mood' ? entry.ordinalScore : null,
          ...(activeMetricId === 'fatigue' ? { fatigueScore: entry.ordinalScore } : {}),
        },
        entries: entriesSnapshot,
        selectedUnit: def.canonicalUnit,
        rawObservedTimeText: timeHHMM,
        observedMissionDay: missionDay,
        observedTimeHHMM: timeHHMM,
        observedAtUtc: nowIso,
        missionEpochUtc: activeWorkspace.missionStartUtc ?? activeWorkspace.createdAt,
        originalTimezone: activeWorkspace.timezone || 'UTC',
        method: def.methodOptions[0] ?? 'manual',
        context: def.contextOptions[0] ?? 'Not specified',
        provenance: def.entryMode,
        note: entry.note,
        validationState: {
          valid: true,
          errors: {},
          firstInvalidField: null,
          announcement: null,
        },
        normalizedCandidate: null,
        conversionVersion: CONVERSION_RULE_VERSION,
        retentionStatus: 'retained',
        commitStatus: 'uncommitted',
        committedObservationId: null,
        createdAtUtc: nowIso,
        updatedAtUtc: nowIso,
      };

      void checkInService
        .saveDraft(targetWorkspaceId, draft)
        .then(() => {
          if (activeWorkspaceIdRef.current !== targetWorkspaceId) return;
          draftPersistedRef.current = true;
          setAutosaveNote('Draft autosaved');
        })
        .catch(() => {
          if (activeWorkspaceIdRef.current !== targetWorkspaceId) return;
          setAutosaveNote('Draft kept in view (storage pending)');
        });
    }, 500);
    autosaveTimerRef.current = handle;

    return () => {
      window.clearTimeout(handle);
      if (autosaveTimerRef.current === handle) {
        autosaveTimerRef.current = null;
      }
    };
  }, [activeWorkspace, checkInService, clock, draftId, draftRevision, formState]);

  const updateEntry = useCallback(
    (metricId: MetricId, patch: Partial<MetricFormEntry>) => {
      setReceiptMessage(null);
      setFormState((prev) => ({
        ...prev,
        [metricId]: {
          ...prev[metricId],
          ...patch,
        },
      }));
    },
    [],
  );

  const toggleSkip = useCallback((metricId: MetricId) => {
    setReceiptMessage(null);
    setFormState((prev) => {
      const current = prev[metricId];
      const nextSkipped = !current.skipped;
      return {
        ...prev,
        [metricId]: {
          ...current,
          skipped: nextSkipped,
          value: nextSkipped ? '' : current.value,
          systolic: nextSkipped ? '' : current.systolic,
          diastolic: nextSkipped ? '' : current.diastolic,
          hours: nextSkipped ? '' : current.hours,
          minutes: nextSkipped ? '' : current.minutes,
          ordinalScore: nextSkipped ? null : current.ordinalScore,
        },
      };
    });
  }, []);

  const warningsByMetric = useMemo(() => {
    const warnings: Partial<Record<MetricId, string>> = {};
    for (const metricId of METRIC_ORDER) {
      const entry = formState[metricId];
      if (entry.skipped) continue;
      const built = buildEnteredAndCanonical(metricId, entry);
      if (!built) continue;
      const warn = getEntryWarning(built.entered);
      if (warn) {
        warnings[metricId] = warn;
      }
    }
    return warnings;
  }, [formState]);

  const handleCommit = useCallback(async () => {
    if (!activeWorkspace) {
      setErrors(['No active workspace selected.']);
      return;
    }

    const validationErrors: string[] = [];
    const nowIso = clock.nowIso();
    const isMission = activeWorkspace.kind === 'mission' && Boolean(activeWorkspace.missionStartUtc);
    const missionTiming = isMission
      ? resolveMissionTiming(
          nowIso,
          activeWorkspace.missionStartUtc as string,
          activeWorkspace.missionEndUtc,
        )
      : null;
    const everydayTiming = resolveEverydayTiming(
      nowIso,
      activeWorkspace.timezone || clock.localTimezone(),
    );

    const readings: Array<{ observation: Observation; expectedWorkspaceId: string }> = [];
    const skipped: CommitCheckInSkip[] = [];

    for (const metricId of METRIC_ORDER) {
      const entry = formState[metricId];
      const def = METRIC_DEFINITIONS[metricId];

      if (entry.skipped) {
        skipped.push({
          eventId: makeId(`skip_${metricId}`),
          metric: metricId,
          kind: 'skipped',
          ...(entry.skipReason.trim() ? { reason: entry.skipReason.trim() } : {}),
          createdAt: nowIso,
        });
        continue;
      }

      const built = buildEnteredAndCanonical(metricId, entry);
      if (!built) {
        if (
          metricId === 'blood_pressure' &&
          (entry.systolic.trim() !== '' || entry.diastolic.trim() !== '')
        ) {
          validationErrors.push(
            `${def.shortLabel}: Enter both systolic and diastolic values.`,
          );
        }
        continue;
      }

      const missionDay = Math.max(
        1,
        missionTiming
          ? missionTiming.missionDay
          : computeEverydayDayNumber(everydayTiming.localDate, activeWorkspace.createdAt),
      );
      const missionEpochUtc = activeWorkspace.missionStartUtc ?? activeWorkspace.createdAt;
      const timeLabel = nowIso.slice(11, 16);
      const originalTimezone = everydayTiming.timeZone || 'UTC';
      const timing: ObservationTiming =
        metricId === 'sleep' && built.entered.kind === 'sleep_duration'
          ? {
              kind: 'period',
              endingMissionDay: missionDay,
              durationMinutes: built.entered.durationMinutes,
              sleepType: entry.sleepType,
              reportedAtUtc: nowIso,
              reportedMissionDay: missionDay,
              reportedTimeLabel: timeLabel,
              missionEpochUtc,
              originalTimezone,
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
              missionDay,
              observedAtUtc: nowIso,
              missionEpochUtc,
              missionTimeLabel: timeLabel,
              originalTimezone,
              precision: 'minute',
            };

      const observation: Observation = {
        observationId: makeId(`obs_${metricId}`),
        profileId: activeWorkspace.profileId,
        workspaceId: activeWorkspace.workspaceId,
        metricId,
        timing,
        recordedAtUtc: nowIso,
        entered: built.entered,
        canonical: built.canonical,
        method: 'manual_entry',
        context: built.context,
        provenance: def.entryMode,
        quality: 'valid',
        qualityNote: null,
        note: entry.note.trim() ? entry.note.trim() : null,
        sourceDraftId: draftId,
        importBatchId: null,
        correctionHistory: [],
        localDate: everydayTiming.localDate,
        timezone: everydayTiming.timeZone,
        ...(missionTiming ? { missionDay: missionTiming.missionDay } : {}),
        revision: 1,
      };

      readings.push({
        observation,
        expectedWorkspaceId: activeWorkspace.workspaceId,
      });
    }

    if (readings.length === 0 && skipped.length === 0) {
      validationErrors.push(
        'Record at least one health indicator or mark one as Skipped before saving.',
      );
    }

    if (validationErrors.length > 0) {
      setErrors(validationErrors);
      setSaveFailed(false);
      return;
    }

    setErrors([]);
    setSaving(true);
    if (autosaveTimerRef.current !== null) {
      window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    try {
      const receipt = await checkInService.commitCheckIn({
        workspaceId: activeWorkspace.workspaceId,
        operationId,
        ...(draftPersistedRef.current ? { draftId } : {}),
        readings,
        skipped,
      });

      setSaveFailed(false);
      setReceiptMessage(
        receipt.replayed
          ? `Recovered existing commit (${receipt.observationIds.length} readings, ${receipt.skippedEventIds.length} skipped).`
          : `Saved ${receipt.observationIds.length} reading${receipt.observationIds.length === 1 ? '' : 's'}. Skipped ${receipt.skippedEventIds.length}.`,
      );
      draftPersistedRef.current = false;
      skipNextAutosaveRef.current = true;
      setFormState(createInitialFormState());
      setDraftId(makeId('draft'));
      setDraftRevision(1);
      setOperationId(makeId('op'));
      setAutosaveNote('Draft ready');
      await refreshWorkspaceBundle();
    } catch (err) {
      // Preserve operationId so "Retry Save" replays idempotently.
      setSaveFailed(true);
      setErrors([
        err instanceof Error
          ? err.message
          : 'Save failed. Your operation ID is preserved so you can retry safely.',
      ]);
    } finally {
      setSaving(false);
    }
  }, [activeWorkspace, checkInService, clock, draftId, formState, operationId, refreshWorkspaceBundle]);

  useEffect(() => {
    if (receiptMessage || errors.length) {
      document.querySelector('.cs-checkin-route .cs-alert')?.scrollIntoView({ block: 'center' });
    }
  }, [receiptMessage, errors]);

  return (
    <section className="cs-route cs-checkin-route" aria-labelledby="checkin-heading">
      <header className="cs-route-header cs-card">
        <div>
          <h1 id="checkin-heading" className="cs-heading-1">
            Health check-in
          </h1>
          <p className="cs-text-supporting">
            Enter one or more readings. Leave anything else blank.
          </p>
        </div>
        <select className="cs-input cs-jump" aria-label="Jump to indicator" value=""
          onChange={event => jumpToMetric(event.target.value)}>
          <option value="" disabled>Jump to indicator</option>
          {METRIC_ORDER.map(id => <option key={id} value={id}>{METRIC_DEFINITIONS[id].name}</option>)}
        </select>
      </header>

      {errors.length > 0 && (
        <div className="cs-alert cs-alert-error" role="alert" aria-live="assertive">
          <AlertTriangle size={18} aria-hidden="true" />
          <div>
            <strong>Could not save check-in</strong>
            <ul>
              {errors.map((err, idx) => (
                <li key={idx}>{err}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {receiptMessage && (
        <div className="cs-alert cs-alert-success" role="status" aria-live="polite">
          <CheckCircle2 size={18} aria-hidden="true" />
          <span>{receiptMessage}</span>
        </div>
      )}

      <form
        className="cs-checkin-form"
        onSubmit={(e) => {
          e.preventDefault();
          void handleCommit();
        }}
        noValidate
      >
        {METRIC_ORDER.map((metricId) => {
          const def = METRIC_DEFINITIONS[metricId];
          const entry = formState[metricId];
          const warning = warningsByMetric[metricId];

          return (
            <fieldset key={metricId} id={'entry-' + metricId} tabIndex={-1}
              className="cs-card cs-metric-fieldset">
              <legend className="cs-sr-only">{def.name}</legend>
              <div className="cs-entry-header">
                <h2><MetricIcon id={metricId} />{def.name}</h2>
                <button
                  type="button"
                  className={`cs-btn cs-btn-sm cs-touch-target ${
                    entry.skipped ? 'cs-btn-warning' : 'cs-btn-ghost'
                  }`}
                  aria-pressed={entry.skipped}
                  aria-label={entry.skipped ? `Undo skip ${def.shortLabel}` : `Skip ${def.shortLabel}`}
                  onClick={() => toggleSkip(metricId)}
                >
                  <SkipForward size={14} aria-hidden="true" />
                  <span>{entry.skipped ? 'Undo skip' : 'Skip'}</span>
                </button>
              </div>

              {entry.skipped ? (
                <div className="cs-skip-panel">
                  <p className="cs-text-supporting">
                    No numeric value will be stored for this indicator.
                  </p>
                  <label className="cs-field">
                    <span className="cs-label">Reason (optional)</span>
                    <input
                      type="text"
                      className="cs-input"
                      value={entry.skipReason}
                      placeholder="Unavailable sensor, resting, not needed"
                      onChange={(e) => updateEntry(metricId, { skipReason: e.target.value })}
                    />
                  </label>
                </div>
              ) : (
                <div className="cs-metric-inputs">
                  {metricId === 'blood_pressure' && (
                    <div className="cs-inline-fields">
                      <label className="cs-field">
                        <span className="cs-label">Systolic (mmHg)</span>
                        <input
                          type="number"
                          inputMode="decimal"
                          className="cs-input"
                          value={entry.systolic}
                          onChange={(e) => updateEntry(metricId, { systolic: e.target.value })}
                        />
                      </label>
                      <label className="cs-field">
                        <span className="cs-label">Diastolic (mmHg)</span>
                        <input
                          type="number"
                          inputMode="decimal"
                          className="cs-input"
                          value={entry.diastolic}
                          onChange={(e) => updateEntry(metricId, { diastolic: e.target.value })}
                        />
                      </label>
                    </div>
                  )}

                  {metricId === 'blood_glucose' && (
                    <div className="cs-inline-fields">
                      <label className="cs-field">
                        <span className="cs-label">Value</span>
                        <input
                          type="number"
                          inputMode="decimal"
                          step="any"
                          className="cs-input"
                          value={entry.value}
                          onChange={(e) => updateEntry(metricId, { value: e.target.value })}
                        />
                      </label>
                      <label className="cs-field">
                        <span className="cs-label">Unit</span>
                        <select
                          className="cs-input"
                          value={entry.glucoseUnit}
                          onChange={(e) =>
                            updateEntry(metricId, {
                              glucoseUnit: e.target.value as GlucoseUnit,
                            })
                          }
                        >
                          <option value="mmol/L">mmol/L</option>
                          <option value="mg/dL">mg/dL</option>
                        </select>
                      </label>
                      <label className="cs-field">
                        <span className="cs-label">Context</span>
                        <select
                          className="cs-input"
                          value={entry.glucoseContext}
                          onChange={(e) =>
                            updateEntry(metricId, {
                              glucoseContext: e.target.value as GlucoseContext,
                            })
                          }
                        >
                          {(Object.keys(GLUCOSE_CONTEXT_LABELS) as GlucoseContext[]).map(
                            (ctx) => (
                              <option key={ctx} value={ctx}>
                                {GLUCOSE_CONTEXT_LABELS[ctx]}
                              </option>
                            ),
                          )}
                        </select>
                      </label>
                    </div>
                  )}

                  {metricId === 'body_temperature' && (
                    <div className="cs-inline-fields">
                      <label className="cs-field">
                        <span className="cs-label">Temperature</span>
                        <input
                          type="number"
                          inputMode="decimal"
                          step="any"
                          className="cs-input"
                          value={entry.value}
                          onChange={(e) => updateEntry(metricId, { value: e.target.value })}
                        />
                      </label>
                      <label className="cs-field">
                        <span className="cs-label">Unit</span>
                        <select
                          className="cs-input"
                          value={entry.temperatureUnit}
                          onChange={(e) =>
                            updateEntry(metricId, {
                              temperatureUnit: e.target.value as TemperatureUnit,
                            })
                          }
                        >
                          <option value="C">Celsius (°C)</option>
                          <option value="F">Fahrenheit (°F)</option>
                        </select>
                      </label>
                    </div>
                  )}

                  {metricId === 'sleep' && (
                    <div className="cs-inline-fields">
                      <label className="cs-field">
                        <span className="cs-label">Hours</span>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          className="cs-input"
                          value={entry.hours}
                          onChange={(e) => updateEntry(metricId, { hours: e.target.value })}
                        />
                      </label>
                      <label className="cs-field">
                        <span className="cs-label">Minutes</span>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          max={59}
                          className="cs-input"
                          value={entry.minutes}
                          onChange={(e) => updateEntry(metricId, { minutes: e.target.value })}
                        />
                      </label>
                      <label className="cs-field">
                        <span className="cs-label">Sleep type</span>
                        <select
                          className="cs-input"
                          value={entry.sleepType}
                          onChange={(e) =>
                            updateEntry(metricId, { sleepType: e.target.value as SleepType })
                          }
                        >
                          {(Object.keys(SLEEP_TYPE_LABELS) as SleepType[]).map((type) => (
                            <option key={type} value={type}>
                              {SLEEP_TYPE_LABELS[type]}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  )}

                  {metricId === 'fluid_intake' && (
                    <div className="cs-inline-fields">
                      <label className="cs-field">
                        <span className="cs-label">Volume (0 is valid)</span>
                        <input
                          type="number"
                          inputMode="decimal"
                          min={0}
                          step="any"
                          className="cs-input"
                          value={entry.value}
                          onChange={(e) => updateEntry(metricId, { value: e.target.value })}
                        />
                      </label>
                      <label className="cs-field">
                        <span className="cs-label">Unit</span>
                        <select
                          className="cs-input"
                          value={entry.fluidUnit}
                          onChange={(e) =>
                            updateEntry(metricId, { fluidUnit: e.target.value as FluidUnit })
                          }
                        >
                          <option value="ml">ml</option>
                          <option value="l">l</option>
                          <option value="fl_oz">fl oz</option>
                        </select>
                      </label>
                    </div>
                  )}

                  {metricId === 'physical_activity' && (
                    <div className="cs-inline-fields">
                      <label className="cs-field">
                        <span className="cs-label">Minutes (0 is valid)</span>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          className="cs-input"
                          value={entry.minutes}
                          onChange={(e) => updateEntry(metricId, { minutes: e.target.value })}
                        />
                      </label>
                      <label className="cs-field">
                        <span className="cs-label">Activity type</span>
                        <select
                          className="cs-input"
                          value={entry.activityType}
                          onChange={(e) =>
                            updateEntry(metricId, {
                              activityType: e.target.value as ActivityType,
                            })
                          }
                        >
                          {(Object.keys(ACTIVITY_TYPE_LABELS) as ActivityType[]).map((type) => (
                            <option key={type} value={type}>
                              {ACTIVITY_TYPE_LABELS[type]}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  )}

                  {metricId === 'body_weight' && (
                    <div className="cs-inline-fields">
                      <label className="cs-field">
                        <span className="cs-label">Weight</span>
                        <input
                          type="number"
                          inputMode="decimal"
                          step="any"
                          min={0}
                          className="cs-input"
                          value={entry.value}
                          onChange={(e) => updateEntry(metricId, { value: e.target.value })}
                        />
                      </label>
                      <label className="cs-field">
                        <span className="cs-label">Unit</span>
                        <select
                          className="cs-input"
                          value={entry.weightUnit}
                          onChange={(e) =>
                            updateEntry(metricId, { weightUnit: e.target.value as WeightUnit })
                          }
                        >
                          <option value="kg">kg</option>
                          <option value="lb">lb</option>
                        </select>
                      </label>
                    </div>
                  )}

                  {metricId === 'mood' && (
                    <div className="cs-ordinal-group" role="group" aria-label={MOOD_QUESTION_TEXT}>
                      {MOOD_SCALE_SPEC.choices.map((choice) => {
                        const selected = entry.ordinalScore === choice.score;
                        return (
                          <button
                            key={choice.score}
                            type="button"
                            className={`cs-btn cs-touch-target ${
                              selected ? 'cs-btn-primary' : 'cs-btn-secondary'
                            }`}
                            aria-pressed={selected}
                            onClick={() => updateEntry(metricId, { ordinalScore: choice.score })}
                          >
                            {choice.score}: {choice.label}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {metricId === 'fatigue' && (
                    <div
                      className="cs-ordinal-group"
                      role="group"
                      aria-label={FATIGUE_QUESTION_TEXT}
                    >
                      {FATIGUE_SCALE_SPEC.choices.map((choice) => {
                        const selected = entry.ordinalScore === choice.score;
                        return (
                          <button
                            key={choice.score}
                            type="button"
                            className={`cs-btn cs-touch-target ${
                              selected ? 'cs-btn-primary' : 'cs-btn-secondary'
                            }`}
                            aria-pressed={selected}
                            onClick={() => updateEntry(metricId, { ordinalScore: choice.score })}
                          >
                            {choice.score}: {choice.label}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {(metricId === 'heart_rate' ||
                    metricId === 'oxygen_saturation' ||
                    metricId === 'respiratory_rate') && (
                    <label className="cs-field">
                      <span className="cs-label">
                        {def.shortLabel} ({def.canonicalUnit})
                      </span>
                      <input
                        type="number"
                        inputMode="decimal"
                        step="any"
                        className="cs-input"
                        value={entry.value}
                        onChange={(e) => updateEntry(metricId, { value: e.target.value })}
                      />
                    </label>
                  )}

                  <details className="cs-note" open={!!entry.note || undefined}>
                    <summary>{entry.note ? 'Private note' : 'Add a private note'}</summary>
                    <input
                      type="text"
                      aria-label={'Private note for ' + def.shortLabel}
                      className="cs-input"
                      value={entry.note}
                      placeholder="Optional context"
                      onChange={(e) => updateEntry(metricId, { note: e.target.value })}
                    />
                  </details>

                  {warning && (
                    <p className="cs-inline-warning" role="status">
                      <AlertTriangle size={14} aria-hidden="true" />
                      <span>{warning}</span>
                    </p>
                  )}
                </div>
              )}
            </fieldset>
          );
        })}

        <div className="cs-sticky-action-bar" role="region" aria-label="Save check-in actions">
          <span className="cs-text-supporting">{autosaveNote}</span>
          <button
            type="submit"
            className="cs-btn cs-btn-primary cs-touch-target"
            disabled={saving}
          >
            {saveFailed ? (
              <>
                <RotateCcw size={16} aria-hidden="true" />
                <span>{saving ? 'Retrying...' : 'Retry Save'}</span>
              </>
            ) : (
              <>
                <Save size={16} aria-hidden="true" />
                <span>{saving ? 'Saving...' : 'Save Check-in'}</span>
              </>
            )}
          </button>
        </div>
      </form>
    </section>
  );
};
