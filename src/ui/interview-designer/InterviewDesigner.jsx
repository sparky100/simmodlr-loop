import { useState, useEffect, useMemo, useRef } from 'react';
import { callLLMMessages } from '../../llm/apiClient.js';
import { getStrategy, STRATEGY_LIST, suggestSwitch } from '../../llm/interview/controller.js';
import { emptyExtractedState, mergeExtractedStateDelta, collapseFormalisedVariables } from '../../llm/interview/strategyInterface.js';
import { draftElementList, draftLoops, DRAFT_ROLE_LABELS } from '../../llm/interview/formalisation.js';
import { addDraftElement, addDraftLink, draftLinkExists, draftNameTakenByOther, moveDraftElement, clearDraftLayout, editDraftElement, removeDraftElement, editDraftLink, removeDraftLink, confirmDraftElement, confirmDraftLink } from '../../llm/interview/draftEdits.js';
import { loopSentence, draftNeedsCheck, draftGaps, draftReadiness } from '../../llm/interview/draftReading.js';
import { assumptionNameFromText } from '../../engine/recordName.js';
import { getInterviewSessions, getInterviewSession, createInterviewSession, updateInterviewSession } from '../../db/models.js';
import { OPENING_TURN, parseTurnJson, assistantTurnMessage, extractedNameLookup, buildFillEquationsPrompt, dropLinksToUnknownElements } from './interviewHelpers.js';
import DraftMapPreview from './DraftMapPreview.jsx';
import DrawControls from './DrawControls.jsx';
import ConfirmDialog from '../shared/ConfirmDialog.jsx';
import ReportButton from '../shared/ReportButton.jsx';
import { useComments } from '../shared/CommentsContext.jsx';
import { CommentBadge, ThreadView } from '../shared/CommentsSection.jsx';
import { draftMapBadges } from '../shared/commentThreads.js';
import { canShowFullDraft, defaultReviewFocus, draftGroupNames, focusedDraftState, isLargeDraft, primaryRingLoop } from './draftMapLayout.js';
import t from '../shared/tokens.js';
import { useTheme } from '../shared/ThemeContext.jsx';
import { useMediaQuery } from '../shared/useMediaQuery.js';
import { speechInputSupported, speechOutputSupported, spokenText, joinDictation, speak, stopSpeaking, listen, micErrorMessage } from './speech.js';

// Backing status for a causal link, from the generic backingLinks array -
// see docs/decisions/ADR-017-interview-elicitation.md.
function linkBacking(link, backingLinks) {
  const links = (backingLinks || []).filter(a => a.targetType === 'causal_link' && a.targetId === link.id);
  if (links.length === 0) return 'unbacked';
  return links.some(a => a.recordType === 'evidence') ? 'evidenced' : 'assumed';
}

const polaritySign = value => (value === '+' || value === '-' ? value : '?');

function basisTag(item, d) {
  if (item?.basis !== 'stated' && item?.basis !== 'inferred') return null;
  return <span style={{ color: item.basis === 'inferred' ? d.warning : d.textMuted, fontSize: t.fontSize.xs }}>{` · ${item.basis}`}</span>;
}

function collectDeltaIds(delta) {
  return ['variables', 'stocks', 'flows', 'causalLinks', 'referenceModes', 'goals', 'openQuestions']
    .flatMap(key => delta?.[key] || [])
    .map(item => item?.id)
    .filter(Boolean);
}

function BoundedList({ title, items, limit = 8, renderItem }) {
  const { C: d } = useTheme();
  const [visible, setVisible] = useState(limit);
  if (!items || items.length === 0) return null;
  const shown = items.slice(0, visible);
  const remaining = items.length - shown.length;
  return (
    <div style={{ marginBottom: t.space.md }}>
      <strong style={{ fontSize: t.fontSize.sm, color: d.text }}>{`${title} (${items.length})`}</strong>
      <ul style={{ margin: '4px 0', paddingLeft: '20px', fontSize: t.fontSize.sm, color: d.text }}>
        {shown.map((item, i) => <li key={item?.id || i} style={{ marginBottom: 4 }}>{renderItem(item, i)}</li>)}
      </ul>
      {remaining > 0 && (
        <button type="button" onClick={() => setVisible(v => v + limit)}
          style={{ background: 'none', border: 'none', padding: 0, color: d.accent, cursor: 'pointer', fontSize: t.fontSize.xs, textDecoration: 'underline' }}>
          {`Show ${Math.min(limit, remaining)} more`}
        </button>
      )}
    </div>
  );
}

// Interview tab: a guided, qualitative elicitation (ADR-017). The AI asks one
// question at a time and builds up a picture of the problem's structure -
// concepts, causal links, loops, boundary and a dynamic hypothesis - without
// demanding formal model kinds, units or equations. Reviewing the structure
// shows a read-only causal map; "Formalise model in Describe" hands the draft
// to Describe, where stock/flow kinds, units and equations are assigned and
// the model is accepted into the live model.
export default function InterviewDesigner({ model, userId, modelId, onSwitchMode = null, onHandoffToDescribe = null }) {
  const { C: d } = useTheme();
  const isMobile = useMediaQuery(`(max-width: ${t.breakpoints.mobile}px)`);

  const [sessionId, setSessionId] = useState(null);
  const creatingSessionRef = useRef(null);
  const latestDraftRef = useRef(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [activeStrategy, setActiveStrategy] = useState(STRATEGY_LIST[0].id);
  const [transcript, setTranscript] = useState([]);
  const [extractedState, setExtractedState] = useState(emptyExtractedState());
  // The draft as it is right now. An AI turn takes seconds, and the person can
  // correct, remove, link or move things in the draft while it thinks; the
  // turn must merge its reply into THIS, not into the draft as it stood when
  // the question was sent, or those edits are overwritten and saved over.
  const extractedRef = useRef(extractedState);
  function applyDraft(next) { extractedRef.current = next; setExtractedState(next); }
  // Not persisted (ADR-017) - resets on reload, so the convergence and
  // switch signals take a couple of turns to reappear after resuming.
  const [recentDeltaSizes, setRecentDeltaSizes] = useState([]);
  const [input, setInput] = useState('');
  const [turnLoading, setTurnLoading] = useState(false);
  // The turn that failed, so "Try again" can send the same answer again
  // without the person retyping it or it appearing twice in the transcript.
  const [failedTurn, setFailedTurn] = useState(null);
  // Set when saving the interview to the database fails (Supabase reports that
  // as a returned `error`, not a thrown one), so the person is told rather than
  // finding the draft gone when they come back.
  const [saveProblem, setSaveProblem] = useState('');
  const [switchSuggestion, setSwitchSuggestion] = useState(null);
  const [completeDismissed, setCompleteDismissed] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewFocus, setReviewFocus] = useState({ mode: 'all', elementId: null, loopId: null });
  const [elementSearch, setElementSearch] = useState('');
  const [lastTurnIds, setLastTurnIds] = useState([]);
  const [editingElementId, setEditingElementId] = useState(null);
  const [editElementDraft, setEditElementDraft] = useState({ name: '', description: '', role: 'factor', group: '' });
  const [editingLinkId, setEditingLinkId] = useState(null);
  const [editLinkDraft, setEditLinkDraft] = useState({ polarity: 'unknown', delay: 'none' });
  const [confirmRemove, setConfirmRemove] = useState(null);
  // Mobile-only bottom sheet: the conversation gets the full panel height
  // and the draft opens on demand from the compact header.
  const [mobileDraftOpen, setMobileDraftOpen] = useState(false);
  const transcriptRef = useRef(null);
  const answerRef = useRef(null);
  // Voice (browser speech only): tap the microphone to say an answer into the
  // answer box, and optionally hear each question read aloud.
  const canListen = speechInputSupported();
  const canSpeak = speechOutputSupported();
  const [listening, setListening] = useState(false);
  const [micMessage, setMicMessage] = useState('');
  const [micStage, setMicStage] = useState('starting');
  const [readAloud, setReadAloud] = useState(() => {
    try { return canSpeak && localStorage.getItem('loop.interview.readAloud') === '1'; } catch { return false; }
  });
  const readAloudRef = useRef(readAloud);
  const listenerRef = useRef(null);
  useEffect(() => () => { listenerRef.current?.stop(); stopSpeaking(); }, []);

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
          // one element.
          applyDraft(collapseFormalisedVariables({ ...emptyExtractedState(), ...stored }));
        }
      }
      if (!cancelled) setSessionLoading(false);
    }
    load();
    return () => { cancelled = true; };
  }, [modelId]);

  // One interview turn. `userMsg` null = the opening turn: the AI asks its
  // first question and nothing is shown on the person's side.
  async function saveSession(id, updates) {
    try {
      const res = await updateInterviewSession(id, updates);
      if (res?.error) throw new Error(res.error.message || 'unknown error');
      setSaveProblem('');
      return true;
    } catch (err) {
      setSaveProblem(`Your latest changes could not be saved (${err.message}). Keep this tab open and try again in a moment.`);
      return false;
    }
  }

  async function runTurn(userMsg, strategyId = activeStrategy, priorOverride = null) {
    if (turnLoading) return;
    setTurnLoading(true);
    setSwitchSuggestion(null);
    setFailedTurn(null);
    const priorTranscript = priorOverride || transcript;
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
      const turn = strategy.buildTurnMessages({ transcript: priorTranscript, extractedState, recentDeltaSizes, existingModel: model }, userMsg || OPENING_TURN);
      let parsed;
      try {
        parsed = parseTurnJson(await callLLMMessages(turn, 1500));
      } catch (e) {
        if (!(e instanceof SyntaxError)) throw e;
        // The AI's reply wasn't valid JSON - its fault, not the answer's.
        // Ask once more before giving up. Only the last message changes, so
        // the cached start of the request is reused.
        const messages = turn.messages.map((m, i) => i === turn.messages.length - 1
          ? { ...m, content: `${m.content}\n\n(Your previous reply was not valid JSON. Reply with ONLY the JSON object described above.)` } : m);
        parsed = parseTurnJson(await callLLMMessages({ ...turn, messages }, 1500));
      }

      const { state: mergedState, deltaSize } = mergeExtractedStateDelta(extractedRef.current, parsed.extractedDelta || {});
      const newExtractedState = dropLinksToUnknownElements(mergedState, draftElementList(mergedState).map(e => e.id));
      const newRecentDeltaSizes = userMsg ? [...recentDeltaSizes, deltaSize].slice(-10) : recentDeltaSizes;
      const finalTranscript = [...newTranscript, assistantTurnMessage(parsed)];
      const addedIds = collectDeltaIds(parsed.extractedDelta || {});
      setTranscript(finalTranscript);
      applyDraft(newExtractedState);
      setUndoStack([]);
      setRecentDeltaSizes(newRecentDeltaSizes);
      if (addedIds.length) setLastTurnIds(addedIds);
      if (readAloudRef.current) speak(spokenText(finalTranscript[finalTranscript.length - 1]));

      await saveSession(currentSessionId, {
        transcript: finalTranscript,
        extracted_state: newExtractedState,
        formalised_at: null,
      });
      setSwitchSuggestion(suggestSwitch({ transcript: finalTranscript, extractedState: newExtractedState, recentDeltaSizes: newRecentDeltaSizes }, strategyId));
    } catch (err) {
      const message = err instanceof SyntaxError
        ? 'I had trouble turning that into the map on my side - press Try again, or reword your answer.'
        : `Something went wrong talking to the AI: ${err.message}`;
      setTranscript(m => [...m, { role: 'assistant', content: message, system: true }]);
      setFailedTurn({ userMsg, strategyId, prior: priorTranscript });
    } finally {
      setTurnLoading(false);
    }
  }

  function retryFailedTurn() {
    if (!failedTurn || turnLoading) return;
    const { userMsg, strategyId, prior } = failedTurn;
    runTurn(userMsg, strategyId, prior);
  }

  function toggleReadAloud() {
    const next = !readAloud;
    setReadAloud(next);
    readAloudRef.current = next;
    try { localStorage.setItem('loop.interview.readAloud', next ? '1' : '0'); } catch { /* storage unavailable */ }
    if (next) {
      // Tapped by the person, so the browser allows speech; read the last question now.
      const last = [...transcript].reverse().find(m => m.role === 'assistant' && !m.system);
      speak(spokenText(last));
    } else stopSpeaking();
  }

  function toggleListening() {
    if (listening) { listenerRef.current?.stop(); return; }
    const wasSpeaking = readAloud && typeof window !== 'undefined' && window.speechSynthesis?.speaking;
    stopSpeaking();
    setMicMessage('');
    setMicStage('starting');
    const base = input;
    setListening(true);
    listenerRef.current = listen({
      // Android can keep the phone's audio busy for a moment after speech is cut off.
      startDelayMs: wasSpeaking ? 400 : 0,
      onStage: setMicStage,
      onText: heard => setInput(joinDictation(base, heard)),
      onError: code => setMicMessage(micErrorMessage(code)),
      onEnd: () => { setListening(false); listenerRef.current = null; answerRef.current?.focus(); },
    });
  }

  function handleSend(e) {
    e?.preventDefault();
    const text = input.trim();
    if (!text || turnLoading || sessionLoading) return;
    listenerRef.current?.stop();
    stopSpeaking();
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
    if (sessionId) saveSession(sessionId, { active_strategy: newId, transcript: noteTranscript });
  }

  async function startNewInterview() {
    if (turnLoading) return;
    if (transcript.length > 0 && !window.confirm('Start a new interview? The current one stays saved, but this tab will start fresh.')) return;
    setSessionId(null);
    creatingSessionRef.current = null;
    setTranscript([]);
    applyDraft(emptyExtractedState());
    setRecentDeltaSizes([]);
    setSwitchSuggestion(null);
    setCompleteDismissed(false);
    setReviewOpen(false);
    setReviewFocus({ mode: 'all', elementId: null, loopId: null });
    setElementSearch('');
    setLastTurnIds([]);
    setEditingElementId(null);
    setEditingLinkId(null);
    setConfirmRemove(null);
    setMobileDraftOpen(false);
  }

  // Direct draft edits (correct a name/role, fix link polarity/delay, remove
  // an item) save to the Interview session immediately and clear formalised_at
  // so the Draw-map banner can point back if the draft was already formalised.
  function commitDraftEdit(nextState) {
    if (!nextState || nextState === extractedState) return;
    applyDraft(nextState);
    setSwitchSuggestion(null);
    setCompleteDismissed(false);
    if (sessionId) {
      saveSession(sessionId, {
        extracted_state: nextState,
        formalised_at: null,
      });
    } else if (modelId && userId) {
      // Drawing before any chat: the draft needs a saved session to live in.
      // One creation at a time, so quick taps don't make several sessions.
      const creating = creatingSessionRef.current
        || (creatingSessionRef.current = Promise.resolve(createInterviewSession(modelId, userId, activeStrategy)));
      creating.then(({ data } = {}) => {
        creatingSessionRef.current = null;
        if (!data?.id) return;
        setSessionId(prev => prev || data.id);
        return saveSession(data.id, { extracted_state: latestDraftRef.current, formalised_at: null });
      }).catch(() => { creatingSessionRef.current = null; });
    }
    latestDraftRef.current = nextState;
  }

  function drawVariable(name, outside) { commitUndoable(addDraftElement(extractedState, { name, outside })); }
  function drawLink(fromId, toId, polarity) { commitUndoable(addDraftLink(extractedState, { fromId, toId, polarity })); }

  function startEditingElement(el) {
    setEditingLinkId(null);
    setEditingElementId(el.id);
    setEditElementDraft({ name: el.name, description: el.description || '', role: el.role || 'factor', group: el.group || '' });
  }

  function saveElementEdit(e, el) {
    e.preventDefault();
    if (!editElementDraft.name.trim()) return;
    if (draftNameTakenByOther(extractedState, el.id, editElementDraft.name)) {
      setSaveProblem(`"${editElementDraft.name.trim()}" is already in the picture. Choose a different name.`);
      return;
    }
    commitDraftEdit(editDraftElement(extractedState, el.id, editElementDraft));
    setEditingElementId(null);
  }

  function startEditingLink(link) {
    setEditingElementId(null);
    setEditingLinkId(link.id);
    setEditLinkDraft({
      polarity: link.polarity === '+' || link.polarity === '-' ? link.polarity : 'unknown',
      delay: link.delay === 'short' || link.delay === 'long' ? link.delay : 'none',
    });
  }

  function saveLinkEdit(e, link) {
    e.preventDefault();
    commitDraftEdit(editDraftLink(extractedState, link.id, editLinkDraft));
    setEditingLinkId(null);
  }

  function requestRemoveElement(el) {
    const linkCount = (extractedState.causalLinks || [])
      .filter(link => link?.fromId === el.id || link?.toId === el.id).length;
    const refCount = (extractedState.referenceModes || []).filter(mode => mode?.variableId === el.id).length
      + (extractedState.goals || []).filter(goal => goal?.variableId === el.id).length;
    setConfirmRemove({ kind: 'element', id: el.id, name: el.name, linkCount, refCount });
  }

  function requestRemoveLink(link) {
    setConfirmRemove({
      kind: 'link', id: link.id,
      label: `${nameOf(link.fromId)} → ${nameOf(link.toId)}`,
    });
  }

  function confirmDraftRemoval() {
    if (!confirmRemove) return;
    if (confirmRemove.kind === 'element') {
      const next = removeDraftElement(extractedState, confirmRemove.id);
      commitDraftEdit(next);
      if (editingElementId === confirmRemove.id) setEditingElementId(null);
      const remainingRecent = lastTurnIds.filter(id => id !== confirmRemove.id);
      if (remainingRecent.length !== lastTurnIds.length) setLastTurnIds(remainingRecent);
      if (reviewFocus.mode === 'element' && reviewFocus.elementId === confirmRemove.id) {
        setReviewFocus(defaultReviewFocus(next, remainingRecent));
      }
    } else {
      const next = removeDraftLink(extractedState, confirmRemove.id);
      commitDraftEdit(next);
      if (editingLinkId === confirmRemove.id) setEditingLinkId(null);
    }
    setConfirmRemove(null);
  }

  function openReview() {
    setReviewFocus(defaultReviewFocus(extractedState, lastTurnIds));
    setElementSearch('');
    setReviewOpen(true);
  }

  function formaliseFromReview() {
    if (!onHandoffToDescribe) return;
    onHandoffToDescribe({
      display: 'Formalise the interview structure into a model.',
      prompt: buildFillEquationsPrompt(transcript, model, extractedState),
      protectGiven: true,
      handoffDraft: extractedState,
      interviewSessionId: sessionId,
    });
    setReviewOpen(false);
  }

  const nameOf = useMemo(() => extractedNameLookup(extractedState), [extractedState]);
  // What collaborators have said about the draft (they read it, read only,
  // through SharedInterviewDraft). Counts go on the map; the threads are
  // listed under "Comments from collaborators" so the owner can reply.
  const comments = useComments();
  const draftBadges = useMemo(() => draftMapBadges(comments?.threads), [comments?.threads]);
  const draftThreads = useMemo(() => (comments?.threads || []).filter(x => x.root.anchor_type === 'draft_element' || x.root.anchor_type === 'draft_group'), [comments?.threads]);
  const openDraftThreads = draftThreads.filter(x => x.root.status === 'open');
  const strategy = getStrategy(activeStrategy);
  const elements = useMemo(() => draftElementList(extractedState), [extractedState]);
  const loops = useMemo(() => draftLoops(extractedState), [extractedState]);
  const needsCheck = useMemo(() => draftNeedsCheck(extractedState), [extractedState]);
  const gaps = useMemo(() => draftGaps(extractedState), [extractedState]);
  const purposeText = typeof extractedState.purpose === 'string' ? extractedState.purpose.trim() : '';
  const causalLinks = extractedState.causalLinks || [];
  const referenceModes = extractedState.referenceModes || [];
  const assumptions = extractedState.assumptions || [];
  const evidence = extractedState.evidence || [];
  const goals = extractedState.goals || [];
  const openQuestions = extractedState.openQuestions || [];
  const boundary = extractedState.boundary || {};
  const hasBoundary = [boundary.inside, boundary.outside, boundary.leftOut].some(value => typeof value === 'string' && value.trim());
  const dynamicHypothesis = typeof extractedState.dynamicHypothesis === 'string' ? extractedState.dynamicHypothesis.trim() : '';

  const draftItemCount = elements.length + causalLinks.length + referenceModes.length + goals.length + assumptions.length + evidence.length + openQuestions.length;
  // Offered on content, not silence: the core items are covered and the last
  // answer added nothing, or (as before) three answers in a row added nothing.
  const readiness = draftReadiness(extractedState);
  const lastAnswerAddedNothing = recentDeltaSizes.length > 0 && recentDeltaSizes[recentDeltaSizes.length - 1] === 0;
  const looksComplete = !completeDismissed && !turnLoading && transcript.length > 0
    && draftItemCount > 0
    && ((readiness.coreMet && lastAnswerAddedNothing)
      || strategy.isConverged({ transcript, extractedState, recentDeltaSizes }));

  const inferredElements = elements.filter(e => e.basis === 'inferred');
  const inferredLinks = causalLinks.filter(l => l.basis === 'inferred');
  const busy = turnLoading || sessionLoading;
  const smallBtn = { padding: '4px 10px', fontSize: t.fontSize.sm, borderRadius: t.radius.sm, border: `1px solid ${d.border}`, background: 'none', color: d.textMuted, cursor: 'pointer' };
  const linkBtn = { background: 'none', border: 'none', padding: 0, color: d.accent, cursor: 'pointer', fontSize: 'inherit', textDecoration: 'underline' };

  const largeDraft = isLargeDraft(extractedState);
  const fullDraftAllowed = canShowFullDraft(extractedState);
  const focusResult = useMemo(
    () => focusedDraftState(extractedState, { ...reviewFocus, recentIds: lastTurnIds }),
    [extractedState, reviewFocus, lastTurnIds]
  );
  const previewState = focusResult.state;
  // The live picture beside the chat: the whole draft while it is small, and
  // the last-added neighbourhood (or a loop) once it is large.
  const liveRingLoop = useMemo(() => {
    const loop = primaryRingLoop(extractedState);
    return loop && loop.nodeIds.length <= 6 ? loop : null;
  }, [extractedState]);
  const liveState = useMemo(() => {
    if (liveRingLoop) return focusedDraftState(extractedState, { mode: 'loop', loopId: liveRingLoop.id }).state;
    if (!isLargeDraft(extractedState)) return extractedState;
    return focusedDraftState(extractedState, { ...defaultReviewFocus(extractedState, lastTurnIds), recentIds: lastTurnIds }).state;
  }, [extractedState, lastTurnIds, liveRingLoop]);
  // The tap-editable map shows every variable (a loop-only view would hide a
  // variable you have just added and not yet linked), unless the draft is large.
  const tapMapState = isLargeDraft(extractedState) ? liveState : extractedState;
  const recentElementIds = lastTurnIds.filter(id => elements.some(element => element.id === id));
  const normalizedSearch = elementSearch.trim().toLowerCase();
  const focusableElements = normalizedSearch
    ? elements.filter(element => element.name.toLowerCase().includes(normalizedSearch))
    : elements;

  // Keep the newest turn in view on phones (new message, Thinking, or a
  // completion/suggestion card). Desktop keeps its existing scrolling.
  useEffect(() => {
    if (!isMobile) return;
    const el = transcriptRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [isMobile, transcript, turnLoading, looksComplete, switchSuggestion]);

  useEffect(() => {
    if (!isMobile && mobileDraftOpen) setMobileDraftOpen(false);
  }, [isMobile, mobileDraftOpen]);

  useEffect(() => {
    if (!isMobile || !mobileDraftOpen) return undefined;
    const onKeyDown = e => {
      if (e.key === 'Escape') setMobileDraftOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isMobile, mobileDraftOpen]);

  useEffect(() => {
    if (!reviewOpen) return undefined;
    const onKeyDown = e => {
      if (e.key === 'Escape') setReviewOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [reviewOpen]);

  const renderLoopItem = (loop, interactive = false) => (
    <span>
      <strong>{loop.id}</strong> — {loop.chain}
      <span style={{ color: d.textMuted, fontSize: t.fontSize.xs }}>
        {` · ${loop.kindLabel}${loop.inferredCount ? ` · ${loop.inferredCount} inferred link${loop.inferredCount === 1 ? '' : 's'}` : ''}${loop.unknownSign ? ' · sign unresolved' : ''}`}
      </span>
      {interactive && (
        <button type="button" onClick={() => setReviewFocus({ mode: 'loop', elementId: null, loopId: loop.id })}
          style={{ ...linkBtn, fontSize: t.fontSize.xs, marginLeft: 8 }}>Focus</button>
      )}
      <div data-testid={`loop-sentence-${loop.id}`} style={{ color: d.textMuted, fontSize: t.fontSize.xs, marginTop: 2, lineHeight: 1.5 }}>{loopSentence(loop)}</div>
    </span>
  );

  const loopsSection = ({ interactive = false, limit = 8 } = {}) => (
    <BoundedList title="Loops" items={loops} limit={limit} renderItem={loop => renderLoopItem(loop, interactive)} />
  );

  const rowActionBtn = { background: 'none', border: 'none', padding: 0, color: d.accent, cursor: 'pointer', fontSize: t.fontSize.xs, textDecoration: 'underline' };
  const rowRemoveBtn = { ...rowActionBtn, color: d.danger };
  const editField = { width: '100%', boxSizing: 'border-box', padding: '4px 6px', background: d.inputBg, color: d.text, border: `1px solid ${d.border}`, borderRadius: t.radius.sm, fontSize: t.fontSize.sm };
  const editForm = { display: 'flex', flexDirection: 'column', gap: 4, margin: '4px 0', padding: 6, border: `1px solid ${d.border}`, borderRadius: t.radius.sm, background: d.surfaceAlt };
  const saveCancelRow = { display: 'flex', gap: 8, alignItems: 'center' };

  const renderElementItem = (el, { allowFocus = false, canEdit = true } = {}) => {
    if (canEdit && editingElementId === el.id) {
      return (
        <form onSubmit={e => saveElementEdit(e, el)} style={editForm}>
          <label style={{ fontSize: t.fontSize.xs, color: d.textMuted }}>Name
            <input aria-label="Element name" value={editElementDraft.name} autoFocus
              onChange={e => setEditElementDraft(v => ({ ...v, name: e.target.value }))} style={editField} />
          </label>
          <label style={{ fontSize: t.fontSize.xs, color: d.textMuted }}>Description
            <textarea aria-label="Element description" rows={2} value={editElementDraft.description}
              onChange={e => setEditElementDraft(v => ({ ...v, description: e.target.value }))}
              style={{ ...editField, resize: 'vertical', fontFamily: 'inherit' }} />
          </label>
          <label style={{ fontSize: t.fontSize.xs, color: d.textMuted }}>Role
            <select aria-label="Element role" value={editElementDraft.role}
              onChange={e => setEditElementDraft(v => ({ ...v, role: e.target.value }))} style={editField}>
              {Object.entries(DRAFT_ROLE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          {el.role !== 'outside' && (
            <label style={{ fontSize: t.fontSize.xs, color: d.textMuted }}>Section (optional)
              <input aria-label="Element section" list="draft-section-names" maxLength={40} value={editElementDraft.group}
                placeholder="For example Policy and funding"
                onChange={e => setEditElementDraft(v => ({ ...v, group: e.target.value }))} style={editField} />
              <datalist id="draft-section-names">
                {draftGroupNames(extractedState).map(g => <option key={g} value={g} />)}
              </datalist>
            </label>
          )}
          <div style={saveCancelRow}>
            <button type="submit" disabled={!editElementDraft.name.trim()} style={{ ...rowActionBtn, fontWeight: t.fontWeight.semibold }}>Save</button>
            <button type="button" onClick={() => setEditingElementId(null)} style={{ ...rowActionBtn, color: d.textMuted }}>Cancel</button>
          </div>
        </form>
      );
    }
    return (
      <>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 6px' }}>
          {allowFocus ? (
            <button type="button" onClick={() => setReviewFocus({ mode: 'element', elementId: el.id, loopId: null })}
              style={{ ...linkBtn, textAlign: 'left' }}>
              <strong>{el.name}</strong>
            </button>
          ) : <strong>{el.name}</strong>}
          <span style={{ color: d.textMuted, fontSize: t.fontSize.xs }}>{` · ${el.role === 'outside' ? 'Outside input' : el.roleLabel}`}</span>
          {el.group && el.role !== 'outside' && <span style={{ color: d.textMuted, fontSize: t.fontSize.xs }}>{` · ${el.group}`}</span>}
          {el.basis && <span style={{ color: el.basis === 'inferred' ? d.warning : d.textMuted, fontSize: t.fontSize.xs }}>{` · ${el.basis}`}</span>}
          <CommentBadge anchorType="draft_element" anchorId={el.id} />
          {canEdit && (
            <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: 6 }}>
              <button type="button" aria-label={`Edit ${el.name}`} onClick={() => startEditingElement(el)} style={rowActionBtn}>Edit</button>
              <button type="button" aria-label={`Remove ${el.name}`} onClick={() => requestRemoveElement(el)} style={rowRemoveBtn}>Remove</button>
            </span>
          )}
        </div>
        {el.description && <div style={{ color: d.textMuted, fontSize: t.fontSize.xs, marginTop: 2 }}>{el.description}</div>}
      </>
    );
  };

  const renderLinkItem = (link, { canEdit = true } = {}) => {
    const label = `${nameOf(link.fromId)} → ${nameOf(link.toId)}`;
    if (canEdit && editingLinkId === link.id) {
      return (
        <form onSubmit={e => saveLinkEdit(e, link)} style={editForm}>
          <label style={{ fontSize: t.fontSize.xs, color: d.textMuted }}>Polarity
            <select aria-label="Link polarity" value={editLinkDraft.polarity} autoFocus
              onChange={e => setEditLinkDraft(v => ({ ...v, polarity: e.target.value }))} style={editField}>
              <option value="+">+ (more cause, more effect)</option>
              <option value="-">− (more cause, less effect)</option>
              <option value="unknown">? (unsure or conditional)</option>
            </select>
          </label>
          <label style={{ fontSize: t.fontSize.xs, color: d.textMuted }}>Delay
            <select aria-label="Link delay" value={editLinkDraft.delay}
              onChange={e => setEditLinkDraft(v => ({ ...v, delay: e.target.value }))} style={editField}>
              <option value="none">No delay</option>
              <option value="short">Short delay</option>
              <option value="long">Long delay</option>
            </select>
          </label>
          <div style={saveCancelRow}>
            <button type="submit" style={{ ...rowActionBtn, fontWeight: t.fontWeight.semibold }}>Save</button>
            <button type="button" onClick={() => setEditingLinkId(null)} style={{ ...rowActionBtn, color: d.textMuted }}>Cancel</button>
          </div>
        </form>
      );
    }
    return (
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 6px' }}>
        <span>
          {`${label} (${polaritySign(link.polarity)})`}
          {basisTag(link, d)}
          {link.delay && link.delay !== 'none' && <span style={{ color: d.textMuted, fontSize: t.fontSize.xs }}>{` · ${link.delay} delay`}</span>}
          {linkBacking(link, extractedState.backingLinks) !== 'unbacked' && (
            <span style={{ color: d.textMuted, fontSize: t.fontSize.xs }}>{` · ${linkBacking(link, extractedState.backingLinks)}`}</span>
          )}
        </span>
        {canEdit && (
          <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: 6 }}>
            <button type="button" aria-label={`Edit link ${nameOf(link.fromId)} to ${nameOf(link.toId)}`} onClick={() => startEditingLink(link)} style={rowActionBtn}>Edit</button>
            <button type="button" aria-label={`Remove link ${nameOf(link.fromId)} to ${nameOf(link.toId)}`} onClick={() => requestRemoveLink(link)} style={rowRemoveBtn}>Remove</button>
          </span>
        )}
      </div>
    );
  };

  const needsCheckSection = ({ canAct = true } = {}) => needsCheck.count > 0 && (
    <div data-testid="needs-check" style={{ marginBottom: t.space.md, padding: 8, border: `1px solid ${d.warning}`, borderRadius: t.radius.sm, fontSize: t.fontSize.sm, color: d.text }}>
      <strong>{`Needs your check (${needsCheck.count})`}</strong>
      <div style={{ color: d.textMuted, fontSize: t.fontSize.xs, margin: '2px 0 4px', lineHeight: 1.4 }}>
        The AI worked these out rather than hearing them from you, or a link has no settled sign. Confirm what is right; fix or remove the rest.
      </div>
      <ul style={{ margin: 0, paddingLeft: 18 }}>
        {needsCheck.elements.map(el => (
          <li key={el.id} style={{ marginBottom: 4 }}>
            <strong>{el.name}</strong><span style={{ color: d.textMuted, fontSize: t.fontSize.xs }}> · guessed element</span>
            {canAct && (
              <span style={{ marginLeft: 8, display: 'inline-flex', gap: 6 }}>
                <button type="button" aria-label={`Confirm ${el.name}`} onClick={() => commitDraftEdit(confirmDraftElement(extractedState, el.id))} style={rowActionBtn}>Confirm</button>
                <button type="button" aria-label={`Remove ${el.name} from check list`} onClick={() => requestRemoveElement(el)} style={rowRemoveBtn}>Remove</button>
              </span>
            )}
          </li>
        ))}
        {needsCheck.links.map(link => (
          <li key={link.id} style={{ marginBottom: 4 }}>
            <strong>{`${nameOf(link.fromId)} → ${nameOf(link.toId)}`}</strong>
            <span style={{ color: link.unknownSign ? d.warning : d.textMuted, fontSize: t.fontSize.xs }}>{link.unknownSign ? ' · sign not settled' : ' · guessed link'}</span>
            {canAct && (
              <span style={{ marginLeft: 8, display: 'inline-flex', gap: 6 }}>
                {link.unknownSign
                  ? <button type="button" aria-label={`Set sign for ${nameOf(link.fromId)} to ${nameOf(link.toId)}`} onClick={() => startEditingLink(link)} style={rowActionBtn}>Set sign</button>
                  : <button type="button" aria-label={`Confirm link ${nameOf(link.fromId)} to ${nameOf(link.toId)}`} onClick={() => commitDraftEdit(confirmDraftLink(extractedState, link.id))} style={rowActionBtn}>Confirm</button>}
                <button type="button" aria-label={`Remove link ${nameOf(link.fromId)} to ${nameOf(link.toId)} from check list`} onClick={() => requestRemoveLink(link)} style={rowRemoveBtn}>Remove</button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );

  const gapsSection = () => gaps.length > 0 && (
    <div data-testid="draft-gaps" style={{ marginBottom: t.space.md, fontSize: t.fontSize.xs, color: d.textMuted, lineHeight: 1.5 }}>
      <strong style={{ fontSize: t.fontSize.sm, color: d.text }}>Not in the picture yet</strong>
      <ul style={{ margin: '2px 0 0', paddingLeft: 18 }}>
        {gaps.map(g => <li key={g}>{g}</li>)}
      </ul>
    </div>
  );

  const purposeSection = () => purposeText && (
    <div style={{ marginBottom: t.space.md, fontSize: t.fontSize.sm, color: d.text }}>
      <strong>Purpose</strong>
      <div style={{ color: d.textMuted, fontSize: t.fontSize.sm, marginTop: 2, lineHeight: 1.5 }}>{purposeText}</div>
    </div>
  );

  const renderReferenceMode = r => `${r.description || r.trendSketch || r.id}${r.variableId ? ` (${nameOf(r.variableId)})` : ''}`;
  const renderAssumption = a => a.name || assumptionNameFromText(a.text, 'Assumption');

  // Tap editing on the map: tap a variable, then the one it affects, to link
  // them; tap a link's sign to set its sign or remove it. Every edit can be undone.
  const [pickedId, setPickedId] = useState(null);
  const [pickedLinkId, setPickedLinkId] = useState(null);
  const [mapNote, setMapNote] = useState('');
  const [undoStack, setUndoStack] = useState([]);
  const [moveMode, setMoveMode] = useState(false);
  const hasLayout = !!extractedState.layout && Object.keys(extractedState.layout).length > 0;
  function moveVariable(id, pos) { commitUndoable(moveDraftElement(extractedState, id, pos)); }
  function arrangeForMe() { commitUndoable(clearDraftLayout(extractedState)); }
  function commitUndoable(next) {
    if (!next || next === extractedState) return;
    setUndoStack(stack => [...stack.slice(-19), extractedState]);
    commitDraftEdit(next);
  }
  function undoLast() {
    if (undoStack.length === 0) return;
    const previous = undoStack[undoStack.length - 1];
    setUndoStack(stack => stack.slice(0, -1));
    setPickedId(null); setPickedLinkId(null); setMapNote('');
    commitDraftEdit(previous);
  }
  function cancelPick() { setPickedId(null); setPickedLinkId(null); setMapNote(''); }
  function tapNode(id) {
    setMapNote('');
    setPickedLinkId(null);
    if (!pickedId) { setPickedId(id); return; }
    if (pickedId === id) { setPickedId(null); return; }
    if (draftLinkExists(extractedState, pickedId, id)) {
      setMapNote('That link is already drawn. Tap its sign to change it.');
    } else {
      commitUndoable(addDraftLink(extractedState, { fromId: pickedId, toId: id, polarity: 'unknown' }));
    }
    setPickedId(null);
  }
  function tapSign(linkId) {
    setMapNote('');
    setPickedId(null);
    setPickedLinkId(id => (id === linkId ? null : linkId));
  }
  const pickedLink = pickedLinkId ? (extractedState.causalLinks || []).find(l => l.id === pickedLinkId) : null;
  const mapBtn = { padding: '6px 12px', minHeight: isMobile ? '40px' : undefined, minWidth: isMobile ? '40px' : undefined, borderRadius: t.radius.sm, border: `1px solid ${d.border}`, background: 'transparent', color: d.text, cursor: 'pointer', fontSize: t.fontSize.sm, fontWeight: t.fontWeight.semibold };
  function signBtn(value, label, text) {
    const active = pickedLink && (pickedLink.polarity === value || (value === 'unknown' && pickedLink.polarity !== '+' && pickedLink.polarity !== '-'));
    return (
      <button key={value} type="button" aria-label={label} aria-pressed={!!active}
        onClick={() => commitUndoable(editDraftLink(extractedState, pickedLink.id, { polarity: value }))}
        style={{ ...mapBtn, borderColor: active ? d.accent : d.border, background: active ? d.accent : 'transparent', color: active ? d.accentText : d.text }}>{text}</button>
    );
  }
  let mapHint = mapNote || 'Tap a variable, then the one it affects. Tap a sign to change it.';
  let mapActions = null;
  if (pickedId) {
    mapHint = `Now tap what ${nameOf(pickedId)} affects.`;
    mapActions = <button type="button" onClick={cancelPick} style={mapBtn}>Cancel</button>;
  } else if (pickedLink) {
    mapHint = `${nameOf(pickedLink.fromId)} → ${nameOf(pickedLink.toId)}: choose its sign.`;
    mapActions = (
      <>
        {signBtn('+', 'Set sign plus', '+')}
        {signBtn('-', 'Set sign minus', '−')}
        {signBtn('unknown', 'Set sign not sure', '?')}
        <button type="button" onClick={() => { commitUndoable(removeDraftLink(extractedState, pickedLink.id)); setPickedLinkId(null); }}
          style={{ ...mapBtn, color: d.danger }}>Remove link</button>
        <button type="button" onClick={cancelPick} style={mapBtn}>Done</button>
      </>
    );
  } else if (moveMode) {
    mapHint = 'Drag a variable to move it. Tap Done when you have finished.';
    mapActions = (
      <>
        <button type="button" onClick={() => setMoveMode(false)} style={{ ...mapBtn, borderColor: d.accent }}>Done</button>
        {hasLayout && <button type="button" onClick={arrangeForMe} style={mapBtn}>Arrange for me</button>}
      </>
    );
  } else {
    mapActions = (
      <>
        <button type="button" onClick={() => { cancelPick(); setMoveMode(true); }} style={mapBtn}>Move variables</button>
        {hasLayout && <button type="button" onClick={arrangeForMe} style={mapBtn}>Arrange for me</button>}
        {undoStack.length > 0 && <button type="button" onClick={undoLast} style={mapBtn}>Undo</button>}
      </>
    );
  }
  const mapTap = { moveMode, onMoveEnd: moveVariable, selectedId: pickedId, selectedLinkId: pickedLinkId, hint: mapHint, hintActions: mapActions, onNodeTap: tapNode, onSignTap: tapSign, onBackgroundTap: cancelPick };

  const draftPanel = (
    <>
      {purposeSection()}
      {!reviewOpen && (
        <>
          <DrawControls d={d} isMobile={isMobile} state={extractedState} elements={elements}
            disabled={turnLoading} onAddVariable={drawVariable} onAddLink={drawLink} />
          {isMobile && elements.length >= 2 && (
            <div data-testid="phone-picture" style={{ marginBottom: t.space.md }}>
              <DraftMapPreview state={tapMapState} compact largeText height={280} testId="phone-map-preview" elementBadges={draftBadges.elements} groupBadges={draftBadges.groups} {...mapTap} />
            </div>
          )}
        </>
      )}
      {!isMobile && !reviewOpen && elements.length >= 2 && (
        <div data-testid="live-picture" style={{ marginBottom: t.space.md }}>
          <strong style={{ fontSize: t.fontSize.sm, color: d.text }}>The picture so far</strong>
          <div style={{ marginTop: 4 }}>
            <DraftMapPreview state={tapMapState} compact height={300} testId="live-map-preview" elementBadges={draftBadges.elements} groupBadges={draftBadges.groups} {...mapTap} />
          </div>
          <div style={{ marginTop: 2, fontSize: t.fontSize.xs, color: d.textMuted }}>
            {liveRingLoop ? `Loop ${liveRingLoop.id} is drawn as the ring. ` : ''}Check the picture shows everything.
          </div>
        </div>
      )}
      {needsCheckSection({ canAct: !reviewOpen })}
      {gapsSection()}
      {hasBoundary && (
        <div style={{ marginBottom: t.space.md, fontSize: t.fontSize.sm, color: d.text }}>
          <strong>Boundary</strong>
          <div style={{ color: d.textMuted, fontSize: t.fontSize.xs, marginTop: 2, lineHeight: 1.5 }}>
            {boundary.inside && <div><strong>Inside:</strong> {boundary.inside}</div>}
            {boundary.outside && <div><strong>Outside:</strong> {boundary.outside}</div>}
            {boundary.leftOut && <div><strong>Left out:</strong> {boundary.leftOut}</div>}
          </div>
        </div>
      )}
      {dynamicHypothesis && (
        <div style={{ marginBottom: t.space.md, fontSize: t.fontSize.sm, color: d.text }}>
          <strong>Dynamic hypothesis</strong>
          <div style={{ color: d.textMuted, fontSize: t.fontSize.sm, marginTop: 2, lineHeight: 1.5 }}>{dynamicHypothesis}</div>
        </div>
      )}
      <BoundedList title="What we've captured" items={elements} limit={8} renderItem={el => renderElementItem(el, { canEdit: !reviewOpen })} />
      <BoundedList title="Causal links" items={causalLinks} limit={8} renderItem={link => renderLinkItem(link, { canEdit: !reviewOpen })} />
      {loopsSection({ limit: 8 })}
      {draftThreads.length > 0 && (
        <div data-testid="draft-collaborator-comments" style={{ marginBottom: t.space.md }}>
          <strong style={{ fontSize: t.fontSize.sm, color: d.text }}>{`Comments from collaborators${openDraftThreads.length ? ` (${openDraftThreads.length} open)` : ''}`}</strong>
          <div style={{ display: 'flex', flexDirection: 'column', gap: t.space.sm, marginTop: t.space.xs }}>
            {(openDraftThreads.length ? openDraftThreads : draftThreads).map(x => <ThreadView key={x.root.id} thread={x} showAnchor />)}
          </div>
        </div>
      )}
      <BoundedList title="Reference modes" items={referenceModes} limit={6} renderItem={renderReferenceMode} />
      <BoundedList title="Goals" items={goals} limit={6} renderItem={g => g.label} />
      <BoundedList title="Assumptions" items={assumptions} limit={6} renderItem={renderAssumption} />
      <BoundedList title="Evidence" items={evidence} limit={6} renderItem={e => e.name || e.description || e.id} />
      <BoundedList title="Open questions" items={openQuestions} limit={6} renderItem={q => q.text} />
      {draftItemCount === 0 && (
        <p style={{ color: d.textMuted, fontSize: t.fontSize.sm }}>The picture you describe will build up here as the interview goes.</p>
      )}

      <div style={{ marginTop: t.space.lg, display: 'flex', flexDirection: 'column', gap: t.space.xs, alignItems: 'flex-start' }}>
        <button type="button" onClick={openReview} disabled={turnLoading || draftItemCount === 0}
          style={{ padding: '8px 16px', background: d.accent, color: d.accentText, border: 'none', borderRadius: t.radius.md, cursor: draftItemCount === 0 ? 'default' : 'pointer', fontWeight: t.fontWeight.semibold, opacity: draftItemCount === 0 ? 0.6 : 1 }}>
          Check the picture →
        </button>
        {draftItemCount > 0 && (
          <ReportButton page="interview" model={model} pictureState={extractedState} />
        )}
        <div style={{ fontSize: t.fontSize.xs, maxWidth: '380px', lineHeight: 1.4, color: d.textMuted }}>
          Check the picture, then build a model from it in Describe. Nothing changes in the model until you accept Describe&apos;s proposal.
        </div>
      </div>
    </>
  );

  const confirmDialog = confirmRemove ? (
    <ConfirmDialog
      title={confirmRemove.kind === 'element' ? 'Remove element?' : 'Remove causal link?'}
      confirmLabel={confirmRemove.kind === 'element' ? 'Remove element' : 'Remove link'}
      cancelLabel="Cancel" danger
      onClose={() => setConfirmRemove(null)}
      onConfirm={confirmDraftRemoval}
    >
      {confirmRemove.kind === 'element' ? (
        <>
          <p style={{ margin: 0 }}>{`Remove “${confirmRemove.name}” from the interview draft?`}</p>
          {confirmRemove.linkCount > 0 && (
            <p style={{ margin: 0 }}>{`${confirmRemove.linkCount} causal link${confirmRemove.linkCount === 1 ? '' : 's'} touching it will also be removed.`}</p>
          )}
          {confirmRemove.refCount > 0 && (
            <p style={{ margin: 0 }}>{`${confirmRemove.refCount} reference mode or goal${confirmRemove.refCount === 1 ? '' : 's'} will stay in the draft but no longer point to it.`}</p>
          )}
        </>
      ) : (
        <p style={{ margin: 0 }}>{`Remove the causal link “${confirmRemove.label}” from the interview draft?`}</p>
      )}
    </ConfirmDialog>
  ) : null;

  const reviewOverlay = reviewOpen && (
    <div
      role="dialog" aria-modal="true" aria-label="Check the picture" data-testid="review-structure"
      onClick={e => { if (e.target === e.currentTarget) setReviewOpen(false); }}
      style={{
        position: 'fixed', inset: 0, zIndex: (t.zIndex?.modal ?? 60) + 20,
        background: d.overlay || 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: isMobile ? 8 : 20,
      }}
    >
      <div style={{
        background: d.surface, borderRadius: t.radius.lg || t.radius.md, border: `1px solid ${d.border}`,
        width: 'min(1400px, 100%)', height: isMobile ? undefined : 'min(90vh, 880px)', maxHeight: '94vh',
        display: 'flex', flexDirection: 'column', overflow: 'hidden', padding: isMobile ? 14 : 20, boxSizing: 'border-box',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: t.space.sm, marginBottom: t.space.md, flexShrink: 0 }}>
          <strong style={{ fontSize: t.fontSize.base, color: d.text }}>Check the picture</strong>
          <button type="button" onClick={() => setReviewOpen(false)} style={{ ...smallBtn, marginLeft: 'auto' }}>Back to interview</button>
        </div>
        <div style={{
          flex: 1, minHeight: 0, display: isMobile ? 'block' : 'grid',
          gridTemplateColumns: isMobile ? undefined : 'minmax(0, 1fr) 360px', gap: t.space.lg,
          overflowY: isMobile ? 'auto' : 'hidden',
        }}>
          <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: isMobile ? undefined : 0 }}>
            {largeDraft && (
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: t.space.xs, marginBottom: t.space.xs, flexShrink: 0 }}>
                <span style={{ fontSize: t.fontSize.xs, color: d.textMuted }}>{`Viewing: ${focusResult.label}`}</span>
                {recentElementIds.length > 0 && (
                  <button type="button" onClick={() => setReviewFocus({ mode: 'recent', elementId: null, loopId: null })} style={smallBtn}>Last added</button>
                )}
                {fullDraftAllowed && (
                  <button type="button" onClick={() => setReviewFocus({ mode: 'all', elementId: null, loopId: null })} style={smallBtn}>Whole draft</button>
                )}
                {!fullDraftAllowed && <span style={{ fontSize: t.fontSize.xs, color: d.textMuted }}>{`${elements.length} elements — too large for one readable map`}</span>}
              </div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', flex: isMobile ? undefined : 1, minWidth: 0, minHeight: isMobile ? 280 : 0, height: isMobile ? 280 : undefined }}>
              <DraftMapPreview state={previewState} height={isMobile ? 280 : '100%'} elementBadges={draftBadges.elements} groupBadges={draftBadges.groups} />
            </div>
          </div>
          <div style={{ minWidth: 0, overflowY: isMobile ? 'visible' : 'auto', paddingRight: isMobile ? 0 : 4, paddingTop: isMobile ? t.space.md : 0 }}>
            {purposeSection()}
            {needsCheckSection()}
            {gapsSection()}
            {hasBoundary && (
              <div style={{ marginBottom: t.space.sm, fontSize: t.fontSize.sm, color: d.text }}>
                <strong>Boundary</strong>
                <div style={{ color: d.textMuted, fontSize: t.fontSize.xs, lineHeight: 1.5, marginTop: 2 }}>
                  {boundary.inside && <div><strong>Inside:</strong> {boundary.inside}</div>}
                  {boundary.outside && <div><strong>Outside:</strong> {boundary.outside}</div>}
                  {boundary.leftOut && <div><strong>Left out:</strong> {boundary.leftOut}</div>}
                </div>
              </div>
            )}
            {dynamicHypothesis && (
              <div style={{ marginBottom: t.space.sm, fontSize: t.fontSize.sm, color: d.text }}>
                <strong>Dynamic hypothesis</strong>
                <div style={{ color: d.textMuted, fontSize: t.fontSize.xs, lineHeight: 1.5, marginTop: 2 }}>{dynamicHypothesis}</div>
              </div>
            )}
            <div style={{ marginBottom: t.space.sm, fontSize: t.fontSize.sm, color: d.textMuted }}>
              {`${elements.length} element${elements.length === 1 ? '' : 's'} · ${causalLinks.length} causal link${causalLinks.length === 1 ? '' : 's'} · ${loops.length} loop${loops.length === 1 ? '' : 's'}`}
            </div>
            {(inferredElements.length > 0 || inferredLinks.length > 0) && (
              <div style={{ marginBottom: t.space.sm, fontSize: t.fontSize.xs, color: d.textMuted, lineHeight: 1.5 }}>
                Inferred, for you to verify: {inferredElements.length} element{inferredElements.length === 1 ? '' : 's'} and {inferredLinks.length} link{inferredLinks.length === 1 ? '' : 's'}.
              </div>
            )}
            {largeDraft ? (
              <div style={{ marginBottom: t.space.md }}>
                <strong style={{ fontSize: t.fontSize.sm, color: d.text }}>Focus on an element</strong>
                <input
                  type="search" aria-label="Find an element" placeholder="Find an element…"
                  value={elementSearch} onChange={e => setElementSearch(e.target.value)}
                  style={{ width: '100%', margin: '6px 0', padding: '5px 8px', background: d.inputBg, color: d.text, border: `1px solid ${d.border}`, borderRadius: t.radius.sm, fontSize: t.fontSize.sm, boxSizing: 'border-box' }}
                />
                <BoundedList title="Elements" items={focusableElements} limit={6} renderItem={el => renderElementItem(el, { allowFocus: true })} />
              </div>
            ) : (
              <BoundedList title="Elements" items={elements} limit={8} renderItem={el => renderElementItem(el)} />
            )}
            <BoundedList title="Causal links" items={causalLinks} limit={8} renderItem={link => renderLinkItem(link)} />
            {loopsSection({ interactive: true, limit: 8 })}
            <BoundedList title="Reference modes" items={referenceModes} limit={6} renderItem={renderReferenceMode} />
            <BoundedList title="Goals" items={goals} limit={6} renderItem={g => g.label} />
            <BoundedList title="Assumptions" items={assumptions} limit={6} renderItem={renderAssumption} />
            <BoundedList title="Open questions" items={openQuestions} limit={6} renderItem={q => q.text} />
          </div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: t.space.sm, marginTop: t.space.md, flexWrap: 'wrap', flexShrink: 0 }}>
          <button type="button" onClick={() => setReviewOpen(false)} style={smallBtn}>Back</button>
          <button type="button" onClick={formaliseFromReview} disabled={!onHandoffToDescribe || draftItemCount === 0}
            style={{ padding: '8px 16px', background: d.accent, color: d.accentText, border: 'none', borderRadius: t.radius.md, cursor: !onHandoffToDescribe ? 'default' : 'pointer', fontWeight: t.fontWeight.semibold, opacity: !onHandoffToDescribe ? 0.6 : 1 }}>
            Build the model from this →
          </button>
        </div>
      </div>
      {confirmDialog}
    </div>
  );

  return (
    <div style={{ position: isMobile ? 'relative' : undefined, display: 'flex', flexDirection: isMobile ? 'column' : 'row', height: '100%', minHeight: 0, minWidth: 0, fontFamily: t.fontFamily }}>
      {/* Chat */}
      <div style={isMobile
        ? { flex: '1 1 0%', minHeight: 0, minWidth: 0, display: 'flex', flexDirection: 'column' }
        : { width: '55%', display: 'flex', flexDirection: 'column', borderRight: `1px solid ${d.border}` }}>
        {isMobile ? (
          transcript.length > 0 || draftItemCount > 0 ? (
            <div data-testid="mobile-interview-header" style={{ display: 'flex', alignItems: 'center', gap: t.space.xs, padding: `${t.space.sm} ${t.space.md}`, borderBottom: `1px solid ${d.border}`, flexShrink: 0 }}>
              {transcript.length > 0 ? <select
                aria-label="Interview style" value={activeStrategy} disabled={busy}
                onChange={e => switchStrategy(e.target.value)}
                style={{ flex: '1 1 auto', minWidth: 0, minHeight: '36px', padding: '6px 8px', borderRadius: t.radius.sm, border: `1px solid ${d.border}`, background: d.surfaceAlt, color: d.text, fontSize: t.fontSize.sm, fontWeight: t.fontWeight.semibold }}
              >
                {STRATEGY_LIST.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select> : <span style={{ flex: '1 1 auto', fontSize: t.fontSize.sm, color: d.textMuted }}>Your drawing</span>}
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
          {sessionLoading && <p style={{ color: d.textMuted, fontSize: t.fontSize.sm }}>Loading interview session.</p>}
          {!sessionLoading && transcript.length === 0 && !turnLoading && (
            isMobile ? (
              <div data-testid="interview-start" style={{ color: d.textMuted, fontSize: t.fontSize.sm }}>
                <p style={{ marginTop: 0, lineHeight: 1.5 }}>A guided interview: the AI asks one question at a time and builds up a picture of the problem and what affects what from your answers. Pick a style to start &mdash; the first question appears straight away.</p>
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
                  <button
                    type="button" data-testid="draw-it-yourself" onClick={() => setMobileDraftOpen(true)}
                    style={{
                      textAlign: 'left', padding: '12px', borderRadius: t.radius.md, border: `1px dashed ${d.accent}`,
                      background: 'transparent', color: d.text, cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: 4,
                    }}
                  >
                    <span style={{ fontSize: t.fontSize.base, fontWeight: t.fontWeight.semibold, color: d.accent }}>Draw it yourself</span>
                    <span style={{ fontSize: t.fontSize.sm, color: d.textMuted, lineHeight: 1.4 }}>Add variables and join them with + or − arrows. You can start the interview later and it will carry on from your drawing.</span>
                  </button>
                </div>
                {onSwitchMode && (
                  <p data-testid="interview-chooser">Exploring a problem? This is the place. Already know what you want? Just{' '}
                    <button type="button" style={linkBtn} onClick={() => onSwitchMode('ai')}>Describe</button> it.</p>
                )}
              </div>
            ) : (
              <div style={{ color: d.textMuted, fontSize: t.fontSize.sm }}>
                <p style={{ marginTop: 0 }}>A guided interview: the AI asks one question at a time and builds up a picture of the problem and what affects what from your answers. Pick a style to start - the first question appears straight away.</p>
                {STRATEGY_LIST.map(s => (
                  <div key={s.id} style={{ marginBottom: t.space.sm }}>
                    <button type="button" style={{ ...linkBtn, fontWeight: t.fontWeight.semibold }} onClick={() => switchStrategy(s.id)}>Start with &quot;{s.label}&quot;</button>
                    <div>{s.premise}</div>
                  </div>
                ))}
                <p data-testid="draw-it-yourself" style={{ marginTop: t.space.sm }}>Or draw the diagram yourself: use &quot;Draw it yourself&quot; in the panel on the right. Starting an interview later carries on from your drawing.</p>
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
            const canRetry = !!failedTurn && m.system && i === transcript.length - 1;
            return <div key={i} style={{ marginBottom: t.space.md, maxWidth: isMobile ? '92%' : '85%', padding: '8px 12px', borderRadius: t.radius.md, background: m.system ? 'transparent' : d.surfaceAlt, border: m.system ? `1px dashed ${d.border}` : 'none', color: m.system ? d.textMuted : d.text, fontSize: t.fontSize.sm, lineHeight: 1.5, whiteSpace: 'pre-line' }}>
              {m.content}
              {canRetry && !turnLoading && (
                <div style={{ marginTop: 6 }}>
                  <button type="button" data-testid="interview-retry" onClick={retryFailedTurn}
                    style={{ padding: '4px 10px', border: `1px solid ${d.accent}`, borderRadius: t.radius.md, background: 'none', color: d.accent, cursor: 'pointer', fontSize: t.fontSize.xs }}>Try again</button>
                </div>
              )}
            </div>;
          })}

          {turnLoading && <div role="status" style={{ color: d.textMuted, fontSize: t.fontSize.sm }}>{transcript.length === 0 ? 'Preparing the first question.' : 'Thinking.'}</div>}

          {looksComplete && (
            <div data-testid="looks-complete" style={{ marginTop: t.space.sm, padding: t.space.sm, borderRadius: t.radius.md, border: `1px solid ${d.success}`, background: d.success + '12', fontSize: t.fontSize.sm, color: d.text }}>
              {readiness.coreMet
                ? 'The picture covers a purpose, a closed loop and the behaviour to explain. Check it, then build a model from it?'
                : 'Looks complete - the last few answers didn\u2019t add anything new. Check the picture, then build a model from it?'}
              {readiness.open.length > 0 && (
                <div data-testid="looks-complete-open" style={{ color: d.textMuted, fontSize: t.fontSize.xs, marginTop: 2 }}>
                  {`Still open: ${readiness.open.join('; ')}.`}
                </div>
              )}
              <div style={{ display: 'flex', gap: t.space.sm, marginTop: t.space.xs }}>
                <button type="button" onClick={openReview} style={{ ...smallBtn, borderColor: d.success, color: d.success }}>Check the picture</button>
                <button type="button" onClick={() => setCompleteDismissed(true)} style={smallBtn}>Keep going</button>
              </div>
            </div>
          )}

          {saveProblem && (
            <div role="alert" style={{ marginTop: t.space.sm, padding: t.space.sm, borderRadius: t.radius.md, border: `1px solid ${d.danger || d.border}`, background: d.surfaceAlt, fontSize: t.fontSize.sm, color: d.text }}>
              {saveProblem}
            </div>
          )}

          {switchSuggestion && !turnLoading && !looksComplete && (
            <div style={{ marginTop: t.space.sm, padding: t.space.sm, borderRadius: t.radius.md, border: `1px solid ${d.border}`, background: d.surfaceAlt, fontSize: t.fontSize.sm, color: d.text }}>
              {`This doesn't seem to be surfacing much new - want to try "${switchSuggestion.label}" instead?`}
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
              placeholder={transcript.length === 0 ? 'Pick a style above to get the first question' : isMobile ? 'Your answer…' : 'Your answer. (Enter to send, Shift+Enter for a new line)'}
              onChange={handleAnswerChange}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); } }}
              style={{
                flex: 1, padding: isMobile ? '8px 10px' : '8px 12px', border: `1px solid ${d.border}`,
                borderRadius: t.radius.md, fontSize: t.fontSize.base, background: d.inputBg, color: d.text,
                resize: isMobile ? 'none' : 'vertical', minHeight: isMobile ? '2.75em' : '3.5em',
                maxHeight: isMobile ? '8em' : undefined, fontFamily: 'inherit',
              }}
            />
            {canListen && (
              <button type="button" onClick={toggleListening} disabled={busy || transcript.length === 0}
                aria-pressed={listening} aria-label={listening ? 'Stop listening' : 'Say your answer'} title={listening ? 'Stop listening' : 'Say your answer'}
                style={{ padding: '8px 10px', minHeight: isMobile ? '40px' : undefined, minWidth: '40px', background: listening ? d.accent : 'transparent', color: listening ? d.accentText : d.text, border: `1px solid ${listening ? d.accent : d.border}`, borderRadius: t.radius.md, cursor: 'pointer' }}>
                {listening ? '■' : '🎤'}
              </button>
            )}
            {canSpeak && (
              <button type="button" onClick={toggleReadAloud} aria-pressed={readAloud}
                aria-label={readAloud ? 'Stop reading questions aloud' : 'Read questions aloud'} title={readAloud ? 'Reading questions aloud' : 'Read questions aloud'}
                style={{ padding: '8px 10px', minHeight: isMobile ? '40px' : undefined, minWidth: '40px', background: readAloud ? d.accent : 'transparent', color: readAloud ? d.accentText : d.text, border: `1px solid ${readAloud ? d.accent : d.border}`, borderRadius: t.radius.md, cursor: 'pointer' }}>
                {readAloud ? '🔊' : '🔈'}
              </button>
            )}
            <button type="submit" disabled={busy || !input.trim()}
              style={{ padding: isMobile ? '8px 14px' : '8px 16px', minHeight: isMobile ? '40px' : undefined, background: d.accent, color: d.accentText, border: 'none', borderRadius: t.radius.md, cursor: 'pointer', fontWeight: t.fontWeight.semibold }}>Send</button>
          </form>
        )}
        {(micMessage || listening) && (
          <div role="status" style={{ padding: '0 12px 8px', fontSize: t.fontSize.sm, color: d.textMuted }}>
            {listening ? (micStage === 'speech' ? 'Hearing you… check the words, then send.' : micStage === 'hearing' ? 'Microphone is on. Speak now.' : 'Starting the microphone…') : micMessage}
          </div>
        )}
      </div>

      {/* Draft - desktop side panel; phones open it as a bottom sheet. */}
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

      {reviewOverlay}

      {!reviewOpen && confirmDialog}
    </div>
  );
}
