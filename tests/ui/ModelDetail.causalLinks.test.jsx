import { test, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within, waitFor } from '@testing-library/react';

vi.mock('../../src/ui/editors/TableTab.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/visual-designer/VisualDesigner.jsx', async () => ({
  default: ({ focusVariableId }) => <div data-testid="design-target">{focusVariableId ? 'Relationship selected' : 'Design'}</div>,
  resolveNodesDelete: (await import('../../src/ui/visual-designer/resolveNodesDelete.js')).resolveNodesDelete,
}));
vi.mock('../../src/ui/ai-designer/AIDesigner.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/interview-designer/InterviewDesigner.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/execute/ExecuteShell.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/execute/ResultsShell.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/shared/VersionHistoryPanel.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/overview/OverviewTab.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/shared/TopBarActions.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/shared/ModelHealthBanner.jsx', () => ({ default: () => null }));

let saved;
vi.mock('../../src/db/models.js', () => ({
  getModel: vi.fn(() => Promise.resolve({ data: { id: 'm1', name: 'Costs', description: '', is_public: false, is_locked: false, model_json: saved, row_version: 1 } })),
  updateModel: vi.fn((_id, patch) => { saved = JSON.parse(JSON.stringify(patch.model_json)); return Promise.resolve({ data: { row_version: 2 }, error: null }); }),
  updateModelField: vi.fn(() => Promise.resolve({})), createModelVersion: vi.fn(() => Promise.resolve({})),
  getCollaborators: vi.fn(() => Promise.resolve({ data: [] })),
}));
const { default: ModelDetail } = await import('../../src/ui/ModelDetail.jsx');
const { updateModel } = await import('../../src/db/models.js');
afterEach(() => { cleanup(); vi.clearAllMocks(); });

function setup() {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  saved = {
    stocks: [], flows: [], tableFunctions: [],
    constants: [{ id: 'cost-id', name: 'Cost', value: 2 }],
    auxiliaries: [{ id: 'total-id', name: 'Total', equation: 'Cost * 2' }],
    causalLinks: [{ id: 'link-id', fromId: 'cost-id', toId: 'total-id', polarity: '+' }],
    graph: { nodes: { 'cost-id': { x: 10, y: 10 }, 'total-id': { x: 300, y: 10 } }, edges: [] },
  };
}
async function open() {
  const result = render(<ModelDetail modelId="m1" userId="u1" initialModelView="model" initialAuthoringMode="forms" onBackToLibrary={() => {}} />);
  // The Define editor loads on demand, so the first appearance can take a moment.
  fireEvent.click(await screen.findByRole('tab', { name: 'Causal Links' }, { timeout: 10000 }));
  return result;
}
test('Define deletion participates in Undo/Redo and persists through the existing model save/reload path', async () => {
  setup();
  const first = await open();
  fireEvent.click(screen.getByRole('button', { name: 'Delete Cost to Total' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete', exact: true }));
  expect(screen.getByText('No causal links yet.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /^Undo/ }));
  expect(screen.getByRole('button', { name: 'Expand Cost to Total' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /^Redo/ }));
  expect(screen.getByText('No causal links yet.')).toBeTruthy();
  fireEvent.click(screen.getByText('Save now'));
  await waitFor(() => expect(updateModel).toHaveBeenCalled());
  expect(saved.causalLinks).toEqual([]);
  expect(saved.auxiliaries[0].equation).toBe('Cost * 2');
  first.unmount();
  await open();
  expect(screen.getByText('No causal links yet.')).toBeTruthy();
});
test('Explore in Focus returns to the same Define page and expanded relationship', async () => {
  setup();
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Expand Cost to Total' }));
  const trigger = screen.getByRole('button', { name: 'Explore Cost to Total relationships' });
  fireEvent.click(trigger);
  expect(screen.getByRole('dialog', { name: 'Relationship Focus' })).toBeTruthy();
  expect(screen.queryByTestId('design-target')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Close Focus' }));
  expect(screen.getByRole('region', { name: 'Details Cost to Total' })).toBeTruthy();
  expect(screen.getByRole('tab', { name: 'Causal Links' }).getAttribute('aria-selected')).toBe('true');
  expect(document.activeElement).toBe(trigger);
  expect(updateModel).not.toHaveBeenCalled();
});
