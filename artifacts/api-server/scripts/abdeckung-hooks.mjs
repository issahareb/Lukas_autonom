// Loader-Hook fuer die Abdeckungsmessung, siehe abdeckung-preload.mjs.
const HUELLE = new URL("./abdeckung-esbuild.mjs", import.meta.url).href;

export async function resolve(spezifizierer, kontext, weiter) {
  if (spezifizierer === "esbuild" && kontext.parentURL !== HUELLE) return { url: HUELLE, shortCircuit: true };
  return weiter(spezifizierer, kontext);
}
