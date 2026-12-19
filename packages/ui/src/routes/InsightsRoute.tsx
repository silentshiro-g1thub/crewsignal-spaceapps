import React, { useMemo, useState } from 'react';
import {
  EVIDENCE_REGISTRY,
  GUIDANCE_DISCLAIMER,
  evaluateDefensibleGuidance,
  getActiveObservations,
  type GuidanceObservationInput,
  type GuidanceWorkspaceKind,
  type Observation,
} from '@crewsignal/shared';
import { AlertCircle, CheckCircle2, FileText, RefreshCw, ShieldAlert, XCircle } from 'lucide-react';
import { useCrewSignal } from '../context/CrewSignalContext';

function formatSuppressionReason(reason: string): string {
  switch (reason) {
    case 'insufficient_coverage':
      return 'Insufficient coverage';
    case 'below_meaningful_difference':
      return 'Noise guard (below meaningful difference)';
    case 'source_retired':
      return 'Source retired';
    case 'source_missing':
      return 'Source missing';
    case 'subject_review_required':
      return 'Awaiting subject review';
    case 'dismissed':
      return 'Dismissed by user';
    case 'cooldown_active':
      return 'Cooldown active';
    case 'excluded_quality':
      return 'Excluded due to entry quality';
    case 'no_reference':
      return 'No personal reference baseline';
    case 'contradictory_records':
      return 'Contradictory same-day records';
    case 'not_applicable_workspace':
      return 'Not applicable to this workspace';
    default:
      return reason.replace(/_/g, ' ');
  }
}

function toGuidanceCanonicalValue(
  canonical: Observation['canonical'],
): GuidanceObservationInput['canonicalValue'] {
  switch (canonical.kind) {
    case 'scalar':
      return { kind: 'scalar', value: canonical.value, unit: canonical.unit };
    case 'blood_pressure':
      return {
        kind: 'blood_pressure',
        systolic: canonical.systolic,
        diastolic: canonical.diastolic,
        unit: canonical.unit,
      };
    case 'sleep_duration':
      return {
        kind: 'sleep_duration',
        durationMinutes: canonical.durationMinutes,
        unit: canonical.unit,
      };
    case 'mood_ordinal':
      return {
        kind: 'mood_ordinal',
        value: canonical.score,
        label: canonical.label,
        unit: 'ordinal',
      };
    case 'physical_activity':
      return {
        kind: 'scalar',
        value: canonical.minutes,
        unit: canonical.unit,
      };
    case 'fatigue_ordinal':
      return {
        kind: 'mood_ordinal',
        value: canonical.score,
        label: canonical.label,
        unit: 'ordinal',
      };
  }
}

export const InsightsRoute: React.FC = () => {
  const {
    activeWorkspace,
    bundle,
    clock,
    navigate,
    dismissedRuleIds,
    dismissRule,
  } = useCrewSignal();
  const [recheckCounter, setRecheckCounter] = useState<number>(0);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const guidanceResult = useMemo(() => {
    const observations = getActiveObservations(bundle?.observations ?? []).map(
      (obs): GuidanceObservationInput => ({
        observationId: obs.observationId,
        metricId: obs.metricId,
        timing: obs.timing,
        localDate: obs.localDate ?? null,
        canonicalValue: toGuidanceCanonicalValue(obs.canonical),
        quality: obs.quality,
      }),
    );

    const workspaceKind: GuidanceWorkspaceKind =
      activeWorkspace?.kind === 'mission' ? 'mission' : 'everyday';

    return evaluateDefensibleGuidance({
      workspaceKind,
      observations,
      references: bundle?.references ?? [],
      evidenceRegistry: EVIDENCE_REGISTRY as Parameters<
        typeof evaluateDefensibleGuidance
      >[0]['evidenceRegistry'],
      dismissedRuleIds,
      nowUtc: clock.nowIso(),
      subjectReviewGate: {
        allowHeuristicPersonalComparisons: true,
      },
    });
  }, [activeWorkspace?.kind, bundle?.observations, bundle?.references, clock, dismissedRuleIds, recheckCounter]);

  const handleDismiss = (ruleId: string) => {
    dismissRule(ruleId);
    setStatusNotice(`Dismissed guidance rule "${ruleId}".`);
  };

  const handleRecheck = () => {
    setRecheckCounter((c) => c + 1);
    setStatusNotice('Guidance re-evaluated against current workspace observations.');
  };

  const handlePrepareReport = () => {
    navigate('more');
  };

  return (
    <section className="cs-route cs-insights-route" aria-labelledby="insights-heading">
      <header className="cs-route-header cs-card">
        <div>
          <h1 id="insights-heading" className="cs-heading-1">
            Insights & Guidance
          </h1>
          <p className="cs-text-supporting">
            Explainable personal comparisons backed by offline reference summaries.
          </p>
        </div>
        <button
          type="button"
          className="cs-btn cs-btn-secondary cs-touch-target"
          onClick={handleRecheck}
        >
          <RefreshCw size={15} aria-hidden="true" />
          <span>Recheck All</span>
        </button>
      </header>

      <div className="cs-alert cs-alert-info" role="note">
        <ShieldAlert size={18} aria-hidden="true" />
        <span>{GUIDANCE_DISCLAIMER}</span>
      </div>

      {statusNotice && (
        <div className="cs-alert cs-alert-success" role="status" aria-live="polite">
          <CheckCircle2 size={16} aria-hidden="true" />
          <span>{statusNotice}</span>
        </div>
      )}

      {guidanceResult.entryValidationNotices.length > 0 && (
        <section className="cs-card" aria-labelledby="validation-notices-heading">
          <h2 id="validation-notices-heading" className="cs-heading-2">
            Excluded Entry Quality Notices
          </h2>
          <ul className="cs-plain-list">
            {guidanceResult.entryValidationNotices.map((notice) => (
              <li key={notice.observationId} className="cs-text-body">
                <strong>{notice.metricId}</strong>: {notice.reason}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="active-guidance-heading">
        <h2 id="active-guidance-heading" className="cs-heading-2">
          Active Guidance ({guidanceResult.items.length})
        </h2>

        {guidanceResult.items.length === 0 ? (
          <div className="cs-card">
            <p className="cs-text-body">
              No active guidance items right now. This happens when readings stay within normal variation, coverage is still building, or cited sources are retired.
            </p>
          </div>
        ) : (
          <div className="cs-stack">
            {guidanceResult.items.map((item) => (
              <article key={item.ruleId} className="cs-card cs-guidance-card">
                <div className="cs-section-header">
                  <div className="cs-badge-row">
                    <span className="cs-badge cs-badge-neutral">{item.metricId}</span>
                    <span
                      className={`cs-badge ${
                        item.isHeuristic ? 'cs-badge-warning' : 'cs-badge-accent'
                      }`}
                    >
                      {item.isHeuristic ? 'Heuristic comparison' : 'Subject-reviewed'}
                    </span>
                  </div>
                  <span className="cs-text-supporting">
                    Rule {item.ruleId} v{item.ruleVersion}
                  </span>
                </div>

                <h3 className="cs-heading-2">{item.title}</h3>
                <p className="cs-text-body">{item.summary}</p>

                <dl className="cs-meta-grid">
                  <div>
                    <dt>Triggering readings</dt>
                    <dd>{item.triggeringObservationIds.length} observations</dd>
                  </div>
                  <div>
                    <dt>Comparison window</dt>
                    <dd>
                      {item.comparisonWindow.observationCount} readings across{' '}
                      {item.comparisonWindow.distinctDays} days
                    </dd>
                  </div>
                  <div>
                    <dt>Uncertainty</dt>
                    <dd>{item.uncertainty}</dd>
                  </div>
                  <div>
                    <dt>Proposed next step</dt>
                    <dd>{item.proposedNextStep}</dd>
                  </div>
                </dl>

                <div className="cs-source-box">
                  <h4 className="cs-label">Offline source summary</h4>
                  <ul className="cs-plain-list">
                    {item.offlineSourceSummary.map((src) => (
                      <li key={src.sourceId} className="cs-text-supporting">
                        {src.shortTitle} ({src.summaryVersion}, checked {src.checkedDate})
                      </li>
                    ))}
                  </ul>
                </div>

                <p className="cs-text-supporting cs-disclaimer-line">
                  {item.disclaimer}
                </p>

                <div className="cs-action-row">
                  <button
                    type="button"
                    className="cs-btn cs-btn-secondary cs-touch-target"
                    onClick={handleRecheck}
                  >
                    <RefreshCw size={14} aria-hidden="true" />
                    <span>Recheck</span>
                  </button>
                  <button
                    type="button"
                    className="cs-btn cs-btn-ghost cs-touch-target"
                    onClick={() => handleDismiss(item.ruleId)}
                  >
                    <XCircle size={14} aria-hidden="true" />
                    <span>Dismiss</span>
                  </button>
                  <button
                    type="button"
                    className="cs-btn cs-btn-primary cs-touch-target"
                    onClick={handlePrepareReport}
                  >
                    <FileText size={14} aria-hidden="true" />
                    <span>Prepare Report</span>
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="cs-card" aria-labelledby="suppressed-heading">
        <div className="cs-section-header">
          <h2 id="suppressed-heading" className="cs-heading-2">
            <AlertCircle size={16} aria-hidden="true" />
            <span>Suppressed Rules ({guidanceResult.suppressed.length})</span>
          </h2>
        </div>

        {guidanceResult.suppressed.length === 0 ? (
          <p className="cs-text-supporting">No rules are currently suppressed.</p>
        ) : (
          <ul className="cs-obs-list">
            {guidanceResult.suppressed.map((entry) => (
              <li key={`${entry.ruleId}-${entry.reason}`} className="cs-obs-row">
                <div className="cs-badge-row">
                  <strong>{entry.ruleId}</strong>
                  <span className="cs-badge cs-badge-neutral">
                    {formatSuppressionReason(entry.reason)}
                  </span>
                </div>
                <p className="cs-text-supporting">{entry.detail}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </section>
  );
};
