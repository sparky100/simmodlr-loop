import { NODE_LABELS } from '../../shared/nodeLabels.js';
import { isNameTaken } from '../../engine/variableUsage.js';

export const VARIABLE_LIST_KEY = {
  stock: 'stocks',
  flow: 'flows',
  auxiliary: 'auxiliaries',
  constant: 'constants',
  tableFunction: 'tableFunctions',
  annotation: 'annotations',
};

// Fresh-variable constructor, shared by VisualDesigner.addNode and the
// guided "+ Add" flow (GuidedAddFlow). Pure: no theme, no model — `index`
// is the count of existing variables of this kind, used only for the
// auto-name. Keeping it here lets both entry points build identical rows
// and lets the defaults be tested directly.
// A name no other variable in `model` uses: `base`, else `base 2`, `base 3`...
// Names are what equations refer to, and nothing else stops two variables
// sharing one, so a default name must never repeat an existing one (the
// index-based names did after a delete: Stock 1..3, delete Stock 1, add ->
// a second "Stock 3"). `alsoTaken` holds names added in the same batch.
export function uniqueVariableName(model, base, alsoTaken = null) {
  const taken = name => isNameTaken(model || {}, name) || !!alsoTaken?.has(name);
  if (!taken(base)) return base;
  for (let i = 2; ; i++) {
    const candidate = `${base} ${i}`;
    if (!taken(candidate)) return candidate;
  }
}

// `model` is optional; when given, the auto-name is made unique in it.
export function createVariable(kind, id, index, model = null) {
  const made = createRaw(kind, id, index);
  if (model && made.name !== undefined) {
    // "Stock 3" taken -> "Stock 4": keep counting up from the index-based number.
    const m = /^(.*) (\d+)$/.exec(made.name);
    if (m) {
      let n = Number(m[2]);
      while (isNameTaken(model, `${m[1]} ${n}`)) n += 1;
      made.name = `${m[1]} ${n}`;
    }
  }
  return made;
}

function createRaw(kind, id, index) {
  const n = index + 1;
  switch (kind) {
    case 'stock':
      return { id, name: `${NODE_LABELS.stock.singular} ${n}`, units: '', initialEquation: '0', nonNegative: false, description: '' };
    case 'flow':
      return { id, name: `${NODE_LABELS.flow.singular} ${n}`, units: '', equation: '0', sourceStockId: null, destStockId: null, biflow: false, description: '' };
    case 'auxiliary':
      return { id, name: `${NODE_LABELS.auxiliary.singular} ${n}`, units: '', equation: '0', description: '' };
    case 'constant':
      return { id, name: `Constant ${n}`, units: '', value: 1, min: null, max: null, description: '' };
    case 'tableFunction':
      return { id, name: `Table ${n}`, inputVariableId: null, outputUnits: '', xyData: [{ x: 0, y: 0 }, { x: 1, y: 1 }], interpolation: 'linear' };
    case 'annotation':
      return { id, text: '', color: null };
    default:
      throw new Error(`Unknown variable kind: ${kind}`);
  }
}
