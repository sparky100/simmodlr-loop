// ui/shared/AiKeyPanel.jsx — "Your AI key" in Settings. One key serves Flow, Loop and Lens.
import React, { useState, useEffect, useCallback } from 'react';
import t from './tokens.js';
import { useTheme } from './ThemeContext.jsx';
import { fetchUserAiKeyStatus, saveUserAiKey, removeUserAiKey, fetchAiPolicyStatus, describeAiPolicy } from '../../llm/userKey.js';

export default function AiKeyPanel() {
  const { C: d } = useTheme();
  const [status, setStatus] = useState(null); // null while loading
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null); // { kind: 'ok' | 'error', text }

  const [policy, setPolicy] = useState(''); // plain sentence about trial / own-key rules
  const refresh = useCallback(async () => {
    setStatus(await fetchUserAiKeyStatus());
    setPolicy(describeAiPolicy(await fetchAiPolicyStatus()));
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  const run = async (action, okText, onOk) => {
    setBusy(true); setMessage(null);
    const result = await action();
    setBusy(false);
    if (result.ok) { onOk?.(); setMessage({ kind: 'ok', text: okText }); refresh(); }
    else setMessage({ kind: 'error', text: result.message });
  };
  const btn = primary => ({
    padding: `${t.space.xs} ${t.space.md}`, borderRadius: t.radius.md, cursor: 'pointer', fontSize: t.fontSize.sm,
    border: `1px solid ${primary ? d.accent : d.border}`, background: primary ? d.accent : 'none', color: primary ? d.surface : d.text,
  });
  const small = { fontSize: t.fontSize.xs, color: d.textMuted, lineHeight: 1.5, margin: 0 };

  return (
    <div data-testid="ai-key-panel" style={{ display: 'flex', flexDirection: 'column', gap: t.space.sm, borderTop: `1px solid ${d.border}`, paddingTop: t.space.lg }}>
      <div style={{ fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, color: d.textMuted, textTransform: 'uppercase', letterSpacing: '0.06em' }}>Your AI key</div>
      <p style={small}>
        Help is always free. For design and analysis AI you can use your own Anthropic key.
        One key works in Flow, Loop and Lens. It is stored encrypted and never shown again.
      </p>
      {policy && <p style={{ ...small, color: d.text }} data-testid="ai-policy-line">{policy}</p>}
      {status === null && <p style={small}>Checking…</p>}
      {status?.set && (
        <div style={{ display: 'flex', alignItems: 'center', gap: t.space.sm, flexWrap: 'wrap' }}>
          <span style={{ fontSize: t.fontSize.sm, color: d.text }}>Key set, ends {status.last4}</span>
          <button type="button" style={btn(false)} disabled={busy} onClick={() => run(removeUserAiKey, 'Key removed.')}>Remove key</button>
        </div>
      )}
      {status && (
        <div style={{ display: 'flex', gap: t.space.sm, flexWrap: 'wrap' }}>
          <input
            type="password" autoComplete="off" spellCheck={false}
            aria-label="Anthropic key" placeholder="sk-ant-…"
            value={draft} onChange={e => setDraft(e.target.value)}
            style={{ flex: '1 1 160px', minWidth: 0, padding: t.space.xs, fontSize: t.fontSize.sm, background: d.surface, color: d.text, border: `1px solid ${d.border}`, borderRadius: t.radius.sm }}
          />
          <button type="button" style={btn(true)} disabled={busy || !draft.trim()}
            onClick={() => run(() => saveUserAiKey(draft), 'Key saved.', () => setDraft(''))}>
            {status.set ? 'Replace key' : 'Save key'}
          </button>
        </div>
      )}
      {message && <p role="alert" style={{ ...small, color: message.kind === 'ok' ? d.success : d.danger }}>{message.text}</p>}
    </div>
  );
}
