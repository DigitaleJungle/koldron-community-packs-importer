// Settings → Rules: imports rules data archives as one pack per chosen book, with their images, and removes
// the packs it made. Import and Remove are actions with their own buttons; nothing waits for the dialog's Save.
// The reading and converting runs in a worker (worker.js); this page reads the files for it and installs what it makes.
// Closing Settings stops the work; the books already installed stay, so importing again picks up.
import { call, useTheme } from "./koldron.js";
import { bundle, imageKey, WORKER_FILES } from "./worker.js";
import { packIdOf } from "./sources.js";

const $ = (id) => document.getElementById(id);
const number = new Intl.NumberFormat();
const percent = new Intl.NumberFormat(undefined, { style: "percent" });
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

const LABEL = {
  rules: "chapters", "rule-sections": "sections", monsters: "monsters", spells: "spells", equipment: "equipment", "magic-items": "magic items",
  feats: "feats", backgrounds: "backgrounds", conditions: "conditions", species: "species", subspecies: "subspecies", traits: "species traits",
  classes: "classes", levels: "class levels", subclasses: "subclasses", features: "class features",
};
const GROUPS = [["books", "Books"], ["adventures", "Adventures"], ["other", "Other"]];

/** Kept with storage.set: the last choice of books, and per pack this addon installed its source and image paths. */
let saved = { choice: [], packs: {} };
/** This addon's packs, as packs.list gives them. */
let installed = [];
/** The data archive picked: `{ file, version, sources }`. */
let picked = null;
let imageFiles = [];
let selected = new Set();
/** The job running in a worker: `{ worker, reject }`. */
let running = null;
/** An action is under way (its controls are off); `cancellable`: Cancel stops it. */
let working = false;
let cancellable = false;
let cancelled = false;

class Cancelled extends Error {}

const save = () => call("storage.set", saved);
const packOf = (sourceId) => installed.find((p) => p.id === packIdOf(sourceId));

function showError(e) {
  $("error").textContent = e ? String(e.message ?? e) : "";
  $("error").hidden = !e;
}
const status = (text) => ($("status").textContent = text);

// --- Progress in the books' own rows in Settings → Rules (packs.setProgress) -------------------------------------

/** What each pack's row shows now, by pack id, so the same text isn't sent again. */
const shown = new Map();

/** Shows `text` (and a bar at `fraction`, 0–1, or moving when null) in the rows of these books. */
function progressOn(books, text, fraction = null) {
  for (const { id, name } of books) {
    if (shown.get(id) === text) continue;
    shown.set(id, text);
    call("packs.setProgress", id, { name, fraction, text }).catch(() => {}); // only a display: the import goes on
  }
}

function progressOff(ids = [...shown.keys()]) {
  for (const id of ids) if (shown.delete(id)) call("packs.setProgress", id, null).catch(() => {});
}

const booksOf = (sources) => sources.map((s) => ({ id: packIdOf(s.id), name: s.name }));

// --- The worker ---------------------------------------------------------------------------------------------------

let workerUrl = null;
async function newWorker() {
  if (!workerUrl) {
    const sources = await Promise.all(WORKER_FILES.map(async (f) => (await fetch(f)).text()));
    workerUrl = URL.createObjectURL(new Blob([bundle(sources)], { type: "text/javascript" }));
  }
  return new Worker(workerUrl);
}

/** Runs a job in a new worker; `handlers` answer what it asks (and hear its progress). Cancel rejects with Cancelled. */
async function job(message, handlers) {
  if (cancelled) throw new Cancelled();
  const worker = await newWorker();
  try {
    return await new Promise((resolve, reject) => {
      running = { worker, reject };
      worker.onmessage = async ({ data: m }) => {
        if (m.type === "progress") return handlers.progress?.(m);
        if (m.type === "done") return resolve(m.result);
        if (m.type === "failed") return reject(new Error(m.error));
        try {
          const result = await handlers[m.type](m);
          worker.postMessage({ type: "reply", rid: m.rid, ok: true, result }, result instanceof ArrayBuffer ? [result] : []);
        } catch (e) {
          worker.postMessage({ type: "reply", rid: m.rid, ok: false, error: String(e?.message ?? e) });
        }
      };
      worker.onerror = (e) => reject(new Error(e.message || "The importer stopped."));
      worker.postMessage(message);
    });
  } finally {
    worker.terminate();
    running = null;
  }
}

const read = (m) => call("files.read", m.file, m.offset, m.length);

/** Runs an action with the controls off, showing its error. */
async function busy(action, canCancel = true) {
  showError(null);
  status("");
  working = true;
  cancellable = canCancel;
  cancelled = false;
  $("keep-open").hidden = !canCancel;
  render();
  try {
    await action();
  } catch (e) {
    if (e instanceof Cancelled) status("Cancelled.");
    else {
      status("");
      showError(e);
    }
  } finally {
    progressOff();
    working = false;
    $("keep-open").hidden = true;
    render();
  }
}

// --- Importing ----------------------------------------------------------------------------------------------------

async function pick() {
  const files = await call("files.open", ["gz"]).catch((e) => (showError(e), null));
  if (!files?.length) return;
  await refreshInstalled().catch(() => {}); // a pack removed in the Rules list meanwhile
  picked = null;
  imageFiles = [];
  $("choose").hidden = $("start-group").hidden = true;
  await busy(async () => {
    const found = [];
    for (const file of files) {
      const r = await job({ type: "scan", file }, { read, progress: (p) => status(`Reading ${file.name}… ${percent.format(p.fraction)}`) });
      if (r.kind === "images") imageFiles.push(file);
      else if (r.kind === "data") found.push({ file, version: r.version, sources: r.sources });
      else throw new Error(`${file.name} isn't a rules data or images archive.`);
    }
    if (found.length > 1) throw new Error("Pick one data archive at a time.");
    status("");
    $("report").replaceChildren();
    $("results").hidden = true;
    picked = found[0] ?? null;
    if (!picked) return importImages();
    const ids = new Set(picked.sources.map((s) => s.id));
    selected = new Set([...saved.choice, ...picked.sources.filter((s) => packOf(s.id)).map((s) => s.id)].filter((id) => ids.has(id)));
    $("filter").value = "";
    $("choose").hidden = $("start-group").hidden = false;
  });
}

function addReport(name, { counts, skipped, error, lines = [] }) {
  const what = counts ? Object.entries(counts).map(([t, n]) => `${number.format(n)} ${LABEL[t] ?? t}`) : lines;
  const details = Object.entries(skipped ?? {}).map(([why, names]) => el("li", { className: "muted", textContent: `${number.format(names.length)} ${why}: ${names.join(", ")}` }));
  $("report").append(
    el(
      "li",
      {},
      el("strong", { textContent: name }),
      what.length ? ` ${what.filter(Boolean).join(", ")}` : null,
      details.length ? el("ul", {}, ...details) : null,
      error ? el("p", { className: "error", textContent: `Not installed: ${error}` }) : null,
    ),
  );
  $("results").hidden = false;
}

async function importSelected() {
  if (!picked || !selected.size || working) return;
  const sources = picked.sources.filter((s) => selected.has(s.id));
  const books = booksOf(sources);
  saved.choice = [...selected];
  // The result takes the place of the book list.
  $("choose").hidden = $("start-group").hidden = true;
  $("report").replaceChildren();
  let step = null;
  await busy(async () => {
    await save();
    await job(
      { type: "import", file: picked.file, sources, version: picked.version },
      {
        read,
        progress: (p) => {
          step = p;
          if (p.step === "read") {
            status(`Reading data… ${percent.format(p.fraction)}`);
            progressOn(books, `Reading data… ${percent.format(p.fraction)}`, p.fraction);
          } else {
            status(`Converting ${p.name} (${number.format(p.at)} of ${number.format(p.of)})`);
            progressOn(books.slice(p.at - 1, p.at), "Converting…");
            progressOn(books.slice(p.at), "Waiting", 0);
          }
        },
        install: async ({ source, built }) => {
          if (!built) {
            progressOff([packIdOf(source.id)]);
            addReport(source.name, { lines: ["Nothing the app can show."] });
            return null;
          }
          status(`Installing ${source.name} (${number.format(step?.at ?? 1)} of ${number.format(step?.of ?? 1)})`);
          progressOn(booksOf([source]), "Installing…");
          try {
            const pack = await call("packs.install", built.pack);
            saved.packs[pack.id] = { source: source.id, images: built.images };
            await save();
            addReport(source.name, built.report);
          } catch (e) {
            addReport(source.name, { ...built.report, counts: null, error: String(e?.message ?? e) });
          }
          await refreshInstalled();
          progressOff([packIdOf(source.id)]);
          return null;
        },
      },
    );
    await importImages();
    status("Done.");
  });
}

/** The images archives picked, for every book this addon installed that names images. */
async function importImages() {
  if (!imageFiles.length) return;
  const wanted = new Map();
  for (const p of installed)
    for (const [from, to] of Object.entries(saved.packs[p.id]?.images ?? {})) {
      const key = imageKey(from);
      wanted.set(key, [...(wanted.get(key) ?? []), { pack: p.id, path: to }]);
    }
  if (!wanted.size) return addReport("Images", { lines: ["No imported book has images."] });
  const ids = new Set([...wanted.values()].flat().map((w) => w.pack));
  const books = installed.filter((p) => ids.has(p.id)).map((p) => ({ id: p.id, name: p.name }));
  for (const file of imageFiles) {
    const r = await job(
      { type: "images", file, wanted: [...wanted] },
      {
        read,
        progress: (p) => {
          status(`Reading ${file.name}… ${percent.format(p.fraction)}`);
          progressOn(books, `Adding images… ${percent.format(p.fraction)}`, p.fraction);
        },
        putImages: ({ pack, files }) => call("packs.putImages", pack, files),
      },
    );
    addReport(`Images (${file.name})`, { lines: [`${number.format(r.found)} added`, r.missing && `${number.format(r.missing)} not in this archive`] });
  }
  status("Done.");
}

// --- Showing it ---------------------------------------------------------------------------------------------------

function bookRow(s) {
  const box = el("input", { type: "checkbox", checked: selected.has(s.id), disabled: working });
  box.onchange = () => {
    if (box.checked) selected.add(s.id);
    else selected.delete(s.id);
    renderCount();
  };
  const pack = packOf(s.id);
  return el(
    "label",
    { className: "book" },
    box,
    el("span", { className: "name", textContent: s.name }),
    s.name !== s.id ? el("span", { className: "muted", textContent: s.id }) : null,
    pack ? el("span", { className: "muted", textContent: `Installed (${pack.version})` }) : null,
  );
}

const shownSources = () => {
  const q = $("filter").value.trim().toLowerCase();
  return (picked?.sources ?? []).filter((s) => !q || s.name.toLowerCase().includes(q) || s.id.toLowerCase().includes(q));
};

function renderCount() {
  $("count").textContent = `${number.format(selected.size)} of ${number.format(picked?.sources.length ?? 0)} selected`;
  $("start").disabled = !selected.size || working;
}

function renderBooks() {
  if (!picked) return;
  const shown = shownSources();
  $("books").replaceChildren(
    ...GROUPS.flatMap(([group, label]) => {
      const rows = shown.filter((s) => s.group === group);
      if (!rows.length) return [];
      const id = `group-${group}`;
      return [el("div", { role: "group" }, el("p", { className: "group-title", id, textContent: label }), ...rows.map(bookRow))];
    }),
  );
  for (const g of $("books").querySelectorAll("[role=group]")) g.setAttribute("aria-labelledby", g.firstChild.id);
  if (!shown.length) $("books").append(el("p", { className: "muted", textContent: "No books match." }));
  for (const b of ["filter", "select-all", "deselect-all"]) $(b).disabled = working;
  renderCount();
}

function render() {
  $("import").disabled = working;
  $("cancel").hidden = !(working && cancellable);
  renderBooks();
}

async function refreshInstalled() {
  const all = await call("packs.list");
  installed = all.filter((p) => p.installed && saved.packs[p.id]).sort((a, b) => a.name.localeCompare(b.name));
  render();
}

$("import").onclick = pick;
$("start").onclick = importSelected;
$("cancel").onclick = () => {
  cancelled = true;
  running?.reject(new Cancelled());
};
$("filter").oninput = renderBooks;
$("select-all").onclick = () => {
  for (const s of shownSources()) selected.add(s.id);
  renderBooks();
};
$("deselect-all").onclick = () => {
  for (const s of shownSources()) selected.delete(s.id);
  renderBooks();
};

// The frame is as tall as the panel (0 while another Settings section is shown).
new ResizeObserver(() => {
  const height = Math.ceil($("panel").getBoundingClientRect().height);
  if (height > 0) call("ui.setHeight", height + 4).catch(() => {});
}).observe($("panel"));

useTheme();
(async () => {
  const stored = await call("storage.get");
  if (stored && typeof stored === "object") saved = { choice: Array.isArray(stored.choice) ? stored.choice : [], packs: stored.packs && typeof stored.packs === "object" ? stored.packs : {} };
  await refreshInstalled();
})().catch(showError);
