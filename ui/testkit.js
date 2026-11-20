// Tests only: small .tar.gz archives built in memory, read the way the worker reads files.
const enc = new TextEncoder();

function header(name, size) {
  const h = new Uint8Array(512);
  const put = (at, s) => h.set(enc.encode(s), at);
  put(0, name);
  put(100, "0000644\0");
  put(124, size.toString(8).padStart(11, "0") + "\0");
  put(156, "0");
  put(257, "ustar\0");
  put(263, "00");
  h.fill(32, 148, 156);
  put(148, h.reduce((a, b) => a + b, 0).toString(8).padStart(6, "0") + "\0 ");
  return h;
}

/** A gzipped tar of `[path, content]` (content a string, an object as JSON, or bytes); paths up to 100 characters. */
export async function targz(files) {
  const parts = [];
  for (const [path, content] of files) {
    const bytes = content instanceof Uint8Array ? content : enc.encode(typeof content === "string" ? content : JSON.stringify(content));
    parts.push(header(path, bytes.length), bytes, new Uint8Array((512 - (bytes.length % 512)) % 512));
  }
  parts.push(new Uint8Array(1024));
  const tar = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((at, p) => (tar.set(p, at), at + p.length), 0);
  const stream = new Response(tar).body.pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** `readAt` over the bytes, as files.read answers. */
export const readerOf = (gz) => async (offset, length) => gz.slice(offset, offset + length).buffer;
