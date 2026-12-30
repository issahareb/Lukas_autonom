// SPDX-License-Identifier: AGPL-3.0-only
// Offline distribution checks. A successful check is not legal clearance.
import { projectLicense } from "./check-spdx.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (path) => readFileSync(join(root, path), "utf8");
const json = (path) => JSON.parse(read(path));
const hash = (data) => createHash("sha256").update(data).digest("hex");
const allow = new Set([
  "MIT",
  "ISC",
  "MIT-0",
  "BlueOak-1.0.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "Apache-2.0",
  "0BSD",
  "CC0-1.0",
  "Python-2.0",
  "Unlicense",
  "(MIT OR EUPL-1.1+)",
]);
const lf = "d06b5d27bbbbe22c36b1fd88406b1208876e2d37d795f5b8eaed951a459a3111";
const crlf = "7c28463b739e2e73a49bf127d0bda427f8c55f0b37365a044c3c3f254716118b";
// Pinned to the archive and verified LICENSE bytes, never a package-name guess.
const exceptions = json("scripts/license-evidence.json");
export function licenseFor(name, entry, licenseText) {
  const id = name + "@" + entry.version;
  const url = new URL(entry.resolved);
  assert.equal(
    url.href,
    "https://registry.npmjs.org/" +
      name +
      "/-/" +
      name.split("/").pop() +
      "-" +
      entry.version +
      ".tgz",
    "Unreviewed source: " + id,
  );
  assert.match(entry.integrity ?? "", /^sha512-[A-Za-z0-9+/]{86}==$/, id);
  if (!entry.license) {
    const evidence = exceptions[id];
    assert(
      evidence && evidence.integrity === entry.integrity,
      "No verified license: " + id,
    );
    if (licenseText !== undefined)
      assert.equal(hash(licenseText), evidence.crlf ? crlf : lf, id);
    return "MIT";
  }
  if (
    entry.license === "MPL-2.0" &&
    (id === "mediabunny@1.66.8" ||
      id === "ical.js@2.2.1" ||
      /^lightningcss(?:-[a-z0-9-]+)?@1\.32\.0$/.test(id))
  )
    return entry.license;
  if (entry.license === "CC-BY-4.0" && id === "caniuse-lite@1.0.30001810")
    return entry.license;
  if (entry.license === "MIT AND ISC" && id === "victory-vendor@36.9.2")
    return entry.license;
  assert(
    allow.has(entry.license),
    "Review license: " + id + " " + entry.license,
  );
  return entry.license;
}

export function source(env = process.env) {
  const custom = env.LUKAS_SOURCE_URL;
  const strict = env.LUKAS_REQUIRE_PINNED_SOURCE === "1";
  if (custom) {
    const url = new URL(custom);
    assert(
      url.protocol === "https:" &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash,
      "Use a public HTTPS source URL without credentials or temporary tokens",
    );
    if (strict && url.hostname === "github.com") {
      assert(
        /^\/[^/]+\/[^/]+\/(?:tree\/[0-9a-f]{40}\/?|archive\/[0-9a-f]{40}\.(?:tar\.gz|zip))$/.test(
          url.pathname,
        ),
        "Use an immutable GitHub tree or archive with the full commit SHA",
      );
    }
    return url.href;
  }
  const railway = !env.SOURCE_COMMIT && env.RAILWAY_GIT_COMMIT_SHA;
  let revision = env.SOURCE_COMMIT || railway || env.GITHUB_SHA;
  // Never publish the name of a private fork or point its users to upstream.
  if (railway && (env.RAILWAY_GIT_REPO_OWNER || env.RAILWAY_GIT_REPO_NAME)) {
    assert(
      env.RAILWAY_GIT_REPO_OWNER?.toLowerCase() === "issahareb" &&
        env.RAILWAY_GIT_REPO_NAME?.toLowerCase() === "lukas_autonom",
      "Set LUKAS_SOURCE_URL for a different Railway repository",
    );
  }
  if (!revision && !strict && existsSync(join(root, ".git"))) {
    revision = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: root,
      encoding: "utf8",
    }).trim();
  }
  if (revision || strict) {
    assert.match(
      revision || "",
      /^[a-f0-9]{40}$/,
      "Supply a full SOURCE_COMMIT or a matching LUKAS_SOURCE_URL",
    );
  }
  return (
    "https://github.com/issahareb/Lukas_autonom/tree/" + (revision || "main")
  );
}

const supplied =
  /^(?:@orval\/[^/]+|orval|@esbuild\/[^/]+|@rollup\/rollup-[^/]+|@scalar\/openapi-types|@napi-rs\/lzma-[^/]+|@drizzle-team\/brocli|drizzle-(?:kit|orm|zod)|embla-carousel(?:-react|-reactive-utils)?|pg-types|pgpass|cookie-signature|remeda|saxes|react-remove-scroll-bar|stackback|undici-types|victory-vendor|wouter)$/;
const noticePattern =
  /^(?:licen[cs]e(?:s)?|copying|notice|copyright)(?:[._-].*)?$/i;

function collect(path, texts) {
  for (const f of readdirSync(join(root, path), { withFileTypes: true })) {
    if (
      !f.isFile() ||
      !noticePattern.test(f.name) ||
      /\.(?:js|ts|json|map)$/i.test(f.name)
    )
      continue;
    const value = read(join(path, f.name)).trim();
    if (value) texts.add(value);
  }
}

export function inventory() {
  const third = read("THIRD_PARTY_NOTICES.txt");
  assert(
    third.includes("Copyright (c) 2023 shadcn") &&
      third.includes("Permission is hereby granted"),
  );
  assert.match(read("LICENSE"), /GNU AFFERO GENERAL PUBLIC LICENSE/);
  assert.match(read("NOTICE"), /Issa Hareb/);
  for (const f of ["LICENSE", "NOTICE"])
    assert.equal(read("services/browser/" + f), read(f), f);
  assert.equal(
    hash(read("lib/lukas-core/LICENSE")),
    "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30",
  );
  assert.match(read("lib/lukas-core/NOTICE"), /Issa Hareb/);
  const items = [],
    texts = new Map();
  let checked = 0;
  for (const base of ["", "services/browser/"]) {
    const lock = json(base + "package-lock.json");
    assert.equal(lock.lockfileVersion, 3);
    for (const [dir, entry] of Object.entries(lock.packages)) {
      if (!dir.includes("node_modules/")) {
        const path = join(base, dir, "package.json").replaceAll("\\", "/");
        const expected = projectLicense(path);
        assert.equal(json(path).license, expected, path);
        if (!base || entry.license) assert.equal(entry.license, expected, path);
        continue;
      }
      if (entry.link) {
        assert(
          !base &&
            Object.hasOwn(lock.packages, entry.resolved) &&
            !entry.resolved.includes("node_modules/"),
        );
        continue;
      }
      const path = base + dir;
      const name = dir.split("node_modules/").pop();
      assert(
        !/^(?:@replit\/|ffmpeg-static$|@ffmpeg-installer\/)/.test(name),
        path,
      );
      const installed = existsSync(join(root, path, "package.json"));
      const license = licenseFor(
        name,
        entry,
        !entry.license && installed ? read(path + "/LICENSE") : undefined,
      );
      checked++;
      if (base || !installed) continue;
      const pkg = json(path + "/package.json");
      assert.equal(pkg.name, name, path);
      assert.equal(pkg.version, entry.version, path);
      assert.equal(pkg.license, entry.license, path);
      const found = new Set();
      collect(path, found);
      if (name === "victory-vendor") {
        for (const dir of readdirSync(join(root, path, "lib-vendor"), {
          withFileTypes: true,
        }))
          if (dir.isDirectory())
            collect(join(path, "lib-vendor", dir.name), found);
      }
      if (!found.size && !supplied.test(name))
        throw Error("Missing license text: " + path);
      const refs = [...found].map((body) => {
        if (!texts.has(body)) texts.set(body, texts.size + 1);
        return texts.get(body);
      });
      items.push(
        [
          name +
            "@" +
            pkg.version +
            "  " +
            license +
            "  " +
            (refs.length ? "§ " + refs.join(", ") : "Supplement"),
          entry.resolved,
          entry.integrity,
          pkg.repository?.url ?? pkg.repository,
        ]
          .filter((v) => typeof v === "string")
          .join("\n"),
      );
    }
  }
  assert(items.length > 0, "Run npm ci first");
  console.log(
    "License metadata:",
    checked,
    "external lock entries,",
    items.length,
    "installed app paths",
  );
  return (
    [
      "L.U.K.A.S. — Source code / Quellcode",
      source(),
      "Standard Docker: FFmpeg source, patches, SHA256SUMS and Debian packaging in /usr/src/lukas/ffmpeg. System package versions in /usr/src/lukas/packages.tsv. See DISTRIBUTION.md.",
      read("NOTICE"),
      read("LICENSE"),
      read("lib/lukas-core/NOTICE"),
      read("lib/lukas-core/LICENSE"),
      read("artifacts/lukas-ui/public/fonts/OFL-Manrope.txt"),
      third,
      "caniuse-lite: Can I use data by Alexis Deveria and contributors, packaged by caniuse-lite. https://caniuse.com/ · https://creativecommons.org/licenses/by/4.0/",
      "Mediabunny 1.66.8 · MPL-2.0 · Unmodified source: https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.8.tgz",
      "MPL sources: https://github.com/mozilla-comm/ical.js/tree/v2.2.1 and https://github.com/parcel-bundler/lightningcss/tree/v1.32.0",
      "Installed npm packages, including development tools. Each archive link identifies the packaged version.",
      ...items,
      ...Array.from(texts, ([body, id]) => "§ " + id + "\n" + body),
    ].join("\n\n") + "\n"
  );
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const result = inventory();
  if (process.argv[2]) writeFileSync(resolve(process.argv[2]), result);
}
