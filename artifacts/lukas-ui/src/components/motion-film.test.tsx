// SPDX-License-Identifier: AGPL-3.0-only
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { LanguageProvider } from "@/lib/i18n";
import { MotionFilm, filmOrigin } from "./motion-film";

afterEach(cleanup);
const origin = { by: "lukas", kind: "motion-video", script: "Claude Opus 5.6", film: "Claude Opus 5.6", cut: "L.U.K.A.S.", source: "beispiel.de", seconds: 30 } as const;

it("plays the film in the chat and always shows who made it and with which model", () => {
  render(<LanguageProvider><MotionFilm url="/api/attachments/file/7" filename="beispiel-de-motion.mp4" origin={origin} /></LanguageProvider>);
  expect(screen.getByText("Skript, Ausführung und Schnitt: L.U.K.A.S.")).toBeVisible();
  expect(screen.getByText(/Von KI erstellt mit Claude Opus 5\.6/)).toHaveTextContent("beispiel.de · 30 s");
  expect(screen.getByLabelText("Motion-Video über beispiel.de")).toHaveAttribute("src", "/api/attachments/file/7");
  expect(screen.getByRole("link", { name: "Video herunterladen" })).toHaveAttribute("download", "beispiel-de-motion.mp4");
});

it("gives an ordinary upload no credit", () => {
  expect(filmOrigin(undefined)).toBeNull();
  expect(filmOrigin({ ...origin, film: "" })).toBeNull();
  expect(filmOrigin({ ...origin, kind: "photo" })).toBeNull();
  expect(filmOrigin(origin)).toEqual(origin);
});
