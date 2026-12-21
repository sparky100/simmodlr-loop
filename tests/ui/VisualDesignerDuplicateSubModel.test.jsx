import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, fireEvent, cleanup, screen } from '@testing-library/react';
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';

// ADR-024 §4 — duplicate/stamp-out reuse. Complements
// VisualDesignerDuplicateShortcut.test.jsx (which only covers a single
// plain-variable duplicate) with the new sub-model-aware, edge-remapping
// batched duplicate — the closures under test (buildDuplicateSetPatch,
// duplicateSubModel) live inside the VisualDesigner component and aren't
// separately exported, so this is render-level rather than pure-function
// testing, same posture as VisualDesignerDuplicateShortcut.test.jsx.
afterEach(cleanup);

function modelWithSubModel() {
  return {
    stocks: [{ id: 's1', name: 'reservoir', units: '', initialEquation: '100', subModelId: 'sm1' }],
    flows: [], auxiliaries: [{ id: 'a1', name: 'rate', units: '', equation: '0.1', subModelId: 'sm1' }],
    constants: [{ id: 'c1', name: 'outside', units: '', value: 5 }], // NOT a member — boundary case
    tableFunctions: [],
    // a1 -> s1 is INTERNAL (both members); c1 -> a1 is a BOUNDARY link
    // (c1 is outside the sub-model) and must stay pointed at the originals.
    causalLinks: [
      { id: 'cl1', fromId: 'a1', toId: 's1', polarity: '+' },
      { id: 'cl2', fromId: 'c1', toId: 'a1', polarity: '+' },
    ],
    subModels: [{ id: 'sm1', name: 'Production', color: '#3498DB', headlineVariableId: 's1' }],
    graph: { nodes: { s1: { x: 0, y: 0 }, a1: { x: 200, y: 0 }, c1: { x: 400, y: 0 } }, subModelLayout: { sm1: { collapsed: false } } },
    experimentDefaults: {},
  };
}

describe('Duplicate sub-model (context menu)', () => {
  test('stamps out an independent copy: new registry entry, cloned members, remapped internal link, untouched boundary link', () => {
    const onChange = vi.fn();
    const { container } = render(<VisualDesigner model={modelWithSubModel()} onChange={onChange} />);
    const containerNode = [...container.querySelectorAll('.react-flow__node')].find(el => el.textContent.includes('Production'));
    expect(containerNode).toBeTruthy();
    fireEvent.contextMenu(containerNode);
    fireEvent.click(screen.getByText('Duplicate sub-model'));

    expect(onChange).toHaveBeenCalledTimes(1);
    const updated = onChange.mock.calls[0][0];

    // A fresh sub-model registry entry.
    expect(updated.subModels).toHaveLength(2);
    const newSm = updated.subModels.find(s => s.id !== 'sm1');
    expect(newSm.name).toBe('Production copy');
    expect(updated.graph.subModelLayout[newSm.id]).toEqual({ collapsed: false });

    // Both members cloned, still grouped into the NEW sub-model.
    expect(updated.stocks).toHaveLength(2);
    expect(updated.auxiliaries).toHaveLength(2);
    const newStock = updated.stocks.find(s => s.id !== 's1');
    const newAux = updated.auxiliaries.find(a => a.id !== 'a1');
    expect(newStock.subModelId).toBe(newSm.id);
    expect(newAux.subModelId).toBe(newSm.id);

    // Headline variable remapped to the NEW stock, not left pointing at the original.
    expect(newSm.headlineVariableId).toBe(newStock.id);

    // Internal link (a1 -> s1) cloned pointing at the two NEW ids.
    const newInternalLink = updated.causalLinks.find(l => l.id !== 'cl1' && l.id !== 'cl2');
    expect(newInternalLink).toBeTruthy();
    expect(newInternalLink.fromId).toBe(newAux.id);
    expect(newInternalLink.toId).toBe(newStock.id);

    // Boundary link (c1 -> a1) is completely untouched — still exactly one
    // link, still pointed at the ORIGINAL a1, not the copy.
    const boundaryLinks = updated.causalLinks.filter(l => l.id === 'cl2');
    expect(boundaryLinks).toHaveLength(1);
    expect(boundaryLinks[0].fromId).toBe('c1');
    expect(boundaryLinks[0].toId).toBe('a1');
    expect(updated.causalLinks).toHaveLength(3); // cl1, cl2, + the one new internal clone
  });
});

describe('Duplicate sub-model (Ctrl+D on the selected container)', () => {
  test('the sub-model container also duplicates via the keyboard shortcut', () => {
    const onChange = vi.fn();
    const { container } = render(<VisualDesigner model={modelWithSubModel()} onChange={onChange} />);
    const containerNode = [...container.querySelectorAll('.react-flow__node')].find(el => el.textContent.includes('Production'));
    fireEvent.click(containerNode);
    fireEvent.keyDown(window, { key: 'd', ctrlKey: true });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].subModels).toHaveLength(2);
  });
});
