// The sources (books, adventures, others) a rules data archive holds, their names and rulesets, and the pack
// each becomes.

/**
 * Full source names from js/parser.js (`Parser.SOURCE_JSON_TO_FULL[Parser.SRC_X] = …;` lines), as Masters Companion
 * reads them: plain `Parser.X = "…"` strings, constants and templates of them. Any other line is skipped, so a changed
 * format means abbreviations, never a failed import.
 */
export function parserNames(js) {
  const consts = new Map();
  const names = new Map();
  const resolve = (expr) => {
    if (expr.startsWith("Parser.")) return consts.get(expr.slice(7));
    if (/^"[^"\\]*"$/.test(expr)) return expr.slice(1, -1);
    if (!/^`[^`\\]*`$/.test(expr)) return undefined;
    let ok = true;
    const out = expr.slice(1, -1).replace(/\$\{Parser\.(\w+)\}/g, (_, k) => consts.get(k) ?? ((ok = false), ""));
    return ok && !out.includes("$") ? out : undefined;
  };
  for (const line of js.split("\n")) {
    const m = /^Parser\.(\S+) = (.+);\s*$/.exec(line.trimEnd());
    if (!m) continue;
    const value = resolve(m[2]);
    if (value === undefined) continue;
    const key = /^SOURCE_JSON_TO_FULL\[Parser\.(\w+)\]$/.exec(m[1]);
    if (key) {
      if (consts.has(key[1])) names.set(consts.get(key[1]), value);
    } else if (/^\w+$/.test(m[1])) consts.set(m[1], value);
  }
  return names;
}

// shortcut: books of the 2024 rules that a books.json without `edition` doesn't mark; add new ones as they come out.
const RULES_2024 = new Set(["XPHB", "XDMG", "XMM", "FRHOF", "EFA"]);

/** "2024" for a source of the 2024 rules: books.json's `edition: "one"`, else the known list; otherwise "2014". */
export const rulesetOf = (id, edition) => (edition === "one" || (!edition && RULES_2024.has(id.toUpperCase())) ? "2024" : "2014");

/** The pack id for a source: `5e-` and the source in lowercase, anything but letters and digits a dash. */
export const packIdOf = (source) => `5e-${source.toLowerCase().replace(/[^a-z0-9]/g, "-")}`;

/**
 * Every source, grouped: books (books.json), adventures (adventures.json), then the others found in the data, named
 * from parser.js or by their abbreviation. `found`: the sources of the entities the converters use.
 */
export function sourceList({ books = [], adventures = [], names = new Map(), found = new Set() }) {
  const out = [];
  const seen = new Set();
  const add = (id, name, group, edition) => {
    if (!id || seen.has(id.toLowerCase())) return;
    seen.add(id.toLowerCase());
    out.push({ id, name: name || names.get(id) || id, group, ruleset: rulesetOf(id, edition) });
  };
  for (const b of books) add(b.id, b.name, "books", b.edition);
  for (const a of adventures) add(a.id, a.name, "adventures", a.edition);
  for (const id of [...found].sort()) add(id, names.get(id), "other");
  return out;
}

/** Which entity lists of a data file the converters use (pass 1 looks at their sources), by the file's path. */
export function entityKeys(rel) {
  const file = rel.replace(/^data\//, "");
  if (/^bestiary\/bestiary-[^/]+\.json$/.test(file)) return ["monster"];
  if (/^bestiary\/fluff-bestiary-[^/]+\.json$/.test(file)) return ["monsterFluff"];
  if (/^spells\/spells-[^/]+\.json$/.test(file)) return ["spell"];
  if (/^class\/class-[^/]+\.json$/.test(file)) return ["class", "subclass", "classFeature", "subclassFeature"];
  return (
    {
      "items.json": ["item"],
      "items-base.json": ["baseitem"],
      "fluff-items.json": ["itemFluff"],
      "feats.json": ["feat"],
      "backgrounds.json": ["background"],
      "conditionsdiseases.json": ["condition"],
      "races.json": ["race", "subrace"],
    }[file] ?? []
  );
}

/** Book or adventure text: data/book/book-*.json and data/adventure/adventure-*.json. */
export const isBookText = (rel) => /^data\/(book\/book|adventure\/adventure)-[^/]+\.json$/.test(rel);
/** The source a book text file is named for ("data/book/book-xphb.json" → "xphb"). */
export const bookFileSource = (rel) => /-([^/]+)\.json$/.exec(rel)?.[1] ?? "";
