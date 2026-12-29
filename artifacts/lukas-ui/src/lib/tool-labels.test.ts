// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { translateText } from "./i18n";
import { connectedTool, toolForms } from "./tool-labels";
import { labelForAgent } from "@/components/tool-steps";
import { approvalPreview, approvalTarget } from "./approval-preview";

const source = (file: string) => readFileSync(join(__dirname, "../../../api-server/src/lib", file), "utf8");

describe("tool labels", () => {
  it("shows each browser step and keeps every argument for approval", () => {
    const schritte = [{art:"oeffne",url:"https://shop.example"}, {art:"taste",taste:"Enter",extra:42}];
    const plan = {sitzung:"shop",schritte,extra:"review this"};
    const {felder} = approvalPreview("browser_do",JSON.stringify(plan));
    expect(felder.map(f => f.name)).toEqual(["sitzung","schritte [1/2]","schritte [2/2]","extra"]);
    expect(felder.slice(1,3).map(f => JSON.parse(f.wert))).toEqual(schritte);
    expect(felder.at(-1)?.wert).toBe(plan.extra);
  });
  it("covers every tool the server registers", () => {
    const names = [...source("lukas-tool-catalog.ts").matchAll(/name: "([a-z][a-z_]+)"/g)].map(match => match[1]);
    expect(names.length).toBeGreaterThan(40);
    expect(names.filter(name => !toolForms(name))).toEqual([]);
  });
  it("reads differently in both languages and keeps running apart from done", () => {
    for (const tool of ["email_send", "github_read_path", "web_search", "propose_code_change"]) {
      const forms = toolForms(tool)!;
      for (const form of ["done", "running", "request"] as const) expect(translateText("en", forms[form])).not.toBe(forms[form]);
      expect(forms.done).not.toBe(forms.running);
    }
    expect(translateText("en", toolForms("email_send")!.request)).toBe("Send email");
  });
  it("names the service of a connected tool", () => {
    const de = (text: string, values?: Record<string, string | number>) => translateText("de", text, values);
    expect(connectedTool("mcp__my-shop__list_orders")).toEqual({ service: "My shop", name: "list_orders" });
    expect(labelForAgent("mcp__my-shop__list_orders", de).label).toBe("My shop benutzt");
    expect(labelForAgent("mcp__higgsfield__generate_image", de, "running").label).toBe("Erzeugt ein Bild");
  });
});

describe("approval preview", () => {
  it("splits an email without touching its text", () => {
    const preview = approvalPreview("email_send", "An:      a@b.de\nBetreff: Hallo\n\nZeile 1\n\nBetreff: im Text");
    expect(preview.form).toBe("mail");
    expect(preview.felder.map(field => field.wert)).toEqual(["a@b.de", "Hallo", "Zeile 1\n\nBetreff: im Text"]);
    expect(approvalTarget(preview)).toBe("a@b.de");
  });
  it("loses no field, not even an unknown one", () => {
    const input = { repo: "a/b", title: "T", files: [{ path: "x.ts", content: "1\n2" }], geheim: { tief: true }, leer: "", anzahl: 0 };
    const preview = approvalPreview("propose_code_change", JSON.stringify(input, null, 2));
    expect(preview.felder).toEqual([
      { art: "zeile", name: "repo", wert: "a/b" }, { art: "zeile", name: "title", wert: "T" }, { art: "datei", name: "x.ts", wert: "1\n2" },
      { art: "code", name: "geheim", wert: '{\n  "tief": true\n}' }, { art: "zeile", name: "leer", wert: "" }, { art: "zeile", name: "anzahl", wert: "0" },
    ]);
    // A file with more than path and content is shown completely instead of shortened.
    expect(approvalPreview("x", JSON.stringify({ files: [{ path: "a", content: "b", mode: "755" }] })).felder[0].wert).toContain("755");
  });
  it("shows the service beside its arguments and keeps free text", () => {
    const preview = approvalPreview("mcp__shop__x", JSON.stringify({ connector: { slug: "shop", destination: "https://shop.example" }, arguments: { an: "x" } }));
    expect([preview.dienst, preview.felder.length]).toEqual(["shop · https://shop.example", 1]);
    expect(approvalPreview("fetch_url", "Seite https://example.com abrufen")).toMatchObject({ form: "link", text: "Seite https://example.com abrufen" });
  });
});
