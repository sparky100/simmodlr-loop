import { describe, test, expect, beforeAll, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';
import { toggleViewOption } from './viewMenuHelpers.js';

beforeAll(() => {
  // @xyflow/react measures nodes via ResizeObserver, which jsdom doesn't
  // implement — a no-op stub is enough for a render-only smoke test.
});
afterEach(cleanup);

// Two causal links onto the same target, plus one unbacked — enough to
// exercise picking the right one out of a list (not just "a" link) and the
// unbacked tooltip, without needing a full model.
const model = {
  stocks: [{ id: 's1', name: 'Population', units: '', initialEquation: '100' }],
  flows: [],
  auxiliaries: [
    { id: 'a1', name: 'births', units: '', equation: '0.1 * Population' },
    { id: 'a2', name: 'deaths', units: '', equation: '0.05 * Population' },
  ],
  constants: [], tableFunctions: [],
  causalLinks: [
    { id: 'cl1', fromId: 'a1', toId: 's1', polarity: '+' },
    { id: 'cl2', fromId: 'a2', toId: 's1', polarity: '-' },
  ],
  backingLinks: [{ id: 'bl1', recordType: 'evidence', recordId: 'ev1', targetType: 'causal_link', targetId: 'cl1' }],
  graph: { nodes: {}, edges: [] },
  experimentDefaults: {},
};

// The unified right panel's own tab row is the stable anchor to scope
// from — same helper RightPanel.test.jsx uses.
function rightPanel(container) {
  return within(screen.getByRole('tablist', { name: 'Right panel' }).parentElement);
}

// The Model tab's Coverage section ALSO lists every causal link (by the
// exact same "X → Y" label text) and every variable (by its bare name) —
// scoping to the Links CollapsibleSection specifically, not the whole
// right panel, is what makes "does the Links section show X" unambiguous.
function linksSection(container) {
  // Model sections start collapsed (#228), so open Links first.
  fireEvent.click(rightPanel(container).getByRole('button', { name: 'Expand Links' }));
  const title = rightPanel(container).getByText('Links');
  return within(title.closest('button').parentElement);
}

describe('Individual causal links list (Design mode, Model tab\'s Links section) — mobile-friendly alternative to tapping a canvas edge', () => {
  test('lists every causal link by name, not just discovered loops', () => {
    const { container, getByTitle } = render(<VisualDesigner model={model} />);
    toggleViewOption(/Causal links/); // toolbar toggle — turns the overlay on, expands the panel into Model → Links
    const links = linksSection(container);
    expect(links.getByTitle('births → Population')).toBeTruthy();
    expect(links.getByTitle(/^deaths → Population/)).toBeTruthy();
  });

  test('clicking a specific link\'s delete button removes only that link', () => {
    const onChange = vi.fn();
    const { container, getByTitle } = render(<VisualDesigner model={model} onChange={onChange} />);
    toggleViewOption(/Causal links/);
    linksSection(container);
    fireEvent.click(getByTitle('Delete link: deaths → Population'));
    expect(onChange).toHaveBeenCalledTimes(1);
    const updated = onChange.mock.calls[0][0];
    expect(updated.causalLinks.map(l => l.id)).toEqual(['cl1']); // cl2 (deaths) gone, cl1 (births) untouched
  });

  test('an unbacked link (no evidence/assumption) includes the same warning the canvas edge uses, alongside its full name', () => {
    const { container, getByTitle } = render(<VisualDesigner model={model} />);
    toggleViewOption(/Causal links/);
    const row = linksSection(container).getByTitle(/^deaths → Population/);
    expect(row.title).toBe('deaths → Population — no evidence or assumption backs this link yet');
  });

  test('clicking a link\'s variable name selects it and switches the panel to Variable', () => {
    const { container, getByTitle } = render(<VisualDesigner model={model} />);
    toggleViewOption(/Causal links/);
    fireEvent.click(linksSection(container).getByText('births'));
    expect(rightPanel(container).getByRole('tab', { name: 'Variable' }).getAttribute('aria-selected')).toBe('true');
    expect(rightPanel(container).getByDisplayValue('births')).toBeTruthy();
  });
});

// The readOnly Run diagram has no Links/Loops list at all (it used to float
// top-right over the canvas) — the causal-link overlay itself still toggles.
describe('readOnly Run diagram has no Links/Loops panel', () => {
  test('no causal links or loops list, even with the causal-link overlay on', () => {
    const { container, queryByTitle } = render(<VisualDesigner model={model} readOnly />);
    toggleViewOption(/Causal links/);
    expect(container.querySelector('[aria-label="Resize causal links panel"]')).toBeNull();
    expect(queryByTitle('births → Population')).toBeNull();
  });
});
