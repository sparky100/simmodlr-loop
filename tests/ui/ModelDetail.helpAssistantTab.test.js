import { describe, test, expect } from 'vitest';
import { helpAssistantTab } from '../../src/ui/ModelDetail.jsx';
import { getSuggestedQuestions, getWorkflowMode } from '../../src/ui/shared/HelpAssistant.jsx';
import { buildHelpAssistantSystemPrompt } from '../../src/llm/helpAssistant.js';

const AUTHORING_MODES = ['table', 'visual', 'forms', 'ai', 'ask'];
const EXECUTE_TABS = ['run', 'sensitivity', 'scenarios', 'fit', 'tests', 'loops', 'assess', 'ai'];
const OTHER_VIEWS = ['overview', 'interview', 'history', 'access', 'versions'];

describe('helpAssistantTab', () => {
  test('each Design sub-tab has its own key', () => {
    expect(AUTHORING_MODES.map(m => helpAssistantTab('model', m, 'run')))
      .toEqual(['table', 'draw', 'define', 'describe', 'ask']);
  });

  test('each Run sub-tab has its own key', () => {
    expect(EXECUTE_TABS.map(tab => helpAssistantTab('execute', 'visual', tab)))
      .toEqual(['run', 'sensitivity', 'scenarios', 'fit', 'tests', 'dominance', 'assess', 'aiInsights']);
  });

  test('the other tabs pass their own key, not Draw', () => {
    expect(OTHER_VIEWS.map(v => helpAssistantTab(v, 'visual', 'run'))).toEqual(OTHER_VIEWS);
  });
});

describe('Help Assistant vocabulary', () => {
  const allKeys = [
    ...AUTHORING_MODES.map(m => helpAssistantTab('model', m, 'run')),
    ...EXECUTE_TABS.map(tab => helpAssistantTab('execute', 'visual', tab)),
    ...OTHER_VIEWS,
  ];

  test('every tab has its own suggested questions', () => {
    const fallback = getSuggestedQuestions(null, 'model');
    for (const key of allKeys) expect(getSuggestedQuestions(key, 'model'), key).not.toBe(fallback);
  });

  test('every workflow mode the app sends is described in the system prompt', () => {
    const prompt = buildHelpAssistantSystemPrompt();
    for (const key of allKeys) {
      const mode = getWorkflowMode(key, 'model');
      expect(mode, key).toBeTruthy();
      expect(prompt, mode).toContain(`- ${mode}: `);
    }
    expect(prompt).toContain(`- ${getWorkflowMode(null, 'library')}: `);
  });
});
