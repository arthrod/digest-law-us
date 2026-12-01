/**
 * Minimal, zero-dependency, byte-deterministic ZIP writer and reader
 * (DEFLATE via node:zlib, fixed DOS timestamp 1980-01-01 00:00:00, Unix
 * 0644 permissions, UTF-8 filename flag).
 */
/* oxlint-disable eslint/no-bitwise, node/no-sync, unicorn/number-literal-case -- binary ZIP/CRC-32 arithmetic, oxfmt lowercase hex, and synchronous in-memory zlib buffer compression */
import { deflateRawSync, inflateRawSync } from "node:zlib";

export interface ZipEntryInput {
  data: Uint8Array;
  name: string;
}

export interface ZipEntryRead {
  crc32: number;
  data: Uint8Array;
  name: string;
}

const CDFH_SIG = 0x02_01_4b_50,
  CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i += 1) {
      let c = i;
      for (let bit = 0; bit < 8; bit += 1) {
        c = (c & 1) === 1 ? 0xed_b8_83_20 ^ (c >>> 1) : c >>> 1;
      }
      table[i] = c >>> 0;
    }
    return table;
  })(),
  DOS_DATE = 0x00_21, // 1980-01-01
  DOS_TIME = 0x00_00, // 00:00:00
  EOCD_SIG = 0x06_05_4b_50,
  FLAG_UTF8 = 0x08_00,
  LFH_SIG = 0x04_03_4b_50,
  METHOD_DEFLATE = 8,
  METHOD_STORE = 0,
  UNIX_FILE_MODE = (0o10_0644 << 16) >>> 0,
  VERSION_EXTRACT = 20,
  VERSION_MADE_BY = (3 << 8) | 20; // Unix + ZIP 2.0

export function crc32(bytes: Uint8Array): number {
  let c = 0xff_ff_ff_ff;
  for (const byte of bytes) {
    c = (CRC_TABLE[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xff_ff_ff_ff) >>> 0;
}

function inflateEntry(
  raw: Uint8Array,
  method: number,
  name: string
): Uint8Array {
  if (method === METHOD_STORE) {
    return new Uint8Array(raw);
  }
  if (method === METHOD_DEFLATE) {
    return new Uint8Array(inflateRawSync(raw));
  }
  throw new Error(`Unsupported ZIP method ${method} for ${name}`);
}

/** Build a deterministic ZIP archive from sorted entries. */
export function buildZip(entries: readonly ZipEntryInput[]): Uint8Array {
  const centralParts: Uint8Array[] = [],
    encoder = new TextEncoder(),
    localParts: Uint8Array[] = [],
    sorted = [...entries].toSorted((a, b) => a.name.localeCompare(b.name));

  let offset = 0;
  for (const entry of sorted) {
    /* oxlint-disable eslint/sort-vars -- local/central views read nameBytes/local/central (TDZ) */
    const compressed = deflateRawSync(entry.data, { level: 9 }),
      crc = crc32(entry.data),
      nameBytes = encoder.encode(entry.name),
      local = new Uint8Array(30 + nameBytes.byteLength),
      localView = new DataView(local.buffer),
      central = new Uint8Array(46 + nameBytes.byteLength),
      centralView = new DataView(central.buffer);
    /* oxlint-enable eslint/sort-vars */

    localView.setUint32(0, LFH_SIG, true);
    localView.setUint16(4, VERSION_EXTRACT, true);
    localView.setUint16(6, FLAG_UTF8, true);
    localView.setUint16(8, METHOD_DEFLATE, true);
    localView.setUint16(10, DOS_TIME, true);
    localView.setUint16(12, DOS_DATE, true);
    localView.setUint32(14, crc, true);
    localView.setUint32(18, compressed.byteLength, true);
    localView.setUint32(22, entry.data.byteLength, true);
    localView.setUint16(26, nameBytes.byteLength, true);
    localView.setUint16(28, 0, true);
    local.set(nameBytes, 30);

    centralView.setUint32(0, CDFH_SIG, true);
    centralView.setUint16(4, VERSION_MADE_BY, true);
    centralView.setUint16(6, VERSION_EXTRACT, true);
    centralView.setUint16(8, FLAG_UTF8, true);
    centralView.setUint16(10, METHOD_DEFLATE, true);
    centralView.setUint16(12, DOS_TIME, true);
    centralView.setUint16(14, DOS_DATE, true);
    centralView.setUint32(16, crc, true);
    centralView.setUint32(20, compressed.byteLength, true);
    centralView.setUint32(24, entry.data.byteLength, true);
    centralView.setUint16(28, nameBytes.byteLength, true);
    centralView.setUint16(30, 0, true);
    centralView.setUint16(32, 0, true);
    centralView.setUint16(34, 0, true);
    centralView.setUint16(36, 0, true);
    centralView.setUint32(38, UNIX_FILE_MODE, true);
    centralView.setUint32(42, offset, true);
    central.set(nameBytes, 46);

    localParts.push(local, compressed);
    centralParts.push(central);
    offset += local.byteLength + compressed.byteLength;
  }

  // oxlint-disable-next-line eslint/one-var -- computed after entry loop
  const cdSize = centralParts.reduce((sum, p) => sum + p.byteLength, 0),
    eocd = new Uint8Array(22),
    eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, EOCD_SIG, true);
  eocdView.setUint16(4, 0, true);
  eocdView.setUint16(6, 0, true);
  eocdView.setUint16(8, sorted.length, true);
  eocdView.setUint16(10, sorted.length, true);
  eocdView.setUint32(12, cdSize, true);
  eocdView.setUint32(16, offset, true);
  eocdView.setUint16(20, 0, true);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

/** Read and verify every entry in a ZIP archive via its Central Directory. */
export function readZip(archive: Uint8Array): ZipEntryRead[] {
  const decoder = new TextDecoder(),
    view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  let eocdOffset = -1;
  for (let i = archive.byteLength - 22; i >= 0; i -= 1) {
    if (view.getUint32(i, true) === EOCD_SIG) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error("Invalid ZIP: missing End of Central Directory record");
  }

  /* oxlint-disable eslint/one-var -- read after EOCD guard */
  const cdOffset = view.getUint32(eocdOffset + 16, true),
    entryCount = view.getUint16(eocdOffset + 10, true),
    results: ZipEntryRead[] = [];
  let cursor = cdOffset;
  /* oxlint-enable eslint/one-var */

  for (let i = 0; i < entryCount; i += 1) {
    if (view.getUint32(cursor, true) !== CDFH_SIG) {
      throw new Error("Invalid ZIP: corrupt Central Directory header");
    }
    /* oxlint-disable eslint/sort-vars -- name reads nameLen (TDZ) */
    const commentLen = view.getUint16(cursor + 32, true),
      compSize = view.getUint32(cursor + 20, true),
      expectedCrc = view.getUint32(cursor + 16, true),
      extraLen = view.getUint16(cursor + 30, true),
      localOffset = view.getUint32(cursor + 42, true),
      method = view.getUint16(cursor + 10, true),
      nameLen = view.getUint16(cursor + 28, true),
      name = decoder.decode(
        archive.subarray(cursor + 46, cursor + 46 + nameLen)
      );
    /* oxlint-enable eslint/sort-vars */

    if (view.getUint32(localOffset, true) !== LFH_SIG) {
      throw new Error(`Invalid ZIP: corrupt local header for ${name}`);
    }
    /* oxlint-disable eslint/one-var, eslint/sort-vars -- computed after local header guard; dataStart/raw/data chain */
    const localExtraLen = view.getUint16(localOffset + 28, true),
      localNameLen = view.getUint16(localOffset + 26, true),
      dataStart = localOffset + 30 + localNameLen + localExtraLen,
      raw = archive.subarray(dataStart, dataStart + compSize),
      data = inflateEntry(raw, method, name);
    /* oxlint-enable eslint/one-var, eslint/sort-vars */

    if (crc32(data) !== expectedCrc) {
      throw new Error(`Invalid ZIP: CRC-32 mismatch for ${name}`);
    }
    results.push({ crc32: expectedCrc, data, name });
    cursor += 46 + nameLen + extraLen + commentLen;
  }
  return results;
}
