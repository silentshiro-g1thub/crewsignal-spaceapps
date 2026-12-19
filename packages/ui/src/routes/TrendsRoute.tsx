import { MetricIcon } from '../components/MetricIcon';
import React, { useMemo, useState } from 'react';
import {
  CONVERSION_RULE_VERSION,
  METRIC_DEFINITIONS,
  METRIC_ORDER,
  formatObservationDisplay,
  getActiveObservations,
  type AppPreferences,
  type CanonicalObservationValue,
  type EnteredObservationValue,
  type MetricId,
  type Observation,
  getObservationSortTimestampMs,
} from '@crewsignal/shared';

const DEFAULT_DISPLAY_UNITS: AppPreferences['displayUnits'] = {
  blood_glucose: 'mmol/L',
  body_temperature: 'C',
  fluid_intake: 'ml',
  body_weight: 'kg',
};
import { Check, Edit3, X } from 'lucide-react';
import { AccessibleChart } from '../components/AccessibleChart';
import { useCrewSignal } from '../context/CrewSignalContext';

function getNumericPointValue(obs: Observation): number | null {
  switch (obs.canonical.kind) {
    case 'scalar':
      return obs.canonical.value;
    case 'blood_pressure':
      return obs.canonical.systolic;
    case 'sleep_duration':
      return obs.canonical.durationMinutes;
    case 'mood_ordinal':
      return obs.canonical.score;
    case 'physical_activity':
      return obs.canonical.minutes;
    case 'fatigue_ordinal':
      return obs.canonical.score;
  }
}

export const TrendsRoute: React.FC = () => {
  const {
    activeWorkspace,
    bundle,
    selectedMetricId: selectedMetric,
    setSelectedMetricId: setSelectedMetric,
    checkInService,
    refreshWorkspaceBundle,
  } = useCrewSignal();

  const [editingObsId, setEditingObsId] = useState<string | null>(null);
  const [correctedValue, setCorrectedValue] = useState<string>('');
  const [correctedSystolic, setCorrectedSystolic] = useState<string>('');
  const [correctedDiastolic, setCorrectedDiastolic] = useState<string>('');
  const [correctionReason, setCorrectionReason] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);

  const observations = useMemo(() => {
    const active = getActiveObservations(bundle?.observations ?? []);
    return active
      .filter((obs) => obs.metricId === selectedMetric)
      .sort((a, b) => getObservationSortTimestampMs(a) - getObservationSortTimestampMs(b));
  }, [bundle?.observations, selectedMetric]);

  const activeReference = useMemo(() => {
    const refs = (bundle?.references ?? []).filter(
      (r) => r.metricId === selectedMetric && r.status === 'active',
    );
    if (refs.length === 0) return null;
    return refs.sort((a, b) => b.version - a.version)[0] ?? null;
  }, [bundle?.references, selectedMetric]);

  const chartSeries = useMemo(() => {
    return observations
      .map((obs) => {
        const val = getNumericPointValue(obs);
        if (val === null) return null;
        const label =
          obs.localDate ??
          (obs.timing.kind === 'period'
            ? `M+${obs.timing.endingMissionDay}`
            : obs.timing.observedAtUtc.slice(0, 10));
        return {
          id: obs.observationId,
          label,
          value: val,
          displayValue: formatObservationDisplay(obs, DEFAULT_DISPLAY_UNITS).primaryText,
        };
      })
      .filter((pt): pt is NonNullable<typeof pt> => pt !== null);
  }, [observations]);

  const referenceValue = useMemo(() => {
    if (!activeReference?.value) return null;
    if (activeReference.value.kind === 'scalar') return activeReference.value.value;
    if (activeReference.value.kind === 'blood_pressure') return activeReference.value.systolic;
    return null;
  }, [activeReference]);

  const beginCorrection = (obs: Observation) => {
    setErrorMsg(null);
    setEditingObsId(obs.observationId);
    setCorrectionReason('');
    if (obs.entered.kind === 'scalar') {
      setCorrectedValue(String(obs.entered.value));
    } else if (obs.entered.kind === 'blood_pressure') {
      setCorrectedSystolic(String(obs.entered.systolic));
      setCorrectedDiastolic(String(obs.entered.diastolic));
    } else if (obs.entered.kind === 'sleep_duration') {
      setCorrectedValue(String(obs.entered.durationMinutes));
    } else if (obs.entered.kind === 'physical_activity') {
      setCorrectedValue(String(obs.entered.minutes));
    } else {
      setCorrectedValue(String(obs.entered.score));
    }
  };

  const submitCorrection = async (obs: Observation) => {
    if (!activeWorkspace) return;
    if (!correctionReason.trim()) {
      setErrorMsg('Provide a brief reason for the correction so audit history stays clear.');
      return;
    }

    let nextEntered: EnteredObservationValue;
    let nextCanonical: CanonicalObservationValue;

    if (obs.entered.kind === 'blood_pressure') {
      const sys = Number(correctedSystolic);
      const dia = Number(correctedDiastolic);
      if (!Number.isFinite(sys) || !Number.isFinite(dia) || sys <= 0 || dia <= 0) {
        setErrorMsg('Enter valid positive systolic and diastolic values.');
        return;
      }
      nextEntered = { ...obs.entered, systolic: sys, diastolic: dia };
      nextCanonical = {
        ...nextEntered,
        conversionVersion: CONVERSION_RULE_VERSION,
      };
    } else if (obs.entered.kind === 'scalar') {
      const num = Number(correctedValue);
      if (!Number.isFinite(num)) {
        setErrorMsg('Enter a valid numeric reading.');
        return;
      }
      nextEntered = { ...obs.entered, value: num };
      nextCanonical = {
        kind: 'scalar',
        value: num,
        unit: obs.entered.unit,
        precision: obs.entered.precision,
        conversionVersion: CONVERSION_RULE_VERSION,
      };
    } else if (obs.entered.kind === 'sleep_duration') {
      const mins = Math.round(Number(correctedValue));
      if (!Number.isFinite(mins) || mins < 0) {
        setErrorMsg('Enter a valid sleep duration in minutes.');
        return;
      }
      nextEntered = { ...obs.entered, durationMinutes: mins, reportedNoSleep: mins === 0 };
      nextCanonical = {
        ...nextEntered,
        conversionVersion: CONVERSION_RULE_VERSION,
      };
    } else if (obs.entered.kind === 'physical_activity') {
      const mins = Number(correctedValue);
      if (!Number.isFinite(mins) || mins < 0) {
        setErrorMsg('Enter valid activity minutes (0 or higher).');
        return;
      }
      nextEntered = { ...obs.entered, minutes: mins };
      nextCanonical = {
        ...nextEntered,
        conversionVersion: CONVERSION_RULE_VERSION,
      };
    } else {
      const score = Number(correctedValue);
      if (!Number.isInteger(score) || score < 1 || score > 5) {
        setErrorMsg('Enter a score between 1 and 5.');
        return;
      }
      const castScore = score as 1 | 2 | 3 | 4 | 5;
      nextEntered = { ...obs.entered, score: castScore };
      nextCanonical = {
        ...nextEntered,
        conversionVersion: CONVERSION_RULE_VERSION,
      };
    }

    setSavingId(obs.observationId);
    setErrorMsg(null);
    try {
      const updatedObservation: Observation = {
        ...obs,
        entered: nextEntered,
        canonical: nextCanonical,
      };
      await checkInService.correctObservation({
        workspaceId: activeWorkspace.workspaceId,
        operationId: `corr_${obs.observationId}_${Date.now()}`,
        observationId: obs.observationId,
        updatedObservation,
        reason: correctionReason.trim(),
        ...(obs.revision !== undefined ? { expectedRevision: obs.revision } : {}),
      });
      setEditingObsId(null);
      await refreshWorkspaceBundle();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save correction.');
    } finally {
      setSavingId(null);
    }
  };

  const def = METRIC_DEFINITIONS[selectedMetric];

  return (
    <section className="cs-route cs-trends-route" aria-labelledby="trends-heading">
      <header className="cs-route-header cs-card">
        <div>
          <h1 id="trends-heading" className="cs-heading-1">
            Trends & history
          </h1>
          <p className="cs-text-supporting">
            Compare readings over time and review past corrections.
          </p>
        </div>
        <label className="cs-field">
          <span className="cs-label">Indicator</span>
          <select
            className="cs-input cs-touch-target"
            value={selectedMetric}
            onChange={(e) => {
              setSelectedMetric(e.target.value as MetricId);
              setEditingObsId(null);
              setErrorMsg(null);
            }}
          >
            {METRIC_ORDER.map((metricId) => (
              <option key={metricId} value={metricId}>
                {METRIC_DEFINITIONS[metricId].name}
              </option>
            ))}
          </select>
        </label>
      </header>

      <div className="cs-card">
        <div className="cs-section-header">
          <h2 className="cs-heading-2"><MetricIcon id={selectedMetric} />{def.name}</h2>
          {activeReference ? (
            <span className="cs-badge cs-badge-neutral">
              Personal reference: {activeReference.label} (v{activeReference.version})
            </span>
          ) : (
            <span className="cs-badge cs-badge-neutral">No personal reference set</span>
          )}
        </div>

        <AccessibleChart
          title={`${def.shortLabel} trend`}
          unit={def.canonicalUnit}
          points={chartSeries}
          referenceValue={referenceValue}
          referenceLabel={activeReference?.label}
        />
      </div>

      {errorMsg && (
        <div className="cs-alert cs-alert-error" role="alert">
          <span>{errorMsg}</span>
        </div>
      )}

      <section className="cs-card" aria-labelledby="observations-heading">
        <div className="cs-section-header">
          <h2 id="observations-heading" className="cs-heading-2">
            Recent Observations ({observations.length})
          </h2>
        </div>

        {observations.length === 0 ? (
          <p className="cs-text-body">No observations recorded yet for {def.shortLabel}.</p>
        ) : (
          <ul className="cs-obs-list">
            {[...observations].reverse().map((obs) => {
              const isEditing = editingObsId === obs.observationId;
              return (
                <li key={obs.observationId} className="cs-obs-row">
                  <div className="cs-obs-main">
                    <div>
                      <strong>{formatObservationDisplay(obs, DEFAULT_DISPLAY_UNITS).primaryText}</strong>
                      <span className="cs-text-supporting cs-obs-meta">
                        {' '}
                        {(obs.timing.kind === 'instant' ? obs.timing.observedAtUtc : obs.timing.windowEndUtc ?? obs.timing.reportedAtUtc).slice(0, 16).replace('T', ' ')} UTC
                      </span>
                      {obs.correctionHistory.length > 0 && (
                        <span className="cs-badge cs-badge-neutral">
                          Corrected ({obs.correctionHistory.length})
                        </span>
                      )}
                    </div>
                    {!isEditing && (
                      <button
                        type="button"
                        className="cs-btn cs-btn-ghost cs-touch-target"
                        onClick={() => beginCorrection(obs)}
                      >
                        <Edit3 size={14} aria-hidden="true" />
                        <span>Correct Reading</span>
                      </button>
                    )}
                  </div>

                  {obs.note && <p className="cs-text-supporting">Note: {obs.note}</p>}

                  {isEditing && (
                    <div className="cs-inline-correction">
                      {obs.entered.kind === 'blood_pressure' ? (
                        <div className="cs-inline-fields">
                          <label className="cs-field">
                            <span className="cs-label">Systolic</span>
                            <input
                              type="number"
                              className="cs-input"
                              value={correctedSystolic}
                              onChange={(e) => setCorrectedSystolic(e.target.value)}
                            />
                          </label>
                          <label className="cs-field">
                            <span className="cs-label">Diastolic</span>
                            <input
                              type="number"
                              className="cs-input"
                              value={correctedDiastolic}
                              onChange={(e) => setCorrectedDiastolic(e.target.value)}
                            />
                          </label>
                        </div>
                      ) : (
                        <label className="cs-field">
                          <span className="cs-label">
                            Corrected value ({'unit' in obs.entered ? obs.entered.unit : '1-5 scale'})
                          </span>
                          <input
                            type="number"
                            step="any"
                            className="cs-input"
                            value={correctedValue}
                            onChange={(e) => setCorrectedValue(e.target.value)}
                          />
                        </label>
                      )}
                      <label className="cs-field">
                        <span className="cs-label">Correction reason</span>
                        <input
                          type="text"
                          className="cs-input"
                          value={correctionReason}
                          placeholder="Typo, re-measurement, unit fix"
                          onChange={(e) => setCorrectionReason(e.target.value)}
                        />
                      </label>
                      <div className="cs-action-row">
                        <button
                          type="button"
                          className="cs-btn cs-btn-primary cs-touch-target"
                          disabled={savingId === obs.observationId}
                          onClick={() => void submitCorrection(obs)}
                        >
                          <Check size={14} aria-hidden="true" />
                          <span>Save Correction</span>
                        </button>
                        <button
                          type="button"
                          className="cs-btn cs-btn-secondary cs-touch-target"
                          onClick={() => setEditingObsId(null)}
                        >
                          <X size={14} aria-hidden="true" />
                          <span>Cancel</span>
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </section>
  );
};
