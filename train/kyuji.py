#!/usr/bin/env python3
"""kyuji.py — 旧字体への変換(設定で有効にする)の表と、迷う漢字の分類器の学習データを作る。

  python3 train/kyuji.py table OUT.json KYUJI_DIR      # 表を作り、旧字旧仮名の本文(KYUJI_DIR/*.txt)で確かめる
  python3 train/kyuji.py data TABLE.json OUT.jsonl FILE.txt...   # 分類器の学習データ(注記つきの本文 raw-kyuji/ から)
  python3 train/kyuji.py js TABLE.json src/engine/kyuji-table.js  # エンジン用の表

  表の出どころ:
    1. Unicode(Unihan)の kJapaneseNewVariant = 常用漢字表の括弧内の字体(364 字)。
       互換漢字(U+F900–FAFF)でしか表せない旧字体(神・海 など、字形の差が小さいもの)は入れない。
    2. 常用漢字表に無い字のうち、旧字体(正字)のよく知られたもの(EXTRA)。JIS X 0208 に両方ある組は、
       旧字旧仮名の本文で旧字体の方が実際に使われていることを確かめて入れる。
       旧字体が JIS X 0208 に無い組(掴→摑・鴎→鷗 など、83JIS の略字 29 字ほか)は、青空文庫の本文では確かめられない
       ので、表外漢字字体表の印刷標準字体に従う。
  出力: {"one": {新: 旧}, "multi": {新: [旧, …]}, "alias": {旧の異体: 新}, "report": …}
    one   = 1 対 1 で置き換える字。 multi = 旧字体が複数ある字(弁 → 辨・辯・瓣・辮)。
    alias = 表の旧字体ではないが旧字の本文に出る異体(鬪・寳・劒)。学習データを新字体にそろえる時だけ使う。
"""
import collections, glob, json, os, re, sys, zipfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

UNIHAN = os.environ.get("UNIHAN_ZIP", "/usr/share/unicode-data/Unihan.zip")

# 常用漢字表に無い字・表の括弧に無い字体。 新→旧
#  A: 旧字体(印刷標準字体)が JIS X 0208 に無い(83JIS で略字にされた 29 字と、常用漢字表(2010)の許容字体)
EXTRA_A = "唖啞 焔焰 鴎鷗 噛嚙 侠俠 躯軀 鹸鹼 麹麴 屡屢 繍繡 蒋蔣 醤醬 蝉蟬 掻搔 騨驒 箪簞 掴摑 填塡 顛顚 祷禱 涜瀆 嚢囊 溌潑 醗醱 頬頰 麺麵 莱萊 蝋蠟 攅攢 剥剝 倶俱 繋繫 嘘噓 呑吞 屏屛 并幷 痩瘦"
#  B: 両方とも JIS X 0208 にある(本文で確かめる)
EXTRA_B = ("顔顏 飲飮 舎舍 没沒 冊册 舗舖 隷隸 禄祿 晋晉 聡聰 兎兔 穣穰 巌巖 壷壺 竃竈 潅灌 諌諫 頚頸 砿礦 賎賤 涛濤 迩邇 蝿蠅 桧檜 "
           "侭儘 薮藪 篭籠 尭堯 槙槇 遥遙 瑶瑤 祢禰 曽曾 芦蘆 弯彎 鴬鶯 蛎蠣 撹攪 鯵鰺 厩廐 回囘 冒冐 券劵 桝枡 讃讚").split()
# 表の旧字体の異体(本文を新字体にそろえる時だけ)
ALIAS = "鬪闘 寳宝 劒剣 劔剣 鐡鉄 纎繊 噐器 舖舗 冐冒 劵券 柹柿 姊姉 飜翻 幷並 并並 塲場 强強 敎教 眞真 卷巻 內内 兩両 靑青 淸清 黃黄 橫横 步歩 德徳 黑黒 鄕郷 卽即 旣既 槪概 絕絶 說説 稅税 脫脱 銳鋭 戶戸 尙尚 奧奥 奬奨 兪俞 郞郎 狀状 將将 壯壮 莊荘 裝装 寢寝 歸帰 隱隠 穩穏 當当 祕秘 祿禄 敍叙 敘叙 稱称 效効 雙双".split()


# 新字体のまま残す語(語の全体を変えない)。戦前は別の漢字で書いた語(同音の漢字による書きかえ)と、新字体と同じ形の
# 別の字を使う語。旧字旧仮名の本文での数(旧来の表記 : 表どおりに変えた形)を添える。
# 入れるのは、表の字そのものが別の字の代わりをしている語だけ(活発 の 発 は 潑 の代わり。表で 發 にすると、
# 戦前に無い 活發 になる)。代わりの字が表に無い語(満州=滿洲・雑踏=雜沓・包帯=繃帶)は、ほかの字を普通に旧字体にする
# (滿州・雜踏・包帶)。本文で表どおりの形の方が多い語(企画=企畫 12 : 企劃 2、崩壊=崩壞 76 : 崩潰 4)も入れない。
KEEP_WORDS = """
岳飛  人名(中国の人の名は 岳飛 のまま)
岳父  岳父 4 : 嶽父 0
岳人  (人の名にもある)
延欠  あくびの 欠(欠伸 と同じ)。缺 とは別の字
台風  颱風 23 : 臺風 1
天台  天台 44 : 天臺 5
車両  車輛 7 : 車兩 1
区画  區劃 37 : 區畫 4
画期  劃期 15 : 畫期 2
画一  劃一 11 : 畫一 5
画然  劃然 15 : 畫然 0
湾曲  彎曲 18 : 灣曲 3
湾入  彎入
抜粋  拔萃 15 : 拔粹 1
反発  反撥 52 : 反發 0
賛美  讚美・讃美 115 : 贊美 0
賞賛  賞讚・賞讃 50 : 賞贊 5
称賛  稱讚・稱讃 28 : 稱贊 2
礼賛  禮讚・禮讃 15 : 禮贊 1
絶賛  絶讚・絶讃
自賛  自讚・自讃
自画自賛  自畫自讚
賛辞  讚辭・讃辭 15 : 贊辭 1
賛歌  讚歌・讃歌
賛嘆  讚歎・讃嘆
叙情  抒情 45 : 敍情 3
知恵  智慧・智惠 1011 : 知惠 3
総合  綜合 148 : 總合 2
関数  函數 5 : 關數 0
欠伸  欠伸 87 : 缺伸 0
活発  活潑(潑 は JIS X 0208 に無く、本文では数えられない)
発酵  醱酵
乱用  濫用 41 : 亂用 8
乱伐  濫伐 8 : 亂伐 2
乱費  濫費 8 : 亂費 0
乱造  濫造 6 : 亂造 0
乱獲  濫獲
乱発  濫發 2 : 亂發 1
画定  劃定 6 : 畫定 0
漁労  漁撈 2 : 漁勞 0
戦没  戰歿 6 : 戰沒 1
死没  死歿 2 : 死沒 0
台頭  擡頭 13 : 臺頭 0
決壊  決潰 4 : 決壞 0
収集  蒐集 61 : 收集 4
合弁  合辦(合辨とも。辦 は表に無い字なので変えない)
買弁  買辦
欠缺  欠缺(缺缺 は無い)
提灯  提灯 157 作品 : 提燈 42 作品(灯 は 燈 とは別の字として戦前から使われた)
鬼灯  鬼灯 8 作品 : 鬼燈 0
余等  余等 22 作品 : 餘等 1(一人称の 余・予 に付く語)
余輩  余輩 6 作品 : 餘輩 2
予等  予等 6 作品 : 豫等 0
予輩  予輩 5 作品 : 豫輩 0
余市  余市 3 作品 : 餘市 0(地名)
台命  台命 2 作品 : 臺命 0(敬称の 台 は 臺 とは別の字。貴台・台臨・台覧 も同じ)
台臨
貴台
台覧/台  覧 は旧字体にする(台覽)
芸亭  芸(ウン)は 藝 とは別の字(芸亭 うんてい・芸香 うんこう)
芸香
"""
# 「語/字」と書いた行は、語のうちその字だけを変えない。
# 弁ずる・弁じる は、型のはっきりした時だけ kyuji.js が決める(用を弁ずる → 辨 6 : 0、〜を弁ぜず → 辨 13 : 1、
# 弁じ立てる → 辯 6 : 0、〜と弁じる → 辯 4 : 0)。ほかは 辨 27 : 辯 5(〜を弁じ・弁ず)のように割れるので変えない。

# 本文での多い少ないに依らず、辞書と常用漢字表の示す旧字体にする字(0.12.0)。0.11.0 までは、旧字の本文で新字体の形の方が
# 多い字(並 2573 : 竝 522、餅 497 : 餠 47、痴 329 : 癡 51、艶 452 : 艷 93、岳 321 : 嶽 290 など)を表から外していた。
# 時代の刷り方に合わせる方は、設定「昔の本に多い綴りを優先する」の時に使う表 era(下の build)が受け持つ。
# 回(囘)・冒(冐)・券(劵)・桝(枡)・厩(廐) は、今の字の方が正字か、旧字体の定まらない字なので、入れない。
CORRECT = "隷隸 兎兔 砿礦 迩邇 瑶瑤 讃讚".split()

# 旧字体が文脈で決まる字のうち、語で決まるもの(語 → その字の旧字体)。字義による(辨 = わきまへる・処理する、
# 辯 = 述べる、瓣 = 花びら・弁膜・バルブ、辮 = 編む)。旧字旧仮名の本文での数を添える(無いものは本文に例が少ない語)。
# ここに無い語は分類器(train/kanjimodel.py)が文脈から決め、確信が無ければ変えない。弁 だけの語は 瓣 の時だけ変える(kyuji.js)。
# 弁才天 は 辯(才 = 辯才)、弁財天 は 辨(本文で 9:0)。挑発・乱立・乱読 は本文でも 挑發 21・亂立 4・亂讀 1 と書くので KEEP に入れない。
FIX_WORDS = """
辨  弁当 191:1  勘弁 169:5  弁慶 75:1  弁天 62:1  弁財天  弁え 62:0  思弁 28:0  弁償 13:0  弁済  弁別 8:0  腰弁 9:1  駅弁  支弁 3:0
    自弁 2:0  弁理  弁務  弁識  キャラ弁  ロケ弁  のり弁  海苔弁  空弁  お弁  弁まえ
辯  弁証 254:5  弁護 222:0  弁解 187:7  答弁 61:0  雄弁 51:1  通弁 47:0  弁舌 38:1  抗弁 27:1  達弁 20:0  弁明 16:3  詭弁 14:1
    能弁 15:0  弁論 13:1  弁疏 11:2  弁士 12:0  多弁 10:1  陳弁 10:0  弁口 8:0  佞弁 5:0  訥弁 4:0  弁駁 4:1  代弁 3:1  口弁 4:0
    強弁 2:0  駄弁 2:0  快弁 2:0  熱弁  弁説 3:0  弁難  活弁  弁才天 1:0  日弁連  中弁連  智弁  非弁  外弁法
瓣  花弁 38:2  弁膜  単弁 3:0  複弁  重弁  五弁 2:0  合弁花  離弁花  安全弁 3:0  僧帽弁  三尖弁  動脈弁  静脈弁  心臓弁  人工弁
    逆止弁  調節弁  調整弁  制御弁  排気弁  吸気弁  開閉弁  電磁弁  止水弁  給水弁  旗弁  翼弁  竜骨弁  側弁  唇弁  鼻弁  減圧弁  遮断弁
    大動脈弁  肺動脈弁  二尖弁  房室弁  半月弁  生体弁  機械弁  弁置換  弁形成  弁狭窄  弁閉鎖  弁逆流  弁輪  弁尖  弁葉  弁口面積
    弁座  弁体  弁箱  弁棒  仕切弁  玉形弁  蝶形弁  逃し弁  絞り弁  空気弁  排水弁  排泥弁  元弁  止め弁
    蒸気弁  膨張弁  切替弁  切換弁  切り替え弁  切換え弁  切り換え弁  圧力弁  制水弁
辮  弁髪 97:1
"""

# 1 字だけで語になっている時は変えない字(予・余 = 一人称。数詞・接辞の 十余年 は別)
SOLO = "予余"


def fix_words():
    out = {}; cur = None
    for l in FIX_WORDS.strip().split("\n"):
        f = l.split()
        if not l.startswith(" "): cur = f.pop(0)
        for w in f:
            if "弁" in w: out[w] = cur
    return out


def keep_words(): return [l.split()[0] for l in KEEP_WORDS.strip().split("\n")]


def export_js(tab_path, out):
    """表を src/engine/kyuji-table.js へ。"""
    tab = json.load(open(tab_path, encoding="utf-8"))
    one = "".join(n + o for n, o in sorted(tab["one"].items()))
    obj = {"one": one, "multi": {n: "".join(v) for n, v in tab["multi"].items()}, "keep": keep_words(), "fix": fix_words(), "solo": SOLO,
           "era": "".join(n + x for n, x in sorted(tab["era"].items()))}
    with open(out, "w", encoding="utf-8") as f:
        f.write("// kyuji-table.js — 旧字体の表(train/kyuji.py が生成。手で編集しない)\n")
        f.write("//   one: 新字体・旧字体を交互に並べた文字列 / multi: 旧字体が複数ある字 / keep: 新字体のまま残す語\n")
        f.write("//   fix: 語で旧字体の決まるもの(語 → multi の字の旧字体) / solo: 1 字だけの語の時は変えない字\n")
        f.write("//   era: 設定「昔の本に多い綴りを優先する」の時に、one の代はりに使ふ字体(新字体・その字体を交互に)\n")
        f.write('"use strict";\n(globalThis.SK = globalThis.SK || {}).KYUJI = ' + json.dumps(obj, ensure_ascii=False, separators=(",", ":")) + ";\n")
    print(out, os.path.getsize(out), "bytes,", len(tab["one"]), "字")


def compat(c): return 0xF900 <= ord(c) <= 0xFAFF or 0x2F800 <= ord(c) <= 0x2FA1F
def bmp(c): return ord(c) <= 0xFFFF


def unihan():
    z = zipfile.ZipFile(UNIHAN)
    o2n = {}
    for line in z.read("Unihan_Variants.txt").decode("utf-8").split("\n"):
        f = line.split("\t")
        if len(f) == 3 and f[1] == "kJapaneseNewVariant": o2n[chr(int(f[0][2:], 16))] = chr(int(f[2][2:], 16))
    joyo = set()
    for line in z.read("Unihan_OtherMappings.txt").decode("utf-8").split("\n"):
        f = line.split("\t")
        if len(f) == 3 and f[1] == "kJoyoKanji": joyo.add(chr(int(f[0][2:], 16)))
    return o2n, joyo


def build(kyuji_dir):
    o2n, joyo = unihan()
    K = collections.Counter()
    for p in glob.glob(os.path.join(kyuji_dir, "*.txt")): K.update(open(p, encoding="utf-8").read())
    rep = collections.OrderedDict()
    new2old = collections.defaultdict(list)
    skipped = []
    for o, n in o2n.items():
        if compat(o) or not bmp(o): skipped.append(n); continue
        new2old[n].append(o)
    rep["Unihan の組"] = len(o2n)
    rep["互換漢字なので入れない"] = "".join(skipped)
    rep["新字体が常用漢字でない"] = "".join(n for n in new2old if n not in joyo)
    extra = {}
    for pr in EXTRA_A.split():
        n, o = pr[0], pr[1]
        if n in new2old or compat(o) or not bmp(o) or n == o: continue
        extra[n] = o
    rep["追加(JIS X 0208 に旧字体が無い)"] = "".join(extra)
    okB, noB = [], []
    for pr in EXTRA_B:
        n, o = pr[0], pr[1]
        if n == o or n in new2old or n in extra or compat(o) or not bmp(o): continue
        # 旧字の本文で、旧字体の方が十分に多いこと
        if pr in CORRECT or (K[o] >= 20 and K[o] >= 3 * K[n]): extra[n] = o; okB.append(f"{n}→{o}({K[o]}:{K[n]})")
        else: noB.append(f"{n}→{o}({K[o]}:{K[n]})")
    rep["追加(本文で確認)"] = " ".join(okB)
    rep["見送り(本文では旧字体が優勢でない)"] = " ".join(noB)
    one, multi = {}, {}
    for n, olds in new2old.items():
        if len(olds) == 1: one[n] = olds[0]
        else: multi[n] = sorted(olds)
    one.update(extra)
    if "弁" in multi and "辮" not in multi["弁"]: multi["弁"].append("辮")       # 弁髪
    alias = {}
    known_old = set(one.values()) | {o for v in multi.values() for o in v} | set(o2n)
    for pr in ALIAS:
        o, n = pr[0], pr[1]
        if o not in known_old and o != n: alias[o] = n
    for o, n in o2n.items():                                   # 互換漢字の旧字体も、新字体にそろえる時は使う
        if o not in set(one.values()) and not any(o in v for v in multi.values()): alias[o] = n
    # era: 昔の本に多い字体。旧字旧仮名の本文(JIS X 0208 の範囲)で、表と違ふ形が 20 回以上・3 倍以上使われている字(闘 → 鬪、翻 → 飜、並 のまま)
    def jis(c):
        try: return len(c.encode("iso2022_jp")) > 0
        except UnicodeEncodeError: return False
    forms = collections.defaultdict(set)
    for n, o in one.items(): forms[n] |= {n, o}
    for x, n in alias.items():
        if n not in multi: forms[n] |= {n, x}
    era = {"闘": "鬪"}                                      # 表の 鬭 は JIS X 0208 に無いが、鬪(1,112 回)は当時の活字にも普通の形
    for n, f in forms.items():
        now = one.get(n, n)
        if n in era or (not jis(now) and now != n): continue                    # 旧字体が JIS X 0208 に無い字は、本文では比べられない
        x = max(sorted(c for c in f if jis(c)), key=lambda c: K[c])
        if x != now and K[x] >= 20 and K[x] >= 3 * K[now] and not (x == n and now != n and not jis(now)): era[n] = x
    rep["昔の本に多い字体"] = " ".join(f"{n}→{x}({K[x]}:{one.get(n, n)} {K[one.get(n, n)]})" for n, x in era.items())
    # 本文での使われ方(新字体のまま残る割合)
    usage = {}
    for n, o in one.items(): usage[n] = [K[o], K[n]]
    for n, olds in multi.items(): usage[n] = [[K[o] for o in olds], K[n]]
    rep["1 対 1"] = len(one); rep["1 対 多"] = {n: "".join(v) for n, v in multi.items()}
    return {"one": one, "multi": multi, "alias": alias, "era": era, "usage": usage, "report": rep}


def old2new_map(tab):
    """学習データ用: 旧字体(と異体)→ 新字体 の str.translate 用の表。"""
    m = {}
    for n, o in tab["one"].items(): m[ord(o)] = n
    for n, olds in tab["multi"].items():
        for o in olds: m[ord(o)] = n
    for o, n in tab["alias"].items(): m[ord(o)] = n
    return m


def data(tab_path, out_path, files):
    """旧字旧仮名の本文 → {"w": 作品, "m": 新字体・新仮名の行, "o": 元の漢字(同じ長さ。漢字の位置だけ元の字)}。"""
    import aozora, synth
    tab = json.load(open(tab_path, encoding="utf-8"))
    o2n = old2new_map(tab)
    out = open(out_path, "w", encoding="utf-8")
    n = 0
    kan = re.compile("[" + aozora.KANJI + "]")
    for path in files:
        w = os.path.splitext(os.path.basename(path))[0]
        t = aozora.strip_notes(aozora.gaiji(aozora.body(open(path, encoding="utf-8").read())))
        for line in t.split("\n"):
            line, _ = aozora.parse_ruby(line.rstrip())
            if not line.strip() or len(line) > 3000 or not kan.search(line): continue
            orig = synth.expand_odoriji(line)
            new = orig.translate(o2n)
            if len(new) != len(orig): continue
            m, g, info = synth.convert_pieces(new)
            # m の断片ごとに、漢字を順に元の字と対にする
            res = []; pos = 0; ok = True
            for a, inf in zip(m, info):
                src_new = inf[0] if inf else a
                at = new.find(src_new, pos)
                if at < 0: ok = False; break
                src_orig = orig[at:at + len(src_new)]; pos = at + len(src_new)
                ks = [(c, oc) for c, oc in zip(src_new, src_orig) if kan.match(c)]
                piece = []; k = 0
                for c in a:
                    if kan.match(c):
                        if k >= len(ks) or ks[k][0] != c: ok = False; break
                        piece.append(ks[k][1]); k += 1
                    else: piece.append(c)
                if not ok: break
                res.append("".join(piece))
            if not ok: continue
            mm = "".join(m); oo = "".join(res)
            if len(mm) != len(oo) or mm == oo and not any(c in tab["one"] or c in tab["multi"] for c in mm): continue
            out.write(json.dumps({"w": w, "m": mm, "o": oo}, ensure_ascii=False) + "\n"); n += 1
    print(n, "lines")


if __name__ == "__main__":
    if sys.argv[1] == "table":
        tab = build(sys.argv[3])
        json.dump(tab, open(sys.argv[2], "w", encoding="utf-8"), ensure_ascii=False, indent=0)
        for k, v in tab["report"].items(): print(f"{k}: {v}")
    elif sys.argv[1] == "data": data(sys.argv[2], sys.argv[3], sys.argv[4:])
    elif sys.argv[1] == "js": export_js(sys.argv[2], sys.argv[3])
    else: raise SystemExit(__doc__)
