import { describe, test, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';
import PublishedSimulatorSection, { notesHeadingsMentioningEvidence } from '../../src/ui/shared/PublishedSimulatorSection.jsx';

const getSimulatorSettings = vi.fn();
const saveSimulatorSettings = vi.fn();
const deleteSimulatorSettings = vi.fn();
const getScenarios = vi.fn();
const getPublishedSimulator = vi.fn();
vi.mock('../../src/db/publishedSimulators.js', () => ({
  getPublishedSimulator: (...a) => getPublishedSimulator(...a),
  getSimulatorSettings: (...a) => getSimulatorSettings(...a),
  saveSimulatorSettings: (...a) => saveSimulatorSettings(...a),
  deleteSimulatorSettings: (...a) => deleteSimulatorSettings(...a),
  simulatorUrl: (id) => `https://loop.test/s/${id}`,
  simulatorEmbedSnippet: (id) => `<iframe src="https://loop.test/s/${id}"></iframe>`,
}));
// The model's saved scenarios — the candidates for the published cases.
vi.mock('../../src/db/models.js', async (importOriginal) => ({
  ...(await importOriginal()),
  getScenarios: (...a) => getScenarios(...a),
}));
// A default for every test: a model with no saved scenarios. The tests
// that care override it.
beforeEach(() => {
  getScenarios.mockResolvedValue({ data: [], error: null });
});
afterEach(() => {
  cleanup();
  getSimulatorSettings.mockReset();
  saveSimulatorSettings.mockReset();
  deleteSimulatorSettings.mockReset();
  getScenarios.mockReset();
  getPublishedSimulator.mockReset();
});

// ModelDetail hands this panel the IN-MEMORY MODEL OBJECT: the model JSON
// spread at the top level, with the row's id, name, description, is_public
// and is_locked merged in (ModelDetail.jsx's load path). There is no
// `model.model_json` to read — reading one finds nothing, and the pickers
// come up empty.
const model = {
  id: 'm1',
  name: 'Energy pathways',
  description: 'A model',
  is_public: false,
  stocks: [{ id: 's1', name: 'Capacity', units: 'GW', initialEquation: '10' }],
  flows: [{ id: 'f1', name: 'Build rate', units: 'GW/yr', equation: '1' }],
  auxiliaries: [],
  constants: [
    { id: 'c1', name: 'Base rate', units: 'GW/yr', value: 2 },
    { id: 'c2', name: 'Efficiency', units: '1', value: 0.9 },
  ],
  experimentDefaults: {},
};

// A model that has already been published — the pickers only exist once
// there is a simulator to configure.
const published = {
  model_id: 'm1',
  title: 'Energy pathways',
  description: 'A model',
  exposed_params: ['c1'],
  exposed_outputs: ['s1'],
  enabled: true,
};

describe('PublishedSimulatorSection', () => {
  test('offers to publish, and says what publishing means first', async () => {
    getSimulatorSettings.mockResolvedValue({ data: null, error: null });
    render(<PublishedSimulatorSection modelId="m1" model={model} />);
    expect(await screen.findByText('Publish simulator')).toBeTruthy();
    // The consequence comes before the button, not after it.
    expect(screen.getByText(/read this model.s equations/)).toBeTruthy();
    // ...and what is NOT sent, so the owner knows their working material
    // stays private (migration 013 strips it from the public payload).
    expect(screen.getByText(/notes, evidence, assumptions and model\s+tests are not sent/)).toBeTruthy();
  });

  // The pickers read the model's variables. If they look in the wrong
  // place they come up empty — "Nothing to choose from" — and the model
  // cannot be given to a client at all.
  test('lists the model’s constants as adjustable parameters', async () => {
    getSimulatorSettings.mockResolvedValue({ data: published, error: null });
    render(<PublishedSimulatorSection modelId="m1" model={model} />);
    expect(await screen.findByText('Base rate')).toBeTruthy();
    expect(screen.getByText('Efficiency')).toBeTruthy();
    expect(screen.queryByText('Nothing to choose from.')).toBeNull();
  });

  test('lists the model’s stocks and flows as outputs', async () => {
    getSimulatorSettings.mockResolvedValue({ data: published, error: null });
    render(<PublishedSimulatorSection modelId="m1" model={model} />);
    expect((await screen.findAllByText('Capacity'))[0]).toBeTruthy();
    expect(screen.getByText('Build rate')).toBeTruthy();
    expect(screen.queryByText('Nothing to choose from.')).toBeNull();
  });

  // The pickers must be there BEFORE publishing too, so the owner can see
  // what is about to be exposed rather than discovering it afterwards.
  test('shows the parameters and outputs before the first publish', async () => {
    getSimulatorSettings.mockResolvedValue({ data: null, error: null });
    render(<PublishedSimulatorSection modelId="m1" model={model} />);
    expect(await screen.findByText('Publish simulator')).toBeTruthy();
    expect(screen.getByText('Parameters they can move')).toBeTruthy();
    expect(screen.getByText('Outputs to show')).toBeTruthy();
    expect(screen.getByText('Base rate')).toBeTruthy();
    // Listed twice: once under Outputs to show, then under Headline numbers.
    expect(screen.getAllByText('Capacity')[0]).toBeTruthy();
  });

  // The author has already told Loop which parameters matter, in Run →
  // Settings → Slider Parameters. A hidden one is still offered — the
  // owner may want to expose it to a client — but it is not ticked.
  test('a parameter the author hid in the Run settings is offered but not ticked', async () => {
    getSimulatorSettings.mockResolvedValue({ data: null, error: null });
    render(<PublishedSimulatorSection modelId="m1" model={{
      ...model,
      experimentDefaults: { hiddenSliderParams: ['c2'] },
    }} />);
    await screen.findByText('Base rate');
    const efficiency = screen.getByText('Efficiency').closest('label');
    expect(efficiency.querySelector('input').checked).toBe(false);
    const baseRate = screen.getByText('Base rate').closest('label');
    expect(baseRate.querySelector('input').checked).toBe(true);
  });

  // On a reopen, the panel shows the selection again — the saved one, or
  // the model's settings when nothing has been saved yet.
  test('on a reopen the selection is shown again', async () => {
    getSimulatorSettings.mockResolvedValue({ data: published, error: null });
    render(<PublishedSimulatorSection modelId="m1" model={model} />);
    await screen.findByText('Base rate');
    const baseRate = screen.getByText('Base rate').closest('label');
    expect(baseRate.querySelector('input').checked).toBe(true);
    const efficiency = screen.getByText('Efficiency').closest('label');
    expect(efficiency.querySelector('input').checked).toBe(false);
  });

  // A caller holding a database row rather than the in-memory model
  // object still gets the pickers — its model is under `model_json`.
  test('accepts a database row as well as the in-memory model', async () => {
    getSimulatorSettings.mockResolvedValue({ data: published, error: null });
    render(<PublishedSimulatorSection modelId="m1" model={{ model_json: model, name: 'Energy pathways' }} />);
    expect(await screen.findByText('Base rate')).toBeTruthy();
    expect(screen.queryByText('Nothing to choose from.')).toBeNull();
  });

  test('publishing starts from the model’s own settings', async () => {
    getSimulatorSettings.mockResolvedValue({ data: null, error: null });
    saveSimulatorSettings.mockResolvedValue({
      data: published,
      error: null,
    });
    render(<PublishedSimulatorSection modelId="m1" model={model} />);
    fireEvent.click(await screen.findByText('Publish simulator'));
    await waitFor(() => expect(saveSimulatorSettings).toHaveBeenCalled());
    const [modelId, settings] = saveSimulatorSettings.mock.calls[0];
    expect(modelId).toBe('m1');
    expect(settings.exposedParams).toEqual(['c1', 'c2']);
    // No curated Output Variables — so every output, exactly as the Run
    // tab shows them (an empty list there means "hide nothing").
    expect(settings.exposedOutputs).toEqual(['s1', 'f1']);
    expect(settings.enabled).toBe(true);
  });

  // The app's At-a-glance headlines seed the published headline numbers, but
  // only for outputs the owner is exposing: a visitor cannot read a headline
  // for a line that is not on the page.
  test('a first publish starts headline numbers from the model’s chosen headlines, exposed only', async () => {
    getSimulatorSettings.mockResolvedValue({ data: null, error: null });
    saveSimulatorSettings.mockResolvedValue({ data: published, error: null });
    render(<PublishedSimulatorSection modelId="m1" model={{
      ...model,
      experimentDefaults: { outputVariables: ['s1'] },
      headlineOutputs: ['s1', 'f1'],
    }} />);
    fireEvent.click(await screen.findByText('Publish simulator'));
    await waitFor(() => expect(saveSimulatorSettings).toHaveBeenCalled());
    const [, settings] = saveSimulatorSettings.mock.calls[0];
    expect(settings.exposedOutputs).toEqual(['s1']);
    expect(settings.headlineOutputs).toEqual(['s1']);
  });

  // The author curated these in Run → Settings → Output Variables. Those
  // are the outputs worth showing a client.
  test('the default outputs are the ones the author marked in the Run settings', async () => {
    getSimulatorSettings.mockResolvedValue({ data: null, error: null });
    saveSimulatorSettings.mockResolvedValue({
      data: { ...published, exposed_outputs: ['f1'] },
      error: null,
    });
    render(<PublishedSimulatorSection modelId="m1" model={{
      ...model,
      experimentDefaults: { outputVariables: ['f1'] },
    }} />);
    fireEvent.click(await screen.findByText('Publish simulator'));
    await waitFor(() => expect(saveSimulatorSettings).toHaveBeenCalled());
    expect(saveSimulatorSettings.mock.calls[0][1].exposedOutputs).toEqual(['f1']);
  });

  // With output sections the author has arranged, the published picker starts
  // from those (in their order) rather than the engine's flat list — the same
  // accessor every results surface reads.
  test('output sections seed the published outputs, in section order', async () => {
    getSimulatorSettings.mockResolvedValue({ data: null, error: null });
    saveSimulatorSettings.mockResolvedValue({ data: published, error: null });
    render(<PublishedSimulatorSection modelId="m1" model={{
      ...model,
      experimentDefaults: { outputVariables: ['f1', 's1'] },
      outputGroups: [
        { id: 'g1', name: 'Stock', variableIds: ['s1'] },
        { id: 'g2', name: 'Flows', variableIds: ['f1'] },
      ],
    }} />);
    fireEvent.click(await screen.findByText('Publish simulator'));
    await waitFor(() => expect(saveSimulatorSettings).toHaveBeenCalled());
    expect(saveSimulatorSettings.mock.calls[0][1].exposedOutputs).toEqual(['s1', 'f1']);
  });

  test('an already-published simulator shows the link and the embed snippet', async () => {
    getSimulatorSettings.mockResolvedValue({ data: published, error: null });
    render(<PublishedSimulatorSection modelId="m1" model={model} />);
    expect(await screen.findByText('Link')).toBeTruthy();
    expect(screen.getByLabelText('Simulator link').value).toBe('https://loop.test/s/m1');
    expect(screen.getByLabelText('Embed snippet').value).toContain('<iframe');
  });

  test('the owner chooses which parameters a client may move', async () => {
    getSimulatorSettings.mockResolvedValue({ data: published, error: null });
    saveSimulatorSettings.mockResolvedValue({ data: published, error: null });
    render(<PublishedSimulatorSection modelId="m1" model={model} />);
    await screen.findByText('Parameters they can move');
    // 'Efficiency' (c2) starts unexposed; ticking it adds it.
    const efficiency = screen.getByText('Efficiency').closest('label');
    expect(efficiency.querySelector('input').checked).toBe(false);
    fireEvent.click(efficiency.querySelector('input'));
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(saveSimulatorSettings).toHaveBeenCalled());
    const [, settings] = saveSimulatorSettings.mock.calls[0];
    expect(settings.exposedParams).toContain('c2');
  });

  test('the simulator can be switched off without removing it', async () => {
    getSimulatorSettings.mockResolvedValue({ data: published, error: null });
    saveSimulatorSettings.mockResolvedValue({ data: published, error: null });
    render(<PublishedSimulatorSection modelId="m1" model={model} />);
    const toggle = await screen.findByLabelText('Publish this simulator');
    fireEvent.click(toggle);
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(saveSimulatorSettings).toHaveBeenCalled());
    expect(saveSimulatorSettings.mock.calls[0][1].enabled).toBe(false);
  });

  test('removing the simulator deletes it', async () => {
    getSimulatorSettings.mockResolvedValue({ data: published, error: null });
    deleteSimulatorSettings.mockResolvedValue({ error: null });
    render(<PublishedSimulatorSection modelId="m1" model={model} />);
    fireEvent.click(await screen.findByText('Remove simulator'));
    await waitFor(() => expect(deleteSimulatorSettings).toHaveBeenCalledWith('m1'));
  });

  test('a simulator with nothing exposed says so, and says what to do', async () => {
    getSimulatorSettings.mockResolvedValue({
      data: { ...published, exposed_params: [], exposed_outputs: [] },
      error: null,
    });
    render(<PublishedSimulatorSection modelId="m1" model={model} />);
    expect(await screen.findByText(/Nothing is exposed yet/)).toBeTruthy();
  });
  test('a save failure is reported, not swallowed', async () => {
    getSimulatorSettings.mockResolvedValue({ data: published, error: null });
    saveSimulatorSettings.mockResolvedValue({ data: null, error: { message: 'permission denied' } });
    render(<PublishedSimulatorSection modelId="m1" model={model} />);
    fireEvent.click(await screen.findByText('Save'));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText('permission denied')).toBeTruthy();
  });
});

// The published cases — the owner's saved scenarios, as named cases a
// visitor can select.
describe('PublishedSimulatorSection — published cases', () => {
  const scenarios = [
    { id: 'sc1', name: 'High demand', description: 'What if demand grows 20%?', overrides: { c1: 4 } },
    { id: 'sc2', name: 'Policy shock', description: '', overrides: { c2: 0.5 } },
  ];

  test('lists the saved scenarios as cases to publish', async () => {
    getSimulatorSettings.mockResolvedValue({ data: published, error: null });
    getScenarios.mockResolvedValue({ data: scenarios, error: null });
    render(<PublishedSimulatorSection modelId="m1" model={model} />);
    expect(await screen.findByText('High demand')).toBeTruthy();
    expect(screen.getByText('What if demand grows 20%?')).toBeTruthy();
    expect(screen.getByText('Policy shock')).toBeTruthy();
  });

  test('says so when the model has no saved scenarios', async () => {
    getSimulatorSettings.mockResolvedValue({ data: published, error: null });
    getScenarios.mockResolvedValue({ data: [], error: null });
    render(<PublishedSimulatorSection modelId="m1" model={model} />);
    expect(await screen.findByText(/No saved scenarios yet/)).toBeTruthy();
  });

  test('publishing includes the cases the owner ticked', async () => {
    getSimulatorSettings.mockResolvedValue({ data: published, error: null });
    getScenarios.mockResolvedValue({ data: scenarios, error: null });
    saveSimulatorSettings.mockResolvedValue({ data: published, error: null });
    render(<PublishedSimulatorSection modelId="m1" model={model} />);
    await screen.findByText('High demand');
    fireEvent.click(screen.getByText('High demand').closest('label').querySelector('input'));
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(saveSimulatorSettings).toHaveBeenCalled());
    expect(saveSimulatorSettings.mock.calls[0][1].exposedScenarios).toEqual(['sc1']);
  });

  // A case that sets a parameter the owner did not expose changes the
  // results in a way the visitor cannot see or explain. The owner is
  // told, with a one-click fix.
  test('flags a case that sets a parameter which is not exposed', async () => {
    getSimulatorSettings.mockResolvedValue({ data: published, error: null });
    getScenarios.mockResolvedValue({ data: scenarios, error: null });
    render(<PublishedSimulatorSection modelId="m1" model={model} />);
    await screen.findByText('High demand');
    // The published simulator exposes c1 only, so 'Policy shock' — which
    // sets c2 — is flagged.
    expect(screen.getByText(/Sets Efficiency/)).toBeTruthy();
    expect(screen.queryByText(/Sets Base rate/)).toBeNull();
  });

  test('one click exposes the parameter a case needs', async () => {
    getSimulatorSettings.mockResolvedValue({ data: published, error: null });
    getScenarios.mockResolvedValue({ data: scenarios, error: null });
    saveSimulatorSettings.mockResolvedValue({ data: published, error: null });
    render(<PublishedSimulatorSection modelId="m1" model={model} />);
    await screen.findByText('High demand');
    fireEvent.click(screen.getByText('Expose it'));
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(saveSimulatorSettings).toHaveBeenCalled());
    expect(saveSimulatorSettings.mock.calls[0][1].exposedParams).toContain('c2');
  });

  // A published case is drawn as a line on every chart, and the line
  // styles run out at six. Past that, two cases would be drawn with the
  // SAME dash and opacity — the reader could not tell them apart, and
  // nothing would say so. So the seventh is refused, where the owner
  // can see why.
  test('refuses a seventh case, and says why', async () => {
    const many = Array.from({ length: 8 }, (_, i) => ({
      id: `sc${i}`, name: `Case ${i}`, description: '', overrides: { c1: i + 1 },
    }));
    getSimulatorSettings.mockResolvedValue({
      data: { ...published, exposed_scenarios: many.slice(0, 6).map(c => c.id) },
      error: null,
    });
    getScenarios.mockResolvedValue({ data: many, error: null });
    render(<PublishedSimulatorSection modelId="m1" model={model} />);
    await screen.findByText('Case 0');
    // The seventh is disabled, and the reason is on the panel.
    const seventh = screen.getByText('Case 6').closest('label').querySelector('input');
    expect(seventh.disabled).toBe(true);
    expect(screen.getByText(/Up to 6 cases can be compared at once/)).toBeTruthy();
  });
});

// A model with blocking validation errors cannot run. Publishing one
// would put a raw engine error in front of a client — the simulator
// would load, and then fail.
describe('PublishedSimulatorSection — a model that cannot run', () => {  const brokenModel = {
    ...model,
    flows: [{ id: 'f1', name: 'Build rate', units: 'GW/yr', equation: 'Nonexistent' }],
  };

  test('refuses to publish a model with validation errors, and says why', async () => {
    getSimulatorSettings.mockResolvedValue({ data: null, error: null });
    render(<PublishedSimulatorSection modelId="m1" model={brokenModel} />);
    expect(await screen.findByText(/cannot run yet/i)).toBeTruthy();
    fireEvent.click(screen.getByText('Publish simulator'));
    expect(saveSimulatorSettings).not.toHaveBeenCalled();
  });

  test('warns when an already-published model has since broken', async () => {
    getSimulatorSettings.mockResolvedValue({ data: published, error: null });
    render(<PublishedSimulatorSection modelId="m1" model={brokenModel} />);
    expect(await screen.findByText(/published simulator will not run/i)).toBeTruthy();
  });
});


// The draft follows what was SAVED once a simulator exists — including an
// empty list, which is how an owner publishes a read-only simulator.
describe('PublishedSimulatorSection — the saved selection is respected', () => {
  test('a read-only simulator (no parameters) stays read-only on a reopen', async () => {
    getSimulatorSettings.mockResolvedValue({ data: { ...published, exposed_params: [] }, error: null });
    saveSimulatorSettings.mockResolvedValue({ data: published, error: null });
    render(<PublishedSimulatorSection modelId="m1" model={model} />);
    await screen.findByText('Base rate');
    expect(screen.getByText('Base rate').closest('label').querySelector('input').checked).toBe(false);
    expect(screen.getByText('Efficiency').closest('label').querySelector('input').checked).toBe(false);
    // Changing only the title must not expose every parameter.
    fireEvent.change(screen.getByPlaceholderText('Energy pathways'), { target: { value: 'New title' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(saveSimulatorSettings).toHaveBeenCalled());
    expect(saveSimulatorSettings.mock.calls[0][1].exposedParams).toEqual([]);
  });

  test('a simulator with nothing exposed offers the Run settings in one click', async () => {
    getSimulatorSettings.mockResolvedValue({
      data: { ...published, exposed_params: [], exposed_outputs: [] }, error: null,
    });
    render(<PublishedSimulatorSection modelId="m1" model={model} />);
    fireEvent.click(await screen.findByText(/use your Run settings/));
    expect(screen.getByText('Base rate').closest('label').querySelector('input').checked).toBe(true);
    expect(screen.getAllByText('Capacity')[0].closest('label').querySelector('input').checked).toBe(true);
  });

  // A model change — the Public/Private toggle on this same tab, an
  // autosave — used to re-fetch the settings and reset the draft.
  test('an unsaved selection survives a change to the model', async () => {
    getSimulatorSettings.mockResolvedValue({ data: published, error: null });
    const { rerender } = render(<PublishedSimulatorSection modelId="m1" model={model} />);
    await screen.findByText('Efficiency');
    fireEvent.click(screen.getByText('Efficiency').closest('label').querySelector('input'));
    rerender(<PublishedSimulatorSection modelId="m1" model={{ ...model, is_public: true }} />);
    await act(async () => { await Promise.resolve(); });
    expect(getSimulatorSettings).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Efficiency').closest('label').querySelector('input').checked).toBe(true);
  });

  test('the cases survive publishing, so the next Save keeps them', async () => {
    getSimulatorSettings.mockResolvedValue({ data: null, error: null });
    getScenarios.mockResolvedValue({ data: [{ id: 'sc1', name: 'High demand', overrides: { c1: 3 } }], error: null });
    saveSimulatorSettings.mockImplementation(async (_id, st) => ({
      data: { ...published, exposed_scenarios: st.exposedScenarios }, error: null,
    }));
    render(<PublishedSimulatorSection modelId="m1" model={model} />);
    fireEvent.click((await screen.findByText('High demand')).closest('label').querySelector('input'));
    fireEvent.click(screen.getByText('Publish simulator'));
    fireEvent.click(await screen.findByText('Save'));
    await waitFor(() => expect(saveSimulatorSettings).toHaveBeenCalledTimes(2));
    expect(saveSimulatorSettings.mock.calls[1][1].exposedScenarios).toEqual(['sc1']);
  });
});

describe('PublishedSimulatorSection — a deleted scenario', () => {
  const cases = Array.from({ length: 6 }, (_, i) => ({ id: `sc${i}`, name: `Case ${i}`, overrides: { c1: i } }));

  test('does not use up one of the six slots', async () => {
    getSimulatorSettings.mockResolvedValue({
      data: { ...published, exposed_scenarios: ['gone', 'sc0', 'sc1', 'sc2', 'sc3', 'sc4'] }, error: null,
    });
    getScenarios.mockResolvedValue({ data: cases, error: null });
    render(<PublishedSimulatorSection modelId="m1" model={model} />);
    await screen.findByText('Case 5');
    expect(screen.getByText('Case 5').closest('label').querySelector('input').disabled).toBe(false);
  });

  test('is dropped from the saved list — once the scenarios have loaded', async () => {
    getSimulatorSettings.mockResolvedValue({
      data: { ...published, exposed_scenarios: ['gone', 'sc0'] }, error: null,
    });
    getScenarios.mockResolvedValue({ data: cases, error: null });
    saveSimulatorSettings.mockResolvedValue({ data: published, error: null });
    render(<PublishedSimulatorSection modelId="m1" model={model} />);
    await screen.findByText('Case 0');
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(saveSimulatorSettings).toHaveBeenCalled());
    expect(saveSimulatorSettings.mock.calls[0][1].exposedScenarios).toEqual(['sc0']);
  });

  test('a failed scenario load does not unpublish the cases', async () => {
    getSimulatorSettings.mockResolvedValue({
      data: { ...published, exposed_scenarios: ['sc0'] }, error: null,
    });
    getScenarios.mockResolvedValue({ data: null, error: { message: 'offline' } });
    saveSimulatorSettings.mockResolvedValue({ data: published, error: null });
    render(<PublishedSimulatorSection modelId="m1" model={model} />);
    fireEvent.click(await screen.findByText('Save'));
    await waitFor(() => expect(saveSimulatorSettings).toHaveBeenCalled());
    expect(saveSimulatorSettings.mock.calls[0][1].exposedScenarios).toEqual(['sc0']);
  });
});

// Publishing is the owner's call; an editor collaborator's controls would
// only fail, and the owner's settings row is not readable to them.
describe('PublishedSimulatorSection — not the owner', () => {
  test('says only the owner can publish, and shows a live simulator\u2019s link', async () => {
    getPublishedSimulator.mockResolvedValue({ data: { modelId: 'm1' }, error: null });
    render(<PublishedSimulatorSection modelId="m1" model={model} isOwner={false} />);
    expect(screen.getByText(/Only the model.s owner can publish/)).toBeTruthy();
    expect(await screen.findByText('https://loop.test/s/m1')).toBeTruthy();
    expect(screen.queryByText('Publish simulator')).toBeNull();
    expect(getSimulatorSettings).not.toHaveBeenCalled();
  });

  test('says when it is not published', async () => {
    getPublishedSimulator.mockResolvedValue({ data: null, error: null });
    render(<PublishedSimulatorSection modelId="m1" model={model} isOwner={false} />);
    expect(await screen.findByText('Not published.')).toBeTruthy();
  });
});

// Migration 014: the owner chooses whether to share the evidence, and
// whether visitors may download the documentation. Migration 017: the
// notes a visitor reads are written here, separately from the Overview.
describe('PublishedSimulatorSection — also share', () => {
  test('the notes are empty, the evidence off and the downloads on, before the first publish', async () => {
    getSimulatorSettings.mockResolvedValue({ data: null, error: null });
    render(<PublishedSimulatorSection modelId="m1" model={model} />);
    expect((await screen.findByLabelText('About this model')).value).toBe('');
    expect(screen.getByLabelText(/Evidence and assumptions/).checked).toBe(false);
    expect(screen.getByLabelText(/Offer downloads/).checked).toBe(true);
  });

  test('the Overview notes are never offered, and publishing sends what the owner wrote', async () => {
    getSimulatorSettings.mockResolvedValue({ data: null, error: null });
    saveSimulatorSettings.mockResolvedValue({ data: { ...published, public_notes: 'For the 2027 review.' }, error: null });
    render(<PublishedSimulatorSection modelId="m1" model={{ ...model, notes: 'Modeller working notes.' }} />);
    fireEvent.change(await screen.findByLabelText('About this model'), { target: { value: 'For the 2027 review.' } });
    // The "Before you publish" list says the Overview notes stay private.
    expect(screen.getByText(/Your Overview notes, evidence, assumptions and model tests are not sent/)).toBeTruthy();
    fireEvent.click(screen.getByText('Publish simulator'));
    await waitFor(() => expect(saveSimulatorSettings).toHaveBeenCalled());
    const [, settings] = saveSimulatorSettings.mock.calls[0];
    expect(settings).toMatchObject({ publicNotes: 'For the 2027 review.', includeEvidence: false, offerDownloads: true });
  });

  test('ticking the evidence warns what becomes readable', async () => {
    getSimulatorSettings.mockResolvedValue({ data: null, error: null });
    render(<PublishedSimulatorSection modelId="m1" model={model} />);
    fireEvent.click(await screen.findByLabelText(/Evidence and assumptions/));
    expect(screen.getByText(/Sources, contested assumptions and confidence levels become readable/)).toBeTruthy();
  });

  test('a reopen shows what was saved, and Save keeps it', async () => {
    getSimulatorSettings.mockResolvedValue({
      data: { ...published, public_notes: 'For the 2027 review.', include_evidence: true, offer_downloads: false },
      error: null,
    });
    saveSimulatorSettings.mockResolvedValue({ data: published, error: null });
    render(<PublishedSimulatorSection modelId="m1" model={model} />);
    expect((await screen.findByLabelText('About this model')).value).toBe('For the 2027 review.');
    expect(screen.getByLabelText(/Evidence and assumptions/).checked).toBe(true);
    expect(screen.getByLabelText(/Offer downloads/).checked).toBe(false);
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(saveSimulatorSettings).toHaveBeenCalled());
    expect(saveSimulatorSettings.mock.calls[0][1]).toMatchObject({ publicNotes: 'For the 2027 review.', includeEvidence: true, offerDownloads: false });
  });
});

// The visitor's notes are published as written. Text with evidence headings
// (say, a register pasted in) is shown to visitors even with evidence off —
// so the panel says so, from the text the owner has written.
describe('PublishedSimulatorSection — evidence inside the notes', () => {
  const registerNotes = '# Evidence and assumptions register\n\nEvery number is backed.\n\n## Evidence\n\n| ev1 | Ofgem |\n\n## Assumptions\n\n## Basis of every element';

  test('finds headings that name evidence or assumptions, and ignores prose', () => {
    expect(notesHeadingsMentioningEvidence(registerNotes)).toEqual(['Evidence and assumptions register', 'Evidence', 'Assumptions']);
    expect(notesHeadingsMentioningEvidence('## Purpose\nThe evidence suggests prices will rise.')).toEqual([]);
    expect(notesHeadingsMentioningEvidence('')).toEqual([]);
    expect(notesHeadingsMentioningEvidence('#Evidence without a space is not a heading')).toEqual([]);
  });

  test('visitor text with an evidence register warns with evidence off, and not with it on', async () => {
    getSimulatorSettings.mockResolvedValue({ data: null, error: null });
    render(<PublishedSimulatorSection modelId="m1" model={model} />);
    fireEvent.change(await screen.findByLabelText('About this model'), { target: { value: registerNotes } });
    expect(screen.getByText(/This text contains evidence/)).toBeTruthy();
    expect(screen.getByText(/“Evidence and assumptions register”/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/Evidence and assumptions/));
    expect(screen.queryByText(/This text contains evidence/)).toBeNull();
  });

  test('ordinary text gets no such warning', async () => {
    getSimulatorSettings.mockResolvedValue({ data: null, error: null });
    render(<PublishedSimulatorSection modelId="m1" model={model} />);
    fireEvent.change(await screen.findByLabelText('About this model'), { target: { value: '## Purpose\nBuilt for the 2027 review.' } });
    expect(screen.queryByText(/This text contains evidence/)).toBeNull();
  });
});
