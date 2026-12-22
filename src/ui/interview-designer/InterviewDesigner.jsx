import { useState, useEffect, useMemo, useRef } from 'react';
import { callLLM } from '../../llm/apiClient.js';
import { getStrategy, STRATEGY_LIST, suggestSwitch } from '../../llm/interview/controller.js';
import { emptyExtractedState, mergeExtractedStateDelta, remapDraftIds, matchDraftToExisting, dropDuplicateLinks, collapseFormalisedVariables } from '../../llm/interview/strategyInterface.js';
import { getInterviewSessions, getInterviewSession, createInterviewSession, updateInterviewSession } from '../../db/models.js';
import { backfillCausalLinks } from '../shared/equationCausalLinks.js';
import { ensureImportedModelLayout } from '../visual-designer/layoutPipeline.js';
import { OPENING_TURN, parseTurnJson, assistantTurnMessage, extractedNameLookup, buildFillEquationsPrompt, transcriptLinesOf } from './interviewHelpers.js';
import { withChangeProvenance, normaliseProvenance } from '../../engine/provenance.js';
import t from '../shared/tokens.js';
import { useTheme } from '../shared/ThemeContext.jsx';
import { useMediaQuery } from '../shared/useMediaQuery.js';
import { NODE_LABELS } from '../../shared/nodeLabels.js';

const EXTRACTED_LIST_KEYS = [
  'stocks', 'flows', 'auxiliaries', 'constants', 'causalLinks',
  'referenceModes', 'goals', 'evidence', 'assumptions', 'backingLinks', 'openQuestions',
];

function filterUnpromoted(draft, promotedIds) {
  const out = {};
  for (const key of EXTRACTED_LIST_KEYS) out[key] = (draft[key] || []).filter(item => !promotedIds.has(item.id));
  return out;
}

const PROMOTE_LABELS = {
  stocks: n => (n === 1 ? NODE_LABELS.stock.singular.toLowerCase() : NODE_LABELS.stock.plural.toLowerCase()),
  flows: n => (n === 1 ? NODE_LABELS.flow.singular.toLowerCase() : NODE_LABELS.flow.plural.toLowerCase()),
  auxiliaries: n => (n === 1 ? NODE_LABELS.auxiliary.singular.toLowerCase() : NODE_LABELS.auxiliary.plural.toLowerCase()),
  constants: n => (n === 1 ? NODE_LABELS.constant.singular.toLowerCase() : NODE_LABELS.constant.plural.toLowerCase()),
  causalLinks: n => (n === 1 ? 'causal link' : 'causal links'),
  referenceModes: n => (n === 1 ? 'reference mode' : 'reference modes'),
  goals: n => (n === 1 ? 'goal' : 'goals'),
  evidence: n => (n === 1 ? 'evidence record' : 'evidence records'),
  assumptions: n => (n === 1 ? 'assumption' : 'assumptions'),
  backingLinks: n => (n === 1 ? 'backing link' : 'backing links'),
  openQuestions: n => (n === 1 ? 'open question' : 'open questions'),
};

// Backing status for a causal link, from the generic backingLinks array —
// see docs/decisions/ADR-017-interview-elicitation.md.
function linkBacking(link, backingLinks) {
  const links = (backingLinks || []).filter(a => a.targetType === 'causal_link' && a.targetId === link.id);
  if (links.length === 0) return 'unbacked';
  return links.some(a => a.recordType === 'evidence') ? 'evidenced' : 'assumed';
}

// Interview tab: a guided elicitation (ADR-017). The AI asks the first
// question as soon as a style is picked, knows what the model already
// contains, and finishes with a short pass for rough numbers and units.
// "Promote" adds the structure without duplicating elements the model
// already has; "Fill in equations with Describe" then hands the result to
// the Describe tab to make it run.
export default function InterviewDesigner({ model, onChange, userId, modelId, onSwitchMode = null, onHandoffToDescribe = null }) {
  const { C: d } = useTheme();
  const isMobile = useMediaQuery(`(max-width: ${t.breakpoints.mobile}px)`);

  const [sessionId, setSessionId] = useState(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [activeStrategy, setActiveStrategy] = useState(STRATEGY_LIST[0].id);
  const [transcript, setTranscript] = useState([]);
  const [extractedState, setExtractedState] = useState(emptyExtractedState());
  const [promotedIds, setPromotedIds] = useState(new Set());
  const [promotedIdMap, setPromotedIdMap] = useState({});
  // Not persisted (ADR-017) — resets on reload, so the convergence and
  // switch signals take a couple of turns to reappear after resuming.
  const [recentDeltaSizes, setRecentDeltaSizes] = useState([]);
  const [input, setInput] = useState('');
  const [turnLoading, setTurnLoading] = useState(false);
  const [switchSuggestion, setSwitchSuggestion] = useState(null);
  const [completeDismissed, setCompleteDismissed] = useState(false);
  // null | { phase: 'promoting' | 'done', tone: 'success' | 'info', message }
  const [promoteStatus, setPromoteStatus] = useState(null);
  const [justPromoted, setJustPromoted] = useState(false);
  // Mobile-only bottom sheet: the conversation gets the full panel height
  // and the draft opens on demand from the compact header.
  const [mobileDraftOpen, setMobileDraftOpen] = useState(false);
  const transcriptRef = useRef(null);
  const answerRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setSessionLoading(true);
      const { data: sessions } = await getInterviewSessions(modelId);
      const mostRecent = sessions && sessions[0];
      if (mostRecent) {
        const { data: full } = await getInterviewSession(mostRecent.id);
        if (!cancelled && full) {
          setSessionId(full.id);
          setActiveStrategy(full.active_strategy);
          setTranscript(full.transcript || []);
          const stored = full.extracted_state || {};
          // An older saved session may still hold the candidate variable a
          // stock was later formalised from; collapse it so the draft shows
          // one element and promoting cannot add two.
          setExtractedState(collapseFormalisedVariables({ ...emptyExtractedState(), ...stored }));
          setPromotedIds(new Set(stored.__promotedIds || []));
          setPromotedIdMap(stored.__promotedIdMap || {});
        }
      }
      if (!cancelled) setSessionLoading(false);
    }
    load();
    return () => { cancelled = true; };
  }, [modelId]);

  // One interview turn. `userMsg` null = the opening turn: the AI asks its
  // first question and nothing is shown on the person's side.
  async function runTurn(userMsg, strategyId = activeStrategy) {
    if (turnLoading) return;
    setTurnLoading(true);
    setSwitchSuggestion(null);
    const priorTranscript = transcript;
    const newTranscript = userMsg ? [...priorTranscript, { role: 'user', content: userMsg }] : priorTranscript;
    setTranscript(newTranscript);

    try {
      let currentSessionId = sessionId;
      if (!currentSessionId) {
        const { data, error } = await createInterviewSession(modelId, userId, strategyId);
        if (error || !data) throw new Error('Could not start the interview session.');
        currentSessionId = data.id;
        setSessionId(currentSessionId);
      }

      const strategy = getStrategy(strategyId);
      const prompt = strategy.buildTurnPrompt({ transcript: priorTranscript, extractedState, recentDeltaSizes, existingModel: model }, userMsg || OPENING_TURN);
      let parsed;
      try {
        parsed = parseTurnJson(await callLLM(prompt, 1500));
      } catch (e) {
        if (!(e instanceof SyntaxError)) throw e;
        // The AI's reply wasn't valid JSON — its fault, not the answer's.
        // Ask once more before giving up.
        parsed = parseTurnJson(await callLLM(`${prompt}\n\n(Your previous reply was not valid JSON. Reply with ONLY the JSON object described above.)`, 1500));
      }

      const { state: newExtractedState, deltaSize } = mergeExtractedStateDelta(extractedState, parsed.extractedDelta || {});
      const newRecentDeltaSizes = userMsg ? [...recentDeltaSizes, deltaSize].slice(-10) : recentDeltaSizes;
      const finalTranscript = [...newTranscript, assistantTurnMessage(parsed)];
      setTranscript(finalTranscript);
      setExtractedState(newExtractedState);
      setRecentDeltaSizes(newRecentDeltaSizes);
      setJustPromoted(false);

      await updateInterviewSession(currentSessionId, {
        transcript: finalTranscript,
        extracted_state: { ...newExtractedState, __promotedIds: [...promotedIds], __promotedIdMap: promotedIdMap },
      });
      setSwitchSuggestion(suggestSwitch({ transcript: finalTranscript, extractedState: newExtractedState, recentDeltaSizes: newRecentDeltaSizes }, strategyId));
    } catch (err) {
      const message = err instanceof SyntaxError
        ? 'I had trouble turning that into the model on my side — please send it again.'
        : `Something went wrong talking to the AI: ${err.message}`;
      setTranscript(m => [...m, { role: 'assistant', content: message, system: true }]);
    } finally {
      setTurnLoading(false);
    }
  }

  function handleSend(e) {
    e?.preventDefault();
    const text = input.trim();
    if (!text || turnLoading || sessionLoading) return;
    setInput('');
    if (isMobile && answerRef.current) answerRef.current.style.height = '';
    runTurn(text);
  }

  function handleAnswerChange(e) {
    setInput(e.target.value);
    if (isMobile && e.target.scrollHeight > 0) {
      e.target.style.height = 'auto';
      e.target.style.height = `${Math.min(e.target.scrollHeight, 112)}px`;
    }
  }

  function switchStrategy(newId) {
    if (turnLoading) return;
    if (transcript.length === 0) {
      // Nothing said yet: picking a style starts the interview in it.
      setActiveStrategy(newId);
      runTurn(null, newId);
      return;
    }
    if (newId === activeStrategy) return;
    const noteTranscript = [...transcript, { role: 'assistant', content: `Switched to ${getStrategy(newId).label}.`, system: true }];
    setActiveStrategy(newId);
    setSwitchSuggestion(null);
    setTranscript(noteTranscript);
    if (sessionId) updateInterviewSession(sessionId, { active_strategy: newId, transcript: noteTranscript });
  }

  async function startNewInterview() {
    if (turnLoading) return;
    if (transcript.length > 0 && !window.confirm('Start a new interview? The current one stays saved, but this tab will start fresh.')) return;
    setSessionId(null);
    setTranscript([]);
    setExtractedState(emptyExtractedState());
    setPromotedIds(new Set());
    setPromotedIdMap({});
    setRecentDeltaSizes([]);
    setSwitchSuggestion(null);
    setPromoteStatus(null);
    setJustPromoted(false);
    setCompleteDismissed(false);
    setMobileDraftOpen(false);
  }

  function finishPromoteStatus(status) {
    setPromoteStatus(status);
    setTimeout(() => setPromoteStatus(current => (current === status ? null : current)), 8000);
  }

  function promote() {
    if (turnLoading || promoteStatus?.phase === 'promoting') return;
    setPromoteStatus({ phase: 'promoting', tone: 'info', message: '' });
    setTimeout(runPromote, 350);
  }

  function runPromote() {
    const strategy = getStrategy(activeStrategy);
    const fullDraft = strategy.extractModel({ transcript, extractedState, recentDeltaSizes });
    const newOnly = filterUnpromoted(fullDraft, promotedIds);
    const hasContent = EXTRACTED_LIST_KEYS.some(k => (newOnly[k] || []).length > 0);
    if (!hasContent) {
      const message = 'Nothing new to promote since the last time.';
      setTranscript(m => [...m, { role: 'assistant', content: message, system: true }]);
      finishPromoteStatus({ phase: 'done', tone: 'info', message });
      return;
    }

    // Elements the model already has (by name) aren't added again; links
    // to them attach to the existing element.
    const { draft, preMapped, matchedNames } = matchDraftToExisting(newOnly, model, fullDraft, new Map(Object.entries(promotedIdMap)));
    const remapped = remapDraftIds(draft, preMapped, model.causalLinks);
    remapped.causalLinks = dropDuplicateLinks(remapped.causalLinks, model.causalLinks);
    const merged = { ...model };
    for (const key of EXTRACTED_LIST_KEYS) merged[key] = [...(model[key] || []), ...(remapped[key] || [])];
    // ensureImportedModelLayout (ADR-030): positions only the new elements.
    const laidOut = ensureImportedModelLayout({ ...merged, causalLinks: backfillCausalLinks(merged) });
    // Record accepted provenance for promoted elements and links, stripping
    // the transient `basis` field the interview draft carries.
    const promoted = withChangeProvenance({
      source: model, model: laidOut, feature: 'interview', review: 'accepted', defaultBasis: 'inferred',
    });
    onChange(promoted);

    const newlyPromotedIds = new Set(promotedIds);
    for (const key of EXTRACTED_LIST_KEYS) for (const item of newOnly[key]) newlyPromotedIds.add(item.id);
    setPromotedIds(newlyPromotedIds);
    // Retain the exact draft-ID to live-ID mapping, including metadata
    // and any causal edge which was deduplicated against the live model.
    const liveIds = new Set(EXTRACTED_LIST_KEYS.flatMap(key => (merged[key] || []).map(item => item.id)));
    const nextPromotedIdMap = Object.fromEntries([...remapped.idMap].filter(([, id]) => liveIds.has(id)));
    setPromotedIdMap(nextPromotedIdMap);
    if (sessionId) updateInterviewSession(sessionId, { extracted_state: { ...extractedState, __promotedIds: [...newlyPromotedIds], __promotedIdMap: nextPromotedIdMap } });

    const counts = EXTRACTED_LIST_KEYS.map(key => ({ key, n: (remapped[key] || []).length })).filter(c => c.n > 0);
    const summary = counts.map(c => `${c.n} ${PROMOTE_LABELS[c.key](c.n)}`).join(', ') || 'nothing new';
    const dropped = remapped.dropped || {};
    const notes = [];
    if (matchedNames.length) notes.push(`${matchedNames.length} already in the model (${matchedNames.slice(0, 4).join(', ')}${matchedNames.length > 4 ? ', …' : ''}) — linked, not added again`);
    if (dropped.unattachedReferenceModes) {
      const n = dropped.unattachedReferenceModes;
      notes.push(`${n} reference mode${n === 1 ? '' : 's'} couldn't be matched to a variable and ${n === 1 ? 'was' : 'were'} promoted unattached — edit ${n === 1 ? 'it' : 'them'} from Draw's Inspector`);
    }
    if (dropped.causalLinks) notes.push(`${dropped.causalLinks} causal link${dropped.causalLinks === 1 ? '' : 's'} skipped — couldn't resolve both ends`);
    if (dropped.backingLinks) notes.push(`${dropped.backingLinks} evidence/assumption link${dropped.backingLinks === 1 ? '' : 's'} skipped — couldn't resolve ${dropped.backingLinks === 1 ? 'its' : 'their'} target`);
    const sourceProv = normaliseProvenance(model.provenance);
    const newEntries = [
      ...Object.entries(promoted.provenance?.elements || {}).filter(([id, entry]) => !sourceProv.elements[id] && entry.basis !== 'stated'),
      ...Object.entries(promoted.provenance?.causalLinks || {}).filter(([id, entry]) => !sourceProv.causalLinks[id] && entry.basis !== 'stated'),
    ];
    if (newEntries.length) notes.push(`${newEntries.length} inferred item${newEntries.length === 1 ? '' : 's'} flagged for review in the Model panel`);

    // Every element should arrive described. The AI is told to write one for
    // each element; when it hasn't, say so at the moment of promotion rather
    // than leaving the gap inside the documentation.
    const undescribed = ['stocks', 'flows', 'auxiliaries', 'constants']
      .flatMap(key => remapped[key] || [])
      .filter(item => typeof item.description !== 'string' || item.description.trim() === '')
      .map(item => item.name);
    if (undescribed.length) {
      notes.push(`${undescribed.length} promoted element${undescribed.length === 1 ? '' : 's'} came without a description (${undescribed.slice(0, 4).join(', ')}${undescribed.length > 4 ? ', …' : ''}) — add ${undescribed.length === 1 ? 'it' : 'them'} from Draw's Inspector`);
    }

    // Units are what the unit checks and the assessor compare, so a gap is
    // named here, while the person can still say what it is measured in.
    const unitless = ['stocks', 'flows', 'auxiliaries', 'constants']
      .flatMap(key => remapped[key] || [])
      .filter(item => typeof item.units !== 'string' || item.units.trim() === '')
      .map(item => item.name);
    if (unitless.length) {
      notes.push(`${unitless.length} promoted element${unitless.length === 1 ? '' : 's'} came without units (${unitless.slice(0, 4).join(', ')}${unitless.length > 4 ? ', …' : ''}) — Describe's "Add units" fills them in`);
    }

    const message = `✓ Promoted ${summary}${notes.length ? ' — ' + notes.join('; ') : ''}.`;
    setTranscript(m => [...m, { role: 'assistant', content: message, system: true }]);
    finishPromoteStatus({ phase: 'done', tone: notes.length ? 'info' : 'success', message });
    setJustPromoted(true);
  }

  function fillInEquations() {
    onHandoffToDescribe?.({
      display: 'Fill in the equations, starting values and units for the structure from the interview.',
      prompt: buildFillEquationsPrompt(transcript, model),
      protectGiven: true,
      patchTranscript: transcriptLinesOf(transcript),
    });
  }

  const nameOf = useMemo(() => extractedNameLookup(extractedState), [extractedState]);
  const strategy = getStrategy(activeStrategy);
  const looksComplete = !completeDismissed && !turnLoading && transcript.length > 0
    && strategy.isConverged({ transcript, extractedState, recentDeltaSizes })
    && (() => {
      const pending = filterUnpromoted(strategy.extractModel({ transcript, extractedState, recentDeltaSizes }), promotedIds);
      return EXTRACTED_LIST_KEYS.some(k => (pending[k] || []).length > 0);
    })();

  const causalLinks = extractedState.causalLinks || [];
  const backedCount = causalLinks.filter(l => linkBacking(l, extractedState.backingLinks) !== 'unbacked').length;
  const statedLinks = causalLinks.filter(l => l.basis === 'stated').length;
  const inferredLinks = causalLinks.length - statedLinks;
  // Descriptions are required of every extracted element (see
  // sharedInstructions). Counting them here makes a gap visible while the
  // interview is still running, which is when it can be closed.
  const draftElements = [...(extractedState.stocks || []), ...(extractedState.flows || []), ...(extractedState.variables || [])];
  const describedCount = draftElements.filter(e => typeof e.description === 'string' && e.description.trim() !== '').length;
  const missingDescriptions = draftElements.length - describedCount;
  const withUnits = draftElements.filter(e => typeof e.units === 'string' && e.units.trim() !== '').length;
  const missingUnits = draftElements.length - withUnits;
  const busy = turnLoading || sessionLoading;
  const smallBtn = { padding: '4px 10px', fontSize: t.fontSize.sm, borderRadius: t.radius.sm, border: `1px solid ${d.border}`, background: 'none', color: d.textMuted, cursor: 'pointer' };
  const linkBtn = { background: 'none', border: 'none', padding: 0, color: d.accent, cursor: 'pointer', fontSize: 'inherit', textDecoration: 'underline' };

  const section = (title, items, fmt, withDescription = false) => items.length > 0 && (
    <div style={{ marginBottom: t.space.md }}>
      <strong style={{ fontSize: t.fontSize.sm, color: d.text }}>{`${title} (${items.length})`}</strong>
      <ul style={{ margin: '4px 0', paddingLeft: '20px', fontSize: t.fontSize.sm, color: d.text }}>
        {items.map((item, i) => {
          const description = typeof item?.description === 'string' ? item.description.trim() : '';
          return (
            <li key={i}>
              {fmt(item)}
              {(item?.basis === 'stated' || item?.basis === 'inferred') && (
                <span style={{ color: item.basis === 'inferred' ? d.warning : d.textMuted, fontSize: t.fontSize.xs }}>{` · ${item.basis}`}</span>
              )}
              {withDescription && description && (
                <div style={{ color: d.textMuted, fontSize: t.fontSize.xs, marginTop: 2 }}>{description}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );

  const draftItemCount = draftElements.length + causalLinks.length
    + (extractedState.referenceModes || []).length + (extractedState.goals || []).length + (extractedState.openQuestions || []).length;

  // Keep the newest turn in view on phones (new message, Thinking, or a
  // completion/suggestion card). Desktop keeps its existing scrolling.
  useEffect(() => {
    if (!isMobile) return;
    const el = transcriptRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [isMobile, transcript, turnLoading, looksComplete, switchSuggestion, promoteStatus]);

  useEffect(() => {
    if (!isMobile && mobileDraftOpen) setMobileDraftOpen(false);
  }, [isMobile, mobileDraftOpen]);

  useEffect(() => {
    if (!isMobile || !mobileDraftOpen) return undefined;
    const onKeyDown = e => { if (e.key === 'Escape') setMobileDraftOpen(false); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isMobile, mobileDraftOpen]);

  const draftPanel = (
    <>
      {draftElements.length > 0 && (
        <div style={{ marginBottom: t.space.md, padding: t.space.sm, borderRadius: t.radius.md, background: d.surfaceAlt, fontSize: t.fontSize.sm, color: missingDescriptions ? d.warning : d.textMuted }}>
          {missingDescriptions === 0
            ? `Descriptions: all ${draftElements.length} element${draftElements.length === 1 ? ' has' : 's have'} one.`
            : `Descriptions: ${describedCount} of ${draftElements.length} elements — ${missingDescriptions} still to write.`}
          <br />
          <span style={{ color: missingUnits ? d.warning : d.textMuted }} data-testid="units-coverage">
            {missingUnits === 0
              ? `Units: all ${draftElements.length} element${draftElements.length === 1 ? ' has' : 's have'} one.`
              : `Units: ${withUnits} of ${draftElements.length} elements — ${missingUnits} still to ask.`}
          </span>
        </div>
      )}
      {causalLinks.length > 0 && (
        <div style={{ marginBottom: t.space.md, padding: t.space.sm, borderRadius: t.radius.md, background: d.surfaceAlt, fontSize: t.fontSize.sm, color: d.textMuted }}>
          {`Evidence coverage: ${backedCount}/${causalLinks.length} causal links backed by evidence or an assumption.`}
          <br />
          {`Basis: ${statedLinks} of ${causalLinks.length} causal link${causalLinks.length === 1 ? '' : 's'} stated, ${inferredLinks} inferred.`}
        </div>
      )}
      {section(NODE_LABELS.stock.plural, extractedState.stocks || [], s => [s.name, s.initialEquation && `= ${s.initialEquation}`, s.units && `(${s.units})`].filter(Boolean).join(' '), true)}
      {section(NODE_LABELS.flow.plural, extractedState.flows || [], f => f.name, true)}
      {section('Variables', extractedState.variables || [], v => [v.name, `(${v.type})`, v.value != null && `= ${v.value}`, v.units && v.units].filter(Boolean).join(' '), true)}
      {section('Causal links', causalLinks, l => `${nameOf(l.fromId)} → ${nameOf(l.toId)} (${l.polarity}, ${linkBacking(l, extractedState.backingLinks)})`)}
      {section('Reference modes', extractedState.referenceModes || [], r => r.description)}
      {section('Goals', extractedState.goals || [], g => g.label)}
      {section('Open questions', extractedState.openQuestions || [], q => q.text)}
      {EXTRACTED_LIST_KEYS.every(k => (extractedState[k] || []).length === 0) && (extractedState.variables || []).length === 0 && (
        <p style={{ color: d.textMuted, fontSize: t.fontSize.sm }}>The structure you describe will build up here as the interview goes.</p>
      )}

      <div style={{ marginTop: t.space.lg, display: 'flex', flexDirection: 'column', gap: t.space.xs, alignItems: 'flex-start' }}>
        <button type="button" onClick={promote} disabled={turnLoading || promoteStatus?.phase === 'promoting'}
          style={{ padding: '8px 16px', background: d.success, color: '#fff', border: 'none', borderRadius: t.radius.md, cursor: 'pointer', fontWeight: t.fontWeight.semibold, opacity: promoteStatus?.phase === 'promoting' ? 0.7 : 1 }}>
          {promoteStatus?.phase === 'promoting' ? 'Promoting…' : '↑ Promote to model'}
        </button>
        <div style={{ fontSize: t.fontSize.xs, maxWidth: '380px', lineHeight: 1.4, color: d.textMuted }}>
          Promoting adds the structure to the model — anything it already has is linked, not duplicated. Equations start as placeholders until you fill them in.
        </div>
        {promoteStatus?.phase === 'done' && (
          <div role="status" style={{ fontSize: t.fontSize.sm, maxWidth: '380px', lineHeight: 1.4, color: promoteStatus.tone === 'success' ? d.success : d.textMuted }}>{promoteStatus.message}</div>
        )}
        {justPromoted && onHandoffToDescribe && (
          <button type="button" onClick={fillInEquations}
            style={{ marginTop: t.space.sm, padding: '8px 16px', background: d.accent, color: d.accentText, border: 'none', borderRadius: t.radius.md, cursor: 'pointer', fontWeight: t.fontWeight.semibold }}>
            Fill in equations with Describe →
          </button>
        )}
      </div>
    </>
  );

  return (
    <div style={{ position: isMobile ? 'relative' : undefined, display: 'flex', flexDirection: isMobile ? 'column' : 'row', height: '100%', minHeight: 0, minWidth: 0, fontFamily: t.fontFamily }}>
      {/* Chat */}
      <div style={isMobile
        ? { flex: '1 1 0%', minHeight: 0, minWidth: 0, display: 'flex', flexDirection: 'column' }
        : { width: '55%', display: 'flex', flexDirection: 'column', borderRight: `1px solid ${d.border}` }}>
        {isMobile ? (
          transcript.length > 0 ? (
            <div data-testid="mobile-interview-header" style={{ display: 'flex', alignItems: 'center', gap: t.space.xs, padding: `${t.space.sm} ${t.space.md}`, borderBottom: `1px solid ${d.border}`, flexShrink: 0 }}>
              <select
                aria-label="Interview style" value={activeStrategy} disabled={busy}
                onChange={e => switchStrategy(e.target.value)}
                style={{ flex: '1 1 auto', minWidth: 0, minHeight: '36px', padding: '6px 8px', borderRadius: t.radius.sm, border: `1px solid ${d.border}`, background: d.surfaceAlt, color: d.text, fontSize: t.fontSize.sm, fontWeight: t.fontWeight.semibold }}
              >
                {STRATEGY_LIST.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
              <button
                type="button" onClick={() => setMobileDraftOpen(true)} disabled={busy}
                style={{ ...smallBtn, minHeight: '36px', padding: '6px 10px', flexShrink: 0, color: draftItemCount > 0 ? d.accent : d.textMuted, borderColor: draftItemCount > 0 ? d.accent : d.border }}
              >{`Draft${draftItemCount > 0 ? ` (${draftItemCount})` : ''}`}</button>
              <button type="button" onClick={startNewInterview} disabled={busy} aria-label="New interview" style={{ ...smallBtn, minHeight: '36px', padding: '6px 10px', flexShrink: 0 }}>New</button>
            </div>
          ) : null
        ) : (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: t.space.xs, padding: `${t.space.sm} ${t.space.lg} 0` }}>
              {STRATEGY_LIST.map(s => {
                const active = s.id === activeStrategy && transcript.length > 0;
                return (
                  <button key={s.id} type="button" disabled={busy} onClick={() => switchStrategy(s.id)}
                    style={{
                      padding: '5px 12px', fontSize: t.fontSize.sm, borderRadius: t.radius.pill || '999px',
                      border: `1px solid ${active ? d.accent : d.border}`, background: active ? d.accent + '14' : d.surfaceAlt,
                      color: active ? d.accent : d.text, cursor: busy ? 'default' : 'pointer', fontWeight: active ? t.fontWeight.semibold : t.fontWeight.normal,
                    }}>{s.label}</button>
                );
              })}
              {transcript.length > 0 && <button type="button" onClick={startNewInterview} disabled={busy} style={{ ...smallBtn, marginLeft: 'auto' }}>New interview</button>}
            </div>
            {transcript.length > 0 && (
              <div style={{ padding: `${t.space.xs} ${t.space.lg} 0`, fontSize: t.fontSize.xs, color: d.textMuted, lineHeight: 1.4 }}>{strategy.premise}</div>
            )}
          </>
        )}

        <div ref={transcriptRef} style={{ flex: 1, overflowY: 'auto', padding: isMobile ? '12px' : t.page.gutter, boxSizing: 'border-box', width: '100%', maxWidth: t.page.prose, margin: '0 auto' }}>
          {sessionLoading && <p style={{ color: d.textMuted, fontSize: t.fontSize.sm }}>Loading interview session…</p>}
          {!sessionLoading && transcript.length === 0 && !turnLoading && (
            isMobile ? (
              <div data-testid="interview-start" style={{ color: d.textMuted, fontSize: t.fontSize.sm }}>
                <p style={{ marginTop: 0, lineHeight: 1.5 }}>A guided interview: the AI asks one question at a time and builds the model&apos;s structure from your answers. Pick a style to start &mdash; the first question appears straight away.</p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: t.space.sm, marginTop: t.space.md }}>
                  {STRATEGY_LIST.map(s => (
                    <button
                      key={s.id} type="button" onClick={() => switchStrategy(s.id)}
                      style={{
                        textAlign: 'left', padding: '12px', borderRadius: t.radius.md, border: `1px solid ${d.border}`,
                        background: d.surfaceAlt, color: d.text, cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: 4,
                      }}
                    >
                      <span style={{ fontSize: t.fontSize.base, fontWeight: t.fontWeight.semibold, color: d.accent }}>{s.label}</span>
                      <span style={{ fontSize: t.fontSize.sm, color: d.textMuted, lineHeight: 1.4 }}>{s.premise}</span>
                    </button>
                  ))}
                </div>
                {onSwitchMode && (
                  <p data-testid="interview-chooser">Exploring a problem? This is the place. Already know what you want? Just{' '}
                    <button type="button" style={linkBtn} onClick={() => onSwitchMode('ai')}>Describe</button> it.</p>
                )}
              </div>
            ) : (
              <div style={{ color: d.textMuted, fontSize: t.fontSize.sm }}>
                <p style={{ marginTop: 0 }}>A guided interview: the AI asks one question at a time and builds the model’s structure from your answers. Pick a style to start — the first question appears straight away.</p>
                {STRATEGY_LIST.map(s => (
                  <div key={s.id} style={{ marginBottom: t.space.sm }}>
                    <button type="button" style={{ ...linkBtn, fontWeight: t.fontWeight.semibold }} onClick={() => switchStrategy(s.id)}>Start with “{s.label}”</button>
                    <div>{s.premise}</div>
                  </div>
                ))}
                {onSwitchMode && (
                  <p data-testid="interview-chooser">Exploring a problem? This is the place. Already know what you want? Just{' '}
                    <button type="button" style={linkBtn} onClick={() => onSwitchMode('ai')}>Describe</button> it.</p>
                )}
              </div>
            )
          )}

          {transcript.map((m, i) => {
            if (m.role === 'user') {
              return <div key={i} style={{ marginBottom: t.space.md, marginLeft: 'auto', width: 'fit-content', maxWidth: isMobile ? '92%' : '85%', padding: '8px 12px', borderRadius: t.radius.md, background: d.accent, color: d.accentText, fontSize: t.fontSize.sm, lineHeight: 1.5, whiteSpace: 'pre-line' }}>{m.content}</div>;
            }
            if (m.question) {
              return (
                <div key={i} data-testid="interview-turn" style={{ marginBottom: t.space.md, maxWidth: isMobile ? '92%' : '85%', padding: '8px 12px', borderRadius: t.radius.md, background: d.surfaceAlt, fontSize: t.fontSize.sm, lineHeight: 1.5 }}>
                  {m.restatement && <div style={{ color: d.textMuted, marginBottom: 6, whiteSpace: 'pre-line' }}>{m.restatement}</div>}
                  <div style={{ color: d.text, fontWeight: t.fontWeight.semibold, whiteSpace: 'pre-line' }}>{m.question}</div>
                  {m.rationale && <div style={{ color: d.textMuted, fontSize: t.fontSize.xs, marginTop: 4 }}>Why: {m.rationale}</div>}
                </div>
              );
            }
            return <div key={i} style={{ marginBottom: t.space.md, maxWidth: isMobile ? '92%' : '85%', padding: '8px 12px', borderRadius: t.radius.md, background: m.system ? 'transparent' : d.surfaceAlt, border: m.system ? `1px dashed ${d.border}` : 'none', color: m.system ? d.textMuted : d.text, fontSize: t.fontSize.sm, lineHeight: 1.5, whiteSpace: 'pre-line' }}>{m.content}</div>;
          })}

          {turnLoading && <div role="status" style={{ color: d.textMuted, fontSize: t.fontSize.sm }}>{transcript.length === 0 ? 'Preparing the first question…' : 'Thinking…'}</div>}

          {looksComplete && (
            <div data-testid="looks-complete" style={{ marginTop: t.space.sm, padding: t.space.sm, borderRadius: t.radius.md, border: `1px solid ${d.success}`, background: d.success + '12', fontSize: t.fontSize.sm, color: d.text }}>
              Looks complete — the last few answers didn’t add anything new. Promote the structure to the model?
              <div style={{ display: 'flex', gap: t.space.sm, marginTop: t.space.xs }}>
                <button type="button" onClick={promote} style={{ ...smallBtn, borderColor: d.success, color: d.success }}>Promote to model</button>
                <button type="button" onClick={() => setCompleteDismissed(true)} style={smallBtn}>Keep going</button>
              </div>
            </div>
          )}

          {switchSuggestion && !turnLoading && !looksComplete && (
            <div style={{ marginTop: t.space.sm, padding: t.space.sm, borderRadius: t.radius.md, border: `1px solid ${d.border}`, background: d.surfaceAlt, fontSize: t.fontSize.sm, color: d.text }}>
              {`This doesn't seem to be surfacing much new — want to try "${switchSuggestion.label}" instead?`}
              <div style={{ display: 'flex', gap: t.space.sm, marginTop: t.space.xs }}>
                <button type="button" onClick={() => switchStrategy(switchSuggestion.id)} style={{ ...smallBtn, borderColor: d.accent, color: d.accent }}>Switch</button>
                <button type="button" onClick={() => setSwitchSuggestion(null)} style={smallBtn}>Keep going</button>
              </div>
            </div>
          )}
        </div>

        {(!isMobile || transcript.length > 0) && (
          <form
            onSubmit={handleSend}
            style={{
              padding: isMobile ? '8px 12px calc(8px + env(safe-area-inset-bottom))' : t.space.md,
              borderTop: `1px solid ${d.border}`, display: 'flex', gap: isMobile ? '8px' : t.space.sm,
              alignItems: 'flex-end', flexShrink: 0, background: isMobile ? d.surface : undefined,
            }}
          >
            <textarea
              ref={answerRef} aria-label="Your answer" rows={isMobile ? 1 : 3} value={input} disabled={busy || transcript.length === 0}
              placeholder={transcript.length === 0 ? 'Pick a style above to get the first question' : isMobile ? 'Your answer…' : 'Your answer… (Enter to send, Shift+Enter for a new line)'}
              onChange={handleAnswerChange}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); } }}
              style={{
                flex: 1, padding: isMobile ? '8px 10px' : '8px 12px', border: `1px solid ${d.border}`,
                borderRadius: t.radius.md, fontSize: t.fontSize.base, background: d.inputBg, color: d.text,
                resize: isMobile ? 'none' : 'vertical', minHeight: isMobile ? '2.75em' : '3.5em',
                maxHeight: isMobile ? '8em' : undefined, fontFamily: 'inherit',
              }}
            />
            <button type="submit" disabled={busy || !input.trim()}
              style={{ padding: isMobile ? '8px 14px' : '8px 16px', minHeight: isMobile ? '40px' : undefined, background: d.accent, color: d.accentText, border: 'none', borderRadius: t.radius.md, cursor: 'pointer', fontWeight: t.fontWeight.semibold }}>Send</button>
          </form>
        )}
      </div>

      {/* Draft — desktop side panel; phones open it as a bottom sheet. */}
      {!isMobile && (
        <div style={{ flex: 1, minWidth: 0, overflowY: 'auto', padding: t.space.lg }}>
          {draftPanel}
        </div>
      )}

      {isMobile && mobileDraftOpen && (
        <div
          data-testid="mobile-draft-overlay" role="presentation"
          onClick={e => { if (e.target === e.currentTarget) setMobileDraftOpen(false); }}
          style={{
            position: 'absolute', inset: 0, zIndex: t.zIndex?.modal ?? 50,
            background: d.overlay || 'rgba(0,0,0,0.45)', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end',
          }}
        >
          <div
            role="dialog" aria-modal="true" aria-label="Interview draft"
            style={{
              maxHeight: '82%', minHeight: '35%', background: d.surface, borderTop: `1px solid ${d.border}`,
              borderTopLeftRadius: t.radius.lg || t.radius.md, borderTopRightRadius: t.radius.lg || t.radius.md,
              display: 'flex', flexDirection: 'column', boxShadow: t.shadow?.lg || '0 -4px 24px rgba(0,0,0,0.3)', overflow: 'hidden',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: t.space.xs, padding: `10px ${t.space.md}`, borderBottom: `1px solid ${d.border}`, flexShrink: 0 }}>
              <strong style={{ fontSize: t.fontSize.base, color: d.text }}>Draft</strong>
              {draftItemCount > 0 && (
                <span style={{ fontSize: t.fontSize.xs, color: d.textMuted }}>{draftItemCount} item{draftItemCount === 1 ? '' : 's'}</span>
              )}
              <button type="button" onClick={() => setMobileDraftOpen(false)} aria-label="Close draft" style={{ ...smallBtn, marginLeft: 'auto', minHeight: '36px' }}>Close</button>
            </div>
            <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: t.space.md }}>
              {draftPanel}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
