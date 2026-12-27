// Values a run replay shows on the canvas at one recorded step. Pure.

// Scrubbed value per node id at a given recorded time-step index — powers
// the value badge on Stock/Flow/Auxiliary nodes in the "Replay" tab.
// Subscripted (array) outputs are skipped (a per-element value can't be
// shown as one badge) rather than guessed at. See
// docs/decisions/ADR-010-canvas-replay.md.
export function computeScrubValues(simulationResult, scrubIndex) {
  const values = {};
  if (!simulationResult?.timeSeries) return values;
  for (const [id, series] of Object.entries(simulationResult.timeSeries)) {
    const v = series[scrubIndex];
    if (typeof v === 'number') values[id] = v;
  }
  return values;
}

// Per-element values at the scrub index for subscripted (array) outputs —
// the ones computeScrubValues skips because node badges need one number.
// The Variable Explorer shows these as a live min–max range instead of
// falling back to the raw equation (user report: "why are some variables
// shown as formulae and others as values").
export function computeScrubElementValues(simulationResult, scrubIndex) {
  const values = {};
  if (!simulationResult?.timeSeries) return values;
  for (const [id, series] of Object.entries(simulationResult.timeSeries)) {
    const v = series[scrubIndex];
    if (v && typeof v === 'object' && !Array.isArray(v)) values[id] = v;
  }
  return values;
}

// Trailing window of recent values per node id — used for the inline
// sparkline on each node in the Replay tab. Subscripted (array) outputs
// are skipped (same guard as computeScrubValues).
export function computeScrubHistory(simulationResult, scrubIndex, windowSize = 40) {
  const history = {};
  if (!simulationResult?.timeSeries) return history;
  for (const [id, series] of Object.entries(simulationResult.timeSeries)) {
    if (series.length === 0) continue;
    const end = Math.min(scrubIndex + 1, series.length);
    const start = Math.max(0, end - windowSize);
    const slice = [];
    for (let i = start; i < end; i++) {
      const v = series[i];
      if (typeof v === 'number') slice.push(v);
    }
    if (slice.length >= 2) history[id] = slice;
  }
  return history;
}
