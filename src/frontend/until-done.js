const MAX_STALLS = 3;

function merge(sofar, next) {
  if (!sofar) return { ...next };
  const merged = { ...sofar };
  for (const [key, value] of Object.entries(next)) {
    const before = sofar[key];
    if (key.endsWith('Existing')) continue;
    if (Array.isArray(value) && Array.isArray(before)) merged[key] = [...before, ...value];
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
    const reply = await call();
    if (!reply.ok) return reply;
    sofar = merge(sofar, reply.result);
    if (sofar.done) return { ok: true, result: sofar };
    if (sofar.remaining < fewest) {
      fewest = sofar.remaining;
      stalls = 0;
    } else if ((stalls += 1) >= MAX_STALLS) {
      return { ok: false, error: `Stopped with ${sofar.remaining} items left: three calls in a row made no progress. Click the button again to retry.` };
    }
    onProgress?.(sofar);
  }
}
