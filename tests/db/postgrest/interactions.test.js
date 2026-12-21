// Real PostgREST client tests for comments and proposals (including one
// authenticated sign-in through the proxy's minimal GoTrue token endpoint).
import { describe, test, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { connectDb, createDb } from '../integration/harness.js';
import { describePostgrest, startSupabaseProxy, prepareEnv, signInAs } from './harness.js';

describePostgrest('src/db/comments.js and proposals.js against real PostgREST', () => {
  let client;
  let db;
  let world;
  let proxy;
  const directory = new Map();

  beforeAll(async () => {
    client = await connectDb();
    db = createDb(client);
    proxy = await startSupabaseProxy(process.env.LOOP_TEST_POSTGREST_URL, {
      resolveUser: email => directory.get(email) || null,
    });
  });
  afterAll(async () => {
    await proxy?.close();
    await client?.end();
  });
  beforeEach(async () => {
    directory.clear();
    await db.reset();
    world = await db.seedModelWorld();
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  test('comments: add/get/edit/resolve/delete go through PostgREST with identity forced by the database', async () => {
    await signInAs(proxy.url, world.viewer, directory);
    const comments = await import('../../../src/db/comments.js');

    const added = await comments.addComment(world.modelId, {
      anchorType: 'assumption', anchorId: 'as_1', anchorLabel: 'Assumption', kind: 'challenge',
      body: '  Is this rate supported?  ', modelRowVersion: 2,
    });
    expect(added.error).toBeNull();
    expect(added.data).toMatchObject({
      author_id: world.viewer.id, author_email: world.viewer.email, kind: 'challenge',
      anchor_type: 'assumption', anchor_id: 'as_1', anchor_label: 'Assumption', status: 'open', body: 'Is this rate supported?',
    });

    const validation = await comments.addComment(world.modelId, { body: '   ' });
    expect(validation.error?.message).toMatch(/empty/i);

    const reply = await comments.addComment(world.modelId, {
      parentId: added.data.id, anchorType: 'variable', anchorId: 'ignored', body: 'A reply',
    });
    expect(reply.error).toBeNull();
    expect(reply.data.kind).toBe('comment');
    expect(reply.data.anchor_type).toBe('assumption');
    expect(reply.data.anchor_id).toBe('as_1');

    // Owner resolves the viewer's thread; a reply cannot be resolved.
    const resolved = await signInAs(proxy.url, world.owner, directory);
    expect(resolved).toBeTruthy();
    const commentsOwner = await import('../../../src/db/comments.js');
    const status = await commentsOwner.setThreadStatus(added.data.id, 'resolved');
    expect(status.error).toBeNull();
    expect(status.data.status).toBe('resolved');
    expect(status.data.resolved_by).toBe(world.owner.id);
    expect((await commentsOwner.setThreadStatus(reply.data.id, 'resolved')).error).not.toBeNull();

    // Viewer edits their own reply text, then deletes own comment (cascades reply).
    await signInAs(proxy.url, world.viewer, directory);
    const commentsViewer = await import('../../../src/db/comments.js');
    const edited = await commentsViewer.editComment(reply.data.id, 'Edited reply');
    expect(edited.error).toBeNull();
    expect(edited.data.body).toBe('Edited reply');
    const all = await commentsViewer.getComments(world.modelId);
    expect(all.data).toHaveLength(2);
    const deleted = await commentsViewer.deleteComment(added.data.id);
    expect(deleted.error).toBeNull();
    expect((await commentsViewer.getComments(world.modelId)).data).toEqual([]);
  });

  test('proposals: create, withdraw, decide via RPC and local validation', async () => {
    prepareEnv(proxy.url, world.viewer);
    const proposalsViewer = await import('../../../src/db/proposals.js');
    expect((await proposalsViewer.createProposal(world.modelId, world.viewer.id, { name: ' ', overrides: { c1: 2 }, reason: 'why' })).error?.message).toMatch(/name/i);
    expect((await proposalsViewer.createProposal(world.modelId, world.viewer.id, { name: 'P', overrides: { c1: 2 }, reason: ' ' })).error?.message).toMatch(/why/i);
    expect((await proposalsViewer.createProposal(world.modelId, world.viewer.id, { name: 'P', overrides: {}, reason: 'why' })).error?.message).toMatch(/value/i);

    const p1 = await proposalsViewer.createProposal(world.modelId, world.viewer.id, {
      name: 'Higher rate', overrides: { c1: 3 }, reason: 'Demand grew', baseRowVersion: 2,
    });
    expect(p1.error).toBeNull();
    expect(p1.data).toMatchObject({
      name: 'Higher rate', proposal_status: 'open', proposed_by: world.viewer.id,
      proposed_by_email: world.viewer.email, base_row_version: 2, description: 'Demand grew',
    });

    // Viewer cannot decide their own proposal.
    const selfDecide = await proposalsViewer.decideProposal(p1.data.id, 'adopted', 'mine');
    expect(selfDecide.error).not.toBeNull();
    const withdrawn = await proposalsViewer.withdrawProposal(p1.data.id);
    expect(withdrawn.error).toBeNull();
    expect(withdrawn.data.proposal_status).toBe('withdrawn');

    const p2 = await proposalsViewer.createProposal(world.modelId, world.viewer.id, {
      name: 'Lower rate', overrides: { c1: 1 }, reason: 'Pilot data',
    });
    expect(p2.error).toBeNull();

    // Owner decides via the RPC; invalid status is rejected locally.
    prepareEnv(proxy.url, world.owner);
    const proposalsOwner = await import('../../../src/db/proposals.js');
    expect((await proposalsOwner.decideProposal(p2.data.id, 'maybe', '')).error?.message).toMatch(/adopted or declined/);
    const decided = await proposalsOwner.decideProposal(p2.data.id, 'declined', '  Not yet  ');
    expect(decided.error).toBeNull();
    expect(decided.data).toMatchObject({
      proposal_status: 'declined', decided_by: world.owner.id, decision_note: 'Not yet',
    });
    // Decided is frozen: author can no longer edit it.
    prepareEnv(proxy.url, world.viewer);
    const scenarios = await import('../../../src/db/models.js');
    expect((await scenarios.updateScenario(p2.data.id, { name: 'Changed' })).error).not.toBeNull();
    // Owner can see the viewer's proposal via model owner read policy.
    prepareEnv(proxy.url, world.owner);
    const ownerScenarios = await import('../../../src/db/models.js');
    const seen = await ownerScenarios.getScenarios(world.modelId);
    expect(seen.data.map(s => s.name).sort()).toEqual(['Higher rate', 'Lower rate']);
  });
});
