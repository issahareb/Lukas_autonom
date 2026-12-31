// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Only public readiness reads. No account, machine, key or model request.
import { pathToFileURL } from "node:url";

export async function check(host, read = fetch) {
  if (!host || host.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(host))
    throw Error("Set LUKAS_CLOUD to the hosted service hostname in app-store.");
  const get = async path => {
    const response = await read("https://" + host + path, { redirect: "error", signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw Error(path + " returned " + response.status);
    return response.json();
  };
  if ((await get("/api/healthz")).status !== "ok") throw Error("Cloud health check failed");
  const { service, signIn, plans } = await get("/api/cloud");
  if (service !== "lukas-cloud" || !(signIn?.apple === true || signIn?.email === true || signIn?.google?.endsWith(".apps.googleusercontent.com")))
    throw Error("No usable account sign-in");
  for (const name of ["free", "pro", "max"]) {
    const plan = plans?.find(candidate => candidate.name === name);
    if (!plan || (name === "free" ? plan.computer !== false || plan.ide : plan.computer !== true || plan.ide !== true))
      throw Error("Unexpected computer or IDE availability for " + name);
  }
  console.log("Cloud sign-in and computer offers checked. No machine started.");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await check(process.env.LUKAS_CLOUD);
