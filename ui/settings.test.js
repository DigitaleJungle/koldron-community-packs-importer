// @vitest-environment jsdom
// The panel end to end against a fake app (the koldron message API) and a worker run in-process.
import { readFileSync } from "node:fs";
import { URL as FileURL } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { handleMessage } from "./worker.js";
import { targz } from "./testkit.js";

const root = "rules-data-1/";
let gz;
let images;
const packs = [];
const calls = [];
let storage = { choice: ["PHB"], packs: {} };
let refuse = null;

const answers = {
  "ui.theme": () => "dark",
  "ui.setHeight": () => null,
  "storage.get": () => storage,
  "storage.set": (v) => ((storage = structuredClone(v)), null),
  "packs.list": () => packs,
  "files.open": () => [
    { id: "data", name: "data.tar.gz", size: gz.length },
    { id: "img", name: "img.tar.gz", size: images.length },
  ],
  "files.read": (id, offset, length) => (id === "data" ? gz : images).slice(offset, offset + length).buffer,
  "packs.install": ({ manifest, files }) => {
    if (manifest.id === refuse) throw new Error("monsters entry 1: \"xp\" must be a number.");
    const pack = { id: manifest.id, name: manifest.name, version: manifest.version, installed: true, entries: Object.values(files).flat().length };
    packs.splice(0, packs.length, ...packs.filter((p) => p.id !== pack.id), pack);
    return pack;
  },
  "packs.putImages": () => null,
  "packs.remove": (id) => (packs.splice(packs.findIndex((p) => p.id === id), 1), null),
};

class FakeWorker {
  postMessage(message) {
    queueMicrotask(() => handleMessage(structuredClone(message), (m) => this.onmessage?.({ data: m })));
  }
  terminate() {}
}

beforeAll(async () => {
  gz = await targz([
    [`${root}package.json`, { version: "2.10.0" }],
    [`${root}data/books.json`, { book: [{ id: "XPHB", name: "Player's Handbook (2024)" }, { id: "PHB", name: "Player's Handbook (2014)" }] }],
    [`${root}data/book/book-xphb.json`, { data: [{ type: "section", name: "Combat", entries: ["Fight."] }] }],
    [`${root}data/bestiary/bestiary-xphb.json`, { monster: [{ name: "Goblin", source: "XPHB", cr: "1/4", hasFluffImages: true }] }],
    [`${root}data/bestiary/fluff-bestiary-xphb.json`, { monsterFluff: [{ name: "Goblin", source: "XPHB", images: [{ type: "image", href: { type: "internal", path: "bestiary/XPHB/Goblin.webp" } }] }] }],
  ]);
  images = await targz([...Array.from({ length: 300 }, (_, i) => [`img/covers/${i}.webp`, "x"]), ["img/bestiary/XPHB/Goblin.webp", "png!"]]);
  const html = readFileSync(new FileURL("settings.html", import.meta.url), "utf8");
  document.body.innerHTML = /<body>([\s\S]*)<\/body>/.exec(html)[1];
  parent.postMessage = ({ id, call, args }) =>
    queueMicrotask(() => {
      calls.push([call, ...args]);
      let data;
      try {
        data = { koldron: 1, id, ok: true, result: structuredClone(answers[call](...args)) };
      } catch (e) {
        data = { koldron: 1, id, ok: false, error: e.message };
      }
      dispatchEvent(new MessageEvent("message", { data, source: window }));
    });
  globalThis.ResizeObserver = class {
    observe() {}
  };
  globalThis.Worker = FakeWorker;
  globalThis.fetch = async () => new Response("");
  URL.createObjectURL = () => "blob:worker";
  await import("./settings.js");
  await vi.waitFor(() => expect(calls.some(([c]) => c === "packs.list")).toBe(true));
});

const $ = (id) => document.getElementById(id);
const text = (id) => $(id).textContent;

describe("the panel", () => {
  it("picks archives, lists the books, imports the chosen ones with their images, and removes a pack", async () => {
    $("import").click();
    await vi.waitFor(() => expect($("choose").hidden).toBe(false));
    const labels = [...$("books").querySelectorAll("label")].map((l) => l.textContent);
    expect(labels).toEqual(["Player's Handbook (2024)XPHB", "Player's Handbook (2014)PHB"]);
    expect(text("count")).toBe("1 of 2 selected"); // the last choice
    expect(text("books")).toContain("Books");

    $("filter").value = "xphb";
    $("filter").dispatchEvent(new Event("input"));
    expect($("books").querySelectorAll("label")).toHaveLength(1);
    $("select-all").click();
    expect(text("count")).toBe("2 of 2 selected");
    $("filter").value = "";
    $("filter").dispatchEvent(new Event("input"));
    $("books").querySelectorAll("input")[1].click(); // PHB off
    expect(text("count")).toBe("1 of 2 selected");

    $("start").click();
    await vi.waitFor(() => expect(text("status")).toBe("Done."), { timeout: 5000 });
    expect(text("report")).toContain("Player's Handbook (2024) 1 chapters, 1 monsters");
    expect(text("report")).toContain("Images (img.tar.gz) 1 added");
    expect(storage.choice).toEqual(["XPHB"]);
    expect(storage.packs["5e-xphb"]).toEqual({ source: "XPHB", images: { "bestiary/XPHB/Goblin.webp": "img/bestiary/xphb/goblin.webp" } });
    const put = calls.find(([c]) => c === "packs.putImages");
    expect(put[1]).toBe("5e-xphb");
    expect(put[2].map((f) => [f.path, new TextDecoder().decode(f.bytes)])).toEqual([["img/bestiary/xphb/goblin.webp", "png!"]]);
    expect(text("books")).toContain("Installed (2.10.0)");
    expect($("keep-open").hidden).toBe(true);

    expect(text("installed")).toContain("Player's Handbook (2024)");
    $("remove-5e-xphb").click();
    expect(text("installed")).toContain("Remove Player's Handbook (2024) and its images?");
    [...$("installed").querySelectorAll("button")].find((b) => b.textContent === "Remove").click();
    await vi.waitFor(() => expect($("none").hidden).toBe(false));
    expect(storage.packs).toEqual({});
    expect(calls.some(([c, id]) => c === "packs.remove" && id === "5e-xphb")).toBe(true);
  });

  it("reports a pack the app refuses, and a book with nothing to show, and carries on", async () => {
    refuse = "5e-xphb";
    $("import").click();
    await vi.waitFor(() => expect(calls.filter(([c]) => c === "files.open")).toHaveLength(2));
    await vi.waitFor(() => expect([$("import").disabled, $("choose").hidden]).toEqual([false, false]));
    expect(text("count")).toBe("1 of 2 selected");
    $("select-all").click();
    $("start").click();
    await vi.waitFor(() => expect(text("status")).toBe("Done."), { timeout: 5000 });
    expect(text("report")).toContain('Not installed: monsters entry 1: "xp" must be a number.');
    expect(text("report")).toContain("Player's Handbook (2014) Nothing the app can show.");
    expect(text("report")).toContain("No imported book has images.");
    expect(packs).toEqual([]);
  });
});
