# 開発

[README](../README.md) の続き。コマンド、ブラウザへの読み込み、同梱の kuromoji、リリースの手順。

## コマンド

```
npm install                  # 初回のみ(web-ext。テストと採点は、無くても同梱の kuromoji と辞書で動く)
npm test                     # 回帰テスト(node test-engine.cjs と node luna/test.cjs)と、文書のリンク(node check-docs.cjs)
npm run accuracy             # 精度の数字をまとめて測る(node measure.cjs、8 スレッドで 50 秒ほど)。規則や表を変える前と後に走らせて比べる
node eval-reverse.cjs        # 歴史的 → 現代 の精度(40 秒ほど。--show 40 で誤りも出す)。reverse.js か、逆に引いている表を変えたら走らせる
node luna/scenes.cjs --show  # ノベルゲーム風の場面 600 行を採点し、違う所を出す(数秒)
node luna/shake.cjs          # せりふを少し揺らして(っ！・……・助詞抜き)、変換の崩れる所を探す(1 分ほど)
npm run test:browser         # 本物の Firefox と Chrome で確かめる(python3 browser-test/run.py、8 スレッドで 7 分、4 スレッドで 17 分ほど)
npm run lint                 # web-ext lint --self-hosted(警告 1 件は「リリース」を参照)
npm run build                # → web-ext-artifacts/seikanakun-<版>.xpi(未署名)
npm run build:chrome         # → web-ext-artifacts/seikanakun-<版>-chrome.zip と、それを開いた web-ext-artifacts/chrome/
python3 -m http.server       # ウェブ版を http://localhost:8000/ で開く
echo '今日はラジオを聞いている。' | node convert-file.cjs --model --kata --kyuji --oldwords --names --sense    # 既定の設定（書き方「標準」）で 1 文だけ試す
echo 'けふは學校へ行つた。' | node convert-file.cjs --modern     # 歴史的 → 現代。--keep-kanji で漢字は元のまま
```

`convert-file.cjs` には、ほかの設定に当たる `--common --odoriji --ligature --small --hentai=meiji` もある（`--kyuji --oldwords` を外すと書き方「仮名だけ」、`--no-hira` を付けて `--kata` を外すと「漢字だけ」）。`npm run accuracy -- --engine DIR` で、前の版の
`src/engine` の写しを同じように測れる（隣に `vendor/kuromoji.js` があれば、解析器もその版のものを使う）。`npm run test:browser -- --only cases` のように、ブラウザの試験の一部だけを走らせることもできる
（使い方は `browser-test/run.py` の頭）。ページの字を書き換える `content.js` を直した時は、必ず走らせる。

要る物は Node（20 以降。26 で確かめている）と、Firefox 153 以降・Chrome 148 以降（無い方は飛ばす）、Python 3.9 以降（標準ライブラリだけ）、`build:chrome` に `unzip`。
モデルや表を作り直す時だけ、[engine.md](engine.md) と [models.md](models.md) の各節に書いた大きなデータと PyTorch などが要る。

ブラウザの試験は Windows でも動く（Windows 11 の Firefox 162 と Chrome 159 で確かめた）。`npm run test:browser` の代わりに、`py -X utf8 browser-test\run.py` とする。

* **先に、アカウントのロックアウトを止める。** Chrome は、新しいプロファイルで起動するたびに、空のパスワードで Windows にログオンできるかを一度試す。試験は Chrome を何十回も新しいプロファイルで起動するので、
  Windows 11 の初めの設定（10 分のうちに 10 回の失敗）では、使っているアカウントがロックされ、10 分のあいだパスワードを受け付けなくなる。管理者のターミナルで、`net accounts` の「ロックアウトしきい値」を控えてから
  `net accounts /lockoutthreshold:0` とし、終わったら元の値に戻す。
* SSH で走らせた時に、Firefox のページが、動かすプロセスを失うことがまれにあった（ふつうのデスクトップからの 2 回では出ていない。メモリーの不足ではなく、わけは分かっていない）。
  起動の時なら、「起動し直す」と出して試験が自分でやり直す。後からなら「途中で止まつた」と出るので、その種類をもう一度走らせる。
* Firefox の「signs」の `font-size-adjust` の 1 件は、Windows のフォントでは落ちる（理由は[変体仮名のフォント](extension.md#変体仮名のフォント)の「直せない所」）。

## Firefox に読み込む

1. `about:debugging#/runtime/this-firefox` を開き、**「一時的なアドオンを読み込む…」** でこのフォルダの **`manifest.json`** を選ぶ。
2. 日本語のページを開くと自動で変換される（初回は辞書の読み込みに数秒）。
3. コードを直したら、同じ画面の **「再読み込み」** を押す。

うまく動かない時は、同じ画面の **「調査」** からコンソールを開き、`[正仮名くん] 形態素解析器の準備完了` が出ているか確かめる
（辞書の読み込みエラーもここに出る）。一時アドオンは Firefox を再起動すると消える。

## Chrome に読み込む

Chrome 148 以降（Chromium 系のブラウザも同じ版から）。まだ公開はしていない。

1. `npm run build:chrome` で `web-ext-artifacts/chrome/` を作る。
2. `chrome://extensions` を開いて「デベロッパー モード」を入れ、**「パッケージ化されていない拡張機能を読み込む」** でそのフォルダを選ぶ。
3. コードを直したら、もう一度 `npm run build:chrome` をしてから、同じ画面の再読み込みのボタンを押す。

Firefox との違いは背景だけで、ほかのファイルは同じ物を使う:

* Chrome の MV3 には背景ページが無く、Service Worker を使う。`manifest.json` には `scripts`（Firefox）と `service_worker`（Chrome）の両方を書き、
  それぞれのブラウザが自分の方だけを読む。`src/service-worker.js` は `scripts` と同じファイルを読み込むだけで、一覧が食い違うと `npm test` が落ちる。
* Service Worker は 30 秒ほど使われないと止まり、次の変換の時に辞書（約 18MB）から読み直す。背景に状態を置く時は、いつ消えてもよいように書く
  （Firefox も、使っていない背景ページを止めることがある）。DOM と `XMLHttpRequest` は無い。
* 148 以降に限るのは、`browser.*` の名前と、`onMessage` から Promise を返す書き方が、この版から使えるため。

## kuromoji 同梱のメモ

* `src/vendor/kuromoji.js` は npm の `kuromoji@0.1.2` の build を置き、**4 箇所だけパッチ**してある:
  1. 辞書 URL 生成を `path.join(dic_path, file)` から `dic_path + file`（単純連結）へ変更。`path.join` は `moz-extension://…` の
     `//` を潰して URL を壊すため。`dicPath` には `runtime.getURL("dict/")`（末尾スラッシュ）を渡す。
  2. 辞書の読み込み（`BrowserDictionaryLoader.prototype.loadArrayBuffer`）を `XMLHttpRequest` から `fetch` へ変更。Chrome の Service Worker には
     `XMLHttpRequest` が無いため。gzip の展開もブラウザの `DecompressionStream` に任せ、無い時だけ同梱の zlibjs を使う。
     Node で測ると、辞書の読み込みは 1.1 秒 → 0.6 秒になった。
  3. 平仮名の**未知語の長さ**（`ViterbiBuilder.prototype.build`、0.13.0）。元は、辞書の語が 1 つも始まらない所では、続く平仮名を全部つなげた
     1 語だけを候補にする。知らない語の後ろの文節まで飲み込むので、そこがまるごと変わらずに残っていた（おにいち\|ゃんのまねばかりしています）。
     候補を「3 字まで」「2 字」「1 字」の 3 つにした。IPADIC の `char.def` は平仮名に 1 字と 2 字の未知語も作るように書いてあるが、
     kuromoji.js はその指定を読むだけで使っていない。
  4. 同梱された lodash の、大域オブジェクトを探す所の `Function('return this')()` を `globalThis` へ変更（0.16.0）。ブラウザでも Node でも
     その前の `self`・`global` で見つかるので、元から実行されない。Mozilla の検証の警告（`DANGEROUS_EVAL`）を無くすためで、解析の結果は変わらない。
* 辞書 `dict/*.dat.gz` は拡張自身の背景が読む。web_accessible_resources は不要。
* 再取得: `npm install` 後、`node_modules/kuromoji/build/kuromoji.js` を
  `src/vendor/` へコピーし直し、上記パッチを再適用すること。
* テスト・採点・表の作成・`luna/` も、`tokenizer.cjs` で同じファイルを読む。0.12.0 までは npm の kuromoji をそのまま使っていた
  （2 つ目までのパッチは解析の結果を変えないので、それでよかった）。3 つ目（0.13.0）からは、npm の方で測ると拡張機能と違う数になる。

未知語の長さを変えて測った数（ほかは同じ。既定の設定。調整用の作品は 正しい / 誤変換 / 別の綴り / 変換漏れ、3 万語は 正 / 残 / 誤 / 保）:

| 未知語の長さ | 調整用の 95 作品 | 仮名書きの 3 万語 |
|---|---|---|
| 全部つなげる（元のまま） | 30,754 / 628 / 169 / 1,769 | 14,436 / 2,217 / 480 / 12,867 |
| 1・2 字 | 30,794 / 628 / 164 / 1,758 | 14,430 / 2,225 / 478 / 12,867 |
| **1・2・3 字まで（採用）** | 30,798 / 628 / 164 / 1,754 | 14,434 / 2,219 / 479 / 12,868 |
| 1・2・4 字まで | 30,793 / 629 / 165 / 1,758 | 14,427 / 2,229 / 477 / 12,867 |
| 1・2 字と全部（MeCab と同じ） | 30,756 / 628 / 168 / 1,769 | 14,429 / 2,226 / 478 / 12,867 |

* 3 万語の試験は、仮名にした語だけを数える。その周りの字も 87 か所変わり、読むと全部よくなっていた（そんざい**していない** → そんざいしてゐない）。
* 効くのは仮名の多い文。調整用の作品の漢字の語を全部仮名にした 27,633 文（答えは、漢字の文の変換と読みの表から自動で付けたもの）では、
  変え残しが 10,923 → 6,653 と 4 割減り、正しく変えた語は 41,060 → 45,246、誤りは 1,909 → 2,079 になった（下の規則を足した後）。
  誤りの数は増えるが、変えた語のうちの正しい割合は 95.6% のまま。増えた誤りの多くは、仮名の漢語の取り違え。
* 切れるようになって目立った取り違えには、語句の規則を足した（いちまい・ないようを・たっしゃなおとこ・おしょうさん・敷石づたい。`SK.PHRASE`）。
  別の目で 1,048 文を読んで見つけた しゅじんこう・〜にようがある・〜はいらない・とおさかな・にくじゃが・しょうわの・にょうぼう なども同じ。その多くは、
  知っている語の後では前からあった誤りで、仮名書きの 3 万語も 14,440 → 14,453 と良くなった（誤りは 475 のまま、調整用の作品の誤変換は 629 → 627）。
  解析器が知らない漢字の動詞（蒼\|ざめて\|いた・蹲\|って\|いる）の いる は、`iruOk` が 居る と見る。
* 文脈モデルと語の見分けのモデルは、元の切り方で学んだもの。詩作**じょう**の・**にょうぼう**の などは、切り方が変わって確信が下がり、変わらなくなった
  所がある（語の見分けを切った時の 3 万語で、正しい語が 9,675 → 9,662）。次に学び直す時に、`train/addengine.cjs` から新しい切り方になる。
* ふつうの文の速さとメモリは変わらない。知らない平仮名が 3,000 字続くような文は、0.8 秒 → 0.1 秒と速くなった。句読点も改行も無い平仮名が
  1 万字以上続く文だけは、前は飲み込んでいた語も調べるので、1.5 倍ほどかかる。

## リリース

1. 版数を `manifest.json`・`package.json`（`npm install --package-lock-only` で `package-lock.json` も）と、`index.html` のスクリプトの番地
   （`?0.16.0`。`CHANGELOG.md` の頭の版と違うと `npm test` が落ちる）で上げ、`CHANGELOG.md` と、`README.md` の頭の「状態」を直す。
2. `npm run sign` で Mozilla に送って署名する（AMO 非掲載）。署名済みの `.xpi` は `web-ext-artifacts/` に出る。「fetch failed」で終わっても、
   署名は済んでいることが多い。**送り直す前に** `node amo-status.cjs` で見て、済んでいれば `node amo-status.cjs <版> OUT.xpi` で取る
   （同じ版数は二度と送れない）。
3. `main` を push し（ウェブ版もこれで新しくなる）、署名済みの `.xpi` を `seikanakun-<版>.xpi` の名前で GitHub の Release に添付する。
4. **その後で**、自動更新の案内を作って push する: `node make-updates.cjs 署名済みの.xpi > updates.json`。版数・置き場所・sha256 が入る。
   先に出すと、Firefox が無いファイルを取りに行く。Firefox は sha256 が合わないファイルを入れない。
   Firefox 140〜152 で使える最後の版（0.13.0）の案内も、`make-updates.cjs` が並べて残す。

注意:

* `npm run sign` は AMO の API キーを環境変数 `WEB_EXT_API_KEY`・`WEB_EXT_API_SECRET` から読む
  （<https://addons.mozilla.org/developers/addon/api/key/>）。
* 配布物は約 24MB ある。上りが遅い（200 KB/s ほどを下回る）と、AMO の側が 2 分ほどで切って「Upload failed: 503」になる。先に速さを測る。
* `web-ext lint` の警告 `BACKGROUND_SERVICE_WORKER_IGNORED` は、Chrome 用の `service_worker` を Firefox が読まないという知らせで、そのままでよい。
* 0.15.0 までは警告 `DANGEROUS_EVAL` もあった（`kuromoji.js` に同梱された lodash）。また出たら、「kuromoji 同梱のメモ」の 4 つ目のパッチを当て忘れている。
* 拡張機能の ID（`seikanakun@mattshikishima.github.io`）は署名後は変えられない。
