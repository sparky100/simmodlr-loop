import { useState, useEffect } from 'react';
import { searchRuns } from '../../db/models.js';
import t from '../shared/tokens.js';
import { useTheme } from '../shared/ThemeContext.jsx';

// Recent Runs — a cross-model search over every run the signed-in user can
// see.
//
// The gap this fills: a run belongs to a model, but what you actually
// remember is the experiment ("the high-growth case from Tuesday"), not
// which model it belonged to. Before this, the only way to find a run was
// to already be inside the right model and scroll its history.
//
// The model name is resolved from the model lists the Library already has
// loaded, rather than embedded in the SQL — see searchRuns() in
// src/db/models.js for why.

function relativeTime(dateStr) {
  const diff = Date.now() - new Date(dateStr).getTime();
  const h = Math.floor(diff / 3600000);
  if (h < 1) return 'just now';
  if (h < 24) return `${h}h ago`;
  return new Date(dateStr).toLocaleDateString();
}

export default function RecentRunsPanel({ modelNames, onOpenModel }) {
  const { C: d } = useTheme();
  const [query, setQuery] = useState('');
  const [runs, setRuns] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    searchRuns({ query, limit: 50 }).then(({ data, error: err }) => {
      if (cancelled) return;
      if (err) setError(err.message || 'The run search failed.');
      else setError(null);
      setRuns(data || []);
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [query]);

  return (
    <div style={{ width: '100%' }}>
      <p style={{ fontSize: t.fontSize.xs, color: d.textMuted, margin: '0 0 12px' }}>
        Every run you can see, across all your models. Search by run name or by the note you left on it.
      </p>

      <input
        type="search"
        value={query}
        onChange={e => setQuery(e.target.value)}
        placeholder="Search runs by name or note…"
        aria-label="Search runs"
        style={{
          width: '100%', boxSizing: 'border-box', marginBottom: '12px', padding: '7px 10px',
          background: d.inputBg, border: `1px solid ${d.inputBorder}`, borderRadius: t.radius.md,
          fontSize: t.fontSize.base, color: d.text,
        }}
      />

      {error && (
        <p role="alert" style={{ fontSize: t.fontSize.xs, color: d.danger, margin: '0 0 10px' }}>{error}</p>
      )}

      {loading ? (
        <p style={{ color: d.textMuted, fontSize: t.fontSize.sm }}>Searching runs…</p>
      ) : runs.length === 0 ? (
        <p style={{ color: d.textMuted, fontSize: t.fontSize.sm }}>
          {query ? 'No runs match that search.' : 'No runs yet. Run a model and it will show up here.'}
        </p>
      ) : (
        <div>
          {runs.map(run => {
            const modelName = modelNames[run.model_id] || 'Another model';
            const cfg = run.experiment_config || {};
            return (
              <button
                key={run.id}
                onClick={() => onOpenModel?.(run.model_id, null, 'history')}
                style={{
                  display: 'block', width: '100%', textAlign: 'left', cursor: 'pointer',
                  background: 'none', border: 'none', borderBottom: `1px solid ${d.border}22`,
                  padding: '10px 4px',
                }}
              >
                <div style={{ fontSize: t.fontSize.sm, color: d.text, fontWeight: t.fontWeight.medium }}>
                  {run.run_label || 'Untitled run'}
                </div>
                <div style={{ fontSize: t.fontSize.xs, color: d.textMuted }}>
                  {`${modelName} · ${(cfg.integrationMethod || 'rk4').toUpperCase()} · DT=${cfg.dt} · Seed: ${run.base_seed} · ${relativeTime(run.run_at)}`}
                </div>
                {run.notes && (
                  <div style={{ fontSize: t.fontSize.xs, color: d.textMuted, fontStyle: 'italic', marginTop: '2px' }}>
                    {run.notes}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
