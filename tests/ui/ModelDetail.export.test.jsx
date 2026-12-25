import { describe, test, expect, vi, afterEach } from 'vitest';
import { MODEL_FORMAT_VERSION } from '../../src/engine/modelFormat.js';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

// ModelDetail pulls in every authoring/execute surface — mock the heavy
// ones out so this stays a focused test of the export button's own logic
// (field stripping + NaN guard), not a full-app smoke test.
vi.mock('../../src/ui/editors/FormsEditor.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/editors/TableTab.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/visual-designer/VisualDesigner.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/ai-designer/AIDesigner.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/interview-designer/InterviewDesigner.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/execute/ExecuteShell.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/execute/ResultsShell.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/shared/VersionHistoryPanel.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/overview/OverviewTab.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/shared/TopBarActions.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/shared/ModelHealthBanner.jsx', () => ({ default: () => null }));

let mockModelJson;
vi.mock('../../src/db/models.js', () => ({
  getModel: vi.fn(() => Promise.resolve({
    data: { id: 'm1', name: 'Test Model', description: 'desc', is_public: true, is_locked: false, model_json: mockModelJson, row_version: 1 },
  })),
  updateModel: vi.fn(() => Promise.resolve({})),
  updateModelField: vi.fn(() => Promise.resolve({})),
  createModelVersion: vi.fn(() => Promise.resolve({})),
  getScenarios: vi.fn(() => Promise.resolve({ data: [] })),
  getCollaborators: vi.fn(() => Promise.resolve({ data: [] })),
  inviteCollaborator: vi.fn(() => Promise.resolve({})),
  updateCollaboratorRole: vi.fn(() => Promise.resolve({})),
  removeCollaborator: vi.fn(() => Promise.resolve({})),
}));

const { default: ModelDetail, findNonFiniteNumbers, rehydrateRestoredModel } = await import('../../src/ui/ModelDetail.jsx');
const { getScenarios } = await import('../../src/db/models.js');

afterEach(() => { cleanup(); vi.clearAllMocks(); });

async function blobToText(blob) {
  if (typeof blob.text === 'function') return blob.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsText(blob);
  });
}

function baseModelJson() {
  return {
    stocks: [{ id: 's1', name: 'Population', initialEquation: '100' }],
    flows: [], auxiliaries: [], constants: [], tableFunctions: [],
    causalLinks: [], referenceModes: [], evidence: [], backingLinks: [], assumptions: [],
  };
}

function renderAtAccessTab() {
  return render(
    <ModelDetail
      modelId="m1" userId="u1" userEmail="a@b.c" isAdmin={false}
      initialModelView="access"
      onSignOut={() => {}} onBackToLibrary={() => {}}
    />,
  );
}

// Captures whatever Blob gets passed to URL.createObjectURL. Also stubs the
// anchor's own click() — jsdom doesn't implement blob: navigation and logs
// a noisy "Not implemented" error for it otherwise; the download itself
// isn't what's under test here, the Blob's content is.
function captureExportedBlob() {
  let captured = null;
  const origCreate = URL.createObjectURL;
  const origClick = HTMLAnchorElement.prototype.click;
  URL.createObjectURL = vi.fn(blob => { captured = blob; return 'blob:mock'; });
  URL.revokeObjectURL = vi.fn();
  HTMLAnchorElement.prototype.click = vi.fn();
  return {
    get: () => captured,
    restore: () => { URL.createObjectURL = origCreate; HTMLAnchorElement.prototype.click = origClick; },
  };
}

describe('findNonFiniteNumbers', () => {
  test('finds a NaN nested inside an array of objects, reporting its path', () => {
    const model = { constants: [{ id: 'c1', name: 'kappa', value: NaN }] };
    expect(findNonFiniteNumbers(model)).toEqual(['constants[0].value']);
  });

  test('finds Infinity too', () => {
    const model = { constants: [{ value: Infinity }] };
    expect(findNonFiniteNumbers(model)).toEqual(['constants[0].value']);
  });

  test('finds every bad field, not just the first', () => {
    const model = { a: NaN, b: { c: Infinity }, d: [1, NaN] };
    expect(findNonFiniteNumbers(model).sort()).toEqual(['a', 'b.c', 'd[1]'].sort());
  });

  test('an ordinary, fully-numeric model has no findings', () => {
    const model = { stocks: [{ id: 's1', value: 5 }], flows: [], nested: { a: { b: 1.5 } } };
    expect(findNonFiniteNumbers(model)).toEqual([]);
  });
});

describe('ModelDetail — Export JSON', () => {
  test('strips id/is_public/is_locked from the exported file', async () => {
    mockModelJson = baseModelJson();
    renderAtAccessTab();
    await screen.findByText('Export JSON');
    const capture = captureExportedBlob();
    fireEvent.click(screen.getByText('Export JSON'));
    await waitFor(() => expect(capture.get()).toBeTruthy());
    const parsed = JSON.parse(await blobToText(capture.get()));
    expect(parsed.id).toBeUndefined();
    expect(parsed.is_public).toBeUndefined();
    expect(parsed.is_locked).toBeUndefined();
    expect(parsed.name).toBe('Test Model'); // model content itself is still exported
    expect(parsed.stocks).toHaveLength(1);
    // The file says which format version it needs, so an older Loop MCP
    // server can ask to be updated (modelFormat.js).
    expect(parsed.loopFormat).toBe(MODEL_FORMAT_VERSION);
    capture.restore();
  });

  test('includes the model\'s saved scenarios, and leaves them out when there are none', async () => {
    mockModelJson = baseModelJson();
    // A persistent implementation, not a one-time one: the Access tab
    // also renders the published-simulator section, which reads the
    // scenarios, so a single queued call would be consumed by that
    // rather than by the export.
    const withScenario = () => Promise.resolve({ data: [
      { id: 'sc1', model_id: 'm1', user_id: 'u1', name: 'Big start', description: 'Double the population', overrides: { s1: 200 }, created_at: '2026-10-01' },
    ] });
    getScenarios.mockImplementation(withScenario);
    renderAtAccessTab();
    await screen.findByText('Export JSON');
    const capture = captureExportedBlob();
    fireEvent.click(screen.getByText('Export JSON'));
    await waitFor(() => expect(capture.get()).toBeTruthy());
    const parsed = JSON.parse(await blobToText(capture.get()));
    expect(parsed.scenarios).toEqual([{ name: 'Big start', description: 'Double the population', overrides: { s1: 200 } }]);
    expect(getScenarios).toHaveBeenCalledWith('m1');
    capture.restore();

    // No scenarios now — the export leaves the property out entirely.
    getScenarios.mockImplementation(() => Promise.resolve({ data: [] }));
    cleanup();
    renderAtAccessTab();
    await screen.findByText('Export JSON');
    const again = captureExportedBlob();
    fireEvent.click(screen.getByText('Export JSON'));
    await waitFor(() => expect(again.get()).toBeTruthy());
    expect(JSON.parse(await blobToText(again.get()))).not.toHaveProperty('scenarios');
    again.restore();
  });

  test('a failed scenario query shows feedback and does not download an incomplete model', async () => {
    mockModelJson = { ...baseModelJson(), notes: '# Keep the Overview notes' };
    getScenarios.mockImplementation(() => Promise.resolve({ data: null, error: { message: 'offline' } }));
    renderAtAccessTab();
    await screen.findByText('Export JSON');
    const capture = captureExportedBlob();
    try {
      fireEvent.click(screen.getByText('Export JSON'));
      await screen.findByText('Saved scenarios could not be loaded. Please try exporting again.');
      expect(capture.get()).toBeNull();
      getScenarios.mockImplementation(() => Promise.resolve({ data: [] }));
      fireEvent.click(screen.getByText('OK'));
      fireEvent.click(screen.getByText('Export JSON'));
      await waitFor(() => expect(capture.get()).toBeTruthy());
      expect(JSON.parse(await blobToText(capture.get())).notes).toBe('# Keep the Overview notes');
    } finally {
      capture.restore();
      getScenarios.mockImplementation(() => Promise.resolve({ data: [] }));
    }
  });

  test('exported JSON round-trips through validateModel (documents the "same structure Import accepts" claim)', async () => {
    mockModelJson = baseModelJson();
    renderAtAccessTab();
    await screen.findByText('Export JSON');
    const capture = captureExportedBlob();
    fireEvent.click(screen.getByText('Export JSON'));
    await waitFor(() => expect(capture.get()).toBeTruthy());
    const parsed = JSON.parse(await blobToText(capture.get()));
    const { validateModel } = await import('../../src/engine/validator.js');
    const { errors } = validateModel(parsed);
    expect(errors).toEqual([]);
    capture.restore();
  });

  // Regression: JSON.stringify silently turns NaN/Infinity into null, and
  // TableTab's bare Number(e.target.value) on every keystroke of a numeric
  // input produces NaN for a transient state like a lone "-". Exporting
  // that field used to succeed silently, replacing the real value with
  // null with no indication anything was wrong.
  //
  // Regression (UX-26): this warning used to be a native window.alert
  // (raw "constants[0].value" path and all) — it's now the same styled
  // ConfirmDialog shell as the rest of the app, with the path translated
  // to the variable's own name via describeBadPath/idToName.
  test('refuses to export and warns when the model contains a NaN/Infinity field, instead of silently exporting null', async () => {
    mockModelJson = { ...baseModelJson(), constants: [{ id: 'c1', name: 'kappa', value: NaN }] };
    renderAtAccessTab();
    await screen.findByText('Export JSON');
    const capture = captureExportedBlob();
    fireEvent.click(screen.getByText('Export JSON'));
    await screen.findByText("Can't export");
    expect(screen.getByText('kappa (value)')).toBeTruthy();
    expect(screen.queryByText(/constants\[0\]/)).toBeNull();
    expect(capture.get()).toBeNull(); // nothing was downloaded
    fireEvent.click(screen.getByText('OK'));
    expect(screen.queryByText("Can't export")).toBeNull();
    capture.restore();
  });
});

// UX-16's goal-count badge on the Run pill was removed deliberately: a feature
// count is not a status, and next to Design's amber error count it read as one.
// The tab row's only badge is Design's, and it always means "there is a
// problem". Without the digit the tab's accessible name is exactly "Run", so
// this needs no textContent workaround — which is what the old helper did.
describe('ModelDetail — the Run tab carries no count', () => {
  test('shows no badge even when the model has goals', async () => {
    mockModelJson = { ...baseModelJson(), goals: [{ id: 'g1', label: 'Stay positive' }, { id: 'g2', label: 'Stay low' }] };
    render(<ModelDetail modelId="m1" userId="u1" userEmail="a@b.c" isAdmin={false} onSignOut={() => {}} onBackToLibrary={() => {}} />);
    const runTab = await screen.findByRole('tab', { name: 'Run' });
    expect(runTab.textContent).toBe('Run');
  });
});

describe('ModelDetail — opening a model', () => {
  test('lands on Overview when no tab is requested', async () => {
    mockModelJson = baseModelJson();
    render(<ModelDetail modelId="m1" userId="u1" userEmail="a@b.c" isAdmin={false} onSignOut={() => {}} onBackToLibrary={() => {}} />);
    const overview = await screen.findByRole('tab', { name: 'Overview' });
    expect(overview.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tab', { name: /^Design/ }).getAttribute('aria-selected')).toBe('false');
  });
});

describe('ModelDetail - AI provenance review', () => {
  test('the header chip opens a review dialog over the current page and closing returns to it', async () => {
    mockModelJson = {
      ...baseModelJson(),
      provenance: { elements: { s1: { feature: 'mcp', basis: 'unknown', review: 'unreviewed' } }, causalLinks: {} },
    };
    renderAtAccessTab();
    await screen.findByText('Export JSON');
    const chip = await screen.findByTestId('review-ai-provenance');
    expect(chip.textContent).toBe('AI-generated · 1 to review');
    fireEvent.click(chip);
    expect(screen.getByRole('dialog', { name: 'Review AI-generated items' })).toBeTruthy();
    // Opening the review did not switch away from Access & Sharing.
    expect(screen.getByText('Export JSON')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close review' }));
    expect(screen.queryByRole('dialog', { name: 'Review AI-generated items' })).toBeNull();
    expect(screen.getByText('Export JSON')).toBeTruthy();
  });
});

// UX-35: undo/redo used to be gated on activeView === 'model', but every
// tab except Run History wires edits into the same historyHook.
describe('ModelDetail — undo/redo visible wherever onChange is live (UX-35)', () => {
  test('mobile: Save is an icon beside Undo/Redo and the title row keeps Save beside Undo/Redo', async () => {
    const previous = window.matchMedia;
    window.matchMedia = query => ({ matches: query.includes('max-width'), addEventListener() {}, removeEventListener() {} });
    try {
      mockModelJson = baseModelJson();
      render(<ModelDetail modelId="m1" userId="u1" onSignOut={() => {}} onBackToLibrary={() => {}} />);
      const save = await screen.findByRole('button', { name: 'Save now' });
      expect(save.textContent).toBe('');
      expect(save.parentElement).toBe(screen.getByRole('button', { name: 'Undo' }).parentElement.parentElement);
      // The row may wrap (Back, Private and the AI chip first, then name and
      // actions) so nothing is pushed past the edge of a 360px screen.
      expect(save.parentElement.style.flexWrap).toBe('wrap');
    } finally { window.matchMedia = previous; }
  });
  test('mobile More retains secondary routing and marks its active destination', async () => {
    const previous = window.matchMedia;
    window.matchMedia = query => ({ matches: query.includes('max-width'), addEventListener() {}, removeEventListener() {} });
    try {
      mockModelJson = baseModelJson();
      render(<ModelDetail modelId="m1" userId="u1" initialModelView="versions" onSignOut={() => {}} onBackToLibrary={() => {}} />);
      const more = await screen.findByRole('button', { name: 'More model tabs' });
      expect(more.title).toBe('More — Versions');
      expect(screen.queryByRole('tab', { name: 'Versions' })).toBeNull();
      fireEvent.click(more);
      fireEvent.click(screen.getByRole('menuitemradio', { name: 'Run History' }));
      expect(more.title).toBe('More — Run History');
      expect(screen.queryByTitle('Undo (Ctrl+Z)')).toBeNull();
      fireEvent.click(screen.getByRole('tab', { name: 'Design' }));
      expect(screen.getByRole('tab', { name: 'Design' }).getAttribute('aria-selected')).toBe('true');
      fireEvent.click(screen.getByRole('tab', { name: 'Run', exact: true }));
      expect(screen.getByRole('tab', { name: 'Run', exact: true }).getAttribute('aria-selected')).toBe('true');
    } finally { window.matchMedia = previous; }
  });
  test('undo/redo are visible on Overview, not just Design', async () => {
    mockModelJson = baseModelJson();
    render(<ModelDetail modelId="m1" userId="u1" userEmail="a@b.c" isAdmin={false} initialModelView="overview" onSignOut={() => {}} onBackToLibrary={() => {}} />);
    await screen.findByRole('tab', { name: 'Overview' });
    expect(screen.getByTitle('Undo (Ctrl+Z)')).toBeTruthy();
    expect(screen.getByTitle('Redo (Ctrl+Y)')).toBeTruthy();
  });

  test('undo/redo are hidden on Run History, where nothing edits the model', async () => {
    mockModelJson = baseModelJson();
    render(<ModelDetail modelId="m1" userId="u1" userEmail="a@b.c" isAdmin={false} initialModelView="history" onSignOut={() => {}} onBackToLibrary={() => {}} />);
    await screen.findByRole('tab', { name: 'Run History' });
    expect(screen.queryByTitle('Undo (Ctrl+Z)')).toBeNull();
    expect(screen.queryByTitle('Redo (Ctrl+Y)')).toBeNull();
  });
});

// 3B (CR-17): a restored version checkpoint's model_json carries
// name/description but NOT id/is_public/is_locked (row-level state, not
// versioned content) — passing it bare to handleModelChange left the
// Public/Locked badges and the lock guard running against undefined.
describe('rehydrateRestoredModel (CR-17)', () => {
  const current = { id: 'm1', is_public: true, is_locked: false, name: 'Current', stocks: [] };

  test('carries the CURRENT row-level fields onto the restored snapshot', () => {
    const restored = { name: 'Old checkpoint', description: 'v3', stocks: [{ id: 's1', name: 'S' }] };
    const out = rehydrateRestoredModel(restored, current);
    expect(out.id).toBe('m1');
    expect(out.is_public).toBe(true);
    expect(out.is_locked).toBe(false);
    // Versioned content wins for everything that IS versioned.
    expect(out.name).toBe('Old checkpoint');
    expect(out.description).toBe('v3');
    expect(out.stocks).toEqual([{ id: 's1', name: 'S' }]);
  });

  test('a checkpoint that somehow contains stale row fields is corrected to the current row', () => {
    const restored = { name: 'Old', id: 'stale-id', is_public: false, is_locked: true };
    const out = rehydrateRestoredModel(restored, current);
    expect(out.id).toBe('m1');
    expect(out.is_public).toBe(true);
    expect(out.is_locked).toBe(false);
  });
});
