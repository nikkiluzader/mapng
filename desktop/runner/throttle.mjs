// The download speed limit (Setup > Downloads and storage, desktop): every download a runner makes reads its body
// through one token bucket, so Generate and the export's data step stay under the chosen speed and leave the rest of
// the connection to the house (a tester's request: "not blasting my bandwidth for my roommates").
// The limit comes in MAPNG_DOWNLOAD_KBPS (desktop/main.js spawnRunner); 0 or none: no limit.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A shared allowance of bytesPerSecond, at most one second's worth saved up. */
export function makeBucket(bytesPerSecond, { now = () => performance.now(), wait = sleep } = {}) {
  const rate = Math.max(1, Number(bytesPerSecond) || 0);
  let tokens = rate; let at = now();
  return {
    rate,
    /** Waits until n bytes fit the allowance (a chunk bigger than a second's worth runs it into debt, paid by waiting). */
    async take(n) {
      const t = now();
      tokens = Math.min(rate, tokens + ((t - at) / 1000) * rate); at = t;
      tokens -= n;
      if (tokens < 0) await wait((-tokens / rate) * 1000);
    },
  };
}

/** The response with its body read through the bucket; status and headers as they were. */
export function throttledResponse(response, bucket) {
  if (!bucket || !response?.body) return response;
  const body = response.body.pipeThrough(new TransformStream({
    async transform(chunk, controller) { await bucket.take(chunk.byteLength); controller.enqueue(chunk); },
  }));
  const out = new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
  // (what the callers read besides the body)
  for (const k of ['url', 'redirected']) { try { Object.defineProperty(out, k, { value: response[k] }); } catch { /* fixed */ } }
  return out;
}

/** The bucket for this process from its environment, or null for no limit. */
export function bucketFromEnv(env = process.env) {
  const kbps = Number(env.MAPNG_DOWNLOAD_KBPS);
  return Number.isFinite(kbps) && kbps > 0 ? makeBucket(kbps * 1024) : null;
}
