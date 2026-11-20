// Streaming a .tar.gz: the file is read in chunks (files.read), gunzipped by the browser's DecompressionStream and
// split into tar entries one at a time, so a multi-GB archive never sits in memory. Runs in the worker (and in tests).

/** The most one files.read call hands back. */
export const READ_CHUNK = 16 * 1024 * 1024;

/**
 * The gunzipped bytes of a file, as a function that gives the next piece (or null at the end). `readAt(offset, length)`
 * reads the compressed file; `onRead(bytes)` hears how far it got. `stop()` releases the stream early.
 */
export function gunzip(readAt, size, onRead = () => {}) {
  let offset = 0;
  const raw = new ReadableStream({
    async pull(controller) {
      if (offset >= size) return controller.close();
      const bytes = new Uint8Array(await readAt(offset, Math.min(READ_CHUNK, size - offset)));
      if (bytes.byteLength === 0) return controller.close();
      offset += bytes.byteLength;
      onRead(offset);
      controller.enqueue(bytes);
    },
  });
  const reader = raw.pipeThrough(new DecompressionStream("gzip")).getReader();
  const next = async () => {
    try {
      const { value, done } = await reader.read();
      return done ? null : value;
    } catch (e) {
      throw new Error(`This isn't a readable .tar.gz file (${e?.message ?? e}).`);
    }
  };
  next.stop = () => reader.cancel().catch(() => {});
  return next;
}

/** Exact-size reads over a stream of pieces. */
class Bytes {
  constructor(next) {
    this.next = next;
    this.piece = null;
    this.at = 0;
  }

  /** `n` bytes, or fewer at the end. `copy`: false only skips them. */
  async take(n, copy = true) {
    const out = copy ? new Uint8Array(n) : null;
    let got = 0;
    while (got < n) {
      if (!this.piece || this.at >= this.piece.length) {
        this.piece = await this.next();
        this.at = 0;
        if (!this.piece) break;
        continue;
      }
      const k = Math.min(n - got, this.piece.length - this.at);
      if (out) out.set(this.piece.subarray(this.at, this.at + k), got);
      got += k;
      this.at += k;
    }
    return out ? (got === n ? out : out.subarray(0, got)) : got;
  }
}

const text = new TextDecoder();
const field = (block, start, length) => {
  const bytes = block.subarray(start, start + length);
  const end = bytes.indexOf(0);
  return text.decode(end < 0 ? bytes : bytes.subarray(0, end));
};

function number(block, start, length) {
  if (block[start] & 0x80) {
    // base-256, for sizes over 8 GB
    let n = 0;
    for (let i = start + 1; i < start + length; i++) n = n * 256 + block[i];
    return n;
  }
  const s = field(block, start, length).trim();
  return s ? parseInt(s, 8) : 0;
}

function checksumOk(block) {
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : block[i];
  return sum === number(block, 148, 8);
}

/** A pax header's records: `<length> <key>=<value>\n`, the length counted in bytes (so cut before decoding). */
export function pax(bytes) {
  const out = {};
  let i = 0;
  while (i < bytes.length) {
    const space = bytes.indexOf(32, i);
    const length = space < 0 ? NaN : parseInt(text.decode(bytes.subarray(i, space)), 10);
    if (!(length > 0)) break;
    const record = text.decode(bytes.subarray(space + 1, i + length - 1));
    const eq = record.indexOf("=");
    if (eq > 0) out[record.slice(0, eq)] = record.slice(eq + 1);
    i += length;
  }
  return out;
}

/**
 * The files in a tar stream, in order: `{ path, size, read() }`. `read()` gives the file's bytes; a file not read is
 * skipped. Folders, links and pax/GNU headers aren't yielded (their names do apply). Throws on a block that isn't tar.
 */
export async function* tarFiles(next) {
  const bytes = new Bytes(next);
  let longName = null;
  let paxPath = null;
  for (;;) {
    const block = await bytes.take(512);
    if (block.length < 512 || block.every((b) => b === 0)) return;
    if (!checksumOk(block)) throw new Error("This isn't a tar archive.");
    const size = number(block, 124, 12);
    const type = String.fromCharCode(block[156] || 48);
    const padded = Math.ceil(size / 512) * 512;
    const ustar = field(block, 257, 6) === "ustar";
    let path = field(block, 0, 100);
    if (ustar && field(block, 345, 155)) path = `${field(block, 345, 155)}/${path}`;
    if (type === "x" || type === "L") {
      const data = await bytes.take(size);
      await bytes.take(padded - size, false);
      if (type === "x") paxPath = pax(data).path ?? null;
      else longName = text.decode(data).replace(/\0+$/, "");
      continue;
    }
    path = paxPath ?? longName ?? path;
    paxPath = longName = null;
    if (type !== "0" && type !== "7") {
      await bytes.take(padded, false); // folders, links, global headers
      continue;
    }
    let read = false;
    const entry = {
      path,
      size,
      read: async () => {
        if (read) throw new Error("A tar entry can be read once.");
        read = true;
        return bytes.take(size);
      },
    };
    yield entry;
    await bytes.take((read ? 0 : size) + padded - size, false);
  }
}

// --- What kind of archive -----------------------------------------------------------------------------------------

/** The path without the archive's top folder (a GitHub archive wraps everything in `<repo>-<version>/`). */
export function relative(path) {
  const parts = path.split("/").filter((p) => p && p !== ".");
  const start = parts[0] === "data" || parts[0] === "package.json" ? 0 : 1;
  return parts.length > start ? parts.slice(start).join("/") : null;
}

const IMAGE = /\.(webp|png|jpe?g|gif|svg|avif)$/i;
/** Files looked at before calling it an images archive. */
export const SNIFF_IMAGES = 300;
/** Files looked at before calling it neither: a data archive has `data/*.json` well before this. */
export const SNIFF_ANY = 3000;

/** Tells a rules data archive from an images archive from the files as they stream past. */
export class Sniff {
  files = 0;
  images = 0;
  dataJson = false;

  /** Records a file; returns "data", "images", "neither" once it can tell, else null. */
  record(rel) {
    this.files++;
    if (IMAGE.test(rel)) this.images++;
    if (/^data\/.+\.json$/i.test(rel)) this.dataJson = true;
    if (this.dataJson) return "data";
    if (this.files >= SNIFF_IMAGES && this.images * 2 >= this.files) return "images";
    if (this.files >= SNIFF_ANY) return "neither";
    return null;
  }

  /** At the end of the archive. */
  verdict() {
    if (this.dataJson) return "data";
    return this.files > 0 && this.images * 2 >= this.files ? "images" : "neither";
  }
}
