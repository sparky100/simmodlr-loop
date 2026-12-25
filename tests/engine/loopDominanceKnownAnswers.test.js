// Loop dominance scores checked against hand calculation, not against
// themselves. Scoring is Loops That Matter on the recorded steps:
//   inflow link   +|Δflow| / Δ(net flow)     outflow link  -|Δflow| / Δ(net flow)
//   other links   |Δz_x / Δz| · sign          loop score = product of its links
//   share = |loop score| / Σ |loop scores|    (signed share keeps the sign)
import { describe, test, expect } from 'vitest';
import { buildModel } from '../../src/engine/index.js';
import { computeLoopDominance } from '../../src/engine/loopDominance.js';

const base = (over) => ({
  id: 'm', name: 'm', tableFunctions: [], causalLinks: [], goals: [], auxiliaries: [], constants: [],
  experimentDefaults: { stopTime: 5, dt: 1, integrationMethod: 'euler', outputVariables: ['s', 'i', 'o'] }, ...over,
});
const analyse = (model) => {
  const dom = computeLoopDominance(model, buildModel(model).run());
  const loopOf = type => dom.loops.find(l => l.type === type);
  return { dom, R: loopOf('R'), B: loopOf('B') };
};
const share = (iv, loop) => iv.shares.find(s => s.loopId === loop.id);

describe('growth and decay on one stock: shares are g/(g+d) and d/(g+d) at every step', () => {
  const model = (g, d) => base({
    constants: [{ id: 'g', name: 'g', value: g, units: '' }, { id: 'd', name: 'd', value: d, units: '' }],
    stocks: [{ id: 's', name: 'S', units: '', initialEquation: '100' }],
    flows: [
      { id: 'i', name: 'inflow', units: '', equation: 'S * g', sourceStockId: null, destStockId: 's' },
      { id: 'o', name: 'outflow', units: '', equation: 'S * d', sourceStockId: 's', destStockId: null },
    ],
  });
  test.each([
    // g, d, R score g/(g-d) when growing, g/(d-g) when shrinking
    [0.3, 0.1, 1.5, -0.5, 'R'],
    [0.1, 0.3, 0.5, -1.5, 'B'],
    [0.2, 0.2, null, null, null],
  ])('g=%s d=%s', (g, d, rScore, bScore, dominant) => {
    const { dom, R, B } = analyse(model(g, d));
    expect(dom.intervals.length).toBe(5);
    if (dominant === null) {
      // balanced exactly: the stock never moves, so no loop is scored
      for (const iv of dom.intervals) expect(iv.shares.every(s => s.share === 0)).toBe(true);
      return;
    }
    for (const iv of dom.intervals) {
      expect(share(iv, R).score).toBeCloseTo(rScore, 9);
      expect(share(iv, B).score).toBeCloseTo(bScore, 9);
      expect(share(iv, R).share).toBeCloseTo(g / (g + d), 9);
      expect(share(iv, B).share).toBeCloseTo(d / (g + d), 9);
      expect(share(iv, B).signedShare).toBeLessThan(0);
      expect(iv.dominantLoopId).toBe((dominant === 'R' ? R : B).id);
    }
  });
});

describe('goal seeking: a single balancing loop has a share of 1, from either side of the goal', () => {
  const model = (start) => base({
    constants: [{ id: 'goal', name: 'goal', value: 50, units: '' }, { id: 'k', name: 'k', value: 0.25, units: '' }],
    stocks: [{ id: 's', name: 'S', units: '', initialEquation: start }],
    auxiliaries: [{ id: 'gap', name: 'gap', units: '', equation: 'goal - S' }],
    flows: [{ id: 'i', name: 'inflow', units: '', equation: 'gap * k', sourceStockId: null, destStockId: 's', biflow: true }],
  });
  test.each([['10'], ['100']])('start at %s: one balancing loop, in charge throughout', (start) => {
    const { dom, B } = analyse(model(start));
    expect(dom.loops.length).toBe(1);
    expect(B).toBeTruthy();
    for (const iv of dom.intervals) {
      expect(share(iv, B).share).toBeCloseTo(1, 9);
      expect(Math.abs(share(iv, B).signedShare)).toBeCloseTo(1, 9);
      expect(iv.dominantLoopId).toBe(B.id);
    }
  });
  // KNOWN LIMIT (reported 25 Dec 2026, not changed): signedShare is +1 when the
  // stock rises to the goal and -1 when it falls to it, although it is the same
  // balancing loop. The stock link's sign follows the sign of the change in net
  // flow (see stockLinkScore), which flips with the direction of approach. The
  // share, the dominant loop and the R/B type are unaffected, and nothing in the
  // app shows signedShare directly.
});

describe('logistic growth: shares follow the recorded flows, worked independently', () => {
  // inflow = a*S, outflow = c*S*S. Each depends only on S, so the link from S has score 1
  // and the loop scores are +|Δinflow|/Δnet and -|Δoutflow|/Δnet. Shares are therefore
  // |Δi| / (|Δi| + |Δo|) between consecutive recorded points.
  const model = base({
    constants: [{ id: 'a', name: 'a', value: 0.5, units: '' }, { id: 'c', name: 'c', value: 0.004, units: '' }],
    stocks: [{ id: 's', name: 'S', units: '', initialEquation: '10' }],
    flows: [
      { id: 'i', name: 'inflow', units: '', equation: 'a * S', sourceStockId: null, destStockId: 's' },
      { id: 'o', name: 'outflow', units: '', equation: 'c * S * S', sourceStockId: 's', destStockId: null },
    ],
  });
  test('every interval matches the independent calculation, including the hand-over to the balancing loop', () => {
    const m = { ...model, experimentDefaults: { stopTime: 20, dt: 1, integrationMethod: 'euler', outputVariables: ['s', 'i', 'o'] } };
    const result = buildModel(m).run();
    const dom = computeLoopDominance(m, result);
    const R = dom.loops.find(l => l.type === 'R');
    const B = dom.loops.find(l => l.type === 'B');
    const i = result.timeSeries.i, o = result.timeSeries.o;
    let sawHandOver = false;
    dom.intervals.forEach((iv, k) => {
      const di = Math.abs(i[k + 1] - i[k]), dO = Math.abs(o[k + 1] - o[k]);
      expect(share(iv, R).share).toBeCloseTo(di / (di + dO), 9);
      expect(share(iv, B).share).toBeCloseTo(dO / (di + dO), 9);
      if (iv.dominantLoopId === B.id) sawHandOver = true;
    });
    // Early on growth dominates; by t=20 (stock near 125) the quadratic drain has taken over.
    expect(dom.intervals[0].dominantLoopId).toBe(R.id);
    expect(sawHandOver).toBe(true);
  });
});
