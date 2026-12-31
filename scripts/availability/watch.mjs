// SPDX-License-Identifier: AGPL-3.0-only
// One invocation per timer tick. Never copy response bodies or URLs to alerts.
import { readFile, writeFile, rename } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";

export function transition(previous, up) {
  const failures = up ? 0 : Math.min(3, previous.failures + 1);
  const event = previous.alerted ? (up ? "recovered" : null) : (failures === 3 ? "unavailable" : null);
  return { failures, alerted: previous.alerted, event };
}

function endpoint(raw) {
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.username || url.password || url.hash)
    throw Error("HTTPS endpoint required");
  return url;
}

export async function probe(target, send = fetch) {
  try {
    const response = await send(target, {redirect:"error", signal:AbortSignal.timeout(8000), cache:"no-store"});
    if (response.status !== 200 || !response.headers.get("content-type")?.includes("application/json"))
      return false;
    const value = await response.json();
    return target.pathname === "/health" ? value.ok === true && value.runtime === "lukas" : value.status === "ok";
  } catch { return false; }
}

export async function tick(env, send = fetch) {
  const url = endpoint(env.WATCH_URL);
  const hook = endpoint(env.WATCH_WEBHOOK);
  const name = env.WATCH_NAME;
  if (!/^[a-zA-Z0-9_-]{1,48}$/.test(name ?? "") || url.search ||
      !["/health", "/api/healthz", "/api/readyz"].includes(url.pathname))
    throw Error("Invalid monitor configuration");
  const file = createHash("sha256").update(name + "/" + url.href).digest("hex") + ".json";
  let state = { failures:0, alerted:false };
  try { state = JSON.parse(await readFile(file, "utf8")); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  if (!Number.isInteger(state.failures) || state.failures < 0 || state.failures > 3 ||
      typeof state.alerted !== "boolean") throw Error("Invalid state");
  const { event, ...next } = transition(state, await probe(url, send));
  if (event) {
    const result = await send(hook, { method:"POST", redirect:"error", signal:AbortSignal.timeout(8000),
      headers:{"content-type":"application/json"},
      body:JSON.stringify({text:"L.U.K.A.S. " + name + " " + event}) });
    if (!result.ok) throw Error("Alert rejected");
    next.alerted = event === "unavailable";
  }
  await writeFile(file + ".next", JSON.stringify(next), {mode:0o600});
  await rename(file + ".next", file);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  tick(process.env).catch(() => { console.error("Monitor configuration, storage or delivery failed"); process.exitCode = 1; });
