// SPDX-License-Identifier: AGPL-3.0-only
// Build an independent ESM package. Never bundle workspace or vendor code.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { isBuiltin } from "node:module";
import { join, posix, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const root = fileURLToPath(new URL("../", import.meta.url));
const core = join(root, "lib/lukas-core");
const read = (file) => readFileSync(join(core, file), "utf8");
const manifest = JSON.parse(read("package.json"));
// Explicit review before adding a module or an external dependency.
const modules = `
author home-metrics hooks logger prompt-filter sms
agent/action-lease agent/action-ledger agent/agent-loop agent/amount-review
agent/answer-review agent/argument-schema agent/attempt-key agent/calendar-context
agent/calendar-file agent/calendar-instant agent/effect-receipt agent/file-validation
agent/follow-up agent/knowledge-privacy agent/linked-decision agent/memory-relevance agent/opinion-trial
agent/order-proof agent/raster agent/review-verdict agent/rrf agent/serialize-data
agent/skill-learning-core agent/skill-trial agent/source-card agent/step-graph
agent/strict-json agent/work-references
development/backend development/project development/runner locales/de locales/en
model/auto-selection model/cache-marker model/compact model/context-facts model/context-tier
model/reusable-analysis model/cache-write-policy model/evidence-windows model/reviewed-routing model/routine-routing
model/context-window model/escalation model/fast-servers model/frontier model/image-marker model/inference-mode model/media
model/model-router model/model-selection model/openai-cache model/provider-help
model/reasoning model/result-store model/route-policy model/stream model/task-demand model/usage
usage/goal-budget usage/hold-receipt usage/methodology usage/prices usage/reconcile usage/source
`
  .trim()
  .split(/\s+/);
const files = new Set([
  ...modules.map((m) => m + ".ts"),
  "agent/outbound-data.mjs",
  "agent/outbound-data.d.mts",
]);
const packages = new Set([
  "csv-parse",
  "fflate",
  "ical.js",
  "openai",
  "pino",
  "pino-pretty",
  "saxes",
]);

// Normalize only module specifiers in the temporary compilation tree.
// TypeScript resolves .js to .ts, and the resulting ESM works in plain Node.
export function portableSource(file, source) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
  const changes = [];
  function check(specifier) {
    assert(
      specifier && ts.isStringLiteral(specifier),
      file + ": computed import",
    );
    const id = specifier.text;
    if (isBuiltin(id)) return;
    if (!id.startsWith("./") && !id.startsWith("../")) {
      assert(
        packages.has(id.split("/")[0]),
        file + ": unexpected dependency " + id,
      );
      return;
    }
    const target = id.endsWith(".mjs")
      ? id
      : id.replace(/\.(ts|js)$/, "") + ".ts";
    assert(
      files.has(posix.join(posix.dirname(file), target)),
      file + ": outside portable Core " + id,
    );
    changes.push([
      specifier.getStart(tree),
      specifier.end,
      JSON.stringify(target.replace(/\.ts$/, ".js")),
    ]);
  }
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier) check(node.moduleSpecifier);
    } else if (ts.isImportTypeNode(node)) check(node.argument.literal);
    else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        node.expression.text === "require")
    )
      check(node.arguments[0]);
    else if (ts.isImportEqualsDeclaration(node))
      throw Error(file + ": import equals not supported");
    ts.forEachChild(node, visit);
  }
  visit(tree);
  for (const [start, end, text] of changes.reverse())
    source = source.slice(0, start) + text + source.slice(end);
  return source;
}

export function buildCore(dest) {
  assert.equal(manifest.license, "Apache-2.0");
  const src = join(dest, "src"),
    out = join(dest, "dist");
  const exports = {};
  for (const file of files) {
    const source = read("src/" + file);
    assert.match(
      source.slice(0, 600),
      /^\/\/ SPDX-License-Identifier: Apache-2\.0\r?$/m,
    );
    const compiled = portableSource(file, source);
    mkdirSync(join(src, posix.dirname(file)), { recursive: true });
    writeFileSync(join(src, file), compiled);
    if (!file.endsWith(".ts")) {
      mkdirSync(join(out, posix.dirname(file)), { recursive: true });
      writeFileSync(join(out, file), compiled);
    }
    if (!file.endsWith(".d.mts"))
      exports["./" + file.replace(/\.(mjs|ts)$/, "")] =
        "./dist/" + file.replace(/\.ts$/, ".js");
  }
  const program = ts.createProgram(
    [...files].filter((f) => !f.endsWith(".mjs")).map((f) => join(src, f)),
    {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      rootDir: src,
      outDir: out,
      declaration: true,
      strictNullChecks: true,
      noImplicitAny: true,
      skipLibCheck: true,
      types: ["node"],
      noEmitOnError: true,
    },
  );
  const emitted = program.emit();
  if (emitted.emitSkipped)
    throw Error(
      ts.formatDiagnostics(emitted.diagnostics, {
        getCanonicalFileName: (x) => x,
        getCurrentDirectory: () => root,
        getNewLine: () => "\n",
      }),
    );
  for (const file of ["NOTICE", "LICENSE"])
    copyFileSync(join(core, file), join(dest, file));
  copyFileSync(join(core, "PORTABLE.md"), join(dest, "README.md"));
  const metadata = {
    name: "lukas-core-portable",
    version: manifest.version,
    private: true,
    type: "module",
    license: manifest.license,
    engines: { node: ">=22.12" },
    exports,
    dependencies: Object.fromEntries(
      [...packages].map((name) => [name, manifest.dependencies[name]]),
    ),
  };
  writeFileSync(
    join(dest, "package.json"),
    JSON.stringify(metadata, null, 2) + "\n",
  );
  return metadata;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const output = resolve(process.argv[2] || "dist");
  mkdirSync(output, { recursive: true });
  const dest = mkdtempSync(join(root, ".check-core-"));
  try {
    buildCore(dest);
    execFileSync(
      "npm",
      ["pack", "--ignore-scripts", "--silent", "--pack-destination", output],
      { cwd: dest, stdio: "inherit" },
    );
  } finally {
    rmSync(dest, { recursive: true, force: true });
  }
}
