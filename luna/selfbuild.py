# selfbuild.py — LunaTranslator の「カスタム翻訳」から正仮名くんのサーバー(luna/server.cjs)を呼ぶ(試験中)。
#
#   このファイルを LunaTranslator の userconfig/selfbuild.py に置く。設定の仕方は luna/README.md。
#
#   サーバーが動いていない時や遅い時に、元の文を返してはいけない。ゲームの側のフックが「翻訳」として覚えてしまい、
#   ゲームを起動し直すまでその文が変わらなくなる。例外にすれば、その場は元の文が表示され、次に出た時にまた変換できる。
from translator.basetranslator import basetrans

URL = "http://127.0.0.1:17871/convert"

# (接続, 返事) の秒数。LunaTranslator の requests は数を 1 つだけ渡すと返事を待つ時間が無制限になるので、必ず 2 つ書く。
# ゲームは「翻訳待ち時間」(既定 2 秒)まで止まって待つので、合わせてそれより短くする。
TIMEOUT = (0.5, 1.0)


class TS(basetrans):
    def translate(self, content):
        res = self.proxysession.post(URL, json={"text": content}, timeout=TIMEOUT)
        res.raise_for_status()
        return res.json()["text"]
