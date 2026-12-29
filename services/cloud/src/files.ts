// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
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

export const describe = (file: StoredFile) => ({
  id: file.id, messageId: file.message_id, filename: file.filename, mimeType: file.mime_type, sizeBytes: file.size_bytes,
  kind: PICTURES.has(file.mime_type) ? "image" : file.mime_type === "application/pdf" ? "pdf" : "text",
  url: "/api/attachments/file/" + file.id, createdAt: file.created_at.toISOString(),
});
export const kindOf = (file: Pick<StoredFile, "mime_type">) => (PICTURES.has(file.mime_type) ? "image" : file.mime_type === "application/pdf" ? "pdf" : "text");

/** The way the providers take a file. Text goes in as text, cut where it would eat up the whole question. */
export function partOf(file: LoadedFile, textLimit: number): Record<string, unknown> {
  if (isText(file.mime_type)) {
    const text = file.data.toString("utf8");
    return { type: "text", text: `File "${file.filename}":\n${text.slice(0, textLimit)}${text.length > textLimit ? "\n[...]" : ""}` };
  }
  const address = `data:${file.mime_type};base64,${file.data.toString("base64")}`;
  return PICTURES.has(file.mime_type) ? { type: "image_url", image_url: { url: address } } : { type: "file", file: { filename: file.filename, file_data: address } };
}

export const usedStorage = async (db: Db, account: string): Promise<number> =>
  (await db.query<{ size: number }>("SELECT coalesce(sum(f.size_bytes),0)::float8 AS size FROM files f JOIN conversations c ON c.id=f.conversation_id WHERE c.account_id=$1", [account])).rows[0].size;
