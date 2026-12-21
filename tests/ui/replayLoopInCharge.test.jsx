import { describe, test, expect, beforeAll, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { smoothedDominantIds, replayMinSegment, loopInChargeAt, loopEdgeSpec } from '../../src/ui/execute/replayLoopInCharge.js';
import ResultsFlowReplay from '../../src/ui/execute/ResultsFlowReplay.jsx';
import { buildModel } from '../../src/engine/index.js';

const iv = ids => ids.map(id => ({ dominantLoopId: id, shares: id ? [{ loopId: id, share: 0.7 }] : [] }));

describe('loop in charge: smoothing', () => {
  test('a one-step flicker is folded into the run before it', () => {
    expect(smoothedDominantIds(iv(['R1', 'R1', 'R1', 'B1', 'R1', 'R1']), 2)).toEqual(['R1', 'R1', 'R1', 'R1', 'R1', 'R1']);
  });
  test('real changes of loop are kept', () => {
    expect(smoothedDominantIds(iv(['R1', 'R1', 'R1', 'B1', 'B1', 'B1']), 2)).toEqual(['R1', 'R1', 'R1', 'B1', 'B1', 'B1']);
  });
  test('a short run at the very start joins the run after it', () => {
    expect(smoothedDominantIds(iv(['B1', 'R1', 'R1', 'R1']), 2)).toEqual(['R1', 'R1', 'R1', 'R1']);
  });
  test('keeps one id per interval', () => {
    const ids = ['R1', null, 'B1', 'B1', 'R1', 'B1', 'B1', 'B1'];
    expect(smoothedDominantIds(iv(ids), 2)).toHaveLength(ids.length);
    expect(smoothedDominantIds([], 2)).toEqual([]);
  });
  test('minimum run is 2% of the run, never below 2 steps', () => {
    expect(replayMinSegment(10)).toBe(2);
    expect(replayMinSegment(600)).toBe(12);
  });
});

describe('loop in charge: lookup', () => {
  const dom = { loops: [{ id: 'R1', type: 'R', stableId: 'a|b', nodeIds: ['s', 'f'] }], intervals: iv(['R1', 'R1', null]) };
  test('reads the interval at the scrub index, the last one past the end', () => {
    const ids = smoothedDominantIds(dom.intervals, 1);
    expect(loopInChargeAt(dom, ids, 0)).toEqual({ loop: dom.loops[0], share: 0.7 });
    expect(loopInChargeAt(dom, ids, 2)).toBeNull();
    expect(loopInChargeAt(dom, ids, 9)).toBeNull();
    expect(loopInChargeAt(null, [], 0)).toBeNull();
  });
  test('edge spec: variables plus link ids from the stableId', () => {
    expect(loopEdgeSpec(dom.loops[0])).toEqual({ nodeIds: ['s', 'f'], linkIds: ['a', 'b'] });
    expect(loopEdgeSpec({ stableId: 'design:x', nodeIds: ['s'] })).toEqual({ nodeIds: ['s'], linkIds: [] });
  });
});

describe('loop in charge: Diagram replay caption', () => {
  afterEach(() => { cleanup(); localStorage.clear(); });

  const model = {
    id: 'grow',
    stocks: [{ id: 's1', name: 'savings', units: '', initialEquation: '100' }],
    flows: [{ id: 'f1', name: 'interest', units: '', equation: '0.1 * savings', sourceStockId: null, destStockId: 's1', biflow: false }],
    auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [],
    graph: { nodes: {} },
    experimentDefaults: { startTime: 0, endTime: 10, dt: 1 },
  };

  test('names the reinforcing loop in charge', async () => {
    const result = buildModel(model).run();
    const { findByTestId } = render(
      <ResultsFlowReplay
        model={model} displayResult={result} scrubIndex={3} onScrubIndexChange={() => {}}
        playing={false} onPlayingChange={() => {}} seriesList={[]} chartData={[]} hiddenKeys={new Set()}
      />,
    );
    const caption = await findByTestId('replay-loop-caption');
    expect(caption.textContent).toMatch(/^Reinforcing loop in charge/);
    expect(caption.textContent).toMatch(/ · R1$/);
    expect(caption.textContent).toContain('savings');
  });
});
