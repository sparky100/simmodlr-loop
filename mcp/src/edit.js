// Small, named edits to a Loop model — the MCP's alternative to rewriting
// the whole model JSON.
//
// Rewriting the whole model costs the assistant its context on a large
// model, and it can silently drop what the assistant did not understand:
// the canvas layout, the evidence, the model's tests, loop names. These
// operations change only what they name and leave everything else exactly
// as it was. A rename updates every equation that uses the old name, and a
// delete applies the same cascade the app's canvas does
// (resolveNodesDelete), so a model edited here is one the app would have
// produced.
//
// applyEdits is all-or-nothing: if any operation fails, it throws and the
// model is untouched, so a half-applied edit is never written.
//
// Pure: no files, no MCP.

import { renameVariableEverywhere, isNameTaken, planVariableDelete } from '../../src/engine/variableUsage.js';
import { resolveNodesDelete } from '../../src/ui/visual-designer/resolveNodesDelete.js';
import { renameSubscriptElement, planElementAddition, applyElementAddition, planSubscriptElementRemoval, removeSubscriptElement, SubscriptElementError } from '../../src/engine/subscriptElements.js';
import { getSubscripts, elementsOfSubscripts } from '../../src/engine/subscriptUtils.js';
import { declareSubModelInterface, removeSubModelInterface, isInterfaceDeclared, subModelPorts } from '../../src/engine/subModelInterface.js';
import { backfillDataBackingLinks } from '../../src/engine/dataBacking.js';
import { withOutputGroups } from '../../src/engine/outputGroups.js';
import { applyLoopNameChanges, LoopNameError } from '../../src/engine/loopPaths.js';
import { PROVENANCE_BASES, changedTargetKeys } from '../../src/engine/provenance.js';
import { assumptionNameFromText, recordNameFromText } from '../../src/engine/recordName.js';

export class EditError extends Error {}

const KINDS = [
  ['stocks', 'stock'],
  ['flows', 'flow'],
  ['auxiliaries', 'auxiliary'],
  ['constants', 'constant'],
  ['tableFunctions', 'table function'],
];

// The backing-link target type for a variable kind (ADR-017).
const TARGET_TYPE = { stock: 'stock', flow: 'flow', auxiliary: 'variable', constant: 'variable' };

const RUN_SETTINGS = ['startTime', 'stopTime', 'dt', 'savePer', 'timeUnit', 'startDate', 'integrationMethod', 'seed'];
const STOP_OPERATORS = ['<', '<=', '>', '>=', '=', '==', '!='];

// experimentDefaults.stopWhen: the engine stops at the first step the
// comparison holds. Validated here so a typo fails the edit, not every later
// run ("Stop rule: unknown variable" after the fact).
function stopRuleFrom(model, spec) {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    throw new EditError('stopWhen must be { variableId, operator, threshold } (a variable name or id), or null to remove it.');
  }
  const { v } = requireVariable(model, spec.variableId ?? spec.variable ?? spec.name, { kinds: ['stock', 'flow', 'auxiliary'] });
  if (v.subscripts?.length) throw new EditError(`"${v.name}" is subscripted; the stop variable must be a scalar.`);
  const operator = spec.operator ?? '>=';
  if (!STOP_OPERATORS.includes(operator)) throw new EditError(`stopWhen operator must be one of ${STOP_OPERATORS.join(', ')} (got "${operator}").`);
  return { variableId: v.id, operator, threshold: requireNumber(spec.threshold, 'stopWhen threshold') };
}

function findVariable(model, name, { kinds } = {}) {
  const k = String(name ?? '').trim();
  const pools = KINDS.filter(([, kind]) => !kinds || kinds.includes(kind));
  for (const exact of [true, false]) {
    for (const [list, kind] of pools) {
      const hit = (model[list] || []).find(v => (exact ? v.name === k || v.id === k : v.name.toLowerCase() === k.toLowerCase()));
      if (hit) return { v: hit, list, kind };
    }
  }
  return null;
}

function requireVariable(model, name, opts) {
  const hit = findVariable(model, name, opts);
  if (hit) return hit;
  const what = opts?.kinds ? opts.kinds.join(' or ') : 'variable';
  const names = KINDS.flatMap(([list]) => (model[list] || []).map(v => v.name));
  throw new EditError(`There is no ${what} called "${name}". Names in this model: ${names.slice(0, 40).join(', ')}${names.length > 40 ? ', …' : ''}.`);
}

function allIds(model) {
  const ids = new Set();
  for (const [list] of KINDS) for (const v of model[list] || []) ids.add(v.id);
  for (const list of ['causalLinks', 'evidence', 'assumptions', 'backingLinks', 'goals', 'subModels', 'referenceModes']) {
    for (const r of model[list] || []) if (r?.id) ids.add(r.id);
  }
  return ids;
}

// A readable id from the name, unique in the model.
function newId(model, base, prefix = '') {
  const slug = String(base || 'item').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'item';
  const ids = allIds(model);
  let id = `${prefix}${slug}`;
  for (let k = 2; ids.has(id); k++) id = `${prefix}${slug}_${k}`;
  return id;
}

function requireName(op) {
  const name = String(op.name ?? '').trim();
  if (!name) throw new EditError(`"${op.op}" needs a name.`);
  return name;
}

function requireFreeName(model, name, excludeId) {
  if (isNameTaken(model, name, excludeId)) throw new EditError(`"${name}" is already the name of another variable. Names must be unique.`);
}

function requireNumber(value, what) {
  const n = Number(value);
  // Number(true) is 1 and Number([5]) is 5, which would turn a typo into a silent edit.
  if (typeof value === 'boolean' || Array.isArray(value) || value === null || value === '' || value === undefined || !Number.isFinite(n)) throw new EditError(`${what} must be a number (got ${JSON.stringify(value)}).`);
  return n;
}

function subModelId(model, name) {
  if (name === undefined) return undefined;
  if (name === null || name === '') return null;
  const hit = (model.subModels || []).find(sm => sm.id === name || sm.name === name)
    || (model.subModels || []).find(sm => sm.name.toLowerCase() === String(name).toLowerCase());
  if (!hit) {
    const names = (model.subModels || []).map(sm => sm.name);
    throw new EditError(`There is no sub-model called "${name}".${names.length ? ` Sub-models: ${names.join(', ')}.` : ' This model has no sub-models.'}`);
  }
  return hit.id;
}

function stockId(model, name) {
  if (name === undefined) return undefined;
  if (name === null || name === '') return null;
  return requireVariable(model, name, { kinds: ['stock'] }).v.id;
}

// The fields an op may set on a variable, by kind. Anything else in the op
// is ignored rather than written, so a typo cannot add a stray field.
function fieldsFor(model, kind, op) {
  const out = {};
  if (op.units !== undefined) out.units = String(op.units);
  if (op.description !== undefined) out.description = String(op.description);
  const sm = subModelId(model, op.subModel);
  if (sm !== undefined) out.subModelId = sm;
  if (kind === 'stock') {
    if (op.initial !== undefined) out.initialEquation = String(op.initial);
    if (op.nonNegative !== undefined) out.nonNegative = !!op.nonNegative;
  }
  if (kind === 'flow' || kind === 'auxiliary') {
    if (op.equation !== undefined) out.equation = String(op.equation);
  }
  if (kind === 'flow') {
    const from = stockId(model, op.from);
    const to = stockId(model, op.to);
    if (from !== undefined) out.sourceStockId = from;
    if (to !== undefined) out.destStockId = to;
  }
  if (kind === 'constant') {
    if (op.value !== undefined) out.value = requireNumber(op.value, `The value of "${op.name}"`);
    if (op.min !== undefined) out.min = op.min === null ? null : requireNumber(op.min, 'min');
    if (op.max !== undefined) out.max = op.max === null ? null : requireNumber(op.max, 'max');
  }
  return out;
}

function addVariable(model, op, list, kind, required) {
  const name = requireName(op);
  requireFreeName(model, name);
  for (const [field, label] of required) {
    if (op[field] === undefined || op[field] === '') throw new EditError(`"${op.op}" for "${name}" needs ${label}.`);
  }
  const record = { id: newId(model, name), name, units: '', description: '', ...fieldsFor(model, kind, op) };
  return { model: { ...model, [list]: [...(model[list] || []), record] }, log: `Added ${kind} "${name}".` };
}

// What an evidence or assumption record backs: variables by name, one
// element as "Customers[East]", or a causal link as "From -> To".
function targetsFor(model, names, aggregate = null) {
  if (names === undefined) return [];
  const list = Array.isArray(names) ? names : [names];
  return list.map(n => {
    const link = String(n ?? '').match(/^(.+?)\s*->\s*(.+)$/);
    if (link) return causalLinkTarget(model, link[1].trim(), link[2].trim());
    const indexed = String(n ?? '').match(/^(.+?)\s*\[\s*(.+?)\s*\]$/);
    if (indexed) {
      if (aggregate) throw new EditError('`aggregate` applies to a whole subscripted variable, not one element; name the variable without [ ].');
      const hit = requireVariable(model, indexed[1], { kinds: ['stock', 'flow', 'auxiliary', 'constant'] });
      const subs = getSubscripts(hit.v);
      if (subs.length === 0) throw new EditError(`"${hit.v.name}" is not subscripted; attach to it without an element.`);
      const element = indexed[2].split(',').map(s => s.trim()).join('|');
      const rangeById = Object.fromEntries((model.subscriptRanges || []).map(r => [r.id, r]));
      if (!elementsOfSubscripts(subs, rangeById).includes(element)) {
        throw new EditError(`"${indexed[2]}" is not an element of ${hit.v.name}. Elements: ${elementsOfSubscripts(subs, rangeById).join(', ')}.`);
      }
      return { targetType: TARGET_TYPE[hit.kind], targetId: hit.v.id, element, name: `${hit.v.name}[${indexed[2]}]` };
    }
    const hit = requireVariable(model, n, { kinds: ['stock', 'flow', 'auxiliary', 'constant'] });
    if (aggregate && aggregate !== 'sum' && aggregate !== 'mean') throw new EditError('`aggregate` must be "sum" or "mean".');
    if (aggregate && getSubscripts(hit.v).length === 0) throw new EditError(`"${hit.v.name}" is not subscripted; aggregate applies to a subscripted variable.`);
    return { targetType: TARGET_TYPE[hit.kind], targetId: hit.v.id, name: hit.v.name, ...(aggregate ? { aggregate } : {}) };
  });
}

function causalLinkTarget(model, fromName, toName) {
  const from = requireVariable(model, fromName);
  const to = requireVariable(model, toName);
  const l = (model.causalLinks || []).find(c => c.fromId === from.v.id && c.toId === to.v.id);
  if (!l) throw new EditError(`There is no causal link from "${from.v.name}" to "${to.v.name}". Add it first with add_link.`);
  return { targetType: 'causal_link', targetId: l.id, name: `${from.v.name} -> ${to.v.name}` };
}

function backingLinksFor(model, recordType, recordId, targets) {
  const targetKey = t => `${t.targetType}|${t.targetId}|${t.element || ''}|${t.aggregate || ''}`;
  const existing = new Set((model.backingLinks || []).map(bl => `${bl.recordType}|${bl.recordId}|${bl.targetType}|${bl.targetId}|${bl.element || ''}|${bl.aggregate || ''}`));
  const out = [];
  let m = model;
  for (const t of targets) {
    if (existing.has(`${recordType}|${recordId}|${targetKey(t)}`)) continue;
    const id = newId(m, `${recordId}_${t.targetId}${t.element ? `_${t.element}` : t.aggregate ? `_${t.aggregate}` : ''}`, 'bl_');
    const link = {
      id, recordType, recordId, targetType: t.targetType, targetId: t.targetId,
      ...(t.element ? { element: t.element } : {}),
      ...(t.aggregate ? { aggregate: t.aggregate } : {}),
    };
    out.push(link);
    m = { ...m, backingLinks: [...(m.backingLinks || []), link] };
  }
  return out;
}

function findRecord(model, ref) {
  const k = String(ref ?? '').trim();
  const ev = (model.evidence || []).find(e => e.id === k);
  if (ev) return { recordType: 'evidence', record: ev };
  const as = (model.assumptions || []).find(a => a.id === k);
  if (as) return { recordType: 'assumption', record: as };
  throw new EditError(`There is no evidence or assumption with id "${ref}". Ids: ${[...(model.evidence || []), ...(model.assumptions || [])].map(r => r.id).join(', ') || 'none'}.`);
}

const OPS = {
  add_stock: (m, op) => addVariable(m, op, 'stocks', 'stock', [['initial', 'an `initial` value or equation']]),
  add_flow: (m, op) => addVariable(m, op, 'flows', 'flow', [['equation', 'an `equation`']]),
  add_auxiliary: (m, op) => addVariable(m, op, 'auxiliaries', 'auxiliary', [['equation', 'an `equation`']]),
  add_constant: (m, op) => addVariable(m, op, 'constants', 'constant', [['value', 'a `value`']]),

  update(m, op) {
    const { v, list, kind } = requireVariable(m, requireName(op));
    if (kind === 'table function') throw new EditError(`"${v.name}" is a table function; edit its points in Loop.`);
    const patch = fieldsFor(m, kind, op);
    if (Object.keys(patch).length === 0) throw new EditError(`"update" for "${v.name}" changes nothing. For a ${kind} you can set: ${updatableFields(kind).join(', ')}.`);
    const next = { ...m, [list]: m[list].map(x => (x.id === v.id ? { ...x, ...patch } : x)) };
    return { model: next, log: `Updated ${kind} "${v.name}": ${Object.keys(patch).join(', ')}.` };
  },

  rename(m, op) {
    const { v, kind } = requireVariable(m, requireName(op));
    const to = String(op.to ?? '').trim();
    if (!to) throw new EditError(`"rename" for "${v.name}" needs \`to\`, the new name.`);
    if (to === v.name) return { model: m, log: `"${v.name}" already has that name.` };
    requireFreeName(m, to, v.id);
    const next = renameVariableEverywhere(m, v.id, to);
    return { model: next, log: `Renamed ${kind} "${v.name}" to "${to}", and every equation that used it.` };
  },

  delete(m, op) {
    const { v, kind } = requireVariable(m, requireName(op));
    const plan = planVariableDelete(m, [v.id]);
    const breaking = plan.items.flatMap(it => it.breaking || []);
    if (breaking.length && !op.force) {
      const users = [...new Set(breaking.map(b => b.name || b.ownerName || b.id).filter(Boolean))];
      throw new EditError(`"${v.name}" is used in the equations of ${users.join(', ')}. Change those first, or pass "force": true to delete it anyway (they will then fail to validate).`);
    }
    return { model: resolveNodesDelete(m, [v.id]), log: `Deleted ${kind} "${v.name}", with its causal links, goals and backing links.` };
  },

  name_loop(m, op) {
    try {
      return { model: applyLoopNameChanges(m, [op]), log: op.name === null ? 'Removed the selected loop name.' : `Named the verified feedback mechanism ${JSON.stringify(op.name.trim())}.` };
    } catch (error) {
      if (error instanceof LoopNameError) throw new EditError(error.message);
      throw error;
    }
  },

  add_link(m, op) {
    const from = requireVariable(m, op.from).v;
    const to = requireVariable(m, op.to).v;
    const polarity = op.polarity === '-' || op.polarity === '−' ? '-' : '+';
    if ((m.causalLinks || []).some(l => l.fromId === from.id && l.toId === to.id)) {
      return { model: m, log: `A causal link from "${from.name}" to "${to.name}" already exists.` };
    }
    const link = { id: newId(m, `${from.id}_${to.id}`, 'cl_'), fromId: from.id, toId: to.id, polarity };
    return { model: { ...m, causalLinks: [...(m.causalLinks || []), link] }, log: `Linked "${from.name}" → "${to.name}" (${polarity}).` };
  },

  remove_link(m, op) {
    const from = requireVariable(m, op.from).v;
    const to = requireVariable(m, op.to).v;
    const gone = (m.causalLinks || []).filter(l => l.fromId === from.id && l.toId === to.id).map(l => l.id);
    if (!gone.length) throw new EditError(`There is no causal link from "${from.name}" to "${to.name}".`);
    const goneSet = new Set(gone);
    return {
      model: {
        ...m,
        causalLinks: m.causalLinks.filter(l => !goneSet.has(l.id)),
        backingLinks: (m.backingLinks || []).filter(bl => !(bl.targetType === 'causal_link' && goneSet.has(bl.targetId))),
      },
      log: `Removed the causal link "${from.name}" → "${to.name}".`,
    };
  },

  // The Run settings' named, ordered output sections (engine/outputGroups.js).
  // Sections arrange outputs and tick any variable they name, so a variable
  // placed in a section is shown; nothing here unticks an output.
  // Replaces the whole list rather than offering five small ops: an assistant
  // says "these are the sections, in this order". Variables keep their ids and
  // the ticked outputVariables list is updated in the same write, exactly as
  // the app's own editor does it (withOutputGroups), so the two cannot drift.
  set_output_sections(m, op) {
    if (!Array.isArray(op.sections)) {
      throw new EditError('"set_output_sections" needs `sections`: a list of { "name", "variables": [names] } in order.');
    }
    const seen = new Map();
    const groups = op.sections.map((section, index) => {
      const name = String(section?.name ?? '').trim();
      if (!name) throw new EditError(`sections[${index}] needs a "name".`);
      const variables = Array.isArray(section?.variables) ? section.variables : [];
      const variableIds = variables.map(entry => {
        const { v } = requireVariable(m, entry, { kinds: ['stock', 'flow', 'auxiliary'] });
        if (seen.has(v.id)) {
          throw new EditError(`"${v.name}" is in two sections ("${seen.get(v.id)}" and "${name}"). A variable belongs to one section: the order is the point.`);
        }
        seen.set(v.id, name);
        return v.id;
      });
      return { id: `grp_${index + 1}`, name, variableIds };
    });
    const next = withOutputGroups(m, groups);
    const count = groups.reduce((n, g) => n + g.variableIds.length, 0);
    return {
      model: next,
      log: `Set ${groups.length} output section${groups.length === 1 ? '' : 's'} (${count} variable${count === 1 ? '' : 's'}): ${groups.map(g => g.name).join(' → ')}.`,
    };
  },

  add_evidence(m, op) {
    if (op.seriesName !== undefined && (m.evidence || []).some(e => e.seriesName === String(op.seriesName).trim())) {
      throw new EditError(`A series named "${String(op.seriesName).trim()}" already exists. Each series needs its own name.`);
    }
    const description = String(op.description ?? '').trim();
    if (!description) throw new EditError('"add_evidence" needs a `description`.');
    const types = ['data', 'literature', 'expert_judgment', 'anecdote'];
    const dataPoints = op.dataPoints === undefined ? undefined : (Array.isArray(op.dataPoints) ? op.dataPoints : null);
    if (dataPoints === null) throw new EditError('`dataPoints` must be a list of { "time", "value" }.');
    const type = op.type ?? (dataPoints ? 'data' : 'literature');
    if (!types.includes(type)) throw new EditError(`Evidence type must be one of ${types.join(', ')}.`);
    const record = {
      id: newId(m, op.id || description.slice(0, 30), op.id ? '' : 'ev_'),
      name: String(op.name ?? '').trim() || recordNameFromText(description, 'Evidence'),
      type,
      description,
      source: String(op.source ?? ''),
      strength: op.strength === undefined ? 0.5 : requireNumber(op.strength, 'strength'),
      dateCaptured: String(op.dateCaptured ?? ''),
      ...(dataPoints ? { dataPoints: dataPoints.map((p, i) => ({ time: requireNumber(p?.time, `dataPoints[${i}].time`), value: requireNumber(p?.value, `dataPoints[${i}].value`) })) } : {}),
      ...dataSeriesFields(op, dataPoints),
    };
    let next = { ...m, evidence: [...(m.evidence || []), record] };
    const targets = targetsFor(next, op.attachTo, op.aggregate);
    const links = backingLinksFor(next, 'evidence', record.id, targets);
    next = { ...next, backingLinks: [...(next.backingLinks || []), ...links] };
    return { model: next, log: `Added evidence "${record.name || record.id}"${targets.length ? `, backing ${targets.map(t => t.name).join(', ')}` : ''}.` };
  },

  add_assumption(m, op) {
    const text = String(op.text ?? '').trim();
    if (!text) throw new EditError('"add_assumption" needs `text`.');
    const record = {
      id: newId(m, op.id || text.slice(0, 30), op.id ? '' : 'as_'),
      name: String(op.name ?? '').trim() || assumptionNameFromText(text),
      text,
      contested: !!op.contested,
      confidence: op.confidence === undefined ? 0.5 : requireNumber(op.confidence, 'confidence'),
    };
    let next = { ...m, assumptions: [...(m.assumptions || []), record] };
    const targets = targetsFor(next, op.attachTo, op.aggregate);
    const links = backingLinksFor(next, 'assumption', record.id, targets);
    next = { ...next, backingLinks: [...(next.backingLinks || []), ...links] };
    return { model: next, log: `Added assumption "${record.name || record.id}"${targets.length ? `, backing ${targets.map(t => t.name).join(', ')}` : ''}.` };
  },

  add_goal(m, op) {
    const v = requireVariable(m, op.variable, { kinds: ['stock', 'flow', 'auxiliary'] }).v;
    const metrics = ['stock final value', 'auxiliary final', 'stock mean', 'flow mean', 'stock peak', 'always', 'never'];
    const operators = ['<', '<=', '>', '>=', '='];
    const metric = op.metric ?? (m.stocks?.some(s => s.id === v.id) ? 'stock final value' : 'auxiliary final');
    if (!metrics.includes(metric)) throw new EditError(`Goal metric must be one of ${metrics.join(', ')}.`);
    const operator = op.operator ?? '>=';
    if (!operators.includes(operator)) throw new EditError(`Goal operator must be one of ${operators.join(', ')}.`);
    const label = String(op.label ?? `${v.name} ${operator} ${op.target}`).trim();
    const goal = { id: newId(m, op.id || label, op.id ? '' : 'goal_'), label, variableId: v.id, metric, operator, target: requireNumber(op.target, 'target'), ...(op.element ? { element: String(op.element) } : {}) };
    return { model: { ...m, goals: [...(m.goals || []), goal] }, log: `Added goal "${label}" (${metric} ${operator} ${goal.target} on ${v.name}).` };
  },

  add_test(m, op) {
    const v = requireVariable(m, op.variable, { kinds: ['stock', 'flow', 'auxiliary'] }).v;
    const metrics = ['final', 'mean', 'peak', 'at'];
    const metric = op.metric ?? 'final';
    if (!metrics.includes(metric)) throw new EditError(`Test metric must be one of ${metrics.join(', ')}.`);
    if (metric === 'at' && op.time === undefined) throw new EditError('A test with metric "at" needs `time`.');
    const label = String(op.label ?? `${v.name} ${metric}`).trim();
    const test = {
      id: newId(m, op.id || label, op.id ? '' : 'test_'), label, kind: 'recorded', variableId: v.id, metric,
      ...(metric === 'at' ? { time: requireNumber(op.time, 'time') } : {}),
      ...(op.element ? { element: String(op.element) } : {}),
      expected: requireNumber(op.expected, 'expected'),
      tolerance: op.tolerance === undefined ? 5 : requireNumber(op.tolerance, 'tolerance'),
      toleranceMode: op.toleranceMode === 'absolute' ? 'absolute' : 'percent',
    };
    return { model: { ...m, tests: [...(m.tests || []), test] }, log: `Added test "${label}" (${metric} of ${v.name} expected ${test.expected}).` };
  },

  add_reference_mode(m, op) {
    const v = requireVariable(m, op.variable, { kinds: ['stock', 'flow', 'auxiliary'] }).v;
    const description = String(op.description ?? '').trim();
    if (!description) throw new EditError('"add_reference_mode" needs a `description`: the behaviour over time the model must reproduce.');
    const sketchData = op.sketchData === undefined ? undefined : (Array.isArray(op.sketchData) ? op.sketchData : null);
    if (sketchData === null) throw new EditError('`sketchData` must be a list of { "time", "value" }.');
    const ref = {
      id: newId(m, op.id || description.slice(0, 30), op.id ? '' : 'rm_'), variableId: v.id, description,
      trendSketch: String(op.trendSketch ?? ''),
      ...(sketchData ? { sketchData: sketchData.map((p, i) => ({ time: requireNumber(p?.time, `sketchData[${i}].time`), value: requireNumber(p?.value, `sketchData[${i}].value`) })) } : {}),
    };
    return { model: { ...m, referenceModes: [...(m.referenceModes || []), ref] }, log: `Added reference mode for ${v.name}: ${description}` };
  },

  attach(m, op) {
    const { recordType, record } = findRecord(m, op.record);
    const targets = targetsFor(m, op.to, op.aggregate);
    if (!targets.length) throw new EditError('"attach" needs `to`: the variables (or "From -> To" causal links) the record backs.');
    const links = backingLinksFor(m, recordType, record.id, targets);
    return { model: { ...m, backingLinks: [...(m.backingLinks || []), ...links] }, log: `Attached ${recordType} "${record.name || record.id}" to ${targets.map(t => t.name).join(', ')}.` };
  },

  rename_element(m, op) {
    const range = (m.subscriptRanges || []).find(r => r.id === op.range || r.name === op.range);
    if (!range) throw new EditError(`There is no subscript range called "${op.range}". Ranges: ${(m.subscriptRanges || []).map(r => r.name).join(', ') || 'none'}.`);
    try {
      const { model, changes } = renameSubscriptElement(m, range.id, op.from, op.to);
      return { model, log: `Renamed element ${op.from} of ${range.name} to ${op.to}, with ${changes.values} value(s), ${changes.overrides} per-element equation(s) and ${changes.references} reference(s). Saved scenarios in Loop are not in the file; renaming the element in Loop updates them.` };
    } catch (e) {
      if (e instanceof SubscriptElementError) throw new EditError(e.message);
      throw e;
    }
  },

  add_element(m, op) {
    const range = (m.subscriptRanges || []).find(r => r.id === op.range || r.name === op.range);
    if (!range) throw new EditError(`There is no subscript range called "${op.range}". Ranges: ${(m.subscriptRanges || []).map(r => r.name).join(', ') || 'none'}.`);
    const elements = Array.isArray(op.elements) ? op.elements : (op.element ? [op.element] : []);
    if (!elements.length) throw new EditError('"add_element" needs `element` or `elements` — the names to add.');
    let plan;
    try {
      plan = planElementAddition(m, range.id, elements);
    } catch (e) {
      if (e instanceof SubscriptElementError) throw new EditError(e.message);
      throw e;
    }
    if (plan.constants.length === 0) {
      return { model: plan.model, log: `Added ${elements.join(', ')} to ${range.name}.` };
    }
    const copyFrom = op.copyFrom ? String(op.copyFrom) : null;
    if (copyFrom && !(range.elements || []).includes(copyFrom)) {
      throw new EditError(`"${copyFrom}" is not an element of ${range.name}; copy from one of: ${(range.elements || []).join(', ')}.`);
    }
    if (!copyFrom && op.fill !== 'zero') {
      const names = plan.constants.map(c => c.name).join(', ');
      throw new EditError(`Adding ${elements.join(', ')} needs a value for ${names}. Pass copyFrom: "<existing element>" to copy one, or fill: "zero" to make the gap explicit.`);
    }
    const { model, filled } = applyElementAddition(plan, { copyFrom });
    return {
      model,
      log: `Added ${elements.join(', ')} to ${range.name}; filled ${filled} value(s) ${copyFrom ? `from ${copyFrom}` : 'at 0'}.`,
    };
  },

  remove_element(m, op) {
    const range = (m.subscriptRanges || []).find(r => r.id === op.range || r.name === op.range);
    if (!range) throw new EditError(`There is no subscript range called "${op.range}". Ranges: ${(m.subscriptRanges || []).map(r => r.name).join(', ') || 'none'}.`);
    if (!(range.elements || []).includes(op.element)) {
      throw new EditError(`"${op.element}" is not an element of ${range.name}. Elements: ${(range.elements || []).join(', ')}.`);
    }
    const plan = planSubscriptElementRemoval(m, range.id, op.element);
    const model = removeSubscriptElement(m, range.id, op.element);
    const refs = plan.references.length
      ? ` Equations that index it (${plan.references.map(r => r.name).join(', ')}) will need changing.`
      : '';
    return { model, log: `Removed ${op.element} from ${range.name}, with ${plan.values} value(s) and ${plan.overrides} per-element equation(s).${refs}` };
  },

  // ADR-042: name a sub-model's ports. Adds an input-port auxiliary for
  // each outside variable it reads and flags its outputs and boundary
  // flows; rerunning it adds only what is missing. Runs are unchanged.
  declare_interface(m, op) {
    const id = subModelId(m, op.subModel ?? op.name);
    if (!id) throw new EditError('Name the sub-model: { "op": "declare_interface", "subModel": "Finance" }.');
    const name = m.subModels.find(sm => sm.id === id).name;
    const r = declareSubModelInterface(m, id);
    const ports = subModelPorts(r.model, id);
    const count = kind => ports.filter(p => p.port === kind).length;
    return {
      model: r.model,
      log: `${name}: interface declared — ${count('in')} input port(s)${r.created.length ? ` (${r.created.length} added: ${r.created.map(c => c.name).join(', ')})` : ''}, ${count('out')} output(s), ${count('flow')} flow port(s). Outside variables are now read inside it through the input ports; runs are unchanged.`,
    };
  },

  remove_interface(m, op) {
    const id = subModelId(m, op.subModel ?? op.name);
    if (!id) throw new EditError('Name the sub-model: { "op": "remove_interface", "subModel": "Finance" }.');
    const sm = m.subModels.find(s => s.id === id);
    if (!isInterfaceDeclared(sm)) throw new EditError(`${sm.name} has no declared interface.`);
    return { model: removeSubModelInterface(m, id), log: `${sm.name}: interface removed. Its input-port auxiliaries stay as ordinary auxiliaries, so equations and runs are unchanged.` };
  },

  set_run(m, op) {
    const patch = {};
    for (const k of RUN_SETTINGS) if (op[k] !== undefined) patch[k] = ['timeUnit', 'startDate', 'integrationMethod'].includes(k) ? String(op[k]) : requireNumber(op[k], k);
    let clearStop = false;
    if (op.stopWhen !== undefined) {
      if (op.stopWhen === null) clearStop = true;
      else patch.stopWhen = stopRuleFrom(m, op.stopWhen);
    }
    if (!Object.keys(patch).length && !clearStop) throw new EditError(`"set_run" changes nothing. You can set: ${[...RUN_SETTINGS, 'stopWhen'].join(', ')}.`);
    const experimentDefaults = { ...(m.experimentDefaults || {}), ...patch };
    if (clearStop) delete experimentDefaults.stopWhen;
    const parts = Object.entries(patch).map(([k, v]) => (
      k === 'stopWhen' ? `stopWhen = ${v.variableId} ${v.operator} ${v.threshold}` : `${k} = ${v}`
    ));
    if (clearStop) parts.push('stopWhen removed');
    return { model: { ...m, experimentDefaults }, log: `Run settings: ${parts.join(', ')}.` };
  },
};

function updatableFields(kind) {
  const common = ['units', 'description', 'subModel'];
  return {
    stock: ['initial', 'nonNegative', ...common],
    flow: ['equation', 'from', 'to', ...common],
    auxiliary: ['equation', ...common],
    constant: ['value', 'min', 'max', ...common],
  }[kind] || common;
}

export const EDIT_OPERATIONS = Object.keys(OPS);

/**
 * Applies a list of operations in order. Returns { model, log }.
 * Throws EditError — naming the failing operation — if any one fails, in
 * which case nothing is applied.
 */
// The fields that make an evidence record a series an equation can read with
// DATA(seriesName) (ADR-047). All optional; a record without `seriesName` is
// comparison data only, as before.
function dataSeriesFields(op, dataPoints) {
  const out = {};
  if (op.seriesName !== undefined) {
    const name = String(op.seriesName).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new EditError('`seriesName` must be letters, digits and underscores, starting with a letter (for example cap_unit_rate), so an equation can write DATA(cap_unit_rate).');
    if (!dataPoints || dataPoints.length === 0) throw new EditError('A series needs `dataPoints` [{ "time", "value" }].');
    out.seriesName = name;
  }
  if (op.unit !== undefined) out.unit = String(op.unit);
  if (op.between !== undefined) {
    if (op.between !== 'linear' && op.between !== 'step') throw new EditError('`between` must be "linear" or "step".');
    out.between = op.between;
  }
  if (op.asOf !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(op.asOf))) throw new EditError('`asOf` must be a date like 2026-10-01.');
    out.asOf = String(op.asOf);
  }
  if (op.expectedUpdate !== undefined && op.expectedUpdate !== null) {
    if (!['daily', 'monthly', 'quarterly', 'yearly'].includes(op.expectedUpdate)) throw new EditError('`expectedUpdate` must be "daily", "monthly", "quarterly" or "yearly".');
    out.expectedUpdate = op.expectedUpdate;
  }
  return out;
}

export function applyEdits(model, operations) {
  if (!Array.isArray(operations) || operations.length === 0) throw new EditError('Give `operations`: a list of edits, e.g. [{ "op": "update", "name": "rate", "value": 0.2 }].');
  let m = model;
  const log = [];
  // Per-item provenance hints for the caller (MCP stamps these as
  // unreviewed; Describe uses its own accepted stamp). `basis` is optional
  // on any operation and is not written onto the element itself.
  const provenance = { elements: {}, causalLinks: {} };
  operations.forEach((op, i) => {
    const fn = op && OPS[op.op];
    if (!fn) throw new EditError(`Operation ${i + 1}: unknown op ${JSON.stringify(op?.op)}. Use one of: ${EDIT_OPERATIONS.join(', ')}.`);
    if (op.basis !== undefined && !PROVENANCE_BASES.includes(op.basis)) {
      throw new EditError(`Operation ${i + 1} (${op.op}): basis must be one of ${PROVENANCE_BASES.join(', ')} (got ${JSON.stringify(op.basis)}). Nothing was changed.`);
    }
    try {
      const before = m;
      const r = fn(m, op);
      m = r.model;
      log.push(r.log);
      const changed = changedTargetKeys(before, m);
      for (const collection of ['elements', 'causalLinks']) {
        for (const id of Object.keys(changed[collection])) {
          if (op.basis !== undefined) provenance[collection][id] = op.basis;
          else if (!(id in provenance[collection])) provenance[collection][id] = 'unknown';
        }
      }
    } catch (e) {
      if (e instanceof EditError) throw new EditError(`Operation ${i + 1} (${op.op}${op.name ? ` "${op.name}"` : ''}): ${e.message} Nothing was changed.`);
      throw e;
    }
  });
  // A variable that reads a series with DATA() is backed by its record.
  const backing = backfillDataBackingLinks(m);
  if (backing !== (m.backingLinks || [])) m = { ...m, backingLinks: backing };
  return { model: m, log, provenance };
}

// ── What a save would lose ─────────────────────────────────────────────────
// The parts of a model an assistant is most likely to drop by rewriting the
// whole JSON, and least likely to notice it has.

const KEPT_LISTS = [
  ['evidence', 'evidence records'],
  ['assumptions', 'assumptions'],
  ['backingLinks', 'backing links'],
  ['tests', 'model tests'],
  ['referenceModes', 'reference modes'],
  ['causalLinks', 'causal links'],
  ['goals', 'goals'],
  ['subModels', 'sub-models'],
  ['scenarios', 'saved scenarios'],
  ['annotations', 'notes on the canvas'],
];

/**
 * What `next` has lost compared with `previous`: lists that shrank, the
 * canvas layout, the Overview notes, loop names. [] when nothing was lost.
 */
export function whatWouldBeLost(previous, next) {
  const lost = [];
  for (const [key, label] of KEPT_LISTS) {
    const a = Array.isArray(previous?.[key]) ? previous[key].length : 0;
    const b = Array.isArray(next?.[key]) ? next[key].length : 0;
    if (b < a) lost.push(`${a - b} of ${a} ${label}`);
  }
  const layout = m => Object.keys(m?.graph?.nodes || {}).length;
  if (layout(next) < layout(previous)) {
    lost.push(layout(next) === 0 ? 'the canvas layout' : `the canvas positions of ${layout(previous) - layout(next)} elements`);
  }
  if (String(previous?.notes || '').trim() && !String(next?.notes || '').trim()) lost.push('the Overview notes');
  // A stop rule is the modeller's run setting, not something an overwrite
  // should silently remove - the run would then continue past the event the
  // model was built to stop at.
  if (previous?.experimentDefaults?.stopWhen && !next?.experimentDefaults?.stopWhen) lost.push('the run\'s stop rule');
  const names = m => Object.keys(m?.loopNames || {}).length;
  if (names(next) < names(previous)) lost.push(`${names(previous) - names(next)} loop names`);
  return lost;
}
