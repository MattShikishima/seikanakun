# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

正仮名くん (seikanakun) is a Firefox MV3 extension, plus a web version on GitHub Pages, that converts modern Japanese kana spelling to 歴史的仮名遣い. Everything runs locally in the browser. There is no bundler: the files in `src/` are loaded as they are.

README.md, CHANGELOG.md, NOTICE, code comments, commit messages and the UI are in Japanese; keep them that way. README.md is also the design document: it records why each rule, table and threshold is the way it is, so read the matching section before changing one.

## Commands

```
npm install                     # once; tests and tools read the kuromoji dictionary from node_modules
npm test                        # regression tests (node test-engine.cjs), about 2 s
npm run lint                    # web-ext lint; two warnings are expected: DANGEROUS_EVAL (kuromoji.js), BACKGROUND_SERVICE_WORKER_IGNORED
npm run build                   # unsigned .xpi in web-ext-artifacts/
npm run build:chrome            # .zip and unpacked folder web-ext-artifacts/chrome/ for Chrome 148+ (not published yet)
npm run sign                    # sends the package to Mozilla for signing; release step only
python3 -m http.server          # web version at http://localhost:8000/ (needs http, not file://)
```

There is no filter for a single test. To try one sentence with the extension's default settings:

```
echo '今日はラジオを聞いている。' | node convert-file.cjs --model --kata --names --sense
```

Further flags match the other settings: `--kyuji --oldwords --odoriji --common`. `node test-engine.cjs --show` prints every case with its result, and `--engine DIR` runs the tests against another copy of `src/engine` (`eval-aozora.cjs` and most `train/*.cjs` scorers take it too), which is the easy way to compare two versions.

To load the extension in Firefox: `about:debugging#/runtime/this-firefox` → load `manifest.json` as a temporary add-on. In Chrome: `npm run build:chrome`, then `chrome://extensions` → developer mode → load `web-ext-artifacts/chrome/` unpacked.

### Measuring accuracy

```
node eval-aozora.cjs --model --names aozora/pairs/dev/*      # 95 works, about 50 s; prints TP/FP/WRONG/FN, precision, recall
node train/hand-kana.cjs --model --sense             # hand-made modern sentences with kana homophones
node train/hand-kyuji.cjs                            # hand-made sentences for 旧字体
```

- `aozora/pairs/dev` is for tuning. `aozora/pairs/test` is for the final check only: never tune rules, tables or thresholds on it. The training data also leaves out every author in it.
- To save time, split the dev works over four processes (about 25 s); the counts on the 合計 lines add up exactly.
- The dev works hardly contain common words written in kana. Before a release, also run `train/eval-kana.cjs` (words of the dev works rewritten in kana) and compare with the last version; in 0.11.0 it was the only test that showed おとこ → をとこ had been lost.
- Passing the regression tests is not enough for a change to rules or tables. Compare the dev counts before and after, too.

## Architecture

**Extension:** `content.js` collects text nodes, joins neighbouring nodes of one block into a "run" (a word may be split by ruby or inline tags) and sends the runs to `background.js`. That page holds kuromoji and the engine and returns one string per original node. A word whose length changes is shared out so that every node keeps at least one character (`share` in `convertRun`): an emptied node loses the page's text when the page later removes it. Only when the new spelling has fewer characters than nodes (き|ょ|う → け|ふ|) do later nodes stay empty; `BEFORE` and `merge` in `content.js` exist for those. `content.js` always converts from the remembered original text, so reprocessing never converts twice. Its bookkeeping (`ORIGINAL`, `WRITTEN`, `COPIES`) has to tell the page's own changes from its own; every past change there broke something, so test it on pages that keep changing while it converts, in both browsers.

**Explanation (`explain.js`):** when the user switches it on, it asks the background for `SK.explainRun` (same output as `convertRun`, plus which characters came from which word and rule) and shows the changes with CSS highlights and a card outside `body`. A new `rule` name needs a label in `RULES` there.

**Chrome:** the same manifest and files. `src/service-worker.js` only loads the scripts of `background.scripts` in the same order, because Chrome has no background page. The browser may stop the background at any time (Firefox 30 s after the last message, even while it is computing), so keep no state there that cannot be rebuilt, answer long requests in parts (`more` in `answer()`), and use neither the DOM nor `XMLHttpRequest`.

**Web version:** `index.html` + `web/app.js` + `web/worker.js` load the same `src/engine/` and `dict/` files. GitHub Pages serves the root of `main`, so **pushing to `main` publishes the web version**.

**Engine (`src/engine/`):** plain scripts that attach to a global `SK` object, so load order matters. `SK.convert` (one string), `SK.convertRun` (several nodes) and `SK.convertRuby` (furigana, looked up by its base kanji) are the entry points. The first two go through these steps, in this order:

1. `SK.analyze` in `convert.js`: expand 踊り字 → kuromoji tokens → rules for each token with the tables in `dict.js` and `lexicon.js` → okurigana table (`SK.OKURI`) → `SK.FALLBACK` words → small kana to full size → context model (`context.js`) → homophone model (`sense.js`) → old-book spellings (`SK.commonApply` in `ruby.js`) → names (`names.js`) → restore 踊り字.
2. Then the optional styles: 合略仮名/変体仮名, `kyuji.js`, `oldwords.js`, `kata.js`.

All steps work on the same list of `pieces` (`{ t, start, L, conv, rule, keep, … }`, one per token):

- `keep` marks sentences that already use historical spelling (`HIST_MARK`); steps that change kana must leave them alone. Kanji-only changes (旧字体, 戦前の表記の語 written without kana) still apply there.
- Replacements that change the length or cross token borders must go through `SK.spanReplace`. Otherwise `convertRun` cannot hand the text back to the right DOM nodes.
- Positions come from adding up surface lengths, not from kuromoji's `word_position`, which is wrong after surrogate pairs.

### Generated files (never edit by hand)

| File in `src/engine/` | Made by |
|---|---|
| `dict.js` | `node build-dict.cjs` (about 3 s) from `data/wikt.json`, IPADIC and the `MANUAL_*` tables at the top of the script |
| `context-model.js` | `train/winmodel.py export` |
| `sense-model.json`, `sense-model.bin` | `train/sensemodel.py export`, then `train/sensetune.py` and `sensemodel.py names` (README「仮名で書いた語の見分け」); about 8 MB, loaded only when the setting is on (the default) |
| `kyuji-table.js`, `kyuji-model.js` | `train/kyuji.py js`, `train/kanjimodel.py export` |
| `ruby-table.js`, `kata-table.js`, `oldwords-table.js` | `train/rubytable.py`, `train/katakana.py`, `train/oldwords.py` |
| `common-table.js` | `train/common.py` |
| `names-table.js` | `node train/names.cjs src/engine/names-table.js` (from IPADIC and `ruby-table.js`; rerun after changing the latter) |

The training pipelines need large downloads that are not in the repository; README.md lists the full command sequence for each. The feature code exists twice, in Python and in JavaScript (`winmodel.py` ↔ `context.js`, `sensemodel.py` ↔ `sense.js`), and both sides must stay identical.

`src/vendor/kuromoji.js` is the npm build with two patches: dictionary URLs are joined as `dic_path + file`, because `path.join` breaks `moz-extension://`, and `loadArrayBuffer` uses `fetch` and `DecompressionStream`, because service workers have no `XMLHttpRequest`. Reapply both when updating.

**Imported large model:** `bert.js` + `bert.wasm` (compiled from `bert.c`; the command is in README「モデルのファイル」) run a user-supplied ModernBERT from a `.skm` file (`train/bertexport.py`). `sense.js` asks it only where the bundled model is unsure. The first conversion runs in `bigMode: "scan"` and only counts such places; `content.js` (`refine`) then sends those runs again. After changing `bert.c`, rebuild the `.wasm`; `npm test` compares it with PyTorch's answers in `data/test-model.json`.

## Conversion policy

- **迷ったら変えない:** when a conversion is uncertain, leave the text unchanged. A wrong change is worse than a missed one.
- Never replace kanji with kana: 居る stays 居る, not ゐる.
- Default spellings and 旧字体 follow the dictionaries, also where old books mostly print another form. Forms chosen by counting old books belong to the setting 「昔の本に多い綴りを優先する」 (`common-table.js`; `era` in `kyuji-table.js`), which is part of the preset 戦前の本.
- To add or block a word, use the `MANUAL_*` tables in `build-dict.cjs` (`null` = never change) and rebuild. `lexicon.js` holds simple overrides of a whole token and `SK.PHRASE`: words decided by the neighbouring characters, whatever the tokenizer does (`SK.PHRASE_NAMES`: the same for place names, only with the names setting; later entries win; `0` = leave unchanged). Add a case to `test-engine.cjs`, including look-alikes that must stay unchanged; plain word lists go into `data/test-words.json`.

## Changes that touch several files

- **New engine file:** add it to the script lists in `manifest.json`, `src/service-worker.js`, `web/worker.js`, `test-engine.cjs` and `convert-file.cjs`, and to the scorers that need it (`eval-aozora.cjs`, `train/*.cjs`).
- **New setting:** `src/presets.js` (key list and presets, shared by the popup and the web version; extend `SAMPLE` so that the setting shows), `src/content.js` (defaults, loading, message), `src/popup.html`, `src/popup.js` (`DEFAULTS`), `src/background.js` (style object), `web/worker.js` (style object), `index.html`, `convert-file.cjs`. The defaults are written out separately in `content.js`, `popup.js` and `index.html`.
- **New top-level file or folder that is only for development:** exclude it in `web-ext-config.mjs`, or it ends up in the released package (`*.md`, `*.py`, `*.cjs` and `*.mjs` already are).
- **New data source:** credit it in `NOTICE` and in the README section 「ライセンスの注意」. Code is MIT, but `dict.js` and `data/wikt.json` are CC BY-SA 4.0.
- **Release:** raise the version in `manifest.json`, `package.json` and the script addresses in `index.html` (`?0.12.0`; `npm test` compares them with the top entry of `CHANGELOG.md`), then update `CHANGELOG.md` and the status line at the top of README.md. Installed copies update themselves from `updates.json` on GitHub Pages: create it with `node make-updates.cjs SIGNED.xpi > updates.json` and push it only after the signed package is attached to the GitHub release.
