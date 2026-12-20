// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";

// DOM tests run without the Tailwind build pipeline or the development server.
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
    // npm run test:abdeckung. Untergrenzen als Ratsche: sinkt die Abdeckung,
    // wird die CI rot. Nur anheben, nie stillschweigend senken.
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
