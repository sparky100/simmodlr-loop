import { describe, test, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';
import { detectLoops } from '../../src/engine/loops.js';
import { viewCheckbox, toggleViewOption, selectDiagram, currentDiagram } from './viewMenuHelpers.js';

beforeAll(() => {
  // @xyflow/react measures nodes via ResizeObserver, which jsdom doesn't
  // implement — a no-op stub is enough for a render-only smoke test.
});
beforeEach(() => localStorage.clear()); // isolate each test's sd.viewPrefs.* entries
afterEach(cleanup);

function setMobile(isMobile) {
  window.matchMedia = query => ({
    matches: query.includes('max-width') ? isMobile : false,
    media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  });
}

const model = {
  id: 'model-1',
  stocks: [{ id: 's1', name: 'reservoir', units: '', initialEquation: '100' }],
  flows: [{ id: 'f1', name: 'outflow', units: '', equation: 'reservoir * rate', sourceStockId: 's1', destStockId: null, biflow: false }],
  auxiliaries: [{ id: 'a1', name: 'rate', units: '', equation: '0.1' }],
  constants: [{ id: 'c1', name: 'cap', units: '', value: 200 }],
  tableFunctions: [], causalLinks: [], graph: { nodes: {}, edges: [] },
  experimentDefaults: {},
};

describe('Per-model view preferences (causal links, visible kinds, Full/Stocks & flows) persist across reopens', () => {
  test('turning off the causal-link overlay is remembered after unmounting and reopening the same model', () => {
    setMobile(false);
    const { unmount } = render(<VisualDesigner model={model} onChange={() => {}} />);
    expect(viewCheckbox(/Causal links/).checked).toBe(true); // default on
    toggleViewOption(/Causal links/);
    expect(viewCheckbox(/Causal links/).checked).toBe(false);
    unmount();

    // Reopening: a fresh render of the same model.id, with no clicks at all.
    render(<VisualDesigner model={model} onChange={() => {}} />);
    expect(viewCheckbox(/Causal links/).checked).toBe(false);
  });

  test('widening which kinds are shown is remembered after reopening', () => {
    setMobile(false);
    const { container, unmount } = render(<VisualDesigner model={model} onChange={() => {}} />);
    expect(container.textContent).not.toMatch(/AUX/); // default: hidden
    fireEvent.click(viewCheckbox('Auxiliaries'));
    expect(container.textContent).toMatch(/AUX/);
    unmount();

    const reopened = render(<VisualDesigner model={model} onChange={() => {}} />);
    expect(reopened.container.textContent).toMatch(/AUX/); // still shown, no click needed
  });

  test('switching to the Stocks & flows diagram is remembered after reopening', () => {
    setMobile(false);
    const seededModel = { ...model, graph: { ...model.graph, structureNodes: { s1: { x: 10, y: 20 }, f1: { x: 210, y: 20 } } } };
    const { unmount } = render(<VisualDesigner model={seededModel} onChange={() => {}} />);
    selectDiagram('Stocks & flows');
    expect(currentDiagram()).toBe('Stocks & flows');
    unmount();

    // Reopening lands directly on Stocks & flows -- no click, and no flash
    // of the Full diagram first (the initial render's own useMemo, not just
    // a later effect, must already know to render it).
    const reopened = render(<VisualDesigner model={seededModel} onChange={() => {}} />);
    expect(currentDiagram()).toBe('Stocks & flows'); // active on first paint
    expect(reopened.container.textContent).not.toMatch(/AUX/); // backbone-only filter already in effect
  });

  test('a model with no id at all never persists anything, and does not throw', () => {
    setMobile(false);
    const unsavedModel = { ...model, id: undefined };
    const { unmount } = render(<VisualDesigner model={unsavedModel} onChange={() => {}} />);
    expect(() => toggleViewOption(/Causal links/)).not.toThrow();
    unmount();
    expect(Object.keys(localStorage).some(k => k.startsWith('sd.viewPrefs.') || k.startsWith('sd.runViewPrefs.'))).toBe(false);

    // Reopening (same missing id) is unaffected -- always the plain defaults.
    render(<VisualDesigner model={unsavedModel} onChange={() => {}} />);
    expect(viewCheckbox(/Causal links/).checked).toBe(true);
  });

  test('two different models remember independent preferences -- opening model B never inherits model A\'s', () => {
    setMobile(false);
    const modelA = { ...model, id: 'model-A' };
    const modelB = { ...model, id: 'model-B' };
    const a = render(<VisualDesigner model={modelA} onChange={() => {}} />);
    fireEvent.click(viewCheckbox('Auxiliaries'));
    expect(a.container.textContent).toMatch(/AUX/);
    a.unmount();

    const b = render(<VisualDesigner model={modelB} onChange={() => {}} />);
    expect(b.container.textContent).not.toMatch(/AUX/); // model B still on its own defaults
    b.unmount();

    // model A's preference is still there when reopened.
    const aAgain = render(<VisualDesigner model={modelA} onChange={() => {}} />);
    expect(aAgain.container.textContent).toMatch(/AUX/);
  });
});

// 2G4 (ADR-031/UX-05): loop labels used to be a single global preference
// (sd.pref.loopLabels) shared by every model and by Design and Run. It now
// persists with the other per-model, per-surface view prefs; the old global
// key is only read as a fallback when a model has nothing saved yet.
describe('Loop-label overlay toggle persists across reopens (per model)', () => {
  const loopModel = {
    ...model,
    auxiliaries: [{ id: 'a1', name: 'rate', units: '', equation: '0.1' }, { id: 'a2', name: 'adjustment', units: '', equation: '0.1' }],
    causalLinks: [
      { id: 'cl1', fromId: 'a1', toId: 'a2', polarity: '+' },
      { id: 'cl2', fromId: 'a2', toId: 'a1', polarity: '+' },
    ],
  };

  test('defaults off', () => {
    setMobile(false);
    render(<VisualDesigner model={loopModel} onChange={() => {}} />);
    expect(viewCheckbox(/Loop labels/).checked).toBe(false);
  });

  // Design always opens with them off; the Run diagram (readOnly) keeps
  // remembering its own setting.
  test('Design: turning it on lasts for the session, but Design reopens with it off', () => {
    setMobile(false);
    const { unmount } = render(<VisualDesigner model={loopModel} onChange={() => {}} />);
    toggleViewOption(/Loop labels/);
    expect(viewCheckbox(/Loop labels/).checked).toBe(true);
    unmount();

    render(<VisualDesigner model={loopModel} onChange={() => {}} />);
    expect(viewCheckbox(/Loop labels/).checked).toBe(false);
  });

  test('Run diagram: turning it on is remembered after unmounting and reopening', () => {
    setMobile(false);
    const { unmount } = render(<VisualDesigner model={loopModel} onChange={() => {}} readOnly />);
    toggleViewOption(/Loop labels/);
    expect(viewCheckbox(/Loop labels/).checked).toBe(true);
    unmount();

    render(<VisualDesigner model={loopModel} onChange={() => {}} readOnly />);
    expect(viewCheckbox(/Loop labels/).checked).toBe(true);
  });

  test('once on, renders an R1 chip for an explicitly named reinforcing mechanism', () => {
    setMobile(false);
    const loop = detectLoops(loopModel).reinforcing[0];
    const named = { ...loopModel, loopNames: { [loop.stableId]: 'Named reinforcing mechanism' } };
    const { container } = render(<VisualDesigner model={named} onChange={() => {}} />);
    toggleViewOption(/Loop labels/);
    expect(container.querySelector('.react-flow__node[data-id^="loop-label-"]')).toBeTruthy();
    expect(container.textContent).toMatch(/R1/);
  });

  test('is remembered per model — another model does not inherit it', () => {
    setMobile(false);
    const { unmount } = render(<VisualDesigner model={loopModel} onChange={() => {}} />);
    toggleViewOption(/Loop labels/);
    unmount();
    render(<VisualDesigner model={{ ...loopModel, id: 'model-other' }} onChange={() => {}} />);
    expect(viewCheckbox(/Loop labels/).checked).toBe(false);
  });

  test('an old global loop-labels setting no longer turns them on in Design; the Run diagram still honours it', () => {
    setMobile(false);
    localStorage.setItem('sd.pref.loopLabels', 'true');
    const { unmount } = render(<VisualDesigner model={loopModel} onChange={() => {}} />);
    expect(viewCheckbox(/Loop labels/).checked).toBe(false);
    unmount();
    render(<VisualDesigner model={loopModel} onChange={() => {}} readOnly />);
    expect(viewCheckbox(/Loop labels/).checked).toBe(true);
  });
});

// Loop labels annotate the causal links they sit on, so the two toggles are a
// coupled pair: links off ⇒ labels off, labels on ⇒ links on. A saved pair
// from before the coupling (or the old global switch) heals to links ON at
// load rather than silently showing nothing.
describe('Causal links and loop labels are coupled (View menu)', () => {
  const loopModel = {
    ...model,
    auxiliaries: [{ id: 'a1', name: 'rate', units: '', equation: '0.1' }, { id: 'a2', name: 'adjustment', units: '', equation: '0.1' }],
    causalLinks: [
      { id: 'cl1', fromId: 'a1', toId: 'a2', polarity: '+' },
      { id: 'cl2', fromId: 'a2', toId: 'a1', polarity: '+' },
    ],
  };

  test('turning loop labels on also ticks causal links', () => {
    setMobile(false);
    localStorage.setItem('sd.viewPrefs.model-1', JSON.stringify({ showCausalLinks: false }));
    render(<VisualDesigner model={loopModel} onChange={() => {}} />);
    expect(viewCheckbox(/Causal links/).checked).toBe(false);
    toggleViewOption(/Loop labels/);
    expect(viewCheckbox(/Loop labels/).checked).toBe(true);
    expect(viewCheckbox(/Causal links/).checked).toBe(true);
  });

  test('turning causal links off unticks loop labels', () => {
    setMobile(false);
    render(<VisualDesigner model={loopModel} onChange={() => {}} />);
    toggleViewOption(/Loop labels/); // labels on ⇒ links on
    toggleViewOption(/Causal links/); // links off ⇒ labels forced off
    expect(viewCheckbox(/Causal links/).checked).toBe(false);
    expect(viewCheckbox(/Loop labels/).checked).toBe(false);
  });

  // Design always opens with labels off, so this only arises in the Run diagram.
  test('a pre-coupling saved pair (labels on, links off) heals to links on at load (Run diagram)', () => {
    setMobile(false);
    localStorage.setItem('sd.runViewPrefs.model-1', JSON.stringify({ showCausalLinks: false, showLoopLabels: true }));
    render(<VisualDesigner model={loopModel} onChange={() => {}} readOnly />);
    expect(viewCheckbox(/Loop labels/).checked).toBe(true);
    expect(viewCheckbox(/Causal links/).checked).toBe(true);
  });
});
