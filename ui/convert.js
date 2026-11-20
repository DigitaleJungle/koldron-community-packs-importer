// Rules data entities → Koldron pack entries (packs/packs.md; field names as the SRD pack's 5e-database data), and
// one pack per source. What can't be mapped is skipped and counted, never failing the pack.
import { inline, md, plain, slug } from "./md.js";
import { identity } from "./copy.js";
import { packIdOf } from "./sources.js";

const SIZE = { T: "Tiny", S: "Small", M: "Medium", L: "Large", H: "Huge", G: "Gargantuan" };
const SCHOOL = { A: "Abjuration", C: "Conjuration", D: "Divination", E: "Enchantment", V: "Evocation", I: "Illusion", N: "Necromancy", T: "Transmutation", P: "Psionic" };
const ABILITY_NAME = { str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma" };
const DAMAGE = { A: "acid", B: "bludgeoning", C: "cold", F: "fire", O: "force", L: "lightning", N: "necrotic", P: "piercing", I: "poison", Y: "psychic", R: "radiant", S: "slashing", T: "thunder" };
const PROPERTY = { A: "Ammunition", AF: "Ammunition", F: "Finesse", H: "Heavy", L: "Light", LD: "Loading", R: "Reach", S: "Special", T: "Thrown", "2H": "Two-Handed", V: "Versatile", RLD: "Reload", BF: "Burst Fire" };
const ITEM_TYPE = {
  M: "Weapon", R: "Weapon", A: "Ammunition", AF: "Ammunition", LA: "Armor", MA: "Armor", HA: "Armor", S: "Armor", RD: "Rod", RG: "Ring", WD: "Wand",
  P: "Potion", SC: "Scroll", G: "Adventuring Gear", INS: "Tools", T: "Tools", AT: "Tools", GS: "Tools", SCF: "Adventuring Gear", TAH: "Mounts and Vehicles",
  MNT: "Mounts and Vehicles", VEH: "Mounts and Vehicles", SHP: "Mounts and Vehicles", AIR: "Mounts and Vehicles", FD: "Adventuring Gear", TG: "Trade Goods",
  $: "Treasure", $A: "Treasure", $C: "Treasure", $G: "Treasure", EXP: "Adventuring Gear", OTH: "Adventuring Gear",
};
// The 5e XP per challenge rating, written into each monster as the pack's data (the app reads `xp` from packs).
const XP = { 0: 10, 0.125: 25, 0.25: 50, 0.5: 100, 1: 200, 2: 450, 3: 700, 4: 1100, 5: 1800, 6: 2300, 7: 2900, 8: 3900, 9: 5000, 10: 5900, 11: 7200, 12: 8400, 13: 10000, 14: 11500, 15: 13000, 16: 15000, 17: 18000, 18: 20000, 19: 22000, 20: 25000, 21: 33000, 22: 41000, 23: 50000, 24: 62000, 25: 75000, 26: 90000, 27: 105000, 28: 120000, 29: 135000, 30: 155000 };

const list = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
/** "sleight of hand" → "Sleight of Hand". */
const titleCase = (s) => plain(s).replace(/(^|[\s(/-])(\w)(\w*)/g, (m, before, ch, rest) => (before && ["of", "and", "the"].includes(ch + rest) ? m : before + ch.toUpperCase() + rest));
const ref = (name) => ({ index: slug(name), name: plain(name) });
const code = (v) => String(v ?? "").split("|")[0];
const sameSource = (a, b) => String(a ?? "").toLowerCase() === String(b ?? "").toLowerCase();

/** A pack being built: entries per type with unique indexes, its images and what was skipped. */
export class PackBuilder {
  entries = {};
  used = {};
  images = {};
  skipped = {};

  /** Adds an entry, its index made unique within the type; returns the entry (with its final index). */
  add(type, entry) {
    const used = (this.used[type] ??= new Set());
    let index = entry.index || "entry";
    for (let n = 2; used.has(index); n++) index = `${entry.index}-${n}`;
    used.add(index);
    entry.index = index;
    // An empty name would make the app refuse the whole pack.
    if (!String(entry.name ?? "").trim()) entry.name = "Untitled";
    (this.entries[type] ??= []).push(entry);
    return entry;
  }

  /** Notes entries (their names) that were left out, or imported with something missing, under `reason`. */
  skip(reason, names) {
    if (names.length) (this.skipped[reason] ??= []).push(...names);
  }

  /** The pack's path for an image in the archive (kept plain ASCII, lowercase), remembered for the images import. */
  image(path) {
    if (typeof path !== "string" || !/\.(png|jpe?g|webp)$/i.test(path)) return undefined;
    const to = `img/${path.replace(/^\/+/, "").toLowerCase().replace(/[^a-z0-9./-]+/g, "-").replace(/\.{2,}/g, ".")}`;
    this.images[path] = to;
    return to;
  }
}

/** The first internal image of fluff or entries. */
function firstImage(...sources) {
  for (const s of sources) {
    let found;
    const walk = (v) => {
      if (found || !v || typeof v !== "object") return;
      if (Array.isArray(v)) return v.forEach(walk);
      if (v.type === "image" && v.href?.type === "internal" && v.href.path) return (found = v.href.path);
      Object.values(v).forEach(walk);
    };
    walk(s);
    if (found) return found;
  }
  return undefined;
}

/** An entity's fluff: its own, the fluff file's (by name and source), or its original's when it's a copy. */
function fluffOf(e, fluffs, kind) {
  for (let at = e, hops = 0; at && hops < 10; hops++) {
    if (at.fluff?.entries || at.fluff?.images) return at.fluff;
    const named = at.fluff?._monsterFluff ?? at.fluff?._itemFluff ?? at;
    const found = fluffs?.get(identity(kind, named));
    if (found) return found;
    at = at._copiedFrom;
  }
  return null;
}

// --- Monsters ----------------------------------------------------------------------------------------------------

export const crNumber = (cr) => {
  const s = typeof cr === "object" && cr ? cr.cr : cr;
  if (typeof s === "number") return s;
  if (typeof s !== "string" || !s.trim()) return null;
  const [a, b] = s.split("/").map(Number);
  const n = b ? a / b : a;
  return Number.isFinite(n) ? n : null;
};
const proficiencyBonus = (cr) => (cr < 1 ? 2 : Math.floor((cr - 1) / 4) + 2);

function alignmentText(al, prefix) {
  const codes = list(al);
  if (codes.some((a) => typeof a === "object")) return codes.map((a) => (typeof a === "object" ? (a.special ?? alignmentText(a.alignment)) : alignmentText([a]))).join(" or ");
  const has = (c) => codes.includes(c);
  const word = { L: "lawful", N: "neutral", NX: "neutral", NY: "neutral", C: "chaotic", G: "good", E: "evil", U: "unaligned", A: "any alignment" };
  let text;
  if (codes.length >= 4)
    text = has("E") && !has("G") ? "any evil alignment" : has("G") && !has("E") ? "any good alignment" : has("C") && !has("L") ? "any chaotic alignment" : has("L") && !has("C") ? "any lawful alignment" : "any alignment";
  else text = codes.map((c) => word[c] ?? String(c).toLowerCase()).join(" ");
  return prefix ? `${plain(prefix)}${text}`.trim() : text;
}

function typeText(t) {
  const type = typeof t === "object" && t ? t.type : t;
  if (typeof type === "string") return type.toLowerCase();
  if (Array.isArray(type?.choose)) return type.choose.join(" or ").toLowerCase();
  return "";
}

/** A damage or condition list: plain words stay words, a note or choice becomes one named phrase. */
function phrases(items, key) {
  const words = (v) => {
    if (typeof v === "string") return plain(v);
    if (v?.special) return plain(v.special);
    const inner = list(v?.[key]).map(words);
    const joined = inner.length > 1 ? `${inner.slice(0, -1).join(", ")}${inner.length > 2 ? "," : ""} and ${inner.at(-1)}` : (inner[0] ?? "");
    return [v?.preNote && plain(v.preNote), joined, v?.note && plain(v.note)].filter(Boolean).join(" ");
  };
  return list(items).map((v) => (typeof v === "string" ? plain(v) : { name: words(v) }));
}

function speedOf(s) {
  if (typeof s === "number") return { walk: `${s} ft.` };
  const out = {};
  for (const mode of ["walk", "burrow", "climb", "fly", "swim"]) {
    const v = s?.[mode];
    if (v === undefined || v === false) continue;
    const n = typeof v === "number" ? v : v?.number;
    if (typeof n !== "number") continue;
    out[mode] = `${n} ft.${typeof v === "object" && v.condition ? ` ${plain(v.condition)}` : ""}`;
  }
  if (s?.canHover && !/hover/.test(out.fly ?? "")) out.hover = true;
  return out;
}

function sensesOf(m) {
  const out = {};
  for (const sense of list(m.senses)) {
    const text = plain(sense);
    const at = /^(\D+?)\s+(\d.*)$/.exec(text);
    if (at) out[at[1].toLowerCase().replace(/\s+/g, "_")] = at[2];
    else if (text) out[text.toLowerCase().replace(/\s+/g, "_")] = "";
  }
  const passive = typeof m.passive === "number" ? m.passive : parseInt(plain(m.passive), 10);
  if (Number.isFinite(passive)) out.passive_perception = passive;
  return out;
}

function proficienciesOf(m) {
  const out = [];
  for (const [ab, v] of Object.entries(m.save ?? {})) {
    const n = parseInt(plain(v), 10);
    if (Number.isFinite(n)) out.push({ value: n, proficiency: { index: `saving-throw-${ab}`, name: `Saving Throw: ${ab.toUpperCase()}` } });
  }
  for (const [skill, v] of Object.entries(m.skill ?? {})) {
    const n = parseInt(plain(v), 10);
    if (Number.isFinite(n)) out.push({ value: n, proficiency: { index: `skill-${slug(skill)}`, name: `Skill: ${titleCase(skill)}` } });
  }
  return out;
}

const PERIODS = [["daily", "Day"], ["restLong", "Long Rest"], ["rest", "Rest"], ["recharge", "Recharge"], ["weekly", "Week"], ["monthly", "Month"], ["yearly", "Year"]];
/** A monster's spellcasting block as one named text. */
function spellcastingText(sc) {
  const hidden = list(sc.hidden);
  const lines = [];
  const spells = (names) => list(names).map((s) => inline(typeof s === "string" ? s : (s?.entry ?? ""))).join(", ");
  if (sc.will && !hidden.includes("will")) lines.push(`- **At Will:** ${spells(sc.will)}`);
  for (const [period, unit] of PERIODS) {
    if (!sc[period] || hidden.includes(period)) continue;
    for (const key of Object.keys(sc[period]).sort()) lines.push(`- **${parseInt(key, 10)}/${unit}${key.endsWith("e") ? " Each" : ""}:** ${spells(sc[period][key])}`);
  }
  for (const level of Object.keys(sc.spells ?? {}).sort((a, b) => a - b)) {
    const group = sc.spells[level];
    const label = level === "0" ? "Cantrips (at will)" : `Level ${level}${group.slots ? ` (${group.slots} slots)` : ""}`;
    lines.push(`- **${label}:** ${spells(group.spells)}`);
  }
  return [md(sc.headerEntries, 6), lines.join("\n"), md(sc.footerEntries, 6)].filter(Boolean).join("\n\n");
}

const named = (items, suffix = "") => list(items).filter((a) => a && typeof a === "object").map((a) => ({ name: `${plain(a.name ?? "")}${suffix}`, desc: md(a.entries ?? a.entry, 6) }));

export function monster(m, pack, data) {
  const cr = crNumber(m.cr);
  // No challenge rating (summoned creatures): CR, XP and PB are left out, and the app shows "—".
  const hp = m.hp ?? {};
  const average = typeof hp.average === "number" ? hp.average : parseInt(plain(hp.special), 10);
  const lists = { special_abilities: named(m.trait), actions: named(m.action), bonus_actions: named(m.bonus), reactions: named(m.reaction), legendary_actions: [...named(m.legendary), ...named(m.mythic, " (Mythic)")] };
  const place = { action: "actions", bonus: "bonus_actions", reaction: "reactions", legendary: "legendary_actions" };
  for (const sc of list(m.spellcasting)) lists[place[sc.displayAs] ?? "special_abilities"].push({ name: plain(sc.name ?? "Spellcasting"), desc: spellcastingText(sc) });
  const fluff = fluffOf(m, data.fluff?.monster, "monsterFluff");
  const out = {
    index: slug(m.name),
    name: plain(m.name),
    size: list(m.size).map((s) => SIZE[s] ?? s).join(" or "),
    type: typeText(m.type),
    alignment: alignmentText(m.alignment, m.alignmentPrefix),
    armor_class: list(m.ac).map((a) => (typeof a === "number" ? a : a?.ac)).filter((v) => typeof v === "number").map((value) => ({ value })),
    ...(Number.isFinite(average) && { hit_points: average }),
    ...(typeof hp.formula === "string" && { hit_dice: /^\s*\d+d\d+/.exec(hp.formula)?.[0].trim() ?? hp.formula, hit_points_roll: hp.formula }),
    speed: speedOf(m.speed),
    ...Object.fromEntries(Object.entries(ABILITY_NAME).filter(([k]) => typeof m[k] === "number").map(([k, name]) => [name.toLowerCase(), m[k]])),
    proficiencies: proficienciesOf(m),
    damage_vulnerabilities: phrases(m.vulnerable, "vulnerable"),
    damage_resistances: phrases(m.resist, "resist"),
    damage_immunities: phrases(m.immune, "immune"),
    condition_immunities: phrases(m.conditionImmune, "conditionImmune").map((c) => ref(typeof c === "string" ? titleCase(c) : c.name)),
    senses: sensesOf(m),
    languages: list(m.languages).map(plain).join(", "),
    ...(cr !== null && { challenge_rating: cr, proficiency_bonus: proficiencyBonus(cr) }),
    ...(XP[cr] !== undefined && { xp: XP[cr] }),
    ...(typeof m.cr?.lair === "string" && XP[crNumber(m.cr.lair)] && { xp_in_lair: XP[crNumber(m.cr.lair)] }),
    ...Object.fromEntries(Object.entries(lists).filter(([, v]) => v.length)),
  };
  const image = pack.image(firstImage(fluff?.images, m.entries));
  if (image) out.image = image;
  if (fluff?.entries) out.desc = md(fluff.entries, 4);
  return out;
}

// --- Spells ------------------------------------------------------------------------------------------------------

function castingTime(t) {
  if (typeof t === "string") return plain(t);
  const one = { action: "Action", bonus: "Bonus Action", reaction: "Reaction" };
  const unit = t.unit === "bonus" ? "bonus action" : t.unit;
  const base = t.number === 1 && one[t.unit] ? one[t.unit] : `${t.number} ${unit}${t.number === 1 ? "" : "s"}`;
  return t.condition ? `${base}, ${plain(t.condition)}` : base;
}

function rangeText(r = {}) {
  const d = r.distance ?? {};
  if (r.type === "special") return "Special";
  const unit = d.type === "miles" ? (d.amount === 1 ? "mile" : "miles") : "feet";
  if (["cone", "line", "radius", "sphere", "cube", "emanation", "hemisphere", "cylinder"].includes(r.type)) return `Self (${d.amount}-${d.type === "miles" ? "mile" : "foot"} ${r.type})`;
  const fixed = { self: "Self", touch: "Touch", sight: "Sight", unlimited: "Unlimited" }[d.type];
  return fixed ?? (typeof d.amount === "number" ? `${d.amount} ${unit}` : titleCase(d.type ?? ""));
}

function durationText(d) {
  switch (d.type) {
    case "instant":
      return "Instantaneous";
    case "permanent":
      return list(d.ends).includes("dispel") ? `Until dispelled${list(d.ends).includes("trigger") ? " or triggered" : ""}` : "Permanent";
    case "special":
      return "Special";
    case "timed": {
      const n = d.duration?.amount ?? 1;
      const time = `${n} ${d.duration?.type ?? "round"}${n === 1 ? "" : "s"}`;
      return d.concentration || d.duration?.upTo ? `up to ${time}` : time;
    }
    default:
      return titleCase(d.type ?? "");
  }
}

export function spell(s, pack, data) {
  const c = s.components ?? {};
  const school = SCHOOL[s.school] ?? s.school ?? "";
  const classes = [...new Set([...(data.spellClasses?.get(`${s.name}|${s.source}`.toLowerCase()) ?? []), ...list(s.classes?.fromClassList).map((x) => x.name)])];
  const out = {
    index: slug(s.name),
    name: plain(s.name),
    level: s.level,
    school: ref(school),
    classes: classes.map(ref),
    casting_time: list(s.time).map(castingTime).join(" or "),
    ritual: !!s.meta?.ritual,
    range: rangeText(s.range),
    components: ["v", "s", "m"].filter((k) => c[k]).map((k) => k.toUpperCase()),
    duration: list(s.duration).map(durationText).join(" or "),
    concentration: list(s.duration).some((d) => d.concentration),
    description: md(s.entries, 5),
  };
  if (c.m) out.material = plain(typeof c.m === "string" ? c.m : c.m.text);
  if (s.entriesHigherLevel) out.higher_level = md(list(s.entriesHigherLevel).map((x) => x?.entries ?? x), 6);
  return out;
}

// --- Items -------------------------------------------------------------------------------------------------------

/** A price in copper pieces, in the largest coin it divides into. */
const cost = (cp) => (cp % 100 === 0 ? { quantity: cp / 100, unit: "gp" } : cp % 10 === 0 ? { quantity: cp / 10, unit: "sp" } : { quantity: cp, unit: "cp" });

/** What a weapon or armor does, a line each. */
function itemFacts(i) {
  const type = code(i.type);
  const props = list(i.property).map((p) => code(typeof p === "string" ? p : p?.uid));
  const dmg = i.dmg1 ? `${i.dmg1}${DAMAGE[i.dmgType] ? ` ${titleCase(DAMAGE[i.dmgType])}` : ""}${props.includes("V") && i.dmg2 ? ` (Versatile ${i.dmg2})` : ""}` : "";
  const ac = typeof i.ac !== "number" ? "" : type === "S" ? `+${i.ac}` : type === "LA" ? `${i.ac} + Dex modifier` : type === "MA" ? `${i.ac} + Dex modifier (max 2)` : String(i.ac);
  return [
    ["Damage", dmg],
    ["Range", typeof i.range === "string" ? `${i.range} ft.` : ""],
    ["Properties", props.map((p) => PROPERTY[p] ?? p).join(", ")],
    ["Mastery", list(i.mastery).map((m) => titleCase(code(typeof m === "string" ? m : m?.uid))).join(", ")],
    ["Armor Class", ac],
    ["Strength", i.strength ? String(i.strength) : ""],
    ["Stealth", i.stealth ? "Disadvantage" : ""],
  ]
    .filter(([, v]) => v)
    .map(([k, v]) => `**${k}:** ${v}`)
    .join("\n\n");
}

const isMagic = (i) => (i.rarity && i.rarity !== "none") || i.wondrous || i.reqAttune;

/** items-base.json and mundane items.json entries. */
export function equipment(i) {
  const category = ITEM_TYPE[code(i.type)] ?? "Adventuring Gear";
  const out = {
    index: slug(i.name),
    name: plain(i.name),
    equipment_categories: [ref(category)],
    description: [itemFacts(i), md(i.entries, 5)].filter(Boolean).join("\n\n"),
  };
  if (typeof i.value === "number" && i.value > 0) out.cost = cost(i.value);
  if (typeof i.weight === "number") out.weight = i.weight;
  return out;
}

export function magicItem(i, pack, data) {
  const category = i.wondrous ? "Wondrous Item" : i.staff ? "Staff" : (ITEM_TYPE[code(i.type)] ?? "Wondrous Item");
  const rarity = titleCase(i.rarity && i.rarity !== "none" ? i.rarity : "unknown");
  const attune = i.reqAttune === true ? " (Requires Attunement)" : typeof i.reqAttune === "string" ? ` (Requires Attunement ${plain(i.reqAttune)})` : "";
  const fluff = fluffOf(i, data.fluff?.item, "itemFluff");
  const out = {
    index: slug(i.name),
    name: plain(i.name),
    equipment_category: ref(category),
    rarity: { name: rarity },
    attunement: !!i.reqAttune,
    desc: [`*${category}, ${rarity}${attune}*`, itemFacts(i), md(i.entries, 5)].filter(Boolean).join("\n\n"),
  };
  const image = pack.image(firstImage(fluff?.images, i.entries));
  if (image) out.image = image;
  return out;
}

// --- Feats, backgrounds, conditions ------------------------------------------------------------------------------

function prerequisiteText(e) {
  return list(e.prerequisite)
    .map((p) => {
      const parts = [];
      if (p.level) parts.push(`Level ${typeof p.level === "number" ? p.level : p.level.level}+`);
      for (const a of list(p.ability)) for (const [k, v] of Object.entries(a)) parts.push(`${ABILITY_NAME[k] ?? k} ${v}+`);
      for (const r of list(p.race)) parts.push(titleCase(r.displayEntry ?? r.name ?? ""));
      for (const f of list(p.feat)) parts.push(titleCase(code(f)));
      if (p.spellcasting || p.spellcasting2020 || p.spellcastingFeature) parts.push("Spellcasting or Pact Magic feature");
      for (const k of list(p.proficiency)) parts.push(...Object.keys(k).map((x) => `${titleCase(x)} proficiency`));
      if (p.other) parts.push(plain(p.other));
      if (p.otherSummary?.entry) parts.push(plain(p.otherSummary.entry));
      return parts.join(", ");
    })
    .filter(Boolean)
    .join("; or ");
}

const FEAT_TYPE = { O: "origin", G: "general", FS: "fighting-style", "FS:P": "fighting-style", "FS:R": "fighting-style", EB: "epic-boon" };

export function feat(f) {
  const prereq = prerequisiteText(f);
  const out = { index: slug(f.name), name: plain(f.name), description: [prereq && `*Prerequisite: ${prereq}*`, md(f.entries, 5)].filter(Boolean).join("\n\n") };
  if (FEAT_TYPE[f.category]) out.type = FEAT_TYPE[f.category];
  return out;
}

const trueKeys = (objs) => list(objs).flatMap((o) => Object.entries(o ?? {}).filter(([, v]) => v === true).map(([k]) => k));

export function background(b) {
  const abilities = list(b.ability).flatMap((a) => (a.choose ? list(a.choose.weighted?.from ?? a.choose.from) : Object.keys(a)));
  const featName = trueKeys(b.feats)[0];
  const out = {
    index: slug(b.name),
    name: plain(b.name),
    ability_scores: [...new Set(abilities)].filter((a) => ABILITY_NAME[a]).map((a) => ({ index: a, name: a.toUpperCase() })),
    proficiencies: [...trueKeys(b.skillProficiencies).map((s) => `Skill: ${titleCase(s)}`), ...trueKeys(b.toolProficiencies).map((t) => `Tool: ${titleCase(t)}`)].map((name) => ({ index: slug(name), name })),
    description: md(b.entries, 5),
  };
  if (featName) out.feat = ref(titleCase(code(featName)));
  return out;
}

export const condition = (c) => ({ index: slug(c.name), name: plain(c.name), description: md(c.entries, 5) });

// --- Species -----------------------------------------------------------------------------------------------------

/** The named entries of a species become its traits; the rest is its text. 2014 ability increases get a trait too. */
function traitsOf(e, owner, pack) {
  const traits = [];
  const ability = list(e.ability)
    .map((a) => {
      const fixed = Object.entries(a).filter(([k, v]) => ABILITY_NAME[k] && typeof v === "number").map(([k, v]) => `${ABILITY_NAME[k]} ${v > 0 ? "+" : ""}${v}`);
      const choose = a.choose ? `Choose ${a.choose.count ?? 1} of ${list(a.choose.from).map((k) => ABILITY_NAME[k] ?? k).join(", ")} (+${a.choose.amount ?? 1})` : "";
      return [...fixed, choose].filter(Boolean).join(", ");
    })
    .filter(Boolean);
  if (ability.length) traits.push({ name: "Ability Score Increase", description: ability.join("; or ") });
  for (const t of list(e.entries)) if (t && typeof t === "object" && t.name) traits.push({ name: plain(t.name), description: md(t.entries ?? t.entry, 5) });
  return traits.map((t) => pack.add("traits", { index: `${owner.index}-${slug(t.name)}`, name: t.name, description: t.description, ...owner.link }));
}
const textOf = (e) => md(list(e.entries).filter((t) => !(t && typeof t === "object" && t.name)), 5);

export function species(r, pack) {
  const speed = typeof r.speed === "number" ? r.speed : r.speed?.walk;
  const out = pack.add("species", {
    index: slug(r.name),
    name: plain(r.name),
    ...(r.creatureTypes && { type: list(r.creatureTypes).map((t) => titleCase(typeof t === "string" ? t : (t?.type ?? ""))).join(" or ") }),
    size: list(r.size).map((s) => SIZE[s] ?? s).join(" or "),
    ...(typeof speed === "number" && { speed }),
    traits: [],
    subspecies: [],
    desc: textOf(r),
  });
  out.traits = traitsOf(r, { index: out.index, link: { species: [{ index: out.index, name: out.name }] } }, pack).map((t) => ({ index: t.index, name: t.name }));
  return out;
}

export function subspecies(s, pack) {
  if (!s.name) return pack.skip("subraces without a name of their own (not imported)", [`${plain(s.raceName ?? "")} (${s.source})`]);
  const out = pack.add("subspecies", {
    index: `${slug(s.raceName)}-${slug(s.name)}`,
    name: `${plain(s.raceName)} (${plain(s.name)})`,
    species: ref(s.raceName),
    traits: [],
    desc: textOf(s),
  });
  out.traits = traitsOf(s, { index: out.index, link: { subspecies: [{ index: out.index, name: out.name }] } }, pack).map((t) => ({ index: t.index, name: t.name }));
  return out;
}

// --- Classes -----------------------------------------------------------------------------------------------------

/** A class feature reference: "name|className|classSource|level|source" (classSource defaults to PHB, source to it). */
export function featureUid(uid) {
  const [name = "", className = "", classSource = "", level = "", source = ""] = String(typeof uid === "string" ? uid : (uid?.classFeature ?? "")).split("|").map((p) => p.trim());
  const cs = classSource || "PHB";
  return { name, className, classSource: cs, level: Number(level), source: source || cs };
}
/** "name|className|classSource|subclassShortName|subclassSource|level|source". */
export function subclassFeatureUid(uid) {
  const [name = "", className = "", classSource = "", shortName = "", subSource = "", level = "", source = ""] = String(typeof uid === "string" ? uid : (uid?.subclassFeature ?? "")).split("|").map((p) => p.trim());
  const cs = classSource || "PHB";
  const ss = subSource || cs;
  return { name, className, classSource: cs, shortName, subclassSource: ss, level: Number(level), source: source || ss };
}
const featureKey = (f) => [f.name, f.className, f.classSource, f.level, f.source].join("|").toLowerCase();
const subFeatureKey = (f) => [f.name, f.className, f.classSource, f.shortName ?? f.subclassShortName, f.subclassSource, f.level, f.source].join("|").toLowerCase();

/** A class table cell as the app's level tables read it: a number or dice, else nothing. */
function cellValue(v) {
  if (typeof v === "number") return v;
  if (v?.type === "bonus" || v?.type === "bonusSpeed") return v.value;
  if (v?.type === "dice") return v.toRoll?.[0] ? { dice_count: v.toRoll[0].number, dice_value: v.toRoll[0].faces } : undefined;
  const s = plain(v);
  const dice = /^(\d+)d(\d+)$/.exec(s);
  if (dice) return { dice_count: Number(dice[1]), dice_value: Number(dice[2]) };
  if (/^[+-]?\d+$/.test(s)) return Number(s);
  if (/^[—–-]$/.test(s)) return 0;
  return undefined;
}
const columnKey = (label) => plain(label).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

function levelTable(cls, level) {
  const classSpecific = {};
  const spellcasting = {};
  for (const group of list(cls.classTableGroups)) {
    if (group.rowsSpellProgression) {
      list(group.rowsSpellProgression[level - 1]).forEach((v, i) => {
        const n = cellValue(v);
        if (n !== undefined) spellcasting[`spell_slots_level_${i + 1}`] = n;
      });
      continue;
    }
    list(group.colLabels).forEach((label, i) => {
      const n = cellValue(group.rows?.[level - 1]?.[i]);
      if (n !== undefined && columnKey(label)) classSpecific[columnKey(label)] = n;
    });
  }
  return { class_specific: classSpecific, ...(Object.keys(spellcasting).length && { spellcasting }) };
}

const armorName = (a) => {
  const text = plain(typeof a === "string" ? a : (a?.full ?? a?.proficiency ?? ""));
  return ["light", "medium", "heavy"].includes(text.toLowerCase()) ? `${titleCase(text)} Armor` : titleCase(text);
};
const weaponName = (w) => {
  const text = plain(typeof w === "string" ? w : (w?.full ?? w?.proficiency ?? ""));
  return ["simple", "martial"].includes(text.toLowerCase()) ? `${titleCase(text)} Weapons` : titleCase(text);
};

/** A pack's classes with their levels, its subclasses, and the class and subclass features of its source. */
export function classes(src, lists, pack) {
  const mine = (e) => sameSource(e.source, src);
  const features = new Map();
  for (const f of lists.classFeature.filter(mine)) {
    if (f._copy) continue;
    const cls = slug(f.className);
    const entry = pack.add("features", { index: `${cls}-${slug(f.name)}-${f.level}`, name: plain(f.name), class: ref(f.className), level: f.level, description: md(f.entries, 5) });
    features.set(featureKey({ ...f, classSource: f.classSource || "PHB" }), entry);
  }
  for (const c of lists.class.filter(mine)) {
    if (c._copy) continue;
    const cls = pack.add("classes", {
      index: slug(c.name),
      name: plain(c.name),
      ...(c.hd?.faces && { hit_die: c.hd.faces }),
      ...(c.primaryAbility && { primary_ability: { desc: list(c.primaryAbility).map((o) => trueKeys(o).map((k) => ABILITY_NAME[k] ?? k).join(" and ")).join(" or ") } }),
      saving_throws: list(c.proficiency).map((a) => ({ index: a, name: a.toUpperCase() })),
      proficiencies: [...list(c.startingProficiencies?.armor).map(armorName), ...list(c.startingProficiencies?.weapons).map(weaponName), ...list(c.startingProficiencies?.tools).map((t) => titleCase(typeof t === "string" ? t : ""))].filter(Boolean).map((name) => ({ index: slug(name), name })),
      proficiency_choices: list(c.startingProficiencies?.skills).map((s) => ({ desc: s.choose ? `Choose ${s.choose.count ?? 1}: ${list(s.choose.from).map(titleCase).join(", ")}` : s.any ? `Choose any ${s.any}` : trueKeys(s).map(titleCase).join(", ") })).filter((p) => p.desc),
      ...(c.multiclassing?.requirements && {
        multi_classing: {
          prerequisites: Object.entries(c.multiclassing.requirements).flatMap(([k, v]) => (k === "or" ? list(v).flatMap((o) => Object.entries(o)) : [[k, v]])).filter(([k]) => ABILITY_NAME[k]).map(([k, v]) => ({ ability_score: { index: k, name: k.toUpperCase() }, minimum_score: v })),
        },
      }),
    });
    const byLevel = new Map();
    for (const uid of list(c.classFeatures)) {
      const f = featureUid(uid);
      const found = features.get(featureKey(f));
      if (found) byLevel.set(f.level, [...(byLevel.get(f.level) ?? []), { index: found.index, name: found.name }]);
    }
    for (let level = 1; level <= 20; level++)
      pack.add("levels", { index: `${cls.index}-${level}`, name: `${cls.name} ${level}`, level, prof_bonus: Math.ceil(level / 4) + 1, class: { index: cls.index, name: cls.name }, features: byLevel.get(level) ?? [], ...levelTable(c, level) });
  }
  const subFeatures = new Map();
  const subclassName = new Map(lists.subclass.map((s) => [[s.className, s.classSource || "PHB", s.shortName, s.source].join("|").toLowerCase(), s]));
  for (const f of lists.subclassFeature.filter(mine)) {
    if (f._copy) continue;
    const sub = subclassName.get([f.className, f.classSource || "PHB", f.subclassShortName, f.subclassSource || f.classSource || "PHB"].join("|").toLowerCase());
    const subIndex = `${slug(f.className)}-${slug(f.subclassShortName)}`;
    const entry = pack.add("features", {
      index: `${subIndex}-${slug(f.name)}-${f.level}`,
      name: plain(f.name),
      class: ref(f.className),
      subclass: { index: subIndex, name: plain(sub?.name ?? f.subclassShortName) },
      level: f.level,
      description: md(f.entries, 5),
    });
    subFeatures.set(subFeatureKey({ ...f, classSource: f.classSource || "PHB", subclassSource: f.subclassSource || f.classSource || "PHB" }), entry);
  }
  for (const s of lists.subclass.filter(mine)) {
    if (s._copy) continue;
    const refs = list(s.subclassFeatures)
      .map(subclassFeatureUid)
      .map((f) => [f, subFeatures.get(subFeatureKey(f))])
      .filter(([, found]) => found)
      .map(([f, found]) => ({ index: found.index, name: found.name, level: f.level }));
    pack.add("subclasses", { index: `${slug(s.className)}-${slug(s.shortName ?? s.name)}`, name: plain(s.name), class: ref(s.className), features: refs });
  }
}

// --- Book text ---------------------------------------------------------------------------------------------------

const SECTION = new Set(["section", "entries", "inset", "insetReadaloud", "variant", "variantSub"]);

/** A book's chapters become `rules`, each with its named parts as `rule-sections`. */
export function bookText(chapters, pack) {
  list(chapters).forEach((ch, i) => {
    const name = plain(ch?.name) || `Part ${i + 1}`;
    const chapter = pack.add("rules", { index: slug(name), name, desc: "", subsections: [] });
    const intro = [];
    let current = null;
    for (const child of list(ch?.entries ?? ch)) {
      if (child && typeof child === "object" && child.name && SECTION.has(child.type)) {
        const body = child.type.startsWith("inset") ? [{ ...child, name: undefined }] : child.entries;
        current = pack.add("rule-sections", { index: `${chapter.index}-${slug(child.name)}`, name: plain(child.name), parts: [md(body, 3)] });
        chapter.subsections.push({ index: current.index });
      } else (current ? current.parts : intro).push(md(child, 3));
    }
    chapter.desc = intro.filter(Boolean).join("\n\n");
  });
  for (const s of pack.entries["rule-sections"] ?? []) {
    s.desc = s.parts.filter(Boolean).join("\n\n");
    delete s.parts;
  }
}

// --- Packs -------------------------------------------------------------------------------------------------------

const TYPE_ORDER = ["rules", "rule-sections", "monsters", "spells", "equipment", "magic-items", "feats", "backgrounds", "conditions", "species", "subspecies", "traits", "classes", "levels", "subclasses", "features"];

/**
 * One source's pack. `src`: `{ id, name, ruleset }`. `data`: `{ lists, fluff, spellClasses, books, missing, modsSkipped }`
 * (lists per data kind, copies resolved). Null when the source has nothing the app can show.
 */
export function buildPack(src, data, version) {
  const pack = new PackBuilder();
  const lists = data.lists;
  const mine = (kind) => (lists[kind] ?? []).filter((e) => sameSource(e.source, src.id));
  for (const kind of Object.keys(lists)) {
    if (kind.endsWith("Fluff")) continue;
    const own = mine(kind);
    pack.skip("copies whose original wasn't found (not imported)", own.filter((e) => e._copy).map((e) => plain(e.name ?? "")));
    pack.skip("imported without one or more of their changes from the original", own.filter((e) => data.modsSkipped?.get(e)).map((e) => plain(e.name ?? "")));
  }
  bookText(data.books?.get(src.id.toLowerCase()), pack);
  const simple = [
    ["monster", "monsters", monster],
    ["spell", "spells", spell],
    ["baseitem", "equipment", equipment],
    ["feat", "feats", feat],
    ["background", "backgrounds", background],
    ["condition", "conditions", condition],
  ];
  for (const [kind, type, convert] of simple)
    for (const e of mine(kind)) {
      if (e._copy) continue;
      const out = convert(e, pack, data);
      if (out) pack.add(type, out);
    }
  for (const e of mine("item")) if (!e._copy) pack.add(isMagic(e) ? "magic-items" : "equipment", isMagic(e) ? magicItem(e, pack, data) : equipment(e));
  const races = mine("race").filter((e) => !e._copy).map((r) => [r, species(r, pack)]);
  for (const s of mine("subrace").filter((e) => !e._copy)) {
    const sub = subspecies(s, pack);
    const parent = sub && races.find(([r]) => r.name === s.raceName && sameSource(r.source, s.raceSource));
    if (parent) parent[1].subspecies.push({ index: sub.index, name: sub.name });
  }
  classes(src.id, { class: mine("class"), subclass: lists.subclass ?? [], classFeature: mine("classFeature"), subclassFeature: mine("subclassFeature") }, pack);

  const types = TYPE_ORDER.filter((t) => pack.entries[t]?.length);
  if (!types.length) return null;
  const files = Object.fromEntries(types.map((t) => [`data/${t}.json`, pack.entries[t]]));
  return {
    pack: {
      manifest: {
        schema: 1,
        id: packIdOf(src.id),
        name: src.name,
        version: version || "1",
        license: "Proprietary",
        attribution: `Material from ${src.name} by Wizards of the Coast LLC, converted from rules data you provided. For personal use only.`,
        ruleset: src.ruleset,
        files: types.map((t) => ({ type: t, path: `data/${t}.json` })),
      },
      files,
      license: `# ${src.name}\n\nThis pack was made on your own computer by the Community packs importer addon, from rules data you provided. It holds material from ${src.name} by Wizards of the Coast LLC, which owns its copyright.\n\nIt is for your personal use only. Don't share or publish it.\n`,
    },
    images: pack.images,
    report: { counts: Object.fromEntries(types.map((t) => [t, pack.entries[t].length])), skipped: pack.skipped },
  };
}
