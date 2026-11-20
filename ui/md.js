// Rules data entries → Markdown (packs/packs.md: CommonMark with tables), and inline {@tag …} markup → text.
// Blocks are separated by a blank line and never indented; a table's rows and a list's items stay on lines next to each
// other. The app's catalog joins the lines of a text into paragraphs that way, so it shows the same as its rules reader.
// Images are left out: pack text shows none.

const ABILITY = { str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma" };
const ATTACK = {
  m: "Melee Attack Roll:",
  r: "Ranged Attack Roll:",
  "m,r": "Melee or Ranged Attack Roll:",
  "r,m": "Melee or Ranged Attack Roll:",
  mw: "Melee Weapon Attack:",
  rw: "Ranged Weapon Attack:",
  ms: "Melee Spell Attack:",
  rs: "Ranged Spell Attack:",
  "mw,rw": "Melee or Ranged Weapon Attack:",
  "ms,rs": "Melee or Ranged Spell Attack:",
};

/** A tag body's parts, split on "|" outside nested tags. */
function tagParts(body) {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const ch of body) {
    if (ch === "{") depth++;
    if (ch === "}") depth--;
    if (ch === "|" && depth === 0) {
      parts.push(current);
      current = "";
    } else current += ch;
  }
  parts.push(current);
  return parts;
}

const escapeMd = (s) => s.replace(/[\\`*_[\]|]/g, "\\$&");
const signedText = (s) => (/^[+-]/.test(s) ? s : `+${s}`);

/** `**text**` keeping spaces outside the markers (CommonMark needs them inside to touch the text). */
function wrap(marker, s) {
  const core = s.trim();
  if (!core) return s;
  const lead = s.slice(0, s.indexOf(core[0]));
  return `${lead}${marker}${core}${marker}${s.slice(lead.length + core.length)}`;
}

function tagText(tag, body, md) {
  const render = (s) => markup(s, md);
  const label = (s) => (md ? wrap("*", s) : s);
  const parts = tagParts(body);
  const first = parts[0] ?? "";
  switch (tag) {
    case "b":
    case "bold":
      return md ? wrap("**", render(body)) : render(body);
    case "i":
    case "italic":
      return md ? wrap("*", render(body)) : render(body);
    case "dc":
      return `DC ${render(first)}`;
    case "hit":
    case "d20":
    case "initiative":
      return signedText(render(parts[1] || first));
    case "dice":
    case "damage":
    case "autodice":
      return render(parts[1] || first);
    case "atk":
    case "atkr":
      return label(ATTACK[first] ?? "Attack:");
    case "h":
      return `${label("Hit:")} `;
    case "m":
      return `${label("Miss:")} `;
    case "hom":
      return `${label("Hit or Miss:")} `;
    case "actSave":
      return label(`${ABILITY[first] ?? first} Saving Throw:`);
    case "actSaveFail":
      return label(first ? `Failure by ${first} or More:` : "Failure:");
    case "actSaveSuccess":
      return label("Success:");
    case "actSaveSuccessOrFail":
      return label("Failure or Success:");
    case "actTrigger":
      return label("Trigger:");
    case "actResponse":
      return label("Response:");
    case "recharge":
      return `(Recharge ${!first || first === "6" ? "6" : `${first}–6`})`;
    case "chance":
      return render(parts[1] || `${first} percent`);
    case "hitYourSpellAttack":
      return "your spell attack modifier";
    case "dcYourSpellSave":
      return "your spell save DC";
    case "deity":
    case "card":
      return render(parts[3] || first);
    case "classFeature":
      return render(parts[5] || first);
    case "subclassFeature":
      return render(parts[7] || first);
    // The first part is the text; the rest is a link target, filter or style.
    case "filter":
    case "book":
    case "adventure":
    case "link":
    case "quickref":
    case "area":
    case "5etools":
    case "footnote":
    case "tip":
    case "style":
    case "color":
    case "highlight":
    case "note":
    case "u":
    case "underline":
    case "s":
    case "strike":
    case "sup":
    case "sub":
    case "code":
    case "kbd":
      return render(first);
    default:
      // `{@spell name|source|display}`: a third part, when there is one, is the text shown.
      return render(parts[2] || first);
  }
}

/** Text with its {@tag …} markup resolved; `md`: Markdown (escaped, with bold and italic), else plain text. */
function markup(s, md) {
  let out = "";
  let i = 0;
  let plainRun = "";
  const flush = () => {
    out += md ? escapeMd(plainRun) : plainRun;
    plainRun = "";
  };
  while (i < s.length) {
    if (!s.startsWith("{@", i)) {
      plainRun += s[i++];
      continue;
    }
    let depth = 0;
    let end = -1;
    for (let j = i; j < s.length; j++) {
      if (s[j] === "{") depth++;
      else if (s[j] === "}" && --depth === 0) {
        end = j;
        break;
      }
    }
    if (end < 0) {
      plainRun += s.slice(i);
      break;
    }
    flush();
    const inner = s.slice(i + 2, end);
    const space = inner.indexOf(" ");
    out += tagText(space < 0 ? inner : inner.slice(0, space), space < 0 ? "" : inner.slice(space + 1), md);
    i = end + 1;
  }
  flush();
  return out;
}

/** Inline Markdown from a rules data string. */
export const inline = (s) => markup(String(s ?? "").replace(/\s*\n\s*/g, " "), true);
/** Plain text from a rules data string (names, short fields). */
export const plain = (s) => markup(String(s ?? "").replace(/\s*\n\s*/g, " "), false).trim();

/** "Ancient Red Dragon (Hoard)" → "ancient-red-dragon-hoard". */
export function slug(s) {
  const out = plain(s)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ'’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return out || "entry";
}

/** A paragraph that can't be read as another block (a heading, list, quote or thematic break). */
const para = (s) => s.trim().replace(/^(#|>|[-+=]|\d+[.)](\s|$))/, "\\$1");
const endsSentence = (s) => /[.!?:]$/.test(s);

/** `***Name.*** text`: a name run into its first paragraph. */
function runIn(name, blocks, marker) {
  const n = inline(name).trim();
  const head = `${marker}${n}${endsSentence(plain(name)) ? "" : "."}${marker}`;
  const [firstBlock, ...rest] = blocks;
  if (firstBlock !== undefined && !/^(\||- |> |#|---$)/.test(firstBlock)) return [`${head} ${firstBlock}`, ...rest];
  return [head, ...blocks];
}

const rollText = (r) => (r?.exact !== undefined ? `${r.exact}` : r?.min !== undefined ? (r.max !== undefined && r.max !== r.min ? `${r.min}–${r.max}` : `${r.min}+`) : "");
/** One table cell on one line. */
function cellText(c) {
  if (typeof c === "string" || typeof c === "number") return inline(String(c));
  if (c?.type === "cell") return c.roll ? rollText(c.roll) : cellText(c.entry ?? "");
  return blocksOf(c, 6).join(" ").replace(/\n/g, " ");
}

function table(t, out) {
  const rows = (t.rows ?? []).map((r) => (Array.isArray(r) ? r : (r?.row ?? []))).map((r) => r.map(cellText));
  const head = (t.colLabels ?? []).map((l) => cellText(typeof l === "string" ? l : (l?.entry ?? "")));
  const width = Math.max(head.length, ...rows.map((r) => r.length));
  if (!width) return;
  const line = (cells) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? "").join(" | ")} |`;
  if (t.caption) out.push(`**${inline(t.caption).trim()}**`);
  out.push([line(head), `|${" --- |".repeat(width)}`, ...rows.map(line)].join("\n"));
  if (t.footnotes) emit(t.footnotes, 6, out);
}

/** A list's lines; nested lists and an item's later paragraphs become items of their own (no indents). */
function listLines(list) {
  const lines = [];
  for (const item of list.items ?? []) {
    if (typeof item === "string") lines.push(`- ${inline(item)}`);
    else if (item?.type === "list") lines.push(...listLines(item));
    else
      for (const block of blocksOf(item, 6)) {
        if (block.startsWith("- ")) lines.push(...block.split("\n"));
        else lines.push(`- ${block.replace(/\n/g, " ")}`);
      }
  }
  return lines;
}

const refName = (uid) => plain(String(uid ?? "").split("|")[0]);
const abilitiesText = (attrs = []) => attrs.map((a) => (a === "spellcasting" ? "spellcasting ability" : (ABILITY[a] ?? a))).join(" or ");

function blocksOf(e, level) {
  const out = [];
  emit(e, level, out);
  return out;
}

function emit(e, level, out) {
  if (e === null || e === undefined) return;
  if (typeof e === "string" || typeof e === "number") {
    const p = para(inline(String(e)));
    if (p) out.push(p);
    return;
  }
  if (Array.isArray(e)) return e.forEach((x) => emit(x, level, out));
  if (typeof e !== "object") return;
  switch (e.type) {
    case "image":
    case "gallery":
      return;
    case "list": {
      const lines = listLines(e);
      if (lines.length) out.push(lines.join("\n"));
      return;
    }
    case "table":
      return table(e, out);
    case "tableGroup":
      return emit(e.tables, level, out);
    case "inset":
    case "insetReadaloud":
    case "quote": {
      const inner = e.name ? [`**${inline(e.name).trim()}**`] : [];
      emit(e.entries, level + 1, inner);
      if (e.by) inner.push(`— ${inline(e.by)}${e.from ? `, *${inline(e.from)}*` : ""}`);
      out.push(...inner.map((b) => b.split("\n").map((l) => `> ${l}`).join("\n")));
      return;
    }
    case "item":
    case "itemSub":
    case "itemSpell": {
      const inner = blocksOf(e.entry ?? e.entries, level + 1);
      out.push(...(e.name ? runIn(e.name, inner, "**") : inner));
      return;
    }
    case "abilityDc":
      out.push(`**${inline(e.name ?? "").trim()} save DC** = 8 + your Proficiency Bonus + your ${abilitiesText(e.attributes)} modifier`);
      return;
    case "abilityAttackMod":
      out.push(`**${inline(e.name ?? "").trim()} attack modifier** = your Proficiency Bonus + your ${abilitiesText(e.attributes)} modifier`);
      return;
    case "abilityGeneric":
      out.push(para(`${e.name ? `**${inline(e.name).trim()}** = ` : ""}${inline(e.text ?? "")}`));
      return;
    case "hr":
      out.push("---");
      return;
    case "statblock":
      out.push(`**${inline(e.displayName ?? e.name ?? "").trim()}**`);
      return;
    case "refClassFeature":
    case "refSubclassFeature":
    case "refOptionalfeature":
    case "refFeat":
      out.push(`**${escapeMd(refName(e.classFeature ?? e.subclassFeature ?? e.optionalfeature ?? e.feat))}**`);
      return;
    case "link":
      out.push(para(inline(e.text ?? "")));
      return;
    case "inline":
    case "inlineBlock":
      out.push(para((e.entries ?? []).map((x) => (typeof x === "string" ? inline(x) : blocksOf(x, 6).join(" "))).join("")));
      return;
    default: {
      // section, entries, variant, options, flowchart… named: a heading, or a name run in from h6 on.
      const children = e.entries ?? e.items ?? e.entry;
      if (!e.name) return emit(children, level, out);
      if (level > 5) return out.push(...runIn(e.name, blocksOf(children, level + 1), "***"));
      out.push(`${"#".repeat(level)} ${inline(e.name).trim()}`);
      emit(children, level + 1, out);
    }
  }
}

/** Markdown from rules data entries; a named entry becomes a heading of `level` (2–5), deeper ones run in. */
export function md(entries, level = 4) {
  return blocksOf(entries, level).join("\n\n");
}
