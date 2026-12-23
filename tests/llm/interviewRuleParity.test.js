import { describe, test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildInterviewAddonPrompt } from '../../src/llm/interview/promptPackAddon.js';
import { buildAIDesignerPrompt } from '../../src/llm/prompts.js';
import { scopeAndHorizonInstructions } from '../../src/llm/interview/sharedInstructions.js';

const skill = readFileSync(new URL('../../mcp/skills/loop-modelling/SKILL.md', import.meta.url), 'utf8');

// The Interview method lives in three places (app prompts, Prompt Pack add-on,
// MCP skill). These phrases must stay in all of them, so they cannot drift.
describe('Interview rules are the same in the app, the pack add-on and the MCP skill', () => {
  const addon = buildInterviewAddonPrompt();
  const app = scopeAndHorizonInstructions();
  test.each([
    ['purpose', /purpose/i],
    ['numbers rule', /goal target/i],
    ['behaviour check', /behaviour check/i],
    ['mismatch is a question, not a verdict', /not a verdict/i],
    ['sign counting', /minus signs|count the minus/i],
  ])('%s', (_name, pattern) => {
    expect(addon).toMatch(pattern);
    expect(skill).toMatch(pattern);
  });
  test('app question order and the add-on and skill share the same eight steps', () => {
    expect(app).toMatch(/Follow up[\s\S]*behaviour check[\s\S]*Close a chain[\s\S]*Purpose[\s\S]*Boundary[\s\S]*Time horizon[\s\S]*Goal or levers/);
    expect(addon).toMatch(/follow up[\s\S]*behaviour check[\s\S]*close a chain[\s\S]*purpose[\s\S]*boundary[\s\S]*time horizon/i);
    expect(skill).toMatch(/follow up[\s\S]*behaviour check[\s\S]*feed back[\s\S]*purpose[\s\S]*boundary[\s\S]*time horizon/i);
  });
  test('the model-generation prompt knows how to formalise a confirmed draft', () => {
    expect(buildAIDesignerPrompt({}, '', [], { allowBackingData: true })).toContain('Confirmed conceptual draft');
  });
});
