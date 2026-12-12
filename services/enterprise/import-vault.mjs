import { readdir, readFile, stat } from "node:fs/promises";
import { resolve, relative, join } from "node:path";
const root = resolve(process.argv[2] || "");
const url = process.env.ENTERPRISE_URL,
  token = process.env.ENTERPRISE_OWNER_TOKEN;
if (!process.argv[2] || !url || !token)
  throw Error("Vault path, ENTERPRISE_URL and ENTERPRISE_OWNER_TOKEN required");
const origin = new URL(url);
if (
  origin.protocol !== "https:" &&
  !(
    origin.protocol === "http:" &&
    ["localhost", "127.0.0.1"].includes(origin.hostname)
  )
)
  throw Error("HTTPS required");
let imported = 0;
async function walk(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".") || e.isSymbolicLink()) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) await walk(p);
    else if (e.isFile() && /\.md$/i.test(e.name)) {
      if ((await stat(p)).size > 100000) {
        console.log("Skipped oversized file:", relative(root, p));
        continue;
      }
      const body = await readFile(p, "utf8");
      if (!body.trim()) continue;
      const r = await fetch(new URL("/api/docs", origin), {
        method: "POST",
        redirect: "error",
        headers: {
          authorization: "Bearer " + token,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          title: relative(root, p),
          source: "obsidian:" + relative(root, p).replaceAll("\\", "/"),
          content: body,
          roles: [],
        }),
        signal: AbortSignal.timeout(30000),
      });
      if (!r.ok)
        throw Error(
          "Import failed for " + relative(root, p) + " (HTTP " + r.status + ")",
        );
      imported++;
    }
  }
}
await walk(root);
console.log("Imported/updated actual documents:", imported);
