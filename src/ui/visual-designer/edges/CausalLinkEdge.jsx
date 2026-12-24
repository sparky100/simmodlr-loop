import { useEffect, useRef, useState } from 'react';
import { useInternalNode } from '@xyflow/react';
import EdgeLabelPortal from './EdgeLabelPortal.jsx';
import MovingDots from './MovingDots.jsx';
import { NODE_SHAPES, DEFAULT_SHAPE } from '../nodeShapes.js';
import { getFloatingEdgeParamsWithBow, getFloatingCurvedPath, avoidChipRow, pullBackFromCenter } from '../edgeGeometry.js';
import { getBundledEdgeParams } from '../edgeBundling.js';
import { pinAnchor } from '../subModelPins.js';
import t from '../../shared/tokens.js';
import { useTheme } from '../../shared/ThemeContext.jsx';

// How long the "Polarity → −" confirmation stays up after a toggle
// (UX-28) — a single accidental tap/keypress silently inverts model
// meaning, so the badge flashes what it just became instead of relying
// on the 11px +/− glyph swap alone.
const POLARITY_FLASH_MS = 1400;

// 2G4 (ADR-031/UX-04): classic delay marks -- a short set of hash marks
// perpendicular to the curve at its midpoint, short = one pair (‖), long =
// two pairs. Offsets are distances (px) along the link's own direction
// from the midpoint, one hash per offset; DELAY_MARK_HALF_LEN is each
// hash's own half-length, perpendicular to that direction.
const DELAY_MARK_HALF_LEN = 6;
const DELAY_MARK_OFFSETS = {
  short: [-2, 2],
  long: [-7, -3, 3, 7],
};

// Floating edge: attaches to whichever point on each node's perimeter faces
// the other end, computed live from node position/size, instead of routing
// through one of a node's few fixed <Handle> points. Scoped to causal links
// only (EDGE_TYPES in VisualDesigner.jsx) -- the physical stock-flow pipes
// keep predictable fixed-handle routing.
function toFloatingNode(internalNode) {
  const def = NODE_SHAPES[internalNode.type] || DEFAULT_SHAPE;
  const width = internalNode.measured?.width ?? (def.shape === 'circle' ? def.diameter : def.width);
  const height = internalNode.measured?.height ?? (def.shape === 'circle' ? def.diameter : def.height);
  return {
    cx: internalNode.internals.positionAbsolute.x + width / 2,
    cy: internalNode.internals.positionAbsolute.y + height / 2,
    width, height, shape: def.shape,
  };
}

export default function CausalLinkEdge({ id, source, target, data, style = {}, markerEnd }) {
  const { C: d } = useTheme();
  const sourceNode = useInternalNode(source);
  const targetNode = useInternalNode(target);

  if (!sourceNode || !targetNode) return null; // not mounted this frame (e.g. mid-delete)

  const sourceFloating = toFloatingNode(sourceNode);
  const targetFloating = toFloatingNode(targetNode);
  // ADR-030: how many satellite constants dock under each end
  // (satellites.js's applySatelliteDocking stamps dockedChipCount) — used
  // below (avoidChipRow) to keep an attachment point from landing on that
  // node's own docked chip row, without distorting attachment for every
  // OTHER approach direction the way pre-widening the whole node shape
  // used to (see edgeGeometry.js's own comment on avoidChipRow for why).
  const sourceChipCount = sourceNode.data?.dockedChipCount || 0;
  const targetChipCount = targetNode.data?.dockedChipCount || 0;

  // A causal link very often shares its node pair with a physical
  // stock-flow pipe (e.g. a flow's rate depending on its own destination
  // stock) -- opposePipe (set once per link in VisualDesigner.jsx's
  // buildGraphFromModel) bows this curve to the opposite canonical side
  // from that pipe, so the two form a visually separated loop shape rather
  // than both landing on the same side at different bow amounts (which
  // PipeFlowEdge.jsx's own call to this same math would otherwise do).
  // getFloatingEdgeParamsWithBow (not the plain getFloatingEdgeParams) also
  // attaches each end toward THIS curve's own control point rather than the
  // other node's raw center -- without that, the pipe and this causal link
  // would still both attach at the exact same point on the shared node,
  // their arrowheads colliding with each other and with that node's own
  // connection-point dot even after the mid-curve bow correctly separated.
  const parallelIndex = data?.parallelIndex || 0;
  const opposePipe = !!data?.opposePipe;
  // Cross-lane edge bundling (Ticket 5, ADR-029; distance-capped pull,
  // ADR-030) — VisualDesigner.jsx computes a shared waypoint for every
  // cross-lane link that shares its (sourceLane, targetLane) pair with at
  // least one other link, so several otherwise-independent long curves
  // visually converge into one corridor and split apart only near each
  // individual endpoint. Both ends attach AIMED AT that same corridor (not
  // the opposing node's raw center, the ordinary case's
  // getFloatingEdgeParamsWithBow below) — keeping the entry/exit angle
  // consistent with the rest of the bundle instead of kinking right at the
  // node boundary. getBundledEdgeParams caps how far any single edge is
  // actually pulled toward that shared point (MAX_BUNDLE_PULL,
  // edgeBundling.js) so an edge whose own endpoints sit far from the rest
  // of its bundle's centroid gets a gentle nudge, not a grotesque detour
  // with its polarity badge stranded along the way.
  const bundlePoint = data?.bundlePoint || null;
  // ADR-042: an end rerouted to a collapsed, declared sub-model sits on
  // the pin of the port it connects to (subModelPins.js).
  const sourcePin = data?.sourcePin || null;
  const targetPin = data?.targetPin || null;
  let sourceX, sourceY, targetX, targetY, edgePath, labelX, labelY;
  if (sourcePin || targetPin) {
    ({ sourceX, sourceY, targetX, targetY } =
      getFloatingEdgeParamsWithBow(sourceFloating, targetFloating, parallelIndex, undefined, opposePipe));
    if (sourcePin) ({ x: sourceX, y: sourceY } = pinAnchor(sourceFloating, sourcePin));
    else ({ x: sourceX, y: sourceY } = avoidChipRow({ x: sourceX, y: sourceY }, sourceFloating, sourceChipCount));
    if (targetPin) ({ x: targetX, y: targetY } = pinAnchor(targetFloating, targetPin));
    else {
      ({ x: targetX, y: targetY } = avoidChipRow({ x: targetX, y: targetY }, targetFloating, targetChipCount));
      ({ x: targetX, y: targetY } = pullBackFromCenter({ x: targetX, y: targetY }, targetFloating.cx, targetFloating.cy));
    }
    ({ path: edgePath, labelX, labelY } = getFloatingCurvedPath(sourceX, sourceY, targetX, targetY, parallelIndex, undefined, opposePipe));
  } else if (bundlePoint) {
    ({ sourceX, sourceY, targetX, targetY, path: edgePath, labelX, labelY } =
      getBundledEdgeParams(sourceFloating, targetFloating, bundlePoint, undefined, sourceChipCount, targetChipCount));
  } else {
    ({ sourceX, sourceY, targetX, targetY } =
      getFloatingEdgeParamsWithBow(sourceFloating, targetFloating, parallelIndex, undefined, opposePipe));
    // Chip-row avoidance (both ends can have docked chips), then a small
    // arrowhead gap on the target end only — see edgeGeometry.js's own
    // comments on avoidChipRow/pullBackFromCenter for why each is scoped
    // the way it is.
    ({ x: sourceX, y: sourceY } = avoidChipRow({ x: sourceX, y: sourceY }, sourceFloating, sourceChipCount));
    ({ x: targetX, y: targetY } = avoidChipRow({ x: targetX, y: targetY }, targetFloating, targetChipCount));
    ({ x: targetX, y: targetY } = pullBackFromCenter({ x: targetX, y: targetY }, targetFloating.cx, targetFloating.cy));
    ({ path: edgePath, labelX, labelY } = getFloatingCurvedPath(sourceX, sourceY, targetX, targetY, parallelIndex, undefined, opposePipe));
  }
  const polarity = data?.polarity || '+';
  const unbacked = !!data?.unbacked;
  const delay = data?.delay || 'none';

  // 2G4: hash marks centered on labelX/labelY (the curve's own t=0.5
  // point, already computed above for the polarity badge), oriented off
  // the STRAIGHT chord between sourceX/sourceY and targetX/targetY rather
  // than the curve's exact tangent there. For a plain quadratic bow
  // (getFloatingCurvedPath) those happen to be identical -- a quadratic
  // bezier's derivative at t=0.5 reduces to targetPoint-sourcePoint,
  // independent of the control point -- and for a bundled cubic
  // (getBundledEdgeParams) they're a close approximation for the gentle
  // curves this app renders; exact enough for a small decorative glyph
  // that doesn't need to be pixel-true to the curve.
  const delayOffsets = DELAY_MARK_OFFSETS[delay];
  let delayMarks = null;
  if (delayOffsets) {
    const cdx = targetX - sourceX;
    const cdy = targetY - sourceY;
    const clen = Math.hypot(cdx, cdy) || 1;
    const ux = cdx / clen, uy = cdy / clen; // along the link
    const px = -uy, py = ux;                // perpendicular to it
    delayMarks = delayOffsets.map(along => ({
      x1: labelX + along * ux - px * DELAY_MARK_HALF_LEN,
      y1: labelY + along * uy - py * DELAY_MARK_HALF_LEN,
      x2: labelX + along * ux + px * DELAY_MARK_HALF_LEN,
      y2: labelY + along * uy + py * DELAY_MARK_HALF_LEN,
    }));
  }

  // Transient "Polarity → −" confirmation (UX-28) — cleared on unmount too,
  // so a link deleted mid-flash doesn't leave a dangling timer.
  const [flash, setFlash] = useState(null);
  const flashTimerRef = useRef(null);
  useEffect(() => () => { if (flashTimerRef.current) clearTimeout(flashTimerRef.current); }, []);

  function togglePolarity(e) {
    e.stopPropagation();
    // Same cycle as the Interview map: ? → + → − → ? (shared tap rule).
    const next = polarity === '?' ? '+' : polarity === '+' ? '-' : '?';
    if (data?.onTogglePolarity) data.onTogglePolarity(id, next);
    setFlash(next);
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    flashTimerRef.current = setTimeout(() => setFlash(null), POLARITY_FLASH_MS);
  }

  // Enter/Space activate the badge like a click (UX-28) — it's a real
  // button now (role="button"/tabIndex below), not just a clickable div.
  function onBadgeKeyDown(e) {
    if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return;
    e.preventDefault();
    togglePolarity(e);
  }

  // Opens the edit popover (VisualDesigner.jsx) — an alternative to the
  // node/pane right-click context menu for editing a link's polarity or
  // deleting it, reachable by clicking anywhere along the curve.
  function openEditor(e) {
    e.stopPropagation();
    if (data?.onOpenEditor) data.onOpenEditor(id, e.clientX, e.clientY);
  }

  // UX-24: polarity is model semantics, not status — a "-" link isn't an
  // error, so it no longer borrows d.danger/d.success.
  const badgeColor = polarity === '+' ? d.polarityPositive : polarity === '-' ? d.polarityNegative : d.warning;
  // Cross-lane links (Ticket 3, ADR-027) are muted via opacity, not
  // dasharray -- unbacked already owns the dasharray channel (4 3), and a
  // link can be both at once; opacity composes with that instead of
  // fighting it for the same visual slot.
  const crossesLane = !!data?.crossesLane;

  return (
    <>
      <path
        id={id} className="react-flow__edge-path"
        d={edgePath}
        style={{ stroke: d.borderLight, strokeWidth: 1.5, fill: 'none', strokeDasharray: unbacked ? '4 3' : undefined, strokeOpacity: crossesLane ? 0.45 : 1, ...style }}
        markerEnd={markerEnd}
      >
        {unbacked && <title>No evidence or assumption backs this link yet{crossesLane ? ' — also crosses a sub-model lane boundary' : ''}</title>}
        {!unbacked && crossesLane && <title>Crosses a sub-model lane boundary</title>}
      </path>
      {/* Replay: this link is on the loop currently in charge — dots run
          along it in the loop's colour, faster the bigger its share
          (VisualDesigner sets data.loopPulseSpeed/Color/Playing — flat
          primitives, so an unchanged edge keeps its object identity). */}
      {typeof data?.loopPulseSpeed === 'number' && (
        <MovingDots
          d={edgePath} speed={data.loopPulseSpeed} playing={data.loopPulsePlaying}
          color={data.loopPulseColor} testId="loop-pulse-dots"
        />
      )}
      {/* Wider, invisible hit-target so clicking anywhere near the curve (not
          just the 18px polarity badge) opens the edit popover — the visible
          stroke above is only 1.5px, too thin to reliably click. */}
      <path
        d={edgePath}
        className="nodrag nopan"
        style={{ stroke: 'transparent', strokeWidth: 14, fill: 'none', cursor: 'pointer' }}
        onClick={openEditor}
      />
      {/* 2G4 (ADR-031/UX-04): classic delay marks -- short = one hash pair,
          long = two pairs, at the curve's own midpoint. Pure SVG (not
          EdgeLabelRenderer's HTML overlay, which is screen-space) since
          this needs to live in the same flow-space coordinates as the
          path above. */}
      {delayMarks && (
        <g stroke={d.borderLight} strokeWidth={1.5} strokeOpacity={crossesLane ? 0.45 : 1} pointerEvents="none">
          <title>{delay === 'long' ? 'Long delay' : 'Short delay'}</title>
          {delayMarks.map((m, i) => <line key={i} x1={m.x1} y1={m.y1} x2={m.x2} y2={m.y2} />)}
        </g>
      )}
      {!data?.hidePolarity && <EdgeLabelPortal>
        {/* 44px hit target (the app's own touch-target standard, IconButton.jsx)
            wrapping a 24px visible badge — UX-28: the old 18px div was less
            than half that standard and mouse-only. */}
        <div
          role="button"
          tabIndex={0}
          style={{
            position: 'absolute',
            transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            pointerEvents: 'all', cursor: 'pointer', zIndex: 10,
            width: '44px', height: '44px',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
          className="nodrag nopan"
          onClick={togglePolarity}
          onKeyDown={onBadgeKeyDown}
          title={`Polarity: ${polarity}. Tap to change (? then + then −).`}
          aria-label={`Causal link polarity ${polarity}`}
        >
          <div
            aria-hidden="true"
            style={{
              background: d.surfaceAlt, border: `1px solid ${badgeColor}`,
              borderRadius: '50%', width: '24px', height: '24px',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: '13px', fontWeight: 'bold', color: badgeColor,
              boxShadow: t.shadow.sm,
            }}
          >
            {polarity === '+' ? '+' : polarity === '-' ? '−' : '?'}
          </div>
          {flash && (
            <div
              role="status"
              style={{
                position: 'absolute', bottom: '100%', left: '50%', transform: 'translateX(-50%)',
                marginBottom: '4px', padding: '3px 8px', borderRadius: t.radius.sm,
                background: d.surface, border: `1px solid ${d.border}`, boxShadow: t.shadow.md,
                fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, color: d.text,
                whiteSpace: 'nowrap', pointerEvents: 'none',
              }}
            >
              {`Polarity → ${flash === '+' ? '+' : flash === '-' ? '−' : 'not sure'}`}
            </div>
          )}
        </div>
      </EdgeLabelPortal>}
    </>
  );
}
