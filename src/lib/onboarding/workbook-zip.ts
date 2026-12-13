import { inflateRawSync } from "node:zlib";
import { zipSync } from "fflate";

// Two sheets with at most 200 rows do not need large ZIP members. Bound both
// advertised sizes and actual inflation before SheetJS reads any XML.
export const WORKBOOK_ZIP_LIMITS = {
  entries: 128,
  entryBytes: 2 * 1024 * 1024,
  totalBytes: 8 * 1024 * 1024,
} as const;

type Entry = {
  name: string;
  offset: number;
  end: number;
  dataStart: number;
  compressedBytes: number;
  expandedBytes: number;
  method: number;
  crc: number;
};

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++)
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let value = 0xffffffff;
  for (const byte of bytes)
    value = CRC_TABLE[(value ^ byte) & 0xff]! ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

function invalid(): never {
  throw new Error("workbook_content_invalid");
}

function tooLarge(): never {
  throw new Error("workbook_size_invalid");
}

/**
 * Check the complete ZIP directory, inflate each member with a native output
 * ceiling, then rebuild a stored ZIP. SheetJS only sees the checked bytes; a
 * lying size, duplicate path, or local/central disagreement cannot make its
 * independent ZIP parser expand or select a different member.
 * ZIP64, encryption and split archives are unnecessary for this small format.
 */
export function prepareWorkbookZip(bytes: Uint8Array): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (offset: number) => view.getUint16(offset, true);
  const u32 = (offset: number) => view.getUint32(offset, true);
  let footer = -1;
  for (
    let index = bytes.length - 22;
    index >= Math.max(0, bytes.length - 65_557);
    index--
  ) {
    if (
      u32(index) === 0x06054b50 &&
      index + 22 + u16(index + 20) === bytes.length
    ) {
      footer = index;
      break;
    }
  }
  if (footer < 0) invalid();
  const count = u16(footer + 10);
  const directoryBytes = u32(footer + 12);
  const directory = u32(footer + 16);
  if (
    u16(footer + 4) !== 0 ||
    u16(footer + 6) !== 0 ||
    u16(footer + 8) !== count ||
    count === 0 ||
    count === 0xffff ||
    directory === 0xffffffff ||
    directoryBytes === 0xffffffff ||
    directory + directoryBytes !== footer
  )
    invalid();
  if (count > WORKBOOK_ZIP_LIMITS.entries) tooLarge();

  const checkExtra = (start: number, length: number) => {
    const end = start + length;
    for (let offset = start; offset < end; ) {
      if (offset + 4 > end) invalid();
      const tag = u16(offset);
      const size = u16(offset + 2);
      if (tag === 0x0001 || offset + 4 + size > end) invalid();
      offset += 4 + size;
    }
  };
  const entries: Entry[] = [];
  const names = new Set<string>();
  let cursor = directory;
  let expandedTotal = 0;
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > footer || u32(cursor) !== 0x02014b50) invalid();
    const flags = u16(cursor + 8);
    const method = u16(cursor + 10);
    const crc = u32(cursor + 16);
    const compressedBytes = u32(cursor + 20);
    const expandedBytes = u32(cursor + 24);
    const nameBytes = u16(cursor + 28);
    const extraBytes = u16(cursor + 30);
    const commentBytes = u16(cursor + 32);
    const offset = u32(cursor + 42);
    const next = cursor + 46 + nameBytes + extraBytes + commentBytes;
    if (
      next > footer ||
      u16(cursor + 34) !== 0 ||
      (flags & ~0x080e) !== 0 ||
      (method !== 0 && method !== 8) ||
      compressedBytes === 0xffffffff ||
      expandedBytes === 0xffffffff ||
      offset === 0xffffffff ||
      nameBytes === 0 ||
      nameBytes > 512
    )
      invalid();
    expandedTotal += expandedBytes;
    if (
      expandedBytes > WORKBOOK_ZIP_LIMITS.entryBytes ||
      expandedTotal > WORKBOOK_ZIP_LIMITS.totalBytes
    )
      tooLarge();
    const rawName = bytes.subarray(cursor + 46, cursor + 46 + nameBytes);
    // OpenXML package paths are ASCII; user-facing text lives inside the XML.
    if (rawName.some((value) => value < 0x20 || value > 0x7e)) invalid();
    const name = Buffer.from(rawName).toString("ascii");
    const segments = name.replace(/\/$/, "").split("/");
    if (
      name.includes("\\") ||
      name.includes(":") ||
      segments.some((part) => !part || part === "." || part === "..") ||
      names.has(name.toLowerCase())
    )
      invalid();
    names.add(name.toLowerCase());
    checkExtra(cursor + 46 + nameBytes, extraBytes);

    if (
      offset + 30 > directory ||
      u32(offset) !== 0x04034b50 ||
      u16(offset + 6) !== flags ||
      u16(offset + 8) !== method
    )
      invalid();
    const localNameBytes = u16(offset + 26);
    const localExtraBytes = u16(offset + 28);
    const dataStart = offset + 30 + localNameBytes + localExtraBytes;
    let end = dataStart + compressedBytes;
    if (
      localNameBytes !== nameBytes ||
      dataStart > directory ||
      end > directory ||
      !rawName.every((value, at) => bytes[offset + 30 + at] === value)
    )
      invalid();
    checkExtra(offset + 30 + localNameBytes, localExtraBytes);
    const deferred = (flags & 8) !== 0;
    for (const [position, expected] of [
      [14, crc],
      [18, compressedBytes],
      [22, expandedBytes],
    ]) {
      const local = u32(offset + position!);
      if (local !== expected && !(deferred && local === 0)) invalid();
    }
    if (deferred) {
      if (end + 12 > directory) invalid();
      if (u32(end) === 0x08074b50) end += 4;
      if (
        end + 12 > directory ||
        u32(end) !== crc ||
        u32(end + 4) !== compressedBytes ||
        u32(end + 8) !== expandedBytes
      )
        invalid();
      end += 12;
    }
    if (method === 0 && compressedBytes !== expandedBytes) invalid();
    entries.push({
      name,
      offset,
      end,
      dataStart,
      compressedBytes,
      expandedBytes,
      method,
      crc,
    });
    cursor = next;
  }
  if (cursor !== footer) invalid();
  const ranges = [...entries].sort((left, right) => left.offset - right.offset);
  for (let index = 1; index < ranges.length; index++)
    if (ranges[index]!.offset < ranges[index - 1]!.end) invalid();

  const checked: Record<string, Uint8Array> = Object.create(null);
  for (const entry of entries) {
    const compressed = bytes.subarray(
      entry.dataStart,
      entry.dataStart + entry.compressedBytes,
    );
    let content: Uint8Array;
    try {
      content =
        entry.method === 0
          ? compressed
          : inflateRawSync(compressed, {
              // +1 distinguishes a lying zero/small length without allowing an
              // attacker-controlled allocation beyond the per-entry bound.
              maxOutputLength: Math.min(
                entry.expandedBytes + 1,
                WORKBOOK_ZIP_LIMITS.entryBytes,
              ),
            });
    } catch {
      invalid();
    }
    if (content.length !== entry.expandedBytes || crc32(content) !== entry.crc)
      invalid();
    checked[entry.name] = content;
  }
  return zipSync(checked, { level: 0 });
}
