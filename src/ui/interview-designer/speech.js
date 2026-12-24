// Voice for Interview, using only the browser's own speech features (no
// service, key or server code). Speech goes in through the answer box so the
// person can check the words before sending: Interview records what they
// said as "stated", so a misheard word must not go through unseen.

export function speechInputSupported(win = typeof window !== 'undefined' ? window : undefined) {
  return !!(win && (win.SpeechRecognition || win.webkitSpeechRecognition));
}

export function speechOutputSupported(win = typeof window !== 'undefined' ? window : undefined) {
  return !!(win && win.speechSynthesis && typeof win.SpeechSynthesisUtterance === 'function');
}

// What is read aloud for an AI turn: the restatement and the question, not the
// small rationale caption. Markdown marks are dropped so they are not spoken.
export function spokenText(message) {
  if (!message || message.system) return '';
  const parts = message.question !== undefined || message.restatement !== undefined
    ? [message.restatement, message.question]
    : [message.content];
  return parts
    .map(p => String(p || '')
      .replace(/`+/g, '')
      .replace(/[*_#>]+/g, '')
      .replace(/\s+/g, ' ')
      .trim())
    .filter(Boolean)
    .join(' ');
}

// Joins what was already typed with what was just heard.
export function joinDictation(base, heard) {
  const a = String(base || '').trimEnd();
  const b = String(heard || '').trim();
  if (!b) return a;
  return a ? `${a} ${b}` : b;
}

export function speak(text, win = typeof window !== 'undefined' ? window : undefined) {
  if (!text || !speechOutputSupported(win)) return;
  win.speechSynthesis.cancel();
  const utterance = new win.SpeechSynthesisUtterance(text);
  utterance.lang = win.navigator?.language || 'en-GB';
  win.speechSynthesis.speak(utterance);
}

export function stopSpeaking(win = typeof window !== 'undefined' ? window : undefined) {
  if (speechOutputSupported(win)) win.speechSynthesis.cancel();
}

// One spoken answer per tap: listens until the person pauses, reporting the
// words heard so far through onText. Returns { stop }.
export function listen({ onText, onEnd, onError }, win = typeof window !== 'undefined' ? window : undefined) {
  const Ctor = win && (win.SpeechRecognition || win.webkitSpeechRecognition);
  if (!Ctor) { onError?.('unsupported'); onEnd?.(); return { stop() {} }; }
  const rec = new Ctor();
  rec.lang = win.navigator?.language || 'en-GB';
  rec.interimResults = true;
  rec.continuous = false;
  rec.onresult = event => {
    let heard = '';
    for (let i = 0; i < event.results.length; i += 1) heard += event.results[i][0].transcript;
    onText?.(heard);
  };
  rec.onerror = event => onError?.(event?.error || 'error');
  rec.onend = () => onEnd?.();
  try { rec.start(); } catch { onError?.('error'); onEnd?.(); }
  return { stop() { try { rec.stop(); } catch { /* already stopped */ } } };
}

export function micErrorMessage(code) {
  if (code === 'not-allowed' || code === 'service-not-allowed') return 'The microphone is blocked. Allow it for this site in the browser, then try again.';
  if (code === 'no-speech') return "I didn't hear anything. Tap the microphone and try again.";
  if (code === 'unsupported') return 'This browser cannot listen. You can still type.';
  if (code === 'aborted') return '';
  return 'Listening stopped. Tap the microphone to try again.';
}
