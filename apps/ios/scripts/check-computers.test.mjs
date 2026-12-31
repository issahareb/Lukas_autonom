// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { check } from "./check-computers.mjs";

test("reject personal-only, unhealthy or incomplete hosted releases before signing", async () => {
  const host = "cloud.example.org";
  const plans = ["free","pro","max"].map(name => ({ name, computer: name !== "free", ide: name !== "free" }));
  let health = "ok";
  const signIn = { email: true };
  const read = async (url, options) => {
    assert.equal(options.redirect, "error");
    assert.ok(["https://cloud.example.org/api/cloud","https://cloud.example.org/api/healthz"].includes(url));
    return Response.json(url.endsWith("healthz") ? { status: health } : { service: "lukas-cloud", signIn, plans });
  };
  for (const bad of [undefined, "", "https://cloud.example.org", "cloud.example.org/path", "secret@example.org"])
    await assert.rejects(check(bad, read), /LUKAS_CLOUD/);
  await check(host, read);
  plans[1].ide = false;
  await assert.rejects(check(host, read), /pro/);
  plans[0].computer = true;
  await assert.rejects(check(host, read), /free/);
  signIn.email = false;
  await assert.rejects(check(host, read), /sign-in/);
  health = "failed";
  await assert.rejects(check(host, read), /health/);
});
