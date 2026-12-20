// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// This entry point is used only by the integration build. It exposes the
// very same pool as retrieval so the test process can await its shutdown.
export { pool } from "@workspace/db";
export { searchMemory } from "../../src/lib/memory-retrieval.ts";
