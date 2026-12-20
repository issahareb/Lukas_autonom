// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Loader hook for coverage measurement, see Cover-preload.mjs.
const WRAPPER = new URL("./coverage-esbuild.mjs", import.meta.url).href;

export async function resolve(specifiers, context, next) {
  if (specifiers === "esbuild" && context.parentURL !== WRAPPER) return { url: WRAPPER, shortCircuit: true };
  return next(specifiers, context);
}
