/*
 * Vorgeladen von abdeckung-server.mjs (node --import): leitet jeden Import
 * von "esbuild" auf die Huelle abdeckung-esbuild.mjs um. esbuild exportiert
 * nur Getter, ein Ueberschreiben von build ist deshalb nicht moeglich.
 */
import { register } from "node:module";

register("./abdeckung-hooks.mjs", import.meta.url);
