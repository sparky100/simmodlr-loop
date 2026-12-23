// Plain-English reading of an Interview draft: what each loop says in a
// sentence, what the person still needs to check, and what is missing.
// Pure and deterministic, so the same words can be shown in the draft pane,
// the review overlay and the MCP presentation. Nothing here is a claim about
// behaviour: a loop is a hypothesis from the signs the person gave.

import { draftElementList, draftLoops } from './formalisation.js';

const KIND_ENDINGS = {
  reinforcing: 'So this loop reinforces itself: a change in one direction keeps growing.',
  balancing: 'So this loop balances: it pushes back against change and pulls things toward a level.',
  unknown: 'One sign is not settled yet, so we cannot say whether this loop reinforces or balances.',
};

export function loopSentence(loop) {
  if (!loop || !Array.isArray(loop.nodeNames) || loop.nodeNames.length === 0) return '';
  const names = loop.nodeNames;
  const parts = names.map((from, i) => {
    const to = names[(i + 1) % names.length];
    const sign = loop.signs?.[i];
    if (sign === '+') return `more ${from} leads to more ${to}`;
    if (sign === '-') return `more ${from} leads to less ${to}`;
    return `${from} affects ${to} in a way that is not settled`;
  });
  const first = parts[0].charAt(0).toUpperCase() + parts[0].slice(1);
  const sentence = [first, ...parts.slice(1)].join('; ');
  return `${sentence}. ${KIND_ENDINGS[loop.kind] || KIND_ENDINGS.unknown}`;
}

// Items that were reasoned out rather than said by the person, plus any link
// whose sign is not settled. Confirming marks an item stated; an unknown sign
// has to be set by editing the link.
export function draftNeedsCheck(state) {
  const elements = draftElementList(state).filter(e => e.basis === 'inferred');
  const links = (state?.causalLinks || []).filter(l => l?.id && l.fromId && l.toId
    && (l.basis === 'inferred' || (l.polarity !== '+' && l.polarity !== '-')));
  return {
    elements,
    links: links.map(l => ({ ...l, unknownSign: l.polarity !== '+' && l.polarity !== '-', inferred: l.basis === 'inferred' })),
    count: elements.length + links.length,
  };
}

// What the picture does not have yet, in the person's words. Each is a nudge,
// never a gate.
export function draftGaps(state) {
  const s = state || {};
  const elements = draftElementList(s);
  const links = (s.causalLinks || []).filter(l => l?.fromId && l?.toId);
  const gaps = [];
  const has = value => typeof value === 'string' && value.trim().length > 0;
  if (elements.length === 0 && links.length === 0) return gaps;
  if (!has(s.purpose)) gaps.push('No purpose yet: what question or decision is this picture for?');
  const boundary = s.boundary || {};
  if (![boundary.inside, boundary.outside, boundary.leftOut].some(has)) gaps.push('No boundary yet: what is inside, outside and left out?');
  if (links.length > 0 && draftLoops(s).length === 0) gaps.push('No loops yet: nothing feeds back on itself so far.');
  if ((s.referenceModes || []).length === 0) gaps.push('No behaviour over time yet: what pattern should the model explain?');
  const unknown = links.filter(l => l.polarity !== '+' && l.polarity !== '-').length;
  if (unknown > 0) gaps.push(`${unknown} link${unknown === 1 ? ' has' : 's have'} no settled sign (more of one leads to more or less of the other).`);
  if (elements.length > 0 && links.length > 0 && !has(s.dynamicHypothesis)) gaps.push('No theory yet of what drives the behaviour (the dynamic hypothesis).');
  return gaps;
}

// Is the picture ready to be checked? Content, not silence: the three core
// items are a purpose, a closed loop and a behaviour or goal to explain. Two
// more (a boundary, and every loop link with a settled sign) are listed as
// still open but never hold the offer back. Always a nudge, never a gate.
export function draftReadiness(state) {
  const s = state || {};
  const has = value => typeof value === 'string' && value.trim().length > 0;
  const loops = draftLoops(s);
  const boundary = s.boundary || {};
  const items = [
    { key: 'purpose', core: true, label: 'a purpose', met: has(s.purpose) },
    { key: 'loop', core: true, label: 'a closed loop', met: loops.length > 0 },
    { key: 'behaviour', core: true, label: 'a behaviour over time or a goal', met: (s.referenceModes || []).length > 0 || (s.goals || []).length > 0 },
    { key: 'boundary', core: false, label: 'a boundary', met: [boundary.inside, boundary.outside, boundary.leftOut].some(has) },
    { key: 'signs', core: false, label: 'settled signs on the loop links', met: loops.length === 0 || loops.every(l => !l.unknownSign) },
  ];
  return {
    items,
    coreMet: items.filter(i => i.core).every(i => i.met),
    open: items.filter(i => !i.met).map(i => i.label),
  };
}
