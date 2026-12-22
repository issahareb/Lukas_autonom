// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from "vitest";
import { gazeTo } from "./use-gaze";

const face = { x: 100, y: 100 };

it("looks straight ahead when the pointer is on the face", () => {
  expect(gazeTo(face, face)).toEqual({ x: 0, y: 0 });
});

it("looks in the direction of the pointer, further out the more distant it is", () => {
  const near = gazeTo(face, { x: 190, y: 100 }), far = gazeTo(face, { x: 280, y: 100 });
  expect(near).toEqual({ x: 0.25, y: 0 });
  expect(far).toEqual({ x: 0.5, y: 0 });
  expect(gazeTo(face, { x: 100, y: 10 }).y).toBe(-0.25);
});

it("never turns the eyes beyond the visor", () => {
  const { x, y } = gazeTo(face, { x: 9000, y: 9000 });
  expect(Math.hypot(x, y)).toBeCloseTo(1);
});
