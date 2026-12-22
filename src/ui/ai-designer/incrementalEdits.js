// A narrow, operation-based editing path for Loop's in-app Describe.
// Uses the same pure, atomic engine as the MCP instead of rewriting JSON.
// Unsupported/ambiguous requests are deliberately routed to full generation.
import { elementNamingRules } from '../../llm/elementNaming.js';
import { applyEdits, EditError } from '../../../mcp/src/edit.js';

export const DESCRIBE_EDIT_OPS = [
  'add_stock', 'add_flow', 'add_auxiliary', 'add_constant',
  'update', 'rename', 'delete', 'add_link', 'remove_link', 'name_loop',
];

const OP_FIELDS = {
  add_stock: ['name', 'initial', 'units', 'description', 'nonNegative'],
  add_flow: ['name', 'equation', 'from', 'to', 'units', 'description'],
  add_auxiliary: ['name', 'equation', 'units', 'description'],
  add_constant: ['name', 'value', 'units', 'description', 'min', 'max'],
  update: ['name', 'initial', 'equation', 'value', 'from', 'to', 'units', 'description', 'min', 'max', 'nonNegative'],
  rename: ['name', 'to'], delete: ['name'],
  name_loop: ['stableId', 'path', 'name'],
  add_link: ['from', 'to', 'polarity'], remove_link: ['from', 'to'],
};

// Avoid an unnecessarily large planner prompt on complex models. Full-model
// Describe stays available when the narrow path would be counterproductive.
export function shouldTryIncrementalEdit(request, model) {
  const count = ['stocks','flows','auxiliaries','constants'].reduce((n, k) => n + (model?.[k] || []).length, 0);
  return typeof request === 'string' && request.length <= 1200 && count > 0 && count <= 100;
}

// Keep the context compact while including the equations and identities the
// editor needs, including existing names for explicit naming requests.
// Evidence and layout never leave the model.
export function buildIncrementalEditPrompt(request, model) {
  const variables = {};
  for (const key of ['stocks', 'flows', 'auxiliaries', 'constants']) {
    variables[key] = (model[key] || []).map(v => ({
      id: v.id, name: v.name, units: v.units, description: v.description,
      equation: v.equation, initial: v.initialEquation, value: v.value,
      from: v.sourceStockId, to: v.destStockId,
      subModel: v.subModelId,
    }));
  }
  return `You edit an existing Loop system dynamics model. Return ONLY a JSON object, no markdown.
Choose {"mode":"operations","operations":[...]} ONLY if the request is a precise, targeted change expressible with the permitted operations. Otherwise return {"mode":"full_model"}.
A structural redesign, introducing subscript dimensions, changing table curves, ports, evidence, outputs or run settings, or any ambiguous request MUST use full_model. Never approximate an unsupported change.
Permitted operations: ${DESCRIBE_EDIT_OPS.join(', ')}.
Shapes:
{"op":"add_stock","name":"...","initial":"0","units":"...","description":"..."}
{"op":"add_flow","name":"...","equation":"...","from":null,"to":"existing stock name","units":"...","description":"..."}
{"op":"add_auxiliary","name":"...","equation":"...","units":"...","description":"..."}
{"op":"add_constant","name":"...","value":0,"units":"...","description":"..."}
{"op":"update","name":"existing name","equation":"..."} OR {"op":"update","name":"existing name","value":0} (also supports initial, units, description, min, max, from, to)
{"op":"rename","name":"existing name","to":"new name"}
{"op":"delete","name":"existing name"} (never set force)
{"op":"add_link","from":"existing name","to":"existing name","polarity":"+"}
{"op":"remove_link","from":"existing name","to":"existing name"}
{"op":"name_loop","path":["variable names in directed cycle order"],"name":"Meaningful mechanism name"} (or verified stableId instead of path; name:null removes one name)
Name only requested meaningful mechanisms, never every structural cycle. Paths must close using dependencies or flow accumulation; constants and initialization are excluded. Never invent stable IDs or use R1/B2 labels. Preserve unmentioned names; structural names do not establish run dominance.
Never change anything not requested; never invent extra operations. Never set force, subModel, or unrelated fields.
Use exact existing variable names. Only choose operations if ALL parts of the request fit; otherwise full_model. Choose the operation matching the element's kind: use add_flow when adding a rate that fills or drains an existing stock (from/to must name existing stocks); add_stock only for a new quantity that accumulates over time; add_auxiliary only for a quantity calculated from others; add_constant only for a fixed parameter. Never add an auxiliary for a rate that changes a stock - if the required stock does not exist yet, return mode:"full_model".
${elementNamingRules()}
Note for equations in update/add_*: a new element name with spaces is written in double quotes exactly as defined ("Base loss fraction"), never with underscores.
Maximum 12 operations. If unsure, full_model.
Current model variables: ${JSON.stringify(variables)}
Current loop names: ${JSON.stringify(model.loopNames || {})}
Current causal links: ${JSON.stringify(model.causalLinks || [])}
Current sub-models: ${JSON.stringify((model.subModels || []).map(x => ({id:x.id,name:x.name})))}
User request: ${request}`;
}

function validOperation(op) {
  if (!op || !Object.hasOwn(OP_FIELDS, op.op) || typeof op !== 'object' || Array.isArray(op)) return false;
  const permitted = new Set(['op', ...OP_FIELDS[op.op]]);
  return Object.keys(op).every(key => permitted.has(key));
}

export function parseIncrementalEditResponse(text) {
  const raw = String(text || '').trim().replace(/^\`\`\`(?:json)?\s*/i, '').replace(/\s*\`\`\`$/, '');
  const value = JSON.parse(raw);
  if (value?.mode === 'full_model') return null;
  if (value?.mode !== 'operations' || !Array.isArray(value.operations) || !value.operations.length || value.operations.length > 12) return null;
  if (value.operations.some(op => !validOperation(op))) return null;
  return value.operations;
}

export function applyIncrementalProposal(source, operations) {
  if (!Array.isArray(operations) || !operations.length || operations.length > 12) throw new EditError('Invalid edit plan.');
  for (const op of operations) {
    if (!validOperation(op)) throw new EditError('Unsupported edit operation.');
  }
  return applyEdits(source, operations);
}
