const MAX_STALLS = 3;

function merge(sofar, next) {
  if (!sofar) return { ...next };
  const merged = { ...sofar };
  for (const [key, value] of Object.entries(next)) {
    const before = sofar[key];
    if (key.endsWith('Existing')) continue;
    if (key === 'liveIssueKey') merged[key] = before ?? value;
    else if (Array.isArray(value) && Array.isArray(before)) merged[key] = [...before, ...value];
    else if (key !== 'remaining' && typeof value === 'number' && typeof before === 'number') merged[key] = before + value;
    else merged[key] = value;
  }
  return merged;
}

export async function untilDone(call, onProgress) {
  let sofar = null;
  let fewest = Infinity;
  let stalls = 0;
  for (;;) {
    let reply;
    try {
      reply = await call();
    } catch (thrown) {
      return { ok: false, thrown, sofar };
    }
    if (!reply.ok) return sofar ? { ...reply, sofar } : reply;
    sofar = merge(sofar, reply.result);
    if (sofar.done) return { ok: true, result: sofar };
    if (sofar.remaining < fewest) {
      fewest = sofar.remaining;
      stalls = 0;
    } else if ((stalls += 1) >= MAX_STALLS) {
      return { ok: false, error: `Stopped with ${sofar.remaining} items left: three calls in a row made no progress. Click the button again to retry.`, sofar };
    }
    onProgress?.(sofar);
  }
}

const CONSENT = /authentication required|consent/i;

export function failureText(reply, summarise) {
  const thrown = reply.thrown;
  const message = thrown ? String(thrown.message ?? thrown) : reply.error;
  if (thrown && CONSENT.test(message)) return 'Approve the access request if one appeared, then click the button again.';
  const what = thrown ? `The request failed or timed out: ${message}. Click the button again to carry on.` : message;
  return reply.sofar ? `${what} Done before it stopped: ${summarise(reply.sofar)}` : what;
}
