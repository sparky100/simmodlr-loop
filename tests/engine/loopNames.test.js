import { test, expect } from 'vitest';
import { resolveLoopPath, applyLoopNameChanges, namedMechanisms, consumeLoopNameChanges, rebaseLoopNames } from '../../src/engine/loopPaths.js';
import { applyEdits } from '../../mcp/src/edit.js';
const base = () => ({ stocks: [{id:'s', name:'Inventory', initialEquation:'10'}], flows:[{id:'f',name:'Shipping',equation:'Inventory / Delay',sourceStockId:'s'}], constants:[{id:'c',name:'Delay',value:2}], loopNames:{stale:'Existing name'} });
test('verified IDs and ordered names resolve the same exact cycle, independent of rotation', () => {
  const m=base(), loop=resolveLoopPath(m,{path:['Inventory','Shipping','Inventory']});
  expect(resolveLoopPath(m,{path:['f','s']}).stableId).toBe(loop.stableId);
  expect(resolveLoopPath(m,{stableId:loop.stableId}).nodeIds).toHaveLength(2);
  const named=applyLoopNameChanges(m,[{path:['s','f'],name:' Inventory depletion '}]);
  expect(named.loopNames).toEqual({stale:'Existing name',[loop.stableId]:'Inventory depletion'});
  expect(named.stocks).toBe(m.stocks);
  expect(namedMechanisms(named).find(l=>l.stableId===loop.stableId).unavailable).toBeUndefined();
  expect(applyLoopNameChanges(named,[{stableId:loop.stableId,name:null}]).loopNames).toEqual(m.loopNames);
  expect(applyLoopNameChanges(m,[{stableId:'stale',name:null}]).loopNames).toEqual({});
});
test('rejects invented IDs, constants, nonclosing paths, repeated members and ambiguous arrows atomically', () => {
  const m=base();
  for(const target of [{stableId:'R1'},{path:['s']},{path:['c','f']},{path:['s','f','s','f']},{path:['missing','s']},{path:['s','f'],stableId:'R1'}]) expect(()=>resolveLoopPath(m,target)).toThrow();
  const parallel={...m,causalLinks:[{id:'a',fromId:'s',toId:'f',polarity:'+'},{id:'b',fromId:'s',toId:'f',polarity:'+'}]};
  expect(()=>resolveLoopPath(parallel,{path:['s','f']})).toThrow(/ambiguous/);
  expect(()=>applyLoopNameChanges(m,[{path:['s','f'],name:'Good'},{path:['s','f'],name:'Duplicate'}])).toThrow(/same loop/);
  expect(()=>applyLoopNameChanges(m,[{path:['s','f'],name:''}])).toThrow();
  expect(m.loopNames).toEqual({stale:'Existing name'});
});
test('a flow pipe and a drawn causal link between the same pair resolve to the drawn link', () => {
  const m = {
    stocks: [{ id: 's', name: 'infected', initialEquation: '1' }],
    flows: [{ id: 'f', name: 'infection', equation: 'rate * infected', sourceStockId: null, destStockId: 's' }],
    auxiliaries: [{ id: 'rate', name: 'rate', equation: '0.1' }],
    constants: [{ id: 'k', name: 'k', value: 0.1 }],
    causalLinks: [{ id: 'cl_infection', fromId: 'f', toId: 's', polarity: '+' }],
  };
  const loop = resolveLoopPath(m, { path: ['infection', 'infected'] });
  expect(loop.linkIds).toContain('cl_infection');
  expect(loop.linkIds).not.toContain('__pipe__f__out');
  expect(resolveLoopPath(m, { path: ['f', 's'] }).stableId).toBe(loop.stableId);
});

test('MCP operation and transient JSON proposals preserve unrelated metadata', () => {
  const m={...base(),notes:'Author notes',graph:{nodes:{}}};
  const {model}=applyEdits(m,[{op:'name_loop',path:['Inventory','Shipping'],name:'Depletion'}]);
  expect(model.notes).toBe(m.notes);
  expect(model.graph).toEqual(m.graph);
  expect(Object.values(model.loopNames)).toContain('Depletion');
  expect(()=>applyEdits(m,[{op:'name_loop',path:['s','f'],name:'Good'},{op:'name_loop',stableId:'R1',name:'Bad'}])).toThrow();
  const consumed=consumeLoopNameChanges({...m,loopNameChanges:[{path:['s','f'],name:'Depletion'}]});
  expect(consumed).not.toHaveProperty('loopNameChanges');
  expect(consumed.loopNames).toEqual(model.loopNames);
});

test('rebasing preserves untouched naming metadata exactly when no path changes',()=>{
 for(const loopNames of [{stale:'Unresolved author name'},[{id:'legacy',name:'Author name'}]]) {
   const before={...base(),loopNames}, after={...before,description:'Edited description'};
   expect(rebaseLoopNames(before,after)).toBe(after);
   expect(rebaseLoopNames(before,after).loopNames).toBe(loopNames);
 }
});
