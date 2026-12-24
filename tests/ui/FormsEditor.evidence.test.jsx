import { describe, test, expect, afterEach, vi } from 'vitest';
import { makeModel, makeStock, makeFlow, makeAuxiliary } from '../helpers/builders.js';
import { useState } from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import FormsEditor from '../../src/ui/editors/FormsEditor.jsx';

afterEach(cleanup);

// useMediaQuery reads window.matchMedia; jsdom has none by default, so the
// component sees desktop. This lets a test force the phone layout.
const originalMatchMedia = window.matchMedia;
function setMobile(isMobile) {
  window.matchMedia = query => ({
    matches: isMobile && query.includes('640px'),
    media: query,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  });
}
afterEach(() => { window.matchMedia = originalMatchMedia; });

// FormsEditor defaults to the 'stocks' tab (no focusVariableId), and the
// Name field sits in the card's always-visible header row (not gated behind
// expanding the card) — see FormsEditor.jsx's renderCards. One stock keeps
// exactly one "Name"-labelled input on screen at a time.
function baseModel() {
  return makeModel({
    stocks: [makeStock({ id: 's1', name: 'reservoir', initialEquation: '100', nonNegative: false, description: '' })],
    flows: [makeFlow({ id: 'f1', name: 'outflow', equation: 'reservoir * rate', sourceStockId: 's1', biflow: false, description: '' })],
    auxiliaries: [makeAuxiliary({ id: 'a1', name: 'rate', equation: '0.1', description: '' })],
  });
}

function ControlledFormsEditor({ initialModel, ...props }) {
  const [model, setModel] = useState(initialModel);
  return <FormsEditor model={model} onChange={setModel} {...props} />;
}

function expandRecords() {
  for (const b of screen.queryAllByLabelText(/^Expand (evidence|assumption)$/)) fireEvent.click(b);
}

function Live({ initial }) {
  const [model, setModel] = useState(initial);
  return <FormsEditor model={model} onChange={setModel} />;
}

function cardNames() {
  return screen.getAllByLabelText('Name').map(i => i.value);
}

function withSubModels() {
  return {
    ...baseModel(),
    subModels: [{ id: 'sm1', name: 'Water', color: '#3498DB' }, { id: 'sm2', name: 'Demand', color: '#E74C3C' }],
    stocks: [
      { id: 's1', name: 'reservoir', units: '', initialEquation: '100', subModelId: 'sm1' },
      { id: 's2', name: 'customers', units: '', initialEquation: '10', subModelId: 'sm2' },
      { id: 's3', name: 'cash', units: '', initialEquation: '0' },
    ],
  };
}

describe('FormsEditor — Evidence/Assumptions tabs', () => {
  function modelWithBackables() {
    return { ...baseModel(), evidence: [], assumptions: [], backingLinks: [] };
  }

  test('creating evidence, editing its description, and attaching it to a stock produces a matching backingLinks row', () => {
    render(<ControlledFormsEditor initialModel={modelWithBackables()} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Evidence' }));
    // Two "+ Add Evidence" buttons render while the list is empty (the
    // section header's and the empty-state panel's) -- either works.
    fireEvent.click(screen.getAllByText('+ Add Evidence')[0]);

    const descInput = screen.getByPlaceholderText("What's the evidence?");
    fireEvent.change(descInput, { target: { value: 'Census figure' } });
    expect(screen.getByPlaceholderText("What's the evidence?").value).toBe('Census figure');

    expect(screen.getByText('Not attached to anything yet.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Attach to element'), { target: { value: 'stock:s1' } });
    expect(screen.queryByText('Not attached to anything yet.')).toBeNull();
    // baseModel()'s stock s1 is named 'reservoir' — the chip shows the
    // target's real label, not its raw id.
    expect(screen.getByText('reservoir')).toBeTruthy();
  });

  test('detaching a link removes the chip but leaves the evidence record itself (re-attachable orphan)', () => {
    const model = {
      ...modelWithBackables(),
      evidence: [{ id: 'ev1', type: 'data', description: 'Census figure' }],
      backingLinks: [{ id: 'bl1', recordType: 'evidence', recordId: 'ev1', targetType: 'stock', targetId: 's1' }],
    };
    render(<ControlledFormsEditor initialModel={model} onFocusVariable={() => {}} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Evidence' }));
    expandRecords();
    expect(screen.getByLabelText('Locate reservoir on canvas')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Detach'));
    // The chip (and its jump icons) is gone -- 'reservoir' still legitimately
    // appears as a re-attach option in the picker now that it's unlinked,
    // so assert on the chip-only affordance rather than the text itself.
    expect(screen.queryByLabelText('Locate reservoir on canvas')).toBeNull();
    expect(screen.getByDisplayValue('Census figure')).toBeTruthy();
    expect(screen.getByText('Not attached to anything yet.')).toBeTruthy();
  });

  test('deleting an evidence record removes it and any backingLinks referencing it, not just the row', () => {
    const model = {
      ...modelWithBackables(),
      evidence: [{ id: 'ev1', type: 'data', description: 'Census figure' }],
      backingLinks: [{ id: 'bl1', recordType: 'evidence', recordId: 'ev1', targetType: 'stock', targetId: 's1' }],
    };
    let latest = null;
    render(<FormsEditor model={model} onChange={m => { latest = m; }} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Evidence' }));
    fireEvent.click(screen.getByLabelText('Delete evidence'));
    expect(latest.evidence).toHaveLength(0);
    expect(latest.backingLinks).toHaveLength(0);
  });

  test('jump icons on a linked chip: "Locate on canvas" fires onFocusVariable, "Edit in Details" switches tabs locally', () => {
    const model = {
      ...modelWithBackables(),
      evidence: [{ id: 'ev1', type: 'data', description: 'Census figure' }],
      backingLinks: [{ id: 'bl1', recordType: 'evidence', recordId: 'ev1', targetType: 'stock', targetId: 's1' }],
    };
    const onFocusVariable = vi.fn();
    render(<ControlledFormsEditor initialModel={model} onFocusVariable={onFocusVariable} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Evidence' }));
    expandRecords();

    fireEvent.click(screen.getByLabelText('Locate reservoir on canvas'));
    expect(onFocusVariable).toHaveBeenCalledWith('s1');

    fireEvent.click(screen.getByLabelText('Edit reservoir in Details'));
    expect(screen.getByRole('tab', { name: 'Stocks' }).getAttribute('aria-selected')).toBe('true');
  });

  test('a causal-link target chip opens its details in the Causal Links category', () => {
    const model = {
      ...modelWithBackables(),
      flows: [{ id: 'f1', name: 'outflow', equation: 'reservoir * rate', sourceStockId: 's1', destStockId: null }],
      causalLinks: [{ id: 'cl1', fromId: 's1', toId: 'f1', polarity: '+' }],
      assumptions: [{ id: 'as1', text: 'Flow scales linearly', contested: false }],
      backingLinks: [{ id: 'bl1', recordType: 'assumption', recordId: 'as1', targetType: 'causal_link', targetId: 'cl1' }],
    };
    render(<ControlledFormsEditor initialModel={model} onFocusVariable={() => {}} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Assumptions' }));
    expandRecords();
    expect(screen.getByLabelText(/^Locate .* on canvas$/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/^Edit .* in Details$/));
    expect(screen.getByRole('tab', { name: 'Causal Links' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('region', { name: 'Details reservoir to outflow' })).toBeTruthy();
  });

  test('the "Contested?" checkbox on an assumption patches the record', () => {
    const model = {
      ...modelWithBackables(),
      assumptions: [{ id: 'as1', text: 'Flow scales linearly', contested: false }],
    };
    let latest = null;
    render(<FormsEditor model={model} onChange={m => { latest = m; }} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Assumptions' }));
    expandRecords();
    fireEvent.click(screen.getByLabelText('Contested?'));
    expect(latest.assumptions[0].contested).toBe(true);
  });

  test('editing the name field on an evidence record updates it', () => {
    const model = {
      ...modelWithBackables(),
      evidence: [{ id: 'ev1', type: 'data', description: 'Census figure' }],
    };
    render(<ControlledFormsEditor initialModel={model} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Evidence' }));
    expandRecords();
    fireEvent.change(screen.getByLabelText('Evidence name'), { target: { value: 'Census 2023' } });
    // The collapsed card now shows the name instead of the id.
    fireEvent.click(screen.getByLabelText('Collapse evidence'));
    expect(screen.getByText('Census 2023')).toBeTruthy();
  });

  test('the filter box matches evidence by name or description', () => {
    const model = {
      ...modelWithBackables(),
      evidence: [
        { id: 'ev1', name: 'Census name', type: 'data', description: 'Census figure' },
        { id: 'ev2', name: 'Industry name', type: 'literature', description: 'Industry report' },
      ],
    };
    render(<ControlledFormsEditor initialModel={model} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Evidence' }));
    // Filter by description still works.
    fireEvent.change(screen.getByPlaceholderText('Filter by description…'), { target: { value: 'census' } });
    expect(screen.getByText('Census name')).toBeTruthy();
    expect(screen.queryByText('Industry name')).toBeNull();
    // Filter by name also works.
    fireEvent.change(screen.getByPlaceholderText('Filter by description…'), { target: { value: 'industry' } });
    expect(screen.getByText('Industry name')).toBeTruthy();
    expect(screen.queryByText('Census name')).toBeNull();
  });

  test('a source is editable and its URL is a safe link, even folded', () => {
    const model = {
      ...modelWithBackables(),
      evidence: [{ id: 'ev1', type: 'data', description: 'Census figure', source: 'ONS 2025; https://example.com/census' }],
    };
    render(<ControlledFormsEditor initialModel={model} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Evidence' }));

    // Visible before expanding: the citation can be opened straight from the list.
    let link = screen.getByRole('link', { name: 'https://example.com/census' });
    expect(link.getAttribute('href')).toBe('https://example.com/census');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer nofollow');

    expandRecords();
    fireEvent.change(screen.getByLabelText('Evidence source'), { target: { value: 'Updated: https://example.org/new' } });
    link = screen.getByRole('link', { name: 'https://example.org/new' });
    expect(link.getAttribute('href')).toBe('https://example.org/new');
  });

  test('editing the source field patches the evidence record and no unsafe scheme becomes a link', () => {
    const model = {
      ...modelWithBackables(),
      evidence: [{ id: 'ev1', type: 'data', description: 'Census figure', source: 'javascript:alert(1)' }],
    };
    let latest = null;
    render(<FormsEditor model={model} onChange={m => { latest = m; }} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Evidence' }));
    expandRecords();
    expect(screen.queryAllByRole('link').some(a => /^javascript:/i.test(a.getAttribute('href') || ''))).toBe(false);
    fireEvent.change(screen.getByLabelText('Evidence source'), { target: { value: 'https://example.com/census' } });
    expect(latest.evidence[0].source).toBe('https://example.com/census');
  });
});

describe('FormsEditor evidence and assumption cards', () => {
  test('open collapsed, with a one-line preview and link count, and expand on click', () => {
    render(<Live initial={{ ...baseModel(), evidence: [{ id: 'e1', name: 'A study name', type: 'literature', description: 'A study' }], assumptions: [],
      backingLinks: [{ id: 'bl1', recordType: 'evidence', recordId: 'e1', targetType: 'stock', targetId: 's1' }] }} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Evidence' }));
    expect(screen.getByText('A study name')).toBeTruthy();
    expect(screen.getByText('1 link')).toBeTruthy();
    expect(screen.queryByLabelText('Evidence')).toBeNull();
    fireEvent.click(screen.getByLabelText('Expand evidence'));
    expect(screen.getByLabelText('Evidence').value).toBe('A study');
    fireEvent.click(screen.getByLabelText('Collapse evidence'));
    expect(screen.queryByLabelText('Evidence')).toBeNull();
  });

  test('"Open in Details" from a variable lands on the record, expanded', () => {
    render(<Live initial={{ ...baseModel(), evidence: [{ id: 'e1', name: 'A study name', type: 'literature', description: 'A study' }], assumptions: [],
      backingLinks: [{ id: 'bl1', recordType: 'evidence', recordId: 'e1', targetType: 'stock', targetId: 's1' }] }} />);
    // The stock card's Evidence & assumptions section, from Details itself.
    fireEvent.click(screen.getAllByText('▸')[0]);
    fireEvent.click(screen.getByRole('button', { name: /Evidence & assumptions/ }));
    expect(screen.getByRole('button', { name: /Evidence & assumptions/ }).textContent).toContain('1 evidence, 0 assumptions');
    fireEvent.click(screen.getByLabelText('Open evidence in Details'));
    expect(screen.getByRole('tab', { name: 'Evidence' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByLabelText('Evidence').value).toBe('A study');
  });

  test('a variable card can attach an existing record', () => {
    render(<Live initial={{ ...baseModel(), evidence: [{ id: 'e1', name: 'A study name', type: 'literature', description: 'A study' }], assumptions: [], backingLinks: [] }} />);
    fireEvent.click(screen.getAllByText('▸')[0]);
    fireEvent.click(screen.getByRole('button', { name: /Evidence & assumptions/ }));
    fireEvent.change(screen.getByLabelText('Attach existing evidence'), { target: { value: 'e1' } });
    expect(screen.getByLabelText('Evidence').value).toBe('A study');
    expect(screen.queryByLabelText('Attach existing evidence')).toBeNull();
  });
});

describe('FormsEditor evidence and assumption text', () => {
  test('an older unnamed assumption falls back to a readable name from its text, not its id', () => {
    render(<Live initial={{ ...baseModel(), assumptions: [{ id: 'as_legacy_1', name: '', text: 'Population of 100,000 assumed', contested: false, confidence: 0.5 }] }} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Assumptions' }));
    expect(screen.getByText('Population of 100,000')).toBeTruthy();
    expect(screen.queryByText('as_legacy_1')).toBeNull();
  });

  test('is a multi-line box, like a description', () => {
    render(<Live initial={{ ...baseModel(), evidence: [{ id: 'e1', name: 'A study name', type: 'literature', description: 'A study' }], assumptions: [{ id: 'as1', name: 'Linear assumption', text: 'Linear' }] }} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Evidence' }));
    expandRecords();
    const ev = screen.getByLabelText('Evidence');
    expect(ev.tagName).toBe('TEXTAREA');
    expect(ev.getAttribute('rows')).toBe('4');
    fireEvent.click(screen.getByRole('tab', { name: 'Assumptions' }));
    expandRecords();
    expect(screen.getByLabelText('Assumption').tagName).toBe('TEXTAREA');
  });
});
