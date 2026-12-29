// Keep pending writes alive until graceful shutdown, without putting the
// database latency on the voice/model response path.
const pending = new Set();
export function trackUsageWrite(job) {
    pending.add(job);
    void job.finally(() => pending.delete(job)).catch(() => { });
}
export async function drainUsageWrites() {
    while (pending.size)
        await Promise.allSettled([...pending]);
}
export { trackUsageWrite as verbrauchSchreiben };
export { drainUsageWrites as verbrauchLeeren };
