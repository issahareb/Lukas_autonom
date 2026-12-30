// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Preloaded only by live-check.mjs. Count requests even if the response stream never finishes.
import { subscribe } from "node:diagnostics_channel";

subscribe("http.server.request.start", ({ request }) => {
  if (request.method === "POST" && /^\/api\/anthropic\/conversations\/\d+\/messages(?:\?|$)/.test(request.url)) {
    console.log("[ios-test] message POST received");
  }
});
