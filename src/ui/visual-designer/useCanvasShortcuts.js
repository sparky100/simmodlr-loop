// The canvas's keyboard shortcuts. Delete is React Flow's own (deleteKeyCode).
import { useEffect } from 'react';

export function useCanvasShortcuts({
  readOnly, model, onChange, selectedId, selectedType, selectedNodeIds, focusNodeId, setFocusNodeId, loopPicked, deselect,
  linkingFromId, setLinkingFromId, linkMode, setLinkMode, duplicateNode, duplicateSelectedNodes, toggleSubModelCollapsed,
}) {
  // Escape exits focus mode, and un-picks a selected loop (the same as the
  // "Show all" chip beside the toolbar).
  useEffect(() => {
    if (!focusNodeId && !loopPicked) return;
    function onKey(e) {
      if (e.key !== 'Escape') return;
      setFocusNodeId(null);
      if (loopPicked) deselect();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focusNodeId, loopPicked]);

  // Escape cancels an in-progress "Add causal link…" pick
  useEffect(() => {
    if (!linkingFromId && !linkMode) return;
    function onKey(e) { if (e.key === 'Escape') { if (linkingFromId) setLinkingFromId(null); else setLinkMode(false); } }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [linkingFromId, linkMode]);

  // Ctrl/Cmd+D duplicate (R30/Part A) — the only prior paths were the
  // right-click menu, InspectorPanel's Duplicate button, and
  // SelectionToolbar's bulk button; Delete already has a keyboard path
  // (React Flow's own deleteKeyCode) but Duplicate didn't. Mirrors
  // whichever of the two selection models is active: a multi-selection
  // (Shift-drag/Ctrl-click, selectedNodeIds) takes priority, falling back
  // to the single Inspector-driven selection (selectedId/selectedType).
  // preventDefault so this overrides the browser's own Ctrl+D
  // (bookmark-page) binding. `model`/`onChange` are in the dependency
  // array (not just the selection state) so this never captures a stale
  // closure over an old model after an edit that didn't also change
  // selection — duplicateNode/duplicateSelectedNodes both close over model.
  useEffect(() => {
    if (readOnly) return;
    function onKey(e) {
      if (e.key.toLowerCase() !== 'd' || !(e.ctrlKey || e.metaKey)) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || document.activeElement?.isContentEditable) return;
      if (selectedNodeIds.size > 0) { e.preventDefault(); duplicateSelectedNodes(); }
      else if (selectedId && selectedType) { e.preventDefault(); duplicateNode(selectedId, selectedType); }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [readOnly, selectedNodeIds, selectedId, selectedType, model, onChange]);

  // Ctrl+Home / Ctrl+End collapse/expand the selected sub-model (draw.io's
  // own binding for the same action — ADR-024). Deliberately NOT gated on
  // readOnly, unlike every other keyboard shortcut in this file: collapsing
  // is a view action that must keep working in Run/Flow-replay (see
  // toggleSubModelCollapsed's own comment).
  useEffect(() => {
    function onKey(e) {
      if (e.key !== 'Home' && e.key !== 'End') return;
      if (!(e.ctrlKey || e.metaKey)) return;
      if (selectedType !== 'subModel' || !selectedId) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || document.activeElement?.isContentEditable) return;
      const subModelId = selectedId.slice('subModel:'.length);
      const layout = model.graph?.subModelLayout || {};
      const isCollapsed = !!layout[subModelId]?.collapsed;
      // Home collapses, End expands — idempotent either way (pressing
      // Ctrl+Home on an already-collapsed sub-model is a no-op, not a
      // toggle), matching draw.io's own non-toggling binding.
      if ((e.key === 'Home' && !isCollapsed) || (e.key === 'End' && isCollapsed)) {
        e.preventDefault();
        toggleSubModelCollapsed(subModelId);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedId, selectedType, model, onChange]); // eslint-disable-line react-hooks/exhaustive-deps
}
