import { describe, expect, it } from "vitest";
import { inline, md, plain, slug } from "./md.js";

describe("inline tags", () => {
  it("shows each tag's display text", () => {
    expect(plain("Cast {@spell fireball|XPHB} or {@spell fireball|XPHB|the big boom}.")).toBe("Cast fireball or the big boom.");
    expect(plain("{@dc 15}, {@hit 5}, {@hit -1}, {@damage 2d6}, {@dice 1d20+3|+3}, {@recharge 5}, {@recharge}")).toBe("DC 15, +5, -1, 2d6, +3, (Recharge 5–6), (Recharge 6)");
    expect(plain("{@filter Warlock spells|spells|class=Warlock} {@area Hall|036|x} {@chance 25}")).toBe("Warlock spells Hall 25 percent");
    expect(plain("{@classFeature Rage|Barbarian||1} {@deity Bane|Faerûnian|SCAG|the Black Lord}")).toBe("Rage the Black Lord");
    expect(plain("unclosed {@b tag")).toBe("unclosed {@b tag");
  });

  it("writes Markdown: bold and italic, attack labels, escaped text", () => {
    expect(inline("{@b bold {@i and italic}} text")).toBe("**bold *and italic*** text");
    expect(inline("{@atkr m} {@hit 14}, reach 10 ft. {@h}13 ({@damage 1d10 + 8}) damage")).toBe("*Melee Attack Roll:* +14, reach 10 ft. *Hit:* 13 (1d10 + 8) damage");
    expect(inline("{@actSave dex} {@dc 14}. {@actSaveFail} half")).toBe("*Dexterity Saving Throw:* DC 14. *Failure:* half");
    expect(inline("a*b_c|d")).toBe("a\\*b\\_c\\|d");
    expect(inline("{@b  spaced }x")).toBe(" **spaced** x");
  });

  it("slugs names", () => {
    expect(slug("Ancient Red Dragon (Hoard)")).toBe("ancient-red-dragon-hoard");
    expect(slug("Tasha’s Hideous Laughter")).toBe("tashas-hideous-laughter");
    expect(slug("Ælf Éclair")).toBe("lf-eclair");
    expect(slug("!!")).toBe("entry");
  });
});

describe("md", () => {
  it("renders sections as headings, keeps paragraphs apart and leaves images out", () => {
    const out = md(
      [
        "Intro {@b text}.",
        { type: "image", href: { type: "internal", path: "x.webp" } },
        { type: "entries", name: "Hiding", entries: ["Make a {@skill Stealth} check.", { type: "entries", name: "Deeper", entries: ["One."] }] },
      ],
      3,
    );
    expect(out).toBe("Intro **text**.\n\n### Hiding\n\nMake a Stealth check.\n\n#### Deeper\n\nOne.");
  });

  it("runs names in from level 6 and for list items", () => {
    expect(md({ type: "entries", name: "Rage Damage", entries: ["You deal more.", "Second."] }, 6)).toBe("***Rage Damage.*** You deal more.\n\nSecond.");
    expect(md({ type: "list", items: ["One", { type: "item", name: "Two:", entry: "text" }, { type: "list", items: ["Nested"] }] })).toBe("- One\n- **Two:** text\n- Nested");
  });

  it("renders tables with a header row, captions and cells", () => {
    const out = md({
      type: "table",
      caption: "Loot",
      colLabels: ["{@dice d6}", "Item"],
      rows: [
        [{ type: "cell", roll: { min: 1, max: 3 } }, "Gold | silver"],
        { type: "row", row: [{ type: "cell", roll: { exact: 4 } }, "Gem"] },
      ],
    });
    expect(out).toBe("**Loot**\n\n| d6 | Item |\n| --- | --- |\n| 1–3 | Gold \\| silver |\n| 4 | Gem |");
    expect(md({ type: "table", rows: [["a", "b"]] })).toBe("|  |  |\n| --- | --- |\n| a | b |");
  });

  it("quotes insets and read-aloud text, escapes block starts", () => {
    expect(md({ type: "insetReadaloud", entries: ["You see a door.", "It creaks."] })).toBe("> You see a door.\n\n> It creaks.");
    expect(md({ type: "quote", entries: ["Words."], by: "Elminster", from: "Notes" })).toBe("> Words.\n\n> — Elminster, *Notes*");
    expect(md(["# not a heading", "1. not a list", "- not an item"])).toBe("\\# not a heading\n\n\\1. not a list\n\n\\- not an item");
  });

  it("names referenced features and formulas", () => {
    expect(md([{ type: "refClassFeature", classFeature: "Fighting Style|Fighter|XPHB|1" }, { type: "abilityDc", name: "Spell", attributes: ["int"] }])).toBe(
      "**Fighting Style**\n\n**Spell save DC** = 8 + your Proficiency Bonus + your Intelligence modifier",
    );
  });
});
