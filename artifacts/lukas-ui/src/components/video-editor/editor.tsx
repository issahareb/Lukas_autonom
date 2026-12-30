// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useState, useRef, useEffect } from "react";
import {
  Scissors,
  Play,
  Pause,
  Undo2,
  Redo2,
  Download,
  ArrowRight,
  ArrowLeft,
  Trash2,
  Copy,
} from "lucide-react";
import {
  looks,
  type Project,
  type Source,
  type Clip,
  type Format,
  createClip,
  emptyProject,
  sizes,
  total,
  duration,
  paint,
  split,
  readProject,
  captions,
  edl,
} from "./timeline";
import { detect, render, speech } from "./render";
import "./editor.css";

const mb = 1024 ** 2;
function download(body: string, name: string) {
  const file = new File([body], "Lukas-" + name, {
    type: name.endsWith(".json") ? "application/json" : "text/plain",
  });
  if (navigator.canShare?.({ files: [file] })) {
    void navigator.share({ files: [file] }).catch((e) => {
      if (e?.name !== "AbortError") saveText(body, name);
    });
  } else saveText(body, name);
}
function saveText(body: string, name: string) {
  const href = URL.createObjectURL(
    new Blob([body], { type: "text/plain;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = href;
  link.download = "Lukas-" + name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(href), 60000);
}
async function inspect(file: File): Promise<Source> {
  if (!file.size || file.size > 256 * mb) throw Error("size");
  const url = URL.createObjectURL(file),
    el = document.createElement("video");
  try {
    await new Promise<void>((ok, fail) => {
      const timer = setTimeout(() => fail(Error("timeout")), 15000);
      el.onloadedmetadata = () => {
        clearTimeout(timer);
        ok();
      };
      el.onerror = () => {
        clearTimeout(timer);
        fail(Error("format"));
      };
      el.preload = "metadata";
      el.muted = true;
      el.playsInline = true;
      el.src = url;
    });
    if (!Number.isFinite(el.duration) || el.duration < 0.2 || !el.videoWidth)
      throw Error("video");
    return { id: file.name + "#" + file.size, file, url, seconds: el.duration };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  } finally {
    el.removeAttribute("src");
    el.load();
  }
}

export default function Editor({
  de,
  film,
  onChange,
}: {
  de: boolean;
  film?: {
    url: string;
    name: string;
    origin: import("../motion-film").FilmOrigin;
  };
  onChange: (dirty: boolean) => void;
}) {
  const t = (g: string, e: string) => (de ? g : e);
  const [media, setMedia] = useState<Source[]>([]),
    [p, set] = useState(emptyProject);
  const [back, history] = useState<Project[]>([]),
    [forward, future] = useState<Project[]>([]);
  const [index, select] = useState(0),
    [time, seek] = useState(0),
    [playing, play] = useState(false);
  const [progress, status] = useState<number | null>(null),
    [note, say] = useState("");
  const [output, result] = useState<{ url: string; ext: string; file: File }>();
  const video = useRef<HTMLVideoElement>(null),
    screen = useRef<HTMLCanvasElement>(null);
  const urls = useRef(new Set<string>()),
    job = useRef<AbortController | null>(null);
  const [versions, save] = useState<Project[]>([]);
  const c = p.clips[index],
    m = media.find((x) => x.id === c?.source),
    busy = progress !== null;
  const [w, h] = sizes[p.format];
  function forgetOutput() {
    if (output) {
      URL.revokeObjectURL(output.url);
      urls.current.delete(output.url);
      result(undefined);
    }
  }
  function show(next: Project, at: number) {
    play(false);
    set(next);
    select(Math.min(Math.max(0, at), Math.max(0, next.clips.length - 1)));
    seek(0);
    say("");
    forgetOutput();
    onChange(true);
  }
  function edit(next: Project, at = index) {
    if (total(next) > 180.001 || next.clips.length > 80) {
      say(
        t(
          "Maximal 180 Sekunden und 80 Clips.",
          "Limit of 180 seconds and 80 clips.",
        ),
      );
      return;
    }
    history([...back.slice(-39), p]);
    future([]);
    show(next, at);
  }
  function replace(parts: Clip[], at = index) {
    const clips = [...p.clips];
    clips.splice(index, 1, ...parts);
    edit({ ...p, clips }, at);
  }
  function update(patch: Partial<Clip>) {
    replace([{ ...c, ...patch }]);
  }
  function move(delta: number) {
    const clips = [...p.clips];
    clips.splice(index, 1);
    clips.splice(index + delta, 0, c);
    edit({ ...p, clips }, index + delta);
  }
  async function work(
    run: (abort: AbortSignal) => Promise<void>,
    message: string,
  ) {
    if (job.current) return;
    const controller = new AbortController();
    job.current = controller;
    say("");
    status(-1);
    play(false);
    try {
      await run(controller.signal);
    } catch {
      if (!controller.signal.aborted) say(message);
    } finally {
      if (controller === job.current) {
        job.current = null;
        status(null);
      }
    }
  }
  async function add(files: File[], signal: AbortSignal) {
    const next = [...media],
      added: Clip[] = [];
    try {
      for (const file of files) {
        if (next.some((x) => x.id === file.name + "#" + file.size)) continue;
        if (
          next.length >= 12 ||
          next.reduce((n, x) => n + x.file.size, file.size) > 512 * mb
        )
          throw Error("limit");
        const source = await inspect(file);
        next.push(source);
        signal.throwIfAborted();
        added.push(createClip(source));
      }
    } catch (error) {
      for (const x of next.slice(media.length)) URL.revokeObjectURL(x.url);
      throw error;
    }
    if (!added.length) {
      say(t("Datei bereits in der Liste.", "File already loaded."));
      return;
    }
    next.forEach((x) => urls.current.add(x.url));
    setMedia(next);
    if (film && !media.length) {
      const first = next[0],
        base = createClip(first);
      const points = film.origin.cuts;
      const bounds = [
        0,
        ...(Array.isArray(points) && points.length < 80 ? points : []),
        first.seconds,
      ];
      const format = film.origin.format;
      const valid =
        first.seconds <= 180 &&
        bounds.every(
          (value, i) =>
            Number.isFinite(value) && (!i || value - bounds[i - 1] >= 0.2),
        );
      edit(
        {
          ...p,
          format: format && Object.hasOwn(sizes, format) ? format : p.format,
          clips: valid
            ? bounds
                .slice(1)
                .map((end, i) => ({ ...base, start: bounds[i], end }))
            : [base],
        },
        0,
      );
    } else if (!p.clips.length) {
      const clips: Clip[] = [];
      for (const clip of added) {
        if (total({ ...p, clips }) + duration(clip) > 180) break;
        clips.push(clip);
      }
      edit({ ...p, clips }, 0);
      if (clips.length !== added.length)
        say(
          t(
            "Weitere Videos findest du unter Quellvideos.",
            "Find remaining files in Source videos.",
          ),
        );
    } else if (total(p) + added.reduce((n, a) => n + duration(a), 0) <= 180)
      edit({ ...p, clips: [...p.clips, ...added] }, p.clips.length);
    else
      say(
        t(
          "Dateien geladen. Füge einzelne Clips hinzu.",
          "Files loaded. Add individual clips.",
        ),
      );
  }
  const loadError = t(
    "Video nicht lesbar. Maximal 12 Videos, je 256 MB und insgesamt 512 MB.",
    "Cannot open video. Up to 12 videos, 256 MB each and 512 MB in total.",
  );
  useEffect(() => {
    if (film)
      void work(async (signal) => {
        const url = new URL(film.url, location.href);
        if (
          url.origin !== location.origin ||
          !/^.*\/api\/attachments\/file\/\d+$/.test(url.pathname)
        )
          throw Error("origin");
        const token = localStorage.getItem("lukas_token");
        const res = await fetch(url, {
          signal,
          redirect: "error",
          headers: token ? { Authorization: "Bearer " + token } : {},
        });
        if (!res.ok || Number(res.headers.get("content-length")) > 256 * mb)
          throw Error("load");
        await add(
          [new File([await res.blob()], film.name, { type: "video/mp4" })],
          signal,
        );
      }, loadError);
    return () => {
      job.current?.abort();
      job.current = null;
      urls.current.forEach((url) => URL.revokeObjectURL(url));
      urls.current.clear();
    };
  }, []);

  // The DOM video supplies the original sound. The canvas displays exactly the same transformations as export.
  useEffect(() => {
    const v = video.current,
      canvas = screen.current;
    if (!v || !canvas || !c) return;
    let frame = 0,
      ended = false,
      dead = false;
    const draw = () => {
      if (v.readyState >= 2)
        paint(canvas, v, c, Math.max(0, v.currentTime - c.start));
    };
    const next = () => {
      if (ended || dead || !playing) return;
      ended = true;
      v.pause();
      if (index + 1 < p.clips.length) {
        select(index + 1);
        seek(0);
      } else {
        play(false);
        seek(0);
        select(0);
      }
    };
    const tick = () => {
      if (dead || ended) return;
      draw();
      seek(Math.max(0, v.currentTime - c.start));
      if (v.currentTime >= c.end) next();
      else frame = requestAnimationFrame(tick);
    };
    function start() {
      if (!v || dead) return;
      v.currentTime = Math.min(c.end - 0.001, c.start + time);
      if (playing)
        void v
          .play()
          .then(() => {
            if (!dead) tick();
          })
          .catch(() => {
            if (!dead) {
              play(false);
              say(t("Erneut auf Play tippen.", "Tap play again."));
            }
          });
      else {
        v.pause();
        draw();
      }
    }
    v.onseeked = draw;
    v.onloadeddata = draw;
    v.onended = next;
    if (v.readyState >= 1) start();
    else v.onloadedmetadata = start;
    return () => {
      dead = true;
      cancelAnimationFrame(frame);
      v.onloadedmetadata = v.onloadeddata = v.onseeked = v.onended = null;
      v.pause();
    };
  }, [p, index, playing, playing ? 0 : time]);

  const undo = t("Zurück", "Undo"),
    redo = t("Wiederholen", "Redo");
  const choose = (i: number) => {
    play(false);
    select(i);
    seek(0);
  };
  const backLabel = t("Nach links", "Move left"),
    nextLabel = t("Nach rechts", "Move right");
  return (
    <section className="cut">
      {note && <p role="status">{note}</p>}
      {busy && (
        <div className="cut-row" role="status">
          <progress max={100} value={progress === -1 ? undefined : progress} />
          {progress === -1 ? t("Verarbeite …", "Working…") : progress + " %"}
          <button onClick={() => job.current?.abort()}>
            {t("Abbrechen", "Cancel")}
          </button>
        </div>
      )}
      <fieldset disabled={busy}>
        <div className="cut-row">
          <label className="cut-pick">
            {t("＋ Videos", "＋ Videos")}
            <input
              type="file"
              multiple
              accept="video/*"
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = "";
                if (files.length)
                  void work((signal) => add(files, signal), loadError);
              }}
            />
          </label>
          <label className="cut-pick">
            {t("Projekt öffnen", "Open project")}
            <input
              type="file"
              accept=".json"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file)
                  void work(
                    async (signal) => {
                      if (file.size > 500000) throw Error("limit");
                      const next = readProject(await file.text(), media);
                      signal.throwIfAborted();
                      edit(next, 0);
                    },
                    t(
                      "Lade zuerst die passenden Originalvideos und dann die Projektdatei.",
                      "Load the matching original videos before opening the project file.",
                    ),
                  );
              }}
            />
          </label>
          <select
            aria-label={t("Format", "Format")}
            value={p.format}
            onChange={(e) => edit({ ...p, format: e.target.value as Format })}
          >
            {Object.keys(sizes).map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <button
            aria-label={undo}
            title={undo}
            disabled={!back.length}
            onClick={() => {
              future([...forward, p]);
              history(back.slice(0, -1));
              show(back.at(-1)!, index);
            }}
          >
            <Undo2 />
          </button>
          <button
            aria-label={redo}
            title={redo}
            disabled={!forward.length}
            onClick={() => {
              history([...back, p]);
              future(forward.slice(0, -1));
              show(forward.at(-1)!, index);
            }}
          >
            <Redo2 />
          </button>
        </div>
        {!c && (
          <div className="cut-empty">
            <Scissors size={32} />
            <strong>{t("Dein erster Schnitt", "Your first cut")}</strong>
            <p>
              {t(
                "Wähle ein Video oder öffne einen fertigen Lukas-Film im Chat. Lade für ein gespeichertes Projekt zuerst die Originale.",
                "Choose a video or edit a Lukas film from chat. Load the originals first for a saved project.",
              )}
            </p>
          </div>
        )}
        {c && m && (
          <>
            <div className="cut-main">
              <div className="cut-stage">
                <video
                  ref={video}
                  playsInline
                  muted={c.muted}
                  preload="auto"
                  src={m.url}
                  aria-hidden="true"
                />
                <canvas
                  ref={screen}
                  width={w}
                  height={h}
                  aria-label={t("Vorschau", "Preview")}
                />
                <div className="cut-row">
                  <button
                    aria-label={playing ? "Pause" : "Play"}
                    onClick={() => play(!playing)}
                  >
                    {playing ? <Pause /> : <Play />}
                  </button>
                  <input
                    aria-label={t("Abspielposition", "Playhead")}
                    type="range"
                    min="0"
                    max={duration(c)}
                    step=".01"
                    value={time}
                    onChange={(e) => {
                      play(false);
                      seek(+e.target.value);
                    }}
                  />
                  <small>
                    {time.toFixed(1)} / {duration(c).toFixed(1)} s
                  </small>
                </div>
              </div>
              <div className="cut-controls">
                <strong>
                  {index + 1} · {m.file.name}
                </strong>
                <label>
                  {t("Animierter Titel", "Animated title")}
                  <input
                    type="text"
                    maxLength={90}
                    value={c.title}
                    placeholder={t("Text eingeben", "Enter text")}
                    onChange={(e) => update({ title: e.target.value })}
                  />
                </label>
                <label>
                  {t("Anfang", "In")} · {c.start.toFixed(2)} s
                  <input
                    type="range"
                    step=".01"
                    min="0"
                    max={c.end - 0.2}
                    value={c.start}
                    onChange={(e) => update({ start: +e.target.value })}
                  />
                </label>
                <label>
                  {t("Ende", "Out")} · {c.end.toFixed(2)} s
                  <input
                    type="range"
                    step=".01"
                    min={c.start + 0.2}
                    max={m.seconds}
                    value={c.end}
                    onChange={(e) => update({ end: +e.target.value })}
                  />
                </label>
                <label>
                  Zoom · {Math.round(c.zoom * 100)} %
                  <input
                    type="range"
                    step=".01"
                    min="1"
                    max="1.6"
                    value={c.zoom}
                    onChange={(e) => update({ zoom: +e.target.value })}
                  />
                </label>
                <div className="cut-row">
                  <select
                    aria-label={t("Farbe", "Color")}
                    value={c.tone}
                    onChange={(e) =>
                      update({ tone: e.target.value as Clip["tone"] })
                    }
                  >
                    <option value="original">Original</option>
                    <option value="warm">Warm</option>
                    <option value="mono">Mono</option>
                  </select>
                  <label>
                    <input
                      type="checkbox"
                      checked={c.fade}
                      onChange={(e) => update({ fade: e.target.checked })}
                    />{" "}
                    {t("Blende", "Fade")}
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={!c.muted}
                      onChange={(e) => update({ muted: !e.target.checked })}
                    />{" "}
                    {t("Originalton", "Audio")}
                  </label>
                </div>
              </div>
            </div>
            <div className="cut-row">
              <strong>
                {t("Zeitleiste", "Timeline")} · {total(p).toFixed(1)} s
              </strong>
              <button
                disabled={time < 0.2 || time > duration(c) - 0.2}
                onClick={() => replace(split(c, c.start + time))}
              >
                <Scissors />
                {t("Teilen", "Split")}
              </button>
              <button
                onClick={() =>
                  void work(
                    async (signal) => {
                      const points = await detect(m, c.start, c.end, signal);
                      signal.throwIfAborted();
                      if (points.length <= 2) {
                        say(
                          t(
                            "Keine deutlichen Szenenwechsel gefunden.",
                            "No clear scene changes found.",
                          ),
                        );
                        return;
                      }
                      replace(
                        points.slice(1).map((end, i) => ({
                          ...c,
                          start: points[i],
                          end,
                          title: i ? "" : c.title,
                        })),
                      );
                    },
                    t(
                      "Szenenerkennung hier nicht verfügbar.",
                      "Scene detection unavailable.",
                    ),
                  )
                }
              >
                {t("Szenen erkennen", "Detect scenes")}
              </button>
            </div>
            <div className="cut-row">
              <button
                disabled={c.muted}
                onClick={() =>
                  void work(
                    async (signal) => {
                      const parts = await speech(m, c, signal);
                      signal.throwIfAborted();
                      if (
                        parts.length === 1 &&
                        duration(parts[0]) === duration(c)
                      ) {
                        say(
                          t(
                            "Keine längeren Pausen erkannt.",
                            "No sustained pauses found.",
                          ),
                        );
                        return;
                      }
                      replace(parts);
                    },
                    t("Tonspur nicht lesbar.", "Cannot read the audio track."),
                  )
                }
              >
                {t("Pausen kürzen", "Trim pauses")}
              </button>
              <button
                onClick={() => {
                  save([...looks(p), p, ...versions].slice(0, 10));
                  say(
                    t(
                      "Drei Varianten und das Original stehen unten zur Auswahl.",
                      "Choose from three looks and the original below.",
                    ),
                  );
                }}
              >
                {t("3 Varianten", "3 looks")}
              </button>
            </div>
            <div className="cut-track">
              {p.clips.map((clip, i) => (
                <button
                  key={i}
                  style={{ flexGrow: duration(clip) }}
                  aria-pressed={i === index}
                  onClick={() => choose(i)}
                >
                  <span>
                    {i + 1} ·{" "}
                    {clip.title ||
                      media.find((x) => x.id === clip.source)?.file.name}
                  </span>
                  <small>{duration(clip).toFixed(1)} s</small>
                </button>
              ))}
            </div>
            <div className="cut-row">
              <button
                aria-label={backLabel}
                disabled={!index}
                onClick={() => move(-1)}
              >
                <ArrowLeft />
              </button>
              <button
                aria-label={nextLabel}
                disabled={index === p.clips.length - 1}
                onClick={() => move(1)}
              >
                <ArrowRight />
              </button>
              <button
                aria-label={t("Duplizieren", "Duplicate")}
                onClick={() => replace([c, c], index + 1)}
              >
                <Copy />
              </button>
              <button
                aria-label={t("Entfernen", "Remove")}
                onClick={() => replace([])}
              >
                <Trash2 />
              </button>
              <button onClick={() => save([p, ...versions].slice(0, 10))}>
                {t("Version merken", "Keep version")}
              </button>
            </div>
          </>
        )}
        {!!versions.length && (
          <div className="cut-row">
            <small>{t("In dieser Sitzung", "This session")}</small>
            {versions.map((v, i) => (
              <button key={i} onClick={() => edit(v, 0)}>
                V{versions.length - i} · {v.clips[0].tone} ·{" "}
                {total(v).toFixed(1)} s
              </button>
            ))}
          </div>
        )}
        {!!media.length && (
          <details>
            <summary>
              {t("Quellvideos", "Source videos")} · {media.length}
            </summary>
            <small>
              {t(
                "Zum Anfügen antippen. Pro Video werden anfangs bis zu 60 Sekunden verwendet. Maximal 180 Sekunden insgesamt.",
                "Tap to append. Initially uses up to 60 seconds per video. Up to 180 seconds total.",
              )}
            </small>
            {media.map((x) => (
              <button
                key={x.id}
                onClick={() =>
                  edit(
                    { ...p, clips: [...p.clips, createClip(x)] },
                    p.clips.length,
                  )
                }
              >
                ＋ {x.file.name}
              </button>
            ))}
          </details>
        )}
        {c && (
          <div className="cut-row">
            <small className="w-full">
              {t(
                "Projektdateien speichern die Schnitte ohne Originalvideos. EDL überträgt den Rohschnitt, SRT die Titel.",
                "Project files save edits without the original video files. EDL carries the rough cut, SRT the titles.",
              )}
            </small>
            <button
              className="cut-primary"
              onClick={() =>
                void work(
                  async (signal) => {
                    status(0);
                    forgetOutput();
                    const blob = await render(
                      p,
                      media,
                      signal,
                      status,
                      film?.origin.film,
                    );
                    signal.throwIfAborted();
                    const url = URL.createObjectURL(blob);
                    urls.current.add(url);
                    const ext = blob.type.split("/")[1];
                    result({
                      url,
                      ext,
                      file: new File([blob], "Lukas-Studio." + ext, {
                        type: blob.type,
                      }),
                    });
                  },
                  t(
                    "Export fehlgeschlagen. Prüfe das Videoformat und die WebCodecs-Unterstützung oder sichere das Projekt.",
                    "Export failed. Check video format and WebCodecs support or save the project.",
                  ),
                )
              }
            >
              {t("Film exportieren", "Export movie")}
            </button>
            <button onClick={() => download(JSON.stringify(p), "Studio.json")}>
              {t("Projekt sichern", "Save project")}
            </button>
            <button onClick={() => download(edl(p, media), "Studio.edl")}>
              EDL
            </button>
            {captions(p) && (
              <button onClick={() => download(captions(p), "Studio.srt")}>
                SRT
              </button>
            )}
          </div>
        )}
      </fieldset>
      {output && navigator.canShare?.({ files: [output.file] }) && (
        <button
          type="button"
          className="cut-result"
          onClick={() =>
            void navigator.share({ files: [output.file] }).catch((e) => {
              if (e?.name !== "AbortError")
                say(t("Bitte nutze den Download.", "Please use download."));
            })
          }
        >
          {t("Teilen oder in Dateien sichern", "Share or save to Files")}
        </button>
      )}
      {output && (
        <a
          className="cut-result"
          href={output.url}
          download={"Lukas-Studio." + output.ext}
        >
          <Download />
          {t("Herunterladen", "Download")} · {output.ext.toUpperCase()}
        </a>
      )}
    </section>
  );
}
