// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { AsyncLocalStorage } from "node:async_hooks";

export type ModelPurpose = "chat" | "results" | "check" | "final" | "helper" | "translate" | "video" | "polish" | "search" | "other";
type ModelUse = {
  index: number;
  modell: string;
  eigenerServer: boolean;
  denktiefe: string | null;
  purpose: ModelPurpose;
  status: "running" | "returned" | "failed" | "empty" | "partial" | "refused" | "unknown";
  reason?: "fallback" | "retry" | "raised" | "premium" | "budget";
  tools?: string[];
};
type ActivityEvent = { modelUse: ModelUse };
const scope = new AsyncLocalStorage<ModelActivity>();

/** One answer including parallel helpers. Never retain prompts, routes, arguments or errors. */
export class ModelActivity {
  private uses: ModelUse[] = [];
  private emit?: (event: ActivityEvent) => void;
  private closed = false;
  readonly questions: number[] = [];
  auto = true;

  run<T>(work: () => T): T { return scope.run(this, work); }

  start(question: number, send: (event: ActivityEvent) => void) {
    this.questions.push(question);
    this.emit = send;
  }

  private publish(use: ModelUse) {
    try { this.emit?.({ modelUse: { ...use } }); } catch { /* a disconnected viewer cannot change dispatch */ }
  }

  begin(fields: Pick<ModelUse, "modell" | "eigenerServer" | "denktiefe" | "purpose" | "reason">) {
    if (this.closed || !this.emit) return;
    const use: ModelUse = { ...fields, index: this.uses.length + 1, status: "running" };
    this.uses.push(use);
    this.publish(use);
    return (status: Exclude<ModelUse["status"], "running">, tools: string[] = []) => {
      if (this.closed || use.status !== "running") return;
      use.status = status;
      if (tools.length) use.tools = [...new Set(tools)];
      this.publish(use);
    };
  }

  close() {
    this.closed = true;
    this.emit = undefined;
    for (const use of this.uses) if (use.status === "running") use.status = "unknown";
    // Preserve the main model for old clients, even if a translation ended later.
    const completed = this.uses.filter(u => u.status === "returned");
    const last = completed.filter(u => ["chat", "results", "check", "final"].includes(u.purpose)).at(-1)
      ?? completed.at(-1) ?? this.uses.at(-1);
    if (!last) return;
    return { modell: last.modell, denktiefe: last.denktiefe, eigenerServer: last.eigenerServer,
      auto: this.auto, uses: this.uses };
  }
}

export function currentActivity() { return scope.getStore(); }
