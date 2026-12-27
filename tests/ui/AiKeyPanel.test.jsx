import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import AiKeyPanel from '../../src/ui/shared/AiKeyPanel.jsx';

const { status, save, remove, policy } = vi.hoisted(() => ({ status: vi.fn(), save: vi.fn(), remove: vi.fn(), policy: vi.fn() }));
vi.mock('../../src/llm/userKey.js', () => ({
  fetchUserAiKeyStatus: status, saveUserAiKey: save, removeUserAiKey: remove,
  fetchAiPolicyStatus: policy,
  describeAiPolicy: s => (s ? `policy:${s.mode}` : ''),
}));

describe('AiKeyPanel', () => {
  beforeEach(() => vi.resetAllMocks());

  it('with no key: says Help is free, offers Save, and saves a pasted key', async () => {
    status.mockResolvedValueOnce({ set: false }).mockResolvedValueOnce({ set: true, last4: 'wxyz' });
    save.mockResolvedValue({ ok: true });
    render(<AiKeyPanel />);
    expect(await screen.findByText(/Help is always free/)).toBeTruthy();
    const save_ = screen.getByRole('button', { name: 'Save key' });
    expect(save_.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Anthropic key'), { target: { value: 'sk-ant-abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save key' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith('sk-ant-abc'));
    expect(await screen.findByText('Key saved.')).toBeTruthy();
    expect(await screen.findByText('Key set, ends wxyz')).toBeTruthy();
    expect(screen.getByLabelText('Anthropic key').value).toBe('');
  });

  it('shows the proxy\'s plain message when a key is refused, and keeps what was typed', async () => {
    status.mockResolvedValue({ set: false });
    save.mockResolvedValue({ ok: false, message: "Anthropic didn't accept that key. Check it and try again." });
    render(<AiKeyPanel />);
    const input = await screen.findByLabelText('Anthropic key');
    fireEvent.change(input, { target: { value: 'sk-ant-bad' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save key' }));
    expect(await screen.findByText(/didn't accept that key/)).toBeTruthy();
    expect(input.value).toBe('sk-ant-bad');
  });

  it('with a key: shows only the last four characters and can remove it', async () => {
    status.mockResolvedValueOnce({ set: true, last4: '1234' }).mockResolvedValueOnce({ set: false });
    remove.mockResolvedValue({ ok: true });
    render(<AiKeyPanel />);
    expect(await screen.findByText('Key set, ends 1234')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove key' }));
    await waitFor(() => expect(remove).toHaveBeenCalled());
    expect(await screen.findByText('Key removed.')).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Save key' })).toBeTruthy();
  });

  it('shows the trial / own-key sentence when the policy says something', async () => {
    status.mockResolvedValue({ set: false });
    policy.mockResolvedValue({ mode: 'taster' });
    render(<AiKeyPanel />);
    expect((await screen.findByTestId('ai-policy-line')).textContent).toBe('policy:taster');
  });
});
