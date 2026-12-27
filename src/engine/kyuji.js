// kyuji.js — 旧字体への変換(設定。書き方の「標準」に入っている)。
//
//   1. 表(kyuji-table.js)にある字は 1 対 1 で置き換える(国→國・学→學・掴→摑)。
//   2. 旧字体が文脈で決まる字(弁 → 辨・辯・瓣・辮、予 → 豫 か 予 のまま …)は、前後 W 字を見る小さな
//      ニューラルネット(kyuji-model.js、train/kanjimodel.py が生成)が決める。確率がしきい値に届かなければ変えない。
//      よく使ふ語は表が決める(表の fix: 弁当→辨當・弁護→辯護・花弁→花瓣)。地名＋弁(関西弁)は 辯。
//      予・余 が 1 字だけで語になつてゐる時(一人称)は変えない(表の solo。数の後ろの 十余年 と、その余・自余 は別)。
//      弁ずる・弁じる は、型のはつきりした時だけ決める(用を弁ずる・〜を弁ぜず → 辨、弁じ立てる・〜と弁じる → 辯)。
//      ほかは旧字体の本文でも 辨 と 辯 に割れるので変えない。
//   3. 戦前は別の漢字で書いた語(台風=颱風・区画=區劃・賛美=讚美)と、新字体と同じ形の別の字の語(欠伸・天台)は
//      語ごと変えない(表の keep)。「語/字」と書いた語は、その字だけ変えない(台覧 → 台覽)。
//   仮名遣いの変換とは独立で、既に歴史的仮名遣いの文にも働く。字数は変わらない。
"use strict";
(function () {
  const SK = (globalThis.SK = globalThis.SK || {});
  let T = null; // 展開した表とモデル
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  function bytes(b64) {
    const bin = atob(b64), a = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    return a;
  }
  function q8(t) {
    const b = bytes(t.d), a = new Float32Array(b.length);
    for (let i = 0; i < b.length; i++) a[i] = (b[i] > 127 ? b[i] - 256 : b[i]) * t.q;
    return a;
  }
  function f32(t) {
    const b = bytes(t.f);
    return new Float32Array(b.buffer, 0, b.length >> 2);
  }

  function init() {
    const src = SK.KYUJI;
    if (!src) return null;
    const one = new Map();
    for (let i = 0; i + 1 < src.one.length; i += 2) one.set(src.one[i], src.one[i + 1]);
    // 昔の本に多い字体(闘 → 鬪、並 はそのまま)。設定「昔の本に多い綴りを優先する」の時に one より先に見る
    const era = new Map();
    for (let i = 0; i + 1 < (src.era || "").length; i += 2) era.set(src.era[i], src.era[i + 1]);
    // keep・fix の語: 先頭の字 → [語, 置き換える字("" = 語ごと変えない)] の一覧(長い語が先)
    const words = new Map();
    const add = (w, to, only) => { if (!words.has(w[0])) words.set(w[0], []); words.get(w[0]).push([w, to, only || ""]); };
    for (const w of src.keep || []) { const k = w.indexOf("/"); if (k < 0) add(w, ""); else add(w.slice(0, k), "", w.slice(k + 1)); }
    for (const w of Object.keys(src.fix || {})) add(w, src.fix[w]);
    for (const l of words.values()) l.sort((a, b) => b[0].length - a[0].length);
    const multi = src.multi || {};
    let model = null;
    const ms = SK.KYUJI_MODEL;
    if (ms) {
      const charId = new Map();
      for (let i = 0; i < ms.chars.length; i++) charId.set(ms.chars.charCodeAt(i), i + 2);
      const nets = ms.nets.map((nt) => ({
        ce: { d: q8(nt.ce), n: nt.ce.s[1] },
        layers: nt.layers.map((l) => ({ w: q8(l.w), b: f32(l.b), nin: l.w.s[0], nout: l.w.s[1] }))
      }));
      model = { W: ms.W, tau: ms.tau, tauOf: ms.tauOf || {}, charId, nets, cls: ms.cls };
      for (const ch of Object.keys(ms.cls)) one.delete(ch);   // モデルが決める字は表から外す
    }
    // モデルの無い時、旧字体が複数ある字は変えない
    for (const ch of Object.keys(multi)) one.delete(ch);
    T = { one, era, words, multi, solo: src.solo || "", model };
    return T;
  }

  // 位置 i の字の、クラスごとの確率(0 = そのまま、k = k 番目の旧字体)
  function classify(text, i, ncls) {
    const M = T.model, W = M.W, NW = 2 * W + 1;
    const out = new Float64Array(ncls + 1);
    for (const N of M.nets) {
      const e = N.ce, l0 = N.layers[0];
      let x = new Float32Array(l0.nout);
      x.set(l0.b);
      for (let k = 0; k < NW; k++) {
        const p = i - W + k;
        if (p < 0 || p >= text.length) continue;
        const id = M.charId.get(text.charCodeAt(p)) || 1, base = id * e.n;
        for (let j = 0; j < e.n; j++) {
          const v = e.d[base + j];
          if (v === 0) continue;
          const wo = (k * e.n + j) * l0.nout;
          for (let o = 0; o < l0.nout; o++) x[o] += v * l0.w[wo + o];
        }
      }
      for (let li = 1; li < N.layers.length; li++) {
        const l = N.layers[li], h = new Float32Array(l.nout);
        h.set(l.b);
        for (let j = 0; j < l.nin; j++) {
          const v = x[j];
          if (v <= 0) continue;                        // ReLU
          const wo = j * l.nout;
          for (let o = 0; o < l.nout; o++) h[o] += v * l.w[wo + o];
        }
        x = h;
      }
      let mx = -Infinity, sum = 0;
      for (let c = 0; c <= ncls; c++) if (x[c] > mx) mx = x[c];
      for (let c = 0; c <= ncls; c++) sum += Math.exp(x[c] - mx);
      for (let c = 0; c <= ncls; c++) out[c] += Math.exp(x[c] - mx) / sum / M.nets.length;
    }
    return out;
  }

  // 中国の簡体字にしか無い字(经・济・这): GB 2312 にあって、cp932・JIS X 0213・Big5 のどれにも無い 2,106 字。
  // 間の字は、そのどれにも(JIS X 0212・KS X 1001 にも)無い時だけ、範囲にまとめてある
  const SIMPLIFIED = /[专业-丝丢两严丧临为丽举义乌乐乔习乡书买亏亚产亩亲亵亿仅仑-仓仪们众伛伞-传伤-伫伲佥侣-侪侬俨-俪俭债倾偻偾偿傥-傩兑兖兰兴兹兽冁冈军农冯冻净凇减凑凤凫凯击凼凿刍刘-创删别-刭刽-剀剂剐剑剧劐劝办务劢动劲劳势勋匦匮华协单卖卟卢卤卫厅历厉压-厍厕厢厣县叁发变叠叹叽吓-吗吡-吣启吲吴呋呐呒呓呖-呜咔咙咛咝咣咴哌响哐-哕哗哙-哝哟唛唠-唤唿啉啧啬-啮啸喷-喹喽喾嗪-嗬嗳-嗵嘞嘣嘤嘭噍噔噜噻噼嚣嚯团园囱围囵图圆圹场块坚-坠垄-垆垒垡垦垧垩垫垭垲垴埘-埚埝埯堑塄塬墒墙墚壶处备够头夹夺奁奂奋奖妆-妈妩-妫姗姹娄-娈娱娲娴婴-婶媪嫒-嫔嫱嬷孙孪实宠审宪宫宽宾对寻导尔尘尜尝尧尴层屉屦屿-岂岖-岜岽岿峁-峄峤-峦崂崃崭崾嵘嵛嵝嵴巅巯币帅师帏帐帜带帧帱帻帼幂庆庐-应庙庞废廪张弪弹强彐归录彻徕忆忧忾态-怆总-怿恳恶恸-恽悫-悯惩-惭惯愤-愦慑憷懑-懔戆戋戏戗战戬户执扩-扬抚抟-报拟拢-择挚-挞挠-挥捞-捣掳掷-掺掼揞揸揽-搅摄-摊撄撵-撸撺擀擞攒敌敛斋斓斩时旷昙显晓-晖暂暧术杀杂权杨杩枞枣-枥枧枨枪-枭柠柽栀栅-栏树样桊桠-桢桤-桦桨桩检-棂椟椠椤椭榄榇-榉槛槟槠樯樱橥橱橹橼檩欢欤歼殇殒殓殚殡毁毂毕毙毡毪毵氇氢氩氲氽汇-汉汤汹沟沣-沩沲泶-泸泺泼-泾浃浆-浔涝-涩渌-渑渔渖溃-溆溻滗滚滟-滩漤潆-潍澜濑濒灏灭灿炀炜炝炼炽烀-烃烛烦-烫热焕焖焘煅煳煺熘爱爷牍牦牵牺犊犏犟犷犸狈狍狞狮-狲猃猎猕猡猸獭玑玛玮-现玺珐珑珲琏琐琼瑷璎瓒甙电畅疃疖疗疟-疡疬-疯疴痈痉痖痨痪痫瘅瘗瘪瘫瘾-癀癍癔癞癣癫皑皱皲盏-监盘眍睁睃睐睑瞒矫矶矾-码砖-砘砚-砜砹砻-砾础硕-硗硷碛碜碱碹磙祯祸秃秆积秽稆稣稳穑穷窍窑窜窝窥窦窭竖竞笃笔笕笺笼笾筚筛筢筻签简箢箦-箩箫篑篓篮篼簖籁籴类籼粜粝粪糁糇紧絷纟-缵罂罗罚罢罱罴羁羟翘耠耢耥耧耱耸聂聋-聍联聩聪肀肃肟肠肷肼-胁胧-胬胶脎-脔脲脶-脸腈腙腚腻-腾膑膪舆舣舭舰舱舻舾艰艳艺节芈芗芜芪苁苄苇-苏苘茏-茕茚荆荚-荡荤-药莜莲-莴莶-莼萘萜萝萤-萨蒇-蒉蒌蒽蓝-蓦蔷-蔺蔼蕲-蕴藓虏虑虽-蚂蚬蛊蛏蛰-蛴蜕-蜗蝇蝈蝰蝽蝾螨蟮衅衔补衬衮袄袅袜袭裆裢-裥褛褴见-觑觞觯誊讠-谶贝-赣赵趋趱趸跃跄跞跷-跹跻踬踯踺蹑蹒蹿躏躜軎车-辚辩-辫边辽达过迈运还这进-迟迳选逊递逦逻遗邓邝邬-邮邹-邻郏-郑郓郦郧郸酝酞酰酱酶酽-酿醌释鉴銮錾鐾钅-镶长门-阚队阵阶际-陉陕陧-险隐难雏雠雳雾霁霭靓靥鞑鞒鞯韦-韬页-颧风-飚飞飨餍饣-馕马-骧骺髅髋髌鬏鬓魇魉鱼-鳢鸟-鹳鹾黉黢黩黪黾鼋-鼍齄齐齑齿-龌龙-龛龟]/;
  // text に簡体字があれば、漢字を変えない所を字ごとの印(1)で返す: 簡体字のある文と、仮名の無い(の だけの)文。無ければ null(ふつう)。
  // 日本語の文に引いた中国語(「中国的经济发展很快」)と、中国語だけの文字列(ウェブ版・ゲーム)のため。日本語の文で当たるのは 1 万文に 1.5〜3 で、ほとんどは中国の名前
  SK.chineseSpans = function (text) {
    if (!SIMPLIFIED.test(text)) return null;
    const skip = new Uint8Array(text.length);
    for (const m of text.matchAll(/[^。！？!?\n]*[。！？!?\n]*/g))
      if (m[0] && (SIMPLIFIED.test(m[0]) || !/[ぁ-ねは-ゖァ-ヺ]/.test(m[0]))) skip.fill(1, m.index, m.index + m[0].length);
    return skip;
  };

  // 表の 1 対 1 の字だけを旧字体にする(oldwords.js が、戻した語を旧字体にするのに使う)
  SK.kyujiOne = function (s, era) {
    if (!T && !init()) return s;
    let out = "";
    for (const ch of s) out += ch === "予" && s.length > 1 ? "豫" : era && T.era.has(ch) ? T.era.get(ch) : T.one.has(ch) ? T.one.get(ch) : ch;
    return out;
  };

  // text を解析した pieces(SK.analyze の結果)の漢字を旧字体にする。era = 昔の本に多い字体を使ふ。skip = 変えない所(SK.chineseSpans)。返り値: 変えた字数。
  // 数+両 が車の数か(戦車5両): 同じ文の少し前に車の語があり、金や力士の数(金百両・馬車代に三両・十両)でも、両親・両側 でもない
  const CAR = /(?:車|車両|車輌|列車|トラック|バス|新幹線|トレーラー|編成)[^。！？!?\n]{0,16}$/, COIN = /金|銀|小判|大判|匁|文|朱|円|賃|代[はがをに金]|値|俸|扶持|借|力士|場所|相撲/;
  function cars(text, a) {
    const m = /[0-9０-９〇一二三四五六七八九十百千数何]+$/.exec(text.slice(Math.max(0, a - 12), a));
    if (!m || m[0] === "十") return false;
    const before = /[^。！？!?\n]*$/.exec(text.slice(Math.max(0, a - 40), a - m[0].length))[0], after = /^[^。！？!?\n]*/.exec(text.slice(a + 1, a + 5))[0];
    return CAR.test(before) && !COIN.test(before.slice(-16) + "|" + after) && !/^(?:親|方|手|側|足|端|面|日|院|国|替|者|輪|脚|腕|名|論|軍|陣|社|家|党|派)/.test(text.slice(a + 1));
  }
  SK.kyujiApply = function (text, pieces, tau, era, skip) {
    if (!T && !init()) return 0;
    const M = T.model;
    const fixedTau = tau > 0;                          // しきい値を指定された時は、どの字にもそれを使う(評価用)
    if (!fixedTau) tau = M ? M.tau : 1;
    // keep・fix の語: トークンの境界から始まり、境界で終わる所だけ(映画|一本 の 画一 は語ではない)
    const bound = new Set([text.length]);
    for (const p of pieces) bound.add(p.start);
    const hold = skip ? skip.slice() : new Uint8Array(text.length);
    const forced = new Map(); // 位置 → 置き換える字(fix の語と、地名＋弁)
    if (T.words.size) {
      for (const p of pieces) {
        for (let i = p.start; i < p.start + p.L; i++) {
          const ws = T.words.get(text[i]);
          if (!ws || hold[i]) continue;
          for (const [w, to, only] of ws) {
            if (!text.startsWith(w, i)) continue;
            // 語がトークンの端にある(台風一過・土地|区画)か、トークンの並びにちょうど重なる(天台|宗 の 天台)
            const end = i + w.length, inside = end <= p.start + p.L;
            if (!(inside ? (i === p.start || end === p.start + p.L) : (bound.has(i) && bound.has(end)))) continue;
            if (!to && only) { for (let j = i; j < end; j++) if (only.includes(text[j])) hold[j] = 1; }
            else if (!to) hold.fill(1, i, end);
            else for (let j = i; j < end; j++) if (own(T.multi, text[j]) && !forced.has(j)) forced.set(j, to);
            break;                                      // 長い語が先(合弁花 は 合弁 より先に見る)
          }
        }
      }
    }
    // 地名＋弁(関西弁・博多弁)は 辯
    for (let k = 1; k < pieces.length; k++) {
      const p = pieces[k], q = pieces[k - 1];
      if (p.L === 1 && text[p.start] === "弁" && p.t.pos_detail_1 === "接尾" && q.t.pos_detail_1 === "固有名詞" && q.t.pos_detail_2 === "地域" &&
          !hold[p.start] && !forced.has(p.start)) forced.set(p.start, "辯");
    }
    // 予: 2 字以上の語の 予(予定・執行猶予・伊予・予々)は 豫。1 字の語でも、すぐ後ろが漢字の名詞・動詞(予|熱)なら分類器に聞く
    //     (文語の 予只今 は一人称)。予熱・西予市・中予地方 は、割れて読まれても 豫。ほかの一人称(予は・予等・予自身)は変えない。旧字旧仮名の本文で 豫+漢字 1,420 : 予+漢字 59(予等・予輩・予自身 など)
    // 余: 数と助数詞の後ろ(六十名余・三時間余)は 餘(本文で 271 : 3)。両: 数の後ろで、編成・連結・目 が続けば 輛
    const ask = new Set();
    for (let k = 0; k < pieces.length; k++) {
      const p = pieces[k], s = p.t.surface_form, a = p.start, q = pieces[k - 1], r = pieces[k + 1], num = (x) => !!x && x.t.pos_detail_1 === "数";
      if (s === "予") {
        if (text[a + 1] === "々" || /^(?:熱(?!心|烈|望|愛)|実管理|実績)/.test(text.slice(a + 1)) || (a > 0 && /[西中]/.test(text[a - 1]) && /^(?:市|町|地方|地域|圏)/.test(text.slice(a + 1)))) forced.set(a, "豫");
        else if (r && !hold[a] && /^[一-鿿]/.test(r.t.surface_form) && /^(名詞|動詞)$/.test(r.t.pos) && !/^(代名詞|副詞可能)$/.test(r.t.pos_detail_1) && !/^(等|輩|自身|自ら|一人)/.test(text.slice(a + 1, a + 3))) ask.add(a);
      } else if (s.includes("予") && !/^予(等|輩)/.test(s)) { for (let j = 0; j < p.L; j++) if (s[j] === "予" && !hold[a + j]) forced.set(a + j, "豫"); }
      else if (s === "余" && q && k > 1 && num(pieces[k - 2]) && q.t.pos === "名詞" && /^(接尾|一般|副詞可能)$/.test(q.t.pos_detail_1)) forced.set(a, "餘");
      else if (s === "両" && num(q) && (/^(編成|連結|増結|目)/.test(text.slice(a + 1, a + 3)) || cars(text, a))) forced.set(a, "輛");
    }
    // 切欠 を きつかけ と読ませる時(切欠で・切欠に)は、欠 を 缺 にしない
    for (const m of text.matchAll(/切欠(?=[でにとを、])/g)) if (!/部|孔|溝|管|パイプ|板|材|加工/.test(text.slice(Math.max(0, m.index - 12), m.index))) hold[m.index + 1] = 1;
    // 弁が立つ は 辯(答弁が立つ とは言はない)
    for (let i = text.indexOf("弁が立"); i >= 0; i = text.indexOf("弁が立", i + 1)) if (bound.has(i) && !hold[i] && !forced.has(i)) forced.set(i, "辯");
    // 反省の弁・就任の弁を語る・弁の立つ人 は 辯(花の弁・安全の弁 は、分類器に任せる)
    for (const m of text.matchAll(/(?:反省|就任|退任|辞任|引退|勝利|敗戦|敗北|受賞|優勝|喜び|感謝|謝罪|お?詫び|お?礼|決意|抱負|釈明|弁明|開会|閉会|出馬|惜別|別れ)の弁(?![当護論償髪膜])|弁(?=の立[つた])/g)) {
      const i = m.index + m[0].length - 1;
      if (bound.has(i) && !hold[i] && !forced.has(i)) forced.set(i, "辯");
    }
    // 弁ずる・弁じる・弁ぜず: 型のはつきりした時だけ決め、ほかは変えない(分類器にも渡さない)
    for (let i = text.indexOf("弁"); i >= 0; i = text.indexOf("弁", i + 1)) {
      const nx = text[i + 1];
      if ((nx !== "じ" && nx !== "ず" && nx !== "ぜ") || hold[i] || forced.has(i)) continue;
      const pv = i > 0 ? text[i - 1] : "";
      if ((pv === "を" && text[i - 2] === "用") || (pv === "を" && nx === "ぜ" && "ずぬざ".includes(text[i + 2] || "x"))) forced.set(i, "辨");
      else if ((nx === "じ" && /^(?:立て|たて)/.test(text.slice(i + 2, i + 4))) || (pv === "と" && text[i - 2] !== "こ" && nx !== "ぜ")) forced.set(i, "辯");
      else hold[i] = 1;
    }
    // その余・其の余・自余・爾余 の 余 は 餘(一人称ではない)
    const yoRest = (i) => text[i] === "余" && i > 0 && ("自爾其".includes(text[i - 1]) || (text[i - 1] === "の" && i > 1 && "そ其".includes(text[i - 2])));
    let changed = 0;
    for (let pi = 0; pi < pieces.length; pi++) {
      const p = pieces[pi];
      let queue = null; // [元の字, 置き換える字 | null]
      for (let i = p.start; i < p.start + p.L; i++) {
        const ch = text[i];
        let to = null;
        if (!hold[i]) {
          if (forced.has(i)) to = forced.get(i);
          else if (era && T.era.has(ch)) to = T.era.get(ch);
          else if (T.one.has(ch)) to = T.one.get(ch);
          else if (M && own(M.cls, ch)) {
            // 1 字だけで語になつてゐる 予・余(一人称)は変えない。数の後ろ(十余年・百余人)だけは分類器が見る
            if (p.L === 1 && T.solo.includes(ch) && !ask.has(i) && !(pi > 0 && pieces[pi - 1].t.pos_detail_1 === "数")) { (queue = queue || []).push([ch, yoRest(i) ? "餘" : null]); continue; }
            const olds = M.cls[ch], pr = classify(text, i, olds.length);
            let best = 1;
            for (let c = 2; c <= olds.length; c++) if (pr[c] > pr[best]) best = c;
            if (pr[best] >= (!fixedTau && own(M.tauOf, ch) ? M.tauOf[ch] : tau)) to = olds[best - 1];
            // 弁 だけの語は、分類器が 瓣(部品・花びら)と見た時だけ。辨・辯 は語の表と地名の規則だけが決める
            if (ch === "弁" && p.L === 1 && to !== "瓣") to = null;
          } else if (!own(T.multi, ch)) continue;      // モデルの無い時の 弁 は、語の表に無ければそのまま
        } else if (!T.one.has(ch) && !(M && own(M.cls, ch)) && !own(T.multi, ch)) continue;
        (queue = queue || []).push([ch, to]);
      }
      if (!queue || !queue.some((q) => q[1])) continue;
      // 仮名遣いの変換は漢字を動かさないので、出力の中の同じ字へ順に当てる
      const c = p.conv.split("");
      let k = 0;
      for (let j = 0; j < c.length && k < queue.length; j++) {
        if (c[j] !== queue[k][0]) continue;
        if (queue[k][1]) { c[j] = queue[k][1]; changed++; }
        k++;
      }
      p.conv = c.join("");
    }
    return changed;
  };
})();
