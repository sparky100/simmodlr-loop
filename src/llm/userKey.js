// A user's own AI key: save, remove and read its status. The key goes to
// llm-proxy once, over the signed-in connection, and is stored encrypted there.
// The browser never reads it back, only whether one is set and its last four
// characters (user_llm_keys, readable by its owner only). One key serves Flow,
// Loop and Lens: they share the same sign-in and database.
import { supabase } from '../db/supabase.js';

function proxyUrl() {
  const base = import.meta.env.VITE_SUPABASE_URL;
  return base ? `${base.replace(/\/$/, '')}/functions/v1/llm-proxy` : '/functions/v1/llm-proxy';
}

async function callProxy(payload) {
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token;
  if (!token) return { ok: false, message: 'Sign in to manage your AI key.' };
  try {
    const res = await fetch(proxyUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ ...payload, app: 'loop' }),
    });
    const data = await res.json().catch(() => null);
    if (res.ok) return { ok: true, ...(data || {}) };
    if (res.status === 429) return { ok: false, message: 'Too many attempts. Please wait a little and try again.' };
    return { ok: false, message: data?.error?.message || 'Something went wrong. Please try again.' };
  } catch {
    return { ok: false, message: "Couldn't reach the AI service. Check your connection and try again." };
  }
}

export const saveUserAiKey = apiKey => callProxy({ action: 'save_key', provider: 'anthropic', apiKey });
export const removeUserAiKey = () => callProxy({ action: 'remove_key' });

// { set: boolean, last4?: string }
export async function fetchUserAiKeyStatus() {
  const { data, error } = await supabase.from('user_llm_keys').select('provider,last4,checked_at').maybeSingle();
  if (error || !data) return { set: false };
  return { set: true, last4: data.last4 };
}
