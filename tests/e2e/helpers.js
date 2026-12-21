// Network-level Supabase stand-in for the browser e2e suite.
//
// Every request to the dummy Supabase host is answered here. Public
// simulator tests only need the get_published_simulator RPC; the engine then
// runs in the browser's real Web Worker.

export const SIMULATOR_PAYLOAD = {
  modelId: 'm-e2e',
  title: 'Pathways simulator',
  description: 'Try the build rate.',
  publicNotes: 'A worked example for the browser smoke suite.',
  exposedParams: ['c1'],
  exposedOutputs: ['s1'],
  headlineOutputs: ['s1'],
  resultsFingerprint: null,
  includesEvidence: false,
  offerDownloads: false,
  exposedScenarios: [
    { id: 'sc1', name: 'High demand', description: 'Doubles the build rate', overrides: { c1: 4 } },
  ],
  model: {
    id: 'm-e2e',
    name: 'Energy pathways',
    description: 'A model',
    is_public: true,
    model_json: {
      stocks: [
        { id: 's1', name: 'Capacity', units: 'GW', initialEquation: '10' },
      ],
      flows: [
        { id: 'f1', name: 'Build', units: 'GW/year', equation: '"Build rate"', sourceStockId: null, destStockId: 's1' },
      ],
      auxiliaries: [],
      constants: [
        { id: 'c1', name: 'Build rate', units: 'GW/year', value: 2 },
      ],
      tableFunctions: [],
      subscriptRanges: [],
      subModels: [],
      sectors: [],
      causalLinks: [],
      goals: [
        { id: 'g1', label: 'Capacity above 20', variableId: 's1', metric: 'stock final value', operator: '>', target: 20 },
      ],
      experimentDefaults: {
        startTime: 0,
        stopTime: 10,
        dt: 0.25,
        integrationMethod: 'euler',
        timeUnit: 'year',
        outputVariables: ['s1'],
      },
    },
  },
};

export async function mockSupabase(page, { simulator = SIMULATOR_PAYLOAD } = {}) {
  await page.route('**://mock.supabase.local/**', async route => {
    const request = route.request();
    const url = new URL(request.url());

    if (url.pathname.endsWith('/rest/v1/rpc/get_published_simulator')) {
      const body = request.postDataJSON ? request.postDataJSON() : {};
      const requestedId = body?.p_model_id;
      const data = requestedId === simulator?.modelId ? simulator : null;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify(data),
      });
    }

    if (url.pathname.startsWith('/auth/v1/')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify({}),
      });
    }

    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify([]),
    });
  });
}
