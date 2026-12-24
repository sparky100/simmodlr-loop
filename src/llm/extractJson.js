// Pulls the first JSON object (or array) out of an AI reply.
//
// The AI is told to reply with JSON only, but replies still arrive with a
// sentence before it, a code fence around it, or a note after it. The old
// extraction took everything from the first "{" to the LAST "}", so any brace
// in the prose ("... wrap names in {braces}", "Sure {as asked}.") made the
// slice invalid and the person saw "couldn't generate a model" after a retry
// that failed the same way.
//
// This walks the text: from each opening bracket it finds the matching closing
// one (skipping brackets inside strings) and returns the first slice that
// parses. A reply cut off mid-JSON, or with no JSON at all, throws a
// SyntaxError, which callers already treat as "ask once more".

function matchingEnd(text, start) {
  const open = text[start];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i += 1) {
    const c = text[i];
    if (inString) {
      if (c === '\\') i += 1;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === open) depth += 1;
    else if (c === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

export function extractJson(text, { open = '{' } = {}) {
  const source = String(text ?? '');
  let firstError = null;
  for (let start = source.indexOf(open); start !== -1; start = source.indexOf(open, start + 1)) {
    const end = matchingEnd(source, start);
    if (end === -1) {
      firstError = firstError || new SyntaxError('The reply stopped before the JSON was complete.');
      continue;
    }
    try {
      return JSON.parse(source.slice(start, end + 1));
    } catch (error) {
      firstError = firstError || error;
    }
  }
  throw firstError || new SyntaxError('The reply has no JSON in it.');
}
