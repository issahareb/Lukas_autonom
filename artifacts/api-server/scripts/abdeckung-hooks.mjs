// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Loader-Hook fuer die Abdeckungsmessung, siehe abdeckung-preload.mjs.
const HUELLE = new URL("./abdeckung-esbuild.mjs", import.meta.url).href;

export async function resolve(spezifizierer, kontext, weiter) {
  if (spezifizierer === "esbuild" && kontext.parentURL !== HUELLE) return { url: HUELLE, shortCircuit: true };
  return weiter(spezifizierer, kontext);
}
