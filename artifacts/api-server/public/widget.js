// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Public visitor chat. Example for an English website
 * <script src="https://lukas.example.org/widget.js" defer data-lang="en" data-voice="off"></script>
 * See /embed-demo.html for the supported attributes. The host can style
 * the .lukas-w container. Never include a key or employee credentials.
 */
(function () {
  "use strict";

  var script = document.currentScript;
  var ds = (script && script.dataset) || {};
  var API = (ds.api || (script ? new URL(script.src).origin : "")).replace(/\/+$/, "");

  // Page markup wins over browser preferences. Honor an explicit override
  // on multilingual sites. An unspecified language keeps the German default.
  var locale = [ds.lang, document.documentElement.lang, navigator.language].find(function (value) {
    return /^(en|de)(-|$)/i.test(value || "");
  });
  var isEnglish = /^en/i.test(locale || "");
  var lang = isEnglish ? "en" : "de";
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  var hasVoice = ds.voice === "agent" || ((ds.voice || "classic") === "classic" && !!SR);
  var words = {
    open: ["Open chat", "Chat öffnen"],
    close: ["Close", "Schließen"],
    hide: ["Hide chat", "Chat ausblenden"],
    input: ["Your message", "Deine Nachricht"],
    submit: ["Send", "Senden"],
    listen: ["Speak", "Sprechen"],
    stop: ["Stop microphone", "Mikrofon ausschalten"],
    source: ["Source code and licenses", "Quellcode und Lizenzen"],
    empty: ["No reply received. Please try again.", "Keine Antwort erhalten. Bitte versuche es erneut."],
    limit: ["Too many requests. Please wait a few minutes.", "Zu viele Anfragen. Bitte warte einige Minuten."],
    offline: ["Connection failed. Please try again later.", "Keine Verbindung. Bitte versuche es später erneut."],
    interrupted: ["The reply was interrupted and is incomplete.", "Die Antwort wurde unterbrochen und ist unvollständig."],
    connecting: ["Connecting…", "Verbindung wird aufgebaut …"],
    ready: ["Go ahead. Lukas is listening.", "Sprich einfach. Lukas hört zu."],
    recording: ["Listening… Finish speaking to send, or tap again to cancel.",
      "Ich höre zu. Die Nachricht wird nach dem Sprechen gesendet. Zum Abbrechen erneut tippen."],
    speaking: ["Lukas is speaking…", "Lukas spricht …"],
    tooLong: ["That was over 2,000 characters. Please send a shorter message.",
      "Die Nachricht hat mehr als 2.000 Zeichen. Bitte schicke einen kürzeren Text."],
    micError: ["Check microphone access or type your message.", "Prüfe den Mikrofonzugriff oder schreibe deine Nachricht."],
    timeout: ["Voice connection timed out. Please try again.", "Die Sprachverbindung dauert zu lange. Bitte erneut versuchen."],
    enableAudio: ["Allow sound in your browser to hear Lukas.", "Erlaube Ton im Browser, um Lukas zu hören."],
    voiceEnded: ["Voice session ended.", "Die Sprachverbindung wurde beendet."],
    reconnect: ["Reconnecting…", "Verbindung wird wiederhergestellt …"],
    voiceError: ["Voice connection failed. Please try again.", "Die Sprachverbindung ist fehlgeschlagen. Bitte erneut versuchen."],
    voiceLimit: ["The session limit has been reached. You can start a new one.",
      "Die Zeit für dieses Gespräch ist um. Du kannst ein neues starten."],
  };
  function tr(key) { return words[key][isEnglish ? 0 : 1]; }
  var owner = ds.owner;
  var greeting = isEnglish
    ? (owner ? "Hi, I’m Lukas. Ask me about " + owner + " and their projects." : "Hi, I’m Lukas. What would you like to ask?")
    : (owner ? "Hallo, ich bin Lukas. Frag mich nach " + owner + " oder den Projekten." : "Hallo, ich bin Lukas. Frag mich etwas.");
  if (hasVoice) greeting += isEnglish ? " Type or tap the microphone." : " Schreib mir oder tippe auf das Mikrofon.";

  var cfg = {
    theme: ds.theme === "light" ? "light" : "dark",
    accent: ds.accent || "#6d28d9",
    accent2: ds.accent2 || ds.accent || "#2563eb",
    bg: ds.bg || "",
    text: ds.text || "",
    radius: ds.radius || "20px",
    position: ds.position === "bottom-left" ? "left" : "right",
    width: ds.width || "380px",
    height: ds.height || "560px",
    font: ds.font || "system-ui,-apple-system,sans-serif",
    buttonIcon: ds.buttonIcon || "🤖",
    title: ds.title || "Lukas",
    subtitle: ds.subtitle || (isEnglish
      ? (owner ? "AI assistant for " + owner : "AI assistant")
      : (owner ? "KI-Assistent für " + owner : "KI-Assistent")),
    greeting: ds.greeting || greeting,
    placeholder: ds.placeholder || (isEnglish
      ? (owner ? "Ask about " + owner + "…" : "Ask a question…")
      : (owner ? "Frag mich nach " + owner + "…" : "Frag mich etwas…")),
    voice: hasVoice ? (ds.voice || "classic") : "off",
  };

  var themes = {
    dark: { bg: "#0c0c14", panel: "#15151f", text: "#eeeef4", muted: "#a8a8bb", border: "#26263a", bubble: "#1c1c2a" },
    light: { bg: "#ffffff", panel: "#f6f6f9", text: "#16161f", muted: "#59596e", border: "#e2e2ea", bubble: "#f0f0f4" },
  };
  var t = themes[cfg.theme];
  if (cfg.bg) t.bg = cfg.bg;
  if (cfg.text) t.text = cfg.text;

  // Keep the input at 16px or larger to avoid automatic zoom in mobile Safari.
  var css =
    ".lukas-w{--lukas-accent:" + cfg.accent + ";--lukas-accent-2:" + cfg.accent2 + ";--lukas-bg:" + t.bg +
    ";--lukas-panel-bg:" + t.panel + ";--lukas-text:" + t.text + ";--lukas-muted:" + t.muted +
    ";--lukas-border:" + t.border + ";--lukas-bubble:" + t.bubble + ";--lukas-radius:" + cfg.radius +
    ";--lukas-width:" + cfg.width + ";--lukas-height:" + cfg.height + ";--lukas-font:" + cfg.font + ";" +
    "position:fixed;bottom:max(20px,env(safe-area-inset-bottom));" +
    (cfg.position === "left" ? "left:max(20px,env(safe-area-inset-left));" : "right:max(20px,env(safe-area-inset-right));") +
    "z-index:2147483000;font-family:var(--lukas-font)}" +
    ".lukas-w *{box-sizing:border-box}" +
    ".lukas-w button:focus-visible,.lukas-source:focus-visible{outline:2px solid currentColor;outline-offset:2px}" +
    ".lukas-btn{width:60px;height:60px;border-radius:50%;border:none;cursor:pointer;background:linear-gradient(155deg,var(--lukas-accent),var(--lukas-accent-2));color:#fff;font-size:26px;box-shadow:0 10px 30px -6px rgba(0,0,0,.45),0 0 0 1px rgba(255,255,255,.08) inset;transition:transform .2s ease,box-shadow .2s ease}" +
    ".lukas-btn:hover{transform:scale(1.06);box-shadow:0 14px 36px -6px rgba(0,0,0,.5),0 0 0 1px rgba(255,255,255,.1) inset}" +
    ".lukas-btn:active{transform:scale(0.96)}" +
    ".lukas-btn.lukas-live{animation:lukas-pulse 1.2s infinite}" +
    ".lukas-panel{display:none;flex-direction:column;position:absolute;bottom:76px;" +
    (cfg.position === "left" ? "left:0;" : "right:0;") +
    "width:min(var(--lukas-width),calc(100vw - 32px));height:min(var(--lukas-height),calc(100vh - 120px));" +
    "background:var(--lukas-bg);color:var(--lukas-text);border:1px solid var(--lukas-border);border-radius:var(--lukas-radius);" +
    "overflow:hidden;box-shadow:0 24px 70px -16px rgba(0,0,0,.5),0 0 0 1px rgba(255,255,255,.04) inset}" +
    ".lukas-panel.open{display:flex}" +
    ".lukas-head{padding:14px 8px 14px 16px;background:var(--lukas-panel-bg);border-bottom:1px solid var(--lukas-border);display:flex;align-items:center;gap:10px;flex:none}" +
    ".lukas-head-info{flex:1;min-width:0}" +
    ".lukas-head b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px;display:block;line-height:1.3}" +
    ".lukas-head span{font-size:11.5px;color:var(--lukas-muted);display:block;line-height:1.3;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}" +
    ".lukas-dot{width:8px;height:8px;border-radius:50%;background:#22c55e;flex:none;box-shadow:0 0 0 3px rgba(34,197,94,.18)}" +
    ".lukas-close{flex:none;width:32px;height:32px;border-radius:50%;border:none;background:transparent;color:var(--lukas-muted);cursor:pointer;font-size:18px;line-height:1;display:flex;align-items:center;justify-content:center;transition:background .15s,color .15s}" +
    ".lukas-close:hover{background:var(--lukas-bubble);color:var(--lukas-text)}" +
    ".lukas-msgs{flex:1;min-height:0;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:16px;display:flex;flex-direction:column;gap:10px}" +
    ".lukas-m{max-width:85%;padding:10px 13px;border-radius:calc(var(--lukas-radius)*.65);font-size:14px;line-height:1.5;white-space:pre-wrap;word-break:break-word}" +
    ".lukas-m.u{align-self:flex-end;background:linear-gradient(155deg,var(--lukas-accent),var(--lukas-accent-2));color:#fff;border-bottom-right-radius:4px}" +
    ".lukas-m.a{align-self:flex-start;background:var(--lukas-bubble);border:1px solid var(--lukas-border);border-bottom-left-radius:4px}" +
    ".lukas-suggest{display:flex;max-height:30%;overflow-y:auto;flex-wrap:wrap;gap:6px;padding:0 16px 12px;flex:none}" +
    ".lukas-suggest:empty{display:none;padding:0}" +
    ".lukas-chip{border:1px solid var(--lukas-border);background:var(--lukas-bubble);color:var(--lukas-text);border-radius:999px;padding:7px 13px;font-size:12.5px;line-height:1.3;cursor:pointer;text-align:left;transition:border-color .15s,background .15s}" +
    ".lukas-chip:hover{border-color:var(--lukas-accent);background:var(--lukas-panel-bg)}" +
    ".lukas-status{font-size:11.5px;color:var(--lukas-muted);text-align:center;padding:0 12px 8px;flex:none}" +
    ".lukas-form{display:flex;align-items:center;gap:8px;padding:12px;padding-bottom:max(12px,env(safe-area-inset-bottom));border-top:1px solid var(--lukas-border);background:var(--lukas-panel-bg);flex:none}" +
    ".lukas-in{flex:1;min-width:0;background:var(--lukas-bg);border:1px solid var(--lukas-border);color:var(--lukas-text);border-radius:999px;padding:11px 15px;font-size:16px;outline:none;transition:border-color .15s}" +
    ".lukas-in:focus{border-color:var(--lukas-accent)}" +
    ".lukas-ic{width:40px;height:40px;flex:none;border-radius:50%;border:1px solid var(--lukas-border);background:var(--lukas-bubble);color:var(--lukas-text);cursor:pointer;font-size:16px;display:flex;align-items:center;justify-content:center;transition:background .15s,border-color .15s,transform .15s}" +
    ".lukas-ic:hover{border-color:var(--lukas-accent)}" +
    ".lukas-ic:active{transform:scale(0.94)}" +
    ".lukas-ic:disabled{opacity:.4;cursor:default;transform:none}" +
    ".lukas-ic.rec{background:#dc2626;border-color:#dc2626;color:#fff;animation:lukas-pulse 1s infinite}" +
    ".lukas-send{background:linear-gradient(155deg,var(--lukas-accent),var(--lukas-accent-2));border-color:transparent;color:#fff}" +
    "@keyframes lukas-pulse{50%{opacity:.55}}" +
    "@media (prefers-reduced-motion:reduce){.lukas-w *{animation:none!important;transition:none!important}}" +
    "@media (max-width:640px){" +
    ".lukas-panel{position:fixed;inset:0 0 auto;top:var(--lukas-top,0px);width:100%;height:100vh;height:var(--lukas-visible,100dvh);border-radius:0;border-width:0}" +
    ".lukas-w .lukas-source{padding-bottom:max(8px,env(safe-area-inset-bottom))!important}" +
    ".lukas-head{padding-top:max(14px,env(safe-area-inset-top))}" +
    ".lukas-close,.lukas-ic{width:44px;height:44px;font-size:20px}" +
    // The fixed panel overlay layer is later in the DOM than the floating button, so otherwise
    // paints over it – as long as the panel is open (now over the full area), it does not need the
    // button anyway, the own closing button in the header takes over.
    ".lukas-panel.open ~ .lukas-btn{display:none}" +
    "}";
  var style = document.createElement("style");
  style.textContent = css;
  document.head.appendChild(style);

  // ── DOM ───────────────────────────────────────────────────────────────
  var root = document.createElement("div");
  root.className = "lukas-w";
  root.lang = lang;
  root.innerHTML =
    '<div class="lukas-panel" role="dialog">' +
    '<div class="lukas-head"><div class="lukas-dot"></div>' +
    '<div class="lukas-head-info"><b></b><span></span></div>' +
    '<button type="button" class="lukas-close">✕</button></div>' +
    '<div class="lukas-msgs" role="log" aria-live="polite"></div>' +
    '<div class="lukas-suggest"></div>' +
    '<div class="lukas-status" role="status" style="display:none"></div>' +
    '<form class="lukas-form">' +
    '<input class="lukas-in" maxlength="2000" autocomplete="off">' +
    '<button type="button" class="lukas-ic lukas-mic">🎤</button>' +
    '<button type="submit" class="lukas-ic lukas-send">➤</button>' +
    '</form><a class="lukas-source" style="align-self:center;font-size:11px;color:var(--lukas-muted);padding:0 6px 6px" target="_blank" rel="noopener noreferrer"></a></div>' +
    '<button type="button" class="lukas-btn" aria-expanded="false"></button>';
  document.body.appendChild(root);

  root.querySelector(".lukas-source").textContent = tr("source");
  var sourceUrl = new URL(API + "/licenses.txt", document.baseURI);
  if (/^https?:$/.test(sourceUrl.protocol)) root.querySelector(".lukas-source").href = sourceUrl.href;
  root.querySelector(".lukas-head b").textContent = cfg.title;
  root.querySelector(".lukas-head span").textContent = cfg.subtitle;
  root.querySelector(".lukas-btn").textContent = cfg.buttonIcon;
  var panel = root.querySelector(".lukas-panel");
  var closeBtn = root.querySelector(".lukas-close");
  var msgs = root.querySelector(".lukas-msgs");
  var suggestBox = root.querySelector(".lukas-suggest");
  var statusBar = root.querySelector(".lukas-status");
  var form = root.querySelector(".lukas-form");
  var input = root.querySelector(".lukas-in");
  input.placeholder = cfg.placeholder;
  var micBtn = root.querySelector(".lukas-mic");
  var sendBtn = root.querySelector(".lukas-send");
  var mainBtn = root.querySelector(".lukas-btn");

  function nameControl(node, label) {
    node.title = label;
    node.setAttribute("aria-label", label);
  }
  function showMic(active) {
    micBtn.classList.toggle("rec", active);
    micBtn.setAttribute("aria-pressed", String(active));
    nameControl(micBtn, tr(active ? "stop" : "listen"));
  }
  panel.setAttribute("aria-label", cfg.title);
  nameControl(mainBtn, tr("open"));
  nameControl(closeBtn, tr("close"));
  nameControl(sendBtn, tr("submit"));
  input.setAttribute("aria-label", tr("input"));
  showMic(false);

  var history = [];
  var greeted = false;
  var busy = false;
  var voiceMode = false;

  // Replace starter questions with the current answer's suggested follow-up.
  var STARTER_QUESTIONS = isEnglish
    ? [
        "What can you do?",
        "What projects are there?",
        "What are you working on right now?",
        "Who built you?",
      ]
    : [
        "Was kannst du?",
        "Welche Projekte gibt es?",
        "Woran arbeitest du gerade?",
        "Wer hat dich gebaut?",
      ];

  function renderChips(questions) {
    suggestBox.innerHTML = "";
    (questions || []).forEach(function (q) {
      if (!q) return;
      var b = document.createElement("button");
      b.type = "button";
      b.className = "lukas-chip";
      b.textContent = q;
      b.addEventListener("click", function () {
        send(q);
      });
      suggestBox.appendChild(b);
    });
  }

  // Opening the panel never requests microphone access.
  var stopVoiceAgent = function () {};
  var viewport = window.visualViewport;
  function fit() {
    if (!viewport || !panel.classList.contains("open")) return;
    panel.style.setProperty("--lukas-top", viewport.offsetTop + "px");
    panel.style.setProperty("--lukas-visible", viewport.height + "px");
  }
  if (viewport) {
    viewport.addEventListener("resize", fit);
    viewport.addEventListener("scroll", fit);
  }
  function releaseVoice() {
    stopVoiceAgent();
    stopPlayback();
    clearSpeechCache();
  }
  function setOpen(open, focusInput) {
    panel.classList.toggle("open", open);
    mainBtn.setAttribute("aria-expanded", String(open));
    nameControl(mainBtn, tr(open ? "hide" : "open"));
    if (open) {
      fit();
      // A scripted preview must leave focus with the style picker.
      if (focusInput) input.focus({ preventScroll: true });
      if (!greeted) {
        greeted = true;
        addMsg("a", cfg.greeting);
        renderChips(STARTER_QUESTIONS);
      }
    } else {
      releaseVoice();
      mainBtn.focus({ preventScroll: true });
    }
  }

  window.addEventListener("pagehide", releaseVoice);
  root.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && panel.classList.contains("open")) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  });
  mainBtn.addEventListener("click", function (event) {
    setOpen(!panel.classList.contains("open"), event.isTrusted);
  });
  closeBtn.addEventListener("click", function () {
    setOpen(false);
  });

  function addMsg(role, text) {
    var el = document.createElement("div");
    el.className = "lukas-m " + (role === "user" ? "u" : "a");
    el.textContent = text;
    msgs.appendChild(el);
    msgs.scrollTop = msgs.scrollHeight;
    return el;
  }

  function setStatus(text) {
    statusBar.style.display = text ? "block" : "none";
    statusBar.textContent = text || "";
  }

  // Transcripts are for display only, and the existing filter hides mostly non-Latin ASR artifacts
  // in the German widget, and the voice model hears the audio independently.
  function isHallucinatedTranscript(text) {
    var letters = text.match(/\p{L}/gu);
    // Too short for a reliable statement — indicate when in doubt.
    if (!letters || letters.length < 3) return false;
    var latin = text.match(/\p{Script=Latin}/gu);
    return (latin ? latin.length : 0) / letters.length < 0.5;
  }

  // Keep the text out of URLs and access logs. Fetch one sentence at a time
  // and revoke each object URL after playback or cancellation.
  // Private to this open widget instance. No storage, service worker or cross-tab sharing.
  var speechCache = new Map();
  function clearSpeechCache() {
    speechCache.forEach(function (item) { window.clearTimeout(item.timer); });
    speechCache.clear();
  }
  function rememberSpeech(key, blob) {
    if (!blob.size || blob.size > 256000 || blob.type !== "audio/mpeg" || speechCache.size >= 8 ||
        speechCache.has(key)) return;
    var timer = window.setTimeout(function () { speechCache.delete(key); }, 60000);
    speechCache.set(key, { blob: blob, timer: timer });
  }
  var audioQueue = [];
  var currentClip = null;
  function release(clip) {
    if (!clip || currentClip !== clip) return;
    currentClip = null;
    if (clip.audio) {
      clip.audio.onended = clip.audio.onerror = null;
      clip.audio.pause();
      clip.audio.removeAttribute("src");
    }
    if (clip.url) URL.revokeObjectURL(clip.url);
    clip.controller.abort();
  }
  function stopPlayback() {
    voiceMode = false;
    audioQueue = [];
    release(currentClip);
  }
  function playNext() {
    if (!voiceMode || currentClip || audioQueue.length === 0) return;
    var clip = { controller: new AbortController() };
    currentClip = clip;
    function finish(failed) {
      if (currentClip !== clip) return;
      release(clip);
      if (failed) {
        stopPlayback();
        setStatus(tr("enableAudio"));
      } else {
        playNext();
      }
    }
    var sentence = audioQueue.shift();
    var key = JSON.stringify([API, lang, sentence]);
    var cached = speechCache.get(key);
    var audio = cached ? Promise.resolve(cached.blob) : fetch(API + "/api/public/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept-Language": lang },
      credentials: "omit", redirect: "error", cache: "no-store", referrerPolicy: "strict-origin",
      signal: clip.controller.signal,
      body: JSON.stringify({ text: sentence }),
    }).then(function (res) {
      if (!res.ok) throw new Error("tts " + res.status);
      return res.blob();
    });
    audio.then(function (blob) {
      if (currentClip !== clip) return;
      clip.url = URL.createObjectURL(blob);
      clip.audio = new Audio(clip.url);
      clip.audio.onended = function () {
        if (currentClip === clip && !cached) rememberSpeech(key, blob);
        finish(false);
      };
      clip.audio.onerror = function () { finish(true); };
      return clip.audio.play();
    }).catch(function () { finish(true); });
  }

  function speak(sentence) {
    if (!voiceMode || !sentence.trim()) return;
    audioQueue.push(sentence.trim());
    playNext();
  }

  // Only successful exchanges become conversation history. The server
  // can finish a reply before its optional suggestion has arrived.
  var chatTurn = 0;
  function working(active) {
    busy = active;
    sendBtn.disabled = active;
    if (cfg.voice === "classic") micBtn.disabled = active;
  }
  function send(text, spokenInput) {
    if (busy || !text.trim()) return;
    if (cfg.voice === "classic") stopVoiceAgent();
    stopPlayback();
    if (cfg.voice !== "agent") setStatus("");
    voiceMode = spokenInput === true;
    var turn = ++chatTurn;
    working(true);
    renderChips(null);
    addMsg("user", text);
    var message = { role: "user", content: text };
    var el = addMsg("a", "…");
    var full = "";
    var spoken = 0;
    var committed = false;
    var requiresCompletion = false;
    var failure = "offline";

    function finishAnswer() {
      if (committed || !full.trim() || turn !== chatTurn) return;
      committed = true;
      if (spoken < full.length) speak(full.slice(spoken));
      history.push(message, { role: "assistant", content: full });
      if (history.length > 20) history = history.slice(-20);
      working(false);
    }
    function consume(line) {
      if (turn !== chatTurn || line.indexOf("data:") !== 0) return;
      var p = JSON.parse(line.slice(5).trim());
      if (p.error) throw new Error("chat stream");
      if (p.requiresCompletion === true) requiresCompletion = true;
      if (committed) {
        if (typeof p.suggestion === "string" && p.suggestion) renderChips([p.suggestion]);
        return;
      }
      if (typeof p.content === "string" && p.content) {
        full += p.content;
        el.textContent = full;
        msgs.scrollTop = msgs.scrollHeight;
        var rest = full.slice(spoken);
        var m = rest.match(/^[\s\S]*?[.!?…](\s|$)/);
        if (m) {
          speak(m[0]);
          spoken += m[0].length;
        }
      }
      if (p.answerComplete === true || p.done === true) finishAnswer();
    }

    fetch(API + "/api/public/chat", {
      method: "POST", headers: { "Content-Type": "application/json", "Accept-Language": lang },
      credentials: "omit", redirect: "error", cache: "no-store", referrerPolicy: "strict-origin",
      body: JSON.stringify({ messages: history.concat(message),
        suggestions: ds.suggestions === "off" ? false : undefined }),
    })
      .then(function (res) {
        if (res.status === 429) failure = "limit";
        if (!res.ok || !res.body) throw new Error("chat " + res.status);
        var reader = res.body.getReader();
        var dec = new TextDecoder();
        var buf = "";
        function pump() {
          return reader.read().then(function (r) {
            buf += dec.decode(r.value, { stream: !r.done });
            var lines = buf.split("\n");
            buf = lines.pop();
            lines.forEach(consume);
            if (!r.done) return pump();
            if (buf.trim()) consume(buf);
          });
        }
        return pump().catch(function (error) {
          reader.cancel().catch(function () {});
          throw error;
        });
      })
      .then(function () {
        if (turn !== chatTurn || committed) return;
        // Older servers ended replies with EOF. New servers explicitly
        // announce framing, so a premature EOF is never a completed turn.
        if (requiresCompletion) throw new Error("Incomplete chat stream");
        if (full.trim()) finishAnswer();
        else el.textContent = tr("empty");
      })
      .catch(function () {
        if (turn !== chatTurn || committed) return;
        stopPlayback();
        el.textContent = full.trim() ? full + "\n\n" + tr("interrupted") : tr(failure);
      })
      .finally(function () {
        if (turn === chatTurn) working(false);
      });
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    if (busy || !input.value.trim()) return;
    var v = input.value;
    if (cfg.voice === "classic") stopVoiceAgent();
    input.value = "";
    send(v);
  });

  // A live conversation and classic dictation have separate lifecycles.
  if (cfg.voice === "off") {
    micBtn.style.display = "none";
  } else if (cfg.voice === "agent") {

    // GPT Live: SDP via Lukas; API keys remain on the server.
    var activeAgent = null;
    var SESSION_MAX_MS = 3 * 60 * 1000;
    function closeRemoteSession(session) {
      if (!session || !session.sessionId || !session.closeToken) return;
      fetch(API + "/api/public/live-session/" + encodeURIComponent(session.sessionId) + "/close", {
        method: "POST", headers: { "Content-Type": "application/json", "Accept-Language": lang },
        body: JSON.stringify({ closeToken: session.closeToken }), keepalive: true,
        credentials: "omit", redirect: "error", referrerPolicy: "strict-origin",
      }).catch(function () {});
    }
    function stopAgent(agent) {
      agent = agent || activeAgent;
      if (!agent || agent.stopped) return;
      agent.stopped = true;
      if (activeAgent === agent) {
        activeAgent = null; showMic(false);
        mainBtn.classList.remove("lukas-live"); setStatus("");
      }
      if (agent.timer) window.clearTimeout(agent.timer);
      window.clearTimeout(agent.speechTimer);
      if (agent.connectTimer) window.clearTimeout(agent.connectTimer);
      if (agent.disconnectTimer) window.clearTimeout(agent.disconnectTimer);
      if (agent.dc) {
        try {
          if (agent.started && agent.dc.readyState === "open") agent.dc.send(JSON.stringify({ type: "session.close" }));
          agent.dc.close();
        } catch (e) {}
      }
      if (agent.pc) { try { agent.pc.close(); } catch (e) {} }
      if (agent.mic) agent.mic.getTracks().forEach(function (track) { track.stop(); });
      if (agent.audio) {
        try { agent.audio.pause(); } catch (e) {}
        agent.audio.srcObject = null; agent.audio.remove();
      }
      closeRemoteSession(agent.session);
    }
    stopVoiceAgent = function () { stopAgent(activeAgent); };
    function markAgentReady(agent) {
      if (agent.stopped || !agent.started || agent.pc.connectionState !== "connected") return;
      if (agent.connectTimer) window.clearTimeout(agent.connectTimer);
      if (agent.disconnectTimer) window.clearTimeout(agent.disconnectTimer);
      agent.disconnectTimer = null;
      setStatus(tr("ready")); mainBtn.classList.add("lukas-live");
    }
    function showLiveTranscript(agent, evt) {
      var role = evt.type === "session.input_transcript.delta" ? "user" : "assistant";
      if (typeof evt.delta !== "string" || !evt.delta) return;
      if (typeof evt.event_id === "string") {
        if (agent.eventIds.has(evt.event_id)) return;
        agent.eventIds.add(evt.event_id);
        if (agent.eventIds.size > 512) agent.eventIds.delete(agent.eventIds.values().next().value);
      }
      window.clearTimeout(agent.speechTimer);
      if (role === "assistant") {
        setStatus(tr("speaking"));
        agent.speechTimer = window.setTimeout(function () {
          if (!agent.stopped) setStatus(tr("ready"));
        }, 1100);
      } else {
        setStatus(tr("ready"));
      }
      var start = typeof evt.start_ms === "number" ? evt.start_ms : null;
      var end = typeof evt.end_ms === "number" ? evt.end_ms : start;
      var segment = agent.transcripts[role];
      if (!segment || (start !== null && segment.end !== null &&
          (start < segment.start || start - segment.end > 750))) {
        segment = { text: "", element: null, start: start, end: end };
        agent.transcripts[role] = segment;
      }
      segment.text += evt.delta; segment.end = end;
      var hidden = role === "user" && isHallucinatedTranscript(segment.text);
      if (!segment.element && !hidden) segment.element = addMsg(role, "");
      if (segment.element) {
        segment.element.textContent = segment.text;
        segment.element.style.display = hidden ? "none" : "";
        msgs.scrollTop = msgs.scrollHeight;
      }
    }
    micBtn.addEventListener("click", function () {
      if (activeAgent) return stopAgent(activeAgent);
      var agent = {
        stopped: false, started: false, pc: null, dc: null, mic: null, audio: null, session: null,
        timer: null, connectTimer: null, disconnectTimer: null, transcripts: {}, eventIds: new Set(),
      };
      activeAgent = agent; showMic(true); setStatus(tr("connecting"));
      agent.connectTimer = window.setTimeout(function () {
        if (activeAgent !== agent || agent.stopped) return;
        stopAgent(agent); addMsg("a", tr("timeout"));
      }, 30000);
      var micPromise = navigator.mediaDevices && navigator.mediaDevices.getUserMedia
        ? navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
        : Promise.reject(new Error("Microphone unavailable"));
      micPromise.then(function (stream) {
        if (agent.stopped) { stream.getTracks().forEach(function (track) { track.stop(); }); return; }
        agent.mic = stream; agent.pc = new RTCPeerConnection();
        agent.audio = document.createElement("audio"); agent.audio.autoplay = true;
        agent.audio.setAttribute("playsinline", ""); agent.audio.style.display = "none";
        document.body.appendChild(agent.audio);
        agent.pc.ontrack = function (event) {
          if (agent.stopped) return;
          agent.audio.srcObject = event.streams[0] || new MediaStream([event.track]);
          agent.audio.play().catch(function () {
            if (!agent.stopped) setStatus(tr("enableAudio"));
          });
        };
        agent.pc.onconnectionstatechange = function () {
          if (agent.stopped) return;
          if (agent.pc.connectionState === "connected") markAgentReady(agent);
          else if (agent.pc.connectionState === "failed" || agent.pc.connectionState === "closed") {
            stopAgent(agent); addMsg("a", tr("voiceEnded"));
          } else if (agent.pc.connectionState === "disconnected" && !agent.disconnectTimer) {
            setStatus(tr("reconnect"));
            agent.disconnectTimer = window.setTimeout(function () { stopAgent(agent); }, 10000);
          }
        };
        stream.getAudioTracks().forEach(function (track) { agent.pc.addTrack(track, stream); });
        agent.dc = agent.pc.createDataChannel("oai-events");
        agent.dc.addEventListener("message", function (event) {
          if (agent.stopped) return;
          var evt; try { evt = JSON.parse(event.data); } catch (e) { return; }
          if (!evt || typeof evt.type !== "string") return;
          if (evt.type === "session.started") { agent.started = true; markAgentReady(agent); }
          else if (evt.type === "session.input_transcript.delta" || evt.type === "session.output_transcript.delta") showLiveTranscript(agent, evt);
          else if (evt.type === "session.closed") stopAgent(agent);
          else if (evt.type === "error") {
            stopAgent(agent); addMsg("a", tr("voiceError"));
          }
        });
        agent.dc.addEventListener("close", function () { stopAgent(agent); });
        agent.dc.addEventListener("error", function () {
          stopAgent(agent); addMsg("a", tr("voiceError"));
        });
        return agent.pc.createOffer().then(function (offer) {
          if (agent.stopped) return null;
          return agent.pc.setLocalDescription(offer).then(function () { return offer; });
        }).then(function (offer) {
          if (!offer || agent.stopped) return null;
          return fetch(API + "/api/public/live-session", {
            method: "POST", headers: { "Content-Type": "application/json", "Accept-Language": lang },
            credentials: "omit", redirect: "error", referrerPolicy: "strict-origin", body: JSON.stringify({ sdp: offer.sdp }),
          }).then(function (response) {
            if (!response.ok) throw new Error("Session failed (" + response.status + ")");
            return response.json();
          });
        }).then(function (session) {
          if (!session) return;
          agent.session = session;
          if (agent.stopped) { closeRemoteSession(session); return; }
          if (typeof session.sdp !== "string" || !session.sessionId || !session.closeToken) throw new Error("Invalid session response");
          agent.timer = window.setTimeout(function () {
            stopAgent(agent); addMsg("a", tr("voiceLimit"));
          }, SESSION_MAX_MS);
          return agent.pc.setRemoteDescription({ type: "answer", sdp: session.sdp });
        });
      }).catch(function (err) {
        if (agent.stopped) return;
        stopAgent(agent);
        addMsg("a", tr(err && (err.name === "NotAllowedError" || err.name === "NotFoundError") ? "micError" : "voiceError"));
      });
    });
  } else {
    // One recognizer per attempt. Browsers can deliver callbacks after
    // abort() or after a new capture has already started.
    var recognition = null;
    var draft = "";
    function forget(rec, restoreDraft) {
      if (recognition !== rec) return;
      recognition = null;
      if (restoreDraft) input.value = draft;
      draft = "";
      showMic(false);
      setStatus("");
    }
    function cancelDictation(restoreDraft) {
      var rec = recognition;
      if (!rec) return;
      forget(rec, restoreDraft);
      try { if (typeof rec.abort === "function") rec.abort(); else rec.stop(); } catch (_) {}
    }
    stopVoiceAgent = function () { cancelDictation(true); };
    input.addEventListener("input", function () { cancelDictation(false); });

    micBtn.addEventListener("click", function () {
      if (recognition) return cancelDictation(true);
      if (busy) return;
      stopPlayback();
      draft = input.value;
      var rec;
      try {
        rec = new SR();
        recognition = rec;
        rec.lang = isEnglish ? "en-US" : "de-DE";
        rec.interimResults = true;
        rec.onresult = function (event) {
          if (rec !== recognition || !event.results.length) return;
          var words = [];
          for (var i = 0; i < event.results.length; i++) words.push(event.results[i][0].transcript);
          input.value = words.join("");
          if (!event.results[event.results.length - 1].isFinal) return;
          var text = input.value;
          forget(rec, true);
          try { rec.stop(); } catch (_) {}
          if (!text.trim()) return;
          if (text.length > 2000) return setStatus(tr("tooLong"));
          send(text, true);
        };
        rec.onend = function () { forget(rec, true); };
        rec.onerror = function () {
          if (rec !== recognition) return;
          forget(rec, true);
          setStatus(tr("micError"));
        };
        showMic(true);
        setStatus(tr("recording"));
        rec.start();
      } catch (_) {
        cancelDictation(true);
        setStatus(tr("micError"));
      }
    });
  }
})();
