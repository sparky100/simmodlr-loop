// Two plain-English helpers for Describe, borrowed from the Interview.
//
// descriptionGaps: before a NEW model is built, what the description does not
// say yet (what it is for, a feedback loop, the behaviour to explain, any
// numbers). A keyword check on the person's own words: it only ever nudges,
// the person can always build anyway.
//
// proposalReading: after a build, what the proposed model says, as a few
// sentences ("Here's what I understood"), with the loops by name and what is
// worth a second look. Read from the model itself, not from the AI's account.

import { detectLoops } from '../../engine/loops.js';

const PURPOSE = /\?|\b(to|so (that )?we can) (understand|decide|explain|test|compare|see|find out|work out|predict|forecast|avoid|reduce|improve|learn|show)\b|\bquestion\b|\bwhy\b|\bhow (will|would|does|do|can|much|long|fast)\b|\bwhat (happens|if|would)\b|\bpurpose\b|\bgoal\b/i;
const FEEDBACK = /\bfeedback\b|\bloops?\b|\breinforc|\bbalanc|\bthe (more|less)\b|\bmore\b.{0,50}\b(means|leads?|causes?|brings?|drives|speeds|slows)\b|\bin turn\b|\bknock-?on\b|\bvicious\b|\bvirtuous\b|\bsnowball|\bspiral|\bpushes? back\b|\bself-?(correct|reinforc)/i;
const BEHAVIOUR = /\b(grow|grows|growth|declin|decay|fall|falls|rise|rises|increas|decreas|peak|oscillat|overshoot|collapse|stabili[sz]|level(s)? off|plateau|exponential|boom|bust|settle|cycle|drift|spike|surge|s-shaped|over time)/i;

export function descriptionGaps(text) {
  const s = String(text || '').trim();
  if (!s) return [];
  const gaps = [];
  if (!PURPOSE.test(s)) gaps.push('what you want to find out or decide with it');
  if (!FEEDBACK.test(s)) gaps.push('any feedback loop, where something ends up affecting itself');
  if (!BEHAVIOUR.test(s)) gaps.push('the behaviour over time you expect or want to explain');
  if (!/\d/.test(s)) gaps.push('any starting numbers or rates (the AI will guess and list them)');
  return gaps;
}

const ENDINGS = {
  R: 'It reinforces itself: a change in one direction keeps growing.',
  B: 'It balances: it pushes back and pulls things toward a level.',
};

function list(names, max = 4) {
  const shown = names.slice(0, max).join(', ');
  return names.length > max ? `${shown} and ${names.length - max} more` : shown;
}

export function proposalReading(model, { maxLoops = 4 } = {}) {
  const m = model || {};
  const stocks = (m.stocks || []).map(s => s.name).filter(Boolean);
  const flows = (m.flows || []).map(f => f.name).filter(Boolean);
  const sentences = [];
  if (stocks.length) {
    sentences.push(`It keeps track of ${list(stocks)}${flows.length ? `, which change through ${list(flows)}` : ''}.`);
  } else if (flows.length || (m.auxiliaries || []).length) {
    sentences.push('It has no stocks, so nothing accumulates over time.');
  }

  let loops = [];
  try {
    const found = detectLoops(m);
    loops = [...(found.reinforcing || []), ...(found.balancing || [])];
  } catch {
    loops = [];
  }
  const names = new Map([...(m.stocks || []), ...(m.flows || []), ...(m.auxiliaries || []), ...(m.constants || [])].map(v => [v.id, v.name]));
  const loopLines = loops.slice(0, maxLoops).map(loop => {
    const path = (loop.nodeIds || []).map(id => names.get(id) || id);
    const ring = path.length ? `${path.join(' → ')} → ${path[0]}` : '';
    return {
      label: loop.label,
      uncertain: !!loop.polarityUncertain,
      text: `${ring}. ${loop.polarityUncertain ? 'One sign here is a guess, so check whether it reinforces or balances.' : ENDINGS[loop.type] || ''}`.trim(),
    };
  });
  if (stocks.length && loops.length === 0) {
    sentences.push('No feedback loop yet: nothing in it feeds back on itself, so it will not show growth or levelling off by itself.');
  }

  const check = [];
  const uncertain = loops.filter(l => l.polarityUncertain).length;
  if (uncertain) check.push(`${uncertain} loop${uncertain === 1 ? ' has' : 's have'} a sign the AI guessed.`);
  const guesses = Array.isArray(m.parameterGuesses) ? m.parameterGuesses.length : 0;
  if (guesses) check.push(`${guesses} number${guesses === 1 ? ' was' : 's were'} guessed, listed below.`);

  return { sentences, loops: loopLines, more: Math.max(0, loops.length - maxLoops), check };
}
