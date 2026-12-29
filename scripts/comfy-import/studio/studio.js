// SPDX-License-Identifier: AGPL-3.0-only
import { titles, installed, settings, workflow } from "./workflow.js";
const el = (id) => document.getElementById(id);
const text = (msg, bad = false) => {
  el("status").textContent = msg;
  el("status").classList.toggle("error", bad);
};
const isId = (id) => typeof id === "string" && /^[a-f0-9-]{36}$/.test(id);
let format = "square",
  pending = null,
  locked = false,
  refs = [],
  output = null,
  allowed = [];
const choice = () => el("model").value;
const maxRefs = () => (choice() === "qwen" ? 3 : 1);
const jobKey = "lukas-pod-last-v1";
const storage = (v) => {
  try {
    if (v) sessionStorage.setItem(jobKey, JSON.stringify(v));
    else sessionStorage.removeItem(jobKey);
  } catch {}
};
const fail = (message) => {
  throw new Error(message);
};
async function request(path, init = {}) {
  if (
    !/^\/(object_info\/[A-Za-z0-9]+|upload\/image|prompt|history\/[a-f0-9-]{36}|view\?[^#]*)$/.test(
      path,
    )
  )
    fail("Anfrage gesperrt.");
  const res = await fetch(path, {
    ...init,
    credentials: "same-origin",
    mode: "same-origin",
    cache: "no-store",
    redirect: "error",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(45000),
  });
  if ([401, 403].includes(res.status))
    fail("Bitte auf deinem Pod anmelden und die Seite neu laden.");
  if (res.status === 400)
    fail(
      "Der Pod hat die Eingabe abgelehnt. Bitte Modelle und Bildformat prüfen.",
    );
  if (!res.ok) fail("Pod meldet HTTP " + res.status + ".");
  if (path.startsWith("/view?")) {
    if (
      !/^image\/(png|jpeg|webp)\b/i.test(res.headers.get("Content-Type") || "")
    )
      fail("Ungültige Vorschau.");
    return res.blob();
  }
  return res.json();
}
function message(e) {
  return e?.constructor === Error ? e.message : "Verbindung zum Pod prüfen.";
}
function update() {
  const key = choice(),
    count = refs.length;
  el("generate").disabled =
    locked ||
    !!pending ||
    !allowed.includes(key) ||
    !el("prompt").value.trim() ||
    count > maxRefs();
  el("generate").textContent = locked
    ? "Bitte warten …"
    : count
      ? "Bild mit Vorlage erstellen"
      : "Bild erstellen";
  el("count").textContent = el("prompt").value.length + " / 4000";
  el("save").disabled = el("edit").disabled = locked || !!pending;
  el("controls").disabled = locked;
  el("resume").hidden = el("forget").hidden = !pending || locked;
  if (!allowed.includes(key)) return;
  const { width, height, steps, turbo } = settings(
    key,
    format,
    el("quality").value,
  );
  el("dims").textContent =
    width + " × " + height + " px · " + steps + " Schritte · 1 Bild";
  el("negative").hidden = el("neglab").hidden = turbo;
  el("strength").hidden = !count || key === "qwen";
  el("refhint").textContent =
    count > maxRefs()
      ? "Bitte alle bis auf eine Referenz entfernen."
      : key === "qwen"
        ? "Bis zu drei Referenzbilder für Qwen."
        : "Optionales Ausgangsbild. Das Studio schneidet es mittig auf das gewählte Format zu.";
  el("upload").disabled = count >= maxRefs();
  document.querySelector(".upload").hidden = count >= maxRefs();
}
function busy(v) {
  locked = v;
  update();
}
async function detect() {
  const previous = choice();
  const lists = {};
  for (const [cls, field] of Object.entries({
    UNETLoader: "unet_name",
    CLIPLoader: "clip_name",
    VAELoader: "vae_name",
    CheckpointLoaderSimple: "ckpt_name",
  })) {
    const spec = await request("/object_info/" + cls);
    const items = spec[cls]?.input?.required?.[field]?.[0];
    if (Array.isArray(items)) lists[field] = items;
  }
  allowed = Object.keys(titles).filter((k) => installed(k, lists));
  el("model").replaceChildren(
    ...allowed.map((key) => new Option(titles[key], key)),
  );
  if (allowed.includes(previous)) el("model").value = previous;
  else if (previous) el("model").selectedIndex = -1;
  if (!allowed.length)
    fail(
      "Keine vollständigen Pakete gefunden. Erst im Studio installieren und hier neu prüfen.",
    );
  if (previous && !allowed.includes(previous))
    fail("Modell fehlt. Bitte neu auswählen.");
}
async function refresh() {
  if (locked) return;
  busy(true);
  try {
    await detect();
    text(
      pending
        ? "Offenen Auftrag abrufen."
        : allowed.length +
            " Modelle erkannt. GPU-Laufzeit kann Kosten verursachen.",
    );
  } catch (e) {
    allowed = [];
    text(message(e), true);
  } finally {
    busy(false);
  }
}
async function draw(blob, w = 0, h = 0) {
  if (!blob.size || blob.size > 25000000)
    fail("Bitte ein Bild mit höchstens 25 MB wählen.");
  const img = new Image(),
    url = URL.createObjectURL(blob);
  try {
    img.src = url;
    await img.decode();
    const iw = img.naturalWidth,
      ih = img.naturalHeight;
    if (!iw || !ih || iw * ih > 50000000) fail("Bild zu groß oder ungültig.");
    const scale = Math.min(1, 1536 / Math.max(iw, ih));
    const canvas = document.createElement("canvas");
    canvas.width = w || Math.max(1, Math.round(iw * scale));
    canvas.height = h || Math.max(1, Math.round(ih * scale));
    const factor = Math.max(canvas.width / iw, canvas.height / ih),
      ctx = canvas.getContext("2d");
    ctx.drawImage(
      img,
      (canvas.width - iw * factor) / 2,
      (canvas.height - ih * factor) / 2,
      iw * factor,
      ih * factor,
    );
    const clean = await new Promise((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );
    canvas.width = canvas.height = 1;
    return clean || fail("PNG konnte nicht erstellt werden.");
  } finally {
    URL.revokeObjectURL(url);
  }
}
function drawRefs() {
  el("refs").replaceChildren(
    ...refs.map((ref, i) => {
      const b = document.createElement("button"),
        img = new Image();
      b.type = "button";
      img.src = ref.url;
      img.alt = "Vorlage " + (i + 1);
      b.setAttribute("aria-label", "Vorlage " + (i + 1) + " entfernen");
      b.append(img, " ×");
      b.onclick = () => {
        URL.revokeObjectURL(ref.url);
        refs.splice(i, 1);
        drawRefs();
      };
      return b;
    }),
  );
  update();
}
el("upload").onchange = async () => {
  if (locked) return;
  busy(true);
  try {
    const items = Array.from(el("upload").files);
    if (items.length + refs.length > maxRefs())
      fail("Zu viele Vorlagen für dieses Modell.");
    for (const file of items) {
      if (!/^image\/(png|jpeg|webp|heic|heif)$/i.test(file.type))
        fail("Bitte ein Foto als PNG, JPEG, HEIC oder WebP wählen.");
      const blob = await draw(file);
      refs.push({ blob, url: URL.createObjectURL(blob) });
    }
    text("Vorlage ausgewählt. Erst beim Erstellen geht sie an den Pod.");
  } catch (e) {
    text(message(e), true);
  } finally {
    el("upload").value = "";
    drawRefs();
    busy(false);
  }
};
async function upload(ref, opt) {
  const name = "lukas-" + crypto.randomUUID() + ".png";
  const { width, height } = settings(opt.key, opt.format, opt.quality);
  const data = new FormData();
  data.append(
    "image",
    opt.key === "qwen" ? ref.blob : await draw(ref.blob, width, height),
    name,
  );
  data.append("type", "input");
  data.append("overwrite", "false");
  const result = await request("/upload/image", { method: "POST", body: data });
  if (result.name !== name || result.subfolder || result.type !== "input")
    fail("Upload konnte nicht bestätigt werden.");
  return name;
}
async function display(file) {
  if (
    !file ||
    file.type !== "output" ||
    file.subfolder ||
    !/^LUKAS_[a-z]+_[a-zA-Z0-9_-]+\.png$/.test(file.filename)
  )
    fail("Bilddatei nicht bestätigt.");
  const data = await draw(
    await request(
      "/view?" +
        new URLSearchParams({ filename: file.filename, type: "output" }),
    ),
  );
  const url = URL.createObjectURL(data);
  if (output) URL.revokeObjectURL(output.url);
  output = { data, url };
  el("preview").src = url;
  el("download").href = url;
  el("caption").textContent =
    titles[pending.key] + " · Startwert " + pending.seed;
  el("output").hidden = false;
  el("empty").hidden = true;
  pending = null;
  storage(null);
  text("Fertig. Das Bild liegt auf deinem Pod.");
  el("output").scrollIntoView({ block: "start", behavior: "smooth" });
}
async function poll() {
  if (!pending) return;
  const start = Date.now();
  for (;;) {
    const row = (await request("/history/" + pending.id))[pending.id];
    if (row?.status?.status_str === "error") {
      pending = null;
      storage(null);
      fail(
        "Die Berechnung ist auf dem Pod fehlgeschlagen. Es wird nichts automatisch wiederholt.",
      );
    }
    if (row?.outputs?.["9"]?.images?.[0]) {
      await display(row.outputs["9"].images[0]);
      return;
    }
    const secs = Math.floor((Date.now() - start) / 1000);
    text("Auf dem Pod in Bearbeitung · " + secs + " s");
    if (secs >= 300) {
      text("Der Auftrag bleibt auf dem Pod. Ergebnis später abrufen.");
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 2400));
  }
}
el("generate").onclick = async () => {
  if (locked || pending || el("generate").disabled) return;
  const rawSeed = el("seed").value.trim();
  if (!/^\d{0,12}$/.test(rawSeed)) {
    el("more").open = true;
    text("Bitte höchstens zwölf Ziffern eingeben.", true);
    return;
  }
  const opt = {
    key: choice(),
    format,
    quality: el("quality").value,
    prompt: el("prompt").value.trim(),
    negative: el("negative").value.trim(),
    change: Number(el("change").value),
    seed: rawSeed
      ? Number(rawSeed)
      : crypto.getRandomValues(new Uint32Array(1))[0],
  };
  busy(true);
  let submitting = false;
  try {
    text("Modell wird geprüft …");
    await detect();
    if (!allowed.includes(opt.key))
      fail("Das gewählte Modell ist nicht mehr vorhanden.");
    const uploads = [];
    for (const ref of refs) {
      text("Vorlage wird übertragen …");
      uploads.push(await upload(ref, opt));
    }
    const body = JSON.stringify({ prompt: workflow(opt, uploads) });
    submitting = true;
    const job = await request("/prompt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    if (!isId(job.prompt_id)) fail("Auftragskennung fehlt.");
    submitting = false;
    pending = { id: job.prompt_id, key: opt.key, seed: opt.seed };
    storage(pending);
    await poll();
  } catch (e) {
    text(
      message(e) +
        (submitting
          ? " Vor einem neuen Versuch den Auftragsverlauf auf dem Pod prüfen."
          : pending
            ? " Ergebnis erneut abrufen."
            : ""),
      true,
    );
  } finally {
    busy(false);
  }
};
el("resume").onclick = async () => {
  if (locked || !pending) return;
  busy(true);
  try {
    await poll();
  } catch (e) {
    text(message(e), true);
  } finally {
    busy(false);
  }
};
el("forget").onclick = () => {
  if (
    !locked &&
    confirm(
      "Die Berechnung auf dem Pod kann weiterlaufen. Auftrag nur aus der Ansicht lösen?",
    )
  ) {
    pending = null;
    storage(null);
    text("Aus Ansicht gelöst.");
    update();
  }
};
el("edit").onclick = () => {
  if (!output || locked || pending) return;
  refs.forEach((r) => URL.revokeObjectURL(r.url));
  refs = [{ blob: output.data, url: URL.createObjectURL(output.data) }];
  drawRefs();
  el("prompt").focus();
  el("prompt").scrollIntoView({ block: "center" });
  text("Bild als Vorlage übernommen. Beschreibung anpassen und neu erstellen.");
};
el("save").onclick = async () => {
  if (!output) return;
  const files = [new File([output.data], "LUKAS.png", { type: "image/png" })];
  try {
    if (navigator.canShare?.({ files })) {
      await navigator.share({ files });
      return;
    }
  } catch (e) {
    if (e.name === "AbortError") return;
  }
  el("download").click();
};
el("prompt").oninput = el("quality").onchange = el("model").onchange = update;
el("refresh").onclick = refresh;
for (const btn of el("formats").children)
  btn.onclick = () => {
    format = btn.dataset.format;
    for (const other of el("formats").children)
      other.setAttribute("aria-pressed", String(other === btn));
    update();
  };
try {
  const last = JSON.parse(sessionStorage.getItem(jobKey));
  if (
    isId(last?.id) &&
    Object.hasOwn(titles, last.key) &&
    Number.isSafeInteger(last.seed)
  )
    pending = last;
} catch {}
if (window.top !== window.self) document.body.replaceChildren();
else refresh();
