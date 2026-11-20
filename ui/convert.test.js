import { describe, expect, it } from "vitest";
import { background, buildPack, condition, crNumber, equipment, feat, featureUid, magicItem, monster, PackBuilder, spell, subclassFeatureUid } from "./convert.js";
import { resolveCopies } from "./copy.js";

/** The checks Koldron makes when it loads a pack (src-tauri/src/packs.rs), so a built pack installs. */
function packErrors({ manifest, files }) {
  const errors = [];
  for (const k of ["schema", "id", "name", "version", "license", "attribution", "ruleset", "files"]) if (manifest[k] === undefined) errors.push(`no ${k}`);
  if (!/^[a-z0-9-]+$/.test(manifest.id)) errors.push("bad id");
  for (const { type, path } of manifest.files) {
    const seen = new Set();
    for (const e of files[path]) {
      if (!e.index || seen.has(e.index)) errors.push(`${type}: index ${e.index}`);
      seen.add(e.index);
      if (!e.name?.trim()) errors.push(`${type} ${e.index}: no name`);
      if (type === "monsters" && ["challenge_rating", "xp"].some((k) => e[k] != null && typeof e[k] !== "number")) errors.push(`${e.index}: cr/xp`);
    }
  }
  const sections = new Set((files["data/rule-sections.json"] ?? []).map((s) => s.index));
  for (const c of files["data/rules.json"] ?? []) for (const s of c.subsections) if (!sections.has(s.index)) errors.push(`${c.index}: ${s.index}`);
  return errors;
}

const data = (lists, extra = {}) => ({ lists: { monster: [], spell: [], item: [], baseitem: [], feat: [], background: [], condition: [], race: [], subrace: [], class: [], subclass: [], classFeature: [], subclassFeature: [], ...lists }, ...extra });

describe("monster", () => {
  it("maps a data stat block to the SRD monster fields", () => {
    const pack = new PackBuilder();
    const fluff = new Map([["adult red dragon|mm", { images: [{ type: "image", href: { type: "internal", path: "bestiary/MM/Adult Red Dragon.webp" } }], entries: ["Greedy."] }]]);
    const m = monster(
      {
        name: "Adult Red Dragon",
        source: "MM",
        size: ["H"],
        type: { type: "dragon", tags: ["chromatic"] },
        alignment: ["C", "E"],
        ac: [{ ac: 19, from: ["natural armor"] }],
        hp: { average: 256, formula: "19d12 + 133" },
        speed: { walk: 40, climb: 40, fly: { number: 80, condition: "(hover)" }, canHover: true },
        str: 27, dex: 10, con: 25, int: 16, wis: 13, cha: 23,
        save: { dex: "+6" },
        skill: { perception: "+13", "sleight of hand": "+1" },
        senses: ["blindsight 60 ft.", "darkvision 120 ft."],
        passive: 23,
        immune: ["fire"],
        resist: [{ resist: ["bludgeoning", "piercing", "slashing"], note: "from nonmagical attacks" }],
        conditionImmune: ["frightened"],
        languages: ["Common", "Draconic"],
        cr: { cr: "17", lair: "18" },
        trait: [{ name: "Legendary Resistance (3/Day)", entries: ["It succeeds."] }],
        action: [{ name: "Rend", entries: ["{@atkr m} {@hit 14}, reach 10 ft. {@h}13 ({@damage 1d10 + 8}) Slashing damage."] }],
        legendary: [{ name: "Pounce", entries: ["It moves."] }],
        spellcasting: [{ name: "Spellcasting", type: "spellcasting", headerEntries: ["It casts:"], will: ["{@spell command|XPHB}"], daily: { "1e": ["{@spell fireball|XPHB}"] }, displayAs: "action" }],
      },
      pack,
      { fluff: { monster: fluff } },
    );
    expect(m).toMatchObject({
      index: "adult-red-dragon",
      size: "Huge",
      type: "dragon",
      alignment: "chaotic evil",
      armor_class: [{ value: 19 }],
      hit_points: 256,
      hit_dice: "19d12",
      hit_points_roll: "19d12 + 133",
      speed: { walk: "40 ft.", climb: "40 ft.", fly: "80 ft. (hover)" },
      strength: 27,
      charisma: 23,
      damage_immunities: ["fire"],
      damage_resistances: [{ name: "bludgeoning, piercing, and slashing from nonmagical attacks" }],
      condition_immunities: [{ index: "frightened", name: "Frightened" }],
      senses: { blindsight: "60 ft.", darkvision: "120 ft.", passive_perception: 23 },
      languages: "Common, Draconic",
      challenge_rating: 17,
      proficiency_bonus: 6,
      xp: 18000,
      xp_in_lair: 20000,
      image: "img/bestiary/mm/adult-red-dragon.webp",
      desc: "Greedy.",
    });
    expect(m.speed.hover).toBeUndefined();
    expect(m.proficiencies.map((p) => [p.proficiency.name, p.value])).toEqual([["Saving Throw: DEX", 6], ["Skill: Perception", 13], ["Skill: Sleight of Hand", 1]]);
    expect(m.special_abilities[0].name).toBe("Legendary Resistance (3/Day)");
    expect(m.actions[0].desc).toBe("*Melee Attack Roll:* +14, reach 10 ft. *Hit:* 13 (1d10 + 8) Slashing damage.");
    expect(m.actions[1]).toEqual({ name: "Spellcasting", desc: "It casts:\n\n- **At Will:** command\n- **1/Day Each:** fireball" });
    expect(m.legendary_actions).toHaveLength(1);
    expect(pack.images).toEqual({ "bestiary/MM/Adult Red Dragon.webp": "img/bestiary/mm/adult-red-dragon.webp" });
  });

  it("reads challenge ratings and imports a monster without one, leaving CR, XP and PB out", () => {
    expect([crNumber("1/8"), crNumber("1/2"), crNumber({ cr: "3" }), crNumber("Unknown"), crNumber(undefined)]).toEqual([0.125, 0.5, 3, null, null]);
    const pack = new PackBuilder();
    const spirit = monster({ name: "Aberrant Spirit", source: "TCE" }, pack, {});
    expect(spirit.name).toBe("Aberrant Spirit");
    expect(["challenge_rating", "xp", "proficiency_bonus"].some((k) => k in spirit)).toBe(false);
    const odd = monster({ name: "Odd", source: "X", cr: "31" }, pack, {});
    expect(odd.challenge_rating).toBe(31);
    expect("xp" in odd).toBe(false);
    expect(monster({ name: "Goblin", source: "MM", cr: "1/4" }, pack, {})).toMatchObject({ challenge_rating: 0.25, xp: 50 });
    expect(pack.skipped).toEqual({});
  });

  it("takes the original's fluff for a copy", () => {
    const pack = new PackBuilder();
    const fluff = new Map([["goblin|mm", { images: [{ type: "image", href: { type: "internal", path: "bestiary/MM/Goblin.png" } }] }]]);
    const m = monster({ name: "Goblin Boss", source: "XMM", cr: "1", _copiedFrom: { name: "Goblin", source: "MM" } }, pack, { fluff: { monster: fluff } });
    expect(m.image).toBe("img/bestiary/mm/goblin.png");
  });
});

describe("spell", () => {
  it("maps casting time, range, components, duration and class lists", () => {
    const s = spell(
      {
        name: "Shield",
        source: "XPHB",
        level: 1,
        school: "A",
        time: [{ number: 1, unit: "reaction", condition: "which you take when you are hit" }],
        range: { type: "point", distance: { type: "self" } },
        components: { v: true, s: true, m: { text: "a {@item shield|XPHB}", cost: 0 } },
        duration: [{ type: "timed", duration: { type: "minute", amount: 1 }, concentration: true }],
        meta: { ritual: true },
        entries: ["An invisible barrier."],
        entriesHigherLevel: [{ type: "entries", name: "Using a Higher-Level Spell Slot", entries: ["More {@dice 1d6}."] }],
      },
      new PackBuilder(),
      { spellClasses: new Map([["shield|xphb", ["Wizard", "Sorcerer", "Wizard"]]]) },
    );
    expect(s).toEqual({
      index: "shield",
      name: "Shield",
      level: 1,
      school: { index: "abjuration", name: "Abjuration" },
      classes: [{ index: "wizard", name: "Wizard" }, { index: "sorcerer", name: "Sorcerer" }],
      casting_time: "Reaction, which you take when you are hit",
      ritual: true,
      range: "Self",
      components: ["V", "S", "M"],
      material: "a shield",
      duration: "up to 1 minute",
      concentration: true,
      description: "An invisible barrier.",
      higher_level: "More 1d6.",
    });
    const fire = spell({ name: "Fireball", level: 3, school: "V", time: [{ number: 1, unit: "action" }], range: { type: "point", distance: { type: "feet", amount: 150 } }, duration: [{ type: "instant" }] }, new PackBuilder(), {});
    expect([fire.casting_time, fire.range, fire.duration]).toEqual(["Action", "150 feet", "Instantaneous"]);
  });
});

describe("items, feats, backgrounds, conditions", () => {
  it("maps base items to equipment with cost, weight and weapon facts", () => {
    expect(equipment({ name: "Longsword", source: "XPHB", type: "M|XPHB", value: 1500, weight: 3, dmg1: "1d8", dmgType: "S", dmg2: "1d10", property: ["V|XPHB"], mastery: ["Sap|XPHB"] })).toEqual({
      index: "longsword",
      name: "Longsword",
      equipment_categories: [{ index: "weapon", name: "Weapon" }],
      cost: { quantity: 15, unit: "gp" },
      weight: 3,
      description: "**Damage:** 1d8 Slashing (Versatile 1d10)\n\n**Properties:** Versatile\n\n**Mastery:** Sap",
    });
    expect(equipment({ name: "Rope", type: "G", value: 5, entries: ["Strong."] }).cost).toEqual({ quantity: 5, unit: "cp" });
  });

  it("maps magic items with rarity, attunement and their picture", () => {
    const pack = new PackBuilder();
    const item = magicItem({ name: "Cloak of Elvenkind", source: "DMG", wondrous: true, rarity: "uncommon", reqAttune: true, entries: ["Hidden."] }, pack, { fluff: { item: new Map([["cloak of elvenkind|dmg", { images: [{ type: "image", href: { type: "internal", path: "items/DMG/Cloak of Elvenkind.webp" } }] }]]) } });
    expect(item).toEqual({
      index: "cloak-of-elvenkind",
      name: "Cloak of Elvenkind",
      equipment_category: { index: "wondrous-item", name: "Wondrous Item" },
      rarity: { name: "Uncommon" },
      attunement: true,
      desc: "*Wondrous Item, Uncommon (Requires Attunement)*\n\nHidden.",
      image: "img/items/dmg/cloak-of-elvenkind.webp",
    });
    expect(magicItem({ name: "Wand", rarity: "very rare", reqAttune: "by a wizard", type: "WD" }, pack, {}).desc).toBe("*Wand, Very Rare (Requires Attunement by a wizard)*");
  });

  it("maps feats with their type and prerequisite, backgrounds and conditions", () => {
    expect(feat({ name: "Great Weapon Master", category: "G", prerequisite: [{ level: 4, ability: [{ str: 13 }] }], entries: ["Hit hard."] })).toEqual({
      index: "great-weapon-master",
      name: "Great Weapon Master",
      type: "general",
      description: "*Prerequisite: Level 4+, Strength 13+*\n\nHit hard.",
    });
    expect(
      background({ name: "Soldier", ability: [{ choose: { weighted: { from: ["str", "dex", "con"], weights: [2, 1] } } }], feats: [{ "savage attacker|xphb": true }], skillProficiencies: [{ athletics: true, intimidation: true }], toolProficiencies: [{ "gaming set": true }], entries: ["A soldier."] }),
    ).toEqual({
      index: "soldier",
      name: "Soldier",
      ability_scores: [{ index: "str", name: "STR" }, { index: "dex", name: "DEX" }, { index: "con", name: "CON" }],
      proficiencies: [{ index: "skill-athletics", name: "Skill: Athletics" }, { index: "skill-intimidation", name: "Skill: Intimidation" }, { index: "tool-gaming-set", name: "Tool: Gaming Set" }],
      feat: { index: "savage-attacker", name: "Savage Attacker" },
      description: "A soldier.",
    });
    expect(condition({ name: "Blinded", entries: [{ type: "list", items: ["Can't see."] }] })).toEqual({ index: "blinded", name: "Blinded", description: "- Can't see." });
  });
});

describe("feature references", () => {
  it("fill in the default sources", () => {
    expect(featureUid("Fighting Style|Fighter||1")).toEqual({ name: "Fighting Style", className: "Fighter", classSource: "PHB", level: 1, source: "PHB" });
    expect(featureUid({ classFeature: "Weapon Mastery|Fighter|XPHB|1" }).source).toBe("XPHB");
    expect(subclassFeatureUid("Champion|Fighter|XPHB|Champion|XPHB|3")).toEqual({ name: "Champion", className: "Fighter", classSource: "XPHB", shortName: "Champion", subclassSource: "XPHB", level: 3, source: "XPHB" });
  });
});

describe("buildPack", () => {
  const src = { id: "XPHB", name: "Player's Handbook (2024)", ruleset: "2024" };

  it("builds one valid pack per source: book text, entities, species, classes; skips and counts the rest", () => {
    const monsters = [
      { name: "Goblin", source: "MM", cr: "1/4" },
      { name: "Goblin Warrior", source: "XPHB", _copy: { name: "Goblin", source: "MM", _mod: { _: { mode: "addSenses", senses: [] } } } },
      { name: "Lost", source: "XPHB", _copy: { name: "Gone", source: "ZZZ" } },
      { name: "Twin", source: "XPHB", cr: "1" },
      { name: "Twin", source: "XPHB", cr: "2" },
    ];
    const { missing, skipped } = resolveCopies("monster", monsters);
    expect(missing).toHaveLength(1);
    const books = new Map([
      [
        "xphb",
        [
          { type: "section", name: "Playing the Game", entries: ["Roll a {@dice d20}.", { type: "entries", name: "Hiding", entries: ["Be sneaky."] }, "After hiding.", { type: "inset", name: "Tip", entries: ["Read it."] }] },
          { type: "section", name: "Playing the Game", entries: ["Twice."] },
        ],
      ],
    ]);
    const built = buildPack(
      src,
      data(
        {
          monster: monsters,
          spell: [{ name: "Fireball", source: "XPHB", level: 3, school: "V", entries: ["Boom."] }, { name: "Fireball", source: "PHB", level: 3, school: "V" }],
          item: [{ name: "Abacus", source: "XPHB", rarity: "none", value: 200 }, { name: "Potion of Healing", source: "XPHB", rarity: "common", type: "P" }],
          race: [{ name: "Elf", source: "XPHB", size: ["M"], speed: 30, entries: ["Elves are old.", { type: "entries", name: "Darkvision", entries: ["You see."] }] }],
          subrace: [{ name: "High", source: "XPHB", raceName: "Elf", raceSource: "XPHB", entries: [{ type: "entries", name: "Cantrip", entries: ["Magic."] }] }, { source: "XPHB", raceName: "Elf", raceSource: "XPHB" }],
          class: [
            {
              name: "Fighter",
              source: "XPHB",
              hd: { number: 1, faces: 10 },
              proficiency: ["str", "con"],
              primaryAbility: [{ str: true }, { dex: true }],
              startingProficiencies: { armor: ["light", "{@item shield|XPHB|shields}"], weapons: ["simple", "martial"], skills: [{ choose: { from: ["athletics", "history"], count: 2 } }] },
              multiclassing: { requirements: { or: [{ str: 13, dex: 13 }] } },
              classTableGroups: [{ colLabels: ["Second Wind", "Weapon Mastery"], rows: Array.from({ length: 20 }, (_, i) => [i < 3 ? 2 : 3, "{@dice 1d6}"]) }],
              classFeatures: ["Fighting Style|Fighter|XPHB|1", "Second Wind|Fighter|XPHB|1", { classFeature: "Fighter Subclass|Fighter|XPHB|3", gainSubclassFeature: true }, "Ability Score Improvement|Fighter|XPHB|4", "Ability Score Improvement|Fighter|XPHB|6"],
            },
          ],
          classFeature: [
            { name: "Fighting Style", source: "XPHB", className: "Fighter", classSource: "XPHB", level: 1, entries: ["Pick one.", { type: "refFeat", feat: "Archery|XPHB" }] },
            { name: "Second Wind", source: "XPHB", className: "Fighter", classSource: "XPHB", level: 1, entries: ["Heal."] },
            { name: "Fighter Subclass", source: "XPHB", className: "Fighter", classSource: "XPHB", level: 3, entries: ["Choose."] },
            { name: "Ability Score Improvement", source: "XPHB", className: "Fighter", classSource: "XPHB", level: 4, entries: ["Improve."] },
            { name: "Ability Score Improvement", source: "XPHB", className: "Fighter", classSource: "XPHB", level: 6, entries: ["Again."] },
            { name: "Second Wind", source: "PHB", className: "Fighter", classSource: "PHB", level: 1, entries: ["Old."] },
          ],
          subclass: [{ name: "Champion", shortName: "Champion", source: "XPHB", className: "Fighter", classSource: "XPHB", subclassFeatures: ["Champion|Fighter|XPHB|Champion|XPHB|3"] }],
          subclassFeature: [{ name: "Champion", source: "XPHB", className: "Fighter", classSource: "XPHB", subclassShortName: "Champion", subclassSource: "XPHB", level: 3, entries: ["Crit more."] }],
        },
        { books, modsSkipped: skipped, spellClasses: new Map() },
      ),
      "2.10.0",
    );
    expect(packErrors(built.pack)).toEqual([]);
    const f = built.pack.files;
    expect(built.pack.manifest).toMatchObject({ schema: 1, id: "5e-xphb", name: "Player's Handbook (2024)", version: "2.10.0", ruleset: "2024", license: "Proprietary" });
    expect(built.pack.manifest.attribution).toContain("Wizards of the Coast LLC");
    expect(built.pack.license).toContain("personal use");

    expect(f["data/rules.json"].map((c) => [c.index, c.desc, c.subsections])).toEqual([
      ["playing-the-game", "Roll a d20.", [{ index: "playing-the-game-hiding" }, { index: "playing-the-game-tip" }]],
      ["playing-the-game-2", "Twice.", []],
    ]);
    expect(f["data/rule-sections.json"]).toEqual([
      { index: "playing-the-game-hiding", name: "Hiding", desc: "Be sneaky.\n\nAfter hiding." },
      { index: "playing-the-game-tip", name: "Tip", desc: "> Read it." },
    ]);
    expect(f["data/monsters.json"].map((m) => [m.index, m.challenge_rating])).toEqual([["goblin-warrior", 0.25], ["twin", 1], ["twin-2", 2]]);
    expect(f["data/spells.json"].map((s) => s.index)).toEqual(["fireball"]);
    expect(f["data/equipment.json"].map((e) => e.index)).toEqual(["abacus"]);
    expect(f["data/magic-items.json"][0].equipment_category.name).toBe("Potion");

    expect(f["data/species.json"]).toEqual([
      { index: "elf", name: "Elf", size: "Medium", speed: 30, traits: [{ index: "elf-darkvision", name: "Darkvision" }], subspecies: [{ index: "elf-high", name: "Elf (High)" }], desc: "Elves are old." },
    ]);
    expect(f["data/subspecies.json"][0]).toMatchObject({ index: "elf-high", species: { index: "elf", name: "Elf" }, traits: [{ index: "elf-high-cantrip", name: "Cantrip" }] });
    expect(f["data/traits.json"].map((t) => t.index)).toEqual(["elf-darkvision", "elf-high-cantrip"]);

    const [fighter] = f["data/classes.json"];
    expect(fighter).toMatchObject({
      index: "fighter",
      hit_die: 10,
      primary_ability: { desc: "Strength or Dexterity" },
      saving_throws: [{ index: "str", name: "STR" }, { index: "con", name: "CON" }],
      proficiencies: [{ name: "Light Armor" }, { name: "Shields" }, { name: "Simple Weapons" }, { name: "Martial Weapons" }],
      proficiency_choices: [{ desc: "Choose 2: Athletics, History" }],
      multi_classing: { prerequisites: [{ ability_score: { index: "str", name: "STR" }, minimum_score: 13 }, { ability_score: { index: "dex", name: "DEX" }, minimum_score: 13 }] },
    });
    const levels = f["data/levels.json"];
    expect(levels).toHaveLength(20);
    expect(levels[0]).toMatchObject({ index: "fighter-1", level: 1, prof_bonus: 2, class: { index: "fighter" }, class_specific: { second_wind: 2, weapon_mastery: { dice_count: 1, dice_value: 6 } } });
    expect(levels[0].features.map((x) => x.index)).toEqual(["fighter-fighting-style-1", "fighter-second-wind-1"]);
    expect(levels[5].features.map((x) => x.name)).toEqual(["Ability Score Improvement"]);
    expect(levels[4].prof_bonus).toBe(3);
    expect(f["data/features.json"].find((x) => x.index === "fighter-fighting-style-1").description).toBe("Pick one.\n\n**Archery**");
    expect(f["data/subclasses.json"]).toEqual([{ index: "fighter-champion", name: "Champion", class: { index: "fighter", name: "Fighter" }, features: [{ index: "fighter-champion-champion-3", name: "Champion", level: 3 }] }]);
    expect(f["data/features.json"].find((x) => x.subclass)).toMatchObject({ subclass: { index: "fighter-champion", name: "Champion" }, level: 3 });

    expect(built.report.counts).toMatchObject({ rules: 2, "rule-sections": 2, monsters: 3, spells: 1, classes: 1, levels: 20, subclasses: 1 });
    expect(built.report.skipped).toEqual({
      "copies whose original wasn't found (not imported)": ["Lost"],
      "imported without one or more of their changes from the original": ["Goblin Warrior"],
      "subraces without a name of their own (not imported)": ["Elf (XPHB)"],
    });
  });

  it("keeps indexes unique and names never empty", () => {
    const pack = new PackBuilder();
    expect([pack.add("feats", { index: "a", name: "A" }).index, pack.add("feats", { index: "a", name: "" }).index, pack.add("spells", { index: "a", name: "A" }).index]).toEqual(["a", "a-2", "a"]);
    expect(pack.entries.feats[1].name).toBe("Untitled");
  });

  it("is null for a source with nothing to show", () => {
    expect(buildPack({ id: "NONE", name: "None", ruleset: "2014" }, data({}), "1")).toBeNull();
  });
});
