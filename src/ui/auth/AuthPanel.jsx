import React, { useState } from 'react';
import { supabase } from '../../db/supabase.js';
import t from '../shared/tokens.js';
import { useTheme } from '../shared/ThemeContext.jsx';

// What brought a signed-out visitor to the sign-in page, read from the link
// they followed. Used only to explain why an account is being asked for.
export function describeIncomingLink({ hash = '', pathname = '', storedModelId = null, storedImport = null } = {}) {
  if (hash.startsWith('#import') || storedImport) return { kind: 'import' };
  const m = pathname.match(/^\/project\/([^/]+)/);
  const id = m ? m[1] : storedModelId;
  if (id) return { kind: 'model', publicPath: `/s/${id}` };
  return null;
}

function readIncomingLink() {
  let storedModelId = null; let storedImport = null;
  try {
    storedModelId = sessionStorage.getItem('loop:pendingDeepLinkModelId');
    storedImport = sessionStorage.getItem('loop:pendingImportLink');
  } catch { /* storage unavailable */ }
  return describeIncomingLink({ hash: window.location.hash, pathname: window.location.pathname, storedModelId, storedImport });
}

function ReassuranceItem(d, title, body) {
  return React.createElement('div', { key: title, style: { marginBottom: t.space.md } },
    React.createElement('div', { style: { fontSize: t.fontSize.sm, fontWeight: t.fontWeight.bold, color: d.text, marginBottom: 2 } }, title),
    React.createElement('div', { style: { fontSize: t.fontSize.sm, color: d.textMuted, lineHeight: 1.6 } }, body),
  );
}

export default function AuthPanel({ onAuth }) {
  const { C: d } = useTheme();
  const [mode, setMode]       = useState('signin');
  const [email, setEmail]     = useState('');
  const [password, setPassword] = useState('');
  const [error, setError]     = useState('');
  const [loading, setLoading] = useState(false);
  const [incoming] = useState(readIncomingLink);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const { data, error: authError } = mode === 'signin'
        ? await supabase.auth.signInWithPassword({ email, password })
        : await supabase.auth.signUp({ email, password });
      if (authError) { setError(authError.message); return; }
      if (data.session) onAuth(data.session);
      else if (mode === 'signup') setError('Check your email to confirm your account.');
    } finally {
      setLoading(false);
    }
  }

  const inputStyle = {
    width: '100%', boxSizing: 'border-box',
    padding: '10px 12px',
    background: d.inputBg,
    border: `1px solid ${d.inputBorder}`,
    borderRadius: t.radius.md,
    fontSize: t.fontSize.base,
    color: d.text,
      };

  return React.createElement('div', {
    style: { minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: t.space.xl, background: d.bg, fontFamily: t.fontFamily, padding: t.space.lg, boxSizing: 'border-box' },
  },
    React.createElement('div', {
      // 380px on comfortable screens, but never wider than the viewport
      // itself — a bare fixed width overflows anything narrower than 380px.
      style: { background: d.surface, borderRadius: t.radius.lg, padding: t.space.xxl, boxShadow: t.shadow.xl, width: '380px', maxWidth: '100%', boxSizing: 'border-box', border: `1px solid ${d.border}` },
    },
      React.createElement('div', { style: { textAlign: 'center', marginBottom: t.space.xl } },
        React.createElement('h1', { style: { margin: '0 0 4px', fontSize: t.fontSize.xxl, fontWeight: t.fontWeight.bold, color: d.accent } }, 'Loop'),
        React.createElement('p', { style: { margin: 0, fontSize: t.fontSize.sm, color: d.textMuted } },
          mode === 'signin' ? 'Sign in to your account' : 'Create your account'),
        React.createElement('p', { style: { margin: `${t.space.md}px 0 0`, fontSize: t.fontSize.sm, color: d.textMuted, lineHeight: 1.6 } },
          'Loop lets you build a system dynamics model (stocks, flows and feedback loops), run it, and see which feedback loop drives the behaviour. It runs in your web browser.'),
      ),
      incoming && React.createElement('div', {
        'data-testid': 'auth-incoming',
        style: { background: d.bg, border: `1px solid ${d.border}`, borderRadius: t.radius.md, padding: t.space.md, marginBottom: t.space.lg, fontSize: t.fontSize.sm, lineHeight: 1.6, color: d.text },
      },
        incoming.kind === 'import'
          ? 'You followed a link that adds a model to your Loop library. Loop needs to know whose library to put it in, so it asks you to sign in or create an account first. Nothing is added until you have looked at it and confirmed.'
          : React.createElement(React.Fragment, null,
            'You followed a link to open a model in Loop. Opening it here needs an account, so Loop can save your work and check what you have been given access to. ',
            React.createElement('strong', null, 'If the model was published as a simulator, you can run it now without an account: '),
            React.createElement('a', { href: incoming.publicPath, style: { color: d.accent, fontWeight: t.fontWeight.bold } }, 'open the public simulator'), '.'),
      ),
      React.createElement('form', { onSubmit: handleSubmit },
        React.createElement('div', { style: { marginBottom: t.space.md } },
          React.createElement('label', { style: { display: 'block', fontSize: t.fontSize.sm, fontWeight: t.fontWeight.medium, marginBottom: t.space.xs, color: d.textMuted } }, 'Email'),
          React.createElement('input', { type: 'email', value: email, onChange: e => setEmail(e.target.value), required: true, style: inputStyle }),
        ),
        React.createElement('div', { style: { marginBottom: t.space.lg } },
          React.createElement('label', { style: { display: 'block', fontSize: t.fontSize.sm, fontWeight: t.fontWeight.medium, marginBottom: t.space.xs, color: d.textMuted } }, 'Password'),
          React.createElement('input', { type: 'password', value: password, onChange: e => setPassword(e.target.value), required: true, style: inputStyle }),
        ),
        error && React.createElement('p', { style: { color: d.danger, fontSize: t.fontSize.sm, marginBottom: t.space.md } }, error),
        React.createElement('button', {
          type: 'submit', disabled: loading,
          style: {
            width: '100%', padding: '11px',
            background: d.accent, color: d.accentText,
            border: 'none', borderRadius: t.radius.md,
            fontSize: t.fontSize.base, fontWeight: t.fontWeight.bold,
            cursor: loading ? 'default' : 'pointer', letterSpacing: '0.02em',
          },
        }, loading ? 'Please wait…' : mode === 'signin' ? 'Sign In' : 'Create Account'),
      ),
      React.createElement('p', { style: { textAlign: 'center', marginTop: t.space.lg, fontSize: t.fontSize.sm, color: d.textMuted } },
        mode === 'signin' ? "Don't have an account? " : 'Already have an account? ',
        React.createElement('a', {
          href: '#', style: { color: d.accent, textDecoration: 'none', fontWeight: t.fontWeight.medium },
          onClick: e => { e.preventDefault(); setMode(mode === 'signin' ? 'signup' : 'signin'); setError(''); },
        }, mode === 'signin' ? 'Sign up' : 'Sign in'),
      ),
    ),
    React.createElement('div', { style: { width: '380px', maxWidth: '100%', boxSizing: 'border-box' } },
      ReassuranceItem(d, 'Why an account?',
        'An account lets Loop save your models and runs and keep them yours. You do not need one to run a model someone has published as a simulator.'),
      ReassuranceItem(d, 'What does it cost?',
        'Creating an account is free, and Loop does not ask for card details. For AI features other than Help you can already use your own Anthropic key (in Settings). AI is free for everyone at the moment, but using your own key may become required; Help stays free.'),
      ReassuranceItem(d, 'What is stored, and who can see it?',
        "Your email address, a password (kept in scrambled form), and the models, runs and scenarios you save. A model is private to you until you make it public, invite someone to it, or publish it; its saved runs are visible only to you and people you invite. Loop's own screens give administrators no way to open your private models, but as with any online service, whoever runs the database could technically read what is stored. The people who run Loop can see your email address. If you use an AI feature, what you type, plus the details and results of the model it is working on, are sent to Anthropic to get an answer."),
      ReassuranceItem(d, 'What happens next?',
        'You enter an email address and a password, and Loop emails you a link to confirm the address. Then you can sign in.'),
    ),
  );
}
