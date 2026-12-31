#!/usr/bin/env python3
"""oldwords.py — 戦前の表記の語の表(src/engine/oldwords-table.js)を作る。設定「戦後に書き換へた語を元に戻す」が使う。

  python3 train/oldwords.py ruby KAIKKI_JA.jsonl.gz RUBY_WORDS.json
      Wiktionary(kaikki.org の日本語の抽出)から、漢字だけの語(2〜4 字)の 1 字ずつの読みを取り出す。
  python3 train/oldwords.py build KAKIKAE.json KYUJI_TABLE.json JOYO.json RUBY_WORDS.json OLD_DIR WIKI_DIR OUT.js [--report FILE]

    KAKIKAE.json     [[戦前の表記, 現代の表記, …], …]。国語審議会「同音の漢字による書きかえ」(1956)の語
                     (ウィキペディア日本語版の同名の記事に載っている 126 組)
    KYUJI_TABLE.json train/kyuji.py table の出力(本文の旧字体を新字体にそろえるのに使う)
    JOYO.json        {字: [追加年, 削除年]}。常用漢字表の字と、表に入った年(ウィキペディア「常用漢字一覧」)
    RUBY_WORDS.json  {語: {"r": [[1 字ずつの読み, …], …], "n": 固有名詞だけなら 1}}(英語版 Wiktionary の見出し語のルビ)
    OLD_DIR          旧字旧仮名の作品(fetch-oldkana.py の txt-kyuji/)
    WIKI_DIR         現代の文章(sensedata.py wiki の出力)

  表は 2 つ:
    kaki  書きかえ。現代の表記 \\t 戦前の表記(区画 → 区劃、連絡 → 聯絡、総合 → 綜合)。
          1956 年の報告の語と、その字の対応(聯 → 連 など)を旧字旧仮名の作品のほかの語に当てはめたもの。
          どちらも、旧字旧仮名の作品で戦前の表記が 5 回以上あり、現代の表記の 4 倍以上使われている語だけ。
          (連絡 聯絡 86 : 連絡 30、注文 註文 86 : 注文 84 のように、戦前から今の字でも書いた語は入らない)
          当てはめた語は、固有名詞でなく(広之 を 弘之 にしない)、現代の文章に 10 回以上出るものに限る。
    maze  交ぜ書き。交ぜ書き \\t 漢字の語(改ざん → 改竄、破たん → 破綻、ら致 → 拉致)。
          辞書の語(固有名詞を除く)のうち、1981 年の常用漢字表に無い字を音読みの仮名に置き換えた形が、現代の文章に
          5 回以上出て、漢字の形もその 5 分の 1 以上出るもの。同じ形になる語が 2 つ以上あるものは入れない。
          仮名が 1 字だけの形(ら致・だ捕・家と)は、助詞などと紛れるので MAZE_OK に挙げたものだけ。
"""
import collections, json, os, re, subprocess, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

KANJI = "一-鿿㐀-䶿々"
RUN = re.compile(f"[{KANJI}]+")
ALLK = re.compile(f"^[{KANJI}]+$")

# 1956 年の報告にあるが KAKIKAE.json(ウィキペディアの記事の抜粋)に無い語。train/kyuji.py の KEEP_WORDS と同じもの。
EXTRA = ("颱風→台風 劃期→画期 劃一→画一 劃然→画然 劃定→画定 彎入→湾入 反撥→反発 挑撥→挑発 讃美→賛美 讚美→賛美 賞讃→賞賛 賞讚→賞賛 "
         "称讃→称賛 称讚→称賛 礼讃→礼賛 礼讚→礼賛 絶讃→絶賛 自讃→自賛 讃歌→賛歌 讃嘆→賛嘆 讃辞→賛辞 讚辞→賛辞 函数→関数 "
         "濫用→乱用 濫伐→乱伐 濫費→乱費 濫造→乱造 濫獲→乱獲 濫発→乱発 濫読→乱読 濫立→乱立 死歿→死没 擡頭→台頭 智恵→知恵 "
         "車輌→車両 醱酵→発酵 活溌→活発").split()


# 仮名が 1 字だけの交ぜ書きのうち、現代の文章での使われ方を読んで確かめたもの / 読んで外したもの
MAZE_OK = set("ふ頭 ろ過 し尿 警ら".split())           # 試した残り: と博・し好・は虫 は誤りばかり(…と博物館・…し好評・…は虫プロ)、
                                                      # ら致・だ捕・ち密・き裂・う回・と殺・ほ乳 は実行時の条件では 1 つも置き換わらない
MAZE_NG = set("かい日 被ばく 化のう 大そう".split())   # 暖かい日・被爆 とも書く語・高層化のうえ・大そうじ


# 字の対応を当てはめて見つけた語のうち、読んで外したもの(先廻り・後廻し の一部で、語ではない。中心後回 を変えてしまう)
KAKI_NG = set("先回 後回".split())


# 0.12.0 で足した語。HAND は上と同じ試験(5 回以上・4 倍以上)を通ったものだけが表に入る。字の対応はほかの語へ広げない。
# REPORT は、1956 年の報告の語(とその字の対応: 篇 → 編、聯 → 連、歿 → 没、稀 → 希、附 → 付、註 → 注 など)で、数は少ないが、
# 旧字旧仮名の作品に今の表記が 1 度も無いもの。
HAND = ("附属→付属 附近→付近 寄附→寄付 附録→付録 附加→付加 附着→付着 附随→付随 附帯→付帯 附言→付言 附記→付記 送附→送付 附会→付会 附和雷同→付和雷同 "
        "番附→番付 恰好→格好 諷刺→風刺 気焰→気炎 臆測→憶測 臆説→憶説 激昂→激高 才智→才知 機智→機知 理智→理知 理智的→理知的 磨滅→摩滅 重態→重体 "
        "混淆→混交 讃嘆→賛嘆 波瀾→波乱 腐爛→腐乱 装幀→装丁 断乎→断固 湮滅→隠滅 燻製→薫製 醵金→拠金 下剋上→下克上 短篇集→短編集 短篇小説→短編小説 "
        "欧洲→欧州 満洲→満州 濠洲→豪州 中洲→中州 戦歿→戦没 "
        # 戦前に無かつた書きかえを残さないやうに足したもの(同じ試験)
        "詩篇→詩編 聯合軍→連合軍 聯立内閣→連立内閣 臆病→憶病 恢復→回復 遵守→順守 遵奉→順奉 溜飲→留飲 饗応→供応 兇賊→凶賊 防遏→防圧 輿論→世論 事蹟→事跡 "
        "安坐→安座 沮喪→阻喪 落伍→落後 稀覯→希覯 稀に→希に 五大洲→五大州 奥附→奥付 昏迷→混迷 渾然→混然 毀損→棄損 臆断→憶断 旱天→干天 頓智→頓知 狡智→狡知 "
        "奸智→奸知 智謀→知謀 智勇→知勇 慾張→欲張 廻船→回船 開鑿→開削 絃歌→弦歌 三絃→三弦 蜚語→飛語 符牒→符丁 徽章→記章 畸形→奇形 気魄→気迫 "
        # 0.14.0(同じ試験。旧来の表記 : 今の表記 = 50:4、33:1、35:1、10:0、35:1、22:0、26:3、11:0、8:2、5:0、10:1、82:10)
        "膨脹→膨張 肩胛骨→肩甲骨 肩胛→肩甲 覆刻→復刻 脈搏→脈拍 白堊→白亜 拇指→母指 禁錮→禁固 濫伐→乱伐 低徊→低回 薄倖→薄幸 胡坐→胡座").split()
REPORT = ("絶讃→絶賛 決潰→決壊 醵出→拠出 合辦→合弁 買辦→買弁 中篇集→中編集 合瓣花→合弁花 "
          "歿年→没年 生歿→生没 特輯→特集 銓衡→選考 停年→定年 前篇→前編 後篇→後編 続篇→続編 中篇→中編 番外篇→番外編 掌篇→掌編 予告篇→予告編 完結篇→完結編 "
          "聯合国→連合国 聯合艦隊→連合艦隊 国際聯合→国際連合 遵法→順法 煽情→扇情 乾溜→乾留 兇漢→凶漢 兇弾→凶弾 元兇→元凶 熔接→溶接 熔鉱炉→溶鉱炉 "
          "侵蝕→侵食 浸蝕→浸食 抛物線→放物線 坐礁→座礁 坐像→座像 坐骨→座骨 頽勢→退勢 潰走→壊走 鋪装→舗装 煉炭→練炭 煉乳→練乳 稀釈→希釈 稀硫酸→希硫酸 "
          "稀塩酸→希塩酸 稀少→希少 稀元素→希元素 古稀→古希 三角洲→三角州 砂洲→砂州 附図→付図 附設→付設 附箋→付箋 附託→付託 附注→付注 還附→還付 添附→添付 "
          "按分→案分 旱害→干害 義捐→義援 義捐金→義援金 脚註→脚注 傍註→傍注 校註→校注 補註→補注 廻覧→回覧 廻漕→回漕 弘報→広報 慰藉料→慰謝料 掘鑿→掘削 "
          "鑿岩→削岩 撒水→散水 棲息→生息 磨耗→摩耗 抽籤→抽選 熄滅→息滅 終熄→終息 戦々兢々→戦々恐々 耕耘→耕運 繋留→係留 繋船→係船 管絃楽→管弦楽 "
          "絃楽→弦楽 漁撈→漁労 昂騰→高騰 意気軒昂→意気軒高 剿滅→掃滅 陞叙→昇叙 "
          # 0.14.0
          "濫獲→乱獲 死歿→死没 国史蹟→国史跡 白堊紀→白亜紀 総集篇→総集編 濫発→乱発 自讃→自賛 自画自讃→自画自賛 坐禅→座禅 綜研→総研 特装車輛→特装車両 讃課→賛課 濫読→乱読").split()
# 今の表記が本文に少しあるが、例を読んで、別の語・書名・後の注だと確かめたもの: 合弁(漢文の引用)・定年(泰定年間・既定年限)・
# 生没(…先生没して)・古希(古希臘)・続編(漢籍の書名)・生息(人が世に生きる意味。動物の 棲息 とは別)・国際連合(戦後の注)。
# 前編・後編・中編・脚注・元凶 は、今の表記も 1〜2 回あるが、同じ字の語(全編・続編・傍注・凶器)にそろへる。
# 乱読(濫読 0 : 乱読 1)・乱発(濫発 2 : 乱発 1)・自賛(自讃 7 : 自賛 5)・座禅(坐禅 19 : 座禅 5。座る は 坐る にするので、語の中で字が混じる)は、
# 数では足りないが、引いた国語辞典の 6 冊すべてに戦前の形があるので入れる。画一(劃一 11 : 画一 5)は、2 冊に 劃一 が無いので入れない。
# 侵攻 は入れない(6 冊とも 侵寇 とは別の見出し)。総研 は 総合研究所(綜合研究所)の略。
READ = set("合弁 定年 生没 古希 続編 生息 国際連合 前編 後編 中編 脚注 元凶 乱発 自賛 自画自賛 座禅 乱読".split())
# 戦前にも普通にあつた表記は変へない: 注釈(32 回)・無知・了解・障害・死体・放棄・膨大な・没後・病没・貯留・昇進・衰退 など。
# この形の中の語(広範 → 広汎)は変えない。愚連隊(連隊 → 聯隊)・安座真(沖縄の地名。安座 → 安坐)・疎水性(水をはじく。水路の 疎水 は 疏水)・
# 原状回復(法律の語。4 冊で別の見出し。病気や元気の 回復 は 恢復)
KEEP = "広範囲 古希臘 愚連隊 安座真 疎水性 疎水基 疎水的 疎水化 疎水コロイド 疎水効果 疎水結合 疎水相互作用 原状回復".split()
MAZE_HAND = "払しょく→払拭 黙とう→黙禱 胆のう→胆囊 干ばつ→旱魃 でん粉→澱粉 富くじ→富籤 沈うつ→沈鬱 たんぱく質→蛋白質 発しん→発疹 収れん→収斂".split()


def variants(old):
    """火焰（焔）→ [火焰, 火焔] / 伎倆（技倆）→ [伎倆, 技倆]"""
    m = re.match(r"^(.*?)（(.+?)）(.*)$", old)
    if not m: return [old]
    a, p, b = m.groups()
    if len(p) == 1: return [a + b, a[:-1] + p + b]
    return [a + b, p]


def grep_counts(words, files):
    """現代の文章での回数(grep -F。重なった語は長い方だけ数えるので、目安)。"""
    if not words: return collections.Counter()
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".txt", delete=False) as f:
        f.write("\n".join(sorted(words)) + "\n"); name = f.name
    if not files: sys.exit("現代の文章(WIKI_DIR の *.txt)が無い")      # ファイル名の無い grep は標準入力を待ち続ける
    try:
        ps = [subprocess.Popen(["grep", "-o", "-h", "-F", "-f", name] + files[i::6], stdout=subprocess.PIPE, text=True, encoding="utf-8") for i in range(6) if files[i::6]]
        res = collections.Counter()
        for p in ps: res.update(p.communicate()[0].split("\n"))
    finally:
        os.unlink(name)
    return res


def ruby_words(src, out):
    import gzip
    K = re.compile(f"^[{KANJI}]{{2,4}}$"); res = {}
    with gzip.open(src, "rt", encoding="utf-8") as f:
        for line in f:
            d = json.loads(line); w = d.get("word", "")
            if not K.match(w): continue
            e = res.setdefault(w, {"r": set(), "n": 1})
            if d.get("pos") != "name": e["n"] = 0
            for fm in d.get("forms") or []:
                rb = fm.get("ruby")
                if rb and all(len(b) == 1 for b, r in rb) and "".join(b for b, r in rb) == w: e["r"].add(tuple(r for b, r in rb))
    json.dump({w: {"r": sorted(e["r"]), "n": e["n"]} for w, e in res.items()}, open(out, "w", encoding="utf-8"), ensure_ascii=False)
    print(f"語 {len(res)}、1 字ずつの読みのある語 {sum(1 for e in res.values() if e['r'])}")


def main():
    if sys.argv[1] == "ruby": return ruby_words(sys.argv[2], sys.argv[3])
    args = sys.argv[2:]; report = None
    if "--report" in args: i = args.index("--report"); report = open(args[i + 1], "w", encoding="utf-8"); del args[i:i + 2]
    rows_p, tab_p, joyo_p, ruby_p, old_dir, wiki_dir, out = args
    log = (lambda *a: print(*a, file=report)) if report else (lambda *a: None)
    tab = json.load(open(tab_p, encoding="utf-8"))
    o2n = {o: n for n, o in tab["one"].items()}
    for n, olds in tab["multi"].items():
        for o in olds: o2n[o] = n
    o2n.update(tab.get("alias", {}))
    o2n["讚"] = "讃"                                        # 表には無い組だが、同じ字として数える(讃美・讚美)
    TR = str.maketrans(o2n)
    norm = lambda s: s.translate(TR)
    joyo = json.load(open(joyo_p, encoding="utf-8"))
    joyo81 = {c for c, (add, rem) in joyo.items() if add != "2010"}            # 1981 年の表(と 2010 年に外れた 5 字)
    ruby = json.load(open(ruby_p, encoding="utf-8"))
    wiki = sorted(os.path.join(wiki_dir, f) for f in os.listdir(wiki_dir) if f.endswith(".txt"))

    # ---- 旧字旧仮名の作品の漢字の並び(2〜3 字)を、新字体にそろえて数える
    G = collections.Counter()
    PH = collections.defaultdict(collections.Counter)       # 手で足した語 → {作品: 回数}
    hand = {norm(x) for e in HAND + REPORT for x in e.split("→")}
    for fn in sorted(os.listdir(old_dir)):
        if not fn.endswith(".txt"): continue
        body = norm(open(os.path.join(old_dir, fn), encoding="utf-8").read())
        for w in hand:
            if w in body: PH[w][fn] = body.count(w)
        for run in RUN.findall(body):
            for n in (2, 3):
                for i in range(len(run) - n + 1): G[run[i:i + n]] += 1

    # ---- 書きかえ
    pairs = collections.defaultdict(set)                    # 現代の表記 → {戦前の表記}
    cmap = set()                                            # 字の対応 (戦前の字, 現代の字)
    derived = set()                                         # 字の対応を当てはめて見つけた語
    for row in json.load(open(rows_p, encoding="utf-8")):
        new = re.sub(r"\[\[|\]\]", "", row[1])
        for old in variants(row[0]):
            if len(old) == 1 and len(new) == 1: cmap.add((old, new)); continue
            pairs[new].add(old)
    for e in EXTRA:
        old, new = e.split("→"); pairs[new].add(old)
    for new, olds in pairs.items():
        for old in olds:
            if len(old) != len(new): continue
            d = [(a, b) for a, b in zip(old, new) if a != b]
            if len(d) == 1: cmap.add(d[0])
    # 字の対応をほかの語へ: 戦前の字を含む並びで、今の字に直した形が辞書の語であるもの
    for oc, nc in sorted(cmap):
        ocn = norm(oc)
        for g, n in G.items():
            if ocn not in g or n < 5: continue
            new = g.replace(ocn, nc)
            if new in ruby and not ruby[new]["n"] and new != g: derived.add(new); pairs[new].add(g)
    spell = grep_counts({o for olds in pairs.values() for o in olds} | {norm(o) for olds in pairs.values() for o in olds} | derived, wiki)
    kaki = {}
    for new, olds in sorted(pairs.items()):
        if len(new) < 2 or not ALLK.match(new): continue
        cn = G[norm(new)]
        olds = sorted(olds)                                  # 数が同じ時に、集合の順(実行ごとに変わる)で決まらないやうに
        best = max(olds, key=lambda o: (G[norm(o)], spell[o]))
        co = G[norm(best)]
        if norm(best) == norm(new): continue
        ok = co >= 5 and co >= 4 * cn and not (new in derived and spell[new] < 10) and new not in KAKI_NG
        log(f"書きかえ\t{'○' if ok else '×'}\t{new}\t{best}\t戦前の表記 {co} : 現代の表記 {cn}" + (f"\tほかの表記 {' '.join(f'{o} {G[norm(o)]}' for o in sorted(olds) if o != best)}" if len(olds) > 1 else ""))
        if not ok: continue
        # 出力の字: 同じ語の異体(顚倒・顛倒)は、現代の文章で多い方。旧字体の設定がある時は実行時に旧字体にする
        same = [o for o in olds if norm(o) == norm(best)]
        kaki[new] = max(same, key=lambda o: (spell[o], o == best))

    # ---- 交ぜ書き
    forms = collections.defaultdict(set)                     # 交ぜ書き → {漢字の語}
    import lexicon
    on = lexicon.unihan_on()
    for w, e in ruby.items():
        readings = e["r"]
        if e["n"] or not ALLK.match(w) or not 2 <= len(w) <= 4: continue
        hy = [i for i, c in enumerate(w) if c not in joyo81 and c != "々"]
        if not hy or len(hy) == len(w): continue
        for rs in readings:
            if len(rs) != len(w) or not all(re.fullmatch("[ぁ-ゖー]+", r) for r in rs): continue
            if not all(rs[i] in on.get(w[i], ()) or rs[i].replace("っ", "つ") in on.get(w[i], ()) or rs[i].replace("っ", "く") in on.get(w[i], ()) for i in hy): continue   # 音読みの語だけ
            forms["".join(rs[i] if i in hy else c for i, c in enumerate(w))].add(w)
    cnt = grep_counts(set(forms), wiki)
    kcnt = grep_counts({w for ws in forms.values() for w in ws}, wiki)
    maze = {}
    for f, ws in sorted(forms.items(), key=lambda x: -cnt[x[0]]):
        if cnt[f] < 5: continue
        kind = "頭が仮名" if not re.match(f"[{KANJI}]", f[0]) else "末が仮名" if not re.match(f"[{KANJI}]", f[-1]) else "中が仮名"
        if len(ws) > 1: log(f"交ぜ書き\t×\t{f}\t{' '.join(sorted(ws))}\t{kind}\t{cnt[f]} 回(語が決まらない)"); continue
        w = next(iter(ws))
        kana = max(len(x) for x in re.findall("[ぁ-ゖー]+", f))
        ok = (kind == "中が仮名" or kana >= 2 or f in MAZE_OK) and 5 * kcnt[w] >= cnt[f] and f not in MAZE_NG
        if re.fullmatch("[ぁ-ゖ]+子", f): ok = False                     # 人名(ゆう子・いく子)
        log(f"交ぜ書き\t{'○' if ok else '×'}\t{f}\t{w}\t{kind}{'・仮名 1 字' if kana < 2 else ''}\t{cnt[f]} 回(漢字の形 {kcnt[w]} 回)")
        if ok: maze[f] = w
    for e in HAND + REPORT:
        old, new = e.split("→"); co, cn = sum(PH[norm(old)].values()), sum(PH[norm(new)].values())
        ok = (co >= 5 and co >= 4 * cn) if e in HAND else cn == 0 or new in READ
        log(f"手で足した書きかえ\t{'○' if ok else '×'}\t{new}\t{old}\t戦前の表記 {co} : 現代の表記 {cn}")
        if ok: kaki[new] = old
    for w in KEEP: kaki[w] = w
    for e in MAZE_HAND: w, f = e.split("→")[1], e.split("→")[0]; maze[f] = w
    js = lambda d: json.dumps("\n".join(f"{k}\t{v}" for k, v in sorted(d.items())), ensure_ascii=False)
    open(out, "w", encoding="utf-8").write("\n".join([
        "// ★自動生成★ train/oldwords.py が作る。手で編集しない。",
        "// 戦前の表記の語(oldwords.js が使う)。kaki: 現代の表記\\t戦前の表記 / maze: 交ぜ書き\\t漢字の語",
        "//   出典: 国語審議会「同音の漢字による書きかえ」(1956)・青空文庫の旧字旧仮名の作品での数・",
        "//         英語版 Wiktionary(CC BY-SA 4.0)の語の読み・ウィキペディア日本語版の本文での数(NOTICE 参照)",
        '"use strict";',
        "(globalThis.SK = globalThis.SK || {}).OLDWORDS = {",
        "  kaki: " + js(kaki) + ",",
        "  maze: " + js(maze),
        "};", ""]))
    print(f"書きかえ {len(kaki)} 語(候補 {len(pairs)})、交ぜ書き {len(maze)} 語  {os.path.getsize(out)} バイト")


if __name__ == "__main__":
    main()
