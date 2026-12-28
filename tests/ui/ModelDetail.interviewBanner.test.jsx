import { describe, test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

// Heavy surfaces mocked out, as in ModelDetail.viewOnly.test.jsx.
vi.mock('../../src/ui/editors/FormsEditor.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/editors/TableTab.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/visual-designer/VisualDesigner.jsx', () => ({ default: () => <div data-testid="draw-map" /> }));
vi.mock('../../src/ui/ai-designer/AIDesigner.jsx', () => ({
  default: props => <div data-testid="describe-panel">
    <button type="button" onClick={() => props.onInterviewFormalised?.('sess1')}>mock accept</button>
  </div>,
}));
vi.mock('../../src/ui/interview-designer/InterviewDesigner.jsx', () => ({ default: () => <div data-testid="interview-panel" /> }));
vi.mock('../../src/ui/execute/ExecuteShell.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/execute/ResultsShell.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/shared/VersionHistoryPanel.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/overview/OverviewTab.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/shared/TopBarActions.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/shared/ModelHealthBanner.jsx', () => ({ default: () => null }));

const emptyModel = () => ({ stocks: [], flows: [], auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [] });
let owner = 'me';
let myRole = null;
let latestSession = null;
let modelJson = emptyModel();

vi.mock('../../src/db/models.js', () => ({
  getModel: vi.fn(() => Promise.resolve({
    data: { id: 'm1', user_id: owner, name: 'Interview model', description: '', is_public: false, is_locked: false, row_version: 1, model_json: modelJson },
  })),
  getMyCollaboratorRole: vi.fn(() => Promise.resolve(myRole)),
  duplicateModel: vi.fn(() => Promise.resolve({ data: { id: 'copy1' }, error: null })),
  updateModel: vi.fn(() => Promise.resolve({ data: { row_version: 2 }, error: null })),
  updateModelField: vi.fn(() => Promise.resolve({})),
  createModelVersion: vi.fn(() => Promise.resolve({})),
  getScenarios: vi.fn(() => Promise.resolve({ data: [] })),
  getCollaborators: vi.fn(() => Promise.resolve({ data: [] })),
  getLatestInterviewSession: vi.fn(() => Promise.resolve({ data: latestSession, error: null })),
  markInterviewSessionFormalised: vi.fn(() => Promise.resolve({ data: { id: 'sess1' }, error: null })),
}));

const { default: ModelDetail } = await import('../../src/ui/ModelDetail.jsx');
const { markInterviewSessionFormalised } = await import('../../src/db/models.js');

beforeEach(() => {
  localStorage.clear();
  owner = 'me';
  myRole = null;
  latestSession = null;
  modelJson = emptyModel();
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

function renderDetail(props = {}) {
  return render(
    <ModelDetail modelId="m1" userId="me" userEmail="me@x.com" isAdmin={false}
      initialModelView="model" onSignOut={() => {}} onBackToLibrary={() => {}} {...props} />,
  );
}

const draftSession = (overrides = {}) => ({
  id: 'sess1',
  active_strategy: 'causal_mapping',
  updated_at: '2026-12-22T10:00:00Z',
  formalised_at: null,
  transcript: [{ role: 'user', content: 'food feeds people' }],
  extracted_state: {
    variables: [{ id: 'v1', name: 'Population', role: 'accumulates' }],
    causalLinks: [{ id: 'l1', fromId: 'v1', toId: 'v1', polarity: '+' }],
  },
  ...overrides,
});

describe('ModelDetail — unfinished Interview draft banner', () => {
  test('an empty map says no model yet and Continue Interview opens the Interview tab', async () => {
    latestSession = draftSession();
    renderDetail();
    const banner = await screen.findByTestId('interview-draft-banner');
    expect(banner.textContent).toContain('No model yet.');
    expect(banner.textContent).toContain('Your Interview draft is saved, but it hasn’t been formalised into this model yet.');
    expect(screen.getByTestId('draw-map')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Continue Interview' }));
    expect(await screen.findByTestId('interview-panel')).toBeTruthy();
    expect(screen.queryByTestId('draw-map')).toBeNull();
  });

  test('Interview is its own top-level tab, not a Design sub-tab', async () => {
    latestSession = draftSession();
    renderDetail();
    await screen.findByTestId('interview-draft-banner');
    const nav = screen.getByRole('navigation', { name: 'Model navigation' });
    const labels = [...nav.querySelectorAll('[role="tab"]')].map(el => el.textContent);
    expect(labels.slice(0, 3)).toEqual(['Overview', 'Interview', 'Design']);
    expect(screen.queryAllByRole('button', { name: 'Interview' })).toHaveLength(0);
  });

  test('an empty model with an unfinished draft opens on the Interview, not Overview', async () => {
    latestSession = draftSession();
    renderDetail({ initialModelView: undefined });
    expect(await screen.findByTestId('interview-panel')).toBeTruthy();
  });

  test('an existing model opens on Overview with the banner showing', async () => {
    modelJson = { ...emptyModel(), stocks: [{ id: 's1', name: 'Something else', initialEquation: '10' }] };
    latestSession = draftSession();
    renderDetail({ initialModelView: undefined });
    const banner = await screen.findByTestId('interview-draft-banner');
    expect(banner.textContent).toContain('Unfinished Interview draft.');
    expect(screen.queryByTestId('interview-panel')).toBeNull();
  });

  test('no banner when the model already holds the draft variables (added another way)', async () => {
    modelJson = { ...emptyModel(), stocks: [{ id: 's1', name: 'Population', initialEquation: '10' }] };
    latestSession = draftSession();
    renderDetail();
    await waitFor(() => expect(screen.queryByTestId('interview-draft-banner')).toBeNull());
  });

  test('an existing model says the unfinished draft hasn’t been added yet', async () => {
    modelJson = { ...emptyModel(), stocks: [{ id: 's1', name: 'Something else', initialEquation: '10' }] };
    latestSession = draftSession();
    renderDetail();
    const banner = await screen.findByTestId('interview-draft-banner');
    expect(banner.textContent).toContain('Unfinished Interview draft.');
    expect(banner.textContent).toContain('It hasn’t been added to this model yet.');
  });

  test('hides for formalised, empty or view-only sessions', async () => {
    latestSession = draftSession({ formalised_at: '2026-12-22T11:00:00Z' });
    const first = renderDetail();
    await screen.findByText('Interview model');
    expect(screen.queryByTestId('interview-draft-banner')).toBeNull();
    first.unmount();

    latestSession = draftSession({ extracted_state: {} });
    renderDetail();
    await screen.findByText('Interview model');
    expect(screen.queryByTestId('interview-draft-banner')).toBeNull();
    cleanup();

    owner = 'someone-else';
    latestSession = draftSession();
    renderDetail();
    expect(await screen.findByTestId('view-only-banner')).toBeTruthy();
    expect(screen.queryByTestId('interview-draft-banner')).toBeNull();
  });

  test('Mark as finished hides the banner and records the session as formalised', async () => {
    latestSession = draftSession();
    renderDetail();
    await screen.findByTestId('interview-draft-banner');
    fireEvent.click(screen.getByRole('button', { name: 'Mark as finished' }));
    expect(screen.queryByTestId('interview-draft-banner')).toBeNull();
    expect(markInterviewSessionFormalised).toHaveBeenCalledWith('sess1');
  });

  test('Dismiss hides it for this session state and a new turn brings it back', async () => {
    latestSession = draftSession();
    const first = renderDetail();
    await screen.findByTestId('interview-draft-banner');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByTestId('interview-draft-banner')).toBeNull();
    first.unmount();

    renderDetail();
    await screen.findByText('Interview model');
    expect(screen.queryByTestId('interview-draft-banner')).toBeNull();
    cleanup();

    latestSession = draftSession({ updated_at: '2026-12-22T10:05:00Z' });
    renderDetail();
    expect(await screen.findByTestId('interview-draft-banner')).toBeTruthy();
  });

  test('accepting the Describe handoff marks the session formalised and clears the banner', async () => {
    latestSession = draftSession();
    renderDetail();
    await screen.findByTestId('interview-draft-banner');

    fireEvent.click(screen.getByRole('button', { name: 'Describe' }));
    await screen.findByTestId('describe-panel');
    fireEvent.click(screen.getByRole('button', { name: 'mock accept' }));
    await waitFor(() => expect(markInterviewSessionFormalised).toHaveBeenCalledWith('sess1'));

    fireEvent.click(screen.getByRole('button', { name: 'Draw' }));
    expect(await screen.findByTestId('draw-map')).toBeTruthy();
    expect(screen.queryByTestId('interview-draft-banner')).toBeNull();
  });

  test('Design sub-tabs read Describe, Draw, Variables, Details, Ask', async () => {
    latestSession = null;
    renderDetail();
    await screen.findByTestId('draw-map');
    const labels = ['Describe', 'Draw', 'Variables', 'Details', 'Ask'];
    const buttons = screen.getAllByRole('button').filter(b => labels.includes(b.textContent));
    expect(buttons.map(b => b.textContent)).toEqual(labels);
  });

  test('an empty model entered through the Design tab opens on Describe', async () => {
    latestSession = null;
    renderDetail({ initialModelView: undefined });
    fireEvent.click(await screen.findByRole('tab', { name: /Design/ }));
    expect(await screen.findByTestId('describe-panel')).toBeTruthy();
    expect(screen.queryByTestId('draw-map')).toBeNull();
  });

  test('Design reopens on the sub-tab last picked for the model', async () => {
    latestSession = null;
    localStorage.setItem('sd.designTab.m1', 'ai');
    renderDetail();
    expect(await screen.findByTestId('describe-panel')).toBeTruthy();
    expect(screen.queryByTestId('draw-map')).toBeNull();
    localStorage.removeItem('sd.designTab.m1');
  });
});
