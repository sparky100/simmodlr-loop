// Constants shared by the Design canvas and the pure helpers beside it.
import { MarkerType } from '@xyflow/react';
import { PIPE_STROKE_COLOR } from './edges/pipeStyle.js';

// Fit view can zoom out to MIN_ZOOM; below LOW_DETAIL_ZOOM, where a node's
// 13px name is under 5px on screen, nodes show as plain coloured shapes and
// sub-models get a large title instead.
export const MIN_ZOOM = 0.1;
export const LOW_DETAIL_ZOOM = 0.35;
// Mid detail (layout stream C3): between LOW_DETAIL_ZOOM and this, stocks and
// flows keep their names and values, while auxiliaries, constants and table
// functions show only their shape. Their names are too small to read there,
// but the backbone still is.
export const MID_DETAIL_ZOOM = 0.6;

// Both Design and Flow/Replay (readOnly) start on a reduced default rather
// than this full set (see visibleTypes below) -- ALL_VISIBLE_TYPES remains
// the full-set constant for anywhere that still needs it (e.g. tests).
export const ALL_VISIBLE_TYPES = ['stock', 'flow', 'auxiliary', 'constant', 'tableFunction'];
// The subset Structure view forces visibleTypes down to (see
// effectiveVisibleTypes below) -- the kinds the Stocks & flows tidy lays out.
export const STRUCTURE_VIEW_KINDS = ['stock', 'flow'];

// markerUnits: 'userSpaceOnUse' keeps this a fixed-size arrowhead no matter
// what strokeWidth the edge it terminates ends up with -- SVG's own default
// ('strokeWidth') scales the marker proportionally to the referencing
// edge's stroke width, which used to balloon into a huge arrowhead back
// when pipe stroke width varied with flow rate (a since-removed animated-
// flow-rate feature). 22x22 (was 16x16) -- at 16px it was hard to tell
// whether a causal link's thin (1.5px), floating-endpoint curve actually
// reached a node's connection point versus just passing near it; sized up
// for both edge kinds since pipes share this same marker.
export const PIPE_DEFAULT_MARKER_END = { type: MarkerType.ArrowClosed, color: PIPE_STROKE_COLOR, width: 22, height: 22, markerUnits: 'userSpaceOnUse' };
// 2G1 (ADR-031/UX-03): pipes got visibly heavier (6px outer stroke, was
// 2px) — their arrowhead scales to match so it doesn't look undersized
// against the new line weight, while causal links explicitly stay on
// PIPE_DEFAULT_MARKER_END above, unchanged, per the plan ("causal links
// unchanged (1.5px, curved)"). Set per-edge on pipeFlow edges themselves
// (buildGraphFromModel, the only place they're created — pipes are
// derived from flow.sourceStockId/destStockId, never hand-drawn via
// onConnect) rather than in defaultEdgeOptions, since that default is
// shared by both edge types and causal links must not inherit this size.
export const PIPE_MARKER_END = { type: MarkerType.ArrowClosed, color: PIPE_STROKE_COLOR, width: 30, height: 30, markerUnits: 'userSpaceOnUse' };
