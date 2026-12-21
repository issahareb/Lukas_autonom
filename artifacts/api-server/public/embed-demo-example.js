// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Only the sandboxed installation example loads this transport. Its CSP
// independently forbids network connections, forms and audio.
(() => {
  "use strict";
  if (self === top) return;
  const de = document.documentElement.lang === "de";
  const schedule = de ? "Wann habt ihr geöffnet?" : "When are you open?";
  const work = de ? "Welche Projekte gibt es?" : "What are your projects?";
  window.fetch = async (url, init) => {
    if (!String(url).endsWith("/api/public/chat") || init?.method !== "POST") throw Error("Preview only");
    const question = JSON.parse(init.body).messages.at(-1).content;
    const time = /öffn|geöffnet|wann|zeiten|open|hours|when|time/i.test(question);
    const creator = /gebaut|built|created|entwickelt/i.test(question);
    const answer = creator
      ? (de ? "Issa Hareb hat L.U.K.A.S. entwickelt." : "Issa Hareb created L.U.K.A.S.")
      : time
        ? (de ? "Das Studio ist montags bis freitags von 9 bis 17 Uhr geöffnet." : "The studio opens Monday to Friday from 9 am to 5 pm.")
        : (de ? "Nordlicht Studio entwirft Websites und visuelle Identitäten für kleine Teams."
          : "Nordlicht Studio creates websites and brand identities for small teams.");
    const events = [
      { content: (de ? "Beispiel · " : "Sample · ") + answer },
      { answerComplete: true }, { suggestion: time ? work : schedule }, { done: true },
    ];
    return new Response(events.map(item => "data: " + JSON.stringify(item) + "\n\n").join(""),
      { headers: { "content-type": "text/event-stream" } });
  };
  addEventListener("DOMContentLoaded", () => document.querySelector(".lukas-btn")?.click());
})();
