// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { crc32, deflateSync } from "node:zlib";
import { partOf } from "./files";
import { extractionFile, extractionInput, MODAL_MEDIA_BYTES } from "./modal-media";

const upload = (originalname: string, mimetype: string, buffer: Buffer) =>
  ({ originalname, mimetype, size: buffer.length, buffer });

function wave(size: number) {
  const b = Buffer.alloc(size);
  b.write("RIFF");
  b.writeUInt32LE(size - 8, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(16000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(size - 44, 40);
  return b;
}

function png(width: number, height: number) {
  const chunk = (name: string, data: Buffer) => {
    const b = Buffer.alloc(data.length + 12);
    b.writeUInt32BE(data.length);
    b.write(name, 4);
    data.copy(b, 8);
    b.writeUInt32BE(crc32(b.subarray(4, -4)), b.length - 4);
    return b;
  };
  const dimensions = Buffer.alloc(13);
  dimensions.writeUInt32BE(width);
  dimensions.writeUInt32BE(height, 4);
  dimensions[8] = 8;
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", dimensions),
    chunk("IDAT", deflateSync(Buffer.alloc(2))), chunk("IEND", Buffer.alloc(0))]);
}

test("only bytes and the validated MIME type pass to the worker", () => {
  const b = wave(100);
  const source = upload("private.wav", "audio/x-wav", b);
  assert.deepEqual(extractionInput("whisper", source), { mime: "audio/wav", data: b.toString("base64") });
  assert.equal(extractionInput("ocr", source), undefined);
  assert.equal(extractionInput("whisper", { ...source, size: 1 }), undefined);
  assert.equal(extractionInput("whisper", { ...source, mimetype: "image/png" }), undefined);
  assert.equal(extractionInput("whisper", upload("x.wav", "audio/wav", Buffer.alloc(100))), undefined);
  assert.ok(extractionInput("whisper", upload("x.wav", "audio/wav", wave(MODAL_MEDIA_BYTES))));
  assert.equal(extractionInput("whisper", upload("x.wav", "audio/wav", wave(MODAL_MEDIA_BYTES + 2))), undefined);
});

test("OCR rejects mismatched media, bogus PDFs and excessive pixel grids before dispatch", () => {
  assert.equal(extractionInput("ocr", upload("x.png", "image/png", png(1, 1)))?.mime, "image/png");
  assert.equal(extractionInput("ocr", upload("x.png", "image/png", png(4000, 3001))), undefined);
  assert.equal(extractionInput("ocr", upload("x.pdf", "application/pdf", png(1, 1))), undefined);
  assert.equal(extractionInput("ocr", upload("x.txt", "text/plain", Buffer.from("data"))), undefined);
  assert.equal(extractionInput("ocr", upload("x.pdf", "application/pdf", Buffer.from("%PDF-1.6\n%%EOF\n")))?.mime, "application/pdf");
});

test("chat receives ordinary text, never raw media or unvalidated worker output", () => {
  for (const invalid of [undefined, "", "   ", "a\0b", { url: "untrusted" }, "x".repeat(16_001)])
    assert.equal(extractionFile("ocr", invalid), undefined);
  const result = extractionFile("whisper", "Übung")!;
  assert.equal(result.size, Buffer.byteLength("Übung"));
  const part = partOf({ id: 1, message_id: 2, created_at: new Date(), filename: result.originalname,
    mime_type: result.mimetype, size_bytes: result.size, data: result.buffer }, 1000);
  assert.deepEqual(part, { type: "text", text: 'File "Transcript.txt":\nÜbung' });
});
