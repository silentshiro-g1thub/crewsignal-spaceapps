import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  BODY_SYSTEM_DEFINITIONS,
  BODY_SYSTEM_RESEARCH,
  formatObservationDisplay,
  METRIC_DEFINITIONS,
  type AppPreferences,
  type BodySystemId,
  type MetricId,
  type Observation,
  getObservationSortTimestampMs,
} from '@crewsignal/shared';

export interface BodyExplorerPanelProps {
  observations?: readonly Observation[];
  selectedSystemId?: BodySystemId;
  onSelectSystem?: (systemId: BodySystemId) => void;
  onSelectMetric?: (metricId: MetricId) => void;
  displayUnits?: AppPreferences['displayUnits'];
}

const DEFAULT_DISPLAY_UNITS: AppPreferences['displayUnits'] = {
  blood_glucose: 'mmol/L',
  body_temperature: 'C',
  fluid_intake: 'ml',
  body_weight: 'kg',
};

function getAnchorGeometry(anchorType: 'head' | 'chest' | 'limb' | 'whole_body'): {
  cx: number;
  cy: number;
  r: number;
} {
  switch (anchorType) {
    case 'head':
      return { cx: 100, cy: 38, r: 16 };
    case 'chest':
      return { cx: 100, cy: 96, r: 20 };
    case 'limb':
      return { cx: 138, cy: 148, r: 15 };
    case 'whole_body':
    default:
      return { cx: 62, cy: 148, r: 14 };
  }
}

export function BodyExplorerPanel({
  observations = [],
  selectedSystemId,
  onSelectSystem,
  onSelectMetric,
  displayUnits = DEFAULT_DISPLAY_UNITS,
}: BodyExplorerPanelProps) {
  const [internalSelected, setInternalSelected] = useState<BodySystemId>(
    selectedSystemId ?? BODY_SYSTEM_DEFINITIONS[0]?.id ?? 'sleep_cognition',
  );
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const activeId = selectedSystemId ?? internalSelected;

  const setActive = (id: BodySystemId) => {
    setInternalSelected(id);
    onSelectSystem?.(id);
  };

  const latestByMetric = useMemo(() => {
    const map = new Map<MetricId, Observation>();
    for (const obs of observations) {
      const existing = map.get(obs.metricId);
      if (!existing || getObservationSortTimestampMs(obs) > getObservationSortTimestampMs(existing)) {
        map.set(obs.metricId, obs);
      }
    }
    return map;
  }, [observations]);

  const activeSystem =
    BODY_SYSTEM_DEFINITIONS.find((sys) => sys.id === activeId) ?? BODY_SYSTEM_DEFINITIONS[0];

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const total = BODY_SYSTEM_DEFINITIONS.length;
    if (total === 0) return;

    let nextIndex: number | null = null;
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      nextIndex = (index + 1) % total;
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + total) % total;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = total - 1;
    }

    if (nextIndex !== null) {
      event.preventDefault();
      const targetSystem = BODY_SYSTEM_DEFINITIONS[nextIndex];
      if (targetSystem) {
        setActive(targetSystem.id);
      }
      buttonRefs.current[nextIndex]?.focus();
    }
  };

  const getLatestSummaryForSystem = (metricIds: readonly MetricId[]): string => {
    const found: string[] = [];
    for (const metricId of metricIds) {
      const obs = latestByMetric.get(metricId);
      if (obs) {
        const display = formatObservationDisplay(obs, displayUnits);
        found.push(`${METRIC_DEFINITIONS[metricId].shortLabel}: ${display.primaryText}`);
      }
    }
    return found.length > 0 ? found.join('; ') : 'No readings recorded';
  };

  return (
    <section className="cs-body-explorer" aria-labelledby="cs-body-explorer-heading">
      <div>
        <h2 id="cs-body-explorer-heading">Body system explorer</h2>
        <p className="cs-muted">
          Use arrow keys or click a body system to inspect linked indicators, latest readings,
          and spaceflight research limits.
        </p>
      </div>

      <div className="cs-body-grid">
        <div className="cs-body-map-card">
          <svg
            className="cs-body-svg"
            viewBox="0 0 200 260"
            role="img"
            aria-label="Simplified schematic highlighting CrewSignal body system regions"
          >
            {/* Neutral human silhouette */}
            <circle cx="100" cy="38" r="22" fill="none" stroke="var(--border-strong)" strokeWidth="2" />
            <rect
              x="70"
              y="66"
              width="60"
              height="86"
              rx="18"
              fill="none"
              stroke="var(--border-strong)"
              strokeWidth="2"
            />
            <line x1="70" y1="80" x2="42" y2="146" stroke="var(--border-strong)" strokeWidth="2" strokeLinecap="round" />
            <line x1="130" y1="80" x2="158" y2="146" stroke="var(--border-strong)" strokeWidth="2" strokeLinecap="round" />
            <line x1="86" y1="152" x2="80" y2="236" stroke="var(--border-strong)" strokeWidth="2" strokeLinecap="round" />
            <line x1="114" y1="152" x2="120" y2="236" stroke="var(--border-strong)" strokeWidth="2" strokeLinecap="round" />

            {BODY_SYSTEM_DEFINITIONS.map((sys, idx) => {
              const geom = getAnchorGeometry(sys.anchorType);
              const isSelected = sys.id === activeId;
              const offsetY = sys.id === 'immune_context' ? -18 : sys.id === 'nutrition_metabolism' ? 18 : 0;
              return (
                <g key={sys.id}>
                  <circle
                    cx={geom.cx}
                    cy={geom.cy + offsetY}
                    r={isSelected ? geom.r + 3 : geom.r - 2}
                    fill={isSelected ? 'var(--accent-surface)' : 'var(--surface)'}
                    stroke={isSelected ? 'var(--accent)' : 'var(--border-strong)'}
                    strokeWidth={isSelected ? 3 : 1.5}
                  />
                  <text
                    x={geom.cx}
                    y={geom.cy + offsetY + 4}
                    textAnchor="middle"
                    fontSize="11"
                    fontWeight="700"
                    fill="var(--text-primary)"
                  >
                    {idx + 1}
                  </text>
                </g>
              );
            })}
          </svg>

          <div className="cs-stack" style={{ width: '100%' }} role="group" aria-label="Body systems">
            {BODY_SYSTEM_DEFINITIONS.map((sys, idx) => {
              const isSelected = sys.id === activeId;
              return (
                <button
                  key={sys.id}
                  ref={(el) => {
                    buttonRefs.current[idx] = el;
                  }}
                  type="button"
                  className="cs-body-region-btn"
                  aria-pressed={isSelected}
                  onClick={() => setActive(sys.id)}
                  onKeyDown={(event) => handleKeyDown(event, idx)}
                >
                  <strong>
                    {idx + 1}. {sys.name}
                  </strong>
                  <span className="cs-muted">{sys.coverageLabel}</span>
                </button>
              );
            })}
          </div>
        </div>

        {activeSystem ? (
          <div className="cs-card" aria-live="polite">
            <div className="cs-card-header">
              <h3>{activeSystem.name}</h3>
              <span className="cs-chip">{activeSystem.coverageLabel}</span>
            </div>
            <p>{activeSystem.summary}</p>
            <p className="cs-muted">
              <strong>Limit:</strong> {activeSystem.limitation}
            </p>
            <p className="cs-secondary">
              <strong>Research context:</strong> {BODY_SYSTEM_RESEARCH[activeSystem.id].text}
            </p>

            <div className="cs-stack">
              <h4>Linked indicators</h4>
              <div className="cs-row">
                {activeSystem.metricIds.map((metricId) => {
                  const obs = latestByMetric.get(metricId);
                  const latestText = obs
                    ? formatObservationDisplay(obs, displayUnits).primaryText
                    : 'No reading';
                  return (
                    <button
                      key={metricId}
                      type="button"
                      className="cs-btn"
                      onClick={() => onSelectMetric?.(metricId)}
                    >
                      <span>{METRIC_DEFINITIONS[metricId].shortLabel}:</span>
                      <strong>{latestText}</strong>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <div className="cs-table-wrap">
        <table className="cs-table">
          <caption>Body system coverage and latest observation summary</caption>
          <thead>
            <tr>
              <th scope="col">System</th>
              <th scope="col">Coverage</th>
              <th scope="col">Indicators</th>
              <th scope="col">Latest readings</th>
              <th scope="col">Research context</th>
            </tr>
          </thead>
          <tbody>
            {BODY_SYSTEM_DEFINITIONS.map((sys) => (
              <tr key={sys.id}>
                <th scope="row">{sys.name}</th>
                <td>{sys.coverageLabel}</td>
                <td>{sys.metricIds.map((id) => METRIC_DEFINITIONS[id].shortLabel).join(', ')}</td>
                <td>{getLatestSummaryForSystem(sys.metricIds)}</td>
                <td>{BODY_SYSTEM_RESEARCH[sys.id].text}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
