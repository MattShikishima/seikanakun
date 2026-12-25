#!/bin/sh
# start.sh — サーバーと LunaTranslator を一緒に始める(Linux と Wine 用)。LunaTranslator を終えると、ここで始めたサーバーも止まる。
#   端末の Ctrl+C や、端末を閉じることでは、どちらも止まらない(LunaTranslator は、途中で止めると設定を保存しない)。
#
#   luna/start.sh LunaTranslatorのフォルダー [サーバーの引数…]
#   例: WINEPREFIX=~/.wine-vn luna/start.sh ~/LunaTranslator_x64 --kyuji
#
#   フォルダーは環境変数 LUNA_DIR でもよい。Wine の命令は WINE(はじめは wine)、置き場所は WINEPREFIX で選ぶ。
#   selfbuild.py には、このサーバーの場所とポート(--port)を書き入れる。だから 1 度使えば、次からは LunaTranslator を起動するだけでもサーバーが始まる。
#   控えの置き場所(--data・--no-save)も書き入れる。--kyuji などの設定は、その時のサーバーだけの物。いつも使う設定は、サーバーの頁で決める
#   (引数は頁で決めた設定より強いので、書き入れると、頁で外せなくなる)。
#   写すのは、無い時・ひな形のままの時・正仮名くんの古い版の時だけ。自分で書いた物には触らない。
set -u

here=$(CDPATH= cd -- "$(dirname -- "$(readlink -f -- "$0")")" && pwd) || exit 1
if [ $# -gt 0 ] && [ "${1#--}" = "$1" ]; then LUNA_DIR=$1; shift; fi
if [ -z "${LUNA_DIR:-}" ]; then echo "使い方: luna/start.sh LunaTranslatorのフォルダー [サーバーの引数…]" >&2; exit 1; fi
if [ ! -f "$LUNA_DIR/LunaTranslator.exe" ]; then echo "LunaTranslator.exe がありません: $LUNA_DIR" >&2; exit 1; fi
LUNA_DIR=$(CDPATH= cd -- "$LUNA_DIR" && pwd) || exit 1
port=17871 before=
for a in "$@"; do [ "$before" = --port ] && port=$a; before=$a; done
case $port in ''|*[!0-9]*) echo "--port には数を付けてください" >&2; exit 1 ;; esac
for c in node setsid "${WINE:-wine}"; do command -v "$c" >/dev/null 2>&1 || { echo "$c が見つかりません" >&2; exit 1; }; done

# selfbuild.py を写す
to=$LUNA_DIR/userconfig/selfbuild.py
template=0d2eb5a927a1955c96adcd7973bed4100e4ff040ab704df5fd73b5414223d8c2   # LunaTranslator 12.1.4 のひな形
if [ ! -s "$to" ] || grep -q '正仮名くん' "$to" || [ "$(tr -d '\r' <"$to" | sha256sum | cut -d' ' -f1)" = "$template" ]; then
  new=$(mktemp) || exit 1
  node=$(node -p process.execPath)
  # --data の場所は、どこから始めても同じになるように書く
  args=$(node -e 'const a = process.argv.slice(1), out = [];
    for (let i = 0; i < a.length; i++) { if (a[i] === "--no-save") out.push(a[i]); else if (a[i] === "--data" && i + 1 < a.length) out.push(a[i], require("path").resolve(a[++i])); }
    if (out.some((x) => /["\\&|\n]/.test(x))) console.log("\\"); else console.log(JSON.stringify(out));' -- "$@")
  case $node$here$(printf %s "$args" | tr -d '"') in
    *[\"\\\&\|]*) sed -e "s|:17871/|:$port/|" "$here/selfbuild.py" > "$new" ;;   # 書き入れられない字のある場所では、プラグインからは始めない
    *) sed -e "s|:17871/|:$port/|" -e "s|^NODE = \"\"\$|NODE = \"$node\"|" -e "s|^SERVER = \"\"\$|SERVER = \"$here/server.cjs\"|" -e "s|^ARGS = \[\]|ARGS = $args|" "$here/selfbuild.py" > "$new" ;;
  esac
  if ! cmp -s "$new" "$to"; then
    mkdir -p "$LUNA_DIR/userconfig" || exit 1
    if [ -s "$to" ]; then cp -p "$to" "$to.old" || exit 1; fi
    cat "$new" > "$to" || exit 1
    echo "selfbuild.py を写しました: $to"
  fi
  rm -f "$new"
else
  echo "userconfig/selfbuild.py は正仮名くんの物ではないので、そのままにします。使うには luna/selfbuild.py に置き換えてください。" >&2
fi

# サーバー。もう動いていれば、それを使う
url=http://127.0.0.1:$port/
answers() { node -e 'fetch(process.argv[1], { signal: AbortSignal.timeout(2000) }).then((r) => r.json()).then((j) => process.exit(j.name === "seikanakun" ? 0 : 1), () => process.exit(1))' "$url"; }
server=
if answers; then
  echo "動いているサーバーを使います。引数は、そのサーバーの物のままです。"
else
  # setsid: 端末の Ctrl+C を届かせない
  SEIKANAKUN_START=1 setsid node "$here/server.cjs" "$@" & server=$!
  trap 'kill "$server" 2>/dev/null; wait "$server" 2>/dev/null' EXIT
  trap 'exit 130' INT HUP TERM
  n=0
  until answers; do
    kill -0 "$server" 2>/dev/null || exit 1   # 理由はサーバーが出している
    n=$((n + 1)); [ "$n" -lt 60 ] || { echo "サーバーが始まりません" >&2; exit 1; }
    sleep 0.5
  done
fi

trap : INT
trap '' HUP
echo "終わる時は、LunaTranslator の窓の × を押してください。"
(cd "$LUNA_DIR" && exec setsid -w "${WINE:-wine}" LunaTranslator.exe)
# もう動いていた LunaTranslator は、新しい方をすぐに終わらせる。その時も、動いている方が終わるまでサーバーを止めない。
# (Linux のプロセスの名前は 15 字まで)
while [ -n "$server" ] && pgrep -u "$(id -u)" '^LunaTranslator' >/dev/null 2>&1; do sleep 2; done
