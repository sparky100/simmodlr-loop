// The published simulator's public address and embed snippet
// (src/db/publishedSimulators.js).
import { describe, test, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { validateModel } from '../../src/engine/validator.js';
import { referenceModels } from '../../src/data/referenceModels.js';
import { simulatorUrl, simulatorEmbedSnippet } from '../../src/db/publishedSimulators.js';

describe('simulatorUrl', () => {
  test('is the /s/{id} path on the given origin', () => {
    expect(simulatorUrl('m1', 'https://loop.example.com')).toBe('https://loop.example.com/s/m1');
  });

  test('uses the current origin when none is given', () => {
    expect(simulatorUrl('m1')).toMatch(/\/s\/m1$/);
  });
});

describe('simulatorEmbedSnippet', () => {
  test('is an iframe pointing at the simulator', () => {
    const snippet = simulatorEmbedSnippet('m1', 'https://loop.example.com');
    expect(snippet).toContain('src="https://loop.example.com/s/m1"');
    expect(snippet.startsWith('<iframe')).toBe(true);
    expect(snippet.endsWith('</iframe>')).toBe(true);
  });

  // An iframe, not a script tag: the simulator is a full page with its
  // own styles, and a script embed would have to inject them into the
  // host's DOM — which is how a third-party widget ends up breaking the
  // site it is embedded in. The iframe also means the host page cannot
  // see anything inside it.
  test('is an iframe rather than a script embed', () => {
    expect(simulatorEmbedSnippet('m1', 'https://x.test')).not.toContain('<script');
  });

  test('takes a size, and lazy-loads', () => {
    const snippet = simulatorEmbedSnippet('m1', 'https://x.test', { width: '640px', height: 480 });
    expect(snippet).toContain('width="640px"');
    expect(snippet).toContain('height="480"');
    expect(snippet).toContain('loading="lazy"');
  });
});

// ── The owner's settings: read and write the same columns ────────────────
// The save used to read back every column BUT exposed_scenarios, so the
// panel rebuilt its draft after publishing with no cases, and the next
// Save wrote the empty list back — silently unpublishing every case.
describe('saveSimulatorSettings', () => {
  test('reads back the published cases with the rest of the settings', async () => {
    vi.resetModules();
    const select = vi.fn(() => ({ single: async () => ({ data: { model_id: 'm1', exposed_scenarios: ['sc1'] }, error: null }) }));
    const upsert = vi.fn(() => ({ select }));
    vi.doMock('../../src/db/supabase.js', () => ({ supabase: { from: () => ({ upsert }) } }));
    const { saveSimulatorSettings } = await import('../../src/db/publishedSimulators.js');

    const { data } = await saveSimulatorSettings('m1', { exposedScenarios: ['sc1'] });

    expect(upsert.mock.calls[0][0].exposed_scenarios).toEqual(['sc1']);
    expect(select.mock.calls[0][0]).toContain('exposed_scenarios');
    expect(data.exposed_scenarios).toEqual(['sc1']);
    vi.doUnmock('../../src/db/supabase.js');
  });
});

// ── The public payload (migration 013) ────────────────────────────────────
// The SQL cannot run here (the suite has no Postgres), so this pins the
// list of model_json keys the public function copies: everything the
// engine and the validator read is on it, and the owner's private working
// material is not.
describe('get_published_simulator payload (013)', () => {
  const sql = readFileSync(resolve(__dirname, '../../supabase/migrations/013_published_payload.sql'), 'utf8');
  const list = sql.match(/where kv\.key in \(([^)]*)\)/);
  const keys = new Set([...(list ? list[1] : '').matchAll(/'([^']+)'/g)].map(m => m[1]));

  test('copies what the simulator needs to run', () => {
    for (const k of ['stocks', 'flows', 'auxiliaries', 'constants', 'tableFunctions', 'subscriptRanges', 'experimentDefaults', 'goals', 'subModels']) {
      expect(keys.has(k), k).toBe(true);
    }
  });

  test('leaves the owner’s notes, evidence, tests and layout private', () => {
    for (const k of ['notes', 'evidence', 'assumptions', 'backingLinks', 'tests', 'loopNames', 'graph', 'annotations', 'referenceModes', 'causalLinks']) {
      expect(keys.has(k), k).toBe(false);
    }
  });

  test('a model stripped to those keys still validates and runs', () => {
    for (const full of referenceModels) {
      const stripped = Object.fromEntries(Object.entries(full).filter(([k]) => keys.has(k)));
      // A data series is the one kind of evidence the page always receives
      // (022): DATA() reads it, so it is run, not shown.
      const series = (full.evidence || []).filter(e => e.seriesName)
        .map(e => ({ id: e.id, type: 'data', seriesName: e.seriesName, unit: e.unit, between: e.between, dataPoints: e.dataPoints }));
      if (series.length) stripped.evidence = series;
      expect(validateModel(stripped).errors, full.name).toEqual([]);
    }
  });

  test('tells the page whether the model is public', () => {
    expect(sql).toMatch(/'is_public'/);
  });
});

// ── What the owner may also share (migration 014) ─────────────────────────
describe('get_published_simulator payload (017)', () => {
  const sql = readFileSync(resolve(__dirname, '../../supabase/migrations/017_published_public_notes.sql'), 'utf8');
  const always = sql.match(/where kv\.key in \(([^)]*)\)/);
  const alwaysKeys = new Set([...(always ? always[1] : '').matchAll(/'([^']+)'/g)].map(m => m[1]));
  const keysAfter = (flag) => {
    const m = sql.match(new RegExp(`s\\.${flag} and kv\\.key (?:= '([^']+)'|in \\(([^)]*)\\))`));
    return new Set(m ? (m[1] ? [m[1]] : [...m[2].matchAll(/'([^']+)'/g)].map(x => x[1])) : []);
  };

  test('sends every model key 013 sends, and the causal links (016)', () => {
    const sql013 = readFileSync(resolve(__dirname, '../../supabase/migrations/013_published_payload.sql'), 'utf8');
    const keys013 = [...sql013.match(/where kv\.key in \(([^)]*)\)/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
    for (const k of [...keys013, 'causalLinks']) expect(alwaysKeys.has(k), k).toBe(true);
  });

  test('the Overview notes are never sent; the visitor text is a top-level field', () => {
    expect(alwaysKeys.has('notes')).toBe(false);
    expect(sql).not.toMatch(/kv\.key = 'notes'/);
    expect(sql).not.toMatch(/s\.include_notes/);
    expect(sql).toMatch(/'publicNotes', nullif\(s\.public_notes, ''\)/);
  });

  test('the evidence, what it backs, and the causal links only when the owner shares them', () => {
    expect([...keysAfter('include_evidence')].sort()).toEqual(['assumptions', 'backingLinks', 'evidence']);
    for (const k of ['evidence', 'assumptions', 'backingLinks']) expect(alwaysKeys.has(k), k).toBe(false);
  });

  test('never the tests, loop names or layout', () => {
    for (const k of ['tests', 'loopNames', 'graph', 'annotations']) {
      expect(sql.includes(`'${k}'`), k).toBe(false);
    }
  });

  test('evidence goes without its data series, with the count instead', () => {
    expect(sql).toMatch(/ev - 'dataPoints'/);
    expect(sql).toMatch(/'dataPointCount'/);
  });

  test('tells the page what was shared, and whether to offer downloads', () => {
    for (const k of ['publicNotes', 'includesEvidence', 'offerDownloads']) expect(sql).toContain(`'${k}'`);
  });
});

describe('saveSimulatorSettings — what is also shared', () => {
  test('writes and reads back the three choices, with their defaults', async () => {
    vi.resetModules();
    const select = vi.fn(() => ({ single: async () => ({ data: {}, error: null }) }));
    const upsert = vi.fn(() => ({ select }));
    vi.doMock('../../src/db/supabase.js', () => ({ supabase: { from: () => ({ upsert }) } }));
    const { saveSimulatorSettings } = await import('../../src/db/publishedSimulators.js');

    await saveSimulatorSettings('m1', {});
    expect(upsert.mock.calls[0][0]).toMatchObject({ public_notes: '', include_evidence: false, offer_downloads: true });
    await saveSimulatorSettings('m1', { publicNotes: 'For the client.', includeEvidence: true, offerDownloads: false });
    expect(upsert.mock.calls[1][0]).toMatchObject({ public_notes: 'For the client.', include_evidence: true, offer_downloads: false });
    for (const col of ['public_notes', 'include_evidence', 'offer_downloads']) expect(select.mock.calls[0][0]).toContain(col);
    vi.doUnmock('../../src/db/supabase.js');
  });
});

describe('get_published_simulator payload (018)', () => {
  const sql = readFileSync(resolve(__dirname, '../../supabase/migrations/018_published_headline_outputs.sql'), 'utf8');

  test('adds the headline column, defaulting to no headlines', () => {
    expect(sql).toMatch(/add column if not exists headline_outputs jsonb not null default '\[\]'::jsonb/);
  });

  test('sends the headlines as a top-level field, and keeps the 017 gating', () => {
    expect(sql).toMatch(/'headlineOutputs', s\.headline_outputs/);
    expect(sql).not.toMatch(/kv\.key = 'notes'/);
    expect(sql).toMatch(/s\.include_evidence and kv\.key in \('evidence', 'assumptions', 'backingLinks'\)/);
  });
});

describe('saveSimulatorSettings — headline numbers', () => {
  test('writes the picked headlines, and none by default', async () => {
    vi.resetModules();
    const select = vi.fn(() => ({ single: async () => ({ data: {}, error: null }) }));
    const upsert = vi.fn(() => ({ select }));
    vi.doMock('../../src/db/supabase.js', () => ({ supabase: { from: () => ({ upsert }) } }));
    const { saveSimulatorSettings } = await import('../../src/db/publishedSimulators.js');

    await saveSimulatorSettings('m1', {});
    expect(upsert.mock.calls[0][0]).toMatchObject({ headline_outputs: [] });
    await saveSimulatorSettings('m1', { headlineOutputs: ['cash', 'accounts'] });
    expect(upsert.mock.calls[1][0]).toMatchObject({ headline_outputs: ['cash', 'accounts'] });
    expect(select.mock.calls[0][0]).toContain('headline_outputs');
    vi.doUnmock('../../src/db/supabase.js');
  });
});

// ── Imported data series reach the page (migration 022, ADR-047) ─────────────
describe('get_published_simulator payload (022)', () => {
  const sql = readFileSync(resolve(__dirname, '../../supabase/migrations/022_published_data_series.sql'), 'utf8');
  const sql019 = readFileSync(resolve(__dirname, '../../supabase/migrations/019_published_precomputed_results.sql'), 'utf8');
  const alwaysKeys = sql => new Set([...(sql.match(/where kv\.key in \(([^)]*)\)/)?.[1] ?? '').matchAll(/'([^']+)'/g)].map(m => m[1]));

  test('sends every key 019 sends, and still never the notes, tests, loop names or layout', () => {
    for (const k of alwaysKeys(sql019)) expect(alwaysKeys(sql).has(k), k).toBe(true);
    for (const k of ['notes', 'tests', 'loopNames', 'graph', 'annotations', 'evidence', 'assumptions', 'backingLinks']) expect(alwaysKeys(sql).has(k), k).toBe(false);
  });

  test('a series always sends its numbers; without "include evidence" it sends nothing that names or sources it', () => {
    expect(sql).toMatch(/nullif\(ev ->> 'seriesName', ''\) is not null/);
    const stripped = sql.slice(sql.indexOf("jsonb_strip_nulls(jsonb_build_object("), sql.indexOf(")) end"));
    for (const k of ['id', 'type', 'seriesName', 'unit', 'between', 'asOf', 'expectedUpdate', 'dataPoints']) expect(stripped, k).toContain(`'${k}'`);
    for (const k of ['name', 'description', 'source', 'import', 'strength', 'dateCaptured']) expect(stripped, k).not.toContain(`'${k}'`);
  });

  test('other evidence is still sent only when shared, and without its data points', () => {
    expect(sql).toMatch(/s\.include_evidence and kv\.key in \('evidence', 'assumptions', 'backingLinks'\)/);
    expect(sql).toMatch(/\(ev - 'dataPoints'\)/);
    expect(sql).toMatch(/where s\.include_evidence or nullif\(ev ->> 'seriesName', ''\) is not null/);
  });

  test('keeps the rest of the 019 payload', () => {
    for (const f of ["'resultsFingerprint'", "'includesEvidence'", "'offerDownloads'", "'headlineOutputs'", "'publicNotes'", "'exposedScenarios'"]) expect(sql, f).toContain(f);
  });
});

// ── Unpublishing removes the stored results from the public bucket ───────
describe('stored results are removed when a simulator goes away', () => {
  function fakeStorage(tree) {
    const removed = [];
    const storage = { from: () => ({
      list: async (path) => ({ data: (tree[path] || []).map(name => ({ name })), error: null }),
      remove: async (paths) => { removed.push(...paths); return { error: null }; },
    }) };
    return { storage, removed };
  }

  test('deletePrecomputedResults removes every file under every fingerprint of the model', async () => {
    vi.resetModules();
    const { storage, removed } = fakeStorage({ m1: ['fpA', 'fpB'], 'm1/fpA': ['baseline.json.gz', 'c1.json.gz'], 'm1/fpB': ['baseline.json.gz'] });
    vi.doMock('../../src/db/supabase.js', () => ({ supabase: { storage } }));
    const { deletePrecomputedResults } = await import('../../src/db/publishedSimulators.js');
    expect((await deletePrecomputedResults('m1')).error).toBeNull();
    expect(removed.sort()).toEqual(['m1/fpA/baseline.json.gz', 'm1/fpA/c1.json.gz', 'm1/fpB/baseline.json.gz']);
  });

  test('unpublishing removes the files before the row, and keeps the row if the files cannot go', async () => {
    vi.resetModules();
    const order = [];
    const storage = { from: () => ({ list: async () => ({ data: [{ name: 'fp' }], error: null }), remove: async () => { order.push('files'); return { error: { message: 'storage down' } }; } }) };
    const eq = vi.fn(async () => { order.push('row'); return { error: null }; });
    vi.doMock('../../src/db/supabase.js', () => ({ supabase: { storage, from: () => ({ delete: () => ({ eq }) }) } }));
    const { deleteSimulatorSettings } = await import('../../src/db/publishedSimulators.js');
    const res = await deleteSimulatorSettings('m1');
    expect(res.error.message).toBe('storage down');
    expect(order).toEqual(['files']);
  });

  test('switching a simulator off removes its stored results and clears the fingerprint', async () => {
    vi.resetModules();
    const { storage, removed } = fakeStorage({ m1: ['fp'], 'm1/fp': ['baseline.json.gz'] });
    const update = vi.fn(() => ({ eq: async () => ({ error: null }) }));
    const select = () => ({ single: async () => ({ data: { model_id: 'm1', enabled: false }, error: null }) });
    vi.doMock('../../src/db/supabase.js', () => ({ supabase: { storage, from: () => ({ upsert: () => ({ select }), update }) } }));
    const { saveSimulatorSettings } = await import('../../src/db/publishedSimulators.js');
    const { error } = await saveSimulatorSettings('m1', { enabled: false });
    expect(error).toBeNull();
    expect(removed).toEqual(['m1/fp/baseline.json.gz']);
    expect(update).toHaveBeenCalledWith({ results_fingerprint: null });
  });

  test('switching on or saving an enabled simulator leaves stored results alone', async () => {
    vi.resetModules();
    const { storage, removed } = fakeStorage({ m1: ['fp'], 'm1/fp': ['baseline.json.gz'] });
    const select = () => ({ single: async () => ({ data: { model_id: 'm1', enabled: true }, error: null }) });
    vi.doMock('../../src/db/supabase.js', () => ({ supabase: { storage, from: () => ({ upsert: () => ({ select }) }) } }));
    const { saveSimulatorSettings } = await import('../../src/db/publishedSimulators.js');
    await saveSimulatorSettings('m1', { enabled: true });
    expect(removed).toEqual([]);
  });
});
