// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Render the production UI against isolated example responses.
 * Checks responsive overflow, chat selection/search, draft handoff and keyboard
 * access. This deliberately does not claim to test a live backend or voice call.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = fileURLToPath(new URL("../ui-preview/", import.meta.url));
const origin = "http://127.0.0.1:4173";
// Started without npm in between: a signal to npm would leave the server itself running.
const preview = spawn(process.execPath, [fileURLToPath(new URL("./bin/vite.js", import.meta.resolve("vite/package.json"))), "preview", "--config", "vite.config.ts", "--host", "127.0.0.1", "--port", "4173", "--strictPort"], { cwd: root, stdio: "inherit" });
let browser;
const now = new Date().toISOString();
const status = { mood: "Fokussiert", energy: "hoch", obsession: "Aus deinen Ideen einen klaren Plan machen.", note: "Der nächste Schritt: die wichtigsten Aufgaben für diese Woche festlegen.", lastActive: now, activeGoalsCount: 3, memoriesCount: 128 };
const goals = [
  { id: 1, title: "Lukas weiterentwickeln", description: "Ein Assistent, der mitdenkt.", progress: "Dashboard und Gesprächserlebnis verfeinern.", priority: "high", status: "active", steps: [], questions: [], createdAt: now, updatedAt: now },
  { id: 2, title: "Die nächste Woche planen", description: "Raum für die wichtigen Dinge schaffen.", progress: "Drei Prioritäten stehen im Fokus.", priority: "medium", status: "active", steps: [], questions: [], createdAt: now, updatedAt: now },
  { id: 3, title: "Eine neue Idee ausarbeiten", description: "Vom ersten Gedanken zum konkreten Vorhaben.", progress: "", priority: "medium", status: "active", steps: [], questions: [], createdAt: now, updatedAt: now },
];
const dashboard = { status, activeGoals: goals, recentDiary: [{ id: 1, content: "Heute haben wir die nächsten Schritte geordnet. Weniger offene Enden, mehr Raum für das Wesentliche.", createdAt: now }], recentMemories: [{ id: 1, content: "Gute Entscheidungen brauchen einen klaren Überblick. Anna möchte direkt sehen, was als Nächstes ansteht.", createdAt: now }], mediaJobs: [], recentEmotions: [], character: null };
const conversations = [
  { id: 1, title: "Plan für diese Woche", createdAt: now, updatedAt: now },
  { id: 2, title: "Ideen für das Studio", createdAt: now, updatedAt: now },
];
const messages = [
  { id: 1, role: "user", content: "Lass uns meine wichtigsten Ziele für diese Woche sortieren.", createdAt: now },
  { id: 2, role: "assistant", content: "Lass uns mit dem anfangen, was dich wirklich weiterbringt.\n\nFür Lukas steht das neue Dashboard an. Danach schaffen wir Raum für deine nächste Idee.\n\nWelche Aufgabe möchtest du heute abschließen?", createdAt: now },
  { id: 3, role: "user", content: "Heute möchte ich das neue Dashboard fertig machen.", createdAt: now },
  { id: 4, role: "assistant", content: "Dann setzen wir dort den Fokus: eine klare Übersicht, gut lesbare Inhalte und ein Gesprächsbereich, der sich selbstverständlich bedienen lässt.", createdAt: now },
];
const picture = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
let sent = 0;
const unexpected = [];
const pageErrors = [];
await mkdir(output, { recursive: true });

async function screenshot(page, name) {
  const bytes = await page.screenshot({ path: output + name + ".jpg", type: "jpeg", quality: 78, animations: "disabled" });
  if (process.env.UI_INLINE_PREVIEW === "1") {
    console.log("UI_PREVIEW_START:" + name);
    const b64 = bytes.toString("base64");
    for (let i = 0; i < b64.length; i += 8000) console.log("UI_IMAGE:" + b64.slice(i, i + 8000));
    console.log("UI_PREVIEW_END:" + name);
  }
}

async function noOverflow(page, name) {
  const bad = await page.locator(".app-shell, .app-scroll, .home-page, .home-columns, .chat-page, .chat-workspace, .chat-scroll, .chat-conversation-list, .workspace-page, .workspace-content, .connection-grid, .approval-queue").evaluateAll((nodes) => nodes.filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1).map((el) => ({ element: el.className, client: el.clientWidth, scroll: el.scrollWidth })));
  assert.deepEqual(bad, [], name + ": horizontal overflow");
}

try {
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(origin)).ok) break; } catch {}
    if (i === 79) throw new Error("Vite preview did not start");
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE_PATH || undefined });
  for (const [name, width, height] of [["desktop", 1440, 1000], ["mobil", 390, 844], ["laptop", 1024, 768], ["tablet", 768, 1024], ["schmal", 320, 740]]) {
    const context = await browser.newContext({ locale: "de-DE", viewport: { width, height }, reducedMotion: name === "desktop" ? "no-preference" : "reduce" });
    await context.addInitScript(() => {
      if (navigator.mediaDevices) Object.defineProperty(navigator.mediaDevices, "getUserMedia", { value: async () => { throw new DOMException("Mikrofonzugriff nicht erlaubt", "NotAllowedError"); } });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on("pageerror", (error) => pageErrors.push(error.message));
    let newContact;
    const researched = [], outside = [];
    await page.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      const method = route.request().method();
      let body;
      if (path === "/api/lukas/status") body = status;
      else if (path === "/api/healthz") body = { status: "ok" };
      else if (path === "/api/lukas/dashboard") body = dashboard;
      // Use empty fixed values in the dashboard cards.
      else if (path === "/api/telefon/anfragen") body = { rows: [], total: 0, limit: 1, offset: 0 };
      else if (path === "/api/lukas/einrichtung") body = { eingerichtet: true, profil: { name: "Anna Beispiel", art: "privat", eingerichtet: true }, urheber: { name: "Urheber", portfolio: "https://example.org", portfolioKurz: "example.org", zeile: "Entwickelt von Urheber" }, anbieter: [], bereiche: [], firmenwissen: 0, telefon: { eingerichtet: false } };
      else if (path === "/api/lukas/websites") body = { websites: [{ domain: "beispiel.de", art: "eigen" }] };
      else if (path === "/api/lukas/websites/analytics") body = { site: "beispiel.de", days: 7, fetchedAt: now, summary: { active: 0, sessions: 0, views: 0, seconds: 0, depth: 0 }, pages: [], clicks: [], sections: [], scroll: [], forms: [], exits: [], devices: [], referrers: [], visits: [] };
      else if (path === "/api/lukas/work-budget") body = { status: "available", separateAccount: false, monthlyUsd: 20, dailyUsd: null, suggestedUsd: 20, spentUsd: 4.2, heldUsd: 0, todayUsd: .8, remainingUsd: 15.8, limitedBy: null, resetsAt: now, waitingJobs: 0, pricesChecked: "2026-12-22", rates: {}, models: [] };
      else if (path === "/api/lukas/prompt-suggestions") body = { pending: false, suggestions: [{ kind: "pulls", subject: "beispiel/ein-besonders-langer-name-fuer-ein-repository-mit-vielen-worten", count: 2 }, { kind: "connection", subject: "Kalender", purpose: "calendar" }] };
      else if (path === "/api/lukas/verbrauch") body = { stand: now, tageswerte: [], modelle: [], liveModelle: [] };
      else if (path === "/api/lukas/limits") body = {now:now,plan:null,credits:[{id:"openai",name:"OpenAI",leftUsd:18.33,leftPercent:91,totalUsd:20,spentUsd:1.67,basis:"entered",asOf:now},{id:"anthropic",name:"Anthropic (Claude)",leftUsd:null,leftPercent:null,totalUsd:null,spentUsd:null,basis:null,asOf:null}],today:{usd:1.24,tokens:1600000,cachedPercent:43,calls:12,unpriced:0,since:now},running:[]};
      else if (path === "/api/lukas/telefon" && method === "POST") { newContact = route.request().postDataJSON(); body = { id: 2, ...newContact }; }
      else if (path === "/api/lukas/telefon") body = { anbieter: "telnyx", bereit: { webhook: true, anrufen: true },
        nummern: [{ id: 1, nummer: "4915112345678", name: "Max Muster", stufe: "oeffentlich", darfAngerufenWerden: true, aufnahmeZustimmung: true, aufnahmeQuelle: "homepage", aufnahmeBestaetigtAm: now, mithoerenZustimmung: true, mithoerenQuelle: "email", mithoerenBestaetigtAm: now }],
        anrufe: [{ id: 1, nummer: "4915112345678", richtung: "ausgehend", ergebnis: "beendet", dauer: 34, aufnahmeStatus: "completed", aufnahmeDauer: 34, createdAt: now }, { id: 2, nummer: "4915112345678", richtung: "ausgehend", ergebnis: "verbunden", mithoerenZustimmung: true, createdAt: now }] };
      else if (path === "/api/lukas/telefon/rueckrufe" || path === "/api/lukas/agents") body = [];
      else if (path === "/api/lukas/telefon/telnyx") body = { bereit: true, konfiguriert: true, freigeschaltet: true, nummer: "+49201123456", status: "active", hinweis: "Rufnummer aktiv." };
      else if (path === "/api/lukas/mcp") body = { servers: [
        { id: 1, name: "Kalender", slug: "calendar", url: "https://example.com/mcp", status: "connected", tools: [{ name: "read_calendar", description: "Termine lesen" }], selectedTools: [], riskTier: "R2", enabled: true, authorized: true },
        { id: 2, name: "Projektablage", slug: "files", url: "https://example.com/files", status: "error", lastError: "Verbindung abgelaufen", tools: [], selectedTools: [], riskTier: "R2", enabled: true, authorized: false },
      ] };
      else if (path === "/api/lukas/approvals") body = [
        { id: 1, tool: "email_send", riskTier: "R3", argumentsPreview: 'an: kunde@example.com\nbetreff: Angebot zur neuen Website', status: "pending", createdAt: now, expiresAt: new Date(Date.now() + 3600000).toISOString(), expired: false },
        { id: 2, tool: "file_read", riskTier: "R1", argumentsPreview: "Projektplan lesen", status: "used", createdAt: now, decidedAt: now, expired: false },
      ];
      else if (path === "/api/lukas/sms") body = { bereit: false, sms: [] };
      else if (path === "/api/lukas/notstopp") body = { aktiv: false, grund: "", geaendertAt: null, startsperre: null };
      else if (path === "/api/lukas/aktionen") body = [];
      else if (method === "GET" && /^\/api\/lukas\/aktionen\/chat\/[123]$/.test(path)) body = [];
      else if (path === "/api/lukas/google" && method === "GET") body = { open: true, research: true };
      else if (path === "/api/lukas/google") { researched.push(route.request().postDataJSON()); body = { text: "Der Beispielpark öffnet täglich um neun Uhr.", sources: [{ title: "beispielpark.example", url: "https://beispielpark.example/zeiten" }], searched: true, suggestions: '<script>parent.document.title="fremd"</script><a href="https://www.google.com/search?q=park">Park Öffnungszeiten</a>' }; }
      else if (path === "/api/lukas/wartet") body = { freigaben: [], meldungen: [], gesamt: { freigaben: 0, meldungen: 0 } };
      else if (path === "/api/anthropic/conversations" && method === "GET") body = conversations;
      else if (path === "/api/anthropic/conversations" && method === "POST") body = { id: 3, title: "Neues Gespräch", createdAt: now, updatedAt: now };
      else if (/^\/api\/anthropic\/conversations\/\d+$/.test(path)) {
        const id = Number(path.split("/").at(-1));
        body = { id, title: id === 3 ? "Neues Gespräch" : conversations.find((c) => c.id === id)?.title, messages: id === 3 ? [] : messages, laeuft: false, createdAt: now, updatedAt: now };
      } else if (/^\/api\/attachments\/\d+$/.test(path)) body = method === "POST" ? [{ id: 31, filename: "skizze.png", mimeType: "image/png", sizeBytes: picture.length, kind: "image" }] : [];
      else if (path.endsWith("/messages") && method === "POST") { sent++; body = {}; }
      else { unexpected.push(method + " " + path); body = {}; }
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    });
    await context.route(url => new URL(url).origin !== origin, route => { outside.push(route.request().url()); return route.abort(); });
    await page.goto(origin);
    await page.getByText(status.obsession, { exact: true }).waitFor();
    await page.evaluate(() => document.fonts.ready);
    await noOverflow(page, "Dashboard " + name);
    if (name === "desktop" || name === "mobil") await screenshot(page, "dashboard-" + name);
    assert.equal(await page.locator(".home-composer").evaluate(el => getComputedStyle(el).backgroundColor), "rgb(255, 255, 255)", "Composer sits raised on the paper");
    const composer = await page.locator(".home-composer").boundingBox();
    const field = await page.locator(".home-composer textarea").boundingBox();
    const clip = await page.locator(".home-attach").boundingBox();
    const voice = await page.locator(".home-speak").boundingBox();
    assert.ok(composer.height <= 72 && field.x + field.width <= clip.x && clip.x + clip.width <= voice.x + 1);
    assert.ok(Math.abs(voice.y + voice.height / 2 - field.y - field.height / 2) < 2);
    assert.equal(await page.locator(".home-speak").evaluate(el => getComputedStyle(el).borderRadius), "50%");
    assert.equal(await page.locator(".home-composer textarea").evaluate(el => getComputedStyle(el).color), "rgb(29, 30, 27)");
    assert.equal(await page.locator(".home-conversation h1").evaluate(el => getComputedStyle(el).color), "rgb(29, 30, 27)");
    assert.equal(await page.locator(".home-orb, .home-conversation img:not(.idee img)").count(), 0, "No old black-backed orb remains");
    const face = page.locator(".home-character .lukas-avatar");
    if (name === "desktop") {
      for (const expression of ["curious", "wink", "happy"]) {
        const pose = page.locator(`.home-character [data-expression="${expression}"]`);
        await pose.waitFor();
        assert.ok(await pose.locator("svg path").count() > 0);
      }
    } else {
      assert.equal(await face.getAttribute("data-expression"), "happy", "Reduced motion retains a friendly still face");
    }
    const hero = await page.locator(".home-conversation").boundingBox();
    const shortcuts = await page.locator(".home-shortcuts").boundingBox();
    const orb = await page.locator(".home-character .lukas-avatar").boundingBox();
    assert.ok(orb.width >= 48, "The robot must remain visible on narrow phones");
    assert.ok(shortcuts.y >= hero.y + hero.height, "Tools belong after the conversation hero");
    // The first screen holds the question and prompts only; the inbox and the tiles follow below the fold.
    const fold = await page.locator(".app-scroll").evaluate(el => el.getBoundingClientRect().bottom);
    const overview = page.getByRole("region", { name: "Überblick" });
    assert.ok((await overview.boundingBox()).y >= fold - 1, "The overview starts below the first screen");
    const handle = await page.getByRole("button", { name: "Überblick", exact: true }).boundingBox();
    const edge = width < 768 ? (await page.locator(".app-tabbar-glas").boundingBox()).y : fold;
    assert.ok(handle.y + handle.height <= edge + 1 && handle.height >= 44, "The handle to the overview stays in sight");
    const prompt = page.getByRole("button", { name: /^2 offene Pull Requests in beispiel/ });
    const row = await prompt.boundingBox();
    assert.ok(row.height >= 44 && row.x >= 0 && row.x + row.width <= width, "Prompts fit the screen and can be tapped");
    await prompt.click();
    assert.match(await page.getByRole("textbox", { name: "Frage an Lukas" }).inputValue(), /^Schau dir die offenen Pull Requests/);
    assert.equal(await prompt.isVisible(), false, "Prompts step back while something is written");
    assert.equal(sent, 0, "A prompt only fills the field");
    await page.getByRole("textbox", { name: "Frage an Lukas" }).fill("");
    await page.getByRole("button", { name: "Überblick", exact: true }).click();
    await page.waitForFunction(() => { const box = document.querySelector(".kachel--wartet").getBoundingClientRect(); return box.top >= 0 && box.top < innerHeight / 2; });
    await page.waitForFunction(() => getComputedStyle(document.querySelector(".personal-grid")).opacity === "1");
    await noOverflow(page, "Overview " + name);
    if (name === "desktop" || name === "mobil") await screenshot(page, "arbeitsraum-" + name);
    const question = page.getByRole("textbox", { name: "Frage an Lukas" });
    await question.fill("Ein Gedanke vom Dashboard");
    // The clip opens the file choice at once. File and text then wait in a new chat, nothing is sent.
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Datei anhängen (im Chat)", exact: true }).click()]);
    await chooser.setFiles({ name: "skizze.png", mimeType: "image/png", buffer: picture });
    await page.getByRole("textbox", { name: "Nachricht an Lukas" }).waitFor();
    await page.getByRole("button", { name: "skizze.png entfernen" }).waitFor();
    await page.waitForFunction(() => document.querySelector(".leiste-dateien img")?.naturalWidth === 1);
    assert.equal(sent, 0, "Choosing a file sends nothing");
    await noOverflow(page, "Draft with a picture " + name);
    assert.equal(await page.getByRole("textbox", { name: "Nachricht an Lukas" }).inputValue(), "Ein Gedanke vom Dashboard", "Attachment-entry draft survives the route change");
    const phone = width < 768, panel = page.getByRole("dialog", { name: "Gespräche" });
    if (phone) {
      await page.getByRole("button", { name: "Gespräche", exact: true }).click();
      await page.getByRole("searchbox", { name: "Gespräche suchen" }).waitFor();
      assert.equal(await page.locator(".chats-neu").evaluate(el => getComputedStyle(el).backgroundColor), "rgb(29, 30, 27)", "New chat uses the ink button, not legacy mint");
      await page.getByRole("searchbox", { name: "Gespräche suchen" }).fill("STUDIO");
      assert.equal(await page.locator(".chat-conversation-select").count(), 1, "Search should narrow the conversation list");
      const select = page.locator(".chat-conversation-select").filter({ hasText: "Ideen für das Studio" });
      await select.focus();
      await page.keyboard.press("Enter");
      await panel.waitFor({ state: "hidden" });
    } else {
      // One sidebar: the conversations stand there on every page, and ⌘K searches them.
      assert.equal(await page.locator(".app-sidebar .chat-conversation-select").count(), conversations.length, "The sidebar lists the conversations");
      assert.equal(await page.locator(".chat-conversation-list").count(), 1, "The conversations are listed once");
      await page.keyboard.press("Control+k");
      const search = page.getByRole("dialog").getByRole("combobox");
      await search.fill("STUDIO");
      const hit = page.getByRole("option").filter({ hasText: "Ideen für das Studio" });
      await hit.waitFor();
      assert.equal(await page.getByRole("option").filter({ hasText: conversations.find(c => !/studio/i.test(c.title)).title }).count(), 0, "Search should narrow the conversations");
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      const select = page.locator(".app-sidebar .chat-conversation-select").filter({ hasText: "Ideen für das Studio" });
      await select.focus();
      await page.keyboard.press("Enter");
    }
    const input = page.getByRole("textbox", { name: "Nachricht an Lukas" });
    await input.waitFor();
    assert.equal(await input.inputValue(), "", "Draft from another conversation is not copied into this thread");
    await page.getByText(messages[3].content, { exact: true }).waitFor();
    await noOverflow(page, "Chat " + name);
    const box = await input.boundingBox();
    assert.ok(box && box.y >= 0 && box.y + box.height < height, "Composer remains in the viewport");
    if (width < 768) {
      // The operator asked for the bottom navigation to stay: only the keyboard hides it.
      const tabs = await page.locator(".app-tabbar-glas").boundingBox();
      const composerBox = await page.locator(".chat-composer").boundingBox();
      const gap = tabs ? height - tabs.y - tabs.height : 0;
      assert.ok(gap >= 8 && gap <= 40 && tabs.x >= 8 && tabs.x + tabs.width <= width - 8, "Bottom navigation stays in a chat and floats above the edge");
      const drop = await page.locator(".app-tabbar-pille").boundingBox();
      const place = await page.locator('.app-tabbar [aria-current="page"]').boundingBox();
      assert.ok(Math.abs(drop.x - place.x) < 2 && Math.abs(drop.width - place.width) < 2 && place.height >= 44 && place.width >= 44, "The pill marks the open place and can be tapped");
      assert.ok(composerBox.y + composerBox.height <= tabs.y + 1, "Composer sits above the bottom navigation");
      assert.equal(await page.locator(".chat-voice-bar").count(), 0, "No separate voice bar");
      assert.equal(await page.locator(".app-mobile-header").isVisible(), false, "One header in a chat");
      const canvas = await page.locator(".chat-scroll").boundingBox();
      assert.ok(canvas.height > height * .58, "At least 58% of the viewport belongs to conversation, even with the navigation");
      assert.equal(await page.locator(".chat-composer").getByRole("button", { name: "Sprachchat starten" }).count(), 1);
      await page.getByRole("button", { name: "Werkzeuge" }).click();
      await page.getByRole("dialog").waitFor();
      if (name === "mobil") await screenshot(page, "chat-menue-mobil");
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await page.getByRole("button", { name: "Werkzeuge" }).and(page.locator(":focus")).waitFor();
      await page.evaluate(() => {
        Object.defineProperty(window.visualViewport, "offsetTop", { configurable:true, get:()=>64 });
        window.visualViewport.dispatchEvent(new Event("scroll"));
      });
      assert.equal(await page.locator(".app-shell").evaluate(el => getComputedStyle(el).top), "64px", "Shell follows Safari visual viewport panning");
      await page.evaluate(() => {
        Object.defineProperty(window.visualViewport, "offsetTop", { configurable:true, get:()=>0 });
        window.visualViewport.dispatchEvent(new Event("scroll"));
      });
      await page.setViewportSize({ width, height: 430 });
      await input.focus();
      const shortComposer = await page.locator(".chat-composer").boundingBox();
      assert.ok(shortComposer.y + shortComposer.height <= 430, "Composer stays visible in a keyboard-sized viewport");
      await page.setViewportSize({ width, height });
    }
    // Searching with Google: only the text the person sees leaves, and only after a tap.
    await input.fill("Wann öffnet der Beispielpark?");
    await page.getByTestId("button-attach").click();
    await page.getByRole("button", { name: /^Mit Google suchen/ }).click();
    const google = page.getByRole("dialog", { name: "Mit Google suchen" }), text = google.getByRole("textbox", { name: "Suchtext" });
    assert.equal(await text.inputValue(), "Wann öffnet der Beispielpark?");
    await text.fill("Passwort: hund123");
    await google.getByRole("alert").getByText(/Passwort oder Schlüssel/).waitFor();
    assert.equal(await google.getByRole("button", { name: "In Google öffnen" }).isDisabled(), true, "A password does not go to Google");
    await text.fill("Beispielpark Öffnungszeiten");
    const way = google.getByRole("link", { name: "In Google öffnen" });
    assert.deepEqual([await way.getAttribute("href"), await way.getAttribute("rel"), await way.getAttribute("target")], ["https://www.google.com/search?q=Beispielpark+%C3%96ffnungszeiten", "noopener noreferrer", "_blank"]);
    assert.equal(researched.length + outside.filter(url => !new URL(url).hostname.startsWith("fonts.")).length, 0, "Nothing goes out before a tap");
    if (name === "mobil") await screenshot(page, "google-" + name);
    await google.getByRole("button", { name: "Mit Google recherchieren" }).click();
    await google.getByRole("link", { name: "beispielpark.example" }).waitFor();
    assert.deepEqual(researched, [{ frage: "Beispielpark Öffnungszeiten", sprache: "de" }]);
    await noOverflow(page, "Google " + name);
    const pane = await google.boundingBox();
    assert.ok(pane.x >= 0 && pane.x + pane.width <= width && pane.y >= 0 && pane.y + pane.height <= height, "The window fits the screen");
    for (const button of await google.locator(".google-knoepfe > *").all()) assert.ok((await button.boundingBox()).height >= 44, "Can be tapped");
    if (name === "desktop" || name === "mobil") await screenshot(page, "google-antwort-" + name);
    assert.notEqual(await page.title(), "fremd", "Google's piece of a page runs nothing");
    await page.keyboard.press("Escape");
    await google.waitFor({ state: "hidden" });
    assert.equal(await page.getByText("Der Beispielpark öffnet täglich um neun Uhr.").count(), 0, "The answer does not enter the conversation");
    assert.equal(sent, 0, "Lukas gets nothing");
    await input.fill("");
    if (name === "desktop" || name === "mobil") await screenshot(page, "chat-" + name);
    assert.equal(await page.getByRole("button", { name: "Nachricht kopieren", exact: true }).count(), messages.length);
    const reduced = await page.locator(".chat-main").evaluate(el => getComputedStyle(el).animationName);
    if (name !== "desktop") assert.equal(reduced, "none", "Reduced motion must disable chat transitions");
    if (phone) {
      await page.getByRole("button", { name: "Gespräche", exact: true }).click();
      await panel.waitFor();
      assert.equal(await page.locator(".chats-blatt .chat-conversation-select").count(), conversations.length, "The search starts empty again");
    }
    if (name === "desktop" || name === "mobil") await screenshot(page, "chat-liste-" + name);
    if (phone) {
      await noOverflow(page, "Conversations " + name);
      const foot = await page.locator(".chats-fuss").boundingBox();
      assert.ok(foot.x >= 0 && foot.x + foot.width <= width && foot.y + foot.height <= height, "The settings stay in sight below the list");
    }
    await page.locator(phone ? ".chats-blatt" : ".app-sidebar").getByRole("button", { name: "Neuer Chat", exact: true }).click();
    await page.getByRole("heading", { name: "Was hast du vor?" }).waitFor();
    // A short phone shows two cards at a time; the next ones are one tap away.
    const today = page.getByRole("button", { name: "Was ist heute wichtig?", exact: false }), more = page.getByRole("button", { name: "Andere Vorschläge" });
    assert.equal(await page.locator(".idee").count(), name === "schmal" ? 2 : 3, "As many cards as fit");
    if (!await today.isVisible()) await more.click();
    await today.click();
    // A new chat begins with the large bar of the start page.
    const draft = page.getByRole("textbox", { name: "Frage an Lukas" });
    assert.equal(await draft.inputValue(), "Was ist heute wichtig?");
    assert.equal(sent, 0, "A suggestion must only fill the draft");
    await draft.fill("");
    const speak = page.getByRole("button", { name: "Mit Lukas sprechen", exact: true });
    await speak.click();
    const problem = page.locator(".home-voice-error");
    await problem.waitFor();
    assert.ok((await problem.innerText()).length > 0, "Voice permission errors remain visible next to the composer");
    assert.equal(await speak.count(), 1, "Voice can be retried after denied permission");
    await page.goto(origin + "/telefon");
    await page.getByRole("heading", { name: "Deine Kontakte" }).waitFor();
    if (phone) {
      const end = await page.locator(".app-scroll").evaluate(el => { el.scrollTo(0, el.scrollHeight); const last = [...el.querySelectorAll(".workspace-page > *")].at(-1); const y = last.getBoundingClientRect().bottom; el.scrollTo(0, 0); return y; });
      assert.ok(end <= (await page.locator(".app-tabbar-glas").boundingBox()).y, "The end of a long page can be scrolled above the floating bar");
    }
    const firstContact = await page.getByRole("heading", { name: "Max Muster", exact: true }).boundingBox();
    assert.ok(firstContact && firstContact.y < height - 70, "Erster Kontakt ohne langes Scrollen sichtbar");
    await noOverflow(page, "Telefon Kontakte " + name);
    if (name === "desktop" || name === "mobil") await screenshot(page, "telefon-kontakte-" + name);
    await page.getByRole("tab", { name: /Aufnahmen/ }).click();
    await page.getByRole("button", { name: /Aufnahme anhören/ }).waitFor();
    await noOverflow(page, "Telefon Aufnahmen " + name);
    if (name === "desktop" || name === "mobil") await screenshot(page, "telefon-aufnahmen-" + name);
    await page.getByRole("tab", { name: /Anrufe/ }).click();
    await page.getByRole("button", { name: "Live mithören", exact: true }).waitFor();
    await noOverflow(page, "Telefon Live " + name);
    if (name === "mobil") await screenshot(page, "telefon-live-" + name);
    await page.getByRole("tab", { name: /Kontakte/ }).click();
    await page.getByRole("button", { name: "Kontakt hinzufügen", exact: true }).click();
    await page.getByLabel("Telefonnummer", { exact: true }).fill("+491522222222");
    const phoneBox = await page.getByLabel("Telefonnummer", { exact: true }).boundingBox();
    assert.ok(phoneBox && phoneBox.height >= 39, "Telefonnummer bleibt auch mobil gut antippbar");
    await page.getByLabel("Kontaktname", { exact: true }).fill("Maria Muster");
    await page.getByLabel("Lukas darf diesen Kontakt anrufen", { exact: true }).check();
    await page.getByRole("dialog").getByLabel("Zustimmung zur Gesprächsaufzeichnung", { exact: false }).selectOption("email");
    await page.getByRole("dialog").getByLabel("Schriftliche Zustimmung zum Live-Mithören", { exact: false }).selectOption("homepage");
    if (name === "mobil") await screenshot(page, "telefon-kontakt-neu-" + name);
    await page.getByRole("button", { name: "Hinzufügen", exact: true }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.equal(newContact.name, "Maria Muster");
    assert.equal(newContact.aufnahmeZustimmung, true);
    assert.equal(newContact.aufnahmeQuelle, "email");
    assert.equal(newContact.darfAngerufenWerden, true);
    assert.equal(newContact.mithoerenZustimmung, true);
    assert.equal(newContact.mithoerenQuelle, "homepage");
    await page.goto(origin + "/mcp");
    await page.getByText("Kalender", { exact: true }).waitFor();
    await noOverflow(page, "Verbindungen " + name);
    if (name === "desktop" || name === "mobil") await screenshot(page, "verbindungen-" + name);
    await page.getByRole("button", { name: "Prüfen", exact: true }).click();
    assert.equal(await page.getByText("Kalender", { exact: true }).count(), 0);
    await page.getByText("Projektablage", { exact: true }).waitFor();
    await page.goto(origin + "/approvals");
    await page.getByText("email_send", { exact: true }).waitFor();
    await noOverflow(page, "Freigaben " + name);
    if (name === "desktop" || name === "mobil") await screenshot(page, "freigaben-" + name);
    await page.getByRole("button", { name: /^Verlauf/ }).click();
    await page.getByText("file_read", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Erlauben", exact: true }).count(), 0);
    if (width < 768) {
      await page.getByRole("button", { name: "Werkzeuge" }).click();
      await page.getByRole("searchbox", { name: "Bereiche suchen" }).fill("Verbindungen");
      await page.getByRole("dialog").getByRole("link", { name: "Verbindungen", exact: true }).click();
      await page.getByRole("heading", { name: "Verbindungen", exact: true }).waitFor();
      assert.equal(await page.getByRole("dialog").count(), 0);
    }
    console.log("OK — " + name + " (" + width + " px): layout, search, keyboard selection, draft handoff, suggestion.");
    await context.close();
  }
  assert.deepEqual(unexpected, [], "Unexpected API calls in the isolated UI check");
  assert.deepEqual(pageErrors, [], "Browser runtime errors");
} finally {
  await browser?.close();
  preview.kill("SIGTERM");
}
