// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Preloaded from Cover-server.mjs (node --import): redirects any import from "esbuild" to the Huelle
 * Cover-esbuild.mj. esbuild exports only getter, so build cannot be overwritten.
 */
import { register } from "node:module";

register("./abdeckung-hooks.mjs", import.meta.url);
