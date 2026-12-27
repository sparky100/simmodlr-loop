// Generates the 7-section run report.
// docx bundling has Vite compatibility issues; HTML + browser print is the v1.0 solution.
// See docs/decisions/ for the ADR.
//
// The report is built once (buildRunReport — the async part: the diagram
// capture and the LLM recommendations) and then rendered either as HTML
// (a web page, or printed to PDF) or as Markdown. Both renderers read the
// same built object, so the two formats cannot disagree about a run, and
// asking for a second format does not ask the LLM for a second, different
// set of recommendations.

import { detectLoops } from '../engine/loops.js';
import { computeLoopDominance } from '../engine/loopDominance.js';
import { callLLM } from '../llm/apiClient.js';
import { buildReportRecommendationsPrompt, parseReportRecommendations } from '../llm/prompts.js';
import { getModelImageDataUrl } from '../ui/visual-designer/canvasExport.js';
import { NODE_LABELS } from '../shared/nodeLabels.js';
import { buildOutputSections, hasAuthoredSections, NO_SUB_MODEL_NAME } from '../engine/outputGroups.js';
import { formatDisplayNumber } from '../ui/shared/charts/formatValue.js';
import { buildStatement } from '../engine/statementTable.js';
import { evaluateGoals } from '../engine/goalsEvaluation.js';
import { elementLabel, elementVariableName, getSubscripts, elementsOfSubscripts } from '../engine/subscriptUtils.js';
import { explainSubModel } from '../engine/modelExplanation.js';
import { dateForTime, isCalendarModeEnabled } from '../engine/calendarTime.js';
import { robustnessFor } from './robustnessSummary.js';

// Every number in the report goes through here, so the statement, the results
// table and the goal table agree with each other and with the Run tab. The
// precision scales with magnitude (formatDisplayNumber). A small non-zero value
// that would round to 0.00 is shown in exponential notation instead, as the
// metric cards do, so it cannot read as "nothing happened".
export function reportNumber(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  if (value !== 0 && Math.abs(value) < 0.005) return value.toExponential(2);
  return formatDisplayNumber(value);
}

// Every string below comes from user-editable model/run data (names,
// descriptions, narrative text, LLM-generated recommendations) — escape
// before interpolating into the HTML template so this report can't be a
// stored-XSS vector if it's ever rendered inline instead of only downloaded.
function esc(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function buildRunReport(model, result, experimentConfig, runMeta) {
  const {
    runId, runLabel, engineVersion, seed, prnAlgorithm = 'mulberry32',
    runTimestamp, narrativeText, modelDescriptionText,
  } = runMeta;

  // Capture canvas image
  const imageDataUrl = await getModelImageDataUrl().catch(() => null);

  // Get recommendations — 4I (FN-29): grounded in 4G's own loop-dominance
  // shares for this result, same as AIInsightsPanel's Loops tab, so a
  // recommendation citing "R1 dominates" agrees with what the Loops panel
  // itself would show for this exact run.
  let recommendations = [];
  try {
    const extras = result ? { loopDominance: computeLoopDominance(model, result) } : {};
    const text = await callLLM(buildReportRecommendationsPrompt(model, result, extras), 700, { feature: 'results' });
    recommendations = parseReportRecommendations(text);
  } catch (_) { /* graceful fallback */ }

  const loops = detectLoops(model);

  const date = new Date(runTimestamp || Date.now());
  const dateStr = date.toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' });

  // Output variable stats. A subscripted variable is one row per element:
  // its recorded values are { element: value } objects, and reducing them
  // as numbers would produce NaN (and `.toFixed` on the object used to
  // throw). The scalar path is unchanged.
  const varStats = [];
  const allVars = [...(model.stocks||[]), ...(model.flows||[]), ...(model.auxiliaries||[])];
  const rangeById = Object.fromEntries((model.subscriptRanges || []).map(r => [r.id, r]));
  const statsOf = (values) => {
    const nums = values.filter(v => typeof v === 'number' && Number.isFinite(v));
    if (nums.length === 0) return { min: NaN, max: NaN, mean: NaN, final: NaN };
    return {
      min: nums.reduce((a, b) => Math.min(a, b), Infinity),
      max: nums.reduce((a, b) => Math.max(a, b), -Infinity),
      mean: nums.reduce((a, b) => a + b, 0) / nums.length,
      final: nums.at(-1),
    };
  };
  for (const [id, vals] of Object.entries(result?.timeSeries || {})) {
    const v = allVars.find(x => x.id === id);
    if (!v || vals.length === 0) continue;
    const subs = getSubscripts(v);
    if (subs.length > 0) {
      for (const element of elementsOfSubscripts(subs, rangeById)) {
        const elementValues = vals.map(row => (row && typeof row === 'object' ? row[element] : undefined));
        varStats.push({
          id: `${id}::${element}`,
          baseId: id,
          element,
          name: elementVariableName(v.name, element),
          units: v.units || '—',
          ...statsOf(elementValues),
        });
      }
    } else {
      // Not Math.min/max(...vals): spreading a long time series as call
      // arguments blows V8's call-stack limit past roughly 100k elements.
      const min = vals.reduce((a, b) => Math.min(a, b), Infinity), max = vals.reduce((a, b) => Math.max(a, b), -Infinity), final = vals.at(-1);
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      varStats.push({ id, baseId: id, name: v.name, units: v.units || '—', min, max, mean, final });
    }
  }

  // The modeller's output sections, when they have arranged any: results are
  // ordered and labelled by section, so the printed report reads in the order
  // the modeller chose rather than the order the engine recorded.
  // The modeller's own sections when they have arranged any, otherwise the
  // sub-models (the arrangement the Run tab uses). A model with neither gets no
  // section column.
  const hasSubModels = (model.subModels || []).length > 0;
  const sections = (hasAuthoredSections(model) || hasSubModels) ? buildOutputSections(model) : null;
  let orderedStats = varStats;
  // The statement page: any output sections will do, authored or the migrated
  // "Outputs" one, so a model built by an assistant (which writes
  // outputVariables but may not curate sections) still gets the page.
  const allOutputSections = buildOutputSections(model);
  const statementTable = (allOutputSections.length && result)
    ? buildStatement(model, result, { period: 'year' })
    : null;
  if (sections) {
    // Rank by section position, and within a section by the order the
    // modeller put the rows in — not by the order the engine recorded them.
    const rank = new Map();
    for (const section of sections) {
      for (const id of section.variableIds) if (!rank.has(id)) rank.set(id, rank.size);
    }
    const sectionNameOf = new Map();
    for (const section of sections) {
      for (const id of section.variableIds) if (!sectionNameOf.has(id)) sectionNameOf.set(id, section.name);
    }
    orderedStats = varStats
      .map(stat => ({ ...stat, section: sectionNameOf.get(stat.baseId ?? stat.id) ?? NO_SUB_MODEL_NAME, rank: rank.get(stat.baseId ?? stat.id) ?? Number.MAX_SAFE_INTEGER }))
      .sort((a, b) => a.rank - b.rank)
      .map(({ rank: _rank, ...stat }) => stat);
  }

  // Goal status. Read through evaluateGoals, the same evaluator the Run
  // tab and the published page use, so a report cannot disagree with them
  // — and so a goal on one element of a subscripted variable is read from
  // that element rather than from an object (which used to throw).
  const goalList = model.goals || [];
  const goalEval = result ? evaluateGoals(goalList, result, model) : [];
  const goalRows = goalList.map((goal, i) => {
    const ev = goalEval[i];
    const actual = ev?.evaluated ? ev.actual : null;
    const label = `${goal.label || goal.metric || 'Goal'}${goal.element ? ` [${elementLabel(goal.element)}]` : ''}`;
    return {
      label,
      target: `${goal.operator} ${goal.target}`,
      actual: typeof actual === 'number' && Number.isFinite(actual) ? reportNumber(actual) : 'N/A',
      met: ev ? (ev.evaluated ? !!ev.pass : null) : null,
    };
  });

  // Sub-models are the report's map of the model: name, what it is for and
  // how many variables it holds. Their members are not listed.
  const subModels = (model.subModels || []).filter(Boolean).map(sm => {
    const explanation = explainSubModel(model, sm.id);
    return { name: sm.name || 'Sub-model', description: explanation?.description || '', memberCount: explanation?.memberCount ?? 0 };
  });
  const loopCounts = { reinforcing: loops.reinforcing.length, balancing: loops.balancing.length };

  return {
    model, experimentConfig: experimentConfig || {},
    runId, runLabel, engineVersion, seed, prnAlgorithm,
    narrativeText, modelDescriptionText,
    dateStr, imageDataUrl, loopCounts, subModels, varStats: orderedStats, hasSections: Boolean(sections),
    // The same run read as a statement — only when the modeller has arranged
    // sections and the model has real dates (a report column of arbitrary
    // slices would be noise). Annual, because print has a column budget.
    statement: (result && statementTable && statementTable.calendar && statementTable.rows.some(r => r.kind === 'line')) ? statementTable : null,
    goalRows, recommendations,
    robustness: robustnessFor(model, result),
    // Why and when the run ended before stopTime (experimentDefaults.stopWhen
    // in the run's own configuration), or null for a completed run.
    stopped: result?.meta?.stopped || null,
  };
}

// One sentence for a run that ended early: the report must not present the
// stop as the model's own horizon.
function stoppedSentence(model, cfg, stopped) {
  if (!stopped) return '';
  const startDate = cfg?.startDate ?? model?.experimentDefaults?.startDate;
  const timeUnit = cfg?.timeUnit ?? model?.experimentDefaults?.timeUnit;
  const date = isCalendarModeEnabled({ startDate, timeUnit }) ? dateForTime(startDate, stopped.time, timeUnit) : null;
  const when = date ? date.format('D MMM YYYY') : `${stopped.time} time units`;
  const value = Number.isFinite(stopped.value) ? reportNumber(stopped.value) : '—';
  return `The run ended at ${when}: ${stopped.variable} reached ${value} (stop rule ${stopped.operator} ${stopped.threshold}). Nothing after that point is simulated.`;
}

// The statement page: the modeller's sections as rows, years across. Print has
// a column budget, so the periods are chunked and each chunk repeats the line
// column with a "(continued)" heading — dropping columns silently is the one
// thing a financial reader will catch.
const STATEMENT_COLUMNS_PER_BLOCK = 6;

function statementNumber(value) {
  return reportNumber(value);
}

function statementBlocks(statement) {
  const blocks = [];
  for (let start = 0; start < statement.columns.length; start += STATEMENT_COLUMNS_PER_BLOCK) {
    blocks.push({ start, columns: statement.columns.slice(start, start + STATEMENT_COLUMNS_PER_BLOCK) });
  }
  return blocks;
}

const STATEMENT_NOTE = 'Summed over the period for rates, period-end for levels, averaged for per-unit figures. * a period the run only partly covers.';

function statementHtml(statement) {
  const tables = statementBlocks(statement).map((block, index) => `
<h3>Results by year${index > 0 ? ' (continued)' : ''}</h3>
<table>
  <tr><th>Line</th>${block.columns.map(c => `<th>${esc(c.label)}${c.short ? ' *' : ''}</th>`).join('')}</tr>
  ${statement.rows.map(row => (row.kind === 'section'
    ? `<tr><td colspan="${block.columns.length + 1}" style="background:#F5F6FA;font-weight:bold;">${esc(row.name)}</td></tr>`
    : `<tr><td>${esc(row.label)}${row.units ? ` <span style="color:#777;">(${esc(row.units)})</span>` : ''} <span style="color:#777;font-size:11px;">[${row.rule === 'integral' ? 'sum' : esc(row.rule)}]</span></td>${row.cells.slice(block.start, block.start + block.columns.length).map(v => `<td>${statementNumber(v)}</td>`).join('')}</tr>`)).join('')}
</table>`).join('');
  return `${tables}
<p style="font-size:12px;color:#555;">${STATEMENT_NOTE}${statement.warnings.length ? ` ${esc(statement.warnings.join(' '))}` : ''}</p>`;
}

function statementMarkdown(statement) {
  const parts = statementBlocks(statement).map((block, index) => {
    const header = ['Line', ...block.columns.map(c => `${c.label}${c.short ? ' *' : ''}`)];
    const rows = [];
    for (const row of statement.rows) {
      if (row.kind === 'section') {
        rows.push([`**${row.name}**`, ...block.columns.map(() => '')]);
        continue;
      }
      rows.push([
        `${row.label}${row.units ? ` (${row.units})` : ''} [${row.rule === 'integral' ? 'sum' : row.rule}]`,
        ...row.cells.slice(block.start, block.start + block.columns.length).map(statementNumber),
      ]);
    }
    return `### Results by year${index > 0 ? ' (continued)' : ''}\n\n${mdTable(header, rows)}`;
  }).join('\n\n');
  return `${parts}\n\n_${STATEMENT_NOTE}_`;
}

// One line for the loops: how many there are, not each loop's path. The
// dominance panel on the Run tab is where a reader looks at individual loops.
function loopCountsText({ reinforcing, balancing }) {
  if (reinforcing + balancing === 0) return '';
  const r = `${reinforcing} reinforcing`;
  const b = `${balancing} balancing`;
  return `${r} and ${b} feedback ${reinforcing + balancing === 1 ? 'loop' : 'loops'} in the model.`;
}

export function runReportHtml(report) {
  const {
    model, experimentConfig, runId, runLabel, engineVersion, seed, prnAlgorithm,
    narrativeText, modelDescriptionText, dateStr, imageDataUrl, loopCounts, subModels, varStats, hasSections, statement, goalRows, recommendations, robustness, stopped,
  } = report;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>${esc(model.name)} — Simulation Report</title>
<style>
  body { font-family: 'Segoe UI', Arial, sans-serif; color: #222; margin: 0; padding: 0; }
  .page { max-width: 800px; margin: 0 auto; padding: 40px; }
  h1 { color: #1A252F; }
  h2 { color: #2C3E50; border-bottom: 2px solid #E8E8E8; padding-bottom: 8px; margin-top: 32px; }
  table { width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 13px; }
  th { background: #F5F6FA; text-align: left; padding: 8px; border: 1px solid #ddd; }
  td { padding: 8px; border: 1px solid #ddd; }
  .cover { text-align: center; padding: 60px 0; }
  .confidential { color: #C0392B; font-weight: bold; font-size: 18px; }
  .provenance { background: #FEF9E7; border: 1px solid #F39C12; padding: 12px 16px; border-radius: 6px; font-size: 12px; }
  .rec { background: #EEF4FB; border-left: 4px solid #2E5C8A; padding: 12px 16px; margin: 12px 0; border-radius: 4px; }
  .rec .headline { font-weight: bold; }
  .goal-met { color: #27AE60; } .goal-miss { color: #C0392B; } .goal-na { color: #7F8C8D; }
  .loop-r { color: #27AE60; font-weight: bold; } .loop-b { color: #E67E22; font-weight: bold; }
  @media print { .page { padding: 20px; } }
</style>
</head>
<body>
<div class="page">

<div class="cover">
  <h1>${esc(model.name)}</h1>
  <p style="font-size:20px;color:#555;">Simulation Analysis Report</p>
  <p>${esc(runLabel)}</p>
  <p>${dateStr}</p>
  <p>Prepared using Loop v${esc(engineVersion)}</p>
  <p class="confidential">CONFIDENTIAL</p>
</div>

<h2>1. Model Summary</h2>
${modelDescriptionText ? `<p>${esc(modelDescriptionText)}</p>` : model.description ? `<p>${esc(model.description)}</p>` : '<p><em>No model description available.</em></p>'}
<h3>Model Structure</h3>
<table><tr><th>Component</th><th>Count</th></tr>
<tr><td>${NODE_LABELS.stock.plural}</td><td>${(model.stocks||[]).length}</td></tr>
<tr><td>${NODE_LABELS.flow.plural}</td><td>${(model.flows||[]).length}</td></tr>
<tr><td>${NODE_LABELS.auxiliary.plural}</td><td>${(model.auxiliaries||[]).length}</td></tr>
<tr><td>${NODE_LABELS.constant.plural}</td><td>${(model.constants||[]).length}</td></tr>
<tr><td>Integration method</td><td>${esc(experimentConfig?.integrationMethod?.toUpperCase())}</td></tr>
<tr><td>DT</td><td>${esc(experimentConfig?.dt)}</td></tr>
</table>
${subModels.length > 0 ? `<h3>Sub-models</h3><table><tr><th>Sub-model</th><th>Variables</th><th>What it does</th></tr>${subModels.map(sm => `<tr><td>${esc(sm.name)}</td><td>${sm.memberCount}</td><td>${sm.description ? esc(sm.description) : '<em>No description yet</em>'}</td></tr>`).join('')}</table>` : ''}
${imageDataUrl ? `<h3>Model Diagram</h3><img src="${imageDataUrl}" style="max-width:100%;border:1px solid #ddd;" alt="Model diagram"><p style="font-size:12px;color:#888;">Figure 1: Model diagram</p>` : ''}
${loopCountsText(loopCounts) ? `<h3>Feedback Loops</h3><p>${esc(loopCountsText(loopCounts))}</p>` : ''}

<h2>2. Experiment Configuration</h2>
<table><tr><th>Parameter</th><th>Value</th></tr>
<tr><td>Stop time</td><td>${esc(experimentConfig?.stopTime)}</td></tr>
<tr><td>DT</td><td>${esc(experimentConfig?.dt)}</td></tr>
<tr><td>Integration method</td><td>${esc(experimentConfig?.integrationMethod)}</td></tr>
<tr><td>Warmup period</td><td>${esc(experimentConfig?.warmupPeriod)}</td></tr>
<tr><td>Seed</td><td>${esc(seed)}</td></tr>
<tr><td>PRNG algorithm</td><td>${esc(prnAlgorithm)}</td></tr>
<tr><td>Engine version</td><td>${esc(engineVersion)}</td></tr>
</table>

<h2>3. Results</h2>
${varStats.length > 0 ? `<table><tr>${hasSections ? '<th>Section</th>' : ''}<th>Variable</th><th>Units</th><th>Mean</th><th>Final</th></tr>${varStats.map(v => `<tr>${hasSections ? `<td>${esc(v.section)}</td>` : ''}<td>${esc(v.name)}</td><td>${esc(v.units)}</td><td>${reportNumber(v.mean)}</td><td>${reportNumber(v.final)}</td></tr>`).join('')}</table>` : '<p><em>No output variables recorded.</em></p>'}
${statement ? statementHtml(statement) : ''}
${robustness ? `<div class="provenance"><strong>Robustness: ${esc(robustness.stateLabel)}.</strong> ${esc(robustness.headline)}${robustness.messages.length ? `<ul>${robustness.messages.slice(0, 3).map(m => `<li>${esc(m)}</li>`).join('')}</ul>` : ''}</div>` : ''}
${goalRows.length > 0 ? `<h3>Goal Status</h3><table><tr><th>Goal</th><th>Target</th><th>Actual</th><th>Status</th></tr>${goalRows.map(g => `<tr><td>${esc(g.label)}</td><td>${esc(g.target)}</td><td>${esc(g.actual)}</td><td class="${g.met === null ? 'goal-na' : g.met ? 'goal-met' : 'goal-miss'}">${g.met === null ? '— Not evaluated' : g.met ? '✓ Met' : '✗ Missed'}</td></tr>`).join('')}</table>` : ''}

<h2>4. Narrative</h2>
${narrativeText ? `<p>${esc(narrativeText)}</p>` : '<p><em>Narrative not generated for this run.</em></p>'}

<h2>5. Statistical Notes</h2>
<p>Integration: ${esc(experimentConfig?.integrationMethod?.toUpperCase())} with DT = ${esc(experimentConfig?.dt)}. Warmup period: ${esc(experimentConfig?.warmupPeriod)} time units. PRNG: ${esc(prnAlgorithm)}, seed: ${esc(seed)}.</p>
${stopped ? `<p class="provenance"><strong>Run stopped early.</strong> ${esc(stoppedSentence(model, experimentConfig, stopped))}</p>` : ''}

<h2>6. Recommendations</h2>
${recommendations.length > 0
  ? recommendations.map((r, i) => `<div class="rec"><p class="headline">Priority ${esc(r.priority || i+1)}: ${esc(r.headline)}</p><p><strong>Finding:</strong> ${esc(r.finding)}</p><p><strong>Action:</strong> ${esc(r.action)}</p><p><strong>Expected impact:</strong> ${esc(r.expectedImpact)}</p><p style="font-size:12px;color:#777;font-style:italic;">Confidence: ${esc(r.confidence)}</p></div>`).join('')
  : '<p><em>Recommendations could not be generated for this run.</em></p>'}

<h2>7. Run Provenance</h2>
<div class="provenance">
<table><tr><th>Field</th><th>Value</th></tr>
<tr><td>Run ID</td><td>${esc(runId)}</td></tr>
<tr><td>Model name</td><td>${esc(model.name)}</td></tr>
<tr><td>Run label</td><td>${esc(runLabel)}</td></tr>
<tr><td>Run date</td><td>${dateStr}</td></tr>
<tr><td>Engine version</td><td>${esc(engineVersion)}</td></tr>
<tr><td>PRNG algorithm</td><td>${esc(prnAlgorithm)}</td></tr>
<tr><td>Seed</td><td>${esc(seed)}</td></tr>
</table>
<p style="font-style:italic;font-size:13px;">This report was generated from a run record stored in Loop. The model definition, experiment configuration, and results used to produce this report are preserved in the run record identified above.</p>
</div>

</div>
</body>
</html>`;
}

// Markdown cell/inline text: pipes would split a table cell and newlines
// would end the row, so both are neutralised. The diagram is left out —
// it is an embedded image, which Markdown can only carry as a very long
// data URL; the web page and PDF have it.
function md(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function mdTable(headers, rows) {
  return [
    `| ${headers.map(md).join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
    ...rows.map(r => `| ${r.map(md).join(' | ')} |`),
  ].join('\n');
}

export function runReportMarkdown(report) {
  const {
    model, experimentConfig: cfg, runId, runLabel, engineVersion, seed, prnAlgorithm,
    narrativeText, modelDescriptionText, dateStr, loopCounts, subModels, varStats, hasSections, statement, goalRows, recommendations, robustness, stopped,
  } = report;
  const out = [];
  out.push(`# ${md(model.name)}`, '', '**Simulation Analysis Report**', '',
    `${md(runLabel)}  `, `${dateStr}  `, `Prepared using Loop v${md(engineVersion)}`, '', '_CONFIDENTIAL_', '');

  out.push('## 1. Model Summary', '');
  out.push(modelDescriptionText ? md(modelDescriptionText) : model.description ? md(model.description) : '_No model description available._', '');
  out.push('### Model Structure', '', mdTable(['Component', 'Count'], [
    [NODE_LABELS.stock.plural, (model.stocks || []).length],
    [NODE_LABELS.flow.plural, (model.flows || []).length],
    [NODE_LABELS.auxiliary.plural, (model.auxiliaries || []).length],
    [NODE_LABELS.constant.plural, (model.constants || []).length],
    ['Integration method', cfg?.integrationMethod?.toUpperCase()],
    ['DT', cfg?.dt],
  ]), '');
  if (subModels.length > 0) {
    out.push('### Sub-models', '', mdTable(['Sub-model', 'Variables', 'What it does'],
      subModels.map(sm => [sm.name, sm.memberCount, sm.description || '_No description yet_'])), '');
  }
  const loopLine = loopCountsText(loopCounts);
  if (loopLine) out.push('### Feedback Loops', '', md(loopLine), '');

  out.push('## 2. Experiment Configuration', '', mdTable(['Parameter', 'Value'], [
    ['Stop time', cfg?.stopTime], ['DT', cfg?.dt], ['Integration method', cfg?.integrationMethod],
    ['Warmup period', cfg?.warmupPeriod], ['Seed', seed], ['PRNG algorithm', prnAlgorithm], ['Engine version', engineVersion],
    ...(stopped ? [['Run ended', stoppedSentence(model, cfg, stopped)]] : []),
  ]), '');

  out.push('## 3. Results', '');
  out.push(varStats.length > 0
    ? mdTable(
      hasSections ? ['Section', 'Variable', 'Units', 'Mean', 'Final'] : ['Variable', 'Units', 'Mean', 'Final'],
      varStats.map(v => [...(hasSections ? [v.section] : []), v.name, v.units, reportNumber(v.mean), reportNumber(v.final)]),
    )
    : '_No output variables recorded._', '');
  if (statement) out.push(statementMarkdown(statement), '');
  if (robustness) {
    out.push('### Robustness', '', `**${md(robustness.stateLabel)}.** ${md(robustness.headline)}`, '', ...robustness.messages.slice(0, 3).map(m => `- ${md(m)}`), '');
  }
  if (goalRows.length > 0) {
    out.push('### Goal Status', '', mdTable(['Goal', 'Target', 'Actual', 'Status'], goalRows.map(g => [g.label, g.target, g.actual, g.met === null ? '— Not evaluated' : g.met ? '✓ Met' : '✗ Missed'])), '');
  }

  out.push('## 4. Narrative', '', narrativeText ? md(narrativeText) : '_Narrative not generated for this run._', '');

  out.push('## 5. Statistical Notes', '',
    `Integration: ${md(cfg?.integrationMethod?.toUpperCase())} with DT = ${md(cfg?.dt)}. Warmup period: ${md(cfg?.warmupPeriod)} time units. PRNG: ${md(prnAlgorithm)}, seed: ${md(seed)}.`, '');

  out.push('## 6. Recommendations', '');
  if (recommendations.length > 0) {
    recommendations.forEach((r, i) => {
      out.push(`### Priority ${md(r.priority || i + 1)}: ${md(r.headline)}`, '',
        `- **Finding:** ${md(r.finding)}`, `- **Action:** ${md(r.action)}`,
        `- **Expected impact:** ${md(r.expectedImpact)}`, `- _Confidence: ${md(r.confidence)}_`, '');
    });
  } else {
    out.push('_Recommendations could not be generated for this run._', '');
  }

  out.push('## 7. Run Provenance', '', mdTable(['Field', 'Value'], [
    ['Run ID', runId], ['Model name', model.name], ['Run label', runLabel], ['Run date', dateStr],
    ['Engine version', engineVersion], ['PRNG algorithm', prnAlgorithm], ['Seed', seed],
  ]), '', '_This report was generated from a run record stored in Loop. The model definition, experiment configuration, and results used to produce this report are preserved in the run record identified above._', '');

  return out.join('\n');
}

// The HTML report as a Blob — the original entry point, kept for callers
// that only want the web/PDF version.
export async function generateReport(model, result, experimentConfig, runMeta) {
  const report = await buildRunReport(model, result, experimentConfig, runMeta);
  return new Blob([runReportHtml(report)], { type: 'text/html' });
}
