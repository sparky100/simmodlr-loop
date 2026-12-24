import { describe, it, expect } from 'vitest';
import { buildInterviewPictureReport, interviewPictureHtml, interviewPictureMarkdown } from '../../src/reports/interviewPictureReport.js';

const state = {
  purpose: 'Why does the queue keep growing?',
  variables: [
    { id: 'v1', name: 'Queue <size>', role: 'accumulates', basis: 'stated' },
    { id: 'v2', name: 'Pressure', role: 'factor', basis: 'inferred' },
  ],
  causalLinks: [
    { id: 'l1', fromId: 'v1', toId: 'v2', polarity: '+', basis: 'stated' },
    { id: 'l2', fromId: 'v2', toId: 'v1', polarity: 'unknown', basis: 'inferred' },
  ],
  boundary: { inside: 'The service', leftOut: 'Staffing' },
  openQuestions: [{ id: 'q1', text: 'Is demand seasonal?' }],
};

describe('interview picture report', () => {
  const report = buildInterviewPictureReport(state, { title: 'Queue', dateStr: '24 December 2026' });
  it('counts stated and guessed', () => {
    expect(report.provenance).toMatchObject({ elements: 2, guessedElements: 1, links: 2, guessedLinks: 1 });
    expect(report.needsCheck.count).toBe(2);
  });
  it('renders html with escaped names, svg and guessed marks', () => {
    const html = interviewPictureHtml(report);
    expect(html).toContain('Queue &lt;size&gt;');
    expect(html).not.toContain('Queue <size>');
    expect(html).toContain('<svg');
    expect(html).toContain('Guessed');
    expect(html).toContain('Is demand seasonal?');
  });
  it('renders markdown with the same facts', () => {
    const md = interviewPictureMarkdown(report);
    expect(md).toContain('## 4. The loops in plain English');
    expect(md).toContain('Guessed');
    expect(md).toContain('| Variables | 1 | 1 | 2 |');
  });
  it('handles an empty draft', () => {
    const html = interviewPictureHtml(buildInterviewPictureReport({}, {}));
    expect(html).toContain('No variables have been captured yet');
  });
});
