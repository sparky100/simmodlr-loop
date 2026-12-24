// Report on the Interview picture: the causal loop picture built by talking
// or drawing, before it becomes a stocks and flows model. Pure and
// deterministic (no LLM call): everything comes from the saved draft, so the
// report can be rebuilt at any time and says only what the picture says.
//
// It is built once (buildInterviewPictureReport) and rendered as HTML (web
// page or print to PDF, like the run report) or Markdown, so the two formats
// cannot disagree.
//
// Provenance: every variable and link is marked "Stated" (said, confirmed or
// drawn by the person) or "Guessed" (reasoned out by the AI and not yet
// confirmed), because what the AI added should always be visible.

import { draftElementList, draftLoops, DRAFT_ROLE_LABELS } from '../llm/interview/formalisation.js';
import { loopSentence, draftNeedsCheck, draftGaps } from '../llm/interview/draftReading.js';
import { layoutDraftMap, primaryRingLoop, routeLinkControl, wrapName, NODE_WIDTH, NODE_HEIGHT } from '../ui/interview-designer/draftMapLayout.js';

function esc(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const text = v => (typeof v === 'string' ? v.trim() : '');
const POLARITY_WORD = { '+': 'more leads to more', '-': 'more leads to less' };

export const BASIS_LABEL = { stated: 'Stated', inferred: 'Guessed' };
export const BASIS_NOTE = 'Stated means you said it, confirmed it or drew it. Guessed means the AI reasoned it out from what you said and you have not confirmed it yet.';

function basisOf(item) {
  return item?.basis === 'inferred' ? 'inferred' : item?.basis === 'stated' ? 'stated' : null;
}

function linkRows(state, nameOf) {
  return (state?.causalLinks || []).filter(l => l?.fromId && l?.toId).map(l => {
    const polarity = l.polarity === '+' || l.polarity === '-' ? l.polarity : '?';
    return {
      id: l.id,
      from: nameOf(l.fromId),
      to: nameOf(l.toId),
      polarity,
      sentence: polarity === '?'
        ? `${nameOf(l.fromId)} affects ${nameOf(l.toId)}, but whether more leads to more or to less is not settled.`
        : `More ${nameOf(l.fromId)} ${polarity === '+' ? 'leads to more' : 'leads to less'} ${nameOf(l.toId)}.`,
      delay: l.delay && l.delay !== 'none' ? l.delay : '',
      basis: basisOf(l),
    };
  });
}

export function buildInterviewPictureReport(state, { title = '', dateStr = '', engineVersion = '' } = {}) {
  const s = state || {};
  const elements = draftElementList(s);
  const nameMap = new Map(elements.map(e => [e.id, e.name]));
  const nameOf = id => nameMap.get(id) || id;
  const loops = draftLoops(s);
  const needsCheck = draftNeedsCheck(s);
  const links = linkRows(s, nameOf);
  const boundary = s.boundary || {};
  const guessedElements = elements.filter(e => e.basis === 'inferred').length;
  const guessedLinks = links.filter(l => l.basis === 'inferred').length;
  return {
    title: title || 'Interview picture',
    dateStr, engineVersion,
    purpose: text(s.purpose),
    elements,
    links,
    loops: loops.map(l => ({ ...l, sentence: loopSentence(l) })),
    boundary: { inside: text(boundary.inside), outside: text(boundary.outside), leftOut: text(boundary.leftOut) },
    hypothesis: text(s.dynamicHypothesis),
    referenceModes: (s.referenceModes || []).map(r => ({
      text: r.description || r.trendSketch || r.id || '',
      variable: r.variableId ? nameOf(r.variableId) : '',
    })),
    goals: (s.goals || []).map(g => g.label || g.id).filter(Boolean),
    assumptions: (s.assumptions || []).map(a => ({ name: a.name || '', text: a.text || '' })),
    evidence: (s.evidence || []).map(e => ({ name: e.name || e.id || '', description: e.description || '', source: e.source || '' })),
    openQuestions: (s.openQuestions || []).map(q => q.text).filter(Boolean),
    gaps: draftGaps(s),
    needsCheck: {
      elements: needsCheck.elements.map(e => e.name),
      links: needsCheck.links.map(l => ({
        text: `${nameOf(l.fromId)} → ${nameOf(l.toId)}`,
        why: [l.inferred ? 'guessed by the AI' : '', l.unknownSign ? 'sign not settled' : ''].filter(Boolean).join(', '),
      })),
      count: needsCheck.count,
    },
    provenance: {
      elements: elements.length, links: links.length, guessedElements, guessedLinks,
      statedElements: elements.length - guessedElements, statedLinks: links.length - guessedLinks,
    },
    svg: pictureSvg(s, elements),
  };
}

// The diagram as a standalone SVG string: the same layout as the Interview
// map (saved positions are used when the draft has them), with guessed items
// drawn dashed in amber so provenance reads straight off the picture.
export function pictureSvg(state, elements = draftElementList(state)) {
  if (elements.length === 0) return '';
  const links = (state?.causalLinks || []).filter(l => l?.fromId && l?.toId);
  const outsideText = !!text(state?.boundary?.outside);
  const ringLoop = primaryRingLoop(state);
  const layout = layoutDraftMap(elements, { outsideText, ringLoop, saved: state?.layout });
  const { positions } = layout;
  const hw = NODE_WIDTH / 2;
  const hh = NODE_HEIGHT / 2;
  const edge = (c, toward) => {
    const dx = toward.x - c.x; const dy = toward.y - c.y;
    if (dx === 0 && dy === 0) return c;
    const k = 1 / Math.max(Math.abs(dx) / hw, Math.abs(dy) / hh);
    return { x: c.x + dx * k, y: c.y + dy * k };
  };
  const GREY = '#6b7280'; const AMBER = '#d97706'; const INK = '#1f2937'; const ACCENT = '#2E5C8A';
  const parts = [];
  parts.push(`<defs><marker id="ipr-a-s" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${GREY}"/></marker><marker id="ipr-a-g" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${AMBER}"/></marker></defs>`);
  parts.push(`<rect x="${layout.boundary.x}" y="${layout.boundary.y}" width="${layout.boundary.width}" height="${layout.boundary.height}" rx="22" fill="${ACCENT}" fill-opacity="0.035" stroke="${ACCENT}" stroke-opacity="0.55" stroke-width="1.5" stroke-dasharray="8 6"/>`);
  parts.push(`<text x="${layout.boundary.x + 16}" y="${layout.boundary.y + 22}" font-size="12" font-weight="700" fill="${ACCENT}">Inside the model</text>`);
  if (elements.some(e => e.role === 'outside')) parts.push(`<text x="22" y="18" font-size="12" font-weight="700" fill="${GREY}">Outside inputs</text>`);
  if (layout.ring) {
    const r = layout.ring;
    const word = r.kind === 'reinforcing' ? 'reinforcing' : r.kind === 'balancing' ? 'balancing' : 'sign not settled';
    parts.push(`<circle cx="${r.cx}" cy="${r.markerY}" r="26" fill="#fff" stroke="${ACCENT}" stroke-width="1.5"/><text x="${r.cx}" y="${r.markerY + 5}" text-anchor="middle" font-size="15" font-weight="700" fill="${ACCENT}">${esc(r.id)}</text><text x="${r.cx}" y="${r.markerY + 42}" text-anchor="middle" font-size="11" fill="${GREY}">${word}</text>`);
  }
  const placed = [];
  const byPair = new Map();
  links.forEach((link, i) => {
    const from = positions.get(link.fromId); const to = positions.get(link.toId);
    if (!from || !to || link.fromId === link.toId) return;
    const key = `${link.fromId}->${link.toId}`;
    const index = byPair.get(key) || 0; byPair.set(key, index + 1);
    const bend = 16 * (index % 2 === 0 ? 1 : -1) + (index > 1 ? (index - 1) * 4 : 0);
    const others = [...positions.entries()].filter(([id]) => id !== link.fromId && id !== link.toId).map(([, p]) => p);
    const { control } = routeLinkControl(from, to, others, { hw, hh, baseBend: bend });
    const a = edge(from, control); const b = edge(to, control);
    let lx = 0; let ly = 0;
    for (const t of [0.5, 0.35, 0.65, 0.25, 0.75]) {
      lx = (1 - t) * (1 - t) * a.x + 2 * (1 - t) * t * control.x + t * t * b.x;
      ly = (1 - t) * (1 - t) * a.y + 2 * (1 - t) * t * control.y + t * t * b.y;
      if (!placed.some(o => Math.hypot(o.x - lx, o.y - ly) < 20)) break;
    }
    placed.push({ x: lx, y: ly });
    const guessed = link.basis === 'inferred';
    const col = guessed ? AMBER : GREY;
    const pol = link.polarity === '+' || link.polarity === '-' ? link.polarity : '?';
    parts.push(`<path d="M${a.x} ${a.y} Q${control.x} ${control.y} ${b.x} ${b.y}" fill="none" stroke="${col}" stroke-width="1.5"${guessed ? ' stroke-dasharray="5 4"' : ''} marker-end="url(#ipr-a-${guessed ? 'g' : 's'})"/>`);
    parts.push(`<circle cx="${lx}" cy="${ly}" r="${pol === '?' ? 10 : 8}" fill="${pol === '?' ? AMBER : '#fff'}" stroke="${pol === '?' ? AMBER : '#cbd5e1'}"/><text x="${lx}" y="${ly + 3.5}" text-anchor="middle" font-size="11" font-weight="700" fill="${pol === '?' ? '#fff' : col}">${pol === '-' ? '−' : pol}</text>`);
  });
  const SHAPE = { accumulates: { rx: 3, w: 2.2 }, rate: { rx: 24, w: 1 }, outside: { rx: 8, w: 1 }, factor: { rx: 8, w: 1 } };
  for (const el of elements) {
    const p = positions.get(el.id); if (!p) continue;
    const sh = SHAPE[el.role] || SHAPE.factor;
    const guessed = el.basis === 'inferred';
    const lines = wrapName(el.name);
    parts.push(`<rect x="${p.x - hw}" y="${p.y - hh}" width="${NODE_WIDTH}" height="${NODE_HEIGHT}" rx="${sh.rx}" fill="#f8fafc" stroke="${guessed ? AMBER : el.role === 'outside' ? GREY : '#94a3b8'}" stroke-width="${sh.w}"${el.role === 'outside' ? ' stroke-dasharray="4 3"' : guessed ? ' stroke-dasharray="5 3"' : ''}/>`);
    lines.forEach((line, i) => parts.push(`<text x="${p.x}" y="${p.y + 4 + (i - (lines.length - 1) / 2) * 14}" text-anchor="middle" font-size="12" font-weight="600" fill="${INK}">${esc(line)}</text>`));
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${layout.width} ${layout.height}" width="100%" role="img" aria-label="Causal picture" style="max-width:100%;border:1px solid #ddd;border-radius:6px;background:#fff;font-family:'Segoe UI',Arial,sans-serif">${parts.join('')}</svg>`;
}

const roleLabel = role => DRAFT_ROLE_LABELS[role] || 'Factor';
const basisCell = basis => (basis ? BASIS_LABEL[basis] : '—');

export function interviewPictureHtml(report) {
  const r = report;
  const list = items => (items.length ? `<ul>${items.map(i => `<li>${i}</li>`).join('')}</ul>` : '');
  const empty = msg => `<p><em>${msg}</em></p>`;
  const prov = r.provenance;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>${esc(r.title)} — Interview picture report</title>
<style>
  body { font-family: 'Segoe UI', Arial, sans-serif; color: #222; margin: 0; padding: 0; }
  .page { max-width: 800px; margin: 0 auto; padding: 40px; }
  h1 { color: #1A252F; } h2 { color: #2C3E50; border-bottom: 2px solid #E8E8E8; padding-bottom: 8px; margin-top: 32px; }
  table { width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 13px; }
  th { background: #F5F6FA; text-align: left; padding: 8px; border: 1px solid #ddd; } td { padding: 8px; border: 1px solid #ddd; vertical-align: top; }
  .cover { text-align: center; padding: 40px 0; }
  .provenance { background: #FEF9E7; border: 1px solid #F39C12; padding: 12px 16px; border-radius: 6px; font-size: 13px; }
  .guessed { color: #B45309; font-weight: 600; }
  .loop { background: #EEF4FB; border-left: 4px solid #2E5C8A; padding: 10px 16px; margin: 12px 0; border-radius: 4px; }
  .loop .chain { color: #555; font-size: 12px; }
  @media print { .page { padding: 20px; } svg { break-inside: avoid; } }
</style>
</head>
<body>
<div class="page">
<div class="cover">
  <h1>${esc(r.title)}</h1>
  <p style="font-size:20px;color:#555;">Interview picture report</p>
  <p>${esc(r.dateStr)}</p>
  <p style="font-size:13px;color:#777;">A causal picture of the problem, before it is turned into a stocks and flows model. Nothing here has been simulated.</p>
</div>

<h2>1. Purpose</h2>
${r.purpose ? `<p>${esc(r.purpose)}</p>` : empty('No purpose has been captured yet.')}

<h2>2. The picture</h2>
${r.svg || empty('No variables have been captured yet.')}
<p style="font-size:12px;color:#888;">Squared heavy box: builds up over time. Pill: a rate. Dashed grey: outside input. Amber dashed: guessed, please check. Amber ?: sign not settled.</p>
${r.elements.length ? `<table><tr><th>Variable</th><th>Kind</th><th>Source</th><th>Notes</th></tr>${r.elements.map(e => `<tr><td>${esc(e.name)}</td><td>${esc(roleLabel(e.role))}</td><td class="${e.basis === 'inferred' ? 'guessed' : ''}">${esc(basisCell(e.basis))}</td><td>${esc(e.description)}</td></tr>`).join('')}</table>` : ''}
${r.links.length ? `<table><tr><th>Link</th><th>What it says</th><th>Source</th></tr>${r.links.map(l => `<tr><td>${esc(l.from)} → ${esc(l.to)} (${l.polarity === '-' ? '−' : esc(l.polarity)})</td><td>${esc(l.sentence)}${l.delay ? ` The effect is ${esc(l.delay)} delayed.` : ''}</td><td class="${l.basis === 'inferred' ? 'guessed' : ''}">${esc(basisCell(l.basis))}</td></tr>`).join('')}</table>` : ''}

<h2>3. Boundary</h2>
${r.boundary.inside || r.boundary.outside || r.boundary.leftOut
  ? list([r.boundary.inside && `<strong>Inside:</strong> ${esc(r.boundary.inside)}`, r.boundary.outside && `<strong>Outside:</strong> ${esc(r.boundary.outside)}`, r.boundary.leftOut && `<strong>Left out:</strong> ${esc(r.boundary.leftOut)}`].filter(Boolean))
  : empty('No boundary has been captured yet.')}

<h2>4. The loops in plain English</h2>
${r.loops.length ? r.loops.map(l => `<div class="loop"><strong>${esc(l.id)} · ${esc(l.kindLabel)}</strong>${l.inferredCount ? ` <span class="guessed">(${l.inferredCount} guessed ${l.inferredCount === 1 ? 'link' : 'links'})</span>` : ''}<div>${esc(l.sentence)}</div><div class="chain">${esc(l.chain)}</div></div>`).join('') : empty('No closed loops yet: nothing feeds back on itself so far.')}
${r.hypothesis ? `<h3>Dynamic hypothesis</h3><p>${esc(r.hypothesis)}</p>` : ''}

<h2>5. Behaviour, goals and backing</h2>
${r.referenceModes.length ? `<h3>Behaviour to explain</h3>${list(r.referenceModes.map(m => `${esc(m.text)}${m.variable ? ` (${esc(m.variable)})` : ''}`))}` : ''}
${r.goals.length ? `<h3>Goals</h3>${list(r.goals.map(esc))}` : ''}
${r.assumptions.length ? `<h3>Assumptions</h3>${list(r.assumptions.map(a => esc(a.name ? `${a.name}${a.text ? `: ${a.text}` : ''}` : a.text)))}` : ''}
${r.evidence.length ? `<h3>Evidence</h3>${list(r.evidence.map(e => esc([e.name, e.description, e.source && `source: ${e.source}`].filter(Boolean).join(' — '))))}` : ''}
${!r.referenceModes.length && !r.goals.length && !r.assumptions.length && !r.evidence.length ? empty('Nothing captured yet.') : ''}

<h2>6. What still needs checking</h2>
${r.needsCheck.count === 0 && r.gaps.length === 0 && r.openQuestions.length === 0 ? '<p>Nothing is outstanding.</p>' : ''}
${r.needsCheck.count ? `<h3>Guessed or unsettled</h3>${list([...r.needsCheck.elements.map(n => `${esc(n)} <span class="guessed">(guessed variable)</span>`), ...r.needsCheck.links.map(l => `${esc(l.text)} <span class="guessed">(${esc(l.why)})</span>`)])}` : ''}
${r.gaps.length ? `<h3>Not in the picture yet</h3>${list(r.gaps.map(esc))}` : ''}
${r.openQuestions.length ? `<h3>Open questions</h3>${list(r.openQuestions.map(esc))}` : ''}

<h2>7. Where this came from</h2>
<div class="provenance">
<p>This picture was built in a guided Interview with an AI, and can also be edited or drawn by hand. ${esc(BASIS_NOTE)}</p>
<table><tr><th></th><th>Stated</th><th>Guessed</th><th>Total</th></tr>
<tr><td>Variables</td><td>${prov.statedElements}</td><td>${prov.guessedElements}</td><td>${prov.elements}</td></tr>
<tr><td>Links</td><td>${prov.statedLinks}</td><td>${prov.guessedLinks}</td><td>${prov.links}</td></tr></table>
<p style="font-style:italic;margin-bottom:0;">Loop wording is generated from the signs on the links, not by an AI. A loop is a hypothesis about structure, not a result: nothing has been run.</p>
</div>
</div>
</body>
</html>`;
}

const mdCell = v => String(v ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

export function interviewPictureMarkdown(report) {
  const r = report;
  const out = [`# ${r.title}`, '', '_Interview picture report_' + (r.dateStr ? ` · ${r.dateStr}` : ''), '',
    'A causal picture of the problem, before it is turned into a stocks and flows model. Nothing here has been simulated.', ''];
  out.push('## 1. Purpose', '', r.purpose || '_No purpose has been captured yet._', '');
  out.push('## 2. The picture', '');
  if (r.elements.length) {
    out.push('| Variable | Kind | Source | Notes |', '| --- | --- | --- | --- |');
    r.elements.forEach(e => out.push(`| ${mdCell(e.name)} | ${roleLabel(e.role)} | ${basisCell(e.basis)} | ${mdCell(e.description)} |`));
    out.push('');
  } else out.push('_No variables have been captured yet._', '');
  if (r.links.length) {
    out.push('| Link | What it says | Source |', '| --- | --- | --- |');
    r.links.forEach(l => out.push(`| ${mdCell(l.from)} → ${mdCell(l.to)} (${l.polarity}) | ${mdCell(l.sentence)}${l.delay ? ` Delayed: ${l.delay}.` : ''} | ${basisCell(l.basis)} |`));
    out.push('');
  }
  out.push('## 3. Boundary', '');
  if (r.boundary.inside || r.boundary.outside || r.boundary.leftOut) {
    if (r.boundary.inside) out.push(`- **Inside:** ${r.boundary.inside}`);
    if (r.boundary.outside) out.push(`- **Outside:** ${r.boundary.outside}`);
    if (r.boundary.leftOut) out.push(`- **Left out:** ${r.boundary.leftOut}`);
    out.push('');
  } else out.push('_No boundary has been captured yet._', '');
  out.push('## 4. The loops in plain English', '');
  if (r.loops.length) r.loops.forEach(l => out.push(`**${l.id} · ${l.kindLabel}**${l.inferredCount ? ` (${l.inferredCount} guessed ${l.inferredCount === 1 ? 'link' : 'links'})` : ''}`, '', l.sentence, '', `_${l.chain}_`, ''));
  else out.push('_No closed loops yet._', '');
  if (r.hypothesis) out.push('### Dynamic hypothesis', '', r.hypothesis, '');
  out.push('## 5. Behaviour, goals and backing', '');
  const bullets = (title, items) => { if (items.length) out.push(`### ${title}`, '', ...items.map(i => `- ${i}`), ''); };
  bullets('Behaviour to explain', r.referenceModes.map(m => `${m.text}${m.variable ? ` (${m.variable})` : ''}`));
  bullets('Goals', r.goals);
  bullets('Assumptions', r.assumptions.map(a => (a.name ? `${a.name}${a.text ? `: ${a.text}` : ''}` : a.text)));
  bullets('Evidence', r.evidence.map(e => [e.name, e.description, e.source && `source: ${e.source}`].filter(Boolean).join(' — ')));
  out.push('## 6. What still needs checking', '');
  if (r.needsCheck.count === 0 && r.gaps.length === 0 && r.openQuestions.length === 0) out.push('Nothing is outstanding.', '');
  bullets('Guessed or unsettled', [...r.needsCheck.elements.map(n => `${n} (guessed variable)`), ...r.needsCheck.links.map(l => `${l.text} (${l.why})`)]);
  bullets('Not in the picture yet', r.gaps);
  bullets('Open questions', r.openQuestions);
  const p = r.provenance;
  out.push('## 7. Where this came from', '', `This picture was built in a guided Interview with an AI, and can also be edited or drawn by hand. ${BASIS_NOTE}`, '',
    '| | Stated | Guessed | Total |', '| --- | --- | --- | --- |',
    `| Variables | ${p.statedElements} | ${p.guessedElements} | ${p.elements} |`,
    `| Links | ${p.statedLinks} | ${p.guessedLinks} | ${p.links} |`, '',
    '_Loop wording is generated from the signs on the links, not by an AI. A loop is a hypothesis about structure, not a result: nothing has been run._', '');
  return out.join('\n');
}
