import { useMemo, useState } from 'react';
import ResultsChart from '../shared/charts/ResultsChart.jsx';
import { compareEmpiricalData, subscriptedTargets } from '../../engine/compareData.js';
import { overallFit, variableFitWords } from '../../engine/fitSummary.js';
import { colorForId } from '../shared/charts/seriesColor.js';
import { formatTooltipValue } from '../shared/charts/formatValue.js';
import t from '../shared/tokens.js';
import { useTheme } from '../shared/ThemeContext.jsx';

function MetricCard({ label, value, unit }) {
  const { C: d } = useTheme();
  return (
    <div style={{ flex: 1, minWidth: '90px', padding: t.space.sm, background: d.surfaceAlt, borderRadius: t.radius.md, border: `1px solid ${d.border}` }}>
      <div style={{ fontSize: t.fontSize.xs, color: d.textMuted, textTransform: 'uppercase', letterSpacing: '0.06em' }}>{label}</div>
      <div style={{ fontSize: t.fontSize.lg, fontWeight: t.fontWeight.semibold, color: d.text }}>{value ?? '—'}</div>
      {unit && <div style={{ fontSize: t.fontSize.xs, color: d.textMuted }}>{unit}</div>}
    </div>
  );
}

function MiniFitChart({ name, points, color, unit }) {
  const { C: d } = useTheme();
  const data = useMemo(() => {
    return points.map(p => ({
      time: p.time,
      observed: p.observed,
      simulated: p.simulated,
    }));
  }, [points]);

  return (
    <div style={{ marginBottom: t.space.md }}>
      <ResultsChart
        mode="small-multiple"
        data={data}
        series={[
          { key: 'observed', label: 'Data', unit, color },
          { key: 'simulated', label: 'Model', unit, color: d.textMuted, strokeDasharray: '4 2' },
        ]}
        height={220}
        xLabel="Time"
        showLegend
        exportFilename={`fit_${name.replace(/[^a-z0-9]+/gi, '_').toLowerCase()}.png`}
      />
    </div>
  );
}

// "How close is the model to the data?" — the first half of Run → Fit to
// data (FitToDataPanel.jsx). Leads with a plain-language verdict; the
// statistician's numbers (RMSE/MAE/MAPE/R²) sit behind a toggle.
export default function ModelFitPanel({ model, result, onImprove = null }) {
  const { C: d, resolvedThemeId } = useTheme();
  const chartPalette = resolvedThemeId === 'light' ? t.chartColorsLight : t.chartColors;
  const fit = useMemo(() => (result ? compareEmpiricalData(model, result) : { comparisons: [], summary: null }), [model, result]);
  const skipped = useMemo(() => subscriptedTargets(model), [model]);
  const [showNumbers, setShowNumbers] = useState(false);
  const overall = useMemo(() => overallFit(fit.comparisons), [fit]);

  const h = { fontSize: t.fontSize.md, fontWeight: t.fontWeight.semibold, color: d.text, margin: `0 0 ${t.space.sm}` };

  if (!result) {
    return (
      <section>
        <h3 style={h}>How close is the model to the data?</h3>
        <p style={{ color: d.textMuted, fontSize: t.fontSize.sm, margin: 0 }}>Run the model to compare it with the data.</p>
      </section>
    );
  }

  if (fit.comparisons.length === 0) {
    return (
      <section>
        <h3 style={h}>How close is the model to the data?</h3>
        <p style={{ color: d.textMuted, fontSize: t.fontSize.sm, margin: 0 }}>
          {fit.allOutsideRun?.length > 0
            ? 'All of the data is outside the time span this run covers, so there is nothing to compare yet.'
            : skipped.length > 0
            ? 'The only variables with data have subscripts, which this comparison doesn’t handle yet (see below).'
            : 'No data or reference-mode sketches are attached to the model’s variables yet. Add data points to an evidence record, or sketch a reference mode, to compare.'}
        </p>
        <SkippedNote skipped={skipped} d={d} />
        <OutsideRunNote comparisons={fit.allOutsideRun} result={result} d={d} />
      </section>
    );
  }

  const verdictColor = overall.verdict === 'close' ? d.success : overall.verdict === 'fair' ? d.warning : overall.verdict === 'far' ? d.danger : d.border;
  const allVars = [...(model.stocks || []), ...(model.flows || []), ...(model.auxiliaries || []), ...(model.constants || [])];

  return (
    <section>
      <h3 style={h}>How close is the model to the data?</h3>
      <div data-testid="fit-verdict" style={{ padding: t.space.md, background: d.surfaceAlt, border: `1px solid ${d.border}`, borderLeft: `4px solid ${verdictColor}`, borderRadius: t.radius.md, fontSize: t.fontSize.sm, color: d.text, marginBottom: t.space.md }}>
        <p style={{ margin: 0, lineHeight: 1.5 }}>{overall.sentence}</p>
        <ul style={{ margin: `${t.space.sm} 0 0`, paddingLeft: '18px', color: d.textMuted, display: 'flex', flexDirection: 'column', gap: '2px' }}>
          {fit.comparisons.map(c => (
            <li key={`${c.variableId}::${c.element || ''}::${c.aggregate || ''}`}><span style={{ color: d.text, fontWeight: t.fontWeight.medium }}>{c.label || c.name}</span>: {variableFitWords(c)}</li>
          ))}
        </ul>
        {onImprove && (
          <button type="button" onClick={onImprove} style={{ marginTop: t.space.sm, border: 'none', background: 'none', padding: 0, color: d.accent, cursor: 'pointer', fontSize: t.fontSize.sm, fontWeight: t.fontWeight.medium }}>
            {overall.verdict === 'close' ? 'Fine-tune the fit →' : 'Improve this fit →'}
          </button>
        )}
      </div>

      <SkippedNote skipped={skipped} d={d} />
      <OutsideRunNote comparisons={[...fit.comparisons, ...(fit.allOutsideRun || [])]} result={result} d={d} />

      <button type="button" aria-expanded={showNumbers} onClick={() => setShowNumbers(v => !v)} style={{ border: 'none', background: 'none', padding: 0, color: d.accent, cursor: 'pointer', fontSize: t.fontSize.xs, marginBottom: t.space.md }}>
        {showNumbers ? 'Hide the numbers' : 'Show the numbers (RMSE, MAE, MAPE, R²)'}
      </button>

      {showNumbers && (
        <div data-testid="fit-numbers">
          <p style={{ fontSize: t.fontSize.xs, color: d.textMuted, margin: `0 0 ${t.space.sm}` }}>
            RMSE and MAE are the typical gap in the variable’s own units (RMSE weighs big misses more). MAPE is the average gap as a % of the data. R² is how well the run follows the data’s ups and downs (1 is perfect).
          </p>
          {fit.summary && (
            <div style={{ display: 'flex', gap: t.space.sm, flexWrap: 'wrap', marginBottom: t.space.lg }}>
              <MetricCard label="RMSE" value={fit.summary.rmse.toExponential(3)} />
              <MetricCard label="MAE" value={fit.summary.mae.toExponential(3)} />
              <MetricCard label="MAPE" value={Number.isFinite(fit.summary.mape) ? `${(fit.summary.mape * 100).toFixed(1)}%` : '—'} />
              <MetricCard label="Points" value={fit.summary.count} />
            </div>
          )}
          <div style={{ overflowX: 'auto', marginBottom: t.space.lg }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: t.fontSize.sm }}>
              <thead>
                <tr style={{ borderBottom: `2px solid ${d.border}` }}>
                  <th style={{ textAlign: 'left', padding: '8px', color: d.textMuted }}>Variable</th>
                  <th style={{ textAlign: 'right', padding: '8px', color: d.textMuted }}>RMSE</th>
                  <th style={{ textAlign: 'right', padding: '8px', color: d.textMuted }}>MAE</th>
                  <th style={{ textAlign: 'right', padding: '8px', color: d.textMuted }}>MAPE</th>
                  <th style={{ textAlign: 'right', padding: '8px', color: d.textMuted }}>R²</th>
                  <th style={{ textAlign: 'right', padding: '8px', color: d.textMuted }}>Points</th>
                </tr>
              </thead>
              <tbody>
                {fit.comparisons.map(c => (
                  <tr key={`${c.variableId}::${c.element || ''}::${c.aggregate || ''}`} style={{ borderBottom: `1px solid ${d.border}` }}>
                    <td style={{ padding: '8px', color: d.text, fontWeight: t.fontWeight.medium }}>{c.label || c.name}</td>
                    <td style={{ textAlign: 'right', padding: '8px', color: d.text }}>{c.rmse.toExponential(3)}</td>
                    <td style={{ textAlign: 'right', padding: '8px', color: d.text }}>{c.mae.toExponential(3)}</td>
                    <td style={{ textAlign: 'right', padding: '8px', color: d.text }}>{Number.isFinite(c.mape) ? `${(c.mape * 100).toFixed(1)}%` : '—'}</td>
                    <td style={{ textAlign: 'right', padding: '8px', color: d.text }}>{c.r2 != null ? c.r2.toFixed(3) : '—'}</td>
                    <td style={{ textAlign: 'right', padding: '8px', color: d.text }}>{c.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <h4 style={{ fontSize: t.fontSize.sm, fontWeight: t.fontWeight.semibold, color: d.text, margin: `0 0 ${t.space.md}` }}>Data vs model</h4>
      {fit.comparisons.map(c => {
        const v = allVars.find(x => x.id === c.variableId);
        const label = c.label || c.name;
        return (
          <div key={`${c.variableId}::${c.element || ''}::${c.aggregate || ''}`} style={{ marginBottom: t.space.lg }}>
            <div style={{ fontSize: t.fontSize.sm, fontWeight: t.fontWeight.semibold, color: d.text, marginBottom: t.space.xs }}>
              {label} {v?.units ? `(${v.units})` : ''}
            </div>
            <MiniFitChart name={label} points={c.points} color={colorForId(c.variableId, chartPalette)} unit={v?.units} />
          </div>
        );
      })}
    </section>
  );
}

// Data points outside the run's time span can't be compared; they are
// counted and named, not silently left out of "N data points".
export function OutsideRunNote({ comparisons, result, d }) {
  const outside = (comparisons || []).filter(c => c.outsideRun > 0);
  if (!outside.length) return null;
  const axis = result?.timeAxis || [];
  const span = axis.length ? ` (the run covers ${axis[0]} to ${axis[axis.length - 1]})` : '';
  const total = outside.reduce((n, c) => n + c.outsideRun, 0);
  return (
    <p data-testid="fit-outside-run" style={{ fontSize: t.fontSize.xs, color: d.textMuted, margin: `0 0 ${t.space.md}` }}>
      {`${total} data point${total === 1 ? ' is' : 's are'} outside the run's time span${span} and not compared (${outside.map(c => `${c.label || c.name}: ${c.outsideRun}`).join(', ')}). Change the stop time in Run settings to include ${total === 1 ? 'it' : 'them'}, or remove ${total === 1 ? 'it' : 'them'} from the data.`}
    </p>
  );
}

// Data attached to a subscripted variable without an element is listed,
// not silently dropped. The modeller can choose an element (or say the
// record is a sum/mean) and it becomes fittable.
export function SkippedNote({ skipped, d }) {
  if (!skipped?.length) return null;
  const names = skipped.map(s => s.label || s.name).join(', ');
  return (
    <p data-testid="fit-skipped" style={{ fontSize: t.fontSize.xs, color: d.textMuted, margin: `0 0 ${t.space.md}` }}>
      {`Not compared: ${names}. The data is recorded against the whole variable, but a subscripted variable has one value per element. Record it against an element (or say it is a sum or mean) to fit it.`}
    </p>
  );
}
