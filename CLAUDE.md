# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

正仮名くん (seikanakun) is a Firefox MV3 extension, plus a web version on GitHub Pages, that converts modern Japanese kana spelling to 歴史的仮名遣い. Everything runs locally in the browser. There is no bundler: the files in `src/` are loaded as they are.

README.md, CHANGELOG.md, code comments, commit messages and the UI are in Japanese (UI texts and GitHub release notes in historical kana, README, `docs/` and CHANGELOG in modern kana); keep them that way. NOTICE is in English. README.md is for users. The design documents are in `docs/`: they record why each rule, table and threshold is the way it is, so read the matching section before changing one: `engine.md` (steps, dictionary, rules, word tables), `models.md` (the two small networks, training, model files), `extension.md` (frames, explanation, list of files), `evaluation.md` (all measurements), `development.md` (commands, kuromoji patches, release). The spelling policy is in README「表記の方針」. Comments refer to a section as `docs/engine.md「踊り字」`; `check-docs.cjs` (part of `npm test`) finds links and references that lead nowhere.

## Commands

```
npm install                     # once, for web-ext (lint, build, sign, browser tests); the tests and tools below use the bundled kuromoji and dict/
npm test                        # regression tests of the engine (test-engine.cjs) of the LunaTranslator bridge (luna/test.cjs) and of the links in the documents (check-docs.cjs), about 6 s
python3 luna/test_selfbuild.py  # the bridge's plugin against the real server; run it after changes in luna/
npm run accuracy                # all accuracy counts at once (node measure.cjs), about 50 s on 8 threads
npm run test:browser            # the extension in real headless Firefox and Chrome (python3 browser-test/run.py), about 7 minutes on 8 threads, 17 on 4
npm run lint                    # web-ext lint; one warning is expected: BACKGROUND_SERVICE_WORKER_IGNORED
npm run build                   # unsigned .xpi in web-ext-artifacts/
npm run build:chrome            # .zip and unpacked folder web-ext-artifacts/chrome/ for Chrome 148+ (not published yet)
npm run sign                    # sends the package to Mozilla for signing; release step only
python3 -m http.server          # web version at http://localhost:8000/ (needs http, not file://)
```

There is no filter for a single test. To try one sentence with the settings of a new installation (書き方「標準」):

```
echo '今日はラジオを聞いている。' | node convert-file.cjs --model --kata --kyuji --oldwords --names --sense
```

Further flags match the other settings: `--common --odoriji --ligature --hentai=edo` (or another style); without `--kyuji --oldwords` it is 書き方「仮名だけ」, with `--no-hira` and without `--kata` 「漢字だけ」; `--small` keeps the small kana. `node test-engine.cjs --show` prints every case with its result, and `--engine DIR` runs the tests against another copy of `src/engine` (`eval-aozora.cjs` and most `train/*.cjs` scorers take it too), which is the easy way to compare two versions.

To load the extension in Firefox: `about:debugging#/runtime/this-firefox` → load `manifest.json` as a temporary add-on. In Chrome: `npm run build:chrome`, then `chrome://extensions` → developer mode → load `web-ext-artifacts/chrome/` unpacked.

### Measuring accuracy

`npm run accuracy` runs all of these in parallel, with the homophone setting on and off. Run it before and after every change to rules, tables or models, and compare the counts; passing the regression tests is not enough. For a version from another branch: `git worktree add ../old v0.12.0`, then `npm run accuracy -- --engine ../old/src/engine`.

```
node eval-aozora.cjs --model --names --sense aozora/pairs/dev/*      # 95 works; prints TP/FP/WRONG/FN, precision, recall
node train/eval-kana.cjs data/kana-words.jsonl.gz --model --names --sense      # 30,000 words from 15 of the same works, rewritten in kana
node train/hand-kana.cjs --model --names --sense     # hand-made modern sentences with kana homophones
node train/hand-kyuji.cjs                            # hand-made sentences for 旧字体
node eval-reverse.cjs                                # 歴史的 → 現代: the dev works, our own output turned back, modern text (must stay), kana words; about 40 s; --show 40 lists the mistakes. Not part of npm run accuracy
node luna/scenes.cjs --show                          # 600 lines of visual-novel-like scenes with a key written without the converter
node luna/scenes.cjs luna/talk.txt --show            # the same for ordinary dialogue in nine kinds of text (5,733 lines); every line that differs is a regression or a known miss
node luna/shake.cjs                                  # changes dialogue slightly (っ！, ……, a dropped particle); the conversion should stay the same
```

Counts of 0.13.0 with the default settings (right / wrong change / wrong form / missed): dev works 30,810 / 625 / 162 / 1,744. Right / missed / wrong / rightly kept: kana words 14,535 / 2,120 / 472 / 12,873; hand-made 106 / 18 / 2 / 41; `luna/talk.txt` 4,116 right / 11 missed / 0 wrong. 0.14.0 is the same except for うずくまる, which now keeps ず: dev works 30,808 / 625 / 162 / 1,746, `talk.txt` 4,114 / 11 / 0. 0.15.0 and 0.16.0 are the same as 0.14.0.

- `aozora/pairs/dev` is for tuning. `aozora/pairs/test` is for the final check only: never tune rules, tables or thresholds on it. The training data also leaves out every author in it.
- **Look for mistakes in ordinary new text, not in made-up traps.** In 0.13.0 two rounds of adversarial sentences mostly found faults of the rules written the day before; reading freshly written, natural dialogue found real, common misses (担いで, 気のせい, へやじゅう). New rules for speech should list the forms that may be converted, not the exceptions: the lists of exceptions never ended (docs/evaluation.md「ノベルゲーム風の場面」).
- `luna/shake.cjs` needs no key and finds whole classes of faults nobody thought of (in 0.13.0: 待っていますっ！, 先生いるの？). Read what it lists after changes to `convert.js`; not every difference is a fault.
- The dev works hardly contain common words written in kana; the 30,000 kana words cover those. In 0.11.0 they were the only test that showed おとこ → をとこ had been lost.
- All of these sets, `aozora/pairs/test` included, have been read or used for decisions. They are good for before/after comparisons; an unbiased number for a new version needs new text that nobody has looked at (how 0.12.0 and 0.13.0 did it: docs/evaluation.md「今のウェブの文」).

### Browser tests

`browser-test/run.py` builds the package, starts throwaway headless browsers (never the user's own) and compares pages that keep changing with the same text converted afresh; `frames` covers iframes and an imitation of a visual novel in the browser (`www/novel.html`), `langs` pages that are not (clearly) Japanese, `signs` the font for 変体仮名 with all six styles, once with the fonts of the computer and once with all fonts hidden that have the signs, `web` the page of the web version. `cases` runs twice, the second time with 変体仮名 in the densest style, 江戸風 (each sign is two or three UTF-16 units, so positions are counted differently); `--hentai tosa` (or another key of `STYLES`) runs `cases` and `random` with that style. Run it after every change to `content.js`, `explain.js`, `background.js`, `service-worker.js`, `start.js`, `top.js`, `signfont.js`, `web/app.js` or `convertRun`; `--only basic|frames|langs|signs|web|cases|random`, `--browser`, `--names` and `--seed` narrow it down, `--ext OLD.xpi` runs another version for comparison. All except `random` must pass. Mismatches of `random` (△) are not always faults; the header of `run.py` lists the known ones.

## Another computer

A fresh clone plus `npm install` (for web-ext) is enough for the rules, tables, `content.js`, the settings and the web version, and for all tests above. Also:

- Node 20 or later (26 is in use), Python 3.9 or later (standard library only), `unzip` (for `build:chrome`), Firefox 153+ and/or Chrome 148+ on the PATH (or in `$FIREFOX` / `$CHROME`).
- **Set the git identity of the clone before the first commit** to the one in `git log -1 --format='%an <%ae>'` (`git config user.name …`, `git config user.email …`); the repository is public.
- Signing needs the AMO keys in `WEB_EXT_API_KEY` / `WEB_EXT_API_SECRET`; releases need `gh auth login`.
- Not in the repository: the training data, trained PyTorch checkpoints and Python environments (`~/.cache/seikanakun` on the main PC, about 35 GB). Every generated file in the table below needs them, except `dict.js` (`node build-dict.cjs`), `names-table.js` (`node train/names.cjs`) and `lone-table.js` (`node train/lone.cjs`), so retrain on the main PC.

### Cleaning up `~/.cache/seikanakun`

Claude may delete past experiments, obsolete models and similar files there (intermediate output, old copies of the engine or the repository) without asking, if it is reasonably certain that they will not be of use again. This covers only that folder. When in doubt, ask.

- "Reasonably certain" means checked, not guessed from a name or a date: look at what is inside, and search the scripts that stay and the notes for anything that still reads it. Save first what exists nowhere else (hand-made labels, reports, changes that are not in git).
- Delete by an explicit list of paths. Afterwards tell the user what was deleted and how much space it freed, and update the notes.
- **Always keep, unless the user says otherwise:**
  - what training or testing a larger model needs: `venv-gpu`, the base models `exp11/models/{30m,70m,130m,310m}`, `exp11/models/b30-new2.pt`, `exp12/models`. The add-on can import such models, and larger ones are not ruled out.
  - what running 古猶今 needs: `koyukon-v11`, `koyukon-hf`, `keep/koyukon-repo`, `keep/hiscmp`, `venv13`. New comparisons may follow.
  - what the generated files below are made from, and the checkpoints of the shipped models.

## The next version (0.17.0), the last ones (0.16.0, 0.15.0) and the plan

0.17.0 is being made on the branch `0.17.0-dev`; until the release, `manifest.json` and `index.html` stay at 0.16.0 and `CHANGELOG.md` has 「未公開（0.17.0）」. No new features, only fewer faults. What to keep in mind:

- 一一 becomes 一々 only before the words listed in `ichi` (`kana.js`): verbs and nouns that go with いちいち. In present-day text it is nearly always the number 11 or the face ( 一一): of 81 places in 780 MB of web text none was いちいち, and 0.16.0 got 44 of them wrong. The first repair listed counters as exceptions and never came to an end (団体, 連勝, 都府県). The list is compared with the text after 旧字体, so it holds both forms (点検, 點檢).
- `undone` / `again` in `content.js`: converted text put back (a fight) is not the same as a page that rewrites its own text on a timer. During a rest there is no converted text, so whoever writes the same text then does not put anything back; that prolongs only the rest of that block. One such writing can be a page confirming its revert; only two slow ones within one rest (`own`) show a timer. Change these numbers only with a simulation of many kinds of pages. `undo.html?own` in the browser tests covers it.
- `save` in `popup.js` must not wait for anything before it writes: the window can close at any time. Before `load` has finished it must not write at all.

0.16.0 was made on the branch `0.16.0-dev` and released on 2027-01-01; `main` is the published web version. The user's LunaTranslator runs from the clone on `main`, so develop in a separate worktree. In 0.16.0: stretched words (`stretch.js`), what the user asked for after playing games with the bridge, and the reverse conversion (`reverse.js`, see Architecture). What to keep in mind:

- `hira` (平仮名を歴史的仮名遣ひにする, on by default) and `small` (小さい仮名を使ふ, off by default). With `hira` off, `SK.analyze` stops after the tokens (`asIs`): 旧字体 and 戦前の表記の語 only need the tokens. The preset 「漢字だけ」 is `hira` off, `kyuji` and `oldwords` on. `small` is in `FREE_KEYS` (`presets.js`): it belongs to no preset and changing one keeps it.
- `small` never changes a rule: everything runs in big kana, and `smallBack` at the very end of `process` makes those small again that were small in the original, and the わ of 合拗音 (かいしゃ → くゎいしゃ, decided by the user: the option is for readability, not authenticity) (`SK.smallKana`). A new rule must not look at the setting. Enlarging the result must give the normal output (without 踊り字 and 変体仮名).
- With `small` on or `hira` off, a converted page cannot be told from an unconverted one by its small kana. After an update `reinjected` in `content.js` then takes every open page with Japanese text for converted and waits for a reload.
- `stretch.js` lists the words that may be read without their ー, never the exceptions, and changes only these words: the rest of the sentence keeps the reading of the original text. ー in place of a vowel (おはよー, おかーさん, おーたにさん = 大谷) stays. Before adding a word, look at real text: the first version was wrong in 2% of 4,891 places, mostly where an interjection stands before another word (あぁ|おいで).
- つっ is written out (つつ) except in つゝ立つ and つゝつく. Counts by author, not by occurrence, decided this: the furigana of two authors had made ゝ look like the rule (docs/engine.md「踊り字」). `SK.repeatMarks` holds the marks that the text and the furigana share.
- The bridge finds out by itself whether a game is Shift-JIS (`autoCharset` in `luna/advice.cjs`, from LunaTranslator's hook code); the choice on the page and `--sjis` / `--unicode` win over it.

0.15.0 was made on the branch `0.15.0-dev` and released on 2026-12-28. Theme: six styles of 変体仮名 (`hentai.js`), もとの漢字 (`SK.jibo`: web version and LunaTranslator bridge only), and `mend` in `content.js`. No kana rule changed: the accuracy counts are those of 0.14.0, and 明治風 converts exactly as before.

- `DEFAULTS` (nothing stored) is still what is now called 仮名だけ. Only `FIRST` in `background.js` stores 標準, at the first installation. Changing `DEFAULTS`, or writing settings on update, turns the pages of people who never opened the settings to 旧字体 (docs/extension.md「設定の保存と初めの値」).
- 旧字体 must not touch text that is not Japanese: `foreignHan`, `weigh` and `plain` in `content.js`, `SK.chineseSpans` in `kyuji.js`.
- 変体仮名 come in named styles (`STYLES` in `hentai.js`). Signs take 2 or 3 UTF-16 units, so they are only marked (`p.hen`) and written at the very end. Nothing before that may contain one. Guards added for the styles after 明治風 run only when `R.wide` is set, so that 明治風 stays the same.
- もとの漢字 is not one of `STYLES`: `SK.jibo` replaces the kana of the finished text one for one. Whoever calls it must switch off 踊り字 and 合略仮名 (`web/worker.js`, `luna/convert-line.cjs`).

Planned: 0.17.0 only fewer wrong and missed conversions, from the misses the user collects while reading games (「変へ残し」 of the LunaTranslator bridge). As of 2026-12-31 the user expects little to be left for it and has found no case where a bigger model would have helped. Then the stores. Real 万葉仮名 has no version yet (docs/engine.md「もとの漢字」). A checker for text written in 歴史的仮名遣い has no version yet. Useful starting points for the checker:

- `SK.modernPieces` reads old spelling with IPADIC and says for every piece what was written and what it is today; `SK.convert` of the result gives the spelling to compare with.
- `HIST_MARK` in `convert.js` finds sentences that already use old spelling (`keep`); it is made to be cautious, not to find mistakes.
- A checker can compare a text with `SK.convert` of its modern form. `aozora/pairs/dev/*/hist.txt` and `modern.txt` (`test` for the final check only) are two different editions, not aligned: `align.cjs` aligns them character by character (`eval-aozora.cjs` and `eval-reverse.cjs` use it).
- `explain.js` (highlight, card, 「違ふ」 notes) and `SK.explainRun` can show the checker's findings.
- Old books and present-day writers often use other spellings than the dictionaries (README「表記の方針」), so the checker has to tell a variant from a mistake: 迷ったら変えない applies here as well.

Known mistakes and misses that stay on purpose or are still open: 「いた！」 (居た, left alone because it can be a cry of pain), じしん (地震, 自信, 自身) and せいじ (政治, also a name) where the sentence does not decide, words read across a bare `<br>` (な / お母さん → なほ母さん; a fix must not harm hard-wrapped text), `GAPS` in `luna/vn-cases.cjs`. Page cases that stay wrong: `KNOWN` in `browser-test/run.py`.

## Architecture

**Extension:** `content.js` collects text nodes, joins neighbouring nodes of one block into a "run" (a word may be split by ruby or inline tags) and sends the runs to `background.js`. That page holds kuromoji and the engine and returns one string per original node. A word whose length changes is shared out so that every node keeps at least one character (`share` in `convertRun`): an emptied node loses the page's text when the page later removes it. Only when the new spelling has fewer characters than nodes (き|ょ|う → け|ふ|) do later nodes stay empty; `BEFORE` and `merge` in `content.js` exist for those. `content.js` always converts from the remembered original text, so reprocessing never converts twice. Its bookkeeping (`ORIGINAL`, `WRITTEN`, `COPIES`) has to tell the page's own changes from its own; every past change there broke something, so test it on pages that keep changing while it converts, in both browsers. When a page reads converted text and writes it back changed, `mend` carries the original over to the parts that are left. It needs proof (`proof`, `doubt`) that the page did not write its own text: the first version turned 行こう → 行かない into 行こない (docs/extension.md「ページが書き直した字」). When something else (YouTube No Translation) keeps putting the original back, `undone` lets these places rest and `wake` converts them together once nothing on the page has been put back for 3 s; waiting for each block separately never ends, because restoring one makes the other add-on check the rest again (docs/extension.md「変えた字を戻し続けるページ」).

**Frames:** `start.js`, `content.js` and `explain.js` run once in every frame (`all_frames`, `match_origin_as_fallback`). docs/extension.md「枠（iframe）の中」 has the reasons. What to keep in mind:

- `start.js` waits in a frame until Japanese text appears that would be shown (not in scripts, styles or the title) and until the frame has a size. Before that a frame must not touch `browser.*`, load anything or wake the background: pages have dozens of ad frames.
- The site list follows the main page, never the frame's own address (`mainSite`): the top window if it can be read, else the last of `location.ancestorOrigins`, else the background (`main`), which asks `top.js` in frame 0. After an update Chrome leaves open tabs without a `top.js`, so do not rely on it alone. It runs at `document_start` because a frame can be ready before its page. No `tab.url`: Chrome wants a permission for it.
- In `popup.js`, questions go to frame 0 only (`MAIN`), changes (`apply`, `explain`) to all frames. Send the wanted state, not "toggle": frames come and go.
- Frames that are rich-text editors must keep the original text, because it gets saved. Once a frame (`edited`) or an element in it (`EDITED`) has been editable, it is never converted again: editors go read-only while saving and then hand out what the frame shows. Elements that become editable, and converted text moved into a new editor (`handBack`), get the original back on top-level pages too.
- Frames of the same origin share `COPIES` with the outermost page (`pool`, `lend`, `borrow`), because pages copy converted text into frames and back. Their content scripts cannot see each other's variables, so this goes through `CustomEvent`s with strings.
- `document.open()` removes every listener on the window and the document but not the observer: put new listeners into `listen()` (in `content.js` and `explain.js`).
- The background pauses while converting for a frame (`each`), so nothing in `answer()` may rely on module state across an `await`. Requests of one frame are answered in the order they were asked (`inTurn`); otherwise an old answer that saw only half a word overwrites the newer one. Dropping late answers in `content.js` instead loses whole paragraphs.

**Font for 変体仮名 (`signfont.js`):** many fonts put the dakuten (U+3099) of voiced signs (か゛, は゛) on the next letter, and many computers have no font with the signs. For each font list of a page it measures on a canvas what the browser shows, and does as little as possible: nothing, another installed font, or the small packaged one (`src/fonts/`, made by `train/hentaigana.py`; SemiBold where the text is Gothic, measured by the strokes of 十). The list of its files is written twice (`background.js`, `web/app.js`). It marks the element (`data-seikana-font`) and keeps the rules in an adopted style sheet; never write `style` on the page's elements, that blocks the page's own font switch and gets saved by editors. Changes of the page are looked for in one element of each kind (`look`) and a second later in all of them (`again`), because a rule on a distant ancestor can change only some of a kind. Where the letters take their font from another element (closed `<select>`, `<slot>` of a web component) or a mark would change their size (`monospace`), signs are used only if the browser shows them right by itself (`read`). Firefox's reader view cannot be helped. `content.js` calls `font.name` in the same task as the text is written, `font.strip` wherever the original text comes back, `font.off` when the setting is off. docs/extension.md「変体仮名のフォント」 has the reasons.

**Explanation (`explain.js`):** when the user switches it on, it asks the background for `SK.explainRun` (same output as `convertRun`, plus which characters came from which word and rule) and shows the changes with CSS highlights and a card outside `body`. A new `rule` name needs a label in `RULES` there.

**Chrome:** the same manifest and files. `src/service-worker.js` only loads the scripts of `background.scripts` in the same order, because Chrome has no background page. The browser may stop the background at any time (Firefox 30 s after the last message, even while it is computing), so keep no state there that cannot be rebuilt, answer long requests in parts (`more` in `answer()`), and use neither the DOM nor `XMLHttpRequest`.

**Web version:** `index.html` + `web/app.js` + `web/worker.js` load the same `src/engine/` and `dict/` files. GitHub Pages serves the root of `main`, so **pushing to `main` publishes the web version**.

**LunaTranslator bridge (`luna/`, experimental, not in the package):** `server.cjs` converts lines of visual novels for LunaTranslator's embedded translation; `selfbuild.py` is the plugin that calls it. `engine.cjs` takes the engine files from `background.scripts` in `manifest.json` and loads kuromoji with `tokenizer.cjs`. `convert-line.cjs` handles the games' markup, line breaks, name labels and Shift-JIS. `vn-cases.cjs` holds example sentences; `GAPS` lists those the engine does not get right yet, and `npm test` says when one of them changes. `names.cjs` finds the names the player listed for a game and keeps them as written; its hard rule is that an ordinary word (しずかな夜, あおい空) must never be taken for a name, so after changes run `node luna/check-names.cjs` (the 95 dev works must convert the same with 91 common names listed as without). `page.html` is the status page (UI texts, so historical kana); `store.cjs` keeps settings, names and 「違ふ」 lines outside the repository, because game text is copyrighted. The server refuses requests from other sites (`foreign` in `server.cjs`); keep that for every new route. `selfbuild.py` answers "" for unchanged lines so that LunaTranslator's hook does not cache them; bump its `VERSION` when it changes, the page then asks the player to copy it again. `start.sh` writes the paths of Node and the server into the copy, so that the plugin can start the server itself (once per start of LunaTranslator; under Wine `Popen` raises "invalid handle" although the Linux program has started). `GET /xunity` serves XUnity.AutoTranslator and is untested in games. 変体仮名 and 合略仮名 are left out on purpose: in the four Unicode games tried, only ゟ was shown. `luna/README.md` has the reasons for all this.

**Reverse conversion (`reverse.js`, 歴史的 → 現代):** only in the web version (`#modern`) and in `node convert-file.cjs --modern [--keep-kanji]`; `web-ext-config.mjs` keeps the file out of the extension. It changes spelling only, never words or grammar, and turns no kanji into kana. Entry points: `SK.modern(text, tokenizer, { kanji })`, `SK.modernPieces` (`[{ h, m }]`; all `h` joined must always give the input, `npm test` checks it), `SK.modernRun` (several strings), `SK.modernRuby`. How it works is in docs/engine.md「現代仮名遣いに直す」. What to keep in mind:

- It reads old spelling inside kuromoji's own dictionary lookup (`edges`) and checks each word against the forward engine (`histOf`), and it reads the forward tables backwards. So **a change of a forward rule or table can change the reverse direction**: run `node eval-reverse.cjs` before and after.
- Modern text must come back unchanged (view `modern`): people paste mixed text. `mood` decides that line by line.
- `REWRITE` and the list of kanji that are not rewritten were chosen by counting modern text (the new form at least four times as common), not by reversing `oldwords-table.js`: 遵守, 臆病 and 稀 are normal today.
- `aozora/pairs/test` was measured once for this direction on 2026-12-31, with the engine frozen (98.4% / 99.2%, docs/evaluation.md「歴史的 → 現代」). Do not tune on it.
- Regression sentences are in `data/test-modern.tsv` (kind, old, expected; `=` for unchanged). All of them were written for this test; put no text from books in it.

**Engine (`src/engine/`):** plain scripts that attach to a global `SK` object, so load order matters. `SK.convert` (one string), `SK.convertRun` (several nodes) and `SK.convertRuby` (furigana, looked up by its base kanji) are the entry points. The first two go through these steps, in this order:

1. `SK.analyze` in `convert.js` (called through `SK.stretchRead` in `stretch.js`: if there are stretched words, all of the following runs a second time on the text without their marks, and only the words that were really read are taken over): expand 踊り字 → hide an emphatic っ・ー・ぅ at the end of a phrase (`hideEmphasis`; same length, put back at the end) → kuromoji tokens → rules for each token with the tables in `dict.js` and `lexicon.js` → okurigana table (`SK.OKURI`) → `SK.FALLBACK` words → small kana to full size → context model (`context.js`) → homophone model (`sense.js`) → kana words with only one possible spelling (`lone.js`) → old-book spellings (`SK.commonApply` in `ruby.js`) → names (`names.js`) → restore the emphatic endings and 踊り字.
2. Then the optional styles: 合略仮名, `kyuji.js`, `oldwords.js`, `kata.js`, and the marks for 変体仮名 (`hentai.js`). The marks only sit in `p.hen`; the signs are written at the very end of `finish`, after 踊り字, because each sign is two or three UTF-16 units and every step before counts one unit per character.

All steps work on the same list of `pieces` (`{ t, start, L, conv, rule, keep, … }`, one per token):

- `keep` marks sentences that already use historical spelling (`HIST_MARK`); steps that change kana must leave them alone. Kanji-only changes (旧字体, 戦前の表記の語 written without kana) still apply there.
- Replacements that change the length or cross token borders must go through `SK.spanReplace`. Otherwise `convertRun` cannot hand the text back to the right DOM nodes.
- Positions come from adding up surface lengths, not from kuromoji's `word_position`, which is wrong after surrogate pairs.

### Generated files (never edit by hand)

| File in `src/engine/` | Made by |
|---|---|
| `dict.js` | `node build-dict.cjs` (about 3 s) from `data/wikt.json`, IPADIC and the `MANUAL_*` tables at the top of the script |
| `context-model.js` | `train/winmodel.py export` |
| `sense-model.json`, `sense-model.bin` | `train/sensemodel.py export`, then `train/sensetune.py` and `sensemodel.py names` (docs/models.md「仮名で書いた語の見分け」); about 8 MB, loaded only when the setting is on (the default) |
| `kyuji-table.js`, `kyuji-model.js` | `train/kyuji.py js`, `train/kanjimodel.py export` |
| `ruby-table.js`, `kata-table.js`, `oldwords-table.js` | `train/rubytable.py`, `train/katakana.py`, `train/oldwords.py` |
| `common-table.js` | `train/common.py` |
| `src/fonts/hentaigana-*.woff2` | `python3 train/hentaigana.py src/fonts/` (needs fontTools and brotli, and Noto Serif Hentaigana installed) |
| `names-table.js` | `node train/names.cjs src/engine/names-table.js` (from IPADIC and `ruby-table.js`; rerun after changing the latter) |
| `lone-table.js` | `node train/lone.cjs src/engine/lone-table.js` (same sources; words and exceptions chosen by hand are in `HAND`, `THREE` and `MORE` at the top of the script) |

The training pipelines need large downloads that are not in the repository; `docs/models.md` and `docs/engine.md` list the full command sequence for each. The feature code exists twice, in Python and in JavaScript (`winmodel.py` ↔ `context.js`, `sensemodel.py` ↔ `sense.js`), and both sides must stay identical.

`src/vendor/kuromoji.js` is the npm build with four patches: dictionary URLs are joined as `dic_path + file`, because `path.join` breaks `moz-extension://`; `loadArrayBuffer` uses `fetch` and `DecompressionStream`, because service workers have no `XMLHttpRequest`; unknown words in hiragana are offered with lengths 1, 2 and up to 3 instead of as one word that swallows the rest of the clause; and lodash's `Function('return this')()`, which never ran, is `globalThis`, so that Mozilla's validation does not warn about eval. Reapply all four when updating (docs/development.md「kuromoji 同梱のメモ」 has the reasons and counts). The third one changes the tokens, so every test, scorer, table builder and `luna/` loads this file through `tokenizer.cjs`, never the npm package. With `--engine DIR` it takes `DIR/../vendor/kuromoji.js` if there is one, so an old version is measured with its own tokenizer. The context and homophone models were still trained on the old tokens.

**Imported large model:** `bert.js` + `bert.wasm` (compiled from `bert.c`; the command is in docs/models.md「モデルのファイル」) run a user-supplied ModernBERT from a `.skm` file (`train/bertexport.py`). `sense.js` asks it only where the bundled model is unsure. The first conversion runs in `bigMode: "scan"` and only counts such places; `content.js` (`refine`) then sends those runs again. After changing `bert.c`, rebuild the `.wasm`; `npm test` compares it with PyTorch's answers in `data/test-model.json`.

## Conversion policy

- **迷ったら変えない:** when a conversion is uncertain, leave the text unchanged. A wrong change is worse than a missed one.
- Never replace kanji with kana: 居る stays 居る, not ゐる.
- Default spellings and 旧字体 follow the dictionaries, also where old books mostly print another form. Forms chosen by counting old books belong to the setting 「辞書より昔の本に合はせる」 (`common-table.js`; `era` in `kyuji-table.js`), which is part of the preset 戦前の本.
- 居る after a person without a particle or after a pause (先生いる？, そこに……いる) needs a known continuation: `SK.IRU_TAIL` / `SK.ORU_TAIL` in `lexicon.js`, used by `iruOk` and `acrossPause` in `convert.js`. `SK.LIVING` lists the words for people and animals, `PLACE` the places. Everything else stays unchanged (今すぐ, 痛がる, 板チョコ, 要る).
- To add or block a word, use the `MANUAL_*` tables in `build-dict.cjs` (`null` = never change) and rebuild. `lexicon.js` holds simple overrides of a whole token and `SK.PHRASE`: words decided by the neighbouring characters, whatever the tokenizer does (`SK.PHRASE_NAMES`: the same for place names, only with the names setting; later entries win; `0` = leave unchanged). Add a case to `test-engine.cjs`, including look-alikes that must stay unchanged; plain word lists go into `data/test-words.json`.

## Changes that touch several files

- **New engine file** (`reverse.js` is the exception: only in `web/worker.js`, `convert-file.cjs`, `test-engine.cjs` and `eval-reverse.cjs`)**:** add it to the script lists in `manifest.json`, `src/service-worker.js`, `web/worker.js`, `test-engine.cjs` and `convert-file.cjs`, and to the scorers that need it (`eval-aozora.cjs`, `train/*.cjs`).
- **New setting:** `src/presets.js` (key list and presets, shared by the popup and the web version; extend `SAMPLE` so that the setting shows; `OPTIONS`: name, example and description of every checkbox for the popup, the web version and the page of the bridge. The text says what changes and when one wants it, and two options must not read alike; `npm test` checks that only this option causes the example), `src/content.js` (defaults, loading, message), `src/popup.html`, `src/popup.js` (`DEFAULTS`), `src/background.js` (style object), `web/worker.js` (style object), `index.html`, `convert-file.cjs`, `luna/server.cjs` (`DEFAULTS`; `npm test` compares them with `content.js`). The defaults are written out separately in `content.js`, `popup.js` and `index.html`. `DEFAULTS` in `content.js` and `popup.js` (what applies when nothing is stored: 仮名だけ) is not the preset for new installations (標準): `FIRST` in `background.js` stores that at the first install. Never change a style setting in `DEFAULTS`, or the pages of everybody who has not opened the settings change with the update.
- **New style or sign of 変体仮名:** `STYLES` in `src/engine/hentai.js`, `HENTAI` in `src/presets.js` (both pages build their list from it; order by time), the tables in README and docs/engine.md, and for a new sign also `SIGNS` in `src/signfont.js` and `train/hentaigana.py` (rebuild `src/fonts/`; `npm test` compares the three lists).
- **New top-level file or folder that is only for development:** exclude it in `web-ext-config.mjs`, or it ends up in the released package (`*.md`, `*.py`, `*.cjs` and `*.mjs` in the root already are).
- **New data source:** credit it in `NOTICE` and in the README section 「ライセンスの注意」. Code is MIT, but `dict.js` and `data/wikt.json` are CC BY-SA 4.0.
- **Release:** raise the version in `manifest.json`, `package.json`, `package-lock.json` (`npm install --package-lock-only`) and the script addresses in `index.html` (`?0.16.0`; `npm test` compares them with the top entry of `CHANGELOG.md`), then update `CHANGELOG.md` and the status line at the top of README.md. Installed copies update themselves from `updates.json` on GitHub Pages: create it with `node make-updates.cjs SIGNED.xpi > updates.json` and push it only after the signed package is attached to the GitHub release. `npm run sign` often ends with "fetch failed" although Mozilla has signed the version: check with `node amo-status.cjs` before uploading again (a version number is accepted only once). docs/development.md「リリース」 has the full order.
