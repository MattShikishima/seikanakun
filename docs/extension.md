# 拡張機能のしくみ

[README](../README.md) の続き。埋め込みの枠、変換の訳、ファイルの構成。ノードの集め方と書き戻し方は [engine.md の「処理の流れ」](engine.md#処理の流れ)。

## 枠（iframe）の中

ページに埋め込まれた枠の中の字も変換する（0.13.0 から）。ブラウザで遊ぶノベルゲーム（TyranoScript など）は、別の番地の枠の中で動いていることが多い。
`content.js` と `explain.js` は枠ごとに一つずつ動き（`manifest.json` の `all_frames`）、変換は一つの背景が受け持つ。番地を持たない枠
（`about:blank`・`srcdoc`・`blob:`・`data:`）と `sandbox` の枠にも入る（`match_origin_as_fallback`）。新しいタブの `about:blank` のように、枠でない所では動かない。

* **入り切りと「このサイトでは変換しない」は、見ているページ（一番外）に従う。** 枠の番地は見ない。同じサイトの枠では外のページの名前を直に読み、
  よそのサイトの枠では `location.ancestorOrigins` の最後で知る。どちらでも分からない時（`sandbox` のページ、`referrerpolicy=no-referrer` の枠、
  `ancestorOrigins` の無いブラウザ）だけ背景に尋ね、背景は一番外のページの `top.js` に答えてもらう。初めから `top.js` に頼らないのは、
  Chrome が、拡張機能を更新しても、開いているページには新しいスクリプトを入れないため。`tab.url` を読むには Chrome で権限が要り、
  権限を足すと更新の時に許可を求められるので、使わない。背景は何も覚えないので、止められた後でも同じに働く。
  `top.js` だけをページの読み始めに入れるのは、中の枠の方が外のページより先に読み終わることがあるため。一覧が空なら、サイトの名前は要らないので待たない。
  拡張機能の入れないページの中の枠は、サイトごとには切れない（全体のスイッチでは切れる）。ページの開いた番地の無い窓（`about:blank` の小窓）は、
  窓の字は変換せず、その中の枠は、窓を開いたページのサイトに従う（切り替えの欄は、開いた元のページで出す）。
* **見える日本語の字の無い枠では何もしない。** 広告などの枠が何十もあるページがあるので、`start.js` が、枠に日本語の字が出るまで待つ。それまでは設定も読まず、背景も起こさない。
  `<script>` や書体の名（`font-family: メイリオ`）、題にだけある日本語は数えない。大きさの無い枠（`display:none` など）も、見えるようになるまで待つ。
  そういう枠で送信の返事を受け取り、中の字（ファイルの名など）を読んで使うページがあり、変えると返事が変わってしまう。
* **編集欄の枠には手を出さない。** ブログやメールの編集欄は、枠で出来ているものが多く、変えた字はそのまま保存されてしまう。編集できる枠は変換せず、
  変換した後で編集欄に変わった枠は元の字に戻す。**一度でも編集欄だった枠は、編集を止めた後も、読み直すまで変換しない**（`editor`）。保存の間だけ
  読み取り専用にするページがあり、そこで変換すると、編集部品がその字を本文として返す（TinyMCE 6.8.5 と CKEditor 4.22.1 で確かめた）。
  初めから読むだけの編集欄も、`<body contenteditable="false">` を目印に、同じに扱う。枠の中の一部だけの編集欄では、その要素だけを同じに扱う（`EDITED`）。
  外のページでも、編集欄になった要素と、新しく出来た編集欄に移された字・写された字は、元の字に戻す（「編集」を押すと、字を編集欄で包むページがある。`handBack`）。
  前からある編集欄に足された字は、人が貼った物かもしれないので、移されたノードだけを戻す。
  そこや `<textarea>` へ、ページが画面の字を写した時は、変換した字のまま入る（防げない）。
  `designMode` には知らせが無いので、変換した少し後と、枠に入った時に確かめる。変換してから 1 秒より後に、枠に入らずに `designMode` を入れて読むページでは、変換した字が渡る。
* **枠へ写した字を、もう一度変換しない。** ページは、変換した後の字を枠へ写したり（一部だけの印刷・試し見）、枠から写したりする。二度変換しても
  ほとんどの文は変わらないが、変わる文がある（人間になろう → 人間にならう → 人間にならふ）。それで、同じ番地の枠は、変換した字と元の字の控え（`COPIES`）を
  一番外のページと一緒に使う（`pool`）。枠ごとの `content.js` は互いの変数を見られないので、その窓に出す知らせ（`CustomEvent`、字だけ）でその場でやり取りする。
  よそのサイトの枠とは、できない。
* **長い枠に、外のページを待たせない。** 枠の方が先に変換を頼むことが多いので、背景は、枠の変換を 30 ミリ秒ごとに休んで、間に来た変換を通す（`each`）。
  10 万字の枠のあるページで、外の 1 行が変わるまでは、休まないと 1.9 秒、休むと 0.15 秒（枠を変換しない 0.12.0 では 0.1 秒。Ryzen 5 7530U、Firefox 153）。
* **一つの枠の中では、頼まれた順に答える**（`inTurn`）。変換を途中で休むので、そのままでは、語の切れ端までしか見ていない古い答え（きょ → きよ）が、
  書き足した後の答え（きょう → けふ）より後に来て、上から書いてしまう。大きいモデルの見直しだけは、書く前に今の字を確かめるので、待たせない。
* 更新の時に開いていた枠は、ページと同じで、読み直すまで何もしない。前の変換が残っているかは小さい仮名の割合で見分けるので、
  数える字の無い短い枠（ゲームの 1 行のセリフなど）は、残っているものとして扱う（`reinjected`）。
* 設定画面は、設定を変えた知らせをタブの全部の枠に送り、サイトの名前などは一番外のページにだけ尋ねる。
* 「変換の訳を見る」の色は、どの枠にも付く（後から出来た枠にも）。札は枠の中に収まる所に出る。字の上に、押す所を広げる透明な層のあるゲームでも出る。

## 日本語のページか

旧字体・戦前の表記・片仮名を変えるかは、`content.js` がランごとに決めて `noKyuji` で背景に伝える（[engine.md](engine.md)「日本語でない漢字」）。
印の無いページでは後から日本語と分かることがあるので、`han`（印）だけをランに持たせ、変えるかどうかは頼む時に `plain` で決める。
前に決めた答えを使い回すと、大きいモデルの見直し（`refine`）が、変えない方の字を後から上書きしてしまう。
日本語のページかは枠ごとに見る。字の少ない枠（「会員登録」だけの枠）は、`top.js` の答え（`ja`）に合わせる。外のページは、まだ読み終わっていないことがあるので、変えなかった所があれば 1・4・13 秒後にも尋ねる。

## 設定の保存と初めの値

設定は `storage.local` に置く。設定の画面でどれか一つを変えると、全部の設定を保存する。何も変えたことの無い人は何も保存していないので、
`content.js`・`popup.js` の `DEFAULTS` がそのまま効く。0.14.0 で書き方の「標準」を旧字体にした時、`DEFAULTS` は 0.13.0 までの既定（漢字は今のまま。
今の「仮名だけ」）のまま残し、初めて入れた時だけ `background.js`（`FIRST`）が「標準」を保存するようにした。

* `DEFAULTS` の方を変えると、設定の画面を使ったことの無い人のページが、更新しただけで旧字体になる。
* `DEFAULTS` を変え、更新の知らせ（`onInstalled`）で昔の既定を書く方法も Firefox で試した。書く前に開いたページが旧字体になり（更新の後に開いた 65 回のうち 7 回）、
  アドオンを切ってある間に更新されると、知らせが来ず、入れ直した時に旧字体になる。
* 今の方法では、知らせが来なくても、漢字の変わらない方に倒れる。

## 変体仮名のフォント

`src/signfont.js`。濁点の付いた変体仮名には 1 字の符号が無く、字と濁点（U+3099）の 2 つで書く。並べ方はフォント次第で、パソコンにあるフォントでもよく崩れる
（Firefox 153・Chrome 159、Linux。横書き / 縦書き）:

| フォント | 横書きの が・ば | 縦書き |
|---|---|---|
| 一点明朝正字（I.Ming Seiji） | 濁点が次の字に載る | 同じ |
| Jigmo | 左に寄りすぎる | 前の字に載る |
| UniHentaiKana | 正しい | 次の字に載る |
| Noto Serif Hentaigana | 正しい | 濁点が無くても、1 字が 1.44 字分の長さになる |
| 無い時 | 箱が出る | 箱が出る |

それで、ページの書体の並び（`font-family`）ごとに、ブラウザの出す形を canvas で測り（`measure`）、足りない所だけを直す（`way`）:

1. そのままで正しければ、何もしない。ページには何も書かない。
2. 濁点だけが悪ければ、濁点のある段落だけに、字形の同じ別のフォントがパソコンにあれば、それを使う（一点明朝正字 の代わりに UniHentaiKana）。
3. 字が無い時・2 の代わりのフォントも無い時・縦書きでは、同梱の小さいフォント（`src/fonts/`。Noto Serif Hentaigana の 4 字と濁点、1.7KB が 2 つ）を使う。`train/hentaigana.py` が、
   字形はそのまま、縦書きの寸法を足し、行の高さを広げないように直して作る。
4. どれでも出ない所（ページのフォントを使わない設定・ページの `!important` に勝てない所・頭の 1 字か 1 行目だけ書体の違う段落）では、`name` がそのノードを返し、`content.js` がふつうの仮名に戻す。
5. 目印を付けない所が三つある（`read` の四つ目）。ブラウザが自分で正しく出す時だけ変体仮名にし、でなければふつうの仮名にする。
   * 閉じた `<select>`：`<option>` でなく `<select>` の書体で字を出す。
   * ウェブの部品（shadow DOM）に差し込まれた字：親でなく `<slot>` の周りの書体を受け継ぐ。
   * `monospace` だけの並び：名前を足すと、字の大きさが 13px から 16px に変わる。大きさも書いておくと、ページの「文字の大きさ」のボタンが効かなくなる。

**作り。** 字のある要素に目印（`data-seikana-font`）を付け、`adoptedStyleSheets` の規則で、ページの並びの **頭に** 名前を 1 つ足す。

* 要素の `style` には書かない。書くと、ページの 明朝／ゴシック の切り替えが効かなくなり、写した先の編集欄にも残る。
* 末尾に足すのでは効かないことがある。`serif` のような総称の中に、濁点の悪いフォントが既に入っていることがあるため（Linux の Firefox）。頭に足しても、
  `unicode-range` がこの 4 字と濁点だけなので、ほかの字と行の高さは変わらない。
* 濁点だけのフォントを足す方法も試した。Chrome では使われず、Firefox でも並べ方が限られるのでやめた。
* フォントは、背景から字（base64）で貰い、`FontFace` に渡す。ページの CSP に掛からず、`web_accessible_resources` も要らない。
* ページが後から書体や縦書き・横書きを変えたかは、種類ごとの代表の要素だけで見る（`look`。番号だけの違う id・class は同じ種類とし、代表は 200 まで）。押した時・`<style>` や class の変わった時などに確かめ、変わっていなければ何も書かない。
  代表だけでは、離れた親の規則で同じ種類の要素の片方だけが変わった時（`#a .box p` と `#b .box p`）と、ページが段落を別の箱へ移した時に気づかないので、1 秒の後に全部も一度見る（`again`。掛かった時間の 100 倍は休む）。
  後から出なくなった所は、`content.js` が変換し直してふつうの仮名に戻す（`redo`）。
* ページが `document.adoptedStyleSheets` を入れ替えたり、`document.fonts.clear()` を呼んだりしても、知らせは無い。外れていないかを 1 秒ごとに見て、外れていれば付け直す。
* Firefox は、起動して 1〜2 秒の間、まだ読んでいないフォントの字を「無い」と答える。その間は同梱のフォントを使い、2.5 秒後に一度だけ測り直す。
* 編集欄になった所・元の字に戻した所では、目印も取る（`strip`）。設定を切ると、目印・スタイルシート・フォントの全部を外す（`off`）。

**直せない所**

* Firefox のリーダー表示。変体仮名の入った文がそのまま渡るが、拡張機能はそこへフォントを渡せない。濁点が次の字に載るか、字のあるフォントが無ければ箱が出る。
* Firefox で、ページが新しい窓（`window.open("")`）に中身を写して印刷する時。その窓では拡張機能が動かないので、同じことになる。
* 印刷の時だけ別の書体を使うページ（`@media print`）。目印のある段落は、画面の書体のまま刷られる。
* ページの使うウェブフォントに変体仮名があり、その濁点が悪い時。フォントが届く前に測っていると、正しいと見たままになる。

確かめたのは Linux の Firefox 153 と Chrome 159 だけ。Windows・macOS・Android では、どのフォントに字があるかも含めて、まだ見ていない。
設定の画面とウェブ版は、同じものを `one`（一つの要素に使う入り口）で使う。ウェブ版の目印は別の名（`data-seikana-web`）にする。同じ名だと、拡張機能の入ったブラウザで互いの目印を取ってしまう。

## 変換の訳を見る

設定画面の「変換の訳を見る」を押すと、開いているページで変わった語に色が付き、指す（触れる）と、元の字・変えた規則・見分けのモデルの確信が
札に出る。もう一度押すか、ページを読み直すと消える。促音・拗音の大書きだけの所、変体仮名にしただけの所と、ルビの読みには印を付けない。ウェブ版には無い。

* 札の「違ふ」を押すと、その文と変え方を**このブラウザの中にだけ**控える（`storage.local` の `wrong`。どこにも送らない）。
  設定画面の「写す」で、1 行に 1 件（元の文・変えた後・規則・版をタブで区切ったもの）をクリップボードに写せるので、誤りの報告や回帰テストの材料に使える。
* エンジンの `SK.explainRun` が、`convertRun` と同じ変換をしながら、どの字がどの語から来たかを数えて印の位置を返す。
  出力が `convertRun` と同じことは `npm test` で確かめる。
* 色は CSS Custom Highlight API、札は `body` の外に置く要素で出すので、ページの要素は変えず、`content.js` の監視にも掛からない。
  この API の無いブラウザではボタンを出さない。

## 構成

```
manifest.json            拡張機能の定義(MV3。Firefox と Chrome で同じもの)
index.html, web/         ウェブ版(GitHub Pages)。web/app.js が画面、web/worker.js が変換(拡張機能と同じエンジンと辞書を読む)
updates.json             自動更新の案内(GitHub Pages から Firefox が読む。make-updates.cjs で作る)
icons/                   アイコン(make-icons.py で生成。Noto Serif CJK JP の ゑ)
dict/*.dat.gz            kuromoji の辞書(IPADIC, 約18MB)。起動時に読み込む
licenses/                許諾の文(kuromoji.js とその部品・変体仮名のフォント)。配布物に入る
src/
  vendor/kuromoji.js     kuromoji 本体(npm build にパッチ 3 箇所。docs/development.md「kuromoji 同梱のメモ」)
  background.js          kuromoji の初期化と変換(重い処理は全部ここ)
  service-worker.js      Chrome 用の背景。同じファイルを同じ順に読み込むだけ(docs/development.md「Chrome に読み込む」)
  start.js               content.js と explain.js を動かし始める。枠(iframe)では、日本語の字が出るまで待つ
  top.js                 一番外のページで、中の枠の問い合わせに答える(サイトの名前・変換の訳を見ているか)
  signfont.js            変体仮名の字と濁点が正しく見えるようにする。fonts/ はその時に使う小さいフォント(train/hentaigana.py)
  content.js             DOM の走査・置き換え・MutationObserver・元に戻す機能
  explain.js / .css      変換の訳を見る(変わった語の色と札。「違ふ」の控え)
  popup.html / popup.js  設定の画面
  presets.js             設定の名前と「書き方」の組み合わせ(ウェブ版も読む)
  models.html / .js      大きいモデルの取り込みの画面。modelstore.js がその置き場(IndexedDB)
  engine/                ★ = 自動生成。手で直さない
    kana.js              仮名の道具(大書き・片仮名 → 平仮名・文字種・踊り字)
    convert.js           変換の本体。活用語尾の規則、誤解析の歯止め、語句の規則、長さの変わる置き換え(SK.spanReplace)
    lexicon.js           手で書く表: 上書き(LEXICON)・仮名書き和語の補正(FALLBACK)・語句の規則(PHRASE)
    dict.js            ★ 語ごとの歴史的表記の表(build-dict.cjs, 約130KB)
    context.js           文脈モデルの推論
    context-model.js   ★ その重み(train/winmodel.py export, 約2.8MB)
    sense.js             仮名で書いた語の見分け
    sense-model.json   ★ その表と重みの目録(train/sensemodel.py export, 約0.7MB)
    sense-model.bin    ★ その重み(約7.2MB。設定が入っている時だけ読み込む)
    bert.js              取り込んだ大きいモデルの読み込みと字句の切り分け(docs/models.md「モデルのファイル」)
    bert.wasm            その行列の計算(源は bert.c。約5KB)
    ruby.js              ルビの読みを親文字(漢字)と突き合わせて変換する。昔の本に多い綴りもここ
    ruby-table.js      ★ 漢字の語の歴史的仮名の読みの表(train/rubytable.py, 約1.4MB)
    common-table.js    ★ 昔の本に多い綴りの表(train/common.py, 約10KB)
    lone.js              仮名で書いた漢語のうち、綴りが一つに決まるものの変換
    lone-table.js      ★ その表(train/lone.cjs, 約5,500 語, 約190KB)
    names.js             仮名で書いた名前の変換
    names-table.js     ★ どの漢字で書いても綴りの同じ名前の表(train/names.cjs, 約100KB)
    kata.js              片仮名の変換
    kata-table.js      ★ ヂ・ヅ・ヰ・ヱ で書いた片仮名の語の表(train/katakana.py, 69 語)
    kyuji.js             旧字体への変換
    kyuji-table.js     ★ 旧字体の表(train/kyuji.py js, 約5KB)
    kyuji-model.js     ★ 弁・予・余 の分類器の重み(train/kanjimodel.py export, 約360KB)
    oldwords.js          戦前の表記の語に戻す
    oldwords-table.js  ★ その語の表(train/oldwords.py, 約 360 語)
    hentai.js            変体仮名を使う所を選ぶ
data/wikt.json           dict.js の材料(tools_extract2.py の出力, 約3MB)
data/words-fix.tsv       語の表(train/lexicon.py の出力)に重ねる直し 2,397 件
data/kana-words.jsonl.gz 調整用の作品の漢字の語を仮名書きにした 3 万行と答え(train/eval-kana.cjs の試験)
data/test-words.json     回帰テストの語の一覧。data/test-model.* は大きいモデルの計算の試験用の小さいモデル
docs/                    詳しい説明: engine.md(変換)・models.md(モデル)・extension.md(この文書)・evaluation.md(評価)・development.md(開発)
aozora/                  評価用の並行コーパス(fetch-aozora-pairs.py で取得)

build-dict.cjs           data/wikt.json + IPADIC → src/engine/dict.js(手動の表もここ)
tools_extract2.py        Wiktextract の JSONL → data/wikt.json
test-engine.cjs          回帰テスト(期待値つき)
check-docs.cjs           文書どうしのリンクと、コードの注釈が指す節が、本当にあるかを確かめる(npm test)
eval-aozora.cjs          並行コーパスで誤変換・変換漏れを数える
measure.cjs              精度の数字をまとめて測る(npm run accuracy)
browser-test/            本物の Firefox と Chrome で確かめる(npm run test:browser)。run.py が本体、browsers.py が操作、www/ が試験のページ
convert-file.cjs         プレーンテキストの一括変換
tokenizer.cjs            同梱の kuromoji を Node で読み込む。上のテスト・採点と、build-dict.cjs・train/・luna/ が共用する
luna/                    ノベルゲームの文を変換するサーバーと LunaTranslator のプラグイン(試験中。luna/README.md)
compare-aozora.py        1 作品を URL 2 つから取得して文字一致率を見る簡易版
make-updates.cjs         署名済みの .xpi から updates.json を作る
amo-status.cjs           Mozilla に送った版の状態を見る・署名済みの .xpi を取る
web-ext-config.mjs       npm run lint / build / sign の設定(配布物に入れるファイル)
train/                   モデルと表の作成・採点
  fetch-oldkana.py       青空文庫の旧仮名の作品(著作権切れ)の本文を取得(注記つきの本文も残す)
  aozora.py              青空文庫の本文の読み取り(ルビ・外字の注記・前付け)
  synth.py               旧仮名の本文 → 新仮名の本文と文字ごとの対応。--kana で漢字の語を仮名書きに
  ruby.py, lexicon.py    漢字の語の歴史的仮名の読みの表(本文のルビ・Wiktionary・字音から)
  addengine.cjs          学習例の各行に、規則エンジンの出力と kuromoji のトークンを付ける
  winmodel.py            文脈モデル(PyTorch)
  sensedata.py, sensemodel.py   仮名で書いた語の見分けの学習例とモデル
  sensespots.cjs, sensetune.py  そのモデルの仕上げ(今のウェブの文の割合・大きいモデルの答え・札)
  bigmodel.py, bertexport.py    大きなモデルの学習と、取り込めるファイルへの書き出し
  kyuji.py, kanjimodel.py       旧字体の表と、弁・予・余 の分類器
  rubytable.py, common.py, names.cjs, katakana.py, oldwords.py   表の作成
  hentaigana.py          変体仮名の小さいフォント(src/fonts/)
  rubypairs.py, katapairs.py    採点用の語の組
  eval-*.cjs, hand-*.cjs/.txt   採点(eval = 並行版から作った組、hand = 手作りの文)
```
