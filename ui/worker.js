// The importer's work, in a Web Worker (addons/addons.md, The page): reading the archives as a stream, converting,
// and handing packs and images to the page, which installs them (a worker can't call the app). The page proxies
// files.read for it. The page builds the worker as one classic script from these modules (`bundle`).
import { gunzip, relative, Sniff, tarFiles } from "./tar.js";
import { identity, resolveCopies } from "./copy.js";
import { bookFileSource, entityKeys, isBookText, parserNames, sourceList } from "./sources.js";
import { buildPack } from "./convert.js";

/** The modules the worker is made of, in order (each one's imports come before it). */
export const WORKER_FILES = ["tar.js", "md.js", "copy.js", "sources.js", "convert.js", "worker.js"];

/** One classic script from the modules: their import lines dropped, `export` taken off. */
export const bundle = (sources) => sources.map((s) => s.replace(/^import .*;\s*$/gm, "").replace(/^export (?=async |function|const |let |class )/gm, "")).join("\n;\n");

const utf8 = new TextDecoder();
const asArray = (v) => (Array.isArray(v) ? v : []);

async function readJson(file, rel) {
  try {
    return JSON.parse(utf8.decode(await file.read()));
  } catch (e) {
    throw new Error(`${rel} in the archive can't be read (${e?.message ?? e}).`);
  }
}

/** Each file of the archive with its path inside it (without a top folder), as it streams past. */
async function* archiveFiles(readAt, size, onFraction) {
  const next = gunzip(readAt, size, (done) => onFraction?.(done / size));
  try {
    for await (const file of tarFiles(next)) {
      const rel = relative(file.path);
      if (rel) yield [rel, file];
    }
  } finally {
    next.stop();
  }
}

/**
 * Pass 1: what an archive is. An images archive or neither is known after its first files; a data archive is read
 * once through for its version and sources: `{ kind: "data", version, sources }`, else `{ kind }`.
 */
export async function scanArchive(readAt, size, onFraction) {
  const sniff = new Sniff();
  let kind = null;
  let version = "";
  let books = null;
  let adventures = [];
  let names = new Map();
  const found = new Set();
  for await (const [rel, file] of archiveFiles(readAt, size, onFraction)) {
    kind ??= sniff.record(rel);
    if (kind && kind !== "data") return { kind };
    if (rel === "package.json") version = String((await readJson(file, rel)).version ?? "");
    else if (rel === "data/books.json") books = asArray((await readJson(file, rel)).book);
    else if (rel === "data/adventures.json") adventures = asArray((await readJson(file, rel)).adventure);
    else if (rel === "js/parser.js") names = parserNames(utf8.decode(await file.read()));
    else {
      const keys = entityKeys(rel).filter((k) => !k.endsWith("Fluff"));
      if (!keys.length) continue;
      const json = await readJson(file, rel);
      for (const k of keys) for (const e of asArray(json[k])) if (typeof e?.source === "string" && e.source) found.add(e.source);
    }
  }
  kind ??= sniff.verdict();
  if (kind !== "data") return { kind };
  if (!books) throw new Error("This archive has no data/books.json. Is it a rules data archive?");
  if (!version) throw new Error("This archive has no package.json with a version. Is it a rules data archive?");
  return { kind, version, sources: sourceList({ books, adventures, names, found }) };
}

/** spells/sources.json: `{ source: { spell: { class: [{ name, source }] } } }` → "spell|source" → class names. */
function spellClassLists(json) {
  const out = new Map();
  for (const [source, spells] of Object.entries(json ?? {}))
    for (const [spell, lists] of Object.entries(spells ?? {})) out.set(`${spell}|${source}`.toLowerCase(), asArray(lists?.class).map((c) => c?.name).filter(Boolean));
  return out;
}

/**
 * Pass 2: reads the data archive again, keeping every entity the converters use (a copy may come from any source) and
 * the chosen books' text; then builds each chosen source's pack and waits for `install(built)` before the next.
 * `sources`: `[{ id, name, ruleset }]`. Progress: `{ step: "read", fraction }`, then `{ step: "convert", name, at, of }`.
 */
export async function importData(readAt, size, sources, version, progress, install) {
  const wanted = new Set(sources.map((s) => s.id.toLowerCase()));
  const lists = {};
  const books = new Map();
  let spellClasses = new Map();
  for await (const [rel, file] of archiveFiles(readAt, size, (fraction) => progress({ step: "read", fraction }))) {
    if (rel === "data/spells/sources.json") spellClasses = spellClassLists(await readJson(file, rel));
    else if (isBookText(rel)) {
      if (!wanted.has(bookFileSource(rel).toLowerCase())) continue;
      const json = await readJson(file, rel);
      if (Array.isArray(json.data)) books.set(bookFileSource(rel).toLowerCase(), json.data);
      for (const b of asArray(json.bookData ?? json.adventureData)) if (typeof b?.id === "string") books.set(b.id.toLowerCase(), b.data);
    } else {
      const keys = entityKeys(rel);
      if (!keys.length) continue;
      const json = await readJson(file, rel);
      for (const k of keys) (lists[k] ??= []).push(...asArray(json[k]).filter((e) => e && typeof e === "object"));
    }
  }
  const modsSkipped = new Map();
  for (const [kind, all] of Object.entries(lists)) for (const [e, n] of resolveCopies(kind, all).skipped) modsSkipped.set(e, n);
  const fluffMap = (kind) => new Map((lists[kind] ?? []).filter((f) => !f._copy).map((f) => [identity(kind, f), f]));
  const data = { lists, books, spellClasses, modsSkipped, fluff: { monster: fluffMap("monsterFluff"), item: fluffMap("itemFluff") } };
  for (const [i, src] of sources.entries()) {
    progress({ step: "convert", name: src.name, at: i + 1, of: sources.length });
    await install(src, buildPack(src, data, version));
  }
}

/** An archive path the way image paths are compared: no leading "/" or "img/", lowercase. */
export const imageKey = (path) => path.replace(/^\/+/, "").replace(/^img\//i, "").toLowerCase();

/** The images the packs need, in batches under the limits of packs.putImages. */
const MAX_FILES = 100;
const MAX_BYTES = 90 * 1024 * 1024;
const MAX_IMAGE = 20 * 1024 * 1024;

/**
 * Streams an images archive and hands the images the packs need to `put(pack, [{ path, bytes }])`, in batches.
 * `wanted`: imageKey(archive path) → `[{ pack, path }]`. A path matches with or without the archive's top folder
 * and an `img/` folder. Returns `{ found, missing }` counted in wanted paths.
 */
export async function importImages(readAt, size, wanted, onFraction, put) {
  const batches = new Map();
  const seen = new Set();
  const flush = async (pack) => {
    const batch = batches.get(pack);
    if (batch?.files.length) await put(pack, batch.files);
    batches.delete(pack);
  };
  for await (const [, file] of archiveFiles(readAt, size, onFraction)) {
    const parts = file.path.split("/").filter((p) => p && p !== ".");
    const key = [0, 1, 2].map((k) => imageKey(parts.slice(k).join("/"))).find((k) => k && wanted.has(k) && !seen.has(k));
    if (!key || file.size > MAX_IMAGE) continue;
    seen.add(key);
    const bytes = await file.read();
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    for (const { pack, path } of wanted.get(key)) {
      const full = batches.get(pack);
      if (full && (full.files.length >= MAX_FILES || full.bytes + buffer.byteLength > MAX_BYTES)) await flush(pack);
      const batch = batches.get(pack) ?? { files: [], bytes: 0 };
      batch.files.push({ path, bytes: buffer });
      batch.bytes += buffer.byteLength;
      batches.set(pack, batch);
    }
  }
  for (const pack of [...batches.keys()]) await flush(pack);
  return { found: seen.size, missing: wanted.size - seen.size };
}

// --- Talking to the page ------------------------------------------------------------------------------------------
// The page sends a job (`scan`, `import` or `images`); the worker asks it for what only the page can do (`read`,
// `install`, `putImages`) and ends with `done` or `failed`. Cancelling terminates the worker.

let asked = 0;
const asking = new Map();

/** A message from the page: a reply, or a job to run; `post` sends to the page. */
export function handleMessage(data, post) {
  if (data.type === "reply") {
    asking.get(data.rid)?.[data.ok ? 0 : 1](data.ok ? data.result : new Error(data.error));
    asking.delete(data.rid);
    return;
  }
  const ask = (type, payload) =>
    new Promise((resolve, reject) => {
      const rid = ++asked;
      asking.set(rid, [resolve, reject]);
      post({ type, rid, ...payload });
    });
  const readAt = (offset, length) => ask("read", { file: data.file.id, offset, length });
  const progress = (p) => post({ type: "progress", ...p });
  const fraction = (step) => (f) => progress({ step, fraction: f });
  const run = async () => {
    if (data.type === "scan") return scanArchive(readAt, data.file.size, fraction("scan"));
    if (data.type === "import") return importData(readAt, data.file.size, data.sources, data.version, progress, (source, built) => ask("install", { source, built }));
    if (data.type === "images") return importImages(readAt, data.file.size, new Map(data.wanted), fraction("images"), (pack, files) => ask("putImages", { pack, files }));
    throw new Error(`Unknown job ${data.type}.`);
  };
  run().then(
    (result) => post({ type: "done", result }),
    (e) => post({ type: "failed", error: String(e?.message ?? e) }),
  );
}

if (typeof WorkerGlobalScope !== "undefined") self.onmessage = ({ data }) => handleMessage(data, (m) => postMessage(m));
