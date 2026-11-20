import { describe, expect, it } from "vitest";
import { identity, resolveCopies } from "./copy.js";

const goblin = () => ({ name: "Goblin", source: "MM", page: 166, hp: { average: 7 }, trait: [{ name: "Nimble", entries: ["The goblin escapes."] }], action: [{ name: "Scimitar", entries: ["Hit."] }, { name: "Shortbow", entries: ["Hit."] }] });

describe("resolveCopies", () => {
  it("copies across sources, the copy's own fields winning, with the usual _mod operations", () => {
    const boss = {
      name: "Goblin Boss",
      source: "XMM",
      hp: { average: 21 },
      _copy: {
        name: "Goblin",
        source: "MM",
        _mod: {
          "*": { mode: "replaceTxt", replace: "the goblin", with: "the boss", flags: "gi" },
          action: [
            { mode: "replaceArr", replace: "Scimitar", items: { name: "Greataxe", entries: ["Big hit."] } },
            { mode: "removeArr", names: "Shortbow" },
            { mode: "appendArr", items: { name: "Redirect", entries: ["Swap."] } },
            { mode: "insertArr", index: 0, items: { name: "Multiattack", entries: ["Two."] } },
            { mode: "prependArr", items: { name: "First", entries: [] } },
          ],
          _: [{ mode: "setProp", prop: "speed.walk", value: 30 }, { mode: "addSkills", skills: { stealth: 1 } }],
          legendary: "remove",
        },
      },
    };
    const all = [boss, goblin()];
    const { missing, skipped } = resolveCopies("monster", all);
    expect(missing).toEqual([]);
    expect(boss).toMatchObject({ name: "Goblin Boss", source: "XMM", hp: { average: 21 }, speed: { walk: 30 }, _copiedFrom: { name: "Goblin", source: "MM" } });
    expect(boss.page).toBeUndefined();
    expect(boss._copy).toBeUndefined();
    expect(boss.trait[0].entries).toEqual(["the boss escapes."]);
    expect(boss.action.map((a) => a.name)).toEqual(["First", "Multiattack", "Greataxe", "Redirect"]);
    expect(skipped.get(boss)).toBe(1); // addSkills isn't applied
    expect(all[1].action).toHaveLength(2); // the original is untouched
  });

  it("resolves chains in any order and reports a missing original or a loop", () => {
    const a = { name: "A", source: "X", _copy: { name: "B", source: "X" } };
    const b = { name: "B", source: "X", _copy: { name: "C", source: "Y" } };
    const c = { name: "C", source: "Y", size: ["M"] };
    const lost = { name: "Lost", source: "X", _copy: { name: "Nowhere", source: "Z" } };
    const loop1 = { name: "L1", source: "X", _copy: { name: "L2", source: "X" } };
    const loop2 = { name: "L2", source: "X", _copy: { name: "L1", source: "X" } };
    const { missing } = resolveCopies("monster", [a, b, c, lost, loop1, loop2]);
    expect(a.size).toEqual(["M"]);
    expect(b.size).toEqual(["M"]);
    expect(missing).toContain(lost);
    expect(missing).toContain(loop1);
    expect(lost._copy).toBeDefined();
  });

  it("tells subraces apart by their race", () => {
    expect(identity("subrace", { name: "High", source: "PHB", raceName: "Elf", raceSource: "PHB" })).toBe("high|phb|elf|phb");
    const base = { name: "High", source: "PHB", raceName: "Elf", raceSource: "PHB", entries: ["Keen."] };
    const copy = { name: "High", source: "PHB", raceName: "Half-Elf", raceSource: "PHB", _copy: { name: "High", source: "PHB", raceName: "Elf", raceSource: "PHB" } };
    resolveCopies("subrace", [copy, base]);
    expect(copy).toMatchObject({ raceName: "Half-Elf", entries: ["Keen."] });
  });
});
