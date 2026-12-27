// Harness for the optional real-PostgREST client tests.
//
// The tests exercise src/db/*.js through supabase-js against a running
// PostgREST instance (and a tiny proxy that supplies the one GoTrue endpoint
// comments.js calls, plus the /rest/v1 prefix Kong normally strips).
//
// Opt-in: when LOOP_TEST_POSTGREST_URL or LOOP_TEST_DATABASE_URL is unset the
// suite skips, so `npm test` / plain `npm run test:db` remain DB-only.
import http from 'node:http';
import { createHmac } from 'node:crypto';
import { vi } from 'vitest';

export const POSTGREST_ENABLED = Boolean(
  process.env.LOOP_TEST_POSTGREST_URL && process.env.LOOP_TEST_DATABASE_URL,
);
export const describePostgrest = POSTGREST_ENABLED ? describe : describe.skip;
export const JWT_SECRET = process.env.LOOP_TEST_JWT_SECRET || 'x'.repeat(32);

function b64url(value) {
  return Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
}

/** Signs an HS256 JWT accepted by PostgREST's PGRST_JWT_SECRET. */
export function signJwt(claims, secret = JWT_SECRET) {
  const header = b64url({ alg: 'HS256', typ: 'JWT' });
  const payload = b64url({ exp: Math.floor(Date.now() / 1000) + 3600, iat: Math.floor(Date.now() / 1000), ...claims });
  const sig = createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${sig}`;
}

function decodeJwt(token) {
  try {
    const payload = token.split('.')[1];
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

/**
 * Starts a small HTTP server in front of PostgREST:
 *   /auth/v1/user  -> answers from the bearer JWT (the only auth endpoint
 *                     src/db/comments.js calls)
 *   /storage/v1/object/* -> an empty bucket (list and remove answer [])
 *   /rest/v1/*     -> forwarded to PostgREST with the prefix stripped
 */
export async function startSupabaseProxy(postgrestUrl, { resolveUser } = {}) {
  const target = new URL(postgrestUrl);
  const server = http.createServer((req, res) => {
    // Minimal GoTrue surface for signInWithPassword + getUser. The returned
    // access token is a signed HS256 JWT naming the user's real auth.users id.
    if (req.url.startsWith('/auth/v1/token')) {
      let raw = '';
      req.on('data', chunk => { raw += chunk; });
      req.on('end', () => {
        let email = '';
        try {
          const parsed = JSON.parse(raw);
          email = parsed.email || '';
        } catch {
          const params = new URLSearchParams(raw);
          email = params.get('email') || '';
        }
        const user = resolveUser?.(email);
        if (!user) {
          res.writeHead(400, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'invalid_grant', error_description: 'Invalid login credentials', msg: 'Invalid login credentials' }));
          return;
        }
        const accessToken = signJwt({ role: 'authenticated', sub: user.id, email: user.email });
        const session = {
          access_token: accessToken,
          token_type: 'bearer',
          expires_in: 3600,
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          refresh_token: 'test-refresh-token',
          user: {
            id: user.id, email: user.email, aud: 'authenticated', role: 'authenticated',
            app_metadata: {}, user_metadata: {}, created_at: new Date(0).toISOString(),
          },
        };
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(session));
      });
      return;
    }

    if (req.url.startsWith('/auth/v1/logout')) {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.url.startsWith('/auth/v1/user')) {
      const auth = String(req.headers.authorization || '');
      const token = auth.replace(/^Bearer\s+/i, '');
      const claims = decodeJwt(token);
      if (!claims || !claims.sub || claims.role === 'anon') {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ message: 'invalid jwt' }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: claims.sub, email: claims.email || '', aud: 'authenticated', role: claims.role || 'authenticated',
        app_metadata: {}, user_metadata: {}, created_at: new Date(0).toISOString(),
      }));
      return;
    }

    // Storage: there is no storage server here, only an empty bucket. The
    // client lists a model's result folder and removes what it finds when a
    // simulator is switched off or unpublished.
    if (req.url.startsWith('/storage/v1/object/')) {
      req.resume();
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('[]');
      return;
    }

    if (!req.url.startsWith('/rest/v1/') && req.url !== '/rest/v1') {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ message: 'not found' }));
      return;
    }

    const path = req.url.slice('/rest/v1'.length) || '/';
    const upstream = http.request({
      hostname: target.hostname,
      port: target.port,
      path,
      method: req.method,
      headers: { ...req.headers, host: target.host },
    }, up => {
      res.writeHead(up.statusCode || 502, up.headers);
      up.pipe(res);
    });
    upstream.on('error', err => {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ message: err.message }));
    });
    req.pipe(upstream);
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise(resolve => server.close(resolve)),
  };
}

/**
 * Points the lazy supabase singleton at the proxy for one user (or anon with
 * `null`). Call `vi.resetModules()` so the next dynamic import builds a fresh
 * client with these env values.
 */
export function prepareEnv(proxyUrl, user) {
  vi.resetModules();
  const token = user
    ? signJwt({ role: 'authenticated', sub: user.id, email: user.email })
    : signJwt({ role: 'anon' });
  vi.stubEnv('VITE_SUPABASE_URL', proxyUrl);
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', token);
  vi.stubEnv('VITE_APP_NAME', 'Loop');
  vi.stubEnv('VITE_ENGINE_VERSION', 'test');
}

/** Resolves a module as the given user (or anon when user is null). */
export async function loadDb(proxyUrl, user, path) {
  prepareEnv(proxyUrl, user);
  return import(path);
}

/**
 * Signs in through the proxy's minimal GoTrue token endpoint so auth-js holds
 * a session; subsequent queries and auth.getUser() use that user's JWT.
 * `directory` is the email -> user map consulted by the proxy.
 */
export async function signInAs(proxyUrl, user, directory) {
  directory.set(user.email, user);
  prepareEnv(proxyUrl, null);
  const { supabase } = await import('../../../src/db/supabase.js');
  const { error } = await supabase.auth.signInWithPassword({ email: user.email, password: 'x' });
  if (error) throw new Error(`signInAs(${user.email}) failed: ${error.message}`);
  return supabase;
}
