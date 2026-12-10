# Community packs importer

A Koldron addon that turns rules data you already have (`.tar.gz` archives) into content packs, one per book, on your own computer. It contains no game content and downloads nothing.

## Use

In **Settings → Rules**, under the pack list:

Needs DM's Koldron 0.8.2 or later: books are removed with the trash button in Settings → Rules, and the import's progress shows in each book's row there.

1. **Add…** and pick a data archive, an images archive, or both at once. A file that's neither is refused.
2. **Choose books**: every source in the data, grouped Books, Adventures and Other. Filter by name or abbreviation; Select all and Deselect all act on the books shown. Books this addon installed are ticked and marked *Installed (version)*; the last choice is remembered.
3. **Import selected** (beside Add…). Keep Settings open while it runs: closing Settings stops the work, but the books already installed stay, so importing again picks up. **Cancel** stops it the same way.
4. The result, in place of the book list, lists per book what was imported and what was skipped, or why the app refused the pack (the other books still import).
5. Each imported book is a pack in Settings → Rules; its trash button there removes it (with its images) after you confirm.

An images archive can come with the data or later on its own: it adds the pictures of the monsters and magic items of the books already imported.

Each pack is `5e-<source>` (e.g. `5e-xphb`), named after the book, versioned with the data's version, for the 2024 rules when the data marks the book so (or it's one of the known 2024 books), else 2014. Its license says it's material by Wizards of the Coast LLC for personal use only.

## What becomes what

| Rules data | Pack type |
|---|---|
| Book and adventure text | `rules` (a chapter each) and `rule-sections` (its named parts) |
| Bestiary (+ fluff for picture and lore) | `monsters` |
| Spells (+ class lists) | `spells` |
| Base items, mundane items | `equipment` |
| Magic items (+ fluff for picture) | `magic-items` |
| Feats, backgrounds, conditions | `feats`, `backgrounds`, `conditions` |
| Races, subraces | `species`, `subspecies`, with their `traits` |
| Classes, subclasses, class and subclass features | `classes` with 20 `levels`, `subclasses`, `features` |

Entries that copy another (`_copy`) are resolved across all sources, with the usual `_mod` changes. Skipped and counted: copies whose original isn't in the data, changes to copies it can't apply (and templates), monsters without a challenge rating, subraces without a name of their own. Not imported: diseases, statuses, optional features, item variants, vehicles, objects, and other types the app has no place for. Pictures inside text are left out (pack text shows none).

## Files

- `ui/settings.html`, `settings.js`, `settings.css`: the panel, on the app's stylesheet (`/_koldron/koldron.css`).
- `ui/worker.js`: the work, in a worker built from `tar.js`, `md.js`, `copy.js`, `sources.js`, `convert.js`.
- `ui/tar.js`: streaming `.tar.gz` reading. `ui/md.js`: entries text to Markdown. `ui/copy.js`: `_copy`. `ui/sources.js`: the book list. `ui/convert.js`: the converters and packs.
- Tests: `ui/*.test.js` (`testkit.js` builds test archives). From the Koldron repo: `npx vitest run --root <this folder>`.
