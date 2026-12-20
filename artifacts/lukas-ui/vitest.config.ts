// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";

/*
 * A separate configuration, not that of Vite with a test block on it. vite.config.ts loads Replit
 * plugins and Tailwind — nobody needs that in the test, and the error screen overlay plugin hangs on
 * to a `window`, which only exists there when jsdom is booted up. Two files are more honest here
 * than one with conditions in it.
 */
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "src") },
    dedupe: ["react", "react-dom"],
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.tsx", "src/**/*.test.ts"],
    css: false,
    // Lower limits as ratchet: lower the cover, turns the CI red. Just raise, never silently lower.
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.{ts,tsx}", "src/test/**"],
      reporter: ["text-summary", "json-summary"],
      reportsDirectory: "coverage",
      thresholds: { lines: 50, statements: 50, functions: 45, branches: 48 },
    },
  },
});
