import React, { useState, useEffect, useRef, useCallback } from 'react';
import t from './tokens.js';
import { useTheme } from './ThemeContext.jsx';
import { streamNarrative, isAiConfigured } from '../../llm/apiClient.js';
import { buildHelpAssistantSystemPrompt, buildHelpUserMessage } from '../../llm/helpAssistant.js';

// Real shortcuts only — do not invent ones that don't exist. Sources:
// Ctrl/Cmd+Z / +Y / Shift+Z: matchUndoRedoShortcut in src/ui/ModelDetail.jsx.
// Ctrl+Home / Ctrl+End: the sub-model collapse handler in
// src/ui/visual-designer/VisualDesigner.jsx.
// Escape: VisualDesigner.jsx (focus mode, link picking) and
// src/ui/execute/ResultsFlowReplay.jsx (zen mode).
const SHORTCUTS = [
  { keys: 'Ctrl/Cmd+Z', desc: 'Undo last change' },
  { keys: 'Ctrl/Cmd+Y', desc: 'Redo (or Shift+Ctrl/Cmd+Z)' },
  { keys: 'Ctrl+Home / Ctrl+End', desc: 'Collapse / expand the selected sub-model' },
  { keys: 'Esc', desc: 'Exit focus or zen mode, or cancel adding a causal link' },
];

const SUGGESTED_QUESTIONS = {
  library: [
    'I\'ve never used this before — where do I start?',
    'What\'s the difference between Draw, Describe, and Interview when starting a model?',
    'What\'s the difference between a Model and a Template?',
  ],
  table: [
    'How is the Dependents (Inputs) column figured out?',
    'Why can\'t I edit some Formula/Value cells?',
    'How do I bulk-edit variables with Import CSV?',
  ],
  draw: [
    'What\'s the difference between a Stock and an Auxiliary?',
    'Why can\'t I connect these two shapes?',
    'What are the causal-link arrows that keep appearing?',
    'How do I link two variables by tapping?',
  ],
  define: [
    'Do I need to fill in Subscripts and Sectors?',
    'What units should I use?',
    'Why is my Flow showing a validation error?',
  ],
  describe: [
    'How do I describe a model so the AI drafts something useful?',
    'Can I edit what the AI drafted before it\'s added to my model?',
  ],
  interview: [
    'How does the Interview tab decide what to ask next?',
    'Can I switch from Interview to Draw partway through?',
    'Can I draw the diagram myself or answer by voice?',
  ],
  ask: [
    'How is Ask different from AI Insights?',
    'Can Ask change my model?',
  ],
  run: [
    'I ran the model and the chart is empty — why?',
    'What\'s the difference between the Overlay and Per variable views?',
    'What does the Data table view show?',
  ],
  sensitivity: [
    'What\'s Sensitivity for, and when would I use it?',
    'Why can I only sweep Constants and Stocks?',
  ],
  scenarios: [
    'How is a Scenario different from just editing the model?',
    'Where do the scenarios I compare get saved?',
  ],
  fit: [
    'What data do I need before Fit to data can do anything?',
    'Will improving the fit change my model?',
  ],
  tests: [
    'What\'s the difference between a test and a goal?',
    'What does a stock balance check do?',
  ],
  dominance: [
    'What does it mean for a loop to dominate?',
    'How is this different from the Loops list on the Draw canvas?',
  ],
  assess: [
    'What do Sound, Robust, Substantiated and Readable mean?',
    'Why is my model flagged as sensitive to the step size?',
  ],
  aiInsights: [
    'Where does the AI Insights commentary come from?',
  ],
  overview: [
    'What does the Loop or Excel? card tell me?',
    'Where do the Model Assessment verdicts come from?',
  ],
  history: [
    'How do I compare two saved runs?',
    'How do I get a run\'s data out?',
  ],
  access: [
    'What does a visitor see on the published simulator?',
    'What\'s the difference between a Viewer and an Editor?',
  ],
  versions: [
    'How do I roll back to an earlier version?',
  ],
  default: [
    'What are the four building blocks?',
    'How is this different from a spreadsheet?',
    'What\'s the fastest way to build my first model?',
  ],
};

export function getSuggestedQuestions(currentTab, currentView) {
  const key = currentView === 'library' ? 'library' : (currentTab || 'default');
  return SUGGESTED_QUESTIONS[key] || SUGGESTED_QUESTIONS.default;
}

export function getWorkflowMode(currentTab, currentView) {
  if (currentView === 'library') return 'Library';
  const modes = {
    // 'table' key (internal, still matches ModelDetail's authoringMode)
    // maps to the 'Variables' label -- the Design tab's Table sub-tab was
    // renamed to "Variables" on-screen; this is what actually reaches the LLM
    // as "Current workflow mode: ..." and must match helpAssistant.js's
    // WORKFLOW MODES prose exactly.
    table: 'Variables', draw: 'Draw', define: 'Details', describe: 'Describe', interview: 'Interview', ask: 'Ask',
    run: 'Run', sensitivity: 'Sensitivity', scenarios: 'Scenarios', fit: 'FitToData', tests: 'Tests',
    dominance: 'Dominance', assess: 'Assess', aiInsights: 'AIInsights',
    overview: 'Overview', history: 'RunHistory', access: 'AccessSharing', versions: 'Versions',
  };
  return modes[currentTab] || null;
}

// Minimal Markdown rendering — numbered/bulleted lists, **bold**, and
// #/##/### headers. The system prompt's RESPONSE STYLE section doesn't ask
// the model to use headers, but longer answers reach for them anyway (e.g.
// to break up a multi-step answer into sections) — without this, a "## "
// line rendered as a literal "## Some Heading" paragraph instead of a
// heading.
const HEADER_SIZE = { 1: t.fontSize.lg, 2: t.fontSize.md, 3: t.fontSize.base };

function renderLine(line, key) {
  const parts = line.split(/(\*\*[^*]+\*\*)/g);
  return React.createElement('span', { key },
    ...parts.map((part, i) =>
      part.startsWith('**') && part.endsWith('**')
        ? React.createElement('strong', { key: i, style: { fontWeight: t.fontWeight.bold, color: 'inherit' } }, part.slice(2, -2))
        : part,
    ),
  );
}

export function MarkdownContent({ text, d }) {
  const lines = String(text || '').split('\n');
  const nodes = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '') {
      nodes.push(React.createElement('div', { key: `gap-${i}`, style: { height: 6 } }));
    } else if (/^#{1,6}\s+/.test(line)) {
      const [, hashes, rest] = line.match(/^(#{1,6})\s+(.*)$/);
      nodes.push(React.createElement('div', {
        key: i,
        style: { fontSize: HEADER_SIZE[hashes.length] || t.fontSize.sm, fontWeight: t.fontWeight.bold, color: d.text, margin: i === 0 ? '0 0 4px' : '10px 0 4px' },
      }, renderLine(rest, 0)));
    } else if (/^\d+\.\s/.test(line)) {
      const [, num, rest] = line.match(/^(\d+)\.\s(.*)$/);
      nodes.push(React.createElement('div', { key: i, style: { display: 'flex', gap: 6, marginBottom: 2 } },
        React.createElement('span', { style: { color: d.accent, fontWeight: t.fontWeight.bold, minWidth: 16 } }, `${num}.`),
        React.createElement('span', null, renderLine(rest, 0)),
      ));
    } else if (/^[-•]\s/.test(line)) {
      const rest = line.replace(/^[-•]\s/, '');
      nodes.push(React.createElement('div', { key: i, style: { display: 'flex', gap: 6, marginBottom: 2 } },
        React.createElement('span', { style: { color: d.accent, minWidth: 10 } }, '•'),
        React.createElement('span', null, renderLine(rest, 0)),
      ));
    } else {
      nodes.push(React.createElement('div', { key: i, style: { marginBottom: 2 } }, renderLine(line, 0)));
    }
  }
  return React.createElement(React.Fragment, null, ...nodes);
}

function MessageBubble({ role, content, d }) {
  const isUser = role === 'user';
  const isAssistant = role === 'assistant';
  return React.createElement('div', {
    style: {
      background: isUser ? d.accent + '22' : isAssistant ? d.bg : d.surface,
      border: `1px solid ${isUser ? d.accent + '44' : d.border}`,
      borderLeft: isAssistant ? `3px solid ${d.accent}` : 'none',
      borderRadius: t.radius.md, padding: '10px 12px', color: d.text, fontSize: t.fontSize.sm, lineHeight: 1.6,
    },
  },
    isUser && React.createElement('div', { style: { fontSize: '9px', fontWeight: t.fontWeight.bold, color: d.accent, marginBottom: 4, letterSpacing: '0.05em' } }, 'YOU'),
    isAssistant && React.createElement('div', { style: { fontSize: '9px', fontWeight: t.fontWeight.bold, color: d.textMuted, marginBottom: 4, letterSpacing: '0.05em' } }, 'ASSISTANT'),
    React.createElement('div', null, isAssistant ? React.createElement(MarkdownContent, { text: content, d }) : content),
  );
}

// Slide-in AI chat panel grounded in USER_GUIDE.md (via helpAssistant.js's
// system prompt) — replaces the former "coming soon" Help menu stub. Mirrors
// the sibling Lens app's src/ui/shared/HelpAssistant.jsx structurally
// (streaming chat, suggested questions per current tab, collapsible
// shortcuts footer), adapted to this codebase's tokens.js/ThemeContext.jsx
// and React.createElement convention. Voice input (which Lens has) is
// intentionally omitted here — out of scope for this pass.
export function HelpAssistant({ isOpen, onClose, currentTab, currentView, model = null }) {
  const { C: d } = useTheme();
  const aiConfigured = isAiConfigured();
  const [conversationHistory, setConversationHistory] = useState([]);
  const [suggestedQuestions, setSuggestedQuestions] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [currentResponse, setCurrentResponse] = useState('');
  const [error, setError] = useState(null);
  const [inputValue, setInputValue] = useState('');
  const [showShortcuts, setShowShortcuts] = useState(false);
  const conversationEndRef = useRef(null);
  const inputRef = useRef(null);
  const systemPrompt = useCallback(() => buildHelpAssistantSystemPrompt(), []);

  useEffect(() => {
    try { conversationEndRef.current?.scrollIntoView({ behavior: 'smooth' }); } catch { /* ignore scroll errors in test environments */ }
  }, [conversationHistory, currentResponse]);

  useEffect(() => {
    if (isOpen && inputRef.current) setTimeout(() => inputRef.current?.focus(), 100);
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) setSuggestedQuestions(getSuggestedQuestions(currentTab, currentView));
  }, [currentTab, currentView, isOpen]);

  useEffect(() => {
    function handleEsc(e) { if (e.key === 'Escape' && isOpen) onClose(); }
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isOpen, onClose]);

  const handleSubmit = useCallback((question) => {
    if (!question.trim() || isLoading) return;

    const userQuestion = question.trim();
    setInputValue('');
    setError(null);
    setCurrentResponse('');

    const workflowMode = getWorkflowMode(currentTab, currentView);
    // The context goes with every question, fresh: the person may have changed
    // tab or edited the model since the last one. The stored history keeps
    // only the questions, so old context never piles up in it.
    const userContent = buildHelpUserMessage(userQuestion, { workflowMode, currentTab, model: currentView === 'library' ? null : model });

    const newHistory = [...conversationHistory, { role: 'user', content: userQuestion }];
    setConversationHistory(newHistory);
    setIsLoading(true);

    const messages = [
      { role: 'system', content: systemPrompt() },
      ...conversationHistory.slice(-10),
      { role: 'user', content: userContent },
    ];

    let accumulated = '';
    streamNarrative(
      { messages, maxTokens: 800 },
      {
        onToken: token => { accumulated += token; setCurrentResponse(accumulated); },
        onComplete: () => {
          setConversationHistory(prev => [...prev, { role: 'assistant', content: accumulated }]);
          setCurrentResponse('');
          setIsLoading(false);
        },
        onError: err => {
          setError(err?.message || 'Failed to get a response from the Help Assistant');
          setIsLoading(false);
        },
      },
    );
  }, [conversationHistory, currentTab, currentView, isLoading, systemPrompt, model]);

  function handleKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSubmit(inputValue); }
  }

  if (!isOpen) return null;

  return React.createElement('div', {
    role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'help-assistant-title',
    style: {
      position: 'fixed', top: 0, right: 0, bottom: 0, width: '480px', maxWidth: '100vw',
      background: d.surface, borderLeft: `1px solid ${d.border}`, zIndex: t.zIndex.modal,
      display: 'flex', flexDirection: 'column', boxShadow: t.shadow.xl,
    },
  },
    React.createElement('div', {
      style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 18px', borderBottom: `1px solid ${d.border}`, flexShrink: 0 },
    },
      React.createElement('div', null,
        React.createElement('div', { id: 'help-assistant-title', style: { fontSize: t.fontSize.base, fontWeight: t.fontWeight.bold, color: d.text } }, 'Help'),
        React.createElement('div', { style: { fontSize: t.fontSize.xs, color: d.textMuted, marginTop: 2 } }, 'Ask about this model or how to use Loop'),
      ),
      React.createElement('button', {
        type: 'button', 'aria-label': 'Close Help', onClick: onClose,
        style: { background: 'none', border: 'none', color: d.textMuted, fontSize: '18px', cursor: 'pointer', lineHeight: 1, padding: 4 },
      }, '✕'),
    ),

    React.createElement('div', { style: { flex: 1, overflowY: 'auto', padding: '14px 18px', display: 'flex', flexDirection: 'column', gap: t.space.md } },
      !aiConfigured && React.createElement('div', { style: { fontSize: t.fontSize.sm, color: d.textMuted, lineHeight: 1.8 } },
        'AI isn\'t configured for this workspace yet, so questions can\'t be answered here — see the shortcuts below, or ask an admin to set it up.'),

      aiConfigured && conversationHistory.length === 0 && suggestedQuestions.length > 0 && React.createElement('div', {
        style: { background: d.bg, border: `1px solid ${d.border}`, borderRadius: t.radius.md, padding: t.space.md },
      },
        React.createElement('div', { style: { fontSize: t.fontSize.xs, fontWeight: t.fontWeight.bold, color: d.textMuted, marginBottom: t.space.sm } }, 'SUGGESTED QUESTIONS'),
        React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
          ...suggestedQuestions.map((q, i) => React.createElement('button', {
            key: i, type: 'button', onClick: () => handleSubmit(q),
            style: { background: d.surfaceAlt, border: `1px solid ${d.border}`, borderRadius: t.radius.sm, padding: '8px 12px', color: d.text, fontSize: t.fontSize.sm, textAlign: 'left', cursor: 'pointer' },
          }, q)),
        ),
      ),

      ...conversationHistory.map((turn, i) => React.createElement(MessageBubble, { key: i, role: turn.role, content: turn.content, d })),

      currentResponse && React.createElement(MessageBubble, { role: 'assistant', content: currentResponse, d }),

      error && React.createElement('div', {
        style: { background: d.danger + '22', border: `1px solid ${d.danger}`, borderRadius: t.radius.sm, padding: 10, color: d.danger, fontSize: t.fontSize.sm },
      }, error),

      isLoading && !currentResponse && React.createElement('div', { style: { color: d.textMuted, fontSize: t.fontSize.sm } }, 'Thinking…'),

      React.createElement('div', { ref: conversationEndRef }),
    ),

    aiConfigured && React.createElement('div', { style: { padding: '14px 18px', borderTop: `1px solid ${d.border}`, flexShrink: 0 } },
      React.createElement('div', { style: { display: 'flex', gap: t.space.sm, alignItems: 'flex-end' } },
        React.createElement('textarea', {
          ref: inputRef, 'aria-label': 'Your question', value: inputValue, onChange: e => setInputValue(e.target.value),
          rows: 2, placeholder: 'e.g. why is my chart empty?', onKeyDown: handleKeyDown, disabled: isLoading,
          style: { flex: 1, background: d.inputBg, border: `1px solid ${d.inputBorder}`, borderRadius: t.radius.sm, color: d.text, fontSize: t.fontSize.sm, padding: '8px 10px', boxSizing: 'border-box', resize: 'none' },
        }),
        React.createElement('button', {
          type: 'button', 'aria-label': 'Send', onClick: () => handleSubmit(inputValue), disabled: !inputValue.trim() || isLoading,
          style: {
            width: '36px', height: '36px', borderRadius: t.radius.full, flexShrink: 0,
            background: !inputValue.trim() || isLoading ? d.textMuted : d.accent, border: 'none',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            cursor: !inputValue.trim() || isLoading ? 'not-allowed' : 'pointer',
            opacity: !inputValue.trim() || isLoading ? 0.35 : 1, color: d.accentText, fontSize: t.fontSize.base,
          },
        }, '↑'),
      ),
    ),

    React.createElement('div', { style: { borderTop: `1px solid ${d.border}`, flexShrink: 0 } },
      React.createElement('button', {
        type: 'button', onClick: () => setShowShortcuts(s => !s),
        style: {
          width: '100%', background: 'none', border: 'none', cursor: 'pointer',
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          padding: '10px 18px', fontSize: t.fontSize.xs, fontWeight: t.fontWeight.bold,
          color: d.textMuted, letterSpacing: '0.08em', textTransform: 'uppercase',
        },
      }, 'Keyboard Shortcuts', React.createElement('span', null, showShortcuts ? '▲' : '▼')),
      showShortcuts && React.createElement('div', { style: { padding: `0 18px ${t.space.md} 18px`, display: 'flex', flexDirection: 'column', gap: t.space.sm } },
        ...SHORTCUTS.map((s, i) => React.createElement('div', {
          key: i,
          style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 0', borderBottom: i < SHORTCUTS.length - 1 ? `1px solid ${d.border}` : 'none' },
        },
          React.createElement('span', { style: { fontSize: t.fontSize.sm, color: d.text } }, s.desc),
          React.createElement('kbd', {
            style: { background: d.bg, border: `1px solid ${d.border}`, borderRadius: t.radius.sm, padding: '2px 8px', fontSize: t.fontSize.sm, fontFamily: t.fontMono, color: d.accent, fontWeight: t.fontWeight.semibold },
          }, s.keys),
        )),
      ),
    ),
  );
}

export default HelpAssistant;
