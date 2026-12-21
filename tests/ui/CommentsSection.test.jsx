// The comment threads shown on cards, the inspector, scenarios and Overview
// (src/ui/shared/CommentsSection.jsx, CommentsContext.jsx,
// src/ui/overview/DiscussionCard.jsx). The database module is mocked; the
// row-security rules are checked separately (supabase/tests/model_comments_rls).
import { describe, test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({ rows: [], fail: false }));
vi.mock('../../src/db/comments.js', async () => {
  const actual = await vi.importActual('../../src/db/comments.js');
  return {
    ...actual,
    getComments: vi.fn(async () => api.fail ? { data: null, error: new Error('relation does not exist') } : { data: api.rows, error: null }),
    addComment: vi.fn(async (modelId, f) => ({
      data: {
        id: `n${api.rows.length + 1}`, model_id: modelId, parent_id: f.parentId || null, author_id: 'me', author_email: 'me@x.test',
        anchor_type: f.anchorType, anchor_id: f.anchorId || null, anchor_label: f.anchorLabel || null, kind: f.parentId ? 'comment' : f.kind || 'comment',
        body: f.body.trim(), model_row_version: f.modelRowVersion ?? null, status: 'open', created_at: '2026-10-30T12:00:00Z',
      }, error: null,
    })),
    setThreadStatus: vi.fn(async (id, status) => ({ data: { ...api.rows.find(r => r.id === id), status }, error: null })),
    editComment: vi.fn(async (id, body) => ({ data: { ...api.rows.find(r => r.id === id), body, edited_at: 'now' }, error: null })),
    deleteComment: vi.fn(async () => ({ error: null })),
  };
});

import { CommentsProvider } from '../../src/ui/shared/CommentsContext.jsx';
import CommentsSection, { CommentBadge } from '../../src/ui/shared/CommentsSection.jsx';
import DiscussionCard from '../../src/ui/overview/DiscussionCard.jsx';
import { addComment, setThreadStatus, getComments } from '../../src/db/comments.js';

const row = o => ({
  id: 'r1', model_id: 'm1', parent_id: null, author_id: 'other', author_email: 'dana@x.test',
  anchor_type: 'assumption', anchor_id: 'as_1', anchor_label: 'Collateral', kind: 'challenge',
  body: 'collateral at 15% looks low', model_row_version: 2, status: 'open', created_at: '2026-10-30T10:00:00Z', ...o,
});
const model = { assumptions: [{ id: 'as_1', name: 'Collateral' }] };

function renderIn(ui, { role = 'viewer', rowVersion = 2 } = {}) {
  return render(<CommentsProvider modelId="m1" userId="me" role={role} rowVersion={rowVersion} model={model}>{ui}</CommentsProvider>);
}

beforeEach(() => { api.rows = []; api.fail = false; vi.clearAllMocks(); });
afterEach(cleanup);

describe('CommentsSection', () => {
  test('shows nothing outside a provider', () => {
    const { container } = render(<CommentsSection anchorType="assumption" anchorId="as_1" />);
    expect(container.innerHTML).toBe('');
  });

  test('shows nothing when comments cannot be read, e.g. the migration is not applied', async () => {
    api.fail = true;
    const { container } = renderIn(<CommentsSection anchorType="assumption" anchorId="as_1" />);
    await waitFor(() => expect(getComments).toHaveBeenCalled());
    await waitFor(() => expect(container.innerHTML).toBe(''));
  });

  test('counts open threads and challenges on the collapsed header', async () => {
    api.rows = [row({})];
    renderIn(<CommentsSection anchorType="assumption" anchorId="as_1" anchorLabel="Collateral" />);
    const header = await screen.findByRole('button', { name: /Discussion \(1 open\)/ });
    expect(header.textContent).toContain('1 challenge');
  });

  test('a viewer can comment, and can mark a comment as a challenge', async () => {
    renderIn(<CommentsSection anchorType="assumption" anchorId="as_1" anchorLabel="Collateral" defaultOpen />);
    fireEvent.change(await screen.findByLabelText('Add a comment'), { target: { value: '  ICE asks 20%  ' } });
    fireEvent.click(screen.getByLabelText(/This is a challenge/));
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }));
    await waitFor(() => expect(addComment).toHaveBeenCalled());
    expect(addComment.mock.calls[0][1]).toMatchObject({ anchorType: 'assumption', anchorId: 'as_1', anchorLabel: 'Collateral', kind: 'challenge', modelRowVersion: 2 });
    expect(await screen.findByText('ICE asks 20%')).toBeTruthy();
  });

  test('a variable cannot be challenged from a scenario thread', async () => {
    renderIn(<CommentsSection anchorType="scenario" anchorId="sc1" anchorLabel="High" defaultOpen />);
    await screen.findByLabelText('Add a comment');
    expect(screen.queryByLabelText(/This is a challenge/)).toBeNull();
  });

  test('replies join the thread', async () => {
    api.rows = [row({})];
    renderIn(<CommentsSection anchorType="assumption" anchorId="as_1" defaultOpen />);
    fireEvent.click(await screen.findByRole('button', { name: 'Reply' }));
    fireEvent.change(screen.getByLabelText('Write a reply'), { target: { value: 'agreed' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Reply' }).pop());
    await waitFor(() => expect(addComment).toHaveBeenCalled());
    expect(addComment.mock.calls[0][1]).toMatchObject({ parentId: 'r1', body: 'agreed' });
  });

  test('renders a body as text, never as markup', async () => {
    api.rows = [row({ body: '<img src=x onerror=alert(1)><b>hi</b>' })];
    const { container } = renderIn(<CommentsSection anchorType="assumption" anchorId="as_1" defaultOpen />);
    await screen.findByText(/<img src=x/);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('b')).toBeNull();
  });

  test('the owner can resolve a thread; a viewer cannot resolve someone else\'s', async () => {
    api.rows = [row({})];
    const first = renderIn(<CommentsSection anchorType="assumption" anchorId="as_1" defaultOpen />, { role: 'viewer' });
    await screen.findByText('collateral at 15% looks low');
    expect(screen.queryByRole('button', { name: 'Resolve' })).toBeNull();
    first.unmount();

    renderIn(<CommentsSection anchorType="assumption" anchorId="as_1" defaultOpen />, { role: 'owner' });
    fireEvent.click(await screen.findByRole('button', { name: 'Resolve' }));
    await waitFor(() => expect(setThreadStatus).toHaveBeenCalledWith('r1', 'resolved'));
    expect(await screen.findByText(/Resolved \(1\)/)).toBeTruthy();
  });

  test('offers "Mark contested" to whoever can change the model, not to a viewer', async () => {
    api.rows = [row({})];
    const onClick = vi.fn();
    const action = { label: 'Mark contested', onClick };
    const first = renderIn(<CommentsSection anchorType="assumption" anchorId="as_1" defaultOpen contestedAction={action} />, { role: 'viewer' });
    await screen.findByText('collateral at 15% looks low');
    expect(screen.queryByRole('button', { name: 'Mark contested' })).toBeNull();
    first.unmount();

    renderIn(<CommentsSection anchorType="assumption" anchorId="as_1" defaultOpen contestedAction={action} />, { role: 'owner' });
    fireEvent.click(await screen.findByRole('button', { name: 'Mark contested' }));
    expect(onClick).toHaveBeenCalled();
  });

  test('says when a thread was written against an earlier version, and when its target is gone', async () => {
    api.rows = [row({ anchor_id: 'as_gone', model_row_version: 1 })];
    renderIn(<CommentsSection anchorType="assumption" anchorId="as_gone" defaultOpen />, { rowVersion: 5 });
    expect(await screen.findByText(/detached/)).toBeTruthy();
    expect(screen.getByText(/written against an earlier version/)).toBeTruthy();
  });
});

describe('CommentBadge', () => {
  test('shows the open count for a collapsed card, and nothing when none are open', async () => {
    api.rows = [row({}), row({ id: 'r2', status: 'resolved' })];
    const { container } = renderIn(<><CommentBadge anchorType="assumption" anchorId="as_1" /><CommentBadge anchorType="assumption" anchorId="as_2" /></>);
    expect((await screen.findByTestId('comment-badge')).textContent).toBe('1 open');
    expect(container.querySelectorAll('[data-testid="comment-badge"]')).toHaveLength(1);
  });
});

describe('DiscussionCard', () => {
  test('summarises what is open and lists threads on parts of the model', async () => {
    api.rows = [row({}), row({ id: 'r3', anchor_type: 'model', anchor_id: null, kind: 'comment', body: 'overall, nice' })];
    renderIn(<DiscussionCard />, { role: 'owner' });
    expect((await screen.findByTestId('discussion-summary')).textContent).toBe('2 open threads, 1 challenge');
    expect(screen.getByText('About Collateral')).toBeTruthy();
    expect(screen.getByText('overall, nice')).toBeTruthy();
  });

  test('says nothing is open when it is not', async () => {
    renderIn(<DiscussionCard />);
    expect((await screen.findByTestId('discussion-summary')).textContent).toBe('Nothing open');
  });
});
