import React, { useMemo } from 'react';
import {
  METRIC_DEFINITIONS,
  METRIC_ORDER,
  compareObservationToReference,
  evaluateMetricSchedule,
  formatObservationDisplay,
  getActiveObservations,
  getReadingStatus,
  resolveEverydayTiming,
  resolveMissionTiming,
  type AppPreferences,
  type MetricId,
  type Observation,
  type PersonalReference,
  getObservationSortTimestampMs,
} from '@crewsignal/shared';

const DEFAULT_DISPLAY_UNITS: AppPreferences['displayUnits'] = {
  blood_glucose: 'mmol/L',
  body_temperature: 'C',
  fluid_intake: 'ml',
  body_weight: 'kg',
};
import { MetricIcon } from '../components/MetricIcon';
import { Plus, TrendingUp, ArrowUpRight, Archive, Clock } from 'lucide-react';
import { useCrewSignal } from '../context/CrewSignalContext';

function getLatestObservationByMetric(
  observations: readonly Observation[],
): Partial<Record<MetricId, Observation>> {
  const latest: Partial<Record<MetricId, Observation>> = {};
  for (const obs of observations) {
    const existing = latest[obs.metricId];
    if (!existing || getObservationSortTimestampMs(obs) > getObservationSortTimestampMs(existing)) {
      latest[obs.metricId] = obs;
    }
  }
  return latest;
}

function getLatestReferenceByMetric(
  references: readonly PersonalReference[],
): Partial<Record<MetricId, PersonalReference>> {
  const latest: Partial<Record<MetricId, PersonalReference>> = {};
  for (const ref of references) {
    if (ref.status !== 'active') continue;
    const existing = latest[ref.metricId];
    if (!existing || ref.version > existing.version) {
      latest[ref.metricId] = ref;
    }
  }
  return latest;
}

function formatShortTimestamp(obs: Observation): string {
  if (obs.timing.kind === 'period') {
    return `Day M+${obs.timing.endingMissionDay}`;
  }
  if (obs.localDate) {
    return obs.localDate;
  }
  return obs.timing.observedAtUtc.slice(0, 10);
}

export const TodayRoute: React.FC = () => {
  const {
    activeWorkspace,
    bundle,
    clock,
    setSelectedMetricId,
    navigate,
  } = useCrewSignal();

  const observations = useMemo(
    () => getActiveObservations(bundle?.observations ?? []),
    [bundle?.observations],
  );
  const references = bundle?.references ?? [];
  const schedules = bundle?.schedules ?? [];
  const nowIso = clock.nowIso();

  const schedulesByMetric = useMemo(() => {
    const map: Partial<Record<MetricId, (typeof schedules)[number]>> = {};
    for (const sched of schedules) {
      if (sched.metricId) {
        map[sched.metricId] = sched;
      }
    }
    return map;
  }, [schedules]);

  const workspaceHeader = useMemo(() => {
    if (!activeWorkspace) {
      return {
        modeLabel: 'No workspace selected',
        primaryDate: nowIso.slice(0, 10),
        secondaryMeta: clock.localTimezone(),
        isDemo: false,
      };
    }

    if (activeWorkspace.kind === 'mission' && activeWorkspace.missionStartUtc) {
      const missionTiming = resolveMissionTiming(
        nowIso,
        activeWorkspace.missionStartUtc,
        activeWorkspace.missionEndUtc,
      );
      return {
        modeLabel: activeWorkspace.missionName ?? activeWorkspace.name,
        primaryDate: `Mission Day ${missionTiming.label}`,
        secondaryMeta: `UTC ${missionTiming.utcTimeHHMM} (${missionTiming.phase.replace('_', ' ')})`,
        isDemo: false,
      };
    }

    const everydayTiming = resolveEverydayTiming(
      nowIso,
      activeWorkspace.timezone || clock.localTimezone(),
    );
    return {
      modeLabel: activeWorkspace.name,
      primaryDate: everydayTiming.localDate,
      secondaryMeta: `${everydayTiming.localTimeHHMM} ${everydayTiming.timeZone}`,
      isDemo: activeWorkspace.kind === 'demo',
    };
  }, [activeWorkspace, clock, nowIso]);

  const latestByMetric = useMemo(
    () => getLatestObservationByMetric(observations),
    [observations],
  );
  const refsByMetric = useMemo(
    () => getLatestReferenceByMetric(references),
    [references],
  );

  const dueMetrics = useMemo(() => {
    const hasCustomSchedules = Object.keys(schedulesByMetric).length > 0;
    if (hasCustomSchedules) {
      return METRIC_ORDER.filter((metricId) => {
        const sched = schedulesByMetric[metricId];
        if (!sched || !sched.enabled) {
          return false;
        }
        const freshness = evaluateMetricSchedule({
          metricId,
          latestObservation: latestByMetric[metricId] ?? null,
          schedule: sched,
          referenceNowUtc: nowIso,
        });
        return freshness.status === 'due_no_entries' || freshness.status === 'past_interval';
      });
    }
    return METRIC_ORDER.filter((metricId) => !latestByMetric[metricId]).slice(0, 4);
  }, [latestByMetric, nowIso, schedulesByMetric]);

  return (
    <section className="cs-route cs-today-route" aria-labelledby="today-heading">
      <header className="cs-route-header">
        <div>
          <h1 id="today-heading" className="cs-heading-1">
            {activeWorkspace?.kind === 'mission' ? workspaceHeader.primaryDate : 'Today'}
          </h1>
          <p className="cs-inline-meta">
            <Clock size={16} aria-hidden="true" />
            {activeWorkspace?.kind !== 'mission' && (
              <span>{new Intl.DateTimeFormat('en', {
                weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC',
              }).format(new Date(workspaceHeader.primaryDate))}</span>
            )}
            <span>{workspaceHeader.secondaryMeta}</span>
            {workspaceHeader.isDemo && <strong role="status">Synthetic demo data</strong>}
          </p>
        </div>
        <div className="cs-action-row">
          <button type="button" className="cs-btn cs-btn-secondary" onClick={() => navigate('more', 'interchange')}>
            <Archive size={17} aria-hidden="true" /> Backup
          </button>
          <button type="button" className="cs-btn cs-btn-primary" onClick={() => navigate('check_in')}>
            <Plus size={19} aria-hidden="true" /> Start check-in
          </button>
        </div>
      </header>

      <section className="cs-due-section" aria-labelledby="due-heading">
        <h2 id="due-heading">Daily routine</h2>
        <p>{dueMetrics.length
          ? (schedules.length ? 'Due for a reading' : 'Suggested readings to get started')
          : 'You’re up to date'}</p>
        {dueMetrics.length === 0 ? (
          <p className="cs-text-body">
            Every scheduled indicator in this workspace has a recent observation. You can still log an extra reading or review trends.
          </p>
        ) : (
          <ul className="cs-chip-list" aria-label="Due indicators">
            {dueMetrics.map((metricId) => (
              <li key={metricId}>
                <button
                  type="button"
                  className="cs-chip cs-touch-target"
                  onClick={() => navigate('check_in', metricId)}
                >
                  {METRIC_DEFINITIONS[metricId].shortLabel} <ArrowUpRight size={16} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="indicators-heading">
        <div className="cs-section-header">
          <h2 id="indicators-heading" className="cs-heading-2">
            <span>Health indicators</span>
          </h2>
          <span className="cs-text-supporting">
            Self-logged readings, non-diagnostic
          </span>
        </div>

        <div className="cs-metric-grid">
          {METRIC_ORDER.map((metricId) => {
            const def = METRIC_DEFINITIONS[metricId];
            const obs = latestByMetric[metricId];
            const ref = refsByMetric[metricId];
            const comparison = obs ? compareObservationToReference(obs, ref ?? null) : null;
            const scheduleFreshness = evaluateMetricSchedule({
              metricId,
              latestObservation: obs ?? null,
              schedule: schedulesByMetric[metricId] ?? null,
              referenceNowUtc: nowIso,
            });
            const readingStatus = getReadingStatus(
              obs ?? null,
              comparison,
              scheduleFreshness,
            );

            return (
              <article
                key={metricId}
                className="cs-card cs-metric-card"
                aria-label={def.name}
              >
                <div className="cs-metric-card-top">
                  <h3 className="cs-metric-title"><MetricIcon id={metricId} />{def.shortLabel}</h3>
                  {obs && <span className={`cs-status-pill cs-status-${readingStatus}`}>
                    {readingStatus.replace(/_/g, ' ')}
                  </span>}
                </div>
                <p className="cs-metric-value">
                  {obs
                    ? formatObservationDisplay(obs, DEFAULT_DISPLAY_UNITS).primaryText
                    : 'Not logged'}
                </p>
                {obs && <p className="cs-text-supporting cs-metric-meta">
                  Latest · {formatShortTimestamp(obs)}
                </p>}
                <div className="cs-metric-card-actions">
                  <button
                    type="button"
                    className="cs-btn cs-btn-ghost cs-touch-target"
                    onClick={() => navigate('check_in', metricId)}
                    aria-label={'Record ' + def.shortLabel}
                  >
                    <Plus size={16} aria-hidden="true" /> Record
                  </button>
                  <button
                    type="button"
                    className="cs-btn cs-btn-ghost cs-touch-target"
                    aria-label={'Trend for ' + def.shortLabel}
                    onClick={() => {
                      setSelectedMetricId(metricId);
                      navigate('trends');
                    }}
                  >
                    <TrendingUp size={16} aria-hidden="true" /> Trend
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </section>
  );
};
