// A save that looks as if it worked when it did not is the worst kind of
// failure here (a refused collaborator removal that shows the person gone).
// This test fails if a component calls a db/ write and throws away the answer.
// A write returns { data, error }; the caller must look at `error`.
//
// It reads the source rather than running it: it finds every exported write
// function in src/db (names starting create/update/delete/remove/invite/save/
// set/submit/rename/add/log/publish...) and rejects any call in src/ui or
// src/llm used as a bare statement (`await write(...)` or `write(...)` on its
// own, with nothing receiving the result). Best-effort calls that really may
// fail silently opt out with `// db-write-ignored: <why>` on the same line.
import { describe, test, expect, vi } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

// models.js imports the real Supabase client; the helper under test needs none.
vi.mock('../../src/db/supabase.js', () => ({ supabase: {} }));
const { requireChangedRows, REFUSED_MESSAGE } = await import('../../src/db/models.js');

const root = join(process.cwd(), 'src') + '/';
const WRITE_NAME = /^(create|update|delete|remove|invite|save|set|insert|upsert|log|submit|rename|publish|unpublish|archive|add)[A-Z]\w*$/;

function walk(dir) {
  return readdirSync(dir).flatMap(f => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : /\.(js|jsx)$/.test(f) ? [p] : [];
  });
}

const writeNames = new Set(
  walk(join(root, 'db')).flatMap(f =>
    [...readFileSync(f, 'utf8').matchAll(/^export (?:async )?function (\w+)/gm)].map(m => m[1]).filter(n => WRITE_NAME.test(n))),
);

describe('database writes in components', () => {
  test('finds the write functions', () => {
    for (const n of ['deleteModel', 'removeCollaborator', 'deleteModelVersion', 'updateFeedbackStatus', 'createRun']) {
      expect(writeNames.has(n)).toBe(true);
    }
  });

  test('no component ignores the result of a write', () => {
    const offenders = [];
    for (const file of [...walk(join(root, 'ui')), ...walk(join(root, 'llm'))]) {
      const lines = readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (line.includes('db-write-ignored')) return;
        const m = line.match(/^\s*(?:await\s+|void\s+)?(\w+)\(/);
        if (!m || !writeNames.has(m[1])) return;
        // A chained .then( / .catch( on this or the next lines receives the result.
        const tail = line + '\n' + (lines[i + 1] || '') + '\n' + (lines[i + 2] || '');
        if (/\.then\(/.test(tail)) return;
        offenders.push(`${file.slice(root.length)}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});

describe('requireChangedRows', () => {
  test('a delete that matched no rows is a refusal, not a success', () => {
    const r = requireChangedRows({ data: [], error: null });
    expect(r.error.message).toBe(REFUSED_MESSAGE);
    expect(r.data).toBeNull();
  });
  test('a null answer is also a refusal', () => {
    expect(requireChangedRows({ data: null, error: null }).error).toBeTruthy();
  });
  test('rows changed passes through', () => {
    const ok = { data: [{ id: 1 }], error: null };
    expect(requireChangedRows(ok)).toBe(ok);
  });
  test('an existing error passes through unchanged', () => {
    const bad = { data: null, error: { message: 'boom' } };
    expect(requireChangedRows(bad)).toBe(bad);
  });
});
