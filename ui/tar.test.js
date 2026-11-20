import { describe, expect, it } from "vitest";
import { gunzip, pax, relative, Sniff, tarFiles } from "./tar.js";

const enc = new TextEncoder();

/** One 512-byte ustar header. */
function header(name, size, type = "0") {
  const h = new Uint8Array(512);
  const put = (at, s) => h.set(enc.encode(s), at);
  put(0, name.slice(0, 100));
  put(100, "0000644\0");
  put(124, size.toString(8).padStart(11, "0") + "\0");
  put(156, type);
  put(257, "ustar\0");
  put(263, "00");
  h.fill(32, 148, 156);
  const sum = h.reduce((a, b) => a + b, 0);
  put(148, sum.toString(8).padStart(6, "0") + "\0 ");
  return h;
}

const padded = (bytes) => {
  const out = new Uint8Array(Math.ceil(bytes.length / 512) * 512);
  out.set(bytes);
  return out;
};

function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) out.set(p, (at += p.length) - p.length);
  return out;
}

async function gzip(bytes) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer());
}

describe("tarFiles", () => {
  it("reads files in order through gunzip, with long pax names, skipped files and folders", async () => {
    const long = `repo-abc/img/${"x".repeat(120)}.webp`;
    const paxBody = record("path", long);
    const tar = concat([
      header("repo-abc/", 0, "5"),
      header("repo-abc/data/books.json", 13), padded(enc.encode('{"book":[1]}\n')),
      header("PaxHeader", paxBody.length, "x"), padded(paxBody),
      header("ignored-short-name", 600), padded(new Uint8Array(600).fill(7)),
      header("repo-abc/package.json", 2), padded(enc.encode("{}")),
      new Uint8Array(1024),
    ]);
    const gz = await gzip(tar);
    const seen = [];
    // Small reads, so blocks straddle pieces.
    const next = gunzip(async (offset, length) => gz.slice(offset, offset + Math.min(length, 100)).buffer, gz.length);
    const sniff = new Sniff();
    for await (const file of tarFiles(next)) {
      const rel = relative(file.path);
      sniff.record(rel);
      seen.push([rel, file.size, file.size < 100 ? new TextDecoder().decode(await file.read()) : null]);
    }
    expect(seen).toEqual([
      ["data/books.json", 13, '{"book":[1]}\n'],
      [`img/${"x".repeat(120)}.webp`, 600, null],
      ["package.json", 2, "{}"],
    ]);
    expect(sniff.verdict()).toBe("data");
  });

  it("refuses a file that isn't tar", async () => {
    const gz = await gzip(new Uint8Array(512).fill(65));
    const next = gunzip(async (o, l) => gz.slice(o, o + l).buffer, gz.length);
    await expect(tarFiles(next).next()).rejects.toThrow("tar");
  });
});

describe("Sniff", () => {
  it("calls mostly-images an images archive after enough files", () => {
    const s = new Sniff();
    let verdict = null;
    for (let i = 0; i < 300 && !verdict; i++) verdict = s.record(`img/${i}.webp`);
    expect(verdict).toBe("images");
  });
});

const record = (key, value) => {
  const body = new TextEncoder().encode(` ${key}=${value}\n`);
  // The length counts itself, in bytes.
  let length = body.length + 1;
  while (String(length).length + body.length !== length) length++;
  return new TextEncoder().encode(`${length}${new TextDecoder().decode(body)}`);
};

describe("pax", () => {
  it("cuts records by byte length, so non-ASCII names stay whole", () => {
    const parts = [record("path", "img/bestiary/Tasha’s Hideous Ælf.webp"), record("mtime", "1700000000")];
    const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) bytes.set(p, (at += p.length) - p.length);
    expect(pax(bytes)).toEqual({ path: "img/bestiary/Tasha’s Hideous Ælf.webp", mtime: "1700000000" });
  });
});
