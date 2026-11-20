import { describe, expect, it } from "vitest";
import { bookFileSource, entityKeys, isBookText, packIdOf, parserNames, rulesetOf, sourceList } from "./sources.js";

describe("sources", () => {
  it("reads full names from parser.js constants and templates, skipping what it can't read", () => {
    const js = [
      'Parser.SRC_PS_PREFIX = "PS";',
      "Parser.SRC_PSX = `${Parser.SRC_PS_PREFIX}X`;",
      'Parser.SRC_TftYP = "TftYP";',
      'Parser.SRC_ODD = "ODD"; // a comment',
      'Parser.PS_PREFIX = "Plane Shift: ";',
      'Parser.TftYP_NAME = "Tales from the Yawning Portal";',
      "Parser.SOURCE_JSON_TO_FULL[Parser.SRC_PSX] = `${Parser.PS_PREFIX}Ixalan`;",
      "Parser.SOURCE_JSON_TO_FULL[Parser.SRC_TftYP] = Parser.TftYP_NAME;",
      'Parser.SOURCE_JSON_TO_FULL[Parser.SRC_ODD] = "Odd";',
      'Parser.SOURCE_JSON_TO_FULL[Parser.SRC_UNKNOWN] = "Unknown";',
    ].join("\n");
    expect([...parserNames(js)]).toEqual([["PSX", "Plane Shift: Ixalan"], ["TftYP", "Tales from the Yawning Portal"]]);
  });

  it("groups sources, names the others, and picks rulesets and pack ids", () => {
    const list = sourceList({ books: [{ id: "XDMG", name: "DMG 2024" }, { id: "DMG", name: "DMG", edition: "classic" }], adventures: [{ id: "xdmg", name: "dup" }], names: new Map([["TCE", "Tasha's"]]), found: new Set(["TCE", "ZZ", "DMG"]) });
    expect(list.map((s) => [s.id, s.name, s.group, s.ruleset])).toEqual([
      ["XDMG", "DMG 2024", "books", "2024"],
      ["DMG", "DMG", "books", "2014"],
      ["TCE", "Tasha's", "other", "2014"],
      ["ZZ", "ZZ", "other", "2014"],
    ]);
    expect([rulesetOf("ABC", "one"), rulesetOf("XPHB"), rulesetOf("XPHB", "classic")]).toEqual(["2024", "2024", "2014"]);
    expect(packIdOf("PS-X")).toBe("5e-ps-x");
    expect(packIdOf("UA2020Feats")).toBe("5e-ua2020feats");
  });

  it("knows which data files hold what", () => {
    expect(entityKeys("data/bestiary/bestiary-mm.json")).toEqual(["monster"]);
    expect(entityKeys("data/bestiary/index.json")).toEqual([]);
    expect(entityKeys("data/class/class-fighter.json")).toHaveLength(4);
    expect(entityKeys("data/races.json")).toEqual(["race", "subrace"]);
    expect(isBookText("data/adventure/adventure-lmop.json") && bookFileSource("data/adventure/adventure-lmop.json")).toBe("lmop");
    expect(isBookText("data/books.json")).toBe(false);
  });
});
