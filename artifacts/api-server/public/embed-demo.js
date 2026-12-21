// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Installer preview. Only known color, language and theme values enter the
// sandbox. Changing live options never changes permissions inside the example.
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const preferred = new URL(location.href).searchParams.get("lang");
  let lang = /^de(?:-|$)/i.test(preferred || navigator.language) ? "de" : "en";
  const labels = {
    title: ["Website chat", "Chat für deine Website"],
    intro: ["Try the chat with local sample answers. The preview uses no model or microphone.",
      "Probiere den Chat mit lokalen Beispielantworten aus. Modell und Mikrofon bleiben aus."],
    preview: ["Local preview", "Lokale Vorschau"],
    restart: ["Start over", "Neu starten"],
    look: ["Appearance", "Darstellung"],
    theme: ["Theme", "Farbschema"],
    light: ["Light", "Hell"],
    dark: ["Dark", "Dunkel"],
    accent: ["Accent", "Akzentfarbe"],
    settings: ["On your site", "Auf deiner Website"],
    effect: ["These settings only change the installation code.", "Diese Einstellungen ändern nur den Einbettungscode."],
    voice: ["Voice", "Spracheingabe"],
    off: ["Text only", "Nur Text"],
    classic: ["Dictation + speech", "Diktat und Vorlesen"],
    agent: ["Live conversation", "Live-Gespräch"],
    offNote: ["Visitors type and receive text replies.", "Besucher schreiben und bekommen Antworten als Text."],
    classicNote: ["Your browser handles dictation. ElevenLabs reads replies aloud. Check browser support and privacy settings.",
      "Der Browser erkennt die Sprache. ElevenLabs liest Antworten vor. Prüfe Browserunterstützung und Datenschutz."],
    agentNote: ["OpenAI Live uses microphone audio. Sessions last up to three minutes. Keep the OpenAI key on the server.",
      "OpenAI Live nutzt den Mikrofonton. Sitzungen dauern bis zu drei Minuten. Der OpenAI-Schlüssel bleibt auf dem Server."],
    follow: ["Suggest a follow-up question", "Eine Folgefrage vorschlagen"],
    cost: ["This can add a paid model call after each reply.", "Das kann pro Antwort einen weiteren kostenpflichtigen Modellaufruf auslösen."],
    code: ["Installation", "Einbetten"],
    copy: ["Copy code", "Code kopieren"],
    copied: ["Copied.", "Kopiert."],
    select: ["Select and copy the code above.", "Markiere und kopiere den Code oben."],
    host: ["Use your own Lukas server in the script URL.", "Verwende in der Skriptadresse deinen eigenen Lukas-Server."],
    permit: ["List each website hostname in ", "Trage die Hostnamen deiner Websites in "],
    restartHost: [" and restart the server.", " ein und starte den Server neu."],
    paste: ["Paste the script before ", "Füge das Skript vor "],
    secret: [". Keep credentials on the server.", " ein. Zugangsdaten gehören nur auf den Server."],
    terms: ["Live requests may incur fees. Check provider budgets and visitor privacy before enabling chat.",
      "Echte Anfragen können Kosten verursachen. Prüfe Anbieterlimits und Datenschutz vor der Freischaltung."],
    licenses: ["Source code and licenses", "Quellcode und Lizenzen"],
    guide: ["Installation guide", "Installationsanleitung"],
    studio: ["Design for small teams", "Design für kleine Teams"],
    prompt: ["Open the chat to explore a fictional studio.", "Öffne den Chat und lerne ein fiktives Studio kennen."],
    greeting: ["Hi, I’m Lukas. Ask me what Nordlicht Studio does or when we’re open.",
      "Hallo, ich bin Lukas. Frag mich nach den Leistungen oder Öffnungszeiten von Nordlicht Studio."],
  };
  const t = key => labels[key][lang === "de" ? 1 : 0];
  const colors = [
    ["#225337", "Forest", "Waldgrün"], ["#2056a0", "Blue", "Blau"],
    ["#7441a0", "Violet", "Violett"], ["#ac324a", "Berry", "Beere"], ["#995023", "Copper", "Kupfer"],
  ];
  for (const [i, [color]] of colors.entries()) {
    const input = document.createElement("input"), label = document.createElement("label");
    input.type = "radio";
    input.name = "accent";
    input.value = color;
    input.id = label.htmlFor = "tone" + i;
    input.checked = i === 0;
    label.style.setProperty("--accent", color);
    $("palette").append(input, label);
  }
  const theme = () => $("dark").checked ? "dark" : "light";
  const accent = () => document.querySelector("#palette input:checked").value;
  function preview() {
    const copy = document.createElement("div");
    copy.append($("host").content.cloneNode(true));
    copy.querySelector("h2").textContent = t("studio");
    copy.querySelector("p").textContent = t("prompt");
    const widget = copy.querySelector('script[src="/widget.js"]');
    Object.assign(widget.dataset, { theme: theme(), accent: accent(), lang,
      greeting: t("greeting"), subtitle: "Nordlicht Studio", voice: "off" });
    $("example").title = t("preview");
    $("example").srcdoc = '<!doctype html><html lang="' + lang + '">' + copy.innerHTML + "</html>";
  }

  function output() {
    const base = location.protocol === "https:" ? location.origin : "https://lukas.example.org";
    const voice = $("voice").value;
    $("snippet").textContent = [
      '<script src="' + base + '/widget.js" defer',
      '  data-lang="' + lang + '" data-theme="' + theme() + '"',
      '  data-accent="' + accent() + '"',
      '  data-voice="' + voice + '"' + ($("follow").checked ? "" : ' data-suggestions="off"') + '></script>',
    ].join("\n");
    $("voiceInfo").textContent = t(voice + "Note");
    $("copyStatus").textContent = "";
  }

  function render() {
    document.title = t("title") + " · Lukas";
    document.documentElement.lang = lang;
    $("language").lang = lang === "en" ? "de" : "en";
    $("language").textContent = lang === "en" ? "Deutsch" : "English";
    for (const item of document.querySelectorAll("[data-text]")) item.textContent = t(item.dataset.text);
    for (const [i, color] of colors.entries()) $("tone" + i).setAttribute("aria-label", color[lang === "de" ? 2 : 1]);
    output();
    preview();
  }
  $("language").onclick = () => {
    lang = lang === "en" ? "de" : "en";
    history.replaceState(null, "", "?lang=" + lang);
    render();
  };
  document.addEventListener("change", event => {
    output();
    if (event.target.type === "radio") preview();
  });
  $("restart").onclick = preview;
  $("copy").onclick = async () => {
    const code = $("snippet").textContent;
    try {
      await navigator.clipboard.writeText(code);
      if (code === $("snippet").textContent) $("copyStatus").textContent = t("copied");
    } catch {
      const selection = getSelection();
      selection.selectAllChildren($("snippet"));
      $("copyStatus").textContent = t("select");
    }
  };
  render();
})();
