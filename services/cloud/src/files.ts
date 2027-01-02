// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { isUtf8 } from "node:buffer";
import { attachmentContent } from "../../../artifacts/api-server/src/lib/attachment-content";
import type { Db } from "./db";

export type StoredFile = { id: number; message_id: number | null; filename: string; mime_type: string; size_bytes: number; created_at: Date };
export type LoadedFile = StoredFile & { data: Buffer };
const PICTURES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const isText = (type: string) => type.startsWith("text/") || type === "application/json";

/** The type is read from the content. A name or a header can claim anything. */
export function readType(name: string, declared: string, data: Buffer): string | undefined {
  try {
    const type = attachmentContent(name, declared, data);
    return PICTURES.has(type) || type === "application/pdf" || isText(type) ? type : undefined;
  } catch { return; }
}

const OFFICE: Record<string, string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation", zip: "application/zip",
};
/** What Lukas may hand out from his computer. More than he can read himself. */
export function givenType(name: string, data: Buffer): string | undefined {
  const ending = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  if (Object.hasOwn(OFFICE, ending)) return data.subarray(0, 4).toString("latin1") === "PK\u0003\u0004" ? OFFICE[ending] : undefined;
  const known = readType(name, "", data);
  if (known) return known;
  try { if (ending === "mp4" && attachmentContent(name, "", data) === "video/mp4") return "video/mp4"; } catch { return; }
  // A program or a table with an ending that nobody knows is still text.
  return data.includes(0) || !isUtf8(data) || ["pdf", "png", "jpg", "jpeg", "gif", "webp", "mp4", "svg"].includes(ending) ? undefined : "text/plain";
}

export const describe = (file: StoredFile) => ({
  id: file.id, messageId: file.message_id, filename: file.filename, mimeType: file.mime_type, sizeBytes: file.size_bytes,
  kind: kindOf(file),
  url: "/api/attachments/file/" + file.id, createdAt: file.created_at.toISOString(),
});
export const kindOf = (file: Pick<StoredFile, "mime_type">) => (PICTURES.has(file.mime_type) ? "image" : file.mime_type === "application/pdf" ? "pdf" : isText(file.mime_type) ? "text" : "file");

/** The way the providers take a file. Text goes in as text, cut where it would eat up the whole question. */
export function partOf(file: LoadedFile, textLimit: number): Record<string, unknown> {
  if (isText(file.mime_type)) {
    const text = file.data.toString("utf8");
    return { type: "text", text: `File "${file.filename}":\n${text.slice(0, textLimit)}${text.length > textLimit ? "\n[...]" : ""}` };
  }
  const address = `data:${file.mime_type};base64,${file.data.toString("base64")}`;
  return PICTURES.has(file.mime_type) ? { type: "image_url", image_url: { url: address } } : { type: "file", file: { filename: file.filename, file_data: address } };
}

/** The files of an answer go with it. */
export async function handOver(db: Db, conversation: number, message: number, files: Array<{ name: string; type: string; data: Buffer; layout?: string }>): Promise<void> {
  for (const { name, type, data, layout } of files) await db.query("INSERT INTO files(conversation_id,message_id,filename,mime_type,size_bytes,data,pdf_layout) VALUES($1,$2,$3,$4,$5,$6,$7)", [conversation, message, name, type, data.length, data, layout ?? null]);
}

export const chatStorage = async (db: Db, account: string): Promise<number> =>
  (await db.query<{ size: number }>("SELECT coalesce(sum(f.size_bytes::bigint + coalesce(octet_length(f.pdf_layout),0)),0)::float8 AS size FROM files f JOIN conversations c ON c.id=f.conversation_id WHERE c.account_id=$1", [account])).rows[0].size;

/** Count logical bytes, including incomplete uploads. Compression and chunk
 * sharing never change the quota a person sees. */
export async function usedStorage(db: Db, account: string) {
  const { rows:[row] } = await db.query("SELECT coalesce(sum(bytes),0)::float8 AS bytes FROM vault_files WHERE account_id=$1",[account]);
  return row.bytes + await chatStorage(db, account);
}
