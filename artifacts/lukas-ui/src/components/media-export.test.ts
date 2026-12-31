// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { sourceLink } from "./media-export";

describe("the link to a video's source", () => {
  it("leads to the same post", () => {
    expect(sourceLink("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s")).toBe("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s");
    expect(sourceLink("https://m.youtube.com/shorts/dQw4w9WgXcQ")).toBe("https://m.youtube.com/shorts/dQw4w9WgXcQ");
    expect(sourceLink("https://www.tiktok.com/@some.one/video/7123456789")).toBe("https://www.tiktok.com/@some.one/video/7123456789");
    expect(sourceLink("https://www.instagram.com/reel/Abc_-1/")).toBe("https://www.instagram.com/reel/Abc_-1/");
  });
  it("is missing for look-alikes, profiles and other pages", () => {
    for (const link of ["https://youtube.com.example.org/watch?v=dQw4w9WgXcQ", "https://x.com/someone", "https://example.org/a.mp4", "javascript:alert(1)"])
      expect(sourceLink(link)).toBeUndefined();
  });
  it("encodes everything after the site", () => {
    expect(sourceLink('https://x.com/a/status/12?s="><script>')).toBe("https://x.com/a/status/12?s=%22%3E%3Cscript%3E");
  });
});
