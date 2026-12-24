import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import InspectorPanel from '../../src/ui/visual-designer/InspectorPanel.jsx';
import LinksSection from '../../src/ui/visual-designer/panels/LinksSection.jsx';
import FormsEditor from '../../src/ui/editors/FormsEditor.jsx';

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

const link = { id: 'internal-link', fromId: 'internal-source', toId: 'internal-target', polarity: '+' };
const model = {
  stocks: [], flows: [], constants: [{ id: link.fromId, name: 'rate', value: 2 }], tableFunctions: [],
  auxiliaries: [{ id: link.toId, name: 'Demand', equation: 'rate + rate', subscripts: ['region'], exceptEquations: { East: '3 * rate' } }],
  subscriptRanges: [{ id: 'region', name: 'Region', elements: ['East', 'West'] }],
  causalLinks: [link],
};

describe('causal-link basis UI', () => {
  test('Basis column selects the link inspector while retaining endpoint navigation', () => {
    const onSelect = vi.fn();
    render(<LinksSection model={model} variables={[]} causalLinks={[{ ...link, fromName: 'rate', toName: 'Demand', fromKind: 'constant', toKind: 'auxiliary' }]} onSelect={onSelect} />);
    expect(screen.getByRole('columnheader', { name: 'Basis' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Equation dependency' }));
    expect(onSelect).toHaveBeenCalledWith(link.id, 'causalLink');
    fireEvent.click(screen.getByRole('button', { name: 'rate' }));
    expect(onSelect).toHaveBeenLastCalledWith(link.fromId, 'constant');
  });

  test('inspector shows every field and highlights every exact source reference', () => {
    const onSwitchToForms = vi.fn();
    const { container } = render(<InspectorPanel model={model} selectedId={link.id} selectedType="causalLink" onChange={vi.fn()} onSwitchToForms={onSwitchToForms} />);
    expect(screen.getByText('Demand · Main equation')).toBeTruthy();
    expect(screen.getByText('Demand · Main equation — East override')).toBeTruthy();
    expect([...container.querySelectorAll('mark')].map(m => m.textContent)).toEqual(['rate', 'rate', 'rate']);
    fireEvent.click(screen.getByRole('button', { name: 'Open Demand: Main equation — East override in Details' }));
    expect(onSwitchToForms).toHaveBeenCalledWith(link.toId, expect.objectContaining({ field: 'exceptEquations', element: 'East', spans: [{ start: 4, end: 8 }] }));
    expect(container.textContent).not.toContain('internal-');
  });

  test.each(['main', 'override', 'initial'])('opens %s formula in Details and selects the source without model edits', async mode => {
    const onChange = vi.fn();
    const withStock = mode === 'initial' ? { ...model, stocks: [{ id: link.toId, name: 'Reservoir', initialEquation: '3 * rate' }], auxiliaries: [] } : model;
    function Navigation() {
      const [location, setLocation] = useState(null);
      const [inDefine, setInDefine] = useState(false);
      if (inDefine) return <FormsEditor model={withStock} onChange={onChange} focusVariableId={link.toId} focusFormula={location} onClearFocusFormula={() => setLocation(null)} />;
      return <InspectorPanel model={withStock} selectedId={link.id} selectedType="causalLink" onChange={onChange} onSwitchToForms={(_id, formula) => { setLocation(formula); setInDefine(true); }} />;
    }
    render(<Navigation />);
    const name = mode === 'initial' ? 'Open Reservoir: Initial equation in Details'
      : `Open Demand: Main equation${mode === 'override' ? ' — East override' : ''} in Details`;
    fireEvent.click(screen.getByRole('button', { name }));
    await waitFor(() => {
      const editor = document.activeElement;
      expect(editor.tagName).toBe('TEXTAREA');
      expect(editor.value.slice(editor.selectionStart, editor.selectionEnd)).toBe('rate');
      expect(editor.value).toBe(mode === 'main' ? 'rate + rate' : '3 * rate');
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  test('unverified links say Check relationship and never expose missing endpoint IDs', () => {
    const missing = { ...model, constants: [] };
    const { container } = render(<InspectorPanel model={missing} selectedId={link.id} selectedType="causalLink" onChange={vi.fn()} />);
    expect(screen.getByText('Check relationship')).toBeTruthy();
    expect(screen.getByText(/does not record whether links were drawn manually/)).toBeTruthy();
    expect(container.textContent).not.toContain('internal-');
    expect(screen.queryByText('Open formula in Details')).toBeNull();
  });
});
