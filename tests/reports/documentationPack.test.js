import { describe, it, expect } from 'vitest';
import {
  splitHtmlDocument, documentationPackHtml, documentationPackMarkdown, demoteMarkdownHeadings,
} from '../../src/reports/documentationPack.js';

const part = (title, extra = '') => `<!DOCTYPE html><html><head><style>.x{color:red}</style></head><body><div class="page"><h1>${title}</h1>${extra}</div></body></html>`;

describe('documentation pack', () => {
  it('lifts css and body out of a full document', () => {
    const { css, body } = splitHtmlDocument(part('A'));
    expect(css).toContain('.x');
    expect(body).toContain('<h1>A</h1>');
    expect(body).not.toContain('<html');
  });

  it('joins parts in the order given, with a contents list, and flattens page wrappers', () => {
    const html = documentationPackHtml({
      title: 'My model', parts: [{ key: 'picture', html: part('Pic') }, { key: 'model', html: part('Mod') }],
    });
    expect(html.indexOf('<h1>Pic</h1>')).toBeLessThan(html.indexOf('<h1>Mod</h1>'));
    expect(html).toContain('Documentation pack');
    expect(html).toContain('href="#pack-picture"');
    expect(html).not.toContain('<div class="page">');
  });

  it('leaves out parts that were not built', () => {
    const html = documentationPackHtml({ title: 'T', parts: [{ key: 'picture', html: '' }, { key: 'model', html: part('Mod') }] });
    expect(html).not.toContain('pack-picture');
  });

  it('escapes the title', () => {
    expect(documentationPackHtml({ title: '<b>x</b>', parts: [] })).not.toContain('<b>x</b>');
  });

  it('demotes headings but not code fences', () => {
    const out = demoteMarkdownHeadings('# A\n## B\n```\n# keep\n```\ntext');
    expect(out).toBe('## A\n### B\n```\n# keep\n```\ntext');
  });

  it('makes one H1 in the markdown pack', () => {
    const md = documentationPackMarkdown({ title: 'T', parts: [{ key: 'picture', markdown: '# Pic\nx' }, { key: 'model', markdown: '# Mod\ny' }] });
    expect(md.match(/^# /gm)).toHaveLength(1);
    expect(md).toContain('## Pic');
  });
});
