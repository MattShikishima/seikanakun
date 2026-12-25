# 文脈から決めるモデル

[README](../README.md) の続き。前後の文から綴りを決める二つの小さなニューラルネットと、その学習の仕方、モデルのファイル。

## 文脈モデル

設定「文脈から推定して補ふ」（既定オン。0.8.0）。規則と辞書は「語の正体が分かった時だけ変える」ので、辞書に無い語・kuromoji が砕いた仮名書きの語
（敷石づたい・生い茂る・夜どおし・約束どおり）は変わらずに残る。文脈モデルは、そうして
**エンジンが変えなかった仮名** のうち歴史的仮名の候補がある字（わ い う え お じ ず、お段＋う）について、
前後 10 字と kuromoji の品詞・活用形・語の区切りから、次の 5 つのどれかを選ぶ小さなニューラルネット。

| クラス | その字の変え方（例） |
|---|---|
| そのまま | おいしい・ずっと・えり |
| ハ行（は ひ ふ へ ほ） | どおり→どほり / 生い茂る→生ひ茂る / いいかえる→いひかへる |
| ワ行（ゐ ゑ を） | ここにいる→ここにゐる / こえ→こゑ |
| ぢ・づ | うずくまる→うづくまる |
| あ段＋う（かう・さう・やう） | そのよう→そのやう |

* **確信が高い時だけ変える。** 4 つの網の平均の確率が 0.95 以上の箇所だけ（`context-model.js` の `tau`）。
  長さの変わる語、既に旧仮名の文、ルビの読みには触れない。エンジンが既に変えた字は、平仮名だけの語の中の
  ものだけを見直す（下の「仮名で書いた漢語」）。
* **規則や手動の表で決めた所には触れない**: 打消の ず（出ず を文語の 出づ と読み違えない）、辞書の `SK.KEEP`、
  語句の規則の当たった所、規則が別の語と見たトークン（こうこうと・せいの高い 等）、辞書にある仮名の人名・地名。
* 畳語は前半と後半をそろえる（こわごわ を こはごわ にしない）。
* 学習データは青空文庫の旧仮名の作品 4,263 点（新字旧仮名 2,477・旧字旧仮名 1,786。著作権切れ、
  **検証用の作品の著者は丸ごと除外**、調整用・検証用の作品そのものも除外）。旧仮名の本文を
  国立国語研究所の **旧仮名口語UniDic**（MeCab 辞書）で解析して新仮名の本文を作り、
  「新仮名の字 → 旧仮名の字」の対応 237 万箇所を得た。作った新仮名は、調整用の本物の新仮名版と
  比べて仮名の 0.3% が食い違う程度。意志の よう・ウ音便・あるいは は、規則と同じく「変えない」と教える。
* 重みは約 210 万個（8 ビット量子化、ファイルは 2.8MB）。1 つ目の網が規則の変換にほぼ確実に賛成する字（確率 0.98 以上）では、
  残りの網を計算しない（出力は同じで速い）。

### 仮名で書いた漢語

じしん は 地震 なら ぢしん、自信・自身 なら じしん。こうえん は 公園 こうゑん・講演 かうえん・公演 こうえん。
漢字で書いてあれば辞書で決まるが、仮名で書かれると、どの語かを前後から見分けるしかない。しかも kuromoji は
仮名書きの漢語を助詞や動詞の断片に割るので（せい|かつ・い|ろ）、規則がその断片を変えてしまうことがある（せいかつ → せゐかつ・
いろ → ゐろ）。そのため、0.9.0 から次の 3 つを足してある。

1. **漢字の語を仮名書きにした学習例。** 旧仮名の本文の漢字の語（活用しない語）を 1 行に 1 つだけ現代仮名の
   読みに書き換え、その歴史的仮名を答えにする（55.5 万行、候補 100.6 万字。もとの 237 万字に足す）。
   同じ読みで綴りの割れる語（2,289 通りの読み）は多めに取る。漢字の語の歴史的仮名は UniDic に無いので、
   表を作った（`train/ruby.py`・`train/lexicon.py`、4.5 万語）: Wiktionary に歴史的仮名の明記された語、
   漢字 1 字ずつの字音（Wiktionary の語と、本文のルビ 地震《ぢしん》 から集めて 9 割以上そろったもの）の
   組み合わせ、語のルビ。ルビが新仮名で付いている作品は使わない。Wiktionary の語の 1/5 を隠して確かめると
   98.9% が一致した（残りは Wiktionary 側の誤りが多い）。長さの変わる語（きょう→けふ・がっこう→がくかう）は
   「変えない」と教える。
2. **解析器の区切りに頼らない特徴。** 候補の字のまわりの仮名の並び（前後 2〜5 字）を 6 通りに切り出して
   ハッシュする。語の特徴は 4 → 10 個になった。
3. **規則の変換の見直し。** 平仮名だけのトークンでは、規則が変えた字もモデルが見る。モデルが 0.7 以上の確率で
   「そのまま」と言えば取り消し（`back`。規則とモデルが食い違う時は「迷ったら変えない」に倒すので、低くしてある）、0.95 以上で別の字と言えばそちらにする（`over`）。
   また、近く（同じ仮名の並びで 3 字以内）に確率 0.3 以上で迷っている字がある間は、モデルは何も変えない
   （`unc`。こうじょう の よ だけを直した こうじやう のような半端な語を作らないため）。

これで、仮名書きにした漢字の語のうち、変えた語が正しい割合は 77.5% → 94.3% になった（0.8.0 → 0.9.0）。いまの数は
「[仮名で書いた語](evaluation.md#仮名で書いた語)」。同音の語がある読み（じしん・こうえん）はここでは見分けられず、変えないままにする。
それ用の 2 つ目のモデルが次の節。

### しきい値と学習

しきい値ごとの結果（0.8.0 のモデル。トークン単位。調整用も検証用も学習には使っていない作品）:

| しきい値 | 調整用 適合率 | 調整用 再現率 | 検証用 適合率 | 検証用 再現率 |
|---|---|---|---|---|
| 文脈モデルなし | 97.60% | 92.01% | 98.86% | 94.83% |
| 0.98 | 97.57% | 92.93% | 98.82% | 96.17% |
| **0.95（既定）** | 97.53% | 93.40% | 98.78% | 96.69% |
| 0.90 | 97.49% | 93.74% | 98.75% | 97.00% |
| 0.80 | 97.39% | 94.14% | 98.68% | 97.25% |

しきい値を下げるほど、直る箇所に対して誤変換の増え方が急になるので、0.95 を既定にした。

学習し直した時の記録:

* **0.10.0**: 語の表の、字音が促音になる 240 語（学校 がつかう → がくかう）を直してから学習し直した。いまの重みはこれ。
* **0.11.0**: 規則と食い違う綴りの多い 528 作品を除いて（`--clean`）学習し直したが、調整用で正しいもの +15 に対して誤り +11 だったので
  採らなかった。規則と食い違う「例」だけを除くのはもっと悪い（変えない方の証拠だけが消え、どこでも 向ふ と書くようになる）。

<details>
<summary>学習のやり直し</summary>

PyTorch・fugashi・旧仮名口語UniDic が要る。

```
python3 train/fetch-oldkana.py            # 新字旧仮名の作品 → aozora/txt/      (--kyuji で旧字旧仮名 → txt-kyuji/)
python3 train/synth.py OUT.jsonl txt/*.txt            # 新仮名の行と文字ごとの旧仮名(--kyuji: 漢字を新字体にしてから)
node train/addengine.cjs OUT.jsonl LINES.jsonl        # エンジンの出力とトークンを付ける
node eval-aozora.cjs --lines DEV.jsonl aozora/pairs/dev/*   # 並行コーパスの方も同じ形で書き出す
python3 train/winmodel.py prep all.npz LINES*.jsonl   # 特徴量(語彙は all.vocab.json)
python3 train/winmodel.py prep dev.npz DEV.jsonl --vocab all.vocab.json
# 仮名で書いた漢語の学習例。fetch-oldkana.py が raw/・raw-kyuji/ に残す、ルビつきの本文を使う
python3 train/ruby.py ruby.json --wikt data/wikt.json raw/*.txt --kyuji raw-kyuji/*.txt   # 語ごとのルビと出現数
python3 train/lexicon.py ruby.json words.json --wikt data/wikt.json --cap 20 --amb 600    # 語 → 歴史的仮名(--validate で検証)
python3 train/synth.py --kana words.json KA.jsonl txt/*.txt        # 漢字の語を 1 つ仮名書きにした行(--kyuji も同様)
node train/addengine.cjs KA.jsonl KAL.jsonl
python3 train/winmodel.py prep ka.npz KAL*.jsonl --vocab all.vocab.json
python3 train/synth.py --kana-all words.json DEVKA.jsonl aozora/pairs/dev/*/hist.txt   # 調整用(全部の語を 1 つずつ)
node train/addengine.cjs DEVKA.jsonl DEVKAL.jsonl

python3 train/winmodel.py train all.npz a0.pt --seed 0 --he 8 --hbits 14 --nh 10 --epochs 5 --extra ka.npz   # 種を変えて 4 つ
python3 train/winmodel.py eval a0.pt,a1.pt,a2.pt,a3.pt dev.npz                        # しきい値ごとの成績
python3 train/winmodel.py export a0.pt,a1.pt,a2.pt,a3.pt src/engine/context-model.js --tau 0.95 --over 0.95 --back 0.7 --unc 0.3
node eval-aozora.cjs --model --names aozora/pairs/dev/*       # エンジン＋モデルをトークン単位で採点
node train/eval-kana.cjs DEVKAL.jsonl --model         # 仮名書きにした語の採点
node train/hand-kana.cjs --model -v                   # 手で作った現代文
```

</details>

## 仮名で書いた語の見分け

設定「仮名で書いた語を見分ける」（0.12.0 から既定オン。0.10.0 で足し、0.11.0・0.12.0 で学習し直し）。文脈モデルは字を 1 つずつ見るので、同音の語がある読み（かじ＝火事 くわじ・家事 かじ・舵 かぢ）と、長さの変わる綴り
（きょう→けふ・がっこう→がくかう）は扱えない。それ用の 2 つ目のモデル（`sense.js`）。

* **何を見るか。** 平仮名の並びのうち、語の表（2.1 万の読み・2.3 万の綴り）の読みに一致する所を全部候補にして、
  候補ごとに前後 32 字ずつの文字から「語ではない／表に無い別の語／表の綴りのどれか」を選ぶ。文字の 1〜3 字の並びを
  ハッシュして足し合わせる小さなネットワーク（重み約 700 万個、8 ビットにして 7.2MB。設定が入っている時だけ読み込む）で、解析器の区切りは
  特徴に使わない（仮名で書いた語は区切りが崩れるので）。
* **どう変えるか。** 綴りの変わる選択肢の確率が 0.85 以上なら（0.11.0 までは 0.9）、その綴りにする（長さが変わってもよい）。綴りの変わらない語
  （かじ＝家事）の確率が 0.85 以上なら、規則や文脈モデルがその仮名に付けた変換を取り消す（こうりつ＝公立 の かう。
  仮名だけのトークンに付いた変換で、形式名詞・補助動詞でないものだけ）。候補が重なる時は確率の高い方。
  どれも 0.85 に届かなければ何もしない。ルビの読みには使わない（親文字で決まるので）。
* **歯止め。** 辞書にある助詞・助動詞・接続詞・代名詞などを途中で切る候補、ちょうどその語に当たる候補（副詞は除く。とうとう・さんざん の
  ように別の語のこともある）、辞書の 1 語の一部だけの候補は、採点もしない。規則の確かな所（読んで|いる・その|よう）は取り消さない。
  仮名で書いてあればふつうは別の語の読みや、珍しい語の方を選びやすい読み（いい・もう・どう・ちょうど・いいわけ・うなじ など 90 あまり）は使わない
  （`sense.js` の `OFF`）。漢字の語の途中から始まる候補・途中で終わる候補も使わない（沈|まず → まづ・低|いそう → ゐさう・な|お寺 → なほ。0.12.0）。
  既に歴史的仮名遣いと分かる文には触らない。歯止めを緩めると正しい変換も増えるが、効き目はモデルを替えるのと
  同じくらい大きいので、調整用と今のウェブの文の両方で確かめてから変える。
* **名前と紛れる読み**（0.12.0）。かれん・こうへい・りょう のように、漢字によって綴りの変わる名前は、仮名からは決まらないので変えない（「[名前](engine.md#名前)」と
  同じ方針）。IPADIC の名・姓で綴りの一つに決まらない 886 の読みは、敬称（さん・ちゃん・くん・様・選手 など）の前と、漢字の姓のすぐ後ろでは
  見ない。名前の一部（よう|へいくん）も同じ。綴りの方も、名前にしか無いもの（ゆうじ → ゆうぢ・れいか → れいくわ）は使わない（`sensemodel.py` の `name_guard`、`sense.js` の `nameish`）。
  三重（みへ）・佐伯（さへき）のように、ほぼそれと決まるものは変える。設定「名前も変換する」を切ってあれば、名前にしか無い読み（1,282）はどれも変えない。かりん・あおい は、かりん酒・あおいの紋 のように植物と分かる所だけ。
* **学習例**（4,350 万）。
  * 漢字で書いてある語を仮名の読みに書き換えたもの。本文は、新字新仮名の青空文庫 8,279 作品、ウィキペディア日本語版 8,000 万字
    （記事ごとに先頭 2,500 字まで）、今のウェブの文章 1.4 億字（FineWeb-2。0.11.0 から）。読みは解析器（fugashi＋unidic-lite）が文脈から決める。
    その語だけ・ほかの漢字の語も半分・全部、の 3 通りに書き換える。
  * 旧仮名の 4,260 作品を新仮名に直した文で、もとから仮名で書いてある語に、底本の綴りを答えとして付けたもの（けふ・ぢしん・もう・はい）。
    底本の綴りが辞書と食い違う 5 語（端 はじ・拵え・存知・ゆうべ・いう）は答えを直す（`sensemodel.py` の `FIX`）。
  * **変えてはいけない所の例**（`--hard`。0.11.0 から）: 語の境目をまたいで偶然一致する所と、読みは表の語に当たるが語ではない所を、
    ふつうの文に出る割合で入れる。これが無いと、ふつうの文で珍しい語の方を選びやすい。
  * 調整用・検証用の作品と検証用の著者の作品、確認に使う文は入れていない。

**仕上げ**（0.12.0、`sensetune.py`）。学習例は漢字の語を仮名に書き換えて作るので、今の人が実際に仮名で書く語とは割合が違う（仮名の かじ は、火事より
舵・鍛冶・人の名の方が多い）。それを次の順に直した。

1. **割合**。今のウェブの文でのモデルの確率から、読みごとに実際の割合を見積もり（答えの要らない EM 法。Saerens ら 2002）、偏りの項に 0.7 倍で足す。
2. **学び直し**（2,000 回の更新。CPU で 5 分）。三つの的を一度に見せる:
   * **札 7,825 か所**。今のウェブの文で、小さいモデルと大きいモデルの答えが違う所か、どちらかが迷う所。答えは AI（Claude）が前後を読んで付けた。約 1 割は
     二人に見せ、出力が同じになった割合を確かめて、食い違いは捨てた。前後からは決まらない所（人の名など）は「変えない」として学ばせる。
   * **ウェブの 15.5 万か所**。答えは、小さいモデルと ModernBERT-ja 30M を学習し直したモデル（`bigmodel.py`）の答えの真ん中。
   * **元の学習例 52 万**。答えは 1 のモデルの答えのまま（覚えたことを忘れないため）。

札の半分だけで学び、残りの半分（3,877 か所。難しい所ばかり）で比べた:

| | 正しく変えた | 変えるべきだが変えなかった | 誤って変えた | 語の一部を変えた（828 か所） | 決まらない所を変えた |
|---|---|---|---|---|---|
| 見分けを使わない | 872 | 770 | 36 | 0 | 0 |
| 1 だけ | 1,098 | 500 | 126 | 111 | 134 |
| **1・2 と、0.12.0 の歯止め** | 1,125 | 489 | 72 | 58 | 60 |

（語だけを別のノードにして測ったので、その後、長さの変わる語の分け方を変えた今のエンジンでは、下の段が 1,139・489・58・55・60、上の段が 876・770・32 になる。
つないだ文は同じ。）

配布するモデルは、札を全部使って同じやり方で学んだもの。

**既定をオンにした理由**（0.12.0）。学習に使った文を除いた今のウェブの文 1,130 万字で、この設定で変わる所を全部読んだ。291 か所（設定に
よらない変換は 25 万か所）のうち、正しいもの 254・誤り 18（6.2%）・名前や書き損じで決められないもの 19。誤りは 63 万字に 1 か所ほど。
この誤りのうち 8 か所は、その後の歯止めで直した。学んだ文を除かないと誤りは少なく見える（札の付いた文では 95 か所で 0）ので、測る時は必ず除く。
昔の文章（調整用 95 作品）では、正しいものが 64 増え、誤りが 22 増える（適合率 97.53 → 97.47%、再現率 93.89 → 94.07%）。
代わりに、メモリを約 30MB 多く使い、変換は 3 割ほど遅い（この PC で 1 秒に 7.2 万字 → 5.1 万字）。

**まだできないこと。** じしん（地震／自信）・せいじ（政治）は、向きは合うが確信が 0.85 に届かない文が残る。しきい値を下げると誤りの方が速く増える。
長い語の一部だけが変わることもある（じみょういんとう → ぢみやういんたふ。持明院統は ぢみやうゐんとう）。敬称の無い名前は、ふつうの語と取り違えることがある。
昔の文章での誤りは、音便や方言の形（羽掻いじめ → いぢめ）と、別の語との取り違え（天井あおいで → あふひで）が中心（0.10.0 で読んだ）。

**試して採らなかったもの**（調整用で比べた）: 読みごとに手がかりの重みを持たせる項（`--wbits`。正解は 2% 増えるが誤りが 247 → 523）、
読みごとの偏りを札だけで直すこと（難しい所しか見ていないので、ふつうの文では誤りが増える）、中間層を広げて 3 周学習したもの（`--hid 384 --epochs 3`。しきい値を 0.95 に上げると正解が減る）、綴りごとにしきい値を変えること（答えの付け方の癖を拾うだけだった）。

<details>
<summary>学習のやり直し</summary>

新字新仮名の青空文庫の写し（aozorahack/aozorabunko_text）、ウィキペディアの検索用ダンプ（jawiki_content の JSON）、FineWeb-2 の日本語の
ファイルが要る。学習そのものは CPU だけで 1 時間あまり。

```
python3 train/sensedata.py extract MIRROR/ modern/                    # 新字新仮名・著作権切れの作品
python3 train/sensedata.py wiki jawiki_content.json.bz2 wiki/ 題名…    # 記事ごとに先頭 2,500 字(確認用の記事の題名は除く)
python3 train/sensedata.py web fineweb2-jpn.parquet web/               # 今のウェブの文章(0.11.0)
python3 train/lexicon.py ruby.json words.json --wikt data/wikt.json --cap 20 --amb 600 --fix data/words-fix.tsv
python3 train/sensedata.py build words.json tr.tsv --okuri --neg 1.0 --nper 6 --amb 800 --hard 300 modern/*.txt wiki/*.txt
python3 train/sensedata.py build words.json web.tsv --okuri --amb 800 --hard 1500 web/*.txt
python3 train/sensedata.py natural words.json nat.tsv --kcap 2000 --nper 20 txt/*.txt          # 底本の綴り(旧字体は --kyuji txt-kyuji/*.txt)
python3 train/sensedata.py build words.json dev.tsv --eval aozora/pairs/dev/*/modern.txt       # 調整用
python3 train/sensedata.py natural words.json natdev.tsv --eval aozora/pairs/dev/*/hist.txt
python3 train/sensemodel.py prep train.npz tr.tsv web.tsv nat.tsv natk.tsv --balance
python3 train/sensemodel.py prep dev.npz dev.tsv natdev.tsv --vocab train.vocab.json
python3 train/sensemodel.py train train.npz m.pt --dev dev.npz --epochs 2 --bits 17
python3 train/sensemodel.py export m.pt base --words words.json                                 # → base.json と .bin
# ここから仕上げ(0.12.0)。tune/ に中間の結果を置く
node train/sensespots.cjs all base LINES.txt spots.all                                          # 1 行 1 文の今のウェブの文
python3 train/sensetune.py prior base tune tr.tsv web.tsv nat.tsv natk.tsv -- spots.all         # → tune/prior.json と .bin・real.json・tot.json
python3 train/bigmodel.py vocab TEXT…                                                           # MODELS/30m に ModernBERT-ja 30M を置いておく
python3 train/bigmodel.py prep train.vocab.json tune big/ 2e6 tr.tsv web.tsv nat.tsv natk.tsv
python3 train/bigmodel.py train 30m big/ big.pt                                                 # GPU で
node train/sensespots.cjs spots tune/prior LINES.txt SPOTS.jsonl
python3 train/sensetune.py keys SPOTS.jsonl > keys.tsv && python3 train/bigmodel.py probs big.pt keys.tsv teacher.probs
python3 train/sensetune.py replay m.pt tune tr.tsv web.tsv nat.tsv natk.tsv
python3 train/sensetune.py tune m.pt tune big/used.json teacher.probs LABELS.jsonl final SPOTS.jsonl     # 札は今のウェブの文なので、ここには入れてゐない
node train/names.cjs --ipadic ipadic.json
python3 train/sensemodel.py names tune/final words.json ipadic.json train.vocab.json            # → src/engine/sense-model.json と .bin に写す
node train/hand-kana.cjs --model --sense -v                           # 手で作った現代文
node train/eval-kana.cjs DEVKAL.jsonl --model --names --sense         # 仮名書きにした語
node eval-aozora.cjs --model --names --sense aozora/pairs/dev/*               # 調整用の作品(長さの変わる所は別に数える)
```

</details>

## モデルのファイル

「仮名で書いた語を見分ける」には、同梱の小さいモデルのほかに、大きなモデルを 1 つ足せる（設定画面の「大きいモデルを追加…」。0.12.0 から）。
ファイル（`.skm`）はブラウザの IndexedDB に置くだけで、どこにも送らない。ウェブ版ではまだ使えない。

* **使い方**: 小さいモデルが「語らしい」と見た所のうち、綴りの割れる読みだけを大きいモデルに尋ね、その確率としきい値（ファイルに書いてある）で決める。
  歯止め（`sense.js` の `allow`）は同じものが掛かる。1 か所に約 30 ミリ秒（30M。1 スレッド）かかるので、頁は小さいモデルの結果で先に出し、
  迷った所のある段落だけを少しずつ見直す（`content.js` の `refine`）。計算は 1 か所ごとに区切り、間にほかの頁の変換を通す（`background.js` の
  `answer`）。Firefox は最後の知らせから 30 秒で背景を止めるので、長い塊は 15 秒ほどごとに区切って送り直す。一度計算した所は覚えておく。
* **計算**: `bert.wasm`（5KB。源は `bert.c`）が ModernBERT の順方向を計算する（`manifest.json` の CSP の `wasm-unsafe-eval` は、このため）。重みは行ごとに目盛りを付けた 8 ビット。
  字句の切り分けと読み込みは `bert.js`。ModernBERT-ja 30M を学習し直した試しのモデルで、889 か所の 1 位が PyTorch と 99.6% 同じ
  （違いは 8 ビットに丸めたため。`npm test` の小さな網では、丸めをそろえて差 0.001 以内）。70M・130M・310M も同じ形で書き出せる。
* **形式**: `SEIKANA1`・見出しの長さ・見出し（JSON: 名前・許諾・大きさ・しきい値・読みと綴りの表・配列の目録・SHA-256）・配列。
  SHA-256 は見出しの最後に置き、その 64 字を 0 にしたファイル全体の値（見出しの中の綴りやしきい値が壊れても分かる）。
  詳しくは `train/bertexport.py` の初めに書いた。取り込む時に、大きさ・配列の数・照合の値を確かめ、綴りは仮名だけに限る（`SK.modelCheck`）。

```sh
MODELS=models python3 train/bertexport.py export big.pt MODEL.skm 名前 0.85   # 学習した網(bigmodel.py) → 取り込めるファイル
python3 train/bertexport.py fixture data/test-model.skm data/test-model.json   # 回帰テスト用の小さな網
clang --target=wasm32 -O3 -msimd128 -nostdlib -Wl,--no-entry -Wl,--export-dynamic -Wl,-z,stack-size=65536 \
  -o src/engine/bert.wasm src/engine/bert.c                              # bert.c を直したら
```
