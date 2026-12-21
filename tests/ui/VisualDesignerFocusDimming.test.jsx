import { describe, test, expect, beforeAll, afterEach, beforeEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';
import { cloudNodeId } from '../../src/ui/visual-designer/cloudOverlay.js';
import { loopLabelNodeId } from '../../src/ui/visual-designer/loopLabelOverlay.js';
import { detectLoops } from '../../src/engine/loops.js';
import { toggleViewOption } from './viewMenuHelpers.js';

// Regression: Focus mode dims every node/edge except the focused element
// and its direct neighbors (style.opacity: 0.08 on everything else) --
// but cloud nodes (flow source/sink icons) and loop-label R/B chips are
// synthetic overlays kept deliberately out of VisualDesigner's per-node
// DATA decoration (they carry no model-variable data: no onRename, no
// scrubValue), and that exclusion accidentally excluded them from the
// focus-dimming STYLE too -- clouds even had an active bug (`focusNodeId
// ||` short-circuit) that made every cloud in the diagram fully visible
// during Focus regardless of relevance. Reported as "some artefacts that
// are not connected are still displayed without dimming".
const LOOP_LABELS_KEY = 'sd.pref.loopLabels';
afterEach(cleanup);

function findNode(container, id) {
  return container.querySelector(`.react-flow__node[data-id="${id}"]`);
}

describe('VisualDesigner — Focus mode dims clouds on unrelated flows', () => {
  // Two independent boundary flows off the same stock's diagram: f1 feeds
  // s1 (so f1 is a direct neighbor of s1 via the implicit stock<->flow
  // pipe edge); f2 has no connection to s1 or f1 at all.
  function model() {
    return {
      stocks: [{ id: 's1', name: 'reservoir', units: '', initialEquation: '100' }],
      flows: [
        { id: 'f1', name: 'inflow', units: '', equation: '1', sourceStockId: null, destStockId: 's1' },
        { id: 'f2', name: 'unrelated', units: '', equation: '1', sourceStockId: null, destStockId: null },
      ],
      auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [],
      graph: { nodes: { s1: { x: 400, y: 0 }, f1: { x: 200, y: 0 }, f2: { x: 200, y: 400 } }, edges: [] },
      experimentDefaults: {},
    };
  }

  test('a cloud on a flow connected to the focused node stays at full opacity', () => {
    const { container } = render(<VisualDesigner model={model()} onChange={() => {}} focusVariableId="s1" />);
    const f1Cloud = findNode(container, cloudNodeId('f1', 'sourceStockId'));
    expect(f1Cloud).toBeTruthy();
    expect(f1Cloud.style.opacity).not.toBe('0.08');
  });

  test('a cloud on a flow NOT connected to the focused node dims to the same opacity every other unrelated node gets', () => {
    const { container } = render(<VisualDesigner model={model()} onChange={() => {}} focusVariableId="s1" />);
    const f2Src = findNode(container, cloudNodeId('f2', 'sourceStockId'));
    const f2Dst = findNode(container, cloudNodeId('f2', 'destStockId'));
    expect(f2Src.style.opacity).toBe('0.08');
    expect(f2Dst.style.opacity).toBe('0.08');
    expect(f2Src.style.pointerEvents).toBe('none');
  });

  test('without Focus active, clouds render at full opacity as before', () => {
    const { container } = render(<VisualDesigner model={model()} onChange={() => {}} />);
    const f2Src = findNode(container, cloudNodeId('f2', 'sourceStockId'));
    expect(f2Src.style.opacity).not.toBe('0.08');
  });
});

describe('VisualDesigner — Focus mode dims loop-label chips for unrelated loops', () => {
  // Design opens with loop labels off; switch them on as a user would.
  // Labels first, then the focus (a one-shot signal), as a user would.
  const withLabels = (ui) => {
    const detected = detectLoops(ui.props.model);
    const namedModel = { ...ui.props.model, loopNames: Object.fromEntries([...detected.reinforcing, ...detected.balancing].map(loop => [loop.stableId, 'Named test mechanism'])) };
    const r = render(<VisualDesigner model={namedModel} onChange={() => {}} />);
    toggleViewOption(/Loop labels/);
    r.rerender(<VisualDesigner {...ui.props} model={namedModel} />);
    return r;
  };

  // s1/f1 form a 2-node balancing loop (f1's equation drains its own
  // source stock -- engine/loops.js's "outflow balancing feedback" case,
  // no explicit causalLinks needed). a1 is a standalone auxiliary with no
  // connection to either -- focusing it should dim the s1/f1 loop chip.
  function model() {
    return {
      stocks: [{ id: 's1', name: 'reservoir', units: '', initialEquation: '100' }],
      flows: [{ id: 'f1', name: 'outflow', units: '', equation: 'reservoir * 0.1', sourceStockId: 's1', destStockId: null }],
      auxiliaries: [{ id: 'a1', name: 'unrelated_aux', units: '', equation: '1' }],
      constants: [], tableFunctions: [], causalLinks: [],
      graph: { nodes: { s1: { x: 0, y: 0 }, f1: { x: 200, y: 0 }, a1: { x: 0, y: 400 } }, edges: [] },
      experimentDefaults: {},
    };
  }

  function findLoopChip(container) {
    // Exactly one loop (B1) in this fixture -- id derived from its stableId,
    // which loopLabelOverlay.js computes from the link ids involved; querying
    // by the id PREFIX (loopLabelNodeId('') is just the constant prefix)
    // avoids needing to know the exact stableId string.
    return container.querySelector(`.react-flow__node[data-id^="${loopLabelNodeId('')}"]`);
  }

  test('a loop chip whose members are unrelated to the focused node dims', () => {
    const { container } = withLabels(<VisualDesigner model={model()} onChange={() => {}} focusVariableId="a1" />);
    const chip = findLoopChip(container);
    expect(chip).toBeTruthy();
    expect(chip.style.opacity).toBe('0.08');
  });

  test('a loop chip whose members include the focused node stays at full opacity', () => {
    const { container } = withLabels(<VisualDesigner model={model()} onChange={() => {}} focusVariableId="s1" />);
    const chip = findLoopChip(container);
    expect(chip).toBeTruthy();
    expect(chip.style.opacity).not.toBe('0.08');
  });

  test('without Focus active, the loop chip renders at full opacity as before', () => {
    const { container } = withLabels(<VisualDesigner model={model()} onChange={() => {}} />);
    const chip = findLoopChip(container);
    expect(chip).toBeTruthy();
    expect(chip.style.opacity).not.toBe('0.08');
  });
});
