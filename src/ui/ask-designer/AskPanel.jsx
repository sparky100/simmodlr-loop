import { useState, useEffect, useMemo, useRef } from 'react';
import { prepareAskAsync } from '../../llm/prepareAskAsync.js';
import { streamNarrative, isAiConfigured } from '../../llm/apiClient.js';
import Markdown from '../shared/Markdown.jsx';
import t from '../shared/tokens.js';
import { useTheme } from '../shared/ThemeContext.jsx';

// The "Ask" tab — a question box about the MODEL, not about a run.
//
// The Run tab's AI Insights already answers questions about a *run*
// ("why did customers peak in week 12?"). This answers questions about
// the *model* ("how does this sub-model work?", "how is this calculated?",
// "what feeds emissions?") — the questions that come when you are trying
// to understand a model you have just built, or inherited.
//
// **The AI is a narrator, not an analyst.** Three things happen before the
// model is ever called, to reduce the scope for unsupported answers:
//
//  1. The app resolves WHICH element the question is about, by matching
//     the question against the model's own element names
//     (resolveExplanationFocus). Deterministic, and it reports an
//     ambiguous name rather than picking one.
//  2. The explanation engine derives the facts about that element — the
//     derivation tree, the boundary, the loops, the evidence.
//  3. The AI is handed those FACTS and asked to say them in plain
//     language. It is never handed the raw model JSON to interpret.
//
// The chat persists per model in localStorage, like Describe's.

const STORAGE_PREFIX = 'sd.askChat.';

// Questions worth suggesting, so the tab is useful before the user has
// typed anything. Built from the model, so they name real elements.
function suggestedQuestions(model) {
  const out = [];
  const sub = (model.subModels || [])[0];
  if (sub) out.push(`How does the ${sub.name} sub-model work?`);
  const aux = (model.auxiliaries || [])[0];
  if (aux) out.push(`How is ${aux.name} calculated?`);
  const stock = (model.stocks || [])[0];
  if (stock) out.push(`What feeds ${stock.name}?`);
  out.push('What are the main feedback loops in this model?');
  out.push('What is this model trying to do?');
  return out.slice(0, 5);
}

export default function AskPanel({ model, modelId, run = null, pendingQuestion, onConsumePending }) {
  const { C: d } = useTheme();
  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [focusNote, setFocusNote] = useState(null);
  const [pending, setPending] = useState(null);
  const [partial, setPartial] = useState('');
  const [stage, setStage] = useState('');
  const [longWait, setLongWait] = useState(false);
  const requestRef = useRef(null);
  const lastQuestion = useRef('');
  useEffect(() => () => requestRef.current?.abort(), []);
  useEffect(() => {
    if (!loading) { setLongWait(false); return; }
    const timer = setTimeout(() => setLongWait(true), 10000);
    return () => clearTimeout(timer);
  }, [loading]);
  const storageKey = modelId ? `${STORAGE_PREFIX}${modelId}` : null;
  const inputRef = useRef(null);
  const bottomRef = useRef(null);

  // The chat persists per model, like Describe's — a conversation about a
  // model belongs to that model.
  useEffect(() => {
    if (!storageKey) return;
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) setHistory(JSON.parse(raw));
    } catch (_) { /* a corrupt entry is not worth failing over */ }
  }, [storageKey]);

  useEffect(() => {
    if (!storageKey) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify(history));
    } catch (_) { /* private browsing, quota — the chat still works in-session */ }
  }, [history, storageKey]);

  // A question handed over from elsewhere (the Explain panel's "Ask about
  // this"), consumed once.
  useEffect(() => {
    if (!pendingQuestion) return;
    setQuestion(pendingQuestion.question || '');
    setFocusNote(pendingQuestion.elementName ? `Asking about ${pendingQuestion.elementName}` : null);
    onConsumePending?.();
    inputRef.current?.focus();
  }, [pendingQuestion, onConsumePending]);

  useEffect(() => {
    // The optional call guards environments without scrollIntoView (jsdom,
    // older browsers) — a missing method must not break the render.
    bottomRef.current?.scrollIntoView?.({ block: 'end' });
  }, [history, loading]);

  const suggestions = useMemo(() => suggestedQuestions(model), [model]);
  const aiReady = isAiConfigured();

  function cancelAsk() {
    requestRef.current?.abort();
    requestRef.current = null;
    setLoading(false);
    setPending(null);
    setPartial('');
    setQuestion(lastQuestion.current);
  }

  async function handleAsk(text) {
    const q = (text ?? question).trim();
    if (!q || requestRef.current) return;
    const controller = new AbortController();
    requestRef.current = controller;
    lastQuestion.current = q;
    setQuestion('');
    setError(null);
    setPartial('');
    setPending(q);
    setStage('Preparing the model context…');
    setLoading(true);
    try {
      const context = await prepareAskAsync(model, q, controller.signal, run);
      if (controller.signal.aborted) return;
      setFocusNote(context.ambiguous
        ? `"${q}" could match more than one element — the answer below is about the model as a whole`
        : context.focus ? `Asking about ${context.focus}${context.runNote ? ` · ${context.runNote}` : ''}` : context.runNote ? `Asking about the whole model · ${context.runNote}` : null);
      setStage('Preparing your answer…');
      let answer = '';
      await new Promise((resolve, reject) => {
        controller.signal.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), { once: true });
        streamNarrative({ messages: [{ role: 'user', content: context.prompt }], maxTokens: 700, feature: 'ask_model' }, {
          signal: controller.signal,
          onToken: token => {
            if (controller.signal.aborted) return;
            answer += token;
            setPartial(answer);
          },
          onComplete: resolve,
          onError: reject,
        }).catch(reject);
      });
      if (!answer.trim()) throw new Error('No answer was returned. Please retry.');
      if (!controller.signal.aborted) setHistory(h => [...h, { q, a: answer, focus: context.focus }]);
    } catch (e) {
      if (!controller.signal.aborted) {
        setError(e?.message || 'The question could not be answered. Please try again.');
        setQuestion(q);
      }
    } finally {
      if (requestRef.current === controller) {
        requestRef.current = null;
        setLoading(false);
        setPending(null);
        setPartial('');
      }
    }
  }

  const inputStyle = {
    flex: 1, minWidth: 'min(200px, 100%)', padding: '8px 10px', border: `1px solid ${d.border}`,
    borderRadius: t.radius.md, fontSize: t.fontSize.sm, background: d.inputBg, color: d.text,
    fontFamily: 'inherit',
  };
  const buttonStyle = {
    padding: '8px 16px', background: d.accent, color: d.accentText, border: 'none',
    borderRadius: t.radius.md, cursor: loading ? 'default' : 'pointer', fontSize: t.fontSize.sm,
    fontWeight: t.fontWeight.semibold, whiteSpace: 'nowrap',
  };

  return (
    <div style={{ padding: `${t.space.lg} clamp(16px, 4vw, 48px)`, maxWidth: t.page.prose, margin: '0 auto', width: '100%', boxSizing: 'border-box' }}>
      <h2 style={{ fontSize: t.fontSize.lg, fontWeight: t.fontWeight.semibold, color: d.text, margin: '0 0 4px' }}>Ask about this model</h2>
      <p style={{ fontSize: t.fontSize.xs, color: d.textMuted, margin: `0 0 ${t.space.lg}`, lineHeight: 1.5 }}>
        Ask how any part of the model works — how something is calculated, what feeds it, what a
        sub-model takes in and feeds out. The answers are read from the model itself: the
        structure and the evidence behind each element are worked out first, and the wording is
        added afterwards. Where the model does not say, the answer says so.
      </p>

      {!aiReady && (
        <div
          role="status"
          style={{ border: `1px solid ${d.warning}`, background: t.alpha(d.warning, 0.1), borderRadius: t.radius.md, padding: t.space.md, marginBottom: t.space.md, fontSize: t.fontSize.sm, color: d.text }}
        >
          <strong style={{ color: d.warning }}>AI is not configured.</strong>{' '}
          An administrator needs to set the AI provider in Admin → AI Settings before this can
          answer anything. The model's own structure is still readable without it — the Draw
          canvas's Inspector has a &ldquo;How this works&rdquo; section that needs no AI at all.
        </div>
      )}

      {history.length === 0 && (
        <div style={{ marginBottom: t.space.lg }}>
          <div style={{ fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, color: d.textMuted, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: t.space.sm }}>
            Try one of these
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: t.space.sm }}>
            {suggestions.map(s => (
              <button
                key={s}
                onClick={() => handleAsk(s)}
                disabled={loading || !aiReady}
                style={{
                  padding: '6px 12px', border: `1px solid ${d.border}`, borderRadius: 999,
                  background: 'none', cursor: loading || !aiReady ? 'default' : 'pointer',
                  fontSize: t.fontSize.xs, color: d.text,
                }}
              >{s}</button>
            ))}
          </div>
        </div>
      )}

      {history.length > 0 && (
        <div style={{ marginBottom: t.space.lg }}>
          {history.map((item, i) => (
            <div key={i} style={{ marginBottom: t.space.lg }}>
              <p style={{ fontWeight: t.fontWeight.medium, fontSize: t.fontSize.sm, color: d.accent, margin: '0 0 4px' }}>{item.q}</p>
              {item.focus && (
                <p style={{ fontSize: '11px', color: d.textMuted, margin: '0 0 4px' }}>{`About ${item.focus}`}</p>
              )}
              <Markdown text={item.a} d={d} style={{ marginLeft: '12px' }} />
            </div>
          ))}
        </div>
      )}

      {focusNote && !loading && (
        <p style={{ fontSize: '11px', color: d.textMuted, margin: '0 0 4px' }}>{focusNote}</p>
      )}

      {error && (
        <div><button onClick={() => handleAsk(lastQuestion.current)} style={buttonStyle}>Retry</button><p role="alert" style={{ fontSize: t.fontSize.xs, color: d.danger, margin: '0 0 6px' }}>{error}</p></div>
      )}

      {loading && (
        <div aria-busy="true" style={{ marginBottom: t.space.md }}>
          <p style={{ color: d.accent, fontWeight: t.fontWeight.medium }}>{pending}</p>
          {partial && <Markdown text={partial} d={d} />}
          <p role="status" aria-live="polite" style={{ fontSize: t.fontSize.xs, color: d.textMuted }}>{longWait ? 'Still working…' : stage}</p>
          <button onClick={cancelAsk} style={{ ...buttonStyle, background: d.surfaceAlt, color: d.text }}>Cancel</button>
        </div>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: t.space.sm, alignItems: 'flex-start' }}>
        <input
          ref={inputRef}
          type="text"
          value={question}
          onChange={e => setQuestion(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') handleAsk(); }}
          placeholder="How does this sub-model work? How is this calculated?"
          aria-label="Ask a question about this model"
          disabled={!aiReady}
          style={{ ...inputStyle, opacity: aiReady ? 1 : 0.6 }}
        />
        <button onClick={() => handleAsk()} disabled={loading || !question.trim() || !aiReady} style={{ ...buttonStyle, opacity: loading || !question.trim() || !aiReady ? 0.6 : 1 }}>
          {loading ? '…' : 'Ask'}
        </button>
      </div>

      {history.length > 0 && !loading && (
        <button
          onClick={() => setHistory([])}
          style={{ background: 'none', border: 'none', padding: '8px 0 0', cursor: 'pointer', fontSize: t.fontSize.xs, color: d.textMuted }}
        >Clear this conversation</button>
      )}

      <div ref={bottomRef} />
    </div>
  );
}
