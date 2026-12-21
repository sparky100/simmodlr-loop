// Opens every sub-model of every fixture model in the boundary view and checks
// the diagram stays readable: every variable placed, nothing overlapping, and
// no column taller than BOUNDARY_MAX_ROWS nodes, both with every group
// expanded and as the view first opens (large groups collapsed).
import { describe, test, expect, beforeAll, afterEach, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen, cleanup } from '@testing-library/react';
import FocusedDependencyView from '../../src/ui/visual-designer/FocusedDependencyView.jsx';
import { buildSubModelBoundaryGraph } from '../../src/ui/visual-designer/focusedDependencyGraph.js';
import { layoutSubModelBoundary, BOUNDARY_MAX_ROWS } from '../../src/ui/visual-designer/focusedDependencyLayout.js';
import { PALETTES } from '../../src/ui/shared/ThemeContext.jsx';
import { collapseBoundaryGroups, boundaryGroups } from '../../src/ui/visual-designer/boundaryGroups.js';

const fixtureDir = join(__dirname, '../fixtures');
const files = [
  ...readdirSync(fixtureDir).filter(name => name.endsWith('.json')).map(name => join(fixtureDir, name)),
  // The supplier model the tall-column problem was reported on.
  join(__dirname, '../engine/fixtures/uk-electricity-supplier-gap3.json'),
];
const cases = files.flatMap(file => {
  const model = { id: file, ...JSON.parse(readFileSync(file, 'utf8')) };
  return (model.subModels || []).map(subModel => [`${file.split('/').pop()} · ${subModel.name}`, model, subModel]);
});

const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
afterEach(cleanup);

test('the fixtures cover the reported model and enough sub-models to matter', () => {
  expect(cases.some(([name]) => name.includes('Usage profiles'))).toBe(true);
  expect(cases.length).toBeGreaterThan(40);
});

const fullGraph = (model, subModel) => buildSubModelBoundaryGraph(model, subModel.id);
const everyGroupOpen = (model, graph) => Object.fromEntries(boundaryGroups(graph, model)
  .map(group => [group.key, { expanded: true, shown: Infinity }]));
const variants = cases.flatMap(([name, model, subModel]) => {
  const graph = fullGraph(model, subModel);
  return [
    [`${name} (all expanded)`, model, subModel, collapseBoundaryGroups(graph, model, everyGroupOpen(model, graph))],
    [`${name} (as opened)`, model, subModel, collapseBoundaryGroups(graph, model)],
  ];
});

describe.each(variants)('boundary view of %s', (name, model, subModel, graph) => {
  const layout = layoutSubModelBoundary(graph, { model });
  const feeds = new Set(graph.edges.filter(e => e.target === subModel.id).map(e => e.source));
  const reads = new Set(graph.edges.filter(e => e.source === subModel.id).map(e => e.target));
  // Feedback partners sit in a row under the sub-model, outside the blocks.
  const partners = new Set([...feeds].filter(id => reads.has(id)));

  test('places every node without overlaps and wraps tall sides into columns', () => {
    const rects = graph.nodes.map(node => {
      const position = layout.positions[node.id];
      expect(position, node.id).toBeDefined();
      return { id: node.id, ...position, width: layout.nodeWidth, height: layout.nodeHeight };
    });
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        expect(overlaps(rects[i], rects[j]), `${rects[i].id} overlaps ${rects[j].id}`).toBe(false);
      }
    }
    const columns = new Map();
    for (const rect of rects) {
      if (rect.id !== subModel.id && !partners.has(rect.id)) columns.set(rect.x, (columns.get(rect.x) || 0) + 1);
    }
    for (const count of columns.values()) expect(count).toBeLessThanOrEqual(BOUNDARY_MAX_ROWS);
  });

  test('labels each home sub-model block and keeps its members inside it', () => {
    const blocks = layout.groups;
    // Counts are variables, so a collapsed group still counts all its members.
    expect(blocks.reduce((sum, block) => sum + block.count, 0)).toBe(fullGraph(model, subModel).nodes.length - 1 - partners.size);
    for (let i = 0; i < blocks.length; i++) {
      for (let j = i + 1; j < blocks.length; j++) expect(overlaps(blocks[i], blocks[j])).toBe(false);
    }
    const membership = new Map([model.stocks, model.flows, model.auxiliaries, model.constants, model.tableFunctions]
      .flatMap(list => list || []).map(variable => [variable.id, variable.subModelId ?? variable.sectorId ?? null]));
    for (const node of graph.nodes) {
      const rect = { ...layout.positions[node.id], width: layout.nodeWidth, height: layout.nodeHeight };
      const block = blocks.find(item => overlaps(item, rect));
      if (node.id === subModel.id || partners.has(node.id)) {
        expect(block, node.id).toBeUndefined();
        continue;
      }
      expect(block.groupId ?? null).toBe(membership.get(node.id) ?? node.homeSubModelId ?? null);
      expect(rect.x >= block.x && rect.x + rect.width <= block.x + block.width &&
        rect.y >= block.y && rect.y + rect.height <= block.y + block.height).toBe(true);
    }
  });
});

describe.each(cases)('opening %s', (_, model, subModel) => {
  test('renders the view as first opened, with one outline per block', () => {
    const layout = layoutSubModelBoundary(collapseBoundaryGroups(fullGraph(model, subModel), model), { model });
    render(<FocusedDependencyView model={model} targetId={subModel.id} subModelId={subModel.id} selectedId={subModel.id}
      palette={PALETTES.dark} onSelect={vi.fn()} onRefocus={vi.fn()} onExit={vi.fn()} />);
    expect(screen.getByText(`Sub-model · ${subModel.name}`)).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Arrange by' }).value).toBe('sub-model');
    expect(screen.queryAllByTestId('boundary-group')).toHaveLength(layout.groups.length);
  });
});
