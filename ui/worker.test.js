import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { bundle, imageKey, importData, importImages, scanArchive, WORKER_FILES } from "./worker.js";
import { readerOf, targz } from "./testkit.js";

const root = "rules-data-1/";
const dataFiles = () => [
  [`${root}package.json`, { version: "2.10.0" }],
  [`${root}data/books.json`, { book: [{ id: "XPHB", name: "Player's Handbook (2024)", edition: "one" }, { id: "PHB", name: "Player's Handbook (2014)" }] }],
  [`${root}data/adventures.json`, { adventure: [{ id: "LMoP", name: "Lost Mine of Phandelver" }] }],
  [`${root}js/parser.js`, 'Parser.SRC_EEPC = "EEPC";\nParser.SOURCE_JSON_TO_FULL[Parser.SRC_EEPC] = "Elemental Evil Player\'s Companion";\n'],
  [`${root}data/book/book-xphb.json`, { data: [{ type: "section", name: "Combat", entries: ["Fight.", { type: "entries", name: "Hiding", entries: ["Hide."] }] }] }],
  [`${root}data/book/book-phb.json`, { data: [{ type: "section", name: "Old", entries: ["Old text."] }] }],
  [`${root}data/bestiary/bestiary-mm.json`, { monster: [{ name: "Goblin", source: "MM", cr: "1/4", hasFluffImages: true }] }],
  [`${root}data/bestiary/bestiary-xphb.json`, { monster: [{ name: "Goblin Minion", source: "XPHB", _copy: { name: "Goblin", source: "MM" } }] }],
  [`${root}data/bestiary/fluff-bestiary-mm.json`, { monsterFluff: [{ name: "Goblin", source: "MM", images: [{ type: "image", href: { type: "internal", path: "bestiary/MM/Goblin.webp" } }] }] }],
  [`${root}data/spells/spells-xphb.json`, { spell: [{ name: "Fireball", source: "XPHB", level: 3, school: "V", entries: ["Boom."] }] }],
  [`${root}data/spells/sources.json`, { XPHB: { Fireball: { class: [{ name: "Wizard", source: "XPHB" }] } } }],
  [`${root}data/feats.json`, { feat: [{ name: "Alert", source: "EEPC", entries: ["Quick."] }] }],
];

describe("scanArchive", () => {
  it("lists books, adventures and other sources of a data archive with the version", async () => {
    const gz = await targz(dataFiles());
    const fractions = [];
    const result = await scanArchive(readerOf(gz), gz.length, (f) => fractions.push(f));
    expect(result.kind).toBe("data");
    expect(result.version).toBe("2.10.0");
    expect(result.sources).toEqual([
      { id: "XPHB", name: "Player's Handbook (2024)", group: "books", ruleset: "2024" },
      { id: "PHB", name: "Player's Handbook (2014)", group: "books", ruleset: "2014" },
      { id: "LMoP", name: "Lost Mine of Phandelver", group: "adventures", ruleset: "2014" },
      { id: "EEPC", name: "Elemental Evil Player's Companion", group: "other", ruleset: "2014" },
      { id: "MM", name: "MM", group: "other", ruleset: "2014" },
    ]);
    expect(fractions.at(-1)).toBe(1);
  });

  it("tells an images archive and neither apart, and refuses a data archive without books.json", async () => {
    const images = await targz(Array.from({ length: 300 }, (_, i) => [`rules-img/bestiary/MM/${i}.webp`, "x"]));
    expect(await scanArchive(readerOf(images), images.length)).toEqual({ kind: "images" });
    const notes = await targz([["notes/a.txt", "x"], ["notes/b.md", "y"]]);
    expect(await scanArchive(readerOf(notes), notes.length)).toEqual({ kind: "neither" });
    const broken = await targz([[`${root}package.json`, { version: "1" }], [`${root}data/feats.json`, { feat: [] }]]);
    await expect(scanArchive(readerOf(broken), broken.length)).rejects.toThrow("books.json");
    const junk = new Uint8Array([1, 2, 3, 4]);
    await expect(scanArchive(readerOf(junk), junk.length)).rejects.toThrow(".tar.gz");
  });
});

describe("importData", () => {
  it("builds the chosen sources' packs, copies resolved across sources, one after another", async () => {
    const gz = await targz(dataFiles());
    const installed = [];
    const steps = [];
    const sources = [
      { id: "XPHB", name: "Player's Handbook (2024)", ruleset: "2024" },
      { id: "LMoP", name: "Lost Mine of Phandelver", ruleset: "2014" },
    ];
    await importData(readerOf(gz), gz.length, sources, "2.10.0", (p) => steps.push(p.step), async (src, built) => installed.push([src.id, built]));
    expect(installed.map(([id, built]) => [id, built && Object.keys(built.pack.files)])).toEqual([
      ["XPHB", ["data/rules.json", "data/rule-sections.json", "data/monsters.json", "data/spells.json"]],
      ["LMoP", null],
    ]);
    const xphb = installed[0][1];
    expect(xphb.pack.files["data/monsters.json"][0]).toMatchObject({ name: "Goblin Minion", challenge_rating: 0.25, image: "img/bestiary/mm/goblin.webp" });
    expect(xphb.pack.files["data/spells.json"][0].classes).toEqual([{ index: "wizard", name: "Wizard" }]);
    expect(xphb.images).toEqual({ "bestiary/MM/Goblin.webp": "img/bestiary/mm/goblin.webp" });
    expect(steps).toContain("read");
    expect(steps.at(-1)).toBe("convert");
  });
});

describe("importImages", () => {
  it("sends only the wanted images, matched with or without top folders, in batches per pack", async () => {
    const files = [
      ["rules-img-1/img/bestiary/MM/Goblin.webp", new Uint8Array([1, 2, 3])],
      ["rules-img-1/img/bestiary/MM/Orc.webp", new Uint8Array([4])],
      ...Array.from({ length: 101 }, (_, i) => [`rules-img-1/items/DMG/${i}.webp`, new Uint8Array([i])]),
    ];
    const gz = await targz(files);
    const wanted = new Map([[imageKey("bestiary/MM/Goblin.webp"), [{ pack: "5e-xphb", path: "img/bestiary/mm/goblin.webp" }, { pack: "5e-mm", path: "img/bestiary/mm/goblin.webp" }]], [imageKey("bestiary/MM/Missing.webp"), [{ pack: "5e-mm", path: "x.webp" }]]]);
    for (let i = 0; i < 101; i++) wanted.set(imageKey(`items/DMG/${i}.webp`), [{ pack: "5e-dmg", path: `img/items/dmg/${i}.webp` }]);
    const puts = [];
    const result = await importImages(readerOf(gz), gz.length, wanted, () => {}, async (pack, batch) => puts.push([pack, batch.length, [...new Uint8Array(batch[0].bytes)]]));
    expect(result).toEqual({ found: 102, missing: 1 });
    expect(puts).toEqual([
      ["5e-dmg", 100, [0]],
      ["5e-xphb", 1, [1, 2, 3]],
      ["5e-mm", 1, [1, 2, 3]],
      ["5e-dmg", 1, [100]],
    ]);
  });
});

describe("bundle", () => {
  it("makes the modules one classic script that defines the worker's functions", () => {
    const code = bundle(WORKER_FILES.map((f) => readFileSync(new URL(f, import.meta.url), "utf8")));
    expect(code).not.toMatch(/^\s*(import|export) /m);
    const names = [...code.matchAll(/^(?:async )?(?:function\*?|const|let|class) (\w+)/gm)].map((m) => m[1]);
    expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]); // one script: no name twice at the top
    expect(new Function(`${code}\nreturn [typeof scanArchive, typeof importData, typeof importImages];`)()).toEqual(["function", "function", "function"]);
  });
});
