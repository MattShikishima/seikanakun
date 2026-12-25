# selfbuild.py — LunaTranslator の「カスタム翻訳」から正仮名くんのサーバー(luna/server.cjs)を呼ぶ(試験中)。
#
#   このファイルを LunaTranslator の userconfig/selfbuild.py に置く。設定の仕方は luna/README.md。
#
#   返事の使い分け(LunaTranslator 12.1.4.11 で確かめた):
#     文     ゲームに書き戻され、ゲームの側のフックが、ゲームを終えるまで覚える
#     ""     ゲームは待たずに元の文を出す。何も覚えない。変えなくてよい文と、サーバーが止まっている時に使う。
#            変わらない文まで覚えさせると、まれに別の文と取り違えられる(覚える鍵が弱い)。模擬では取り違えの 9 割が消えた
#   "" を返すと、ほかの翻訳もオンの時はそちらの訳がゲームに出てしまう。だから、これが優先(または唯一)の時だけ使う。
import os
import subprocess
import time

from translator.basetranslator import basetrans

VERSION = 5
URL = "http://127.0.0.1:17871/"

# サーバーが動いていなければ、ここから始める(Linux の Wine だけ)。luna/start.sh が書き入れる。空なら始めない。
# 始めたサーバーは、IDLE 分のあいだ何も頼まれなければ自分で終わる
NODE = ""
SERVER = ""
ARGS = []  # 控えの置き場所(--data・--no-save)
IDLE = 30

# (接続, 返事) の秒数。LunaTranslator の requests は数を 1 つだけ渡すと返事を待つ時間が無制限になるので、必ず 2 つ書く。
# ゲームは「翻訳待ち時間」(既定 2 秒)まで止まって待つので、合わせてそれより短くする。
TIMEOUT = (0.4, 1.0)

# クラスは作り直されることがあるので、覚えておくことはモジュールに置く
STATE = {"wait": 0, "until": 0, "sent": None, "asked": {}, "luna": None, "boot": False, "seen": time.time()}


def quiet(get, other=None):
    """LunaTranslator の中の名前は版で変わる。読めなければ other にして、変換は続ける。"""
    try:
        return get()
    except Exception:
        return other


def config():
    from myutils.config import globalconfig

    return globalconfig


def textsource():
    import gobject

    return gobject.base.textsource


def rivals(*harmless):
    """ほかにオンの翻訳のうち、harmless の種類でない物の数。"""
    import gobject

    kinds = config().get("fanyi", {})
    return len([k for k in list(gobject.base.translators) if k != "selfbuild" and kinds.get(k, {}).get("type") not in harmless])


def sole():
    """これが優先(または唯一)の翻訳か。種類 pre は手元の訳を先に出すだけの物で、「JSON翻訳ファイル」ははじめからオン。"""

    def get():
        return config().get("toppest_translator") == "selfbuild" or rivals("pre") == 0

    return quiet(get, False)


def embedding():
    """組み込みを使っているか。使っていなければ LunaTranslator の窓に出すための翻訳なので、変わらない文も返す。"""
    return bool(quiet(lambda: textsource().hconfig.get("embedablehook")))


def game():
    def get():
        import gobject

        return gobject.base.gameuid

    uid = quiet(get)
    return str(uid) if uid else ""


def boot():
    """サーバーを始める。LunaTranslator を起動してから 1 度だけ(人が止めたサーバーを、また始めない)。"""
    if STATE["boot"] or not (NODE and SERVER):
        return
    STATE["boot"] = True
    node = "Z:" + NODE.replace("/", "\\") if os.name == "nt" else NODE
    try:
        subprocess.Popen(
            [node, SERVER, "--idle", str(IDLE), "--port", URL.rsplit(":", 1)[1].strip("/")] + ARGS,
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except OSError:
        pass  # Wine では、始まっていても「ハンドルが正しくありません」になる(Linux のプログラムには Windows のハンドルが無い)


def report(trans):
    """設定の間違いをサーバーの頁(http://127.0.0.1:17871/)に出すための知らせ。文は入れない。"""

    def title():
        from myutils.config import savehook_new_data

        return savehook_new_data[game()].get("title", "")

    def names():
        from myutils.config import savehook_new_data

        return [str(x["key"]) for x in savehook_new_data[game()].get("namemap2", []) if 0 < len(str(x.get("key") or "")) <= 30][:300]

    def normalize():
        from myutils.config import postprocessconfig, savehook_new_data

        own = savehook_new_data.get(game(), {})  # テキスト処理は、ゲームごとの設定にもできる
        conf = postprocessconfig if own.get("textproc_follow_default", True) else own["save_text_process_info"]["postprocessconfig"]
        return bool(conf["fulltohalf"]["use"] and conf["fulltohalf"].get("isExUse"))

    def version():
        import NativeUtils

        return ".".join(str(x) for x in NativeUtils.QueryVersion(NativeUtils.getcurrexe()))

    if STATE["luna"] is None:
        STATE["luna"] = quiet(version, "")
    embed = quiet(lambda: textsource().embedconfig, {}) or {}
    return {
        "plugin": VERSION,
        "luna": STATE["luna"],
        "game": game(),
        "title": quiet(title, ""),
        "engine": quiet(lambda: str(textsource().engine), ""),
        "hooks": quiet(lambda: [[str(h[0]), int(h[3])] for h in textsource().hconfig.get("embedablehook", [])], []),
        "names": quiet(names, []),
        "settings": {
            "preferred": sole(),
            "online": quiet(lambda: rivals("pre", "offline", "other")),  # 文を外へ送る翻訳
            "autorun": quiet(lambda: bool(config().get("autorun", True))),
            "samelang": quiet(lambda: str(trans.srclang_1) == str(trans.tgtlang_1)),
            "normalize": quiet(normalize),
            "displaymode": quiet(lambda: int(embed.get("displaymode", 0))),
            "cleartext": quiet(lambda: bool(embed.get("clearText", False))),
            "kanji": quiet(lambda: bool(embed.get("trans_kanji", False))),
            "limit": quiet(lambda: bool(embed.get("limittextlength_use", False))),
            "font": quiet(lambda: str(embed.get("changefont_font", "")) if embed.get("changefont", False) else ""),
            "wait": quiet(lambda: float(embed.get("timeout_translate", 2))),
        },
    }


class Refused(Exception):
    """サーバーは動いているが、この文は受け取らなかった(長すぎる・変換にしくじった)。"""


class TS(basetrans):
    def init(self):
        # LunaTranslator の起動の時に、ゲームの文が来る前に始めておく(サーバーの用意に 2〜3 秒かかる)
        if NODE and not STATE["boot"]:
            try:
                self.proxysession.get(URL, timeout=TIMEOUT)
                STATE["boot"] = True  # もう動いている。これが止まっても、人が止めたと見て始めない
            except Exception:
                boot()

    def _fythread(self):
        # LunaTranslator は、失敗のたびにこのクラスを作り直し、使わないスレッドを 1 つずつ残す。何もせずに終わらせる
        pass

    def post(self, path, data):
        res = self.proxysession.post(URL + path, json=data, timeout=TIMEOUT)
        if res.status_code in (413, 500):
            raise Refused("正仮名くんのサーバーが、この文を変換できませんでした")
        res.raise_for_status()
        return res.json()

    def tell(self, force):
        info = report(self)
        if force or info != STATE["sent"]:
            self.post("hello", info)
            STATE["sent"] = info

    def translate(self, content):
        now, only = time.time(), sole()
        if now - STATE["seen"] > IDLE * 60 - 10:
            STATE["boot"] = False  # 長く休んだので、サーバーは自分で終わっているかもしれない
        STATE["seen"] = now
        if only and now < STATE["until"]:
            return ""  # サーバーが止まっている間は、1 行ごとに待たせない
        try:
            res = self.post("convert", {"text": content, "game": game(), "plugin": VERSION})
            text, same = res["text"], res["text"] == content
        except Refused:
            if only:
                return ""  # この文だけの事なので、次の文は待たずに頼む
            raise
        except Exception:
            quiet(boot)
            # 元の文を返してはいけない(フックが覚えて、ゲームを終えるまで変わらなくなる)
            first = not STATE["wait"]
            STATE["wait"] = min(max(STATE["wait"] * 2, 1), 8)
            STATE["until"] = time.time() + STATE["wait"]
            if first or not only:
                raise Exception("正仮名くんのサーバーから返事がありません。luna/server.cjs が動いてゐるか見てください")
            return ""
        STATE["wait"] = STATE["until"] = 0
        STATE["boot"] = True  # 動いている。この後で止まったら、人が止めた物と見る(長く休んだ後は別)
        quiet(lambda: self.tell(res.get("hello")))
        if same and only and embedding() and not self.repeated(content, now):
            return ""
        return text

    def repeated(self, content, now):
        """同じ文を 30 秒に 3 回きかれたら、毎こま描き直すフック。その時だけは覚えさせる。
        文の多い画面では、きかれる間ゲームが止まって 1 こまが 1 秒を超えることもあるので、短い時間では数えられない。"""
        asked = STATE["asked"]
        times = [t for t in asked.get(content, []) if now - t < 30] + [now]
        if len(asked) > 5000:
            asked.clear()
        asked[content] = times
        return len(times) >= 3
