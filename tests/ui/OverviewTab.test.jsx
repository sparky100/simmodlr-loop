import { describe, test, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import OverviewTab from '../../src/ui/overview/OverviewTab.jsx';

afterEach(() => { cleanup(); });

const baseModel = {
  id: 'm1',
  name: 'Test model',
  description: 'A test description',
  notes: '# Notes\n- point one',
};

describe('OverviewTab', () => {
  test('Model Assessment is an external section heading matching Description and Notes', () => {
    const onNavigateToTab = vi.fn();
    render(<OverviewTab model={{ ...baseModel, stocks: [{ id: 's', name: 'Stock', initialEquation: '0' }] }} onChange={vi.fn()} onNavigateToTab={onNavigateToTab} />);
    const heading = screen.getByRole('heading', { name: 'Model Assessment' });
    const panel = screen.getByTestId('assessment-card');
    expect(panel.contains(heading)).toBe(false);
    expect(heading.nextElementSibling).toBe(panel);
    for (const label of ['Description', 'Notes']) {
      const sibling = screen.getByText(label, { selector: 'label' });
      for (const property of ['fontSize', 'fontWeight', 'color', 'letterSpacing', 'textTransform', 'marginBottom']) {
        expect(heading.style[property]).toBe(sibling.style[property]);
      }
    }
    expect(panel.querySelector('h2')).toBeNull();
  });

  test('renders name, description and notes', () => {
    render(<OverviewTab model={baseModel} onChange={vi.fn()} />);
    expect(screen.getByLabelText('Name').value).toBe('Test model');
    expect(screen.queryByText('Label')).toBeNull();
    expect(screen.getByDisplayValue('A test description')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Edit/i })).toBeTruthy();
    expect(screen.getByText('point one')).toBeTruthy();
  });

  test('editing name calls onChange', () => {
    const onChange = vi.fn();
    render(<OverviewTab model={baseModel} onChange={onChange} />);
    fireEvent.change(screen.getByPlaceholderText('Model name'), { target: { value: 'New name' } });
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ name: 'New name' }));
  });

  test('editing description calls onChange', () => {
    const onChange = vi.fn();
    render(<OverviewTab model={baseModel} onChange={onChange} />);
    fireEvent.change(screen.getByPlaceholderText(/Describe what this model/), { target: { value: 'New description' } });
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ description: 'New description' }));
  });

  test('editing notes calls onChange', () => {
    const onChange = vi.fn();
    render(<OverviewTab model={baseModel} onChange={onChange} />);
    fireEvent.click(screen.getByText('Edit'));
    fireEvent.change(screen.getByPlaceholderText(/Internal notes/), { target: { value: 'Updated notes' } });
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ notes: 'Updated notes' }));
  });

  test('empty notes open for reading, not editing, until the user chooses to edit', () => {
    render(<OverviewTab model={{ ...baseModel, notes: '' }} onChange={vi.fn()} />);
    expect(screen.queryByPlaceholderText(/Internal notes/)).toBeNull();
    fireEvent.click(screen.getByText('Edit'));
    expect(screen.getByPlaceholderText(/Internal notes/)).toBeTruthy();
  });

  test('is read-only when model is locked', () => {
    render(<OverviewTab model={{ ...baseModel, is_locked: true }} onChange={vi.fn()} />);
    expect(screen.queryByDisplayValue('Test model')).toBeNull();
    expect(screen.getByText('Test model')).toBeTruthy();
  });
});
