// The shape of a run, in words, shared by the MCP's sensitivity and comparison
// answers and the Sensitivity tab, so both say the same thing about a run.
import { isNegligibleSwing } from './negligibleSwing.js';

// The shape of a run, in words — so a sweep can say where behaviour changes
// (e.g. from steady growth to overshoot), not only how numbers move.
export function shapeOf(vals) {
  if (!vals?.length) return '—';
  let min = Infinity, max = -Infinity;
  for (const v of vals) { if (v < min) min = v; if (v > max) max = v; }
  const range = max - min;
  if (isNegligibleSwing(min, max)) return 'flat';
  const tol = range * 0.05;
  const turns = [];
  let dir = 0, ext = 0;
  for (let i = 1; i < vals.length; i++) {
    const v = vals[i];
    if (dir >= 0 && v > vals[ext]) { ext = i; if (dir === 0 && v - vals[0] > tol) dir = 1; continue; }
    if (dir <= 0 && v < vals[ext]) { ext = i; if (dir === 0 && vals[0] - v > tol) dir = -1; continue; }
    if (dir === 1 && vals[ext] - v > tol) { turns.push('peak'); dir = -1; ext = i; }
    else if (dir === -1 && v - vals[ext] > tol) { turns.push('trough'); dir = 1; ext = i; }
  }
  if (turns.length >= 3) return 'oscillates';
  const first = vals[0], last = vals.at(-1);
  if (turns.length === 2) return turns[0] === 'peak' ? 'rises, falls, then rises' : 'falls, rises, then falls';
  if (turns.length === 1) return turns[0] === 'peak' ? 'rises, then falls' : 'falls, then recovers';
  return last > first ? 'rises' : 'falls';
}
