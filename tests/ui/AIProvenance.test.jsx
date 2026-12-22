import { describe, test, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import InspectorPanel from '../../src/ui/visual-designer/InspectorPanel.jsx';
import FormsEditor from '../../src/ui/editors/FormsEditor.jsx';
import ModelTab from '../../src/ui/visual-designer/panels/ModelTab.jsx';
import AIProvenanceSection from '../../src/ui/visual-designer/panels/AIProvenanceSection.jsx';
import AIProvenanceReviewDialog from '../../src/ui/shared/AIProvenanceReviewDialog.jsx';
import { markProvenanceReviewed } from '../../src/engine/provenance.js';

afterEach(cleanup);

const inferred = { feature: 'describe', basis: 'inferred', review: 'accepted' };
const statedVerified = { feature: 'describe', basis: 'stated', review: 'verified' };
const unreviewed = { feature: 'mcp', basis: 'unknown', review: 'unreviewed' };

function fixture(extra = {}) {
  return {
    id: 'prov-test',
    name: 'Provenance',
    stocks: [{ id: 's1', name: 'Population', units: 'people', initialEquation: '100' }],
    flows: [{ id: 'f1', name: 'Births', units: 'people/year', equation: 'Population * rate', sourceStockId: null, destStockId: 's1' }],
    auxiliaries: [{ id: 'a1', name: 'Rate', equation: '0.1' }],
    constants: [], tableFunctions: [],
    causalLinks: [
      { id: 'l1', fromId: 'a1', toId: 'f1', polarity: '+' },
      { id: 'l2', fromId: 's1', toId: 'f1', polarity: '+' },
      { id: 'l3', fromId: 's1', toId: 'a1', polarity: '-' },
    ],
    evidence: [], assumptions: [], backingLinks: [], referenceModes: [],
    provenance: {
      elements: { s1: inferred, a1: statedVerified },
      causalLinks: { l1: inferred, l2: unreviewed },
    },
    graph: { nodes: {}, edges: {} },
    experimentDefaults: {},
    ...extra,
  };
}

describe('Inspector provenance', () => {
  test('a tagged element shows its origin and Mark reviewed records verified', () => {
    const model = fixture();
    const onChange = vi.fn();
    render(<InspectorPanel model={model} selectedId="s1" selectedType="stock" onChange={onChange} />);
    const origin = screen.getByTestId('element-provenance');
    expect(origin.textContent).toContain('AI · Describe · inferred · accepted');
    fireEvent.click(within(origin).getByRole('button', { name: 'Mark reviewed' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].provenance.elements.s1).toEqual({ ...inferred, review: 'verified' });
    // Untouched elements keep their entries.
    expect(onChange.mock.calls[0][0].provenance.elements.a1).toEqual(statedVerified);
  });

  test('an untagged element shows no provenance block', () => {
    const model = fixture({ provenance: { elements: {}, causalLinks: {} } });
    render(<InspectorPanel model={model} selectedId="s1" selectedType="stock" onChange={() => {}} />);
    expect(screen.queryByTestId('element-provenance')).toBeNull();
  });

  test('a tagged causal link has an Origin field and review action, separate from Basis', () => {
    const model = fixture();
    const onChange = vi.fn();
    render(<InspectorPanel model={model} selectedId="l1" selectedType="causalLink" onChange={onChange} />);
    expect(screen.getByText('Origin')).toBeTruthy();
    expect(screen.getByTestId('provenance-origin').textContent).toContain('AI · Describe · inferred · accepted');
    fireEvent.click(screen.getByRole('button', { name: 'Mark reviewed' }));
    expect(onChange.mock.calls[0][0].provenance.causalLinks.l1).toEqual({ ...inferred, review: 'verified' });
  });

  test('a verified item has no Mark reviewed button', () => {
    const model = fixture();
    render(<InspectorPanel model={model} selectedId="a1" selectedType="auxiliary" onChange={() => {}} />);
    expect(screen.getByTestId('element-provenance').textContent).toContain('AI · Describe · stated · verified');
    expect(screen.queryByRole('button', { name: 'Mark reviewed' })).toBeNull();
  });
});

describe('Define → Causal Links provenance', () => {
  function open(model) {
    render(<FormsEditor model={model} onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Causal Links' }));
  }

  test('shows provenance badges and an Origin filter only when AI provenance exists', () => {
    const model = fixture();
    open(model);
    expect(screen.getAllByTestId('provenance-chip').length).toBe(2);
    const originFilter = screen.getByLabelText('Filter origin');
    fireEvent.change(originFilter, { target: { value: 'ai-inferred' } });
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(screen.getByRole('article').textContent).toContain('Rate → Births');
    fireEvent.change(originFilter, { target: { value: 'ai-unreviewed' } });
    expect(screen.getAllByRole('article')[0].textContent).toContain('Population → Births');
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getAllByRole('article')).toHaveLength(3);
  });

  test('no Origin filter appears on an untagged model', () => {
    open(fixture({ provenance: { elements: {}, causalLinks: {} } }));
    expect(screen.queryByLabelText('Filter origin')).toBeNull();
  });

  test('Needs review filter and inline Mark reviewed work without leaving the links page', () => {
    const model = fixture();
    const onChange = vi.fn();
    render(<FormsEditor model={model} onChange={onChange} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Causal Links' }));
    fireEvent.change(screen.getByLabelText('Filter origin'), { target: { value: 'needs-review' } });
    expect(screen.getAllByRole('article')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Mark Rate to Births reviewed' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].provenance.causalLinks.l1.review).toBe('verified');
    expect(onChange.mock.calls[0][0].provenance.causalLinks.l2).toEqual(unreviewed);
    // Still on Define -> Causal Links (filters and list remain mounted).
    expect(screen.getByLabelText('Filter origin')).toBeTruthy();
  });

  test('Mark reviewed in the expanded link Inspector updates the model and keeps Basis separate', () => {
    const model = fixture();
    const onChange = vi.fn();
    render(<FormsEditor model={model} onChange={onChange} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Causal Links' }));
    fireEvent.click(screen.getByRole('button', { name: 'Expand Rate to Births' }));
    const origin = screen.getByTestId('provenance-origin');
    expect(origin.textContent).toContain('inferred');
    fireEvent.click(within(origin).getByRole('button', { name: 'Mark reviewed' }));
    expect(onChange).toHaveBeenCalled();
    const next = onChange.mock.calls.at(-1)[0];
    expect(next.provenance.causalLinks.l1).toEqual({ ...inferred, review: 'verified' });
    expect(next.provenance.causalLinks.l2).toEqual(unreviewed);
  });

  test('markProvenanceReviewed is an undoable model change (pure copy)', () => {
    const model = fixture();
    const next = markProvenanceReviewed(model, 'causalLinks', 'l1');
    expect(model.provenance.causalLinks.l1.review).toBe('accepted');
    expect(next.provenance.causalLinks.l1.review).toBe('verified');
  });
});

describe('Model panel → AI provenance', () => {
  test('section is absent without provenance and present with counts and review list', () => {
    const plain = fixture({ provenance: undefined });
    const { unmount } = render(<ModelTab model={plain} onChange={() => {}} validation={{ errors: [], warnings: [] }} />);
    expect(screen.queryByRole('button', { name: 'Expand AI provenance' })).toBeNull();
    unmount();

    const model = fixture();
    render(<ModelTab model={model} onChange={() => {}} validation={{ errors: [], warnings: [] }} />);
    // An unreviewed item (l2) opens the section by default on mount.
    const body = screen.getByTestId('ai-provenance-section');
    expect(body.textContent).toContain('4 AI-generated items: 2 elements, 2 causal links.');
    expect(body.textContent).toContain('Basis: 2 inferred · 1 stated · 1 unknown.');
    expect(body.textContent).toContain('Review: 2 accepted · 1 unreviewed · 1 verified.');
    expect(body.textContent).toContain('3 to review');
    // stated+verified (Rate) is not listed; inferred/accepted and unreviewed are.
    expect(body.textContent).toContain('Population');
    expect(body.textContent).toContain('Rate → Births');
    expect(body.textContent).toContain('Population → Births');
    expect(within(body).queryByRole('button', { name: 'Rate' })).toBeNull();
  });

  test('accepted-only provenance starts collapsed', () => {
    const model = fixture({ provenance: { elements: { s1: inferred }, causalLinks: {} } });
    render(<ModelTab model={model} onChange={() => {}} validation={{ errors: [], warnings: [] }} />);
    expect(screen.queryByTestId('ai-provenance-section')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Expand AI provenance' }));
    expect(screen.getByTestId('ai-provenance-section')).toBeTruthy();
  });

  test('the one-shot focusProvenance token opens and scrolls the section', () => {
    const model = fixture({ provenance: { elements: { s1: inferred }, causalLinks: {} } });
    const { rerender } = render(<ModelTab model={model} onChange={() => {}} validation={{ errors: [], warnings: [] }} focusProvenance={0} />);
    expect(screen.queryByTestId('ai-provenance-section')).toBeNull();
    rerender(<ModelTab model={model} onChange={() => {}} validation={{ errors: [], warnings: [] }} focusProvenance={1} />);
    expect(screen.getByTestId('ai-provenance-section')).toBeTruthy();
  });

  test('AIProvenanceSection explains acceptance vs verification and exposes Open Causal Links', () => {
    const model = fixture();
    const onOpenCausalLinks = vi.fn();
    render(<AIProvenanceSection model={model} onExplore={vi.fn()} onOpenCausalLinks={onOpenCausalLinks} />);
    expect(screen.getByText(/Accepting an AI proposal is not verification/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open Causal Links' }));
    expect(onOpenCausalLinks).toHaveBeenCalledWith('l2');
  });

  test('a Model panel row can mark its item reviewed in place', () => {
    const model = fixture();
    const onChange = vi.fn();
    render(<ModelTab model={model} onChange={onChange} validation={{ errors: [], warnings: [] }} />);
    const body = screen.getByTestId('ai-provenance-section');
    fireEvent.click(within(body).getByRole('button', { name: 'Mark Population reviewed' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].provenance.elements.s1.review).toBe('verified');
  });
});

describe('AI provenance review dialog', () => {
  test('shows only items needing review, with context, and marks one reviewed in place', () => {
    const model = fixture();
    const onChange = vi.fn();
    const onClose = vi.fn();
    render(<AIProvenanceReviewDialog model={model} onChange={onChange} onClose={onClose} />);
    expect(screen.getByRole('dialog', { name: 'Review AI-generated items' })).toBeTruthy();
    const rows = screen.getAllByTestId('ai-review-item');
    expect(rows).toHaveLength(3);
    const population = rows.find(row => row.textContent.includes('Population'));
    expect(population.textContent).toContain('Initial value: 100');
    const rateToBirths = rows.find(row => row.textContent.includes('Rate'));
    expect(rateToBirths.textContent).toContain('Relationship: positive');
    fireEvent.click(screen.getByRole('button', { name: 'Mark Population reviewed' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].provenance.elements.s1.review).toBe('verified');
    // The dialog stays open; the parent owns the updated model.
    expect(onClose).not.toHaveBeenCalled();
  });

  test('mark-all asks for confirmation, then verifies every remaining item', () => {
    const model = fixture();
    const onChange = vi.fn();
    render(<AIProvenanceReviewDialog model={model} onChange={onChange} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Mark all 3 reviewed' }));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, mark all 3 reviewed' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    const next = onChange.mock.calls[0][0];
    expect(next.provenance.elements.s1.review).toBe('verified');
    expect(next.provenance.causalLinks.l1.review).toBe('verified');
    expect(next.provenance.causalLinks.l2.review).toBe('verified');
  });

  test('read-only models can see the queue but not mark items, and Close/Escape dismiss it', () => {
    const model = fixture();
    const onClose = vi.fn();
    render(<AIProvenanceReviewDialog model={model} onChange={vi.fn()} onClose={onClose} readOnly />);
    expect(screen.getAllByTestId('ai-review-item')).toHaveLength(3);
    expect(screen.queryByRole('button', { name: 'Mark Population reviewed' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Mark all 3 reviewed' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close review' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
