// Meaningful display names for evidence/assumption records created from
// free text, so cards and reports never fall back to an internal id like
// "as_mxyuns81_1". The AI is asked for a short readable name where it can;
// this is the deterministic fallback and the normaliser for guess lists.
const MAX_NAME_LENGTH = 64;

export function recordNameFromText(text, fallback = 'Record') {
  let value = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!value) return fallback;
  // "Contact rate: 0.5 per day assumed" -> "Contact rate". A long sentence
  // with commas (e.g. "Units added by the AI, to confirm - pop: people") is
  // not an explicit Name: detail pair, so leave it whole and trim below.
  const labelled = value.match(/^([^:]{2,48}):\s+\S/);
  if (labelled && !labelled[1].includes(',')) {
    value = labelled[1].trim();
  } else {
    value = value
      .replace(/^[\s*•–—-]+/, '')
      .replace(/\s+(?:was\s+|is\s+)?assumed(?:\s+to\s+confirm)?\.?$/i, '')
      .replace(/\s+to confirm\.?$/i, '')
      .replace(/[.;]+$/, '')
      .trim();
  }
  if (!value) return fallback;
  value = value.charAt(0).toUpperCase() + value.slice(1);
  if (value.length > MAX_NAME_LENGTH) {
    const cut = value.slice(0, MAX_NAME_LENGTH);
    const lastSpace = cut.lastIndexOf(' ');
    value = `${(lastSpace >= 32 ? cut.slice(0, lastSpace) : cut).trim()}…`;
  }
  return value;
}

export function assumptionNameFromText(text, fallback = 'Assumption') {
  return recordNameFromText(text, fallback);
}
