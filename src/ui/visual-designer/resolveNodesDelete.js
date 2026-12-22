// Applies a node deletion (or bulk deletion) to the model. Pure — no React —
// so the canvas, the Define and Edit tabs and the Loop MCP server all apply
// the same cascade. (Moved out of VisualDesigner.jsx, which re-exports it.)

import { isGhostNodeId, ghostEntryIdFromNodeId, removeGhostEntry, cascadeDeleteGhostsForVariable, toGhostNodeId } from './ghosts.js';
import { pruneProvenance } from '../../engine/provenance.js';

// `ids` are the ids being deleted (React Flow's onNodesDelete passes node
// objects; the component maps them to ids before calling this).
function withoutVariable(experimentDefaults, id) {
  const ed = { ...experimentDefaults };
  for (const key of ['outputVariables', 'hiddenSliderParams']) {
    if (Array.isArray(ed[key])) ed[key] = ed[key].filter(v => v !== id);
  }
  // A stop rule that names this variable would make every run throw
  // ("Stop rule: unknown variable"), so it goes with the variable. The rule is
  // the modeller's, but the trigger no longer exists.
  if (ed.stopWhen && ed.stopWhen.variableId === id) delete ed.stopWhen;
  return ed;
}

// The same removal from the model's output groups. A group is left in place
// even when that empties it: it is a section the modeller named, and deleting
// one variable is not a request to delete the section (and it can be filled
// again). Sections render nothing for an empty group, so nothing breaks.
function withoutGroupMember(outputGroups, id) {
  return (outputGroups || []).map(group => (
    Array.isArray(group?.variableIds)
      ? { ...group, variableIds: group.variableIds.filter(v => v !== id) }
      : group
  ));
}

export function resolveNodesDelete(model, ids) {
  let u = { ...model };
  for (const id of ids) {
    // A ghost node deletes only its own graph.ghosts entry — it must never
    // touch the variable's row in any list, its primary graph.nodes entry,
    // or any causalLinks/flows referencing it.
    if (isGhostNodeId(id)) {
      u = { ...u, graph: { ...(u.graph || {}), ghosts: removeGhostEntry(u, ghostEntryIdFromNodeId(id)),
        ...(u.graph?.pinnedIds ? { pinnedIds: u.graph.pinnedIds.filter(p => p !== id) } : {}),
      } };
      continue;
    }
    // A sub-model container is an organizational grouping, not an ownership
    // relationship (ADR-024, extending ADR-007's own "deleting a variable
    // takes its sector membership with it, never the reverse" stance):
    // deleting it removes the subModels registry entry + its
    // graph.subModelLayout entry, and UNGROUPS every member (clears their
    // subModelId) rather than cascading their deletion.
    if (typeof id === 'string' && id.startsWith('subModel:')) {
      const subModelId = id.slice('subModel:'.length);
      const clearSubModelId = list => (list || []).map(v => v.subModelId === subModelId ? { ...v, subModelId: null } : v);
      u = { ...u,
        stocks: clearSubModelId(u.stocks), flows: clearSubModelId(u.flows), auxiliaries: clearSubModelId(u.auxiliaries), constants: clearSubModelId(u.constants), tableFunctions: clearSubModelId(u.tableFunctions),
        subModels: (u.subModels || []).filter(sm => sm.id !== subModelId),
        graph: { ...(u.graph || {}), subModelLayout: Object.fromEntries(Object.entries(u.graph?.subModelLayout || {}).filter(([k]) => k !== subModelId)) },
      };
      continue;
    }
    // Collect the ids of the causal links and reference modes this variable
    // drags down with it, so backing links aimed at THOSE (not just at the
    // variable itself) are cascaded too — otherwise deleteLink/deleteRM
    // would be the only paths that left them orphaned.
    const removedLinkIds = (u.causalLinks || []).filter(l => l.fromId === id || l.toId === id).map(l => l.id);
    const removedRmIds = (u.referenceModes || []).filter(rm => rm.variableId === id).map(rm => rm.id);
    const doomedTargets = new Set([id, ...removedLinkIds, ...removedRmIds]);
    u = { ...u,
      stocks:         (u.stocks        || []).filter(s  => s.id  !== id),
      flows:          (u.flows         || []).filter(f  => f.id  !== id).map(f => ({ ...f, sourceStockId: f.sourceStockId === id ? null : f.sourceStockId, destStockId: f.destStockId === id ? null : f.destStockId })),
      auxiliaries:    (u.auxiliaries   || []).filter(a  => a.id  !== id),
      constants:      (u.constants     || []).filter(c  => c.id  !== id),
      tableFunctions: (u.tableFunctions|| []).filter(tf => tf.id !== id).map(tf => ({ ...tf, inputVariableId: tf.inputVariableId === id ? null : tf.inputVariableId })),
      annotations:    (u.annotations   || []).filter(an => an.id !== id),
      causalLinks:    (u.causalLinks   || []).filter(l  => l.fromId !== id && l.toId !== id),
      referenceModes: (u.referenceModes || []).filter(rm => rm.variableId !== id),
      goals:          (u.goals         || []).filter(g  => g.variableId !== id),
      // The model's own tests on it: a test of a variable that no longer
      // exists can never be evaluated, and would sit in the Tests tab as
      // "not evaluated" checking nothing.
      ...(u.tests ? { tests: u.tests.filter(t => t.variableId !== id) } : {}),
      // The Run settings' lists of it (Output Variables, hidden sliders) —
      // ignored by a run, but left behind they are stale entries in the
      // settings and in the published simulator's defaults.
      ...(u.experimentDefaults ? { experimentDefaults: withoutVariable(u.experimentDefaults, id) } : {}),
      // ...and the headline figures. A deleted variable cannot be a headline;
      // the rest keep their order.
      ...(Array.isArray(u.headlineOutputs) ? { headlineOutputs: u.headlineOutputs.filter(v => v !== id) } : {}),
      // ...and the curated output groups. The group itself stays (see
      // withoutGroupMember above).
      ...(Array.isArray(u.outputGroups) ? { outputGroups: withoutGroupMember(u.outputGroups, id) } : {}),
      // A sub-model whose headline it was keeps the sub-model, without a
      // headline, rather than pointing at nothing.
      ...(u.subModels ? { subModels: u.subModels.map(sm => (sm.headlineVariableId === id ? { ...sm, headlineVariableId: null } : sm)) } : {}),
      backingLinks:   (u.backingLinks  || []).filter(bl => !doomedTargets.has(bl.targetId)),
      graph: {
        ...(u.graph || {}),
        nodes: Object.fromEntries(Object.entries(u.graph?.nodes || {}).filter(([k]) => k !== id)),
        // Amounts+Flows view's own position map — same cleanup as graph.nodes
        // above (a no-op for non-stock/flow ids, which never had an entry
        // here in the first place, same as that filter doesn't check kind
        // either).
        structureNodes: Object.fromEntries(Object.entries(u.graph?.structureNodes || {}).filter(([k]) => k !== id)),
        // Deleting the primary must never leave a ghost pointing at a
        // variable that no longer exists — strip every ghost entry for it too.
        ghosts: cascadeDeleteGhostsForVariable(u, id),
        ...(u.graph?.pinnedIds ? { pinnedIds: u.graph.pinnedIds.filter(p => p !== id && !(u.graph.ghosts || []).some(g => g.variableId === id && toGhostNodeId(g.id) === p)) } : {}),
        ...(u.graph?.structurePinnedIds ? { structurePinnedIds: u.graph.structurePinnedIds.filter(p => p !== id) } : {}),
      },
    };
  }
  return pruneProvenance(u);
}

