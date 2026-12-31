// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import {
  type Source,
  createClip,
  split,
  emptyProject,
  speechCuts,
  readProject,
  captions,
  edl,
  fcpxml,
  looks,
  total,
} from "./timeline";
const media: Source[] = [
  {
    id: "a#4",
    file: new File(["test"], "a.mp4"),
    seconds: 4,
    url: "blob:private",
  },
];
const first = { ...createClip(media[0]), title: "Intro" };
const p = { ...emptyProject(), clips: split(first, 2) };

describe("Studio timeline", () => {
  it("splits on the source clock and preserves total length", () => {
    expect(p.clips.map((c) => [c.start, c.end, c.title])).toEqual([
      [0, 2, "Intro"],
      [2, 4, ""],
    ]);
    expect(total(p)).toBe(4);
    expect(split(first, 0.01)).toEqual([first]);
  });
  it("relinks a project to local sources without loading URLs", () => {
    const saved = JSON.stringify(p);
    expect(saved).not.toContain("blob:");
    expect(readProject(saved, media)).toEqual(p);
    expect(() => readProject(saved, [])).toThrow();
    for (const patch of [
      { source: "https://example.com/a.mp4" },
      { start: -1 },
      { end: 10 },
      { start: 3, end: 2 },
      { zoom: 9 },
      { tone: "url(x)" },
      { title: "x".repeat(91) },
      { muted: "yes" },
    ]) {
      expect(() =>
        readProject(
          JSON.stringify({ ...p, clips: [{ ...first, ...patch }] }),
          media,
        ),
      ).toThrow();
    }
    expect(() =>
      readProject(JSON.stringify({ ...p, format: "__proto__" }), media),
    ).toThrow();
    expect(() =>
      readProject(
        JSON.stringify({ ...p, clips: Array(48).fill(first) }),
        media,
      ),
    ).toThrow();
  });
  it("exports cut order, original frame offsets and timed titles", () => {
    const moved = { ...p, clips: [p.clips[1], p.clips[0]] };
    expect(captions(moved)).toContain("00:00:02,000 --> 00:00:04,000\nIntro");
    expect(edl(moved, media)).toContain(
      "00:00:02:00 00:00:04:00 00:00:00:00 00:00:02:00",
    );
    expect(edl(moved, media)).toContain("FROM CLIP NAME: a.mp4");
  });
  it("leaves padding around voice and never deletes an entirely quiet recording", () => {
    const levels = Array(80).fill(0);
    expect(speechCuts(first, levels)).toEqual([first]);
    levels.fill(0.25, 0, 20);
    levels.fill(0.35, 60);
    const parts = speechCuts(first, levels);
    expect(parts).toHaveLength(2);
    expect(parts[0].end).toBeCloseTo(1.22);
    expect(parts[1].start).toBeCloseTo(2.82);
    expect(parts[1].end).toBe(4);
    expect(parts[1].title).toBe("");
  });
  it("creates three distinct reversible looks with unmodified in and out points", () => {
    const variants = looks(p);
    expect(new Set(variants.map((v) => v.clips[0].tone)).size).toBe(3);
    expect(variants.map(total)).toEqual([4, 4, 4]);
    expect(p.clips[0].zoom).toBe(1);
  });
});
it("keeps FCPXML local, escapes names and preserves clip offsets", () => {
  const file = new File(["test"], 'A & "B".mp4');
  const result = fcpxml(p, [{ ...media[0], file }]);
  const doc = new DOMParser().parseFromString(result, "application/xml");
  expect(doc.querySelector("parsererror")).toBeNull();
  expect(doc.querySelector("asset")?.getAttribute("name")).toBe(file.name);
  expect(doc.querySelector("media-rep")?.getAttribute("src")).toBe(
    "file:///LukasMedia/A%20%26%20%22B%22.mp4",
  );
  expect(doc.querySelectorAll("asset-clip")[1].getAttribute("offset")).toBe(
    "60/30s",
  );
  expect(result).not.toContain("blob:");
});
