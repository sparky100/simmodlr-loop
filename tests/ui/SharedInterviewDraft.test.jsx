// A collaborator's view of the owner's Interview draft map: read-only, with a
// discussion on each element and section, and counts on the map. The database
// modules are mocked; row security is checked in tests/db/integration.
import { describe, test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';

const api = vi.hoisted(() => ({ rows: [], draft: null, draftError: null }));
vi.mock('../../src/db/models.js', async () => {
  const actual = await vi.importActual('../../src/db/models.js').catch(() => ({}));
  return { ...actual, getSharedInterviewDraft: vi.fn(async () => (api.draftError ? { data: null, error: api.draftError } : { data: api.draft, error: null })) };
});
vi.mock('../../src/db/comments.js', async () => {
  const actual = await vi.importActual('../../src/db/comments.js');
  return {
    ...actual,
    getComments: vi.fn(async () => ({ data: api.rows, error: null })),
    addComment: vi.fn(async (modelId, f) => ({
      data: {
        id: 'new1', model_id: modelId, parent_id: null, author_id: 'me', author_email: 'me@x.test',
        anchor_type: f.anchorType, anchor_id: f.anchorId, anchor_label: f.anchorLabel, kind: f.kind || 'comment',
        body: f.body.trim(), model_row_version: null, status: 'open', created_at: '2026-12-29T12:00:00Z',
      }, error: null,
    })),
  };
});

import { CommentsProvider } from '../../src/ui/shared/CommentsContext.jsx';
import SharedInterviewDraft from '../../src/ui/interview-designer/SharedInterviewDraft.jsx';
import { addComment } from '../../src/db/comments.js';

const draft = {
  updated_at: '2026-12-29T10:00:00Z', formalised_at: null,
  extracted_state: {
    purpose: 'Understand demand',
    variables: [
      { id: 'v1', name: 'Orders', role: 'factor', group: 'Sales' },
      { id: 'v2', name: 'Backlog', role: 'accumulates', group: 'Delivery' },
    ],
    causalLinks: [{ id: 'l1', fromId: 'v1', toId: 'v2', polarity: '+' }],
  },
};
const row = o => ({
  id: 'r1', model_id: 'm1', parent_id: null, author_id: 'other', author_email: 'dana@x.test',
  anchor_type: 'draft_element', anchor_id: 'v1', anchor_label: 'Orders', kind: 'comment',
  body: 'is this weekly or monthly?', model_row_version: null, status: 'open', created_at: '2026-12-29T09:00:00Z', ...o,
});

function renderView() {
  return render(<CommentsProvider modelId="m1" userId="me" role="viewer" rowVersion={1} model={{}}><SharedInterviewDraft modelId="m1" /></CommentsProvider>);
}

beforeEach(() => { api.rows = []; api.draft = draft; api.draftError = null; vi.clearAllMocks(); });
afterEach(cleanup);

describe('SharedInterviewDraft', () => {
  test('shows the owner\'s draft as read only and says the chat is private', async () => {
    renderView();
    expect(await screen.findByTestId('shared-interview-draft')).toBeTruthy();
    expect(screen.getByText(/not yet built into a model/i)).toBeTruthy();
    expect(screen.getByText(/conversation is private/i)).toBeTruthy();
    expect(screen.getByText('Understand demand')).toBeTruthy();
    expect(screen.queryByText(/Check the picture/)).toBeNull();
    expect(screen.queryByRole('button', { name: /remove/i })).toBeNull();
  });

  test('says so when the owner has not drawn a picture yet', async () => {
    api.draft = null;
    renderView();
    expect(await screen.findByTestId('shared-draft-empty')).toBeTruthy();
  });

  test('says so when the picture cannot be loaded', async () => {
    api.draftError = new Error('function does not exist');
    renderView();
    expect((await screen.findByRole('alert')).textContent).toMatch(/Could not load/);
  });

  test('counts open discussions on the map node and the element row', async () => {
    api.rows = [row({}), row({ id: 'r2', kind: 'challenge', anchor_id: 'v2', anchor_label: 'Backlog' }), row({ id: 'r3', anchor_id: 'v1', status: 'resolved' })];
    renderView();
    const nodeBadge = await screen.findByTestId('draft-node-badge-v1');
    expect(nodeBadge.textContent).toMatch(/1 open discussion/);
    expect(screen.getByTestId('draft-node-badge-v2').textContent).toMatch(/including a challenge/);
    // Row badge: only open threads, labelled "N open".
    expect(screen.getAllByTestId('comment-badge').length).toBe(2);
  });

  test('tapping an element opens its discussion and a comment is posted against that element', async () => {
    renderView();
    fireEvent.click(await screen.findByTestId('draft-node-v1'));
    const section = await screen.findByRole('region', { name: /Discussion about Orders/ });
    fireEvent.change(within(section).getByPlaceholderText('Add a comment'), { target: { value: 'weekly or monthly?' } });
    fireEvent.click(within(section).getByRole('button', { name: 'Comment' }));
    await waitFor(() => expect(addComment).toHaveBeenCalled());
    const [, fields] = addComment.mock.calls[0];
    expect(fields).toMatchObject({ anchorType: 'draft_element', anchorId: 'v1', anchorLabel: 'Orders', body: 'weekly or monthly?' });
  });

  test('a section has its own discussion', async () => {
    api.rows = [row({ id: 's1', anchor_type: 'draft_group', anchor_id: 'Sales', anchor_label: 'Sales', body: 'split Sales by region?' })];
    renderView();
    const sections = await screen.findByRole('region', { name: 'Sections' });
    expect(within(sections).getByTestId('comment-badge').textContent).toBe('1 open');
    fireEvent.click(within(sections).getByRole('button', { name: /Sales/ }));
    expect(await screen.findByText('split Sales by region?')).toBeTruthy();
  });
});
