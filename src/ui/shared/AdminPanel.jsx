import React, { useState, useEffect } from 'react';
import { getFeedback, updateFeedbackStatus, getPlatformConfig, setPlatformConfig, logAdminAction } from '../../db/models.js';
import { getLlmProxyStatus } from '../../llm/apiClient.js';
import { LLM_FEATURES } from '../../llm/contracts.js';
import t from './tokens.js';
import { useTheme } from './ThemeContext.jsx';
import { UsersTab, UsageTab } from './AdminUsageTabs.jsx';

const CATEGORY_LABEL = { bug: 'Bug', feature: 'Feature', question: 'Question', other: 'Other' };

const LLM_PROVIDERS = [
  { value: 'anthropic', label: 'Anthropic' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'opencode-go', label: 'OpenCode Go' },
  { value: 'zen', label: 'Zen' },
];

// Anthropic models: current generation (5.5) first, then the previous models
// still selectable so a saved choice never disappears from the list. The 5.5
// models need the shared llm-proxy's newer-model support (drops `temperature`,
// adds reasoning headroom) — keep this list in sync across Flow, Lens and Loop.
const LLM_MODELS = {
  anthropic: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-4-5', 'claude-sonnet-4-6'],
  openai: ['gpt-5.1-codex', 'gpt-5.1-codex-mini', 'gpt-5.1-codex-max'],
  'opencode-go': ['opencode-go/deepseek-v4-pro', 'opencode-go/deepseek-v4-flash'],
  zen: ['deepseek-v4-flash', 'claude-sonnet-4-6', 'gpt-5.4-mini', 'qwen3.6-plus', 'minimax-m2.7'],
};

function relativeTime(dateStr) {
  const diff = Date.now() - new Date(dateStr).getTime();
  const h = Math.floor(diff / 3600000);
  if (h < 1) return 'just now';
  if (h < 24) return `${h}h ago`;
  return new Date(dateStr).toLocaleDateString();
}

// The platform_config 'llm' value to save: the stored row with this form's
// fields laid over it. Starting from the stored row (rather than a fresh
// object) keeps fields this form doesn't edit — a stored API key when the
// key box is left blank, settings another app's admin panel added. An
// empty buildModel removes the field, so build requests fall back to model.
// featureModels holds this app's per-feature picks ({ featureId: model, '' = same
// as the main model). Only those ids change; ids another app set stay as stored.
export function buildLlmConfigValue(stored, { provider, model, temperature, maxTokensPerRun, rateLimitPerHour, buildModel, featureModels, apiKey }) {
  const value = { ...(stored || {}), provider, model, temperature, maxTokensPerRun, rateLimitPerHour };
  if (buildModel) value.buildModel = buildModel; else delete value.buildModel;
  if (featureModels) {
    const merged = { ...(value.featureModels || {}) };
    for (const [id, m] of Object.entries(featureModels)) { if (m) merged[id] = m; else delete merged[id]; }
    if (Object.keys(merged).length) value.featureModels = merged; else delete value.featureModels;
  }
  if (apiKey) value.apiKey = apiKey;
  return value;
}

const TABS = [
  { id: 'users', label: 'Users' },
  { id: 'usage', label: 'Usage' },
  { id: 'feedback', label: 'Feedback' },
  { id: 'ai', label: 'AI Settings' },
];

// AI Settings tab — reads/writes the shared platform_config table's
// key='llm' row (same table + is_platform_admin() RLS the sibling DES
// Studio app already uses for this). See
// docs/decisions/ADR-013-shared-llm-proxy-and-platform-config.md. Unlike
// DES Studio's own AdminPanel, this never loads the real API key into the
// browser — the "configured?" status comes from the proxy's own GET
// diagnostic endpoint (hasApiKey only — it no longer returns any part of the
// key), and the key input starts
// blank; saving with it left blank leaves the stored key untouched.
function AiSettingsTab({ userId }) {
  const { C: d } = useTheme();
  const [loading, setLoading] = useState(true);
  const [provider, setProvider] = useState('anthropic');
  const [model, setModel] = useState('claude-sonnet-4-6');
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [temperature, setTemperature] = useState(0.3);
  const [maxTokens, setMaxTokens] = useState(450);
  const [rateLimit, setRateLimit] = useState(25);
  // Optional stronger model for whole-model generation (Loop's Describe
  // tab) — the proxy sends requests of kind "model_builder" to it. Empty =
  // those requests use the shared model like everything else.
  const [buildModel, setBuildModel] = useState('');
  // Optional model per feature ({ featureId: model }); a missing id = use `model`.
  const [featureModels, setFeatureModels] = useState({});
  // The stored row as loaded, so a save keeps fields this form doesn't
  // edit (another app's settings, a stored key) instead of dropping them.
  const [storedCfg, setStoredCfg] = useState({});
  const [keyStatus, setKeyStatus] = useState(null); // { hasApiKey }
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const [cfg, proxyStatus] = await Promise.all([
          getPlatformConfig('llm'),
          getLlmProxyStatus().catch(() => null),
        ]);
        if (cancelled) return;
        if (cfg) {
          setStoredCfg(cfg);
          setBuildModel(cfg.buildModel || '');
          setFeatureModels(cfg.featureModels || {});
          setProvider(cfg.provider || 'anthropic');
          setModel(cfg.model || 'claude-sonnet-4-6');
          setTemperature(cfg.temperature ?? 0.3);
          setMaxTokens(cfg.maxTokensPerRun ?? 450);
          setRateLimit(cfg.rateLimitPerHour ?? 25);
        }
        if (proxyStatus) setKeyStatus({ hasApiKey: proxyStatus.hasApiKey });
      } catch (err) {
        if (!cancelled) setStatus({ state: 'error', message: err.message });
      }
      if (!cancelled) setLoading(false);
    }
    load();
    return () => { cancelled = true; };
  }, []);

  async function handleSave() {
    setSaving(true);
    setStatus(null);
    try {
      const value = buildLlmConfigValue(storedCfg, { provider, model, temperature, maxTokensPerRun: maxTokens, rateLimitPerHour: rateLimit, buildModel, featureModels: Object.fromEntries(LLM_FEATURES.map(f => [f.id, featureModels[f.id] || ''])), apiKey });
      await setPlatformConfig('llm', value, userId); // db-write-ignored: throws on failure, caught below
      logAdminAction('update_config', null, 'llm').catch(() => {}); // db-write-ignored // best-effort, never blocks the save
      setApiKey('');
      setStoredCfg(value);
      const proxyStatus = await getLlmProxyStatus().catch(() => null);
      if (proxyStatus) setKeyStatus({ hasApiKey: proxyStatus.hasApiKey });
      setStatus({ state: 'success', message: 'AI settings saved.' });
    } catch (err) {
      setStatus({ state: 'error', message: err.message });
    }
    setSaving(false);
  }

  const labelStyle = { display: 'block', fontSize: t.fontSize.sm, fontWeight: t.fontWeight.medium, marginBottom: t.space.xs, color: d.textMuted };
  const inputStyle = { width: '100%', boxSizing: 'border-box', padding: '9px 12px', background: d.inputBg, border: `1px solid ${d.inputBorder}`, borderRadius: t.radius.md, fontSize: t.fontSize.sm, color: d.text };

  if (loading) return React.createElement('p', { style: { color: d.textMuted, fontSize: t.fontSize.sm } }, 'Loading…');

  return React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: t.space.md } },
    React.createElement('p', { style: { margin: 0, fontSize: t.fontSize.xs, color: d.textMuted } },
      'Configures the AI provider used across every app on this platform (Loop, DES Studio, Lens) — this is a shared, project-wide setting, not specific to Loop.'),

    React.createElement('div', null,
      React.createElement('label', { style: labelStyle }, 'Provider'),
      React.createElement('select', {
        value: provider,
        onChange: e => { setProvider(e.target.value); setModel(LLM_MODELS[e.target.value]?.[0] || ''); setBuildModel(''); setFeatureModels({}); },
        style: inputStyle,
      }, ...LLM_PROVIDERS.map(p => React.createElement('option', { key: p.value, value: p.value }, p.label))),
    ),

    React.createElement('div', null,
      React.createElement('label', { style: labelStyle }, 'Model'),
      React.createElement('select', { value: model, onChange: e => setModel(e.target.value), style: inputStyle },
        ...(LLM_MODELS[provider] || []).map(m => React.createElement('option', { key: m, value: m }, m))),
    ),

    React.createElement('div', null,
      React.createElement('label', { style: labelStyle, htmlFor: 'ai-build-model' }, 'Model for building models'),
      React.createElement('select', { id: 'ai-build-model', value: buildModel, onChange: e => setBuildModel(e.target.value), style: inputStyle },
        React.createElement('option', { value: '' }, 'Same as above'),
        ...(LLM_MODELS[provider] || []).map(m => React.createElement('option', { key: m, value: m }, m))),
      React.createElement('p', { style: { margin: '4px 0 0', fontSize: t.fontSize.xs, color: d.textMuted } },
        'Used only when an app generates or edits a whole model in one go (Loop’s Describe tab), where a stronger model gets the structure right first time. Everything else keeps the model above.'),
    ),

    React.createElement('div', null,
      React.createElement('div', { style: labelStyle }, 'Model per feature'),
      ...LLM_FEATURES.map(f => React.createElement('div', { key: f.id, style: { display: 'flex', gap: t.space.sm, alignItems: 'center', marginBottom: t.space.xs } },
        React.createElement('label', { htmlFor: `ai-feature-${f.id}`, style: { width: 190, fontSize: t.fontSize.sm, color: d.text } }, f.label),
        React.createElement('select', {
          id: `ai-feature-${f.id}`, value: featureModels[f.id] || '',
          onChange: e => setFeatureModels(prev => ({ ...prev, [f.id]: e.target.value })), style: { ...inputStyle, flex: 1 },
        },
        React.createElement('option', { value: '' }, 'Same as the model above'),
        ...(LLM_MODELS[provider] || []).map(m => React.createElement('option', { key: m, value: m }, m))),
      )),
      React.createElement('p', { style: { margin: '4px 0 0', fontSize: t.fontSize.xs, color: d.textMuted } },
        'Lets a cheaper model handle a lighter feature. The setting is shared with Flow and Lens, which use it for the features they have under the same names.'),
    ),

    React.createElement('div', null,
      React.createElement('label', { style: labelStyle }, 'API Key'),
      React.createElement('div', { style: { display: 'flex', gap: t.space.xs } },
        React.createElement('input', {
          type: showKey ? 'text' : 'password', value: apiKey, onChange: e => setApiKey(e.target.value),
          placeholder: keyStatus?.hasApiKey ? 'Configured — leave blank to keep it' : 'No key configured',
          style: { ...inputStyle, flex: 1 },
        }),
        React.createElement('button', {
          type: 'button', onClick: () => setShowKey(s => !s),
          style: { padding: '0 12px', border: `1px solid ${d.border}`, borderRadius: t.radius.md, background: 'none', cursor: 'pointer', color: d.textMuted, fontSize: t.fontSize.xs },
        }, showKey ? 'Hide' : 'Show'),
      ),
      React.createElement('p', { style: { margin: '4px 0 0', fontSize: t.fontSize.xs, color: keyStatus?.hasApiKey ? d.success : d.warning } },
        keyStatus?.hasApiKey ? 'Key configured' : 'No key configured — AI features will not work until one is set.'),
    ),

    React.createElement('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: t.space.md } },
      React.createElement('div', null,
        React.createElement('label', { style: labelStyle }, 'Temperature'),
        React.createElement('input', {
          type: 'number', min: '0', max: '1', step: '0.05', value: temperature,
          onChange: e => setTemperature(parseFloat(e.target.value) || 0.3), style: inputStyle,
        }),
      ),
      React.createElement('div', null,
        React.createElement('label', { style: labelStyle }, 'Max tokens per run'),
        React.createElement('input', {
          type: 'number', min: '1', max: '16000', step: '1', value: maxTokens,
          onChange: e => setMaxTokens(parseInt(e.target.value, 10) || 450), style: inputStyle,
        }),
      ),
      React.createElement('div', null,
        React.createElement('label', { style: labelStyle }, 'Rate limit / hour'),
        React.createElement('input', {
          type: 'number', min: '1', max: '500', step: '1', value: rateLimit,
          onChange: e => setRateLimit(parseInt(e.target.value, 10) || 25), style: inputStyle,
        }),
      ),
    ),

    status && React.createElement('p', {
      role: 'alert', style: { margin: 0, fontSize: t.fontSize.xs, color: status.state === 'error' ? d.danger : d.success },
    }, status.message),

    React.createElement('div', { style: { display: 'flex', justifyContent: 'flex-end' } },
      React.createElement('button', {
        onClick: handleSave, disabled: saving,
        style: { padding: '8px 16px', background: d.accent, color: d.accentText, border: 'none', borderRadius: t.radius.md, cursor: saving ? 'default' : 'pointer', fontWeight: t.fontWeight.bold, fontSize: t.fontSize.sm, opacity: saving ? 0.6 : 1 },
      }, saving ? 'Saving…' : 'Save'),
    ),
  );
}

// Admin panel — read-only Users and Usage (AdminUsageTabs.jsx), feedback
// triage and AI/LLM provider settings (shared, project-wide surfaces this app
// reuses rather than owning — see
// docs/decisions/ADR-012-platform-roles-and-feedback.md and ADR-013).
// Everything read here is already gated server-side by is_platform_admin(),
// so a non-admin hitting this component would just see empty/error results,
// not a crash. Users is a view, not a management console: promoting,
// suspending and plans stay in Flow's admin panel (ADR-012).
export default function AdminPanel({ onClose, userId }) {
  const { C: d } = useTheme();
  const [tab, setTab] = useState('users');
  const [feedback, setFeedback] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('new');
  const [feedbackError, setFeedbackError] = useState('');

  function reload() {
    setLoading(true);
    getFeedback().then(({ data }) => { setFeedback(data || []); setLoading(false); });
  }
  useEffect(reload, []);

  async function toggleStatus(item) {
    const next = item.status === 'new' ? 'reviewed' : 'new';
    setFeedbackError('');
    const { error } = (await updateFeedbackStatus(item.id, next)) || {};
    if (error) {
      setFeedbackError(`Could not mark that feedback as ${next}: ${error.message || 'the change was refused'}.`);
      return;
    }
    setFeedback(fs => fs.map(f => f.id === item.id ? { ...f, status: next } : f));
  }

  const visible = filter === 'all' ? feedback : feedback.filter(f => f.status === filter);

  return React.createElement('div', {
    role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'admin-title',
    style: { position: 'fixed', inset: 0, background: d.overlay, display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: t.zIndex.modal, padding: t.space.md, boxSizing: 'border-box' },
    onClick: e => { if (e.target === e.currentTarget) onClose(); },
  },
    React.createElement('div', {
      style: { background: d.surface, borderRadius: t.radius.lg, width: 'min(920px, 100%)', maxHeight: '85vh', display: 'flex', flexDirection: 'column', boxShadow: t.shadow.xl, border: `1px solid ${d.border}` },
    },
      React.createElement('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: `${t.space.md} ${t.space.lg}`, borderBottom: `1px solid ${d.border}` } },
        React.createElement('h3', { id: 'admin-title', style: { margin: 0, color: d.text } }, 'Admin'),
        React.createElement('button', {
          'aria-label': 'Close', onClick: onClose,
          style: { background: 'none', border: 'none', cursor: 'pointer', color: d.textMuted, fontSize: '16px', lineHeight: 1, padding: '4px' },
        }, '✕'),
      ),

      React.createElement('div', { style: { display: 'flex', gap: t.space.xs, padding: `${t.space.sm} ${t.space.lg}`, borderBottom: `1px solid ${d.border}` } },
        ...TABS.map(tb => React.createElement('button', {
          key: tb.id, onClick: () => setTab(tb.id),
          style: {
            padding: '5px 12px', minHeight: '30px', border: `1px solid ${tab === tb.id ? d.accent : d.border}`, borderRadius: t.radius.full,
            background: tab === tb.id ? d.accent + '14' : 'none', color: tab === tb.id ? d.accent : d.textMuted,
            cursor: 'pointer', fontSize: t.fontSize.xs, fontWeight: tab === tb.id ? t.fontWeight.semibold : t.fontWeight.normal,
          },
        }, tb.label)),
      ),

      tab === 'feedback' && React.createElement(React.Fragment, null,
        React.createElement('div', { style: { display: 'flex', gap: t.space.xs, padding: `${t.space.sm} ${t.space.lg}`, borderBottom: `1px solid ${d.border}` } },
          ...['new', 'reviewed', 'all'].map(f => React.createElement('button', {
            key: f, onClick: () => setFilter(f),
            style: {
              padding: '5px 12px', minHeight: '30px', border: `1px solid ${filter === f ? d.accent : d.border}`, borderRadius: t.radius.full,
              background: filter === f ? d.accent + '14' : 'none', color: filter === f ? d.accent : d.textMuted,
              cursor: 'pointer', fontSize: t.fontSize.xs, fontWeight: filter === f ? t.fontWeight.semibold : t.fontWeight.normal, textTransform: 'capitalize',
            },
          }, f)),
        ),

        React.createElement('div', { style: { flex: 1, overflowY: 'auto', padding: t.space.lg } },
          feedbackError && React.createElement('p', { role: 'alert', style: { color: d.danger, fontSize: t.fontSize.xs, margin: `0 0 ${t.space.md}` } }, feedbackError),
          loading
            ? React.createElement('p', { style: { color: d.textMuted, fontSize: t.fontSize.sm } }, 'Loading…')
            : visible.length === 0
              ? React.createElement('p', { style: { color: d.textMuted, fontSize: t.fontSize.sm } }, 'No feedback in this filter.')
              : visible.map(item => React.createElement('div', {
                key: item.id,
                style: { padding: t.space.md, marginBottom: t.space.sm, border: `1px solid ${d.border}`, borderRadius: t.radius.md, background: d.surfaceAlt },
              },
                React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: t.space.sm, marginBottom: t.space.xs } },
                  React.createElement('span', { style: { fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, color: d.accent, border: `1px solid ${d.accent}`, borderRadius: t.radius.full, padding: '1px 8px' } }, CATEGORY_LABEL[item.category] || item.category),
                  React.createElement('span', { style: { fontSize: t.fontSize.xs, color: d.textMuted } }, relativeTime(item.created_at)),
                  (item.reply_email || item.account_email) && React.createElement('span', { style: { fontSize: t.fontSize.xs, color: d.textMuted, marginLeft: 'auto' } }, item.reply_email || item.account_email),
                ),
                React.createElement('p', { style: { margin: `0 0 ${t.space.sm}`, fontSize: t.fontSize.sm, color: d.text, whiteSpace: 'pre-wrap' } }, item.message),
                React.createElement('button', {
                  onClick: () => toggleStatus(item),
                  style: { padding: '5px 10px', minHeight: '30px', border: `1px solid ${d.border}`, borderRadius: t.radius.md, background: 'none', cursor: 'pointer', fontSize: t.fontSize.xs, color: d.textMuted },
                }, item.status === 'new' ? 'Mark reviewed' : 'Mark new'),
              )),
        ),
      ),

      tab === 'users' && React.createElement('div', { style: { flex: 1, overflowY: 'auto', padding: t.space.lg } },
        React.createElement(UsersTab),
      ),

      tab === 'usage' && React.createElement('div', { style: { flex: 1, overflowY: 'auto', padding: t.space.lg } },
        React.createElement(UsageTab),
      ),

      tab === 'ai' && React.createElement('div', { style: { flex: 1, overflowY: 'auto', padding: t.space.lg } },
        React.createElement(AiSettingsTab, { userId }),
      ),
    ),
  );
}
