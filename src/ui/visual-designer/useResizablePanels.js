// Drag-to-resize for the canvas's two side panels, by pointer or keyboard,
// with the width remembered in this browser.
import { useCallback, useEffect, useRef, useState } from 'react';
import { loadRightPanelPrefs, saveRightPanelPrefs } from './viewPrefs.js';

export function useExplorerResize() {
  // Horizontally resizable (desktop/tablet only) — long variable names and
  // equations were overflowing the fixed 220px panel. Width lives with the canvas
  // (like explorerCollapsed) so the node palette's paletteLeft below can hug
  // the panel's right edge as it changes, and persisted across sessions the
  // same way the right panel's own width is (see rightPanelPrefsKey in viewPrefs.js)
  // — this one stays a single global key rather than per-model, since
  // nothing about the Explorer's content is model-view-specific the way
  // the right panel's Model/Variable scope is.
  const EXPLORER_WIDTH_MIN = 160;
  const EXPLORER_WIDTH_MAX = 480;
  const [explorerWidth, setExplorerWidth] = useState(() => {
    try {
      const saved = Number(localStorage.getItem('sd.explorerWidth'));
      if (saved >= EXPLORER_WIDTH_MIN && saved <= EXPLORER_WIDTH_MAX) return saved;
    } catch { /* ignore */ }
    return 220;
  });
  const explorerDragRef = useRef(null); // { startX, startWidth }
  // Pointer Events (not mouse-only) so this works on touch/tablet — the
  // panel is pitched as "horizontally resizable (desktop/tablet)", but a
  // mouse-only drag is unreliable/non-functional on a touch-only tablet.
  // onExplorerResizeMove/End are wrapped in useCallback with an empty dep
  // array so they keep the SAME function identity for the component's whole
  // lifetime (see TableTab.jsx's column-resize fix for the full reasoning:
  // without this, unmounting mid-drag after any re-render would remove
  // listeners that don't match what's actually attached, leaking a live
  // window listener).
  const onExplorerResizeMove = useCallback((e) => {
    const r = explorerDragRef.current;
    if (!r) return;
    // Dragging right (increasing clientX) grows the panel — the handle
    // sits on its right edge.
    const next = Math.min(EXPLORER_WIDTH_MAX, Math.max(EXPLORER_WIDTH_MIN, r.startWidth + (e.clientX - r.startX)));
    setExplorerWidth(next);
  }, []);
  const onExplorerResizeEnd = useCallback(() => {
    if (!explorerDragRef.current) return;
    explorerDragRef.current = null;
    window.removeEventListener('pointermove', onExplorerResizeMove);
    window.removeEventListener('pointerup', onExplorerResizeEnd);
    window.removeEventListener('pointercancel', onExplorerResizeEnd);
    setExplorerWidth(w => { try { localStorage.setItem('sd.explorerWidth', String(w)); } catch { /* ignore */ } return w; });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function onExplorerResizeStart(e) {
    e.preventDefault();
    explorerDragRef.current = { startX: e.clientX, startWidth: explorerWidth };
    window.addEventListener('pointermove', onExplorerResizeMove);
    window.addEventListener('pointerup', onExplorerResizeEnd);
    window.addEventListener('pointercancel', onExplorerResizeEnd);
  }
  // Unmount-safety net: if this component unmounts mid-drag (e.g. switching
  // models), the drag-start listeners above would otherwise stay attached
  // to window forever (until some unrelated pointerup fires anywhere in the
  // app) since nothing else would ever call onExplorerResizeEnd.
  useEffect(() => () => {
    window.removeEventListener('pointermove', onExplorerResizeMove);
    window.removeEventListener('pointerup', onExplorerResizeEnd);
    window.removeEventListener('pointercancel', onExplorerResizeEnd);
  }, [onExplorerResizeMove, onExplorerResizeEnd]);
  // Keyboard equivalent for the resize handle (role="separator" below) —
  // dragging was previously the only way to resize either panel.
  function adjustExplorerWidth(delta) {
    setExplorerWidth(w => {
      const next = Math.min(EXPLORER_WIDTH_MAX, Math.max(EXPLORER_WIDTH_MIN, w + delta));
      try { localStorage.setItem('sd.explorerWidth', String(next)); } catch { /* ignore */ }
      return next;
    });
  }
  return { explorerWidth, onExplorerResizeStart, adjustExplorerWidth };
}

export function useInspectorResize(modelId, wrapperRef) {
  // Horizontally resizable (desktop/tablet only) — long equations,
  // descriptions, and variable names in dropdowns were overflowing a
  // narrow panel. Default ~360px (wide enough for the new RightPanel's
  // Model tab content, not just the Inspector); min 300px; max is 50% of
  // the CANVAS area (wrapperRef's own width, read at drag-time below), not
  // 50% of the viewport — so the bound scales with the actual space this
  // panel is competing with, not the Explorer/palette alongside it.
  // Persisted per model (sd.rightPanel.<modelId>, see loadRightPanelPrefs
  // above) rather than the single global key this used to use, so
  // switching models restores THAT model's last width, not whichever
  // model happened to save last.
  const INSPECTOR_WIDTH_MIN = 300;
  const INSPECTOR_WIDTH_DEFAULT = 360;
  // Fallback used only when wrapperRef isn't measurable yet (e.g. jsdom,
  // which never lays out real pixel dimensions) — 1280 * 0.5 = 640,
  // deliberately the same number this bound used to be hardcoded to, so
  // existing behavior in an unmeasured environment doesn't regress.
  function inspectorWidthMax() {
    const canvasWidth = wrapperRef.current?.clientWidth || 1280;
    return Math.max(INSPECTOR_WIDTH_MIN, Math.round(canvasWidth * 0.5));
  }
  const [inspectorWidth, setInspectorWidth] = useState(() => {
    const saved = loadRightPanelPrefs(modelId)?.width;
    if (saved >= INSPECTOR_WIDTH_MIN) return saved;
    return INSPECTOR_WIDTH_DEFAULT;
  });
  const [resizingInspector, setResizingInspector] = useState(false);
  const inspectorDragRef = useRef(null); // { startX, startWidth }

  // Same Pointer Events + stable-identity + unmount-cleanup treatment as the
  // Explorer resize above (see its comment for the full reasoning).
  const onInspectorResizeMove = useCallback((e) => {
    const r = inspectorDragRef.current;
    if (!r) return;
    // Dragging left (decreasing clientX) grows the panel — the handle
    // sits on its left edge, since the panel itself is docked right.
    const next = Math.min(inspectorWidthMax(), Math.max(INSPECTOR_WIDTH_MIN, r.startWidth + (r.startX - e.clientX)));
    setInspectorWidth(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const onInspectorResizeEnd = useCallback(() => {
    if (!inspectorDragRef.current) return;
    inspectorDragRef.current = null;
    setResizingInspector(false);
    window.removeEventListener('pointermove', onInspectorResizeMove);
    window.removeEventListener('pointerup', onInspectorResizeEnd);
    window.removeEventListener('pointercancel', onInspectorResizeEnd);
    setInspectorWidth(w => { saveRightPanelPrefs(modelId, { width: w }); return w; });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function onInspectorResizeStart(e) {
    e.preventDefault();
    inspectorDragRef.current = { startX: e.clientX, startWidth: inspectorWidth };
    setResizingInspector(true);
    window.addEventListener('pointermove', onInspectorResizeMove);
    window.addEventListener('pointerup', onInspectorResizeEnd);
    window.addEventListener('pointercancel', onInspectorResizeEnd);
  }
  useEffect(() => () => {
    window.removeEventListener('pointermove', onInspectorResizeMove);
    window.removeEventListener('pointerup', onInspectorResizeEnd);
    window.removeEventListener('pointercancel', onInspectorResizeEnd);
  }, [onInspectorResizeMove, onInspectorResizeEnd]);
  function adjustInspectorWidth(delta) {
    setInspectorWidth(w => {
      const next = Math.min(inspectorWidthMax(), Math.max(INSPECTOR_WIDTH_MIN, w + delta));
      saveRightPanelPrefs(modelId, { width: next });
      return next;
    });
  }
  // Switching models (not just mounting) restores THAT model's saved width
  // — same rationale/placement as the showCausalLinks/visibleTypes/etc.
  // reset a few lines below for viewPrefs.
  useEffect(() => {
    const saved = loadRightPanelPrefs(modelId)?.width;
    setInspectorWidth(saved >= INSPECTOR_WIDTH_MIN ? saved : INSPECTOR_WIDTH_DEFAULT);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelId]);
  return { inspectorWidth, resizingInspector, onInspectorResizeStart, adjustInspectorWidth };
}
