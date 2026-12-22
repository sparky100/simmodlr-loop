import { describe, test, expect, vi, beforeEach } from 'vitest';

// Mock the Supabase client
vi.mock('../../src/db/supabase.js', () => ({
  supabase: {
    from: vi.fn(() => ({
      select: vi.fn().mockReturnThis(),
      insert: vi.fn().mockReturnThis(),
      update: vi.fn().mockReturnThis(),
      delete: vi.fn().mockReturnThis(),
      upsert: vi.fn().mockResolvedValue({ error: null }),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      range: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: null, error: null }),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    })),
    rpc: vi.fn().mockResolvedValue({ error: null }),
  },
}));

import {
  getModels, getModelJsons, createModel, getRuns, getModelVersions, createModelVersion, duplicateModel, getSharedModels,
  getPublicModels, getCollaboratedModelIds,
  getCollaborators, inviteCollaborator, getPlatformConfig, setPlatformConfig, logAdminAction,
  updateModel, updateModelField, SD_VERSION_CONFLICT, SD_UPDATE_DENIED, SD_MODEL_UNAVAILABLE, getProfile,
  searchRuns, getLatestInterviewSession, markInterviewSessionFormalised,
} from '../../src/db/models.js';
import { supabase } from '../../src/db/supabase.js';

describe('DB layer', () => {
  beforeEach(() => vi.clearAllMocks());

  test('getLatestInterviewSession reads the latest session for a model', async () => {
    const mockChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: { id: 's1', formalised_at: null }, error: null }),
    };
    supabase.from.mockReturnValue(mockChain);
    const { data } = await getLatestInterviewSession('m1');
    expect(supabase.from).toHaveBeenCalledWith('sd_interview_sessions');
    expect(mockChain.select).toHaveBeenCalledWith('*');
    expect(mockChain.eq).toHaveBeenCalledWith('model_id', 'm1');
    expect(mockChain.order).toHaveBeenCalledWith('updated_at', { ascending: false });
    expect(mockChain.limit).toHaveBeenCalledWith(1);
    expect(data).toEqual({ id: 's1', formalised_at: null });
  });

  test('markInterviewSessionFormalised updates formalised_at on the session', async () => {
    const mockChain = {
      update: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: { id: 's1' }, error: null }),
    };
    supabase.from.mockReturnValue(mockChain);
    await markInterviewSessionFormalised('s1');
    expect(supabase.from).toHaveBeenCalledWith('sd_interview_sessions');
    expect(mockChain.update.mock.calls[0][0]).toMatchObject({ formalised_at: expect.any(String) });
    expect(mockChain.eq).toHaveBeenCalledWith('id', 's1');
  });

  test('getModels calls from sd_models with correct filter and order', async () => {
    const mockChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    supabase.from.mockReturnValue(mockChain);
    await getModels('user-123');
    expect(supabase.from).toHaveBeenCalledWith('sd_models');
    expect(mockChain.eq).toHaveBeenCalledWith('user_id', 'user-123');
    expect(mockChain.order).toHaveBeenCalledWith('updated_at', { ascending: false });
    // The library list carries no model JSON (the largest models are ~1 MB).
    expect(mockChain.select.mock.calls[0][0]).not.toMatch(/model_json/);
  });

  test('getModelJsons fetches only the given models\' JSON', async () => {
    const mockChain = { select: vi.fn().mockReturnThis(), in: vi.fn().mockResolvedValue({ data: [], error: null }) };
    supabase.from.mockReturnValue(mockChain);
    await getModelJsons(['a', 'b']);
    expect(mockChain.select).toHaveBeenCalledWith('id, model_json, updated_at');
    expect(mockChain.in).toHaveBeenCalledWith('id', ['a', 'b']);
  });

  test('createModel inserts with correct empty model_json structure', async () => {
    const mockChain = {
      insert: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: { id: 'new-id' }, error: null }),
    };
    supabase.from.mockReturnValue(mockChain);
    await createModel('u1', 'Test', '');
    expect(supabase.from).toHaveBeenCalledWith('sd_models');
    const insertArg = mockChain.insert.mock.calls[0][0];
    expect(insertArg.model_json).toHaveProperty('stocks');
    expect(insertArg.model_json).toHaveProperty('flows');
    expect(insertArg.model_json).toHaveProperty('experimentDefaults');
    expect(insertArg.model_json.experimentDefaults).toHaveProperty('stopTime');
    expect(insertArg.model_json.experimentDefaults).toHaveProperty('integrationMethod');
  });

  test('getRuns does NOT select results or model_snapshot', async () => {
    const mockChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      range: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    supabase.from.mockReturnValue(mockChain);
    await getRuns('model-id');
    const selectArg = mockChain.select.mock.calls[0][0];
    expect(selectArg).not.toMatch(/\bresults\b/);
    expect(selectArg).not.toMatch(/model_snapshot/);
  });

  // The old query capped the history at 50 rows with nothing on screen
  // saying so. It now pages, and asks for the count on the same response
  // so the UI can say "50 of 212" rather than implying the list is whole.
  test('getRuns pages with a count, so a truncated history is visible', async () => {
    const mockChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      range: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    supabase.from.mockReturnValue(mockChain);
    await getRuns('model-id');
    expect(mockChain.select.mock.calls[0][1]).toEqual({ count: 'exact' });
    expect(mockChain.range).toHaveBeenCalledWith(0, 49);
  });

  test('getRuns pages from the requested offset', async () => {
    const mockChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      range: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    supabase.from.mockReturnValue(mockChain);
    await getRuns('model-id', { limit: 50, offset: 50 });
    expect(mockChain.range).toHaveBeenCalledWith(50, 99);
  });

  // PostgREST's `or()` filter uses commas and parentheses as its own
  // syntax. An unescaped comma in what the user typed would silently
  // change the filter's meaning — or break the request outright — rather
  // than search for what they typed.
  test('searchRuns strips characters that would break the or() filter syntax', async () => {
    const mockChain = {
      select: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      or: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    supabase.from.mockReturnValue(mockChain);
    await searchRuns({ query: 'high growth (case)' });
    const orArg = mockChain.or.mock.calls[0][0];
    // The whole filter is pinned, so any character from the user's text
    // that would change the filter's meaning shows up as a mismatch.
    // (The * around the text is the filter's own wildcard, which we add —
    // a user-supplied * is stripped. The comma separates our two
    // conditions; it is the filter's own syntax.)
    expect(orArg).toBe('run_label.ilike.*high growth case*,notes.ilike.*high growth case*');
  });

  test('searchRuns with no text does not apply an or() filter at all', async () => {
    const mockChain = {
      select: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue({ data: [], error: null }),
      or: vi.fn().mockReturnThis(),
    };
    supabase.from.mockReturnValue(mockChain);
    await searchRuns({});
    expect(mockChain.or).not.toHaveBeenCalled();
  });

  test('getModelVersions queries sd_model_versions filtered by model_id, newest first', async () => {
    const mockChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    supabase.from.mockReturnValue(mockChain);
    await getModelVersions('model-id');
    expect(supabase.from).toHaveBeenCalledWith('sd_model_versions');
    expect(mockChain.eq).toHaveBeenCalledWith('model_id', 'model-id');
    expect(mockChain.order).toHaveBeenCalledWith('created_at', { ascending: false });
  });

  describe('duplicateModel', () => {
    // Routes each table to its own chain so the scenario reads and writes can
    // be told apart from the model read and insert.
    function setup(scenarioRows, { failScenario = null } = {}) {
      const modelChain = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        insert: vi.fn().mockReturnThis(),
        single: vi.fn()
          .mockResolvedValueOnce({ data: { id: 'orig', name: 'Original', description: 'desc', model_json: { stocks: [] }, tags: ['a'], is_public: true, is_locked: true }, error: null })
          .mockResolvedValueOnce({ data: { id: 'new-id' }, error: null }),
      };
      const scenarioInserts = [];
      const scenarioChain = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockResolvedValue({ data: scenarioRows, error: null }),
        insert: vi.fn(row => { scenarioInserts.push(row); return scenarioChain; }),
        single: vi.fn(() => Promise.resolve(
          failScenario && scenarioInserts[scenarioInserts.length - 1].name === failScenario
            ? { data: null, error: { message: 'denied' } }
            : { data: { id: `sc-${scenarioInserts.length}` }, error: null })),
      };
      supabase.from.mockImplementation(table => (table === 'sd_scenarios' ? scenarioChain : modelChain));
      return { modelChain, scenarioChain, scenarioInserts };
    }

    test('inserts a private copy named "X (copy)" with the model JSON, description and tags', async () => {
      const { modelChain } = setup([]);
      const { data } = await duplicateModel('orig', 'user-1');
      expect(data).toEqual({ id: 'new-id' });
      // Not public, not locked: the copy leaves those at their column defaults.
      expect(modelChain.insert.mock.calls[0][0]).toEqual({ user_id: 'user-1', name: 'Original (copy)', description: 'desc', model_json: { stocks: [] }, tags: ['a'] });
    });

    test('copies saved scenarios onto the new model, in order, with new ids', async () => {
      const { scenarioChain, scenarioInserts } = setup([
        { id: 'sc-a', model_id: 'orig', name: 'High', overrides: { k: 2 }, description: 'big', proposal_status: null },
        { id: 'sc-b', model_id: 'orig', name: 'Low', overrides: { k: 1 }, description: null, proposal_status: null },
      ]);
      const res = await duplicateModel('orig', 'user-1');
      expect(scenarioChain.eq).toHaveBeenCalledWith('model_id', 'orig');
      expect(scenarioInserts).toEqual([
        { model_id: 'new-id', user_id: 'user-1', name: 'High', overrides: { k: 2 }, description: 'big' },
        { model_id: 'new-id', user_id: 'user-1', name: 'Low', overrides: { k: 1 }, description: '' },
      ]);
      expect(res.scenariosCopied).toBe(2);
      expect(res.scenariosFailed).toBe(0);
    });

    test('leaves proposals behind', async () => {
      const { scenarioInserts } = setup([
        { id: 'p1', name: 'Proposed', overrides: {}, proposal_status: 'open' },
        { id: 'p2', name: 'Adopted', overrides: {}, proposal_status: 'adopted' },
        { id: 's1', name: 'Real', overrides: {}, proposal_status: null },
      ]);
      const res = await duplicateModel('orig', 'user-1');
      expect(scenarioInserts.map(r => r.name)).toEqual(['Real']);
      expect(res.scenariosCopied).toBe(1);
    });

    test('keeps the model copy and counts the scenarios that failed', async () => {
      const { scenarioInserts } = setup([
        { id: 's1', name: 'Ok', overrides: {}, proposal_status: null },
        { id: 's2', name: 'Bad', overrides: {}, proposal_status: null },
      ], { failScenario: 'Bad' });
      const res = await duplicateModel('orig', 'user-1');
      expect(res.data).toEqual({ id: 'new-id' });
      expect(scenarioInserts).toHaveLength(2);
      expect(res.scenariosCopied).toBe(1);
      expect(res.scenariosFailed).toBe(1);
    });
  });

  test('getSharedModels excludes models owned by the requesting user (relies on RLS for the rest)', async () => {
    const mockChain = {
      select: vi.fn().mockReturnThis(),
      neq: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    supabase.from.mockReturnValue(mockChain);
    await getSharedModels('user-123');
    expect(supabase.from).toHaveBeenCalledWith('sd_models');
    expect(mockChain.neq).toHaveBeenCalledWith('user_id', 'user-123');
  });

  test('getPublicModels filters is_public true and excludes the caller own models', async () => {
    const mockChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      neq: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    supabase.from.mockReturnValue(mockChain);
    await getPublicModels('user-123');
    expect(supabase.from).toHaveBeenCalledWith('sd_models');
    expect(mockChain.eq).toHaveBeenCalledWith('is_public', true);
    expect(mockChain.neq).toHaveBeenCalledWith('user_id', 'user-123');
    expect(mockChain.order).toHaveBeenCalledWith('updated_at', { ascending: false });
  });

  test('getCollaboratedModelIds returns a de-duplicated list of model_ids', async () => {
    const mockChain = {
      select: vi.fn().mockResolvedValue({
        data: [{ model_id: 'a' }, { model_id: 'a' }, { model_id: 'b' }], error: null,
      }),
    };
    supabase.from.mockReturnValue(mockChain);
    const { data } = await getCollaboratedModelIds();
    expect(supabase.from).toHaveBeenCalledWith('sd_model_collaborators');
    expect(mockChain.select).toHaveBeenCalledWith('model_id');
    expect(data).toEqual(['a', 'b']);
  });

  test('getCollaborators queries sd_model_collaborators filtered by model_id', async () => {
    const mockChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    supabase.from.mockReturnValue(mockChain);
    await getCollaborators('model-id');
    expect(supabase.from).toHaveBeenCalledWith('sd_model_collaborators');
    expect(mockChain.eq).toHaveBeenCalledWith('model_id', 'model-id');
  });

  test('inviteCollaborator defaults role to viewer', async () => {
    const mockChain = {
      insert: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: { id: 'c1' }, error: null }),
    };
    supabase.from.mockReturnValue(mockChain);
    await inviteCollaborator('model-id', 'owner-id', 'colleague@example.com');
    const insertArg = mockChain.insert.mock.calls[0][0];
    expect(insertArg).toEqual({ model_id: 'model-id', invited_by: 'owner-id', invited_email: 'colleague@example.com', role: 'viewer' });
  });

  test('createModelVersion inserts model_json verbatim with the given label', async () => {
    const mockChain = {
      insert: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: { id: 'v1' }, error: null }),
    };
    supabase.from.mockReturnValue(mockChain);
    const snapshot = { stocks: [{ id: 's1' }] };
    await createModelVersion('model-id', 'user-id', 'Before restructure', snapshot);
    expect(supabase.from).toHaveBeenCalledWith('sd_model_versions');
    const insertArg = mockChain.insert.mock.calls[0][0];
    expect(insertArg).toEqual({ model_id: 'model-id', user_id: 'user-id', label: 'Before restructure', model_json: snapshot });
  });
});

describe('updateModel / updateModelField (optimistic concurrency, ADR-023)', () => {
  beforeEach(() => vi.clearAllMocks());

  test('adds an .eq("row_version", ...) filter when given an expected version', async () => {
    const mockChain = {
      update: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: { id: 'm1', row_version: 2 }, error: null }),
    };
    supabase.from.mockReturnValue(mockChain);
    await updateModel('m1', { name: 'New name' }, 1);
    expect(mockChain.eq).toHaveBeenCalledWith('id', 'm1');
    expect(mockChain.eq).toHaveBeenCalledWith('row_version', 1);
  });

  test('omits the row_version filter when expectedVersion is null (deliberate unconditional write)', async () => {
    const mockChain = {
      update: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: { id: 'm1' }, error: null }),
    };
    supabase.from.mockReturnValue(mockChain);
    await updateModel('m1', { name: 'New name' });
    expect(mockChain.eq).toHaveBeenCalledTimes(1);
    expect(mockChain.eq).toHaveBeenCalledWith('id', 'm1');
  });

  test('a stale version (row moved on) reports SD_VERSION_CONFLICT with the fresh row attached', async () => {
    const mockChain = {
      update: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      single: vi.fn()
        .mockResolvedValueOnce({ data: null, error: { code: 'PGRST116', message: 'no rows' } }) // the update itself
        .mockResolvedValueOnce({ data: { id: 'm1', row_version: 3, name: 'Their name' }, error: null }), // getModel re-read
    };
    supabase.from.mockReturnValue(mockChain);
    const { data, error } = await updateModel('m1', { name: 'My name' }, 1);
    expect(data).toBeNull();
    expect(error.code).toBe(SD_VERSION_CONFLICT);
    expect(error.latest).toEqual({ id: 'm1', row_version: 3, name: 'Their name' });
  });

  test('the same version on re-read (filters matched, still zero rows) reports SD_UPDATE_DENIED, not a conflict', async () => {
    const mockChain = {
      update: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      single: vi.fn()
        .mockResolvedValueOnce({ data: null, error: { code: 'PGRST116', message: 'no rows' } })
        .mockResolvedValueOnce({ data: { id: 'm1', row_version: 1 }, error: null }), // same version as expected
    };
    supabase.from.mockReturnValue(mockChain);
    const { data, error } = await updateModel('m1', { name: 'My name' }, 1);
    expect(data).toBeNull();
    expect(error.code).toBe(SD_UPDATE_DENIED);
  });

  test('the row is gone on re-read reports SD_MODEL_UNAVAILABLE', async () => {
    const mockChain = {
      update: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      single: vi.fn()
        .mockResolvedValueOnce({ data: null, error: { code: 'PGRST116', message: 'no rows' } })
        .mockResolvedValueOnce({ data: null, error: { code: 'PGRST116', message: 'no rows' } }),
    };
    supabase.from.mockReturnValue(mockChain);
    const { data, error } = await updateModel('m1', { name: 'My name' }, 1);
    expect(data).toBeNull();
    expect(error.code).toBe(SD_MODEL_UNAVAILABLE);
  });

  test('a non-PGRST116 error (e.g. the is_locked trigger raising) passes through untouched', async () => {
    const mockChain = {
      update: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: null, error: { code: 'P0001', message: 'sd_models: model is locked and cannot be edited' } }),
    };
    supabase.from.mockReturnValue(mockChain);
    const { data, error } = await updateModel('m1', { name: 'My name' }, 1);
    expect(data).toBeNull();
    expect(error.code).toBe('P0001');
  });

  test('updateModelField retries once at the fresh version and returns the retry result', async () => {
    const mockChain = {
      update: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      single: vi.fn()
        .mockResolvedValueOnce({ data: null, error: { code: 'PGRST116', message: 'no rows' } }) // 1st update attempt
        .mockResolvedValueOnce({ data: { id: 'm1', row_version: 5, tags: ['old'] }, error: null }) // getModel re-read
        .mockResolvedValueOnce({ data: { id: 'm1', row_version: 6, tags: ['new'] }, error: null }), // retry succeeds
    };
    supabase.from.mockReturnValue(mockChain);
    const { data, error } = await updateModelField('m1', { tags: ['new'] }, 1);
    expect(error).toBeNull();
    expect(data).toEqual({ id: 'm1', row_version: 6, tags: ['new'] });
    // the retry's row_version filter used the freshly-read version, not the original stale one
    expect(mockChain.eq).toHaveBeenCalledWith('row_version', 5);
  });

  test('updateModelField does not retry on SD_UPDATE_DENIED — a permission error is not staleness', async () => {
    const mockChain = {
      update: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      single: vi.fn()
        .mockResolvedValueOnce({ data: null, error: { code: 'PGRST116', message: 'no rows' } })
        .mockResolvedValueOnce({ data: { id: 'm1', row_version: 1 }, error: null }), // same version -> denied
    };
    supabase.from.mockReturnValue(mockChain);
    const { error } = await updateModelField('m1', { tags: ['new'] }, 1);
    expect(error.code).toBe(SD_UPDATE_DENIED);
    // exactly 2 single() resolutions consumed (the failed update + the re-read) — no 3rd retry call
    expect(mockChain.single).toHaveBeenCalledTimes(2);
  });
});

describe('platform_config (admin AI settings)', () => {
  beforeEach(() => vi.clearAllMocks());

  test('getPlatformConfig reads the value column for the given key', async () => {
    const mockChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: { value: { provider: 'anthropic', model: 'claude-sonnet-4-6' } }, error: null }),
    };
    supabase.from.mockReturnValue(mockChain);
    const cfg = await getPlatformConfig('llm');
    expect(supabase.from).toHaveBeenCalledWith('platform_config');
    expect(mockChain.eq).toHaveBeenCalledWith('key', 'llm');
    expect(cfg).toEqual({ provider: 'anthropic', model: 'claude-sonnet-4-6' });
  });

  test('getPlatformConfig returns null (not an error) when the key does not exist', async () => {
    const mockChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: null, error: { code: 'PGRST116', message: 'not found' } }),
    };
    supabase.from.mockReturnValue(mockChain);
    expect(await getPlatformConfig('missing_key')).toBeNull();
  });

  test('getPlatformConfig rethrows a real error', async () => {
    const mockChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: null, error: { code: '42501', message: 'permission denied' } }),
    };
    supabase.from.mockReturnValue(mockChain);
    await expect(getPlatformConfig('llm')).rejects.toEqual({ code: '42501', message: 'permission denied' });
  });

  test('setPlatformConfig upserts by key with updated_by/updated_at stamped', async () => {
    const mockChain = { upsert: vi.fn().mockResolvedValue({ error: null }) };
    supabase.from.mockReturnValue(mockChain);
    const value = { provider: 'anthropic', model: 'claude-sonnet-4-6', temperature: 0.3 };
    await setPlatformConfig('llm', value, 'admin-user-id');
    expect(supabase.from).toHaveBeenCalledWith('platform_config');
    const [upsertArg, opts] = mockChain.upsert.mock.calls[0];
    expect(upsertArg.key).toBe('llm');
    expect(upsertArg.value).toEqual(value);
    expect(upsertArg.updated_by).toBe('admin-user-id');
    expect(opts).toEqual({ onConflict: 'key' });
  });

  test('logAdminAction calls the log_admin_action RPC with the given fields', async () => {
    await logAdminAction('update_config', null, 'llm');
    expect(supabase.rpc).toHaveBeenCalledWith('log_admin_action', {
      p_action: 'update_config', p_target_id: null, p_target_key: 'llm', p_old_value: null, p_new_value: null,
    });
  });

  test('getProfile selects role plus the shared display-name columns', async () => {
    const mockChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({
        data: { id: 'u1', role: 'admin', display_name: 'Alice', full_name: 'Alice Smith' },
        error: null,
      }),
    };
    supabase.from.mockReturnValue(mockChain);
    const result = await getProfile('u1');
    expect(supabase.from).toHaveBeenCalledWith('profiles');
    expect(mockChain.select).toHaveBeenCalledWith('id, role, display_name, full_name, initials, color');
    expect(result.isAdmin).toBe(true);
    expect(result.displayName).toBe('Alice');
  });

  test('getProfile prefers display_name over full_name', async () => {
    const mockChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({
        data: { id: 'u2', role: 'user', display_name: null, full_name: 'Bob Jones' },
        error: null,
      }),
    };
    supabase.from.mockReturnValue(mockChain);
    const result = await getProfile('u2');
    expect(result.displayName).toBe('Bob Jones');
    expect(result.isAdmin).toBe(false);
  });

  test('getProfile returns null displayName when no profile row exists', async () => {
    const mockChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: null, error: null }),
    };
    supabase.from.mockReturnValue(mockChain);
    const result = await getProfile('ghost-user');
    expect(result.displayName).toBeNull();
    expect(result.isAdmin).toBe(false);
  });
});
