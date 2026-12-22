import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import t from '../../shared/tokens.js';
import { useTheme } from '../../shared/ThemeContext.jsx';
import InspectorPanel from '../InspectorPanel.jsx';
import ModelTab from './ModelTab.jsx';
import CollapseToggle from './CollapseToggle.jsx';
import { IconX } from '../../shared/Icon.jsx';

// Unified inspector for the Draw tab — one
// panel, two tabs: Model (model-level diagnostics, ModelTab.jsx) and
// Variable (the existing Variable Inspector, unchanged). Replaces what used
// to be a bare InspectorPanel mount plus several separate floating overlays
// (Model Health / Evidence & Assumptions / Leverage Points, all previously
// behind one shared "Analysis" pill) competing for the same top-right
// corner of the canvas.
//
// Mobile reuses these tabs and content inside the canvas bottom panel.
// Its explicit close action does not change desktop collapse preferences.
//
// `scope`/`onScopeChange` are lifted to VisualDesigner, not local state
// here — VisualDesigner's own select()/deselect() (the single choke point
// for "something got selected/cleared" on the canvas) are what decide
// scope on node-select / empty-canvas-click, so the state has to live
// where those functions do. See VisualDesigner.jsx's own comment on
// rightPanelScope.
//
// `onCollapse` (Step 3) folds this panel down into RightPanelRail.jsx's
// ~44px rail. It's optional (omit it and the chevron just doesn't render)
// so tests that mount RightPanel on its own don't need to stub it.
export default function RightPanel({
  scope, onScopeChange, onCollapse, isMobile = false,
  model, onChange, onSelect,
  // Pass-through props for the Model tab's Links/Loops sections (Step 4) —
  // identical shape to what VisualDesigner.jsx used to hand the floating
  // LoopsPanel directly.
  showCausalLinks, allLoops, causalLinks, variables,
  onHoverLoop, onSelectLoop, selectedLoopId, selectedLoop, nameOf, onDeleteLink,
  // The Loop Inspector's "Explore loop" (the dependency view's loop mode).
  onFocusLoop,
  // Step 5: one-shot "open Health and scroll to it" signal from the
  // model-health banner's "review in Model panel" link — forwarded
  // straight through to ModelTab, which owns Health's own open state.
  focusHealth,
  focusProvenance,
  // Pass-through props for the Variable tab (InspectorPanel) — identical to
  // what VisualDesigner used to hand InspectorPanel directly.
  selectedId, selectedType, onClose, onDuplicate, onDelete, onSwitchToForms,
  onExplore, onShowInExplorer, onAddGhost, hiddenIds, onToggleHidden,
  onRequestRename, onOpenMenu, focusField, onClearFocusField,
  // The canvas's "take me to it" (select + unhide + centre). Distinct from
  // onSelect, which only selects: the Inspector's name links use it so a name
  // whose node is off screen actually moves the view.
  onReveal,
  // "Ask about this" — the Explain panel's handoff to the Ask tab
  // (Phase 2, slice 3). Forwarded to both tabs: the variable one from
  // the Inspector, the sub-model one from the Model tab.
  onAskAboutModel,
  validation,
  fixedConflicts,
  subModelConflicts,
}) {
  const { C: d } = useTheme();
  // A loop selection switches to Variable. Keep the visited Model tab mounted
  // so its sections, filters and expanded paths survive the return journey.
  // Starting in Variable should still avoid mounting expensive diagnostics.
  const [modelVisited, setModelVisited] = useState(scope === 'model');
  const modelScroll = useRef(null);
  const modelScrollTop = useRef(0);
  useEffect(() => { if (scope === 'model') setModelVisited(true); }, [scope]);
  useLayoutEffect(() => {
    if (scope === 'model' && modelScroll.current) modelScroll.current.scrollTop = modelScrollTop.current;
  }, [scope]);

  const tabStyle = active => ({
    flex: 1, ...(isMobile ? { minHeight: 44 } : {}), padding: '10px 12px', background: 'none', border: 'none',
    borderBottom: `2px solid ${active ? d.accent : 'transparent'}`,
    color: active ? d.text : d.textMuted, fontWeight: t.fontWeight.bold, fontSize: t.fontSize.sm,
    cursor: 'pointer',
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', ...(isMobile ? { flex: 1, minHeight: 0 } : { height: '100%' }) }}>
      <div role="tablist" aria-label="Right panel" style={{ display: 'flex', alignItems: 'center', gap: t.space.xs, flexShrink: 0, background: d.surfaceAlt, borderBottom: `1px solid ${d.border}`, padding: `${t.space.xs} 0 ${t.space.xs} ${t.space.xs}` }}>
        {onCollapse && isMobile && <button type="button" onClick={onCollapse} aria-label="Close inspector" title="Close inspector" style={{ minWidth: 44, minHeight: 44, background: 'none', border: 'none', color: d.text, cursor: 'pointer' }}><IconX size={18} /></button>}
        {onCollapse && !isMobile && <CollapseToggle open onClick={onCollapse} label="Collapse panel" icon="›" />}
        <button role="tab" aria-selected={scope === 'model'} style={tabStyle(scope === 'model')} onClick={() => onScopeChange('model')}>Model</button>
        <button role="tab" aria-selected={scope === 'variable'} style={tabStyle(scope === 'variable')} onClick={() => onScopeChange('variable')}>Variable</button>
      </div>
      <div ref={modelScroll} role="tabpanel" aria-label="Model inspector" hidden={scope !== 'model'}
        onScroll={event => { if (scope === 'model') modelScrollTop.current = event.currentTarget.scrollTop; }}
        style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: scope === 'model' ? 'block' : 'none' }}>
        {(scope === 'model' || modelVisited) && (
          <ModelTab
            key={model.id}
            model={model} onChange={onChange} onSelect={onSelect} onReveal={onReveal}
            showCausalLinks={showCausalLinks} allLoops={allLoops} causalLinks={causalLinks}
            variables={variables}
            onHoverLoop={onHoverLoop} onSelectLoop={onSelectLoop} selectedLoopId={selectedLoopId}
            nameOf={nameOf} onDeleteLink={onDeleteLink}
            focusHealth={focusHealth}
            focusProvenance={focusProvenance}
            onAskAboutModel={onAskAboutModel}
            validation={validation}
            fixedConflicts={fixedConflicts}
            subModelConflicts={subModelConflicts}
            onSwitchToForms={onSwitchToForms}
            onShowInExplorer={onShowInExplorer}
            onAddGhost={onAddGhost}
            hiddenIds={hiddenIds}
            onToggleHidden={onToggleHidden}
          />
        )}
      </div>
      <div role="tabpanel" aria-label="Variable inspector" hidden={scope !== 'variable'}
        style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: scope === 'variable' ? 'block' : 'none' }}>
        {scope === 'variable' && (
          <InspectorPanel
            selectedId={selectedId} selectedType={selectedType} selectedLoop={selectedLoop} model={model} onChange={onChange}
            isMobile={isMobile} onClose={isMobile ? null : onClose} onDuplicate={onDuplicate} onDelete={onDelete} onSwitchToForms={onSwitchToForms}
            onExplore={onExplore} onRequestRename={onRequestRename} onOpenMenu={onOpenMenu}
            focusField={focusField} onClearFocusField={onClearFocusField}
            onAskAboutModel={onAskAboutModel} onSelectNode={onSelect} onReveal={onReveal} onShowInExplorer={onShowInExplorer} onFocusLoop={onFocusLoop}
          />
        )}
      </div>
    </div>
  );
}
