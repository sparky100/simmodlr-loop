import { useState, useEffect, useMemo, useRef } from 'react';
import { callLLM, callModelBuilder } from '../../llm/apiClient.js';
import { extractJson } from '../../llm/extractJson.js';
import { buildIncrementalEditPrompt, parseIncrementalEditResponse, applyIncrementalProposal, shouldTryIncrementalEdit } from './incrementalEdits.js';
import { buildAIDesignerPrompt, buildAIDesignerSuggestionsPrompt } from '../../llm/prompts.js';
import { validateModel } from '../../engine/validator.js';
import VisualDesigner from '../visual-designer/VisualDesigner.jsx';
import ModelSummaryCard, { MODEL_SUMMARY_KIND, isModelSummaryMessage } from './ModelSummaryCard.jsx';
import {
  normalizeModelVars, parseModelJson, isEmptyModel, diffModels, prepareEffectiveProposal, guessesToAssumptions,
  quickTestRun, loadChat, saveChat,
} from './describeHelpers.js';
import { descriptionGaps, proposalReading } from './describeReading.js';
import { equationNamesBlock } from './equationNames.js';
import { buildEquationPatchPrompt, applyEquationPatch } from './equationPatch.js';
import { findMissingUnits, buildUnitsPatchPrompt, applyUnitsPatch } from './unitsPass.js';
import { findPlaceholders, buildAddEquationsPrompt, protectGivenValues, checkReferenceModes } from './addEquations.js';
import { formatValidationReport, copyText } from '../../reports/validationReport.js';
import { extractBasisFields, withChangeProvenance, aiProvenanceSummary, aiProvenanceItems } from '../../engine/provenance.js';
import { mergeDraftExtras } from '../../llm/interview/formalisation.js';
import { LoopNameError } from '../../engine/loopPaths.js';
import t from '../shared/tokens.js';
import { useTheme } from '../shared/ThemeContext.jsx';
import { IconSparkles, IconCheck, IconCircleX, IconClipboard } from '../shared/Icon.jsx';
import { useMediaQuery } from '../shared/useMediaQuery.js';
import { NODE_LABELS } from '../../shared/nodeLabels.js';

const STATIC_SUGGESTIONS = [
  `Add a new ${NODE_LABELS.stock.singular.toLowerCase()} or ${NODE_LABELS.flow.singular.toLowerCase()}`,
  'Introduce a feedback loop',
  'Add a policy lever to test',
  'Simplify the model',
];

const CORRECTION_REQUEST = (errors, model) => `The model above has these validation errors. Fix them by editing that model — keep everything that is already correct — and return the complete corrected JSON. Equations must use the EXACT variable names defined in stocks/flows/auxiliaries/constants (e.g. "Injury status", not injury_status; a name with spaces is written in double quotes with the spaces, "Training load", never Training_load). Do not ask a clarifying question here.${model ? `\n\n${equationNamesBlock(model)}` : ''}\n\nErrors:\n- ${errors.join('\n- ')}`;

// Describe tab: chat on the left, a preview of the proposed model on the
// right. Every generated model goes through the same steps — parse (one
// retry), clean up names, validate, self-correct once by editing the failed
// model, quick test run — and is then shown as a diff against the current
// model. A model that still fails validation is kept (with its errors, a
// copy button and "Accept anyway"), never thrown away.
//
// pendingPrompt: optional { id, display, prompt } — sent once, as if the
// user had typed it (the Interview's "Fill in equations" handoff). `display`
// is the short text shown in the chat; `prompt` is what the AI receives.
export default function AIDesigner({ model, onChange, pendingPrompt = null, onSwitchMode = null, onInterviewFormalised = null }) {
  const { C: d } = useTheme();
  const isMobile = useMediaQuery(`(max-width: ${t.breakpoints.mobile}px)`);
  const [messages, setMessages] = useState(() => loadChat(model.id));
  const [input, setInput] = useState('');
  const [phase, setPhase] = useState(null); // null | status text while working
  const [candidate, setCandidate] = useState(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [candidateSource, setCandidateSource] = useState(null);
  const [candidateInterviewSessionId, setCandidateInterviewSessionId] = useState(null);
  const [candidateErrors, setCandidateErrors] = useState([]);
  const [testRun, setTestRun] = useState(null);
  const [fillInfo, setFillInfo] = useState(null); // { kept, restored } after an Add equations proposal
  const [patchInfo, setPatchInfo] = useState(null); // { applied, blocked, structureProblems } for an equations-only proposal
  const [behaviour, setBehaviour] = useState([]); // reference-mode checks on the proposal
  const [saveGuesses, setSaveGuesses] = useState(true);
  const [previewTab, setPreviewTab] = useState('changes');
  const [copyStatus, setCopyStatus] = useState(null);
  const [suggestions, setSuggestions] = useState(STATIC_SUGGESTIONS);
  const [suggestLoading, setSuggestLoading] = useState(false);
  const handledPending = useRef(null);
  const [gapNudge, setGapNudge] = useState(null); // { text, gaps } before a new model is built
  const [failedTurn, setFailedTurn] = useState(null); // { displayText, promptText, opts } after an error reply

  const loading = phase !== null;
  const hasExistingModel = !isEmptyModel(model);

  useEffect(() => { saveChat(model.id, messages); }, [model.id, messages]);

  // Greet with a summary of the existing model instead of an empty chat, so
  // Describe reads as editing "this model" rather than starting over.
  useEffect(() => {
    if (hasExistingModel && messages.length === 0) {
      setMessages([{ role: 'assistant', kind: MODEL_SUMMARY_KIND, content: '' }]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model.id]);

  useEffect(() => {
    if (!pendingPrompt || handledPending.current === pendingPrompt.id || loading) return;
    handledPending.current = pendingPrompt.id;
    generate(pendingPrompt.display, pendingPrompt.prompt, {
      forceFullModel: true, protectGiven: !!pendingPrompt.protectGiven,
      patch: pendingPrompt.patchTranscript ? { transcriptLines: pendingPrompt.patchTranscript } : null,
      interviewSessionId: pendingPrompt.interviewSessionId || null,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingPrompt?.id]);

  const say = content => setMessages(m => [...m, { role: 'assistant', content }]);

  async function fetchTailoredSuggestions() {
    if (suggestLoading) return;
    setSuggestLoading(true);
    try {
      const text = await callLLM(buildAIDesignerSuggestionsPrompt(model), 500);
      const parsed = extractJson(text, { open: '[' });
      if (Array.isArray(parsed) && parsed.length > 0) setSuggestions(parsed);
    } catch {
      // Keep the existing (static) suggestions on failure.
    } finally {
      setSuggestLoading(false);
    }
  }

  // One model-builder call, parsed — with one retry when the reply isn't
  // complete JSON (usually a cut-off reply on a big model).
  async function requestModel(prompt, retryContext, history) {
    const text = await callModelBuilder(prompt);
    try {
      return parseModelJson(text);
    } catch (e) {
      console.error('AIDesigner: JSON parse failed, retrying', e);
      const retry = await callModelBuilder(buildAIDesignerPrompt(
        'Your previous response could not be parsed as JSON (it may have been cut off or contained a syntax error). Return ONLY the complete, valid JSON object for the model — no commentary, no markdown fences.',
        retryContext, history,
      ));
      return parseModelJson(retry);
    }
  }

  // Equations-only: the AI returns a patch, the app applies only the allowed
  // fields (see equationPatch.js), so structure cannot change. One retry with
  // the validation errors, keeping whichever answer has fewer.
  async function requestPatchedModel(source, patchOptions) {
    // Units only: the same patch discipline, a smaller reply, no validation
    // retry (it fills one field, so it cannot add errors).
    if (patchOptions?.mode === 'units') {
      const { mode, only, ...rest } = patchOptions;
      const ask = async errors => {
        const text = await callModelBuilder(buildUnitsPatchPrompt(source, { ...rest, only, errors }));
        return parseModelJson(text);
      };
      let json;
      try { json = await ask([]); } catch (e) {
        if (!(e instanceof SyntaxError)) throw e;
        json = await ask(['Your previous response could not be parsed as JSON. Return ONLY the complete JSON object.']);
      }
      return applyUnitsPatch(source, json, { only });
    }
    const ask = async (options) => {
      const text = await callModelBuilder(buildEquationPatchPrompt(source, { ...patchOptions, ...options }));
      let json;
      try { json = parseModelJson(text); } catch (e) {
        if (!(e instanceof SyntaxError)) throw e;
        json = parseModelJson(await callModelBuilder(buildEquationPatchPrompt(source, { ...patchOptions, ...options, errors: ['Your previous response could not be parsed as JSON. Return ONLY the complete JSON object.'] })));
      }
      return { json, result: applyEquationPatch(source, json) };
    };
    let best = await ask({});
    let errors = validateModel(best.result.model).errors;
    if (errors.length && best.result.applied.length) {
      setPhase('Fixing validation errors…');
      try {
        const retry = await ask({ errors, previous: best.json });
        const after = validateModel(retry.result.model).errors;
        if (after.length <= errors.length) best = retry;
      } catch (e) {
        console.error('AIDesigner: equations-only correction failed', e);
      }
    }
    return best.result;
  }

  async function generate(displayText, promptText = displayText, { forceFullModel = false, protectGiven = false, patch = null, interviewSessionId = null, retry = false } = {}) {
    const sourceAtRequest = model;
    const opts = { forceFullModel, protectGiven, patch, interviewSessionId };
    setFailedTurn(null);
    // The model-summary greeting is UI only: the prompt already carries the
    // whole current model, so it isn't sent again as chat history.
    let prior = messages;
    if (retry) {
      // Try again: drop the error reply, keep the person's message, and send
      // the same request without repeating it in the chat.
      let lastUser = -1;
      messages.forEach((m, i) => { if (m.role === 'user') lastUser = i; });
      prior = lastUser >= 0 ? messages.slice(0, lastUser) : messages;
      setMessages(m => { const i = m.map(x => x.role).lastIndexOf('user'); return i >= 0 ? m.slice(0, i + 1) : m; });
    }
    const history = prior.filter(m => !isModelSummaryMessage(m));
    if (!retry) setMessages(m => [...m, { role: 'user', content: displayText }]);
    setCandidate(null);
    setCandidateSource(null);
    setCandidateInterviewSessionId(interviewSessionId);
    setCandidateErrors([]);
    setTestRun(null);
    setFillInfo(null);
    setPatchInfo(null);
    setBehaviour([]);
    setCopyStatus(null);
    setPhase(patch?.mode === 'units' ? 'Choosing units…' : patch ? 'Writing equations…' : 'Generating model…');
    const withRequest = [...history, { role: 'user', content: promptText }];
    try {
      let parsed;
      let usedOperations = false;
      // A small edit needs neither the entire existing model as LLM output
      // nor a replacement write. The MCP engine applies an explicit edit plan
      // to the original model, keeping untouched fields and layout intact.
      let patched = null;
      if (patch) {
        patched = await requestPatchedModel(sourceAtRequest, patch);
        parsed = patched.model;
        usedOperations = true; // already a clean copy of the source; no name clean-up beyond normalizeModelVars below
        setPatchInfo({ applied: patched.applied, blocked: patched.blocked, structureProblems: patched.structureProblems });
        if (!patched.applied.length) {
          const why = patched.blocked.length ? ` ${patched.blocked.length} suggestion${patched.blocked.length === 1 ? ' was' : 's were'} blocked: ${patched.blocked.slice(0, 4).map(b => `${b.name} (${b.reason})`).join('; ')}.` : '';
          if (patch.mode === 'units') { say(`I couldn't add any units.${why}`); return; }
          say(`Equations-only mode made no change.${why}${patched.structureProblems.length ? `\n\nStructure problems noticed (not changed):\n${patched.structureProblems.map(p => `- ${p}`).join('\n')}` : ''}`);
          return;
        }
      }
      if (!patch && !forceFullModel && hasExistingModel && shouldTryIncrementalEdit(promptText, sourceAtRequest)) {
        setPhase('Planning targeted edit…');
        try {
          const planText = await callLLM(buildIncrementalEditPrompt(promptText, sourceAtRequest), 1800);
          const operations = parseIncrementalEditResponse(planText);
          if (operations) {
            const changed = applyIncrementalProposal(sourceAtRequest, operations);
            // An operation must not introduce validation failures. If it does,
            // fall back to the existing full-model correction workflow.
            const before = new Set(validateModel(sourceAtRequest).errors);
            const introduced = validateModel(changed.model).errors.filter(e => !before.has(e));
            if (!introduced.length) {
              parsed = changed.model;
              usedOperations = true;
            }
          }
        } catch (e) {
          // The planner is intentionally conservative: a malformed or
          // unsupported plan can never mutate the source. Full-model editing
          // remains available for richer or ambiguous changes.
          console.warn('Describe incremental edit unavailable; using full model', e);
        }
      }
      if (!usedOperations && !patch) {
        setPhase('Generating model…');
        try {
          parsed = await requestModel(buildAIDesignerPrompt(promptText, sourceAtRequest, history), sourceAtRequest, withRequest);
        } catch (e) {
          if (e instanceof SyntaxError) {
            say('Sorry, I couldn’t generate a complete model for that description. You can try again, or simplify it or break it into smaller pieces.');
            setFailedTurn({ displayText, promptText, opts });
            return;
          }
          throw e;
        }
      }

      if (parsed.clarifyingQuestion) { say(parsed.clarifyingQuestion); return; }
      if (parsed.error) { say(parsed.error); return; }

      if (!usedOperations || patch) normalizeModelVars(parsed);
      if (patched) parsed.parameterGuesses = patched.guesses;
      let final = parsed;
      let { errors } = validateModel(parsed);

      if (errors.length > 0 && !patch) {
        // Self-correction: hand the AI the model it just wrote as the thing
        // to edit, so it fixes the listed problems instead of regenerating
        // blind from the error list alone.
        setPhase('Fixing validation errors…');
        try {
          const corrected = await requestModel(buildAIDesignerPrompt(CORRECTION_REQUEST(errors, parsed), parsed, withRequest), parsed, withRequest);
          if (!corrected.clarifyingQuestion && !corrected.error) {
            normalizeModelVars(corrected);
            if (!corrected.parameterGuesses?.length && parsed.parameterGuesses?.length) corrected.parameterGuesses = parsed.parameterGuesses;
            const after = validateModel(corrected).errors;
            if (after.length <= errors.length) { final = corrected; errors = after; }
          }
        } catch (e) {
          console.error('AIDesigner: self-correction failed', e);
        }
      }

      // The proposal is reconciled before validation, preview and testing.
      // Always review the same effective model that Accept will apply.
      // Add equations: whatever the person already gave stays as given.
      let protection = null;
      if (protectGiven) {
        protection = protectGivenValues(final, sourceAtRequest);
        final = { ...protection.model, parameterGuesses: final.parameterGuesses };
        setFillInfo({ kept: protection.kept, restored: protection.restored });
      }
      let effective;
      let ignoredLoopNames = '';
      try {
        effective = prepareEffectiveProposal(final, sourceAtRequest, { preserveInterviewLinks: forceFullModel });
      } catch (err) {
        // A bad optional loop-name suggestion must not discard an otherwise
        // usable model proposal: drop the naming changes, keep the model, and
        // say so in the review message.
        if (!(err instanceof LoopNameError) || !Array.isArray(final.loopNameChanges)) throw err;
        const count = final.loopNameChanges.length;
        ignoredLoopNames = `\n\nI ignored ${count === 1 ? 'the suggested loop name' : `${count} suggested loop names`} (${err.message.replace(/^Loop /, '')}) and kept the existing loop names.`;
        effective = prepareEffectiveProposal({ ...final, loopNameChanges: [] }, sourceAtRequest, { preserveInterviewLinks: forceFullModel });
      }
      // The interview draft's qualitative records (reference modes, goals,
      // assumptions, evidence, backing links, open questions) and its
      // stated/inferred basis are not generated by Describe and would be
      // restored only from an existing source model. Merge them into this
      // candidate so accepting the formalisation keeps the interview's work.
      if (pendingPrompt?.handoffDraft) {
        effective = mergeDraftExtras(effective, pendingPrompt.handoffDraft, sourceAtRequest);
      }
      // A build must come with units. If the AI left some out on elements the
      // proposal adds or changes, ask once for just those; they are listed as
      // guesses to confirm, and any that are still missing are flagged below.
      let unitsNote = '';
      let proposalGuesses = Array.isArray(final.parameterGuesses) ? final.parameterGuesses : [];
      if (!patch) {
        const before = new Set(findMissingUnits(sourceAtRequest).map(m => m.id));
        const gaps = findMissingUnits(effective).filter(m => !before.has(m.id));
        if (gaps.length) {
          setPhase('Adding missing units…');
          try {
            const filled = await requestPatchedModel(effective, { mode: 'units', only: new Set(gaps.map(g => g.id)) });
            if (filled.applied.length) {
              effective = filled.model;
              proposalGuesses = [...proposalGuesses, ...filled.guesses];
            }
          } catch (e) {
            console.error('AIDesigner: adding missing units failed', e);
          }
          const still = findMissingUnits(effective).filter(m => !before.has(m.id));
          unitsNote = still.length
            ? `\n\n${still.length} element${still.length === 1 ? ' has' : 's have'} no units yet (${still.slice(0, 4).map(m => m.name).join(', ')}${still.length > 4 ? ', …' : ''}). Use "Add units" to fill ${still.length === 1 ? 'it' : 'them'} in.`
            : `\n\nThe AI left some units out, so I asked it for ${gaps.length} separately. They are listed as guesses to confirm.`;
        }
      }
      // Lift the transient per-item `basis` fields into the top-level
      // provenance map: new/changed items are accepted AI structure,
      // unchanged items keep the source model's provenance.
      const { model: cleanEffective, basis: proposalBasis } = extractBasisFields(effective);
      effective = withChangeProvenance({
        source: sourceAtRequest, model: cleanEffective,
        feature: 'describe', review: 'accepted', defaultBasis: 'inferred', basis: proposalBasis,
      });
      errors = validateModel(effective).errors;
      setCandidate({ ...effective, parameterGuesses: proposalGuesses });
      setCandidateSource(sourceAtRequest);
      setCandidateErrors(errors);
      const guesses = proposalGuesses;
      const patchNote = patched && patch.mode === 'units' ? `\n\nUnits only: ${patched.applied.length} unit${patched.applied.length === 1 ? '' : 's'} added; nothing else changed, and units you had already set are untouched.` : patched ? `\n\nEquations only: ${patched.applied.length} element${patched.applied.length === 1 ? '' : 's'} filled in; structure, links and everything you set are unchanged.${patched.blocked.length ? ` ${patched.blocked.length} suggestion${patched.blocked.length === 1 ? ' was' : 's were'} blocked (see the preview).` : ''}${patched.structureProblems.length ? `\n\nStructure problems the AI noticed, not changed:\n${patched.structureProblems.map(p => `- ${p}`).join('\n')}` : ''}` : '';
      const keptNote = protection ? `\n\n${protection.kept} value${protection.kept === 1 ? '' : 's'} you had already given ${protection.kept === 1 ? 'was' : 'were'} kept as they were${protection.restored.length ? ` (I put back ${protection.restored.join(', ')}, which the AI had changed)` : ''}.` : '';
      const guessNote = guesses.length ? `\n\nThings I had to guess:\n${guesses.map(g => `- ${g}`).join('\n')}` : '';

      if (errors.length > 0) {
        say(`I generated a model, but it still has ${errors.length} validation error${errors.length === 1 ? '' : 's'} — they’re listed with the preview. You can copy them, ask me to fix something specific, or accept it anyway and fix it in the editor.${ignoredLoopNames}${unitsNote}${guessNote}`);
        return;
      }

      setPhase('Test-running the model…');
      const run = quickTestRun(effective);
      setTestRun(run);
      const checks = run.status === 'failed' || run.status === 'skipped' ? [] : (() => {
        try { return checkReferenceModes(effective, run.result); } catch { return []; }
      })();
      setBehaviour(checks);
      const differs = checks.filter(c => c.verdict === 'differs');
      const behaviourNote = checks.length
        ? (differs.length
          ? `\n\nThe run does not look like what you described for ${differs.map(c => c.variable).join(', ')} — see "Does it show the behaviour you described?" in the preview.`
          : checks.some(c => c.verdict === 'matches') ? '\n\nThe run shows the behaviour you described.' : '')
        : '';
      const runNote = run.status === 'ok' ? '' : run.status === 'issues' ? '\n\nThe quick test run found possible problems — see the preview.' : `\n\n${run.message}`;
      say(`I generated a model. Review the changes on the right and accept or reject it.${runNote}${behaviourNote}${patchNote}${keptNote}${ignoredLoopNames}${unitsNote}${guessNote}`);
    } catch (err) {
      const prefix = err instanceof LoopNameError ? 'Could not apply the proposed loop name: ' : 'Something went wrong talking to the AI: ';
      say(`${prefix}${err.message}`);
      setFailedTurn({ displayText, promptText, opts });
    } finally {
      setPhase(null);
    }
  }

  const reading = useMemo(() => (candidate ? proposalReading(candidate) : null), [candidate]);
  const placeholders = useMemo(() => findPlaceholders(model), [model]);
  const missingUnits = useMemo(() => findMissingUnits(model), [model]);

  // "Add equations": fill what is still empty, keep what was given. Works on
  // any model, whether its structure came from the Interview or was drawn.
  function addEquations({ structure = false } = {}) {
    if (loading) return;
    if (placeholders.length === 0) {
      say('Every equation, starting amount and value is filled in (a zero you set yourself counts as filled), so there is nothing to add. To change one, say which and how.');
      return;
    }
    const display = `Add equations, starting values and units for the ${placeholders.length} element${placeholders.length === 1 ? '' : 's'} still empty${structure ? ', and fix the structure where needed' : ''}.`;
    if (structure) generate(display, buildAddEquationsPrompt(model), { forceFullModel: true, protectGiven: true });
    else generate(display, '', { forceFullModel: true, protectGiven: true, patch: {} });
  }

  // "Add units": fill only the units still empty, listed as guesses to
  // confirm on Accept. Works on any model; units already set never change.
  function addUnits() {
    if (loading) return;
    if (missingUnits.length === 0) {
      say('Every stock, flow, auxiliary and constant already has units, so there is nothing to add. To change one, say which and how.');
      return;
    }
    generate(`Add units to the ${missingUnits.length} element${missingUnits.length === 1 ? '' : 's'} that have none.`, '', { forceFullModel: true, patch: { mode: 'units' } });
  }

  function handleSubmit(e) {
    e?.preventDefault();
    const text = input.trim();
    if (!text || loading) return;
    // A new model: say what the description has not mentioned yet, once.
    // Sending the same words again (or "Build anyway") goes ahead.
    if (!hasExistingModel && !pendingPrompt && gapNudge?.text !== text) {
      const gaps = descriptionGaps(text);
      if (gaps.length) { setGapNudge({ text, gaps }); return; }
    }
    buildNow(text);
  }

  function buildNow(text) {
    setGapNudge(null);
    setInput('');
    generate(text);
  }

  function retryFailedTurn() {
    if (!failedTurn || loading) return;
    generate(failedTurn.displayText, failedTurn.promptText, { ...failedTurn.opts, retry: true });
  }

  function accept() {
    if (!candidate || !candidateSource) return;
    // A stale proposal cannot overwrite work done since generation.
    if (JSON.stringify(model) !== JSON.stringify(candidateSource)) {
      say('This model changed since the proposal was generated. Please generate a fresh proposal before accepting.');
      return;
    }
    const { parameterGuesses, ...reviewedModel } = candidate;
    const newAssumptions = saveGuesses ? guessesToAssumptions(parameterGuesses) : [];
    const acceptedSummary = aiProvenanceSummary(candidate);
    // Apply exactly the reviewed snapshot, except for assumptions that the
    // modeller explicitly opts into at acceptance.
    onChange(newAssumptions.length
      ? { ...reviewedModel, assumptions: [...(reviewedModel.assumptions || []), ...newAssumptions] }
      : reviewedModel);
    if (candidateInterviewSessionId && onInterviewFormalised) onInterviewFormalised(candidateInterviewSessionId);
    const hadErrors = candidateErrors.length > 0;
    setCandidate(null);
    setCandidateSource(null);
    setCandidateInterviewSessionId(null);
    setCandidateErrors([]);
    setTestRun(null);
    setFillInfo(null);
    setPatchInfo(null);
    setBehaviour([]);
    const reviewNote = acceptedSummary.needsReview
      ? ` ${acceptedSummary.needsReview} inferred item${acceptedSummary.needsReview === 1 ? '' : 's'} marked for review in the Model panel.`
      : '';
    say(`Model accepted and applied.${newAssumptions.length ? ` ${newAssumptions.length} guess${newAssumptions.length === 1 ? ' was' : 'es were'} saved as assumptions (see Evidence & Assumptions).` : ''}${reviewNote}${hadErrors ? ' It still has validation errors — they’re listed in the editor.' : ''}`);
  }

  function reject() {
    setCandidate(null);
    setCandidateSource(null);
    setCandidateInterviewSessionId(null);
    setCandidateErrors([]);
    setTestRun(null);
    setFillInfo(null);
    setPatchInfo(null);
    setBehaviour([]);
    say('Model rejected. Describe what you want changed.');
  }

  async function copyErrors() {
    const ok = await copyText(formatValidationReport(candidateErrors, [], { modelName: candidate?.name || model.name || '' }));
    setCopyStatus(ok ? 'Copied — paste it into your AI chat.' : 'Couldn’t copy — select the errors and copy them by hand.');
  }

  function clearChat() {
    setMessages([]);
    setGapNudge(null);
    setFailedTurn(null);
    setCandidate(null);
    setCandidateSource(null);
    setCandidateInterviewSessionId(null);
    setCandidateErrors([]);
    setTestRun(null);
    setFillInfo(null);
    setPatchInfo(null);
    setBehaviour([]);
  }

  // On phones a new proposal opens its review sheet straight away; the banner reopens it.
  useEffect(() => { setPreviewOpen(!!candidate); }, [candidate]);

  const staleProposal = !!candidateSource && JSON.stringify(model) !== JSON.stringify(candidateSource);
  const diff = useMemo(() => (candidate ? diffModels(hasExistingModel ? candidateSource : {}, candidate) : null), [candidate, candidateSource, hasExistingModel]);
  const diagramModel = useMemo(() => {
    if (!candidate || previewTab !== 'diagram') return null;
    return candidate;
  }, [candidate, previewTab]);
  const guesses = Array.isArray(candidate?.parameterGuesses) ? candidate.parameterGuesses : [];
  const provenanceSummary = useMemo(() => aiProvenanceSummary(candidate || {}), [candidate]);
  const inferredLabels = useMemo(() => {
    const labels = new Set();
    for (const item of aiProvenanceItems(candidate || {})) {
      if (item.entry.basis !== 'inferred') continue;
      labels.add(item.id);
      labels.add(item.name);
    }
    return labels;
  }, [candidate]);

  const pill = { padding: '4px 10px', fontSize: t.fontSize.sm, borderRadius: t.radius.pill || '999px', border: `1px solid ${d.border}`, background: d.surfaceAlt, color: d.text, cursor: 'pointer' };
  const linkBtn = { background: 'none', border: 'none', padding: 0, color: d.accent, cursor: 'pointer', fontSize: 'inherit', textDecoration: 'underline' };
  const box = { marginBottom: t.space.md, padding: t.space.sm, borderRadius: t.radius.md, fontSize: t.fontSize.sm, lineHeight: 1.5 };

  const previewPanel = (
    <>
        {!candidate ? (
          <p style={{ color: d.textMuted, fontSize: t.fontSize.sm }}>The proposed model will appear here for review — what it adds, changes and removes.</p>
        ) : (
          <div>
            <h3 style={{ margin: '0 0 4px', color: d.text }}>{candidate.name || 'Generated model'}</h3>
            {candidate.description && <p style={{ fontSize: t.fontSize.sm, color: d.textMuted, margin: '0 0 8px' }}>{candidate.description}</p>}
            {reading && (reading.sentences.length > 0 || reading.loops.length > 0) && (
              <div data-testid="understood" style={{ ...box, background: d.surfaceAlt, color: d.text, border: `1px solid ${d.border}` }}>
                <strong>Here’s what I understood</strong>
                {reading.sentences.map((x, i) => <p key={i} style={{ margin: '4px 0' }}>{x}</p>)}
                {reading.loops.map(l => (
                  <p key={l.label} style={{ margin: '4px 0' }}><strong>{l.label}</strong> {l.text}</p>
                ))}
                {reading.more > 0 && <p style={{ margin: '4px 0', color: d.textMuted }}>and {reading.more} more loop{reading.more === 1 ? '' : 's'}</p>}
                {reading.check.length > 0 && (
                  <p data-testid="understood-check" style={{ margin: '6px 0 0', color: d.warning }}>Worth a look: {reading.check.join(' ')}</p>
                )}
              </div>
            )}
            <p data-testid="diff-summary" style={{ fontSize: t.fontSize.sm, color: d.text, margin: '0 0 12px' }}>
              {hasExistingModel
                ? `${diff.totals.added} added · ${diff.totals.changed} changed · ${diff.totals.removed} removed`
                : `New model: ${diff.totals.added} elements`}
            </p>
            {provenanceSummary.total > 0 && (
              <p data-testid="provenance-summary" style={{ fontSize: t.fontSize.xs, color: d.textMuted, margin: '-6px 0 12px' }}>
                {`Basis: ${provenanceSummary.inferred} inferred · ${provenanceSummary.stated} stated${provenanceSummary.unknown ? ` · ${provenanceSummary.unknown} unknown` : ''}. Accepted items keep an AI-inferred flag for later review.`}
              </p>
            )}

            {staleProposal && <p role="alert" style={{ color: d.danger }}>The model changed after this proposal was generated. Generate a new proposal before accepting.</p>}
            {candidateErrors.length > 0 && (
              <div data-testid="candidate-errors" style={{ ...box, border: `1px solid ${d.danger}`, background: d.danger + '12', color: d.text }}>
                <strong>{candidateErrors.length} validation error{candidateErrors.length === 1 ? '' : 's'}</strong>
                <ul style={{ margin: '4px 0', paddingLeft: '18px' }}>{candidateErrors.map((e, i) => <li key={i}>{e}</li>)}</ul>
                <button type="button" onClick={copyErrors} style={{ ...pill, display: 'inline-flex', alignItems: 'center', gap: 4 }}><IconClipboard size={12} />Copy errors</button>
                {copyStatus && <span role="status" style={{ marginLeft: 8, color: d.textMuted }}>{copyStatus}</span>}
              </div>
            )}

            {testRun && testRun.status !== 'ok' && (
              <div data-testid="test-run" style={{ ...box, border: `1px solid ${d.warning}`, background: d.warning + '14', color: d.text }}>
                {testRun.message}
                {testRun.issues.length > 0 && <ul style={{ margin: '4px 0 0', paddingLeft: '18px' }}>{testRun.issues.map((s, i) => <li key={i}>{s}</li>)}</ul>}
              </div>
            )}
            {fillInfo && (
              <p data-testid="fill-info" style={{ fontSize: t.fontSize.sm, color: d.textMuted, margin: '0 0 12px' }}>
                {fillInfo.kept} value{fillInfo.kept === 1 ? '' : 's'} you gave kept as they were.
                {fillInfo.restored.length > 0 && ` Put back after the AI changed them: ${fillInfo.restored.join(', ')}.`}
              </p>
            )}
            {patchInfo && (patchInfo.blocked.length > 0 || patchInfo.structureProblems.length > 0) && (
              <div data-testid="patch-info" style={{ ...box, background: d.surfaceAlt, color: d.text, border: `1px solid ${d.border}` }}>
                <strong>Equations only: structure was not touched</strong>
                {patchInfo.blocked.length > 0 && (
                  <>
                    <div style={{ marginTop: 4, color: d.textMuted }}>Blocked (outside what equations-only can change):</div>
                    <ul style={{ margin: '2px 0 0', paddingLeft: '18px' }}>{patchInfo.blocked.map((b, i) => <li key={i}><span style={{ fontWeight: t.fontWeight.semibold }}>{b.name}</span>: {b.reason}</li>)}</ul>
                  </>
                )}
                {patchInfo.structureProblems.length > 0 && (
                  <>
                    <div style={{ marginTop: 4, color: d.textMuted }}>Structure problems the AI noticed, not changed:</div>
                    <ul style={{ margin: '2px 0 0', paddingLeft: '18px' }}>{patchInfo.structureProblems.map((p, i) => <li key={i}>{p}</li>)}</ul>
                    <div style={{ marginTop: 4, color: d.textMuted }}>To fix these, use “or let the AI change the structure too”, or edit them in Design.</div>
                  </>
                )}
              </div>
            )}
            {behaviour.length > 0 && (
              <div data-testid="behaviour-check" style={{ ...box, background: d.surfaceAlt, color: d.text, border: `1px solid ${behaviour.some(b => b.verdict === 'differs') ? d.warning : d.border}` }}>
                <strong>Does it show the behaviour you described?</strong>
                <ul style={{ margin: '4px 0 0', paddingLeft: '18px' }}>
                  {behaviour.map(b => (
                    <li key={b.id || b.variable}>
                      <span style={{ fontWeight: t.fontWeight.semibold }}>{b.variable}</span>: {b.described ? <>you described “{b.described}”; </> : 'you sketched a curve; '}the run {b.shown}.{' '}
                      {b.fit && (
                        <span data-testid="fit-note" style={{ color: b.fit.level === 'far' ? d.warning : d.textMuted }}>
                          {b.fit.level === 'close' ? 'Close to your sketch' : b.fit.level === 'roughly' ? 'Roughly follows your sketch' : 'Far from your sketch'}
                          {' '}(typical gap {Math.round(b.fit.nrmse * 100)}% of its range{b.fit.used < b.fit.total ? `, ${b.fit.used} of ${b.fit.total} points are inside the run` : ''}).{' '}
                        </span>
                      )}
                      {b.verdict === 'matches' && <span style={{ color: d.success }}>Matches.</span>}
                      {b.verdict === 'differs' && <span style={{ color: d.warning }}>Looks different — ask for the change you want, or reject.</span>}
                      {b.verdict === 'unchecked' && <span style={{ color: d.textMuted }}>Compare by eye.</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {testRun?.status === 'ok' && <p data-testid="test-run" style={{ fontSize: t.fontSize.xs, color: d.success, margin: '0 0 12px' }}>✓ {testRun.message}</p>}

            <div role="tablist" style={{ display: 'flex', gap: t.space.sm, marginBottom: t.space.sm }}>
              {[['changes', 'Changes'], ['diagram', 'Diagram']].map(([id, label]) => (
                <button key={id} type="button" role="tab" aria-selected={previewTab === id} onClick={() => setPreviewTab(id)}
                  style={{ ...pill, background: previewTab === id ? d.accent + '18' : 'transparent', borderColor: previewTab === id ? d.accent : d.border, color: previewTab === id ? d.accent : d.text }}>{label}</button>
              ))}
            </div>

            {previewTab === 'changes' && diff.modelChanges.length > 0 && <p style={{ color: d.warning, fontSize: t.fontSize.sm }}>Model settings / metadata changed: {diff.modelChanges.join(', ')}</p>}
            {previewTab === 'changes' && diff.loopNameChanges.length > 0 && <div style={{ marginBottom: t.space.md }}>
              <strong style={{ fontSize: t.fontSize.sm, color: d.text }}>Loop names</strong>
              <ul style={{ fontSize: t.fontSize.sm, color: d.text }}>
                {diff.loopNameChanges.map(change => <li key={change.id}>
                  {change.before && change.after ? `${change.before} → ${change.after}` : change.after ? `Add: ${change.after}` : `Remove: ${change.before}`}
                </li>)}
              </ul>
            </div>}
            {previewTab === 'changes' && diff.kinds.filter(k => k.added.length || k.changed.length || k.removed.length || k.unchanged).map(k => (
              <div key={k.key} style={{ marginBottom: t.space.md }}>
                <strong style={{ fontSize: t.fontSize.sm, color: d.text }}>{k.label}</strong>
                <ul style={{ margin: '4px 0', paddingLeft: '20px', fontSize: t.fontSize.sm, listStyle: 'none' }}>
                  {k.added.map(n => <li key={`a-${n}`} style={{ color: d.success }}>+ {n}{inferredLabels.has(n) && <span style={{ color: d.textMuted, fontSize: t.fontSize.xs, marginLeft: 6 }}>inferred</span>}</li>)}
                  {k.changed.map(c => <li key={`c-${c.name}`} style={{ color: d.warning }}>~ {c.name} <span style={{ color: d.textMuted }}>({c.what.join(', ')})</span>{inferredLabels.has(c.name) && <span style={{ color: d.textMuted, fontSize: t.fontSize.xs, marginLeft: 6 }}>inferred</span>}</li>)}
                  {k.removed.map(n => <li key={`r-${n}`} style={{ color: d.danger }}>− {n}</li>)}
                  {k.unchanged > 0 && hasExistingModel && <li style={{ color: d.textMuted }}>{k.unchanged} unchanged</li>}
                </ul>
              </div>
            ))}
            {previewTab === 'diagram' && diagramModel && (
              <div data-testid="diff-diagram" style={{ height: 340, border: `1px solid ${d.border}`, borderRadius: t.radius.md, overflow: 'hidden' }}>
                <VisualDesigner model={diagramModel} readOnly />
              </div>
            )}

            {guesses.length > 0 && (
              <div style={{ ...box, background: d.surfaceAlt, color: d.text }}>
                <strong>Things the AI had to guess</strong>
                <ul style={{ margin: '4px 0', paddingLeft: '18px' }}>{guesses.map((g, i) => <li key={i}>{g}</li>)}</ul>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, color: d.textMuted }}>
                  <input type="checkbox" checked={saveGuesses} onChange={e => setSaveGuesses(e.target.checked)} />
                  Save these as model assumptions when I accept
                </label>
              </div>
            )}

            <div style={{ display: 'flex', gap: t.space.sm, marginTop: t.space.lg }}>
              <button type="button" onClick={accept} disabled={staleProposal}
                style={{ padding: '8px 16px', background: candidateErrors.length ? d.warning : d.success, color: '#fff', border: 'none', borderRadius: t.radius.md, cursor: 'pointer', fontWeight: t.fontWeight.semibold, display: 'flex', alignItems: 'center', gap: 6 }}>
                <IconCheck size={14} />{candidateErrors.length ? 'Accept anyway' : 'Accept'}
              </button>
              <button type="button" onClick={reject}
                style={{ padding: '8px 16px', background: d.danger, color: '#fff', border: 'none', borderRadius: t.radius.md, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}>
                <IconCircleX size={14} />Reject
              </button>
            </div>
          </div>
        )}
    </>
  );

  return (
    <div style={{ position: isMobile ? 'relative' : undefined, display: 'flex', flexDirection: isMobile ? 'column' : 'row', height: '100%', minHeight: 0, minWidth: 0, fontFamily: t.fontFamily }}>
      {/* Chat */}
      <div style={isMobile
        ? { flex: '1 1 0%', minHeight: 0, minWidth: 0, display: 'flex', flexDirection: 'column' }
        : { width: '50%', display: 'flex', flexDirection: 'column', borderRight: `1px solid ${d.border}` }}>
        {isMobile && candidate && (
          <button type="button" data-testid="open-proposal" onClick={() => setPreviewOpen(true)}
            style={{ margin: `${t.space.sm} ${t.space.md} 0`, padding: '10px 12px', minHeight: 44, borderRadius: t.radius.md, border: `1px solid ${d.accent}`, background: d.accent + '14', color: d.accent, fontWeight: t.fontWeight.semibold, fontSize: t.fontSize.sm, cursor: 'pointer', textAlign: 'left', flexShrink: 0 }}>
            {`Review the proposed model · ${hasExistingModel && diff ? `${diff.totals.added} added, ${diff.totals.changed} changed, ${diff.totals.removed} removed` : 'new model'}`}
          </button>
        )}
        <div style={{ flex: 1, overflowY: 'auto', padding: isMobile ? '12px' : t.page.gutter, boxSizing: 'border-box', width: '100%', maxWidth: t.page.prose, margin: '0 auto' }}>
          {messages.length === 0 && (
            <div style={{ color: d.textMuted, fontSize: t.fontSize.sm }}>
              <p style={{ marginTop: 0 }}>Describe a system in plain language — a sentence or several paragraphs, e.g. “Model a simple SIR epidemic with 10,000 people.”</p>
              {onSwitchMode && (
                <p data-testid="describe-chooser">Know what you want? Describe it here. Exploring a problem? Let the{' '}
                  <button type="button" style={linkBtn} onClick={() => onSwitchMode('interview')}>Interview</button> guide you.</p>
              )}
            </div>
          )}
          {messages.map((m, i) => isModelSummaryMessage(m) ? (
            <div key={i} style={{ marginBottom: t.space.md, padding: '10px 12px', borderRadius: t.radius.md, background: d.surfaceAlt, border: `1px solid ${d.border}`, maxWidth: '85%' }}>
              <ModelSummaryCard model={model} d={d} />
            </div>
          ) : (
            <div key={i} style={{
              marginBottom: t.space.md, padding: '8px 12px', borderRadius: t.radius.md,
              background: m.role === 'user' ? d.accent : d.surfaceAlt, color: m.role === 'user' ? d.accentText : d.text,
              marginLeft: m.role === 'user' ? 'auto' : 0, maxWidth: '85%', width: 'fit-content',
              fontSize: t.fontSize.sm, lineHeight: 1.5, whiteSpace: 'pre-line',
            }}>{m.content}</div>
          ))}
          {loading && <div role="status" style={{ color: d.textMuted, fontSize: t.fontSize.sm }}>{phase}</div>}
          {failedTurn && !loading && (
            <div style={{ marginBottom: t.space.md }}>
              <button type="button" data-testid="describe-retry" onClick={retryFailedTurn}
                style={{ ...pill, background: 'transparent', color: d.accent, borderColor: d.accent }}>Try again</button>
            </div>
          )}
          {gapNudge && !loading && (
            <div data-testid="describe-gaps" style={{ ...box, border: `1px solid ${d.accent}`, background: d.accent + '12', color: d.text }}>
              <strong>Not said yet</strong>
              <ul style={{ margin: '4px 0', paddingLeft: '18px' }}>{gapNudge.gaps.map((g, i) => <li key={i}>{g}</li>)}</ul>
              <span style={{ color: d.textMuted }}>Add a sentence or two, or build with what you have and the AI will fill in the rest.</span>
              <div style={{ display: 'flex', gap: t.space.sm, marginTop: t.space.sm }}>
                <button type="button" data-testid="build-anyway" onClick={() => buildNow(gapNudge.text)}
                  style={{ ...pill, background: d.accent, color: d.accentText, borderColor: d.accent, fontWeight: t.fontWeight.semibold }}>Build anyway</button>
                <button type="button" onClick={() => setGapNudge(null)} style={{ ...pill, background: 'transparent' }}>Add details</button>
              </div>
            </div>
          )}
          {hasExistingModel && !loading && (
            <div style={{ marginTop: t.space.sm }}>
              <div style={{ marginBottom: t.space.sm }}>
                <button type="button" data-testid="add-equations" onClick={() => addEquations()}
                  title="Fill in the equations, starting values and units that are still empty. Values you already gave stay as they are."
                  style={placeholders.length
                    ? { ...pill, background: d.accent, color: d.accentText, borderColor: d.accent, fontWeight: t.fontWeight.semibold }
                    : pill}>
                  {placeholders.length ? `Add equations (${placeholders.length} still empty)` : 'All equations filled in'}
                </button>
                <button type="button" data-testid="add-units" onClick={addUnits}
                  title="Fill in only the units that are empty. The AI's choices are listed as guesses for you to confirm; units you already set are never changed."
                  style={{ ...pill, marginLeft: t.space.sm }}>
                  Add units{missingUnits.length ? ` (${missingUnits.length} missing)` : ''}
                </button>
                {placeholders.length > 0 && (
                  <button type="button" data-testid="add-equations-structure" onClick={() => addEquations({ structure: true })}
                    title="Let the AI rewrite the whole model, including stocks, flows and links, as well as filling in the equations."
                    style={{ ...linkBtn, marginLeft: t.space.sm, color: d.textMuted, fontSize: t.fontSize.xs }}>
                    or let the AI change the structure too
                  </button>
                )}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: t.space.sm, marginBottom: t.space.sm }}>
                {suggestions.map((s, i) => <button key={i} type="button" style={pill} onClick={() => setInput(s)}>{s}</button>)}
              </div>
              <button type="button" onClick={fetchTailoredSuggestions} disabled={suggestLoading}
                style={{ ...pill, background: 'transparent', color: d.textMuted, borderRadius: t.radius.md }}>
                {suggestLoading ? 'Thinking of ideas…' : <><IconSparkles size={12} style={{ marginRight: 4 }} />Suggest tailored ideas</>}
              </button>
            </div>
          )}
        </div>
        <form onSubmit={handleSubmit} style={{ padding: t.space.md, borderTop: `1px solid ${d.border}`, display: 'flex', gap: t.space.sm, alignItems: 'flex-end' }}>
          <textarea
            aria-label="Describe the system" rows={3} value={input} disabled={loading}
            placeholder="Describe the system… (Enter to send, Shift+Enter for a new line)"
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSubmit(); } }}
            style={{ flex: 1, padding: '8px 12px', border: `1px solid ${d.border}`, borderRadius: t.radius.md, fontSize: t.fontSize.base, background: d.inputBg, color: d.text, resize: 'vertical', minHeight: '3.5em', fontFamily: 'inherit' }}
          />
          <div style={{ display: 'flex', flexDirection: 'column', gap: t.space.xs }}>
            <button type="submit" disabled={loading || !input.trim()}
              style={{ padding: '8px 16px', background: d.accent, color: d.accentText, border: 'none', borderRadius: t.radius.md, cursor: 'pointer', fontWeight: t.fontWeight.semibold }}>Send</button>
            {messages.length > 0 && !loading && (
              <button type="button" onClick={clearChat} style={{ ...linkBtn, color: d.textMuted, fontSize: t.fontSize.xs }}>Clear chat</button>
            )}
          </div>
        </form>
      </div>

      {/* Preview: side panel on desktop, bottom sheet on phones */}
      {!isMobile && (
        <div style={{ flex: 1, minWidth: 0, overflowY: 'auto', padding: t.space.lg }}>
          {previewPanel}
        </div>
      )}
      {isMobile && previewOpen && (
        <div data-testid="mobile-proposal-overlay" role="presentation"
          onClick={e => { if (e.target === e.currentTarget) setPreviewOpen(false); }}
          style={{ position: 'absolute', inset: 0, zIndex: t.zIndex?.modal ?? 50, background: d.overlay || 'rgba(0,0,0,0.45)', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end' }}>
          <div role="dialog" aria-modal="true" aria-label="Proposed model"
            style={{ maxHeight: '88%', minHeight: '40%', background: d.surface, borderTop: `1px solid ${d.border}`, borderTopLeftRadius: t.radius.lg || t.radius.md, borderTopRightRadius: t.radius.lg || t.radius.md, display: 'flex', flexDirection: 'column', boxShadow: t.shadow?.lg || '0 -4px 24px rgba(0,0,0,0.3)', overflow: 'hidden' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: t.space.xs, padding: `10px ${t.space.md}`, borderBottom: `1px solid ${d.border}`, flexShrink: 0 }}>
              <strong style={{ fontSize: t.fontSize.base, color: d.text }}>Proposed model</strong>
              <button type="button" onClick={() => setPreviewOpen(false)} aria-label="Close proposal" style={{ ...pill, marginLeft: 'auto', minHeight: '36px' }}>Close</button>
            </div>
            <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: t.space.md }}>{previewPanel}</div>
          </div>
        </div>
      )}
    </div>
  );
}
