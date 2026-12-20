// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";
import { readFileSync } from "node:fs";

const port = Number(process.env.PORT) > 0 ? Number(process.env.PORT) : 5173;
const basePath = process.env.BASE_PATH ?? "/";

export default defineConfig({
  base: basePath,
  plugins: [
    // Keep callbacks issued by older installations working after the rename.
    {
      name: "legacy-oauth-callback",
      configureServer(server) {
        server.middlewares.use((req, _res, next) => {
          if (req.url) req.url = req.url.replace(/\/oauth-rueckkehr\.html(?=\?|$)/, "/oauth-return.html");
          next();
        });
      },
      generateBundle() {
        this.emitFile({
          type: "asset",
          fileName: "oauth-rueckkehr.html",
          source: readFileSync(path.resolve(import.meta.dirname, "public/oauth-return.html")),
        });
      },
    },
    react(),
    tailwindcss(),
  ],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      "@assets": path.resolve(import.meta.dirname, "..", "..", "attached_assets"),
    },
    dedupe: ["react", "react-dom"],
  },
  root: path.resolve(import.meta.dirname),
  build: {
    outDir: path.resolve(import.meta.dirname, "dist/public"),
    emptyOutDir: true,
  },
  server: {
    port,
    strictPort: true,
    host: "0.0.0.0",
    allowedHosts: true,
    fs: {
      strict: true,
    },
  },
  preview: {
    port,
    host: "0.0.0.0",
    allowedHosts: true,
  },
});
