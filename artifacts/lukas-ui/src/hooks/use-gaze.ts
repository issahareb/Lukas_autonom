// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, type RefObject } from "react";

const REACH = 360; // Distance in pixels at which the eyes are turned all the way.

/** Direction from the face to a point, limited to the edge of the visor. */
export function gazeTo(face: { x: number; y: number }, target: { x: number; y: number }) {
  const dx = target.x - face.x, dy = target.y - face.y;
  const distance = Math.hypot(dx, dy);
  if (distance < 1) return { x: 0, y: 0 };
  const strength = Math.min(1, distance / REACH);
  return { x: (dx / distance) * strength, y: (dy / distance) * strength };
}

/** Roughly where the last typed character is. The exact caret position is not needed for a glance. */
function typedPoint(field: HTMLInputElement | HTMLTextAreaElement) {
  const box = field.getBoundingClientRect();
  const letter = parseFloat(getComputedStyle(field).fontSize || "16") * 0.55;
  return { x: box.left + Math.min(box.width - 12, 16 + field.value.length * letter), y: box.top + box.height / 2 };
}

/**
 * Lukas looks at the pointer, and at the text while someone types. Writes two
 * CSS variables between -1 and 1, so React does not render on every movement.
 */
export function useGaze(ref: RefObject<HTMLElement | null>, active: boolean) {
  useEffect(() => {
    if (!active || typeof window.matchMedia !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0, typingUntil = 0;
    const look = (target: { x: number; y: number }) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const el = ref.current;
        if (!el) return;
        const box = el.getBoundingClientRect();
        const gaze = gazeTo({ x: box.left + box.width / 2, y: box.top + box.height / 2 }, target);
        el.style.setProperty("--gaze-x", gaze.x.toFixed(3));
        el.style.setProperty("--gaze-y", gaze.y.toFixed(3));
      });
    };
    const pointer = (e: PointerEvent) => { if (e.timeStamp > typingUntil) look({ x: e.clientX, y: e.clientY }); };
    const typing = (e: Event) => {
      const el = e.target;
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
      typingUntil = e.timeStamp + 900;
      look(typedPoint(el));
    };
    window.addEventListener("pointermove", pointer, { passive: true });
    window.addEventListener("pointerdown", pointer, { passive: true });
    document.addEventListener("focusin", typing);
    document.addEventListener("input", typing);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", pointer);
      window.removeEventListener("pointerdown", pointer);
      document.removeEventListener("focusin", typing);
      document.removeEventListener("input", typing);
    };
  }, [ref, active]);
}
