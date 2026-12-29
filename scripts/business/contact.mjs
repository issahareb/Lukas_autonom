// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Operator-only. No model-visible credentials, generic URL, lists, writes or automatic retries.
import { pathToFileURL } from "node:url";

const positive = /^[1-9][0-9]{0,18}$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const domain = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const byId = {
  lexware: {
    path: id => "https://api.lexware.io/v1/contacts/" + id,
    row: data => data,
    label: row => row.company?.name ?? join(row.person?.firstName, row.person?.lastName),
  },
  sevdesk: {
    path: id => "https://my.sevdesk.de/api/v1/Contact/" + id,
    row: data => Array.isArray(data.objects) ? (data.objects.length === 1 ? data.objects[0] : null) : data.objects,
    label: row => join(row.surename, row.name),
  },
  hubspot: {
    path: id => "https://api.hubapi.com/crm/v3/objects/contacts/" + id + "?properties=firstname,lastname",
    row: data => data,
    label: row => join(row.properties?.firstname, row.properties?.lastname),
  },
  pipedrive: {
    path: (id, company) => "https://" + company + ".pipedrive.com/api/v2/persons/" + id,
    row: data => data.success === true ? data.data : null,
    label: row => row.name,
  },
};

function join(...names) {
  return names.filter(value => typeof value === "string" && value.trim()).join(" ").trim();
}

async function parse(response) {
  if (response.status !== 200 || !/^application\/json(?:;|$)/i.test(response.headers.get("content-type") ?? "")) {
    await response.body?.cancel();
    throw Error("Provider rejected the lookup");
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 262144) throw Error("Invalid response size");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export async function lookup({ provider, id, company, token }, transport = fetch) {
  if (typeof provider !== "string" || !Object.hasOwn(byId, provider) ||
      typeof id !== "string" || !(provider === "lexware" ? uuid : positive).test(id) ||
      typeof token !== "string" || !/^[!-~]{1,4096}$/.test(token) ||
      (provider === "pipedrive" && (typeof company !== "string" || !domain.test(company))))
    throw Error("Invalid contact lookup configuration");
  const adapter = byId[provider];
  const auth = provider === "pipedrive" ? { "x-api-token":token } :
    { Authorization:provider === "sevdesk" ? token : "Bearer " + token };
  try {
    const response = await transport(adapter.path(id, company), {
      method:"GET", redirect:"error", signal:AbortSignal.timeout(10000),
      headers:{ Accept:"application/json", ...auth },
    });
    const data = await parse(response);
    const row = adapter.row(data);
    if (!row || (typeof row.id !== "string" && !Number.isSafeInteger(row.id)) ||
        String(row.id) !== id || row.archived === true || row.active === false)
      throw Error("Record mismatch");
    const displayName = adapter.label(row);
    if (typeof displayName !== "string" || !displayName.trim() || displayName.length > 200 ||
        /[\p{Cc}\p{Cf}]/u.test(displayName) || displayName.includes(token))
      throw Error("Invalid contact label");
    return { provider, id, displayName };
  } catch {
    // Network exceptions and provider bodies may contain credentials or personal data.
    throw Error("Contact lookup failed. Check access and record identity.");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , mode, provider, id] = process.argv;
  if (mode !== "--live" || process.argv.length !== 5 || !Object.hasOwn(byId, provider)) {
    console.error("One authorized read only. Usage: contact.mjs --live PROVIDER RECORD_ID");
    process.exitCode = 2;
  } else {
    try {
      const token = process.env["LUKAS_" + provider.toUpperCase() + "_CONTACT_TOKEN"];
      const result = await lookup({provider,id,token,company:process.env.LUKAS_PIPEDRIVE_COMPANY});
      console.log(JSON.stringify(result));
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}
