// background.js — kuromoji の初期化 & エンジンのホスト & ツールバー切替
//
// 読み込み順(manifest 参照): vendor/kuromoji.js → engine/kana,lexicon,dict,convert,context-model,context,kyuji-table,kyuji-model,kyuji,ruby-table,ruby,kata-table,kata,oldwords-table,oldwords → 本ファイル。
// 形態素解析器の辞書(dict/*.dat.gz, 約18MB)は起動時に一度だけ読み込み、常駐させる。
"use strict";

let tokenizer = null;

// 辞書読み込みは非同期。完了するまで変換要求は待たせる。
const ready = new Promise((resolve) => {
  try {
    kuromoji
      .builder({ dicPath: browser.runtime.getURL("dict/") })
      .build((err, tok) => {
        if (err) {
          console.error("[正仮名くん] 辞書の読み込みに失敗しました:", err);
          resolve(); // フォールバック(辞書のみ最長一致)で動く
          return;
        }
        tokenizer = tok;
        console.log("[正仮名くん] 形態素解析器の準備完了");
        resolve();
      });
  } catch (e) {
    console.error("[正仮名くん] kuromoji 初期化エラー:", e);
    resolve();
  }
});

// content.js からの変換要求。tokenizer 準備後に処理する。
//   runs: テキストノードのラン(1語が複数ノードに割れる場合の連結解析用)
//   rt  : ルビ読み(単独文字列)。rtBase はその親文字(漢字)で、読みの歴史的仮名を決めるのに使う(ruby.js)
//   odoriji: 踊り字(繰返し記号)を使うか
//   ligature / hentaigana: 合略仮名・助詞の変体仮名を使うか(本文のみ。ルビ読みには使わない)
//   model: 文脈モデル(context.js)で、辞書に無い語も文脈から直すか(本文のみ)
//   kyuji: 漢字を旧字体にするか(kyuji.js。本文とルビの親文字。ルビの読みに漢字があればそれも)
//   kata: 片仮名も変換するか(kata.js。小書きを大書きに、ラジオ → ラヂオ)
//   oldwords: 戦前の表記の語に戻すか(oldwords.js。区画 → 区劃、改ざん → 改竄)
//   noKyuji: ランごとの「旧字体にしない・片仮名を変えない」印(中国語などと明示された部分)
browser.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === "convert" && Array.isArray(msg.runs)) {
    const od = !!msg.odoriji;
    const fb = !!msg.fallback; // Tier 4 仮名ラン・フォールバック
    const style = { ligature: !!msg.ligature, hentaigana: !!msg.hentaigana, model: !!msg.model, kyuji: !!msg.kyuji, kata: !!msg.kata, oldwords: !!msg.oldwords };
    const rtStyle = { kyuji: !!msg.kyuji, kata: !!msg.kata };
    const plain = Object.assign({}, style, { kyuji: false, kata: false, oldwords: false });
    const skip = Array.isArray(msg.noKyuji) ? msg.noKyuji : [];
    return ready.then(() => ({
      runs: msg.runs.map((strings, i) => SK.convertRun(strings, tokenizer, od, fb, skip[i] ? plain : style)),
      rt: (msg.rt || []).map((s, i) => SK.convertRuby((msg.rtBase || [])[i] || "", s, tokenizer, od, fb, rtStyle))
    }));
  }
  // それ以外は他リスナに委ねる(undefined を返す)。ツールバーの切替は popup が担う。
});
