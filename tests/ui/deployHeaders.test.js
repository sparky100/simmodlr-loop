import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// public/_headers is Cloudflare Pages' header file. Parsed here with the
// same rules Cloudflare uses: an unindented line is a URL pattern, the
// indented lines under it are its headers, and `! Name` detaches a header
// a more general rule set.
function parseHeaders(text) {
  const rules = [];
  let current = null;
  for (const raw of text.split('\n')) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    if (!/^\s/.test(raw)) { current = { path: raw.trim(), set: {}, detach: [] }; rules.push(current); continue; }
    const line = raw.trim();
    if (line.startsWith('!')) { current.detach.push(line.slice(1).trim().toLowerCase()); continue; }
    const i = line.indexOf(':');
    current.set[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  return rules;
}

// The headers a path ends up with: every matching rule in order, detaches
// removing what an earlier rule set.
function headersFor(rules, path) {
  const out = {};
  for (const r of rules) {
    const re = new RegExp(`^${r.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
    if (!re.test(path)) continue;
    for (const name of r.detach) delete out[name];
    for (const [k, v] of Object.entries(r.set)) out[k] = out[k] ? `${out[k]}, ${v}` : v;
  }
  return out;
}

const rules = parseHeaders(readFileSync(resolve(__dirname, '../../public/_headers'), 'utf8'));

describe('deploy headers', () => {
  it('the app itself cannot be framed', () => {
    const h = headersFor(rules, '/project/abc');
    expect(h['x-frame-options']).toBe('DENY');
    expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
  });

  it('the app may use the microphone (Interview voice) but never camera or location, and no one else gets the microphone', () => {
    const h = headersFor(rules, '/project/abc');
    expect(h['permissions-policy']).toContain('microphone=(self)');
    expect(h['permissions-policy']).toContain('camera=()');
    expect(h['permissions-policy']).toContain('geolocation=()');
  });

  it('the published simulator can be framed — the embed snippet depends on it', () => {
    const h = headersFor(rules, '/s/abc');
    expect(h['x-frame-options']).toBeUndefined();
    // Exactly one CSP: two would both be enforced, and the general one
    // forbids framing.
    expect(h['content-security-policy']).not.toContain(', ');
    expect(h['content-security-policy']).toContain('frame-ancestors *');
    expect(h['content-security-policy']).toContain("script-src 'self'");
  });
});

describe('test scripts', () => {
  // `vitest run tests/engine` is a PATH filter: it silently skipped
  // tests/llm, tests/db, tests/mcp and tests/reports, which the engine
  // project includes. CI runs these scripts.
  it('select the vitest projects rather than a path', () => {
    const pkg = JSON.parse(readFileSync(resolve(__dirname, '../../package.json'), 'utf8'));
    expect(pkg.scripts['test:engine']).toContain('--project engine');
    expect(pkg.scripts['test:ui']).toContain('--project ui');
  });
});
