import React, { useState, useEffect } from 'react';
import { supabase, isSupabaseConfigured } from '../db/supabase.js';
import { getProfile, getModel } from '../db/models.js';
import AuthPanel from './auth/AuthPanel.jsx';
import { lazyScreen } from './shared/lazyScreen.jsx';
const ModelLibrary = lazyScreen(() => import('./library/ModelLibrary.jsx'));
const ImportLinkDialog = lazyScreen(() => import('./library/ImportLinkDialog.jsx'));
const ModelDetail = lazyScreen(() => import('./ModelDetail.jsx'));
const SimulatorPage = lazyScreen(() => import('./published/SimulatorPage.jsx'));
import { takeHandoffTokens } from './sessionHandoff.js';
import { useTheme } from './shared/ThemeContext.jsx';
import { isImportLink, parseImportLink } from '../shared/importLink.js';
// Only needed when someone opens an import link; kept out of the first download.
const loadImportTools = () => Promise.all([import('../db/importFromLink.js'), import('../engine/validator.js')]);
import '@xyflow/react/dist/style.css';

// Deep-link routing: Compass and Lens both address a model as
// `/project/{id}` even though Loop calls the same thing a "model"
// internally — matching that shape keeps deep links portable across the
// sibling apps sharing this Supabase project.
const PROJECT_PATH_RE = /^\/project\/([^/]+)/;
// A published simulator: /s/{modelId}. Handled BEFORE the auth check —
// the whole point of publishing is that a client can open the link
// without an account. The public read path is a SECURITY DEFINER
// function (migration 011), not a table policy, so this needs no session
// and no anon table access.
const SIMULATOR_PATH_RE = /^\/s\/([^/]+)/;
// Holds a parsed deep-link model id across the gap between "URL parsed" and
// "session established" (e.g. the user still has to sign in manually).
// sessionStorage, not localStorage: this is a one-time handoff for the
// current tab, not something that should linger across browser sessions.
const PENDING_MODEL_STORAGE_KEY = 'loop:pendingDeepLinkModelId';
// An "open in Loop" link (`#import?z=…`, from the Loop MCP) waiting for a
// session. Kept the same way, and taken out of the address bar at once.
const PENDING_IMPORT_STORAGE_KEY = 'loop:pendingImportLink';

// UX-32: every text input/textarea/select in this app disables the native
// focus ring (`outline: 'none'` on each inline style object — there's no
// app stylesheet to override, everything is inline) without replacing it
// with anything, so a keyboard user tabbing through a form has no visual
// indication of where they are. Fixed once, globally, here — rather than
// hand-editing every one of those inline style objects across ~15 files —
// by injecting a single `:focus-visible` rule that wins regardless of the
// element's own inline `outline`. `:focus-visible` (not `:focus`) so a
// mouse click still doesn't show the ring, only actual keyboard/AT focus.
// `[tabindex]` is included alongside the three native form-control tags so
// this also covers this app's several custom keyboard-operable controls
// built on a plain div/span (ContextMenu's roving items are real buttons
// and already get a browser-default ring; the resize-handle separators and
// TableTab's inline-edit spans are the ones that needed this).
export function useGlobalFocusRing(accent) {
  useEffect(() => {
    let styleEl = document.getElementById('sd-focus-ring');
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = 'sd-focus-ring';
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = `input:focus-visible, textarea:focus-visible, select:focus-visible, [tabindex]:focus-visible { outline: 2px solid ${accent}; outline-offset: 1px; }`;
  }, [accent]);
}

export default function App() {
  const { C, FONT } = useTheme();
  useGlobalFocusRing(C.accent);
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  const [profileName, setProfileName] = useState(null);
  const [profileAvatar, setProfileAvatar] = useState({ initials: null, color: null });
  const [currentView, setCurrentView] = useState('library');
  const [currentModelId, setCurrentModelId] = useState(null);
  const [initialAuthoringMode, setInitialAuthoringMode] = useState(null);
  const [initialModelView, setInitialModelView] = useState(null);
  // Model id parsed from a `/project/{id}` deep link that's still waiting on
  // a session, or on confirmation that the model actually loads, before we
  // jump straight to it. Cleared once consumed (or abandoned).
  const [pendingModelId, setPendingModelId] = useState(null);
  // The model id from a published-simulator link (/s/{id}). Resolved
  // before anything else, because this page is for people who have no
  // account.
  const [simulatorModelId, setSimulatorModelId] = useState(null);
  // Set only when Supabase itself is unreachable/unconfigured (missing env
  // vars) — distinct from an auth failure, which AuthPanel already handles.
  const [configError, setConfigError] = useState(null);

  // Shared with ModelLibrary's onOpenModel prop below — this is "open a
  // model", however we got the id (a library click or a deep link).
  function openModel(id, authoringMode, modelView) {
    setCurrentModelId(id);
    setInitialAuthoringMode(authoringMode || null);
    setInitialModelView(modelView || null);
    setCurrentView('model');
  }

  useEffect(() => {
    // Session handoff from Compass: a `/project/{id}#access_token=…&refresh_token=…`
    // link means Compass already authenticated this user against the same
    // Supabase project and is handing that session straight to Loop. Adopt
    // it before falling back to the normal getSession() check. The tokens
    // are read from the fragment (the legacy query-string form still works
    // for now) and stripped from the address bar straight away — see
    // sessionHandoff.js.
    if (!isSupabaseConfigured()) {
      setConfigError('Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (see .env.example) and reload.');
      setLoading(false);
      return;
    }

    async function init() {
      const { tokens, cleanUrl } = takeHandoffTokens(window.location.href);
      // Out of the address bar before anything asynchronous, so a failed
      // handoff does not leave a credential in the URL and the history.
      if (cleanUrl !== null) window.history.replaceState({}, '', cleanUrl);

      if (tokens) {
        const { error } = await supabase.auth.setSession(tokens);
        if (!error) {
          setLoading(false);
          // The onAuthStateChange subscription below picks up the resulting
          // session as normal — no need to also call getSession() here.
          return;
        }
        console.warn('Session handoff via URL tokens failed, falling back to getSession():', error);
      }

      const { data: { session } } = await supabase.auth.getSession();
      setSession(session);
      setLoading(false);
    }
    init();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
    });
    return () => subscription.unsubscribe();
  }, []);

  // Deep-link routing: parse a `/project/{id}` path on mount. If we don't
  // have a session yet (manual sign-in still pending), hold onto the id in
  // sessionStorage so it survives until sign-in completes, picked up by the
  // effect below.
  useEffect(() => {
    // A published simulator wins over everything else: no session, no
    // deep-link handoff, no library.
    const simMatch = window.location.pathname.match(SIMULATOR_PATH_RE);
    if (simMatch) {
      setSimulatorModelId(simMatch[1]);
      return;
    }
    const match = window.location.pathname.match(PROJECT_PATH_RE);
    const id = match ? match[1] : null;
    if (id) {
      setPendingModelId(id);
      try { sessionStorage.setItem(PENDING_MODEL_STORAGE_KEY, id); } catch { /* storage unavailable */ }
      return;
    }
    try {
      const stored = sessionStorage.getItem(PENDING_MODEL_STORAGE_KEY);
      if (stored) setPendingModelId(stored);
    } catch { /* storage unavailable */ }
  }, []);

  // "Open in Loop" links: held until there is a session, then previewed.
  const [pendingImport, setPendingImport] = useState(null);
  // Bumped when an import replaces a model, so an open ModelDetail of that
  // model remounts with the new content.
  const [modelEpoch, setModelEpoch] = useState(0);
  useEffect(() => {
    const { hash, pathname, search } = window.location;
    if (!isImportLink(hash)) return;
    try { sessionStorage.setItem(PENDING_IMPORT_STORAGE_KEY, hash); } catch { /* storage unavailable */ }
    window.history.replaceState({}, '', pathname + search);
  }, []);
  useEffect(() => {
    if (!session?.user?.id) return;
    let link = null;
    try { link = sessionStorage.getItem(PENDING_IMPORT_STORAGE_KEY); sessionStorage.removeItem(PENDING_IMPORT_STORAGE_KEY); } catch { /* storage unavailable */ }
    if (!link) return;
    let cancelled = false;
    parseImportLink(link).then(async ({ model, targetId }) => {
      const [{ findUpdatableTarget }, { validateModel }] = await loadImportTools();
      if (cancelled) return;
      const { errors, warnings } = validateModel(model);
      setPendingImport({ model, targetId, errors, warnings, target: null, targetReason: null, checkingTarget: !!targetId });
      if (!targetId) return;
      const { model: target, reason } = await findUpdatableTarget(targetId, session.user.id);
      if (!cancelled) setPendingImport(p => p && { ...p, target, targetReason: reason, checkingTarget: false });
    }).catch(e => console.warn('Import link could not be read:', e));
    return () => { cancelled = true; };
  }, [session?.user?.id]);

  // Once we have both a session and confirmation that the deep-linked model
  // actually loads, open it — equivalent to clicking it from the library.
  // Loading it here (rather than trusting the URL blindly) means a stale or
  // inaccessible id falls back to the library instead of a broken detail view.
  useEffect(() => {
    if (!session || !pendingModelId) return;
    let cancelled = false;
    getModel(pendingModelId).then(({ data, error }) => {
      if (cancelled) return;
      if (data && !error) {
        openModel(data.id);
      } else if (error) {
        console.warn('Deep-linked model could not be loaded:', error);
      }
      setPendingModelId(null);
      try { sessionStorage.removeItem(PENDING_MODEL_STORAGE_KEY); } catch { /* storage unavailable */ }
    });
    return () => { cancelled = true; };
  }, [session, pendingModelId]);

  // Platform role (admin gates the Admin panel button only — see
  // docs/decisions/ADR-012-platform-roles-and-feedback.md). Re-fetched
  // whenever the session's user changes, not just once at mount. Also picks
  // up the user's display name from the shared `profiles` table (see
  // getProfile in src/db/models.js) so the top bar shows their name instead
  // of a derivation from the email address.
  useEffect(() => {
    if (!session?.user?.id) { setIsAdmin(false); setProfileName(null); setProfileAvatar({ initials: null, color: null }); return; }
    getProfile(session.user.id).then(({ isAdmin, displayName, initials, color }) => {
      setIsAdmin(isAdmin);
      setProfileName(displayName);
      setProfileAvatar({ initials, color });
    });
  }, [session?.user?.id]);

  // Resolve the display name: shared profiles columns first, then whatever
  // the sibling DES Studio/Lens apps stored in auth user metadata, then the
  // email fallback handled downstream. Mirrors lens/src/App.jsx's chain.
  const userName = profileName
    || session?.user?.user_metadata?.full_name
    || session?.user?.user_metadata?.name
    || null;

  if (configError) {
    return React.createElement('div', {
      style: { display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100dvh', fontFamily: FONT, color: C.text, background: C.bg, padding: 24, textAlign: 'center' }
    }, React.createElement('div', { style: { maxWidth: 420 } },
      React.createElement('div', { style: { fontSize: 18, fontWeight: 600, marginBottom: 8 } }, 'Configuration needed'),
      React.createElement('div', { style: { color: C.textMuted, fontSize: 14 } }, configError)
    ));
  }

  // The published simulator comes before everything else, including the
  // session check: a client opening the link has no Loop account, and
  // asking them to make one before they can see the model would defeat
  // the point of publishing it.
  if (simulatorModelId) {
    return React.createElement(SimulatorPage, { modelId: simulatorModelId });
  }

  if (loading) {
    return React.createElement('div', {
      style: { display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100dvh', fontFamily: FONT, color: C.textMuted, background: C.bg }
    }, 'Loading…');
  }

  if (!session) {
    return React.createElement(AuthPanel, { onAuth: setSession });
  }

  const importDialog = pendingImport && React.createElement(ImportLinkDialog, {
    ...pendingImport,
    onClose: () => setPendingImport(null),
    onSaveNew: async () => {
      const { saveImportAsNew } = await import('../db/importFromLink.js');
      const saved = await saveImportAsNew(pendingImport.model, session.user.id);
      setPendingImport(null);
      openModel(saved.id, 'visual');
    },
    onUpdate: async () => {
      const { updateModelFromImport } = await import('../db/importFromLink.js');
      const saved = await updateModelFromImport(pendingImport.target, pendingImport.model, session.user.id);
      setPendingImport(null);
      setModelEpoch(n => n + 1);
      openModel(saved.id);
    },
  });

  if (currentView === 'model' && currentModelId) {
    return React.createElement(React.Fragment, null, importDialog, React.createElement(ModelDetail, {
      // 3B (CR-18): keying by modelId makes "a different model always
      // mounts a fresh ModelDetail" an explicit guarantee instead of a
      // coincidence of today's navigation flow — undo history, autosave
      // state, and the load effect can never leak across models.
      key: `${currentModelId}:${modelEpoch}`,
      modelId: currentModelId,
      userId: session.user.id,
      userEmail: session.user.email,
      userName,
      userAvatar: profileAvatar,
      isAdmin,
      initialAuthoringMode,
      initialModelView,
      onSignOut: () => supabase.auth.signOut(),
      onBackToLibrary: () => { setCurrentView('library'); setCurrentModelId(null); setInitialAuthoringMode(null); setInitialModelView(null); },
      onOpenModel: openModel,
    }));
  }

  return React.createElement(React.Fragment, null, importDialog, React.createElement(ModelLibrary, {
    userId: session.user.id,
    userEmail: session.user.email,
    userName,
    userAvatar: profileAvatar,
    isAdmin,
    onOpenModel: openModel,
    onSignOut: () => supabase.auth.signOut(),
  }));
}
