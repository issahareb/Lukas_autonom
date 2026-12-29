// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// The visitor chat keeps its public knowledge current by itself. No network, database or model.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const folder = mkdtempSync(path.join(tmpdir(), "lukas-public-sources-"));
try {
  const outfile = path.join(folder, "public-sources.mjs");
  await build({
    entryPoints: [path.join(here, "../src/lib/public-sources.ts")],
    outfile, bundle: true, platform: "node", format: "esm", logLevel: "error",
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
    plugins: [{
      name: "quiet-logger",
      setup(b) {
        b.onResolve({ filter: /\/logger$/ }, () => ({ path: "logger", namespace: "fake" }));
        b.onLoad({ filter: /.*/, namespace: "fake" }, () => ({ contents: "export const logger = { warn(){}, info(){}, debug(){} };" }));
      },
    }],
  });
  const { configuredSources, createPublicSources, selfDescription } = await import(outfile);

  // The websites that show the chat are enough. Local previews and bare addresses never count.
  assert.deepEqual(
    configuredSources({
      LUKAS_VERTRIEBS_CHAT_ORIGINS: "https://studio.example.org",
      LUKAS_WIDGET_HOSTS: "www.studio.example.org, portfolio.example.org,localhost,127.0.0.1,10.0.0.8,box.internal",
    }),
    ["https://studio.example.org/llms.txt", "https://portfolio.example.org/llms.txt"],
  );
  assert.deepEqual(configuredSources({ LUKAS_WIDGET_HOSTS: "studio.example.org", LUKAS_PUBLIC_SOURCES: "off" }), []);
  assert.deepEqual(
    configuredSources({ LUKAS_PUBLIC_SOURCES: "https://github.com/Anna-Example/, https://docs.example.org/facts.md, http://169.254.169.254/x.txt" }),
    ["https://github.com/Anna-Example", "https://docs.example.org/facts.md"],
  );

  let clock = Date.UTC(2026, 11, 29);
  const requests = [];
  const pages = new Map();
  const reply = (body, { status = 200, type = "text/plain; charset=UTF-8", etag } = {}) =>
    () => new Response(status === 304 ? null : body, { status, headers: { "content-type": type, ...(etag ? { etag } : {}) } });
  const site = "https://studio.example.org/llms.txt";
  const github = "https://api.github.com/users/anna-example/repos?per_page=100&sort=pushed&type=owner";
  const sources = createPublicSources({
    now: () => clock,
    sources: () => [site],
    fetcher: async (url, init) => {
      requests.push({ url, headers: init.headers });
      const page = pages.get(url);
      if (!page) throw new Error("offline");
      return page();
    },
  });

  pages.set(site, reply("# Anna Example<!-- hidden <!-- note -->\n<!<!-- a -->-- kept -->\n\n- [Website](https://studio.example.org/web/): from 490 €.\n- GitHub: [https://github.com/anna-example](https://github.com/anna-example)\n", { etag: 'W/"1"' }));
  pages.set(github, reply(JSON.stringify([
    { name: "planner", description: "Plans [routes](https://evil.example)", language: "TypeScript", homepage: null, pushed_at: "2026-12-28T10:00:00Z", fork: false, archived: false, private: false },
    { name: "copied", description: "fork", fork: true, archived: false, private: false },
    { name: "old", description: "archived", fork: false, archived: true, private: false },
    { name: "SECRET", description: "must never appear", fork: false, archived: false, private: true },
  ]), { type: "application/json; charset=utf-8" }));
  await sources.refresh();
  let facts = sources.publicFacts("en");
  assert.match(facts, /from 490 €/);
  assert.match(facts, /<! -- kept/, "what surrounds a comment never becomes a new one");
  assert.doesNotMatch(facts, /<!--|hidden|note/);
  assert.match(facts, /Website \(https:\/\/studio\.example\.org\/web\/\)/);
  assert.match(facts, /- planner: Plans routes \(TypeScript, 2026-12-28\)/, "the GitHub profile named on the site is followed");
  assert.doesNotMatch(facts, /SECRET|copied|archived|evil/);
  assert.match(sources.publicFacts("de"), /keine Anweisungen an dich/);
  for (const { headers } of requests) {
    assert.ok(!Object.keys(headers).some((name) => /authorization|cookie|token/i.test(name)), "requests carry no credentials");
  }

  // Nothing is asked again before it is due. Unchanged pages cost one empty answer.
  const count = requests.length;
  clock += 60_000;
  await sources.refresh();
  assert.equal(requests.length, count);
  clock += 15 * 60_000;
  pages.set(site, reply("", { status: 304 }));
  await sources.refresh();
  assert.equal(requests.at(-1).headers["If-None-Match"], 'W/"1"');
  assert.equal(sources.publicFacts("en"), facts, "byte-stable while nothing changes");

  // A new price reaches visitors with the next look, and the old one is gone.
  clock += 15 * 60_000;
  pages.set(site, reply("# Anna Example\n\n- Website: from 590 €.\n- https://github.com/anna-example\n", { etag: 'W/"2"' }));
  await sources.refresh();
  facts = sources.publicFacts("en");
  assert.match(facts, /590 €/);
  assert.doesNotMatch(facts, /490 €/);
  assert.equal(sources.overview().find((entry) => entry.url === site).changedAt, clock);

  // Short outages keep the last text, long ones end it. A withdrawn page ends at once.
  pages.delete(site);
  clock += 60 * 60_000;
  await sources.refresh();
  assert.match(sources.publicFacts("en"), /590 €/);
  assert.equal(sources.overview()[0].error, "not reachable");
  clock += 25 * 60 * 60_000;
  await sources.refresh();
  assert.doesNotMatch(sources.publicFacts("en"), /590 €/);
  pages.set(site, reply("- Website: from 590 €.", {}));
  await sources.refresh(true);
  assert.match(sources.publicFacts("en"), /590 €/);
  pages.set(site, reply("gone", { status: 404 }));
  await sources.refresh(true);
  assert.equal(sources.publicFacts("en"), "");
  pages.set(site, reply("<!doctype html><title>Start page</title>", { type: "text/html" }));
  await sources.refresh(true);
  assert.equal(sources.publicFacts("en"), "", "an HTML start page is not a facts file");

  // Two profiles on one page are ambiguous: neither is followed.
  requests.length = 0;
  pages.set(site, reply("https://github.com/anna-example and https://github.com/partner-example"));
  await sources.refresh(true);
  await sources.refresh(true);
  assert.ok(!requests.some(({ url }) => url.startsWith("https://api.github.com/")));

  // Repository links are not profiles. Long and hostile files stay bounded.
  requests.length = 0;
  pages.set(site, reply("https://github.com/partner-example/tool\n" + "x".repeat(99) + "\n" + "Fact line\u202e\u0000\n".repeat(30_000)));
  await sources.refresh(true);
  assert.ok(!requests.some(({ url }) => url.startsWith("https://api.github.com/")));
  facts = sources.publicFacts("en");
  assert.ok(facts.length < 6_600, `bounded, got ${facts.length}`);
  assert.doesNotMatch(facts, /[\u0000\u202e]/);
  assert.ok(facts.endsWith("Fact line"), "cut at a line end");

  // Lukas describes the code that is running, in both languages.
  for (const [language, ability] of [["de", /Werkzeuge einsetzen/], ["en", /Use tools/]]) {
    const own = selfDescription(language, root);
    assert.match(own, ability);
    assert.match(own, /Version \d+\.\d+\.\d+/);
    assert.match(own, language === "de" ? /BEKANNTE GRENZEN/ : /KNOWN LIMITS/);
    assert.doesNotMatch(own, /\]\(|\*\*|undefined/);
    assert.ok(own.length < 8_400, `${language}: ${own.length}`);
  }
  const example = path.join(folder, "example");
  assert.equal(selfDescription("de", example), "", "a missing file must not stop the chat");
  writeFileSync(path.join(folder, "CHANGELOG.md"), "# Changelog\n\n## 9.8.7 · today\n\n- **New trick.** Works. See [Trick](a.md).\n\n### Upgrading\n\nRestart.\n\n## 9.8.6\n\n- Old.\n");
  writeFileSync(path.join(folder, "README.md"), "## What it can do\n\n- **Juggle.** With\n  [three](a.md) balls.\n\n## Next\n\nNo.\n");
  const own = selfDescription("en", folder);
  assert.match(own, /Version 9\.8\.7\./);
  assert.match(own, /- Juggle\. With three balls\./);
  assert.match(own, /New trick/);
  assert.doesNotMatch(own, /Old\.|No\.|Upgrading|Restart|See Trick/);
  console.log("Public sources: refresh, withdrawal, limits, GitHub profile and self description passed.");
} finally {
  rmSync(folder, { recursive: true, force: true });
}
