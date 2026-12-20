// Sent over stdin to Node inside the API container, including pre-change images.
// The public health endpoint keeps its existing semantics for ordinary requests.
export async function checkRelease({ health, started, first, now, writes }) {
  const beat = health?.collector_heartbeat;
  if (!health?.ok || health.status !== 'healthy' || health.collector_ok !== true ||
      !Number.isSafeInteger(beat) || !Number.isFinite(started) ||
      beat < started || beat > now || now - beat >= 120000) return 'stale-heartbeat';
  if (!first) return 'heartbeat:' + beat;
  if (beat <= first) return 'heartbeat-not-advancing';
  return await writes(started) ? 'ready' : 'no-new-writes';
}

export async function hasNewWrites(db, started) {
  // Every running stream should produce fresh samples even without any chats.
  // During quiet hours an actual room metadata update is sufficient.
  const row = await db.qGet(`
    SELECT EXISTS (
      SELECT 1 FROM rooms r WHERE r.updated_at >= $1
    ) AND (
      NOT EXISTS (SELECT 1 FROM rooms WHERE updated_at >= $1 AND live_status='ON')
      OR EXISTS (SELECT 1 FROM chats WHERE ts >= $1)
      OR EXISTS (SELECT 1 FROM gifts WHERE ts >= $1)
      OR EXISTS (SELECT 1 FROM rooms r WHERE EXISTS (
        SELECT 1 FROM online_samples s WHERE s.room_id=r.room_id AND s.ts >= $1
      ))
    ) AS ok`, started);
  return row?.ok === true;
}

if (process.argv[1] === '-') {
  const timer = setTimeout(()=>process.exit(1), 8000);
  try {
    const response = await fetch('http://127.0.0.1:3210/api/health', { signal:AbortSignal.timeout(4000) });
    if (!response.ok) throw Error();
    const health = await response.json();
    console.log(await checkRelease({
      health, started:Date.parse(process.argv[2]), first:Number(process.argv[3]), now:Date.now(),
      async writes(started) {
        const {createDbPool} = await import('./db.mjs');
        const db = createDbPool({max:1});
        try { return await hasNewWrites(db, started); }
        finally { await db.pool.end(); }
      }
    }));
  } catch {
    console.error('[deploy] health or database probe failed');
    process.exitCode=1;
  } finally {
    clearTimeout(timer);
  }
}
