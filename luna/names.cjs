// names.cjs — ゲームごとの名前の一覧にある名前を、文の中から見つける。見つけた所は、ゲームの書いたとおりに残す。
//
//   一覧に入れるのは遊ぶ人で、こちらでは何も推し量らない。ただし しずか・あおい・なお のような名前は、ふつうの語でもある。
//   しずかな夜・あおい空 を名前と見てはいけない(見ると しづかな夜 に直せなくなる)ので、所ごとに見分ける:
//
//   1. そこで語が切れるか(weigh)。思いおり の いおり、ようやく の よう は名前ではない。解析器の格子に「人の名」の節を足し、
//      名前と読む道と、そこをほかの所で切って読む道の費用をくらべる。解析器の辞書には 数・大地 はあっても かず・だいち は
//      無いので、読みからも語を引いて格子に足す(readings)
//   2. 同じ形の語があるか(rivals)。無ければ名前。歴史的仮名遣いで形の変わらない語(光・祈り・勇気)は、名前と見ても結果が
//      同じなので数えない
//   3. ある時は、名前と分かる所だけ: しずかさん・しずかちゃん、名字の後、「しずか！」と呼ぶ所、名札(しずか：…)、
//      その語なら続かない助詞の前(しずかは笑った・あおいを見た。しずかに笑った・あおいが、… はどちらとも言えない)
//
//   どちらとも言えない所は、一覧に無い時と同じに変換する(名前が変わることはあっても、ふつうの語は必ず直る)。
//   その名前を語としては使わないゲームなら、遊ぶ人が「いつも」を選べる(always)。その時は 3 を、しずかな・しずかに のような形だけにする。
//   よう・さえ・なお のような、どの文にも出る語と同じ名前では選べない(common)。
"use strict";

const NAME_ID = 1291, NAME_COST = 8000;        // IPADIC の 名詞,固有名詞,人名,名 の左右の番号と、仮名の名前のふつうの費用
const FORCE = 1e6;
// 名前と読む道が、ほかの読み方よりどれだけ高くてもよいか。95 作に 160 の名前を当てて決めた。端をまたぐ語(向|こう)は、中で切れる
// 読み(かえ|で)よりも本当の語であることが多い。2 字の名前は、語の切れ端と重なりやすい
const ACROSS = (name) => (name.length > 2 ? -1500 : -500), INSIDE = (name) => (name.length > 2 ? -3500 : -1000);
const HIRA = /[ぁ-ゖー]/, KANJI = /[一-鿿々]/;
const HONORIFIC = /^(?:さん|ちゃん|くん|さま|様|たん|氏|嬢|姉さん|兄さん|姉ちゃん|兄ちゃん|お姉ちゃん|お兄ちゃん|お姉さん|お兄さん)$/;
const PERSON = /^(?:君|殿|どの|先輩|先生|せんぱい|せんせい|姉|兄)$/;   // それだけでも人を指す: なお、君は / 廊下をとおる先生
const hira = (s) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

function openNames({ SK, tokenizer }) {
  const known = tokenizer.token_info_dictionary, unknown = tokenizer.unknown_dictionary;
  // [品詞, 細分類 1, 2, 3, …]
  const features = (n) => (n.type === "NAME" ? ",名詞,固有名詞,人名,名" : (n.type === "KNOWN" ? known : unknown).getFeatures(n.name)).split(",").slice(1);
  let index = null, Node = null;

  // 読み → 漢字で書く語([番号, 左, 右, 費用, 見出し])。辞書をひととおり読むので 1〜2 秒かかる。初めて要る時に作る
  function readings() {
    if (index) return index;
    index = new Map();
    const buf = known.pos_buffer.buffer, text = new TextDecoder(), d = known.dictionary;
    for (const ids of Object.values(known.target_map)) for (const id of ids) {
      const at = d.getInt(id + 6);
      let end = at;
      while (buf[end] !== 0 && end < buf.length) end++;
      const f = text.decode(buf.subarray(at, end)).split(","), yomi = f[8];
      if (!yomi || yomi === "*" || yomi.length < 2 || yomi.length > 8 || !KANJI.test(f[0])) continue;
      if (!/^(?:名詞|動詞|形容詞|副詞|連体詞|接続詞|感動詞)$/.test(f[1]) || /^(?:固有名詞|接尾|非自立|数)$/.test(f[2])) continue;
      const k = hira(yomi);
      if (!index.has(k)) index.set(k, []);
      index.get(k).push([id, d.getShort(id), d.getShort(id + 2), d.getShort(id + 4), f[0]]);
    }
    return index;
  }

  // 名前と同じ形の、歴史的仮名遣いで形の変わる語の種類。verbal: 形は変わらなくても、動詞がある(強情をはるような → やうな を妨げる)
  const rivalsOf = new Map(), verbal = new Map();
  function rivals(name) {
    if (rivalsOf.has(name)) return rivalsOf.get(name);
    const kana = hira(name), kinds = new Set(), heads = (readings().get(kana) || []).map((w) => [w[4], known.getFeatures(w[0]).split(",").slice(1)]);
    const kind = ([p, q]) => (p === "名詞" ? (q === "形容動詞語幹" ? "na" : "noun") : p === "形容詞" ? "adj" : p === "動詞" ? "verb" : "adv");
    for (const [h, f] of heads) if (SK.convertRuby(h, kana, tokenizer, false, true, {}) !== kana) kinds.add(kind(f));
    // 仮名だけの見出し(よう・さえ・なお)。短い文で実際に変わる物だけ(りん・かな は変わらない)
    const changes = ["#。", "花#、", "見る#に", "#は"].some((s) => SK.convertRun([s.replace("#", name)], tokenizer, false, true, { model: false, names: false, sense: false })[0].includes(name) === false);
    const seen = new Set(heads.map(([, f]) => kind(f)));
    verbal.set(name, seen.has("verb"));
    for (const { k, v } of tokenizer.viterbi_builder.trie.commonPrefixSearch(name)) if (k === name && changes) for (const id of known.target_map[v]) {
      const f = known.getFeatures(id).split(",").slice(1);
      if (/^(?:助詞|助動詞)$/.test(f[0]) || /^(?:接尾|非自立)$/.test(f[1])) kinds.add("func");
      else if (f[1] !== "固有名詞" && !seen.has(kind(f)) && !(kind(f) === "noun" && seen.has("na"))) kinds.add(kind(f));
    }
    rivalsOf.set(name, kinds);
    return kinds;
  }

  // 「いつも」を選べるか。よう・さえ・なお・こう は、名前でない時の方がずっと多い(選べると、～のような がどれも直らなくなる)
  const common = (name) => rivals(name).has("func") || rivals(name).has("adv");

  // 文 sent(句読点で切った 1 つ)を読む、最も安い道。how: "name" = 名前と読む / "in" = 名前の両端で切れるが、中でも切れる(かえ|で)/
  //   "start"・"end" = 名前の頭・終わりをまたぐ語がある(向|こう → 向こう、しずか|さ → しずかさ)
  function path(sent, at, name, how) {
    const lattice = tokenizer.viterbi_builder.build(sent), cp = [...sent.slice(0, at)].length + 1, len = [...name].length, end = cp + len - 1;
    if (!Node) Node = lattice.nodes_end_at[0][0].constructor;
    const chars = [...sent], words = readings();
    for (let i = Math.max(0, cp - 1 - 6); i < Math.min(chars.length, cp - 1 + len + 3); i++)
      for (let n = 2; n <= 8 && i + n <= chars.length && HIRA.test(chars[i + n - 1]) && HIRA.test(chars[i]); n++) {
        const s = chars.slice(i, i + n).join("");
        for (const [id, l, r, cost] of words.get(s) || []) lattice.append(new Node(id, cost, i + 1, n, "KNOWN", l, r, s));
      }
    if (how === "name") lattice.append(new Node(-1, NAME_COST, cp, len, "NAME", NAME_ID, NAME_ID, name));
    let forced = 0;
    lattice.nodes_end_at.forEach((nodes, e) => {
      if (!nodes || e === 0 || nodes[0].type === "EOS") return;
      lattice.nodes_end_at[e] = nodes.filter((n) => {
        const a = n.start_pos, start = a < cp && e >= cp, stop = a <= end && e > end;
        if (how === "name" ? n.type === "NAME" : how === "start" ? start : how === "end" ? stop : false) { n.cost -= FORCE; forced = FORCE; return true; }
        if (a === cp && e === end) return false;
        return how !== "in" || !(start || stop);
      });
      if (!lattice.nodes_end_at[e].length) delete lattice.nodes_end_at[e];
    });
    if (how !== "in" && !forced) return { cost: Infinity, best: [] };
    const best = tokenizer.viterbi_searcher.search(lattice), eos = lattice.nodes_end_at[lattice.nodes_end_at.length - 1][0];
    return { cost: best.length && eos.shortest_cost < 1e6 ? eos.shortest_cost + forced : Infinity, best };
  }

  // 名前と読む方がどれだけ安いか(across: 端をまたぐ語とくらべて、inside: 中で切れる読みとくらべて)と、名前と読んだ時の前後の語
  function weigh(sent, at, name) {
    const b = path(sent, at, name, "name"), i = b.best.findIndex((n) => n.type === "NAME");
    if (i < 0) return { across: -Infinity, inside: -Infinity };
    const less = (...how) => Math.min(1e5, ...how.map((h) => path(sent, at, name, h).cost - b.cost));
    return { across: less("start", "end"), inside: less("in"), before: b.best[i - 1] || null, after: b.best[i + 1] || null };
  }

  // 1 つの所が名前か。text は制御記号などを除いてつないだ文
  function isName(text, at, { name, always }) {
    const end = at + name.length, left = text.slice(0, at), right = text.slice(end);
    if (!left.trim() && !right.trim()) return true;                                // 名前だけの行(名前の欄)
    if (/(?:^|\n)[#＃]?$/.test(left) && /^[ 　]*[：:]/.test(right)) return true;   // 名札
    if (/(?:^|[「『（(\n])(?:(?:おい|おーい|ねえ|ねぇ|なあ|なぁ|よう)[、…っ 　]*)?$/.test(left)   // 呼ぶ所
      && /^(?:っ|ッ|ー|〜|～|ぁ|ぃ|ぅ|ぇ|ぉ)*[…‥]*[！!][！!？?…‥]*(?:$|[」』）)\n])/.test(right)) return true;
    let from = at, to = end;
    while (from > 0 && !/[、。\n]/.test(text[from - 1])) from--;
    while (to < text.length && !/[、。\n]/.test(text[to])) to++;
    if (to < text.length && text[to] !== "\n") to++;
    const { across, inside, before, after } = weigh(text.slice(from, to), at - from, name);
    if (across < ACROSS(name) || inside < INSIDE(name)) return false;
    if (before && before.type === "UNKNOWN" && KANJI.test(before.surface_form)) return false;   // 絡|いつき
    const kinds = rivals(name);
    if (verbal.get(name) && (/^(?:よう|とき|時|こと|事|もの|物|ところ|所|ため|ん[だで]|の[はがをにも])/.test(right) || /[をがに]$/.test(left) && !/^(?:さん|ちゃん|くん|さま|様|は|が|を|に|と|の)/.test(right))) return false;
    if (!kinds.size) return true;
    if (after && !kinds.has("func") && HONORIFIC.test(after.surface_form)) return true;
    if (after && !kinds.has("func") && !kinds.has("adv") && PERSON.test(after.surface_form) && (!before || /^[はもの「『（]$/.test(before.surface_form))) return true;
    // 名字の後。沢山まいて・天井あおいで・見世さえ のように、名字にもなる語があるので、後ろも見る
    if (before && features(before)[3] === "姓" && /^[一-鿿々]{2,}$/.test(before.surface_form) && !kinds.has("func") && /^(?:は|が[一-鿿々]|を|と[一-鿿々])/.test(right)) return true;
    if (always && !common(name)) return !(kinds.has("na") && /^(?:な|に|だ|で)/.test(right)) && !(kinds.has("adj") && (/^[一-鿿々ァ-ヺ]/.test(right) || /^(?:の(?![一-鿿々])|です|が、|けど|から|し、)/.test(right)));
    return [...kinds].every((k) => (NOT_WORD[k] || /(?!)/).test(right)) && text.split(name).length === 2;
  }

  // names: [{ name, always }] → 名前と見た所 [{ at, name, cut }](前から順、重ならない)。
  // cut: 何もしなくても、解析器がちょうどそこを 1 つの語に切る
  function find(text, names) {
    const list = names.filter((n) => n.name && text.includes(n.name)).sort((a, b) => b.name.length - a.name.length), out = [];
    for (let i = 0; i < text.length && list.length; i++) {
      const n = list.find((x) => text.startsWith(x.name, i) && isName(text, i, x));
      if (n) { out.push({ at: i, name: n.name, cut: false }); i += n.name.length - 1; }
    }
    if (out.length) {
      let pos = 0;
      for (const t of tokenizer.tokenize(text)) {
        for (const f of out) if (f.at === pos && t.surface_form === f.name) f.cut = true;
        pos += t.surface_form.length;
      }
    }
    return out;
  }

  // 頁で見せる: その名前と同じ形の、形の変わる語(静か・青い)
  function words(name) {
    const kinds = rivals(name), kana = hira(name);
    if (!kinds.size) return [];
    const heads = [...new Set((readings().get(kana) || []).map((w) => w[4]))].filter((h) => SK.convertRuby(h, kana, tokenizer, false, true, {}) !== kana);
    return heads.length ? heads.slice(0, 3) : [name];
  }

  return { find, weigh, rivals, words, common, prepare: () => void readings() };
}

// その種類の語の後ろには来ない続き。静かがいい・青いの？・青いに違いない・叶えはしない・叶えに行く は語のこともあるので入れない
const NOT_WORD = {
  na: /^(?:は(?![…]*$)|を|へ(?!ん)|が(?!いい|良い|よい|よか|良か|いち|一番|好き|すき|ほしい|欲しい|何より)[一-鿿々])/,
  adj: /^(?:は(?!ず)|を|へ(?!ん)|の[一-鿿々](?<!方)|に(?=[一-鿿々])(?!違|決|相違|越|限|過))/,
  verb: /^(?:を|へ(?!ん)|が[一-鿿々]|の[一-鿿々])/,
  adv: /^(?:は|を|へ(?!ん)|が[一-鿿々])/
};

module.exports = { openNames };
