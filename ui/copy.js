// `_copy` in the rules data: an entity that is another one (often from another source) with changes. Resolved across every
// source, with the `_mod` operations real data uses; anything else is skipped and counted.

/** The fields that tell entities of a kind apart (the same fields a `_copy` names). */
const IDENTITY = {
  subrace: ["name", "source", "raceName", "raceSource"],
  subclass: ["shortName", "source", "className", "classSource"],
  classFeature: ["name", "source", "className", "classSource", "level"],
  subclassFeature: ["name", "source", "className", "classSource", "subclassShortName", "subclassSource", "level"],
};

export const identity = (kind, e) => (IDENTITY[kind] ?? ["name", "source"]).map((f) => String(e?.[f] ?? "").toLowerCase()).join("|");

const clone = (v) => (v === undefined ? v : structuredClone(v));
const asList = (v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const nameOf = (x) => (typeof x === "string" ? x : x?.name);

/** Replaces text in every string inside `value`. */
function replaceText(value, re, to) {
  if (typeof value === "string") return value.replace(re, to);
  if (Array.isArray(value)) return value.map((v) => replaceText(v, re, to));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === "type" ? v : replaceText(v, re, to)]));
  return value;
}

/** Applies one `_mod` operation to `entity[prop]` ("*" or "_": the whole entity). False when it can't. */
function applyMod(entity, prop, mod) {
  if (mod === "remove") {
    delete entity[prop];
    return true;
  }
  const whole = prop === "*" || prop === "_";
  const list = () => (Array.isArray(entity[prop]) ? entity[prop] : (entity[prop] = []));
  switch (mod?.mode) {
    case "appendArr":
      list().push(...clone(asList(mod.items)));
      return true;
    case "prependArr":
      list().unshift(...clone(asList(mod.items)));
      return true;
    case "insertArr":
      if (typeof mod.index !== "number") return false;
      list().splice(mod.index, 0, ...clone(asList(mod.items)));
      return true;
    case "replaceArr":
    case "replaceOrAppendArr": {
      const arr = list();
      const r = mod.replace;
      const at =
        typeof r === "string"
          ? arr.findIndex((x) => nameOf(x) === r)
          : typeof r?.index === "number"
            ? r.index
            : r?.regex
              ? arr.findIndex((x) => new RegExp(r.regex, r.flags).test(nameOf(x) ?? ""))
              : -1;
      if (at < 0 || at >= arr.length) {
        if (mod.mode !== "replaceOrAppendArr") return false;
        arr.push(...clone(asList(mod.items)));
        return true;
      }
      arr.splice(at, 1, ...clone(asList(mod.items)));
      return true;
    }
    case "removeArr": {
      const arr = list();
      const gone = asList(mod.names ?? mod.items);
      const keep = arr.filter((x) => !gone.some((g) => (typeof g === "string" ? nameOf(x) === g : JSON.stringify(g) === JSON.stringify(x))));
      if (keep.length === arr.length) return false;
      entity[prop] = keep;
      return true;
    }
    case "replaceTxt": {
      if (typeof mod.replace !== "string") return false;
      const re = new RegExp(mod.replace, mod.flags ?? "g");
      const to = mod.with ?? "";
      if (whole) {
        for (const [k, v] of Object.entries(entity)) if (Array.isArray(v) && !["_copy", "otherSources"].includes(k)) entity[k] = replaceText(v, re, to);
      } else if (entity[prop] !== undefined) entity[prop] = replaceText(entity[prop], re, to);
      return true;
    }
    case "setProp": {
      if (typeof mod.prop !== "string") return false;
      const path = mod.prop.split(".");
      let at = whole ? entity : (entity[prop] ??= {});
      for (const key of path.slice(0, -1)) at = at[key] && typeof at[key] === "object" ? at[key] : (at[key] = {});
      at[path.at(-1)] = clone(mod.value);
      return true;
    }
    default:
      return false;
  }
}

/**
 * Resolves the `_copy` of every entity of a kind, in place. `all`: every entity of the kind, from all sources.
 * Returns the entities that couldn't be resolved (their original isn't there, or a loop) and, per entity, how many
 * `_mod` operations (and `_templates`) were skipped: `{ missing: [entity], skipped: Map(entity → n) }`.
 */
export function resolveCopies(kind, all) {
  const byId = new Map(all.map((e) => [identity(kind, e), e]));
  const done = new Set();
  const missing = [];
  const skipped = new Map();
  const resolve = (e, path) => {
    if (!e._copy || done.has(e)) return true;
    const base = byId.get(identity(kind, { ...e, ...e._copy }));
    if (!base || path.has(base) || !resolve(base, new Set([...path, e]))) {
      done.add(e);
      missing.push(e);
      return false;
    }
    const merged = clone(base);
    // The copy's own fields win; the original's place in its book and its own copy don't carry over.
    for (const k of ["_copy", "page", "otherSources", "reprintedAs", "srd", "srd52", "basicRules", "basicRules2024", "_versions"]) delete merged[k];
    Object.assign(merged, clone({ ...e, _copy: undefined }));
    let failed = asList(e._copy._templates).length;
    for (const [prop, mods] of Object.entries(e._copy._mod ?? {})) for (const mod of asList(mods)) if (!applyMod(merged, prop, mod)) failed++;
    for (const k of Object.keys(e)) delete e[k];
    Object.assign(e, merged, { _copiedFrom: { name: base.name, source: base.source } });
    delete e._copy;
    if (failed) skipped.set(e, failed);
    done.add(e);
    return true;
  };
  for (const e of all) resolve(e, new Set());
  return { missing, skipped };
}
