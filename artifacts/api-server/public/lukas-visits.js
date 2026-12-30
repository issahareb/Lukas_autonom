// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Counts visits for a website that is connected in the Lukas dashboard (System → Websites).
 *
 *   <script src="https://YOUR-LUKAS/lukas-visits.js" data-site="KEY" async></script>
 *
 * Nothing is counted or stored before the visitor agrees. data-consent="ask" (default) shows a
 * small question. data-consent="own" leaves the question to the website's own consent banner, which
 * then calls lukasVisits.start() and, when the visitor changes their mind, lukasVisits.stop().
 * Typed text, query strings and names are never read. Do Not Track and Global Privacy Control win.
 */
(() => {
  "use strict";
  const script = document.currentScript;
  const site = script && script.dataset.site;
  if (!site || window.lukasVisits) return;
  const endpoint = new URL("/api/public/website-events", script.src).href;
  const ownConsent = script.dataset.consent === "own";
  const optedOut = () => navigator.doNotTrack === "1" || navigator.globalPrivacyControl === true || navigator.webdriver === true;
  const DECISION = "lukas-visits", VISIT = "lukas-visit", PAUSE = 30 * 60000;

  const saved = (store, name) => { try { return store().getItem(name); } catch { return null; } };
  const save = (store, name, value) => {
    try { value === null ? store().removeItem(name) : store().setItem(name, value); } catch { /* Private mode. The visit then ends with the page. */ }
  };
  const forever = () => localStorage, tab = () => sessionStorage;
  const uuid = () => {
    if (crypto.randomUUID) return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = b[6] & 15 | 64; b[8] = b[8] & 63 | 128;
    const hex = Array.from(b, n => n.toString(16).padStart(2, "0")).join("");
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
  };
  const word = text => String(text).replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 160);
  const percent = value => Math.round(Math.min(100, Math.max(0, value || 0)));

  let stopCounting = null;

  function count() {
    const listeners = [];
    const on = (target, name, run, capture = false) => {
      target.addEventListener(name, run, { capture, passive: true });
      listeners.push(() => target.removeEventListener(name, run, capture));
    };
    let alive = true, busy = false, refused = 0, queue = [];
    let session, page, path, order, seconds, maxDepth, milestone, seen, times;
    let last = Date.now(), tickAt = last, scrollTimer;

    const ignored = el => !!el.closest("[data-track-ignore],[contenteditable],#lukas-widget,#lukas-panel,.lukas-w,.lukas-widget,.lw-root,.lukas-root");
    const section = el => {
      const box = el && el.closest("[data-track-section],section,header,footer,article");
      if (!box) return "page";
      return word(box.getAttribute("data-track-section") || box.id || box.tagName.toLowerCase() + "-" + Array.from(document.querySelectorAll(box.tagName)).indexOf(box));
    };
    const current = () => section(document.elementFromPoint(innerWidth / 2, innerHeight * 0.45));
    const height = () => Math.max(innerHeight, document.documentElement.scrollHeight, 1);
    const depth = () => percent((scrollY + innerHeight) / height() * 100);
    const target = el => {
      const name = node => node.getAttribute("data-track-id") || node.id;
      const id = name(el);
      if (!id) return word(el.tagName.toLowerCase() + "-" + Array.from(document.querySelectorAll("a,button,[role=button],summary,form,video")).indexOf(el));
      const same = Array.from(document.querySelectorAll("[data-track-id],[id]")).filter(node => name(node) === id);
      return word(same.length > 1 ? id + "-" + same.indexOf(el) : id);
    };
    const destination = el => {
      const href = el.getAttribute("href");
      if (!href) return "";
      try {
        const url = new URL(href, location.href);
        if (url.protocol === "mailto:" || url.protocol === "tel:") return url.protocol;
        if (url.protocol !== "https:" && url.protocol !== "http:") return "";
        return (url.origin + url.pathname.replace(/[^a-zA-Z0-9_./%~-]/g, "-")).slice(0, 240);
      } catch { return ""; }
    };

    const emit = (event, data = {}) => {
      if (!alive) return;
      queue.push({ id: uuid(), event, at: Date.now(), data: { ...data, order: order++ } });
      if (queue.length > 200) queue.shift();
    };
    async function flush(closing = false) {
      if (!alive || !queue.length || (busy && !closing)) return;
      const events = queue.splice(0, 40), visit = session;
      const body = JSON.stringify({ version: 1, key: site, session, page, path, events });
      busy = true;
      try {
        const answer = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "text/plain" }, body, keepalive: true, credentials: "omit", cache: "no-store" });
        if (answer.ok) refused = 0;
        else if (answer.status === 429 || answer.status >= 500) throw Error();
        // This website is not connected (any more), or its events are not accepted: sending them again changes nothing.
        else if (answer.status === 403 || ++refused >= 3) finish(true);
      } catch {
        if (alive && session === visit) queue = [...events, ...queue].slice(-200);
      } finally { busy = false; }
    }
    const checkpoint = () => {
      emit("engagement", { seconds, depth: maxDepth, currentDepth: depth(), section: current() });
      for (const [name, time] of times) emit("section_time", { section: name, seconds: time });
      times.clear();
    };
    const leave = () => { checkpoint(); emit("page_exit", { seconds, depth: maxDepth, currentDepth: depth(), section: current() }); void flush(true); };
    const cleanPath = () => {
      let path = location.pathname;
      try { path = decodeURIComponent(path); } catch { /* A broken address stays as it is. */ }
      return path.replace(/[äöüÄÖÜß]/g, c => ({ ä: "ae", ö: "oe", ü: "ue", Ä: "Ae", Ö: "Oe", Ü: "Ue", ß: "ss" })[c])
        .normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9_/-]/g, "-").slice(0, 200) || "/";
    };
    const open = (inside = false) => {
      page = uuid(); path = cleanPath(); order = 0; seconds = 0; maxDepth = 0; milestone = 0; seen = new Set(); times = new Map();
      let referrer = "";
      // Moving on within the website is not a new source.
      try { const host = new URL(document.referrer).hostname; referrer = inside || host === location.hostname ? "" : host.slice(0, 200); } catch { /* No source. */ }
      emit("page_view", { referrer, device: innerWidth < 768 ? "mobile" : innerWidth < 1024 ? "tablet" : "desktop", width: innerWidth, height: innerHeight });
    };
    const remember = () => save(tab, VISIT, JSON.stringify({ id: session, at: Date.now() }));
    const newVisit = () => { session = uuid(); remember(); };
    const touch = () => {
      if (Date.now() - last > PAUSE) { queue = []; newVisit(); open(); }
      last = Date.now(); remember();
    };

    try { const visit = JSON.parse(saved(tab, VISIT)); if (Date.now() - visit.at < PAUSE && /^[0-9a-f-]{36}$/.test(visit.id)) session = visit.id; } catch { /* A new visit. */ }
    if (session) remember(); else newVisit();

    for (const name of ["pointerdown", "keydown", "touchstart"]) on(document, name, touch);
    on(window, "scroll", () => {
      touch(); clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => { emit("scroll_stop", { section: current(), depth: depth(), maxDepth, scrollY: Math.max(0, Math.round(scrollY)) }); void flush(); }, 900);
    });
    on(document, "click", event => {
      const el = event.target instanceof Element && event.target.closest("a,button,[role=button],summary");
      if (!el || ignored(el)) return;
      emit("click", { section: section(el), target: target(el), destination: destination(el), x: percent(event.clientX / innerWidth * 100), y: percent((event.clientY + scrollY) / height() * 100) });
      void flush(true);
    });
    const forms = new Map();
    const formEvent = kind => event => {
      const el = event.target, form = el instanceof HTMLFormElement ? el : el && el.form;
      if (!form || ignored(form) || ignored(el)) return;
      let known = forms.get(form);
      if (!known) { known = { id: uuid(), field: "", sent: false }; forms.set(form, known); emit("form_start", { form: known.id, target: target(form) }); }
      const field = el === form ? known.field : word(el.name || el.id || "");
      if (kind === "form_field" && known.field === field) return;
      known.field = field;
      emit(kind, { form: known.id, target: target(form), field });
      void flush(kind === "form_attempt");
    };
    on(document, "input", formEvent("form_field"), true);
    on(document, "change", formEvent("form_field"), true);
    on(document, "invalid", formEvent("form_invalid"), true);
    on(document, "submit", formEvent("form_attempt"), true);
    on(window, "lukas-form-result", event => {
      const { form, ok } = event.detail || {}, known = forms.get(form);
      if (!known || known.sent) return;
      known.sent = ok === true;
      emit(ok === true ? "form_success" : "form_error", { form: known.id, target: target(form), field: known.field });
      void flush(true);
    });
    for (const name of ["play", "pause", "ended"]) on(document, name, event => {
      const el = event.target;
      if (!(el instanceof HTMLVideoElement) || ignored(el)) return;
      emit("video_" + name, { target: target(el), section: section(el), seconds: Math.round(el.currentTime), muted: el.muted ? 1 : 0 });
      void flush();
    }, true);

    // Websites that change pages without loading them again.
    const moved = () => { if (cleanPath() === path) return; leave(); open(true); void flush(true); };
    const { pushState, replaceState } = history;
    for (const [name, original] of [["pushState", pushState], ["replaceState", replaceState]])
      history[name] = function (...args) { const result = original.apply(this, args); setTimeout(() => { if (alive) moved(); }); return result; };
    on(window, "popstate", () => setTimeout(() => { if (alive) moved(); }));

    open(); void flush();
    const active = () => document.visibilityState === "visible" && document.hasFocus() && Date.now() - last < 30000;
    const tick = setInterval(() => {
      const now = Date.now(), delta = Math.min(2, (now - tickAt) / 1000);
      tickAt = now;
      if (!active()) return;
      seconds += delta;
      const name = current();
      times.set(name, (times.get(name) || 0) + delta);
      if (!seen.has(name)) { seen.add(name); emit("section_view", { section: name }); }
      maxDepth = Math.max(maxDepth, depth());
      while (milestone + 5 <= maxDepth) { milestone += 5; emit("scroll_depth", { depth: milestone, section: name }); }
    }, 1000);
    const send = setInterval(() => { if (active()) { checkpoint(); void flush(); } }, 5000);
    on(document, "visibilitychange", () => { if (document.visibilityState === "hidden") { checkpoint(); void flush(true); } });
    on(window, "pagehide", leave);

    function finish(discard = false) {
      if (!alive) return;
      if (!discard) leave();
      alive = false; queue = [];
      clearInterval(tick); clearInterval(send); clearTimeout(scrollTimer);
      for (const remove of listeners) remove();
      // Another script may have wrapped these after us. Then ours stays and does nothing.
      stopCounting = null;
    }
    return finish;
  }

  function start() {
    if (stopCounting || optedOut()) return;
    save(forever, DECISION, "yes");
    stopCounting = count();
  }
  /** The visitor said no or changed their mind: nothing more is sent, and the visit number goes. */
  function stop() {
    save(forever, DECISION, "no");
    save(tab, VISIT, null);
    if (stopCounting) stopCounting(true);
  }

  const texts = {
    de: ["Darf diese Website mitzählen, welche Seiten, Klicks und Formulare genutzt werden? Das hilft, sie zu verbessern. Was du eintippst, wird nie erfasst.", "Ablehnen", "Erlauben", "Besuche zählen"],
    en: ["May this website count which pages, clicks and forms are used? It helps to improve them. What you type is never recorded.", "Decline", "Allow", "Count visits"],
  };
  let question = null;
  function ask() {
    if (question || optedOut()) return;
    const [text, no, yes, label] = texts[/^de\b/i.test(document.documentElement.lang || navigator.language) ? "de" : "en"];
    question = document.createElement("div");
    question.setAttribute("role", "region");
    question.setAttribute("aria-label", label);
    question.setAttribute("data-track-ignore", "");
    question.style.cssText = "position:fixed;z-index:2147483000;left:max(16px,env(safe-area-inset-left));bottom:max(16px,env(safe-area-inset-bottom));box-sizing:border-box;width:min(380px,calc(100vw - 32px));padding:18px;border-radius:18px;background:#fff;color:#1d1e1b;border:1px solid #dcddd3;box-shadow:0 12px 36px rgba(0,0,0,.16);font:15px/1.5 system-ui,-apple-system,sans-serif;text-align:left";
    const line = document.createElement("p");
    line.textContent = text;
    line.style.cssText = "margin:0 0 14px;color:inherit;font:inherit";
    const row = document.createElement("div");
    row.style.cssText = "display:flex;gap:10px";
    // Saying no is exactly as easy as saying yes.
    for (const [name, decide] of [[no, stop], [yes, start]]) {
      const button = document.createElement("button");
      button.type = "button"; button.textContent = name;
      button.style.cssText = "flex:1;min-height:44px;padding:0 14px;border-radius:12px;border:1px solid #1d1e1b;background:#fff;color:#1d1e1b;font:600 15px/1 system-ui,-apple-system,sans-serif;cursor:pointer";
      button.addEventListener("click", () => { question.remove(); question = null; decide(); });
      row.append(button);
    }
    question.append(line, row);
    document.body.append(question);
  }

  window.lukasVisits = {
    start, stop, ask,
    /** Call this when the website's own server confirmed or refused a form. */
    formResult: (form, ok) => window.dispatchEvent(new CustomEvent("lukas-form-result", { detail: { form, ok: ok === true } })),
  };
  // <a data-lukas-visits href="#">Change my choice</a> opens the question again.
  document.addEventListener("click", event => {
    if (event.target instanceof Element && event.target.closest("[data-lukas-visits]")) { event.preventDefault(); ask(); }
  });

  const begin = () => {
    const decision = saved(forever, DECISION);
    if (ownConsent) return;
    if (decision === "yes") start();
    else if (decision !== "no") ask();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", begin); else begin();
})();
