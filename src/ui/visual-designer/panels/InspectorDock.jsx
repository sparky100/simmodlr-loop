// The right panel's frame: a bottom sheet on phones, a resizable sidebar that
// folds to a rail everywhere else. The panel itself is passed as children.
import RightPanelRail from './RightPanelRail.jsx';
import t from '../../shared/tokens.js';
import { useTheme } from '../../shared/ThemeContext.jsx';

export function InspectorSheet({
  panelRef, onClose, children,
}) {
  const { C: d } = useTheme();
  return (
    <div ref={panelRef} role="region" aria-label="Mobile inspector"
      onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}
      style={{
        position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: t.zIndex.overlay,
        height: '60dvh', maxHeight: '100dvh', paddingBottom: 'env(safe-area-inset-bottom, 0px)', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', overflow: 'hidden', background: d.surfaceAlt,
        borderTop: `1px solid ${d.border}`, borderTopLeftRadius: t.radius.lg, borderTopRightRadius: t.radius.lg,
        boxShadow: t.shadow.xl,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'center', padding: '8px 0 0' }}>
        <div style={{ width: '36px', height: '4px', borderRadius: t.radius.full, background: d.border }} />
      </div>
      {children}
    </div>
  );
}

// Tablet/desktop: persistent collapsible, horizontally resizable
// sidebar. Collapsed state (Step 3) is a ~44px rail
// (RightPanelRail.jsx) rather than width 0 — the canvas still
// reclaims most of the space, but there's always a sliver of
// chrome there to expand back from, instead of the panel fully
// vanishing. The resize-drag transition is suppressed so it
// doesn't fight the drag with a lagging animation.
export function InspectorSidebar({
  model, selectedId, selectedType, inspectorOpen, setInspectorOpen, inspectorWidth, resizingInspector,
  onInspectorResizeStart, adjustInspectorWidth, rightPanelScope, setRightPanelScope, children,
}) {
  const { C: d } = useTheme();
  return (
    <div
      style={{
        width: inspectorOpen ? `${inspectorWidth}px` : '44px',
        overflow: 'hidden', transition: resizingInspector ? 'none' : 'width 0.15s', flexShrink: 0,
        borderLeft: `1px solid ${d.border}`,
        background: d.surfaceAlt, position: 'relative',
      }}
    >
      {inspectorOpen && (
        <div
          onPointerDown={onInspectorResizeStart}
          onKeyDown={e => {
            // Handle sits on the panel's LEFT edge (docked right) — Left grows it, mirroring the drag direction above.
            if (e.key === 'ArrowLeft') { e.preventDefault(); adjustInspectorWidth(20); }
            else if (e.key === 'ArrowRight') { e.preventDefault(); adjustInspectorWidth(-20); }
          }}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize inspector panel"
          tabIndex={0}
          title="Drag to resize (or use ← →)"
          // Purely an invisible hit target (the visible seam is the
          // panel's own borderLeft, drawn by the parent) — widening it
          // costs nothing visually, so it's sized for a comfortable
          // touch drag rather than the 6px a mouse alone would need.
          // Centered on the panel edge (-2px..+8px) so it doesn't eat
          // into the resized panel's own content-click area.
          style={{ position: 'absolute', left: '-2px', top: 0, bottom: 0, width: '10px', cursor: 'col-resize', zIndex: 5, touchAction: 'none' }}
        />
      )}
      {inspectorOpen ? (
        <div style={{ width: `${inspectorWidth}px`, height: '100%', overflowY: 'auto' }}>
          {children}
        </div>
      ) : (
        <RightPanelRail
          model={model} selectedId={selectedId} selectedType={selectedType}
          scope={rightPanelScope}
          onExpand={scope => { setRightPanelScope(scope); setInspectorOpen(true); }}
        />
      )}
    </div>
  );
}
