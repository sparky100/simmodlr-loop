// The documentation pack: one document that tells the whole story of a model.
//
// It is assembled from the three documents that already exist, each of which
// stays the single owner of its own wording:
//   1. The causal picture   (Interview)  - how the problem was understood
//   2. The model            (Design)     - every variable, evidence, assumptions
//   3. A run                (Run)        - what the model did
//
// The causal picture is optional. It is kept with the model's Interview
// session, so it is still there after the model is built, and the pack
// includes it only when the reader asks for it and a picture exists.
//
// Parts arrive already built (see the callers); this module only joins them,
// so it is pure and easy to test. HTML parts are full documents, so their
// styles and bodies are lifted out and re-joined; Markdown parts have their
// headings pushed down one level so the pack title is the only H1.

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export const PACK_PARTS = {
  picture: { label: 'Causal picture', blurb: 'How the problem was understood, from the Interview.' },
  model: { label: 'Model documentation', blurb: 'Every variable, with the evidence and assumptions behind it.' },
  run: { label: 'Latest run report', blurb: 'What the model did when it was run.' },
};

// The pieces of a full HTML document the pack needs: its CSS and the
// contents of its body.
export function splitHtmlDocument(html) {
  const source = String(html || '');
  const styles = [...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map(m => m[1]);
  const bodyMatch = source.match(/<body[^>]*>([\s\S]*)<\/body>/i);
  return { css: styles.join('\n'), body: bodyMatch ? bodyMatch[1] : source };
}

// Each part is a self-contained "page" div. Nesting them would stack the
// 40px padding, so the inner wrappers are flattened to plain sections.
function asSection(body, id) {
  const flattened = String(body).replace(/<div class="page">/g, '<div class="pack-inner">');
  return `<section class="pack-part" id="${esc(id)}">${flattened}</section>`;
}

// parts: [{ key, html }] in reading order (only the parts being included).
export function documentationPackHtml({ title, dateStr = '', parts }) {
  const list = (parts || []).filter(p => p && p.html);
  const css = new Set();
  const sections = list.map(p => {
    const { css: partCss, body } = splitHtmlDocument(p.html);
    if (partCss) css.add(partCss);
    return asSection(body, `pack-${p.key}`);
  });
  const contents = list.map((p, i) => `<li><a href="#pack-${esc(p.key)}">${i + 1}. ${esc(PACK_PARTS[p.key]?.label || p.key)}</a> — ${esc(PACK_PARTS[p.key]?.blurb || '')}</li>`).join('');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>${esc(title)} — Documentation pack</title>
<style>
${[...css].join('\n')}
  .pack-cover { text-align: center; padding: 60px 20px 24px; max-width: 800px; margin: 0 auto; font-family: 'Segoe UI', Arial, sans-serif; }
  .pack-cover h1 { color: #1A252F; margin-bottom: 4px; }
  .pack-contents { max-width: 760px; margin: 0 auto 24px; padding: 0 40px; font-family: 'Segoe UI', Arial, sans-serif; font-size: 14px; }
  .pack-contents ul { list-style: none; padding: 0; } .pack-contents li { margin: 6px 0; }
  .pack-part { border-top: 3px solid #2E5C8A; margin-top: 32px; page-break-before: always; }
  .pack-inner { max-width: 800px; margin: 0 auto; padding: 24px 40px; }
  @media print { .pack-inner { padding: 16px; } }
</style>
</head>
<body>
<div class="pack-cover">
  <h1>${esc(title)}</h1>
  <p style="font-size:20px;color:#555;margin:4px 0;">Documentation pack</p>
  ${dateStr ? `<p>${esc(dateStr)}</p>` : ''}
  <p style="font-size:13px;color:#777;">The whole story in one document, from the first picture of the problem to what the model did.</p>
</div>
<div class="pack-contents"><strong>In this pack</strong><ul>${contents}</ul></div>
${sections.join('\n')}
</body>
</html>`;
}

// Push every heading down one level (a part's H1 becomes H2) without
// touching lines inside fenced code blocks. Levels stop at 6.
export function demoteMarkdownHeadings(markdown) {
  let inFence = false;
  return String(markdown || '').split('\n').map(line => {
    if (/^\s*```/.test(line)) { inFence = !inFence; return line; }
    if (inFence) return line;
    return /^#{1,5}\s/.test(line) ? `#${line}` : line;
  }).join('\n');
}

export function documentationPackMarkdown({ title, dateStr = '', parts }) {
  const list = (parts || []).filter(p => p && p.markdown);
  const out = [`# ${title}`, '', `_Documentation pack${dateStr ? ` · ${dateStr}` : ''}_`, '',
    'The whole story in one document, from the first picture of the problem to what the model did.', '', '**In this pack**', ''];
  list.forEach((p, i) => out.push(`${i + 1}. ${PACK_PARTS[p.key]?.label || p.key} — ${PACK_PARTS[p.key]?.blurb || ''}`));
  out.push('');
  list.forEach((p, i) => {
    out.push('---', '', `<!-- part ${i + 1}: ${p.key} -->`, '', demoteMarkdownHeadings(p.markdown).trim(), '');
  });
  return out.join('\n');
}

// A picture is worth including only if it has something in it.
export function pictureHasContent(state) {
  const s = state || {};
  return (s.elements?.length || 0) + (s.candidateVariables?.length || 0) + (s.stocks?.length || 0) + (s.flows?.length || 0) > 0
    || (s.causalLinks?.length || 0) > 0;
}
