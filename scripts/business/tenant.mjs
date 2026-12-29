// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Generate separate Enterprise Compose projects. No Docker or network access.
import { readFileSync, writeFileSync, mkdirSync, realpathSync, statSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join, sep } from "node:path";

const source = realpathSync(fileURLToPath(new URL("../../",import.meta.url)));
const slug = /^[a-z][a-z0-9-]{0,30}$/;

export function tenantProject(id, port, accounts) {
  if (typeof id !== "string" || !slug.test(id) ||
      !Number.isInteger(port) || port < 1024 || port > 65535 ||
      !Number.isSafeInteger(accounts) || accounts < 1)
    throw Error("Invalid tenant identifier, port or seat count");
  if (/[\r\n$]/.test(source)) throw Error("Use a checkout path without substitutions");
  let manifest = readFileSync(join(source,"compose.enterprise.yaml"),"utf8");
  function replace(from, to) {
    if (manifest.split(from).length !== 2) throw Error("Review changed Enterprise template");
    manifest = manifest.replace(from,()=>to);
  }
  replace(manifest.split("\n")[0], "# From this private directory run docker compose up --build --wait");
  replace("name: lukas-enterprise\n","name: lukas-tenant-"+id+"\n");
  replace("      context: .\n","      context: "+JSON.stringify(source)+"\n");
  replace("      - path: ./.env.enterprise\n        required: false",
    "      - path: ./private.env\n        required: true");
  replace("      ENTERPRISE_MODE: standard",[
    "      ENTERPRISE_MODE: standard",
    '      ENTERPRISE_ACCOUNT_LIMIT: "'+accounts+'"',
    '      LUKAS_REQUIRE_MODEL_BUDGET: "true"',
  ].join("\n"));
  replace("127.0.0.1:8081:8080","127.0.0.1:"+port+":8080");
  return manifest;
}

export function prepare(root,id,port,accounts) {
  const manifest = tenantProject(id,port,accounts);
  const target = realpathSync(root);
  const stat = statSync(target);
  if (!stat.isDirectory() || (stat.mode & 0o077) || stat.uid !== process.getuid() ||
      target === source || target.startsWith(source+sep))
    throw Error("Use a private operator-owned directory outside the checkout");
  // Exclusive creation. An interrupted provision cannot replace a live installation.
  const path = join(target,id);
  mkdirSync(path,{mode:0o700});
  const write = (name,data) => writeFileSync(join(path,name),data,{flag:"wx",mode:0o600});
  write("private.env","# Tenant-specific settings only. Keep credentials outside version control.\n");
  write("compose.yaml",manifest);
  return path;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , root,id,port,seats] = process.argv;
  if (process.argv.length !== 6 || !/^[1-9][0-9]*$/.test(port) || !/^[1-9][0-9]*$/.test(seats))
    throw Error("Usage: tenant.mjs PRIVATE_ROOT TENANT_ID LOCAL_PORT ACCOUNTS");
  console.log(prepare(root,id,Number(port),Number(seats)));
}
