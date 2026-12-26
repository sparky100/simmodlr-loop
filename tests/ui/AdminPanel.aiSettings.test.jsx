import { describe, test, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

vi.mock('../../src/db/models.js', () => ({
  getFeedback: vi.fn().mockResolvedValue({ data: [], error: null }),
  updateFeedbackStatus: vi.fn(),
  getPlatformConfig: vi.fn(),
  setPlatformConfig: vi.fn().mockResolvedValue({ ok: true }),
  logAdminAction: vi.fn().mockResolvedValue(undefined),
  getAdminAppUsage: vi.fn().mockResolvedValue({ data: [], error: null }),
  getSignupCounts: vi.fn().mockResolvedValue({ data: [], error: null }),
  sendTestSignupEmail: vi.fn(),
}));
vi.mock('../../src/llm/apiClient.js', () => ({
  getLlmProxyStatus: vi.fn().mockResolvedValue({ hasApiKey: true }),
}));

import AdminPanel, { buildLlmConfigValue } from '../../src/ui/shared/AdminPanel.jsx';
import { getPlatformConfig, setPlatformConfig } from '../../src/db/models.js';

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const fields = { provider: 'anthropic', model: 'claude-haiku-5-5', temperature: 0.3, maxTokensPerRun: 8192, rateLimitPerHour: 25 };

describe('buildLlmConfigValue per-feature models', () => {
  it('changes only the features this app lists and keeps other apps\' picks', () => {
    const base = { provider: 'anthropic', model: 'm', temperature: 0.3, maxTokensPerRun: 450, rateLimitPerHour: 25, buildModel: '', apiKey: '' };
    const stored = { featureModels: { help: 'old', classify: 'lens-pick' } };
    expect(buildLlmConfigValue(stored, { ...base, featureModels: { help: 'haiku', results: '' } }).featureModels)
      .toEqual({ help: 'haiku', classify: 'lens-pick' });
    expect(buildLlmConfigValue({ featureModels: { help: 'old' } }, { ...base, featureModels: { help: '' } })).not.toHaveProperty('featureModels');
    expect(buildLlmConfigValue(stored, base).featureModels).toEqual(stored.featureModels);
  });
});

describe('buildLlmConfigValue', () => {
  test('keeps stored fields this form does not edit, such as a stored API key or another app’s setting', () => {
    const value = buildLlmConfigValue({ apiKey: 'stored', someOtherSetting: 1, model: 'old' }, { ...fields, buildModel: '', apiKey: '' });
    expect(value).toEqual({ ...fields, apiKey: 'stored', someOtherSetting: 1 });
  });

  test('sets buildModel when chosen and removes it when set back to "Same as above"', () => {
    expect(buildLlmConfigValue({}, { ...fields, buildModel: 'claude-sonnet-5-5' }).buildModel).toBe('claude-sonnet-5-5');
    expect(buildLlmConfigValue({ buildModel: 'claude-sonnet-5-5' }, { ...fields, buildModel: '' })).not.toHaveProperty('buildModel');
  });

  test('a newly typed API key replaces the stored one', () => {
    expect(buildLlmConfigValue({ apiKey: 'old' }, { ...fields, apiKey: 'new' }).apiKey).toBe('new');
  });
});

describe('AdminPanel AI Settings — key status', () => {
  test('says a key is configured without showing any part of it', async () => {
    getPlatformConfig.mockResolvedValue({ provider: 'anthropic', model: 'claude-haiku-5-5' });
    render(<AdminPanel userId="u1" onClose={() => {}} />);
    fireEvent.click(screen.getByText('AI Settings'));
    expect(await screen.findByText('Key configured')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/sk-ant/);
  });
});

describe('AdminPanel AI Settings — model for building models', () => {
  test('loads the stored build model and saves a change without dropping other stored fields', async () => {
    getPlatformConfig.mockResolvedValue({ ...fields, buildModel: 'claude-sonnet-5-5', otherAppSetting: 'keep' });
    render(<AdminPanel userId="u1" onClose={() => {}} />);
    fireEvent.click(screen.getByText('AI Settings'));
    const select = await screen.findByLabelText('Model for building models');
    expect(select.value).toBe('claude-sonnet-5-5');

    fireEvent.change(select, { target: { value: 'claude-opus-5-5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(setPlatformConfig).toHaveBeenCalled());
    const [key, value] = setPlatformConfig.mock.calls[0];
    expect(key).toBe('llm');
    expect(value).toMatchObject({ model: 'claude-haiku-5-5', buildModel: 'claude-opus-5-5', otherAppSetting: 'keep' });
  });
});
