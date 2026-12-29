// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { crc32 } from "node:zlib";
function bounds(type, width, height, orientation = 1) {
    if (!width || !height || width > 65535 || height > 65535 || width * height > 100_000_000)
        return;
    return { type, width, height, orientation };
}
// Read the orientation from IFD0 only. An unknown transform must never support
// a verified point. No thumbnail, nested directory or metadata is forwarded.
function orientation(b) {
    if (b.length < 8)
        return null;
    const endian = b.toString("ascii", 0, 2);
    if (endian !== "II" && endian !== "MM")
        return null;
    const word = (at) => endian === "II" ? b.readUInt16LE(at) : b.readUInt16BE(at);
    if (word(2) !== 42)
        return null;
    const start = endian === "II" ? b.readUInt32LE(4) : b.readUInt32BE(4);
    if (start < 8 || start + 2 > b.length)
        return null;
    const count = word(start);
    if (start + 2 + count * 12 > b.length)
        return null;
    for (let i = 0; i < count; i++) {
        const pos = start + 2 + i * 12;
        if (word(pos) !== 0x0112)
            continue;
        const value = word(pos + 8);
        const entries = endian === "II" ? b.readUInt32LE(pos + 4) : b.readUInt32BE(pos + 4);
        return word(pos + 2) === 3 && entries === 1 && value >= 1 && value <= 8 ? value : null;
    }
    return 1;
}
// Container checks bound decoding work. They do not establish visual meaning.
export function rasterInfo(b) {
    if (b.length < 14)
        return;
    let transform = 1;
    if (b.subarray(0, 16).toString("hex") === "89504e470d0a1a0a0000000d49484452") {
        let pixelBytes = 0, chunks = 0;
        for (let i = 8; i + 12 <= b.length && ++chunks <= 65536;) {
            const length = b.readUInt32BE(i);
            if (i + 12 + length > b.length || crc32(b.subarray(i + 4, i + 8 + length)) !== b.readUInt32BE(i + 8 + length))
                return;
            const name = b.toString("latin1", i + 4, i + 8);
            if (name === "IHDR" && i !== 8)
                return;
            if (name === "eXIf")
                transform = orientation(b.subarray(i + 8, i + 8 + length));
            if (name === "IDAT")
                pixelBytes += length;
            if (name === "IEND") {
                if (length !== 0 || i + 12 !== b.length || !pixelBytes || b[26] !== 0 || b[27] !== 0 || b[28] > 1)
                    return;
                return bounds("image/png", b.readUInt32BE(16), b.readUInt32BE(20), transform);
            }
            i += 12 + length;
        }
    }
    if (b.readUInt16BE(0) === 0xffd8 && b.readUInt16BE(b.length - 2) === 0xffd9) {
        let w = 0, h = 0;
        for (let i = 2; i + 4 < b.length;) {
            if (b[i] !== 0xff)
                return;
            if (b[i + 1] === 0xff) {
                i++;
                continue;
            }
            const marker = b[i + 1], length = b.readUInt16BE(i + 2);
            if (length < 2 || i + 2 + length > b.length - 2)
                return;
            if (marker === 0xe1 && length >= 8 && b.toString("latin1", i + 4, i + 10) === "Exif\0\0")
                transform = orientation(b.subarray(i + 10, i + 2 + length));
            if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
                if (w || length < 11 || length !== 8 + 3 * b[i + 9])
                    return;
                w = b.readUInt16BE(i + 7);
                h = b.readUInt16BE(i + 5);
            }
            if (marker === 0xda) {
                if (length < 8 || length !== 6 + 2 * b[i + 4] || i + 2 + length >= b.length - 2)
                    return;
                return bounds("image/jpeg", w, h, transform);
            }
            i += 2 + length;
        }
    }
    if (/^GIF8[79]a$/.test(b.toString("latin1", 0, 6)) && b.at(-1) === 0x3b && b.indexOf(0x2c, 13) >= 0)
        return bounds("image/gif", b.readUInt16LE(6), b.readUInt16LE(8));
    if (b.length >= 26 && b.toString("latin1", 0, 4) === "RIFF" && b.readUInt32LE(4) + 8 === b.length &&
        b.toString("latin1", 8, 12) === "WEBP" && b.readUInt32LE(16) <= b.length - 20) {
        const kind = b.toString("latin1", 12, 16);
        if (kind === "VP8L" && b[20] === 0x2f)
            return bounds("image/webp", (b.readUInt32LE(21) & 16383) + 1, ((b.readUInt32LE(21) >>> 14) & 16383) + 1);
        if (b.length < 30)
            return;
        if (kind === "VP8 " && b.readUIntBE(23, 3) === 0x9d012a)
            return bounds("image/webp", b.readUInt16LE(26) & 16383, b.readUInt16LE(28) & 16383);
        if (kind === "VP8X" && b.length > 38)
            return bounds("image/webp", b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1, (b[20] & 8) ? null : 1);
    }
    return;
}
