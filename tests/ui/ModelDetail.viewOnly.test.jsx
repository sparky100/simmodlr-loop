import { describe, test, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

// Someone else's model opens view-only (see ModelDetail.jsx's viewOnly).
// Heavy surfaces mocked out, as in ModelDetail.export.test.jsx.
vi.mock('../../src/ui/editors/FormsEditor.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/editors/TableTab.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/visual-designer/VisualDesigner.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/ai-designer/AIDesigner.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/interview-designer/InterviewDesigner.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/execute/ExecuteShell.jsx', () => ({ default: props => <div data-testid="execute-shell" data-view-only={String(props.viewOnly)} /> }));
vi.mock('../../src/ui/execute/ResultsShell.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/shared/VersionHistoryPanel.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/overview/OverviewTab.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/shared/TopBarActions.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/shared/ModelHealthBanner.jsx', () => ({ default: () => null }));

let owner = 'someone-else';
let myRole = null;
vi.mock('../../src/db/models.js', () => ({
  getModel: vi.fn(() => Promise.resolve({
    data: { id: 'm1', user_id: owner, name: 'Bass', description: '', is_public: true, is_locked: false, row_version: 1,
      model_json: { stocks: [], flows: [], auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [] } },
  })),
  getMyCollaboratorRole: vi.fn(() => Promise.resolve(myRole)),
  duplicateModel: vi.fn(() => Promise.resolve({ data: { id: 'copy1' }, error: null })),
  updateModel: vi.fn(() => Promise.resolve({ data: { row_version: 2 }, error: null })),
  updateModelField: vi.fn(() => Promise.resolve({})),
  createModelVersion: vi.fn(() => Promise.resolve({})),
  getScenarios: vi.fn(() => Promise.resolve({ data: [] })),
  getCollaborators: vi.fn(() => Promise.resolve({ data: [] })),
}));

const { default: ModelDetail } = await import('../../src/ui/ModelDetail.jsx');
const { duplicateModel } = await import('../../src/db/models.js');

afterEach(() => { cleanup(); vi.clearAllMocks(); owner = 'someone-else'; myRole = null; });

function renderDetail(props = {}) {
  return render(
    <ModelDetail modelId="m1" userId="me" userEmail="me@x.com" isAdmin={false}
      initialModelView="execute" onSignOut={() => {}} onBackToLibrary={() => {}} {...props} />,
  );
}

describe('ModelDetail — someone else’s model', () => {
  test('opens view-only: a banner, no sharing or version tabs, and the Run tab told not to save', async () => {
    renderDetail();
    expect(await screen.findByTestId('view-only-banner')).toBeTruthy();
    expect(screen.getByText(/changes aren’t saved/)).toBeTruthy();
    expect(screen.queryByText('Access & Sharing')).toBeNull();
    expect(screen.queryByText('Versions')).toBeNull();
    expect((await screen.findByTestId('execute-shell', {}, { timeout: 10000 })).dataset.viewOnly).toBe('true');
  });

  test('Make a copy duplicates it into my library and opens the copy', async () => {
    const onOpenModel = vi.fn();
    renderDetail({ onOpenModel });
    fireEvent.click(await screen.findByRole('button', { name: 'Make a copy' }));
    await waitFor(() => expect(onOpenModel).toHaveBeenCalledWith('copy1'));
    expect(duplicateModel).toHaveBeenCalledWith('m1', 'me');
  });

  test('says so when the copy fails', async () => {
    duplicateModel.mockResolvedValueOnce({ data: null, error: { message: 'nope' } });
    renderDetail({ onOpenModel: vi.fn() });
    fireEvent.click(await screen.findByRole('button', { name: 'Make a copy' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Couldn’t make a copy. Try again.');
  });

  test('an invited editor can edit as normal', async () => {
    myRole = 'editor';
    renderDetail();
    await screen.findByText('Access & Sharing');
    expect(screen.queryByTestId('view-only-banner')).toBeNull();
    expect(screen.getByTestId('execute-shell').dataset.viewOnly).toBe('false');
  });

  test('the owner sees no banner', async () => {
    owner = 'me';
    renderDetail();
    await screen.findByText('Access & Sharing');
    expect(screen.queryByTestId('view-only-banner')).toBeNull();
  });
});
