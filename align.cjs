// align.cjs — 並行版(新仮名 modern.txt / 旧仮名 hist.txt)を字ごとに整列する。採点の eval-aozora.cjs(新 → 旧)と eval-reverse.cjs(旧 → 新)が共用する。
//   globalThis.SK に src/engine/kana.js を読み込んでから使う。
"use strict";
const isHira = (c) => c >= "ぁ" && c <= "ゖ";
const VOICE = {}, DEVOICE = {};
{
  const a = "かきくけこさしすせそたちつてとはひふへほカキクケコサシスセソタチツテトハヒフヘホ";
  const b = "がぎぐげござじずぜぞだぢづでどばびぶべぼガギグゲゴザジズゼゾダヂヅデドバビブベボ";
  for (let i = 0; i < a.length; i++) { VOICE[a[i]] = b[i]; DEVOICE[b[i]] = a[i]; }
}
// 踊り字を展開(1字反復のみ)。くの字点(／＼)は長さが不定なので残す=採点対象外になる。
//   ゝ・ヽ は前の仮名の清音(などゝ=などと、たゞ=ただ)、ゞ・ヾ は濁音。々 はそのまま繰り返す。
function expandOdoriji(s) {
  const c = [...s];
  for (let i = 1; i < c.length; i++) {
    if (c[i] === "々") c[i] = c[i - 1];
    else if (c[i] === "ゝ" || c[i] === "ヽ") c[i] = DEVOICE[c[i - 1]] || c[i - 1];
    else if (c[i] === "ゞ" || c[i] === "ヾ") c[i] = VOICE[c[i - 1]] || c[i - 1];
  }
  return c.join("");
}
const norm = (s) => SK.fullSizeKana(s);

// --- 整列: A(新仮名) の各文字 → B(旧仮名) の位置。対応なしは -1 -------------------
//   1) 両側で一意な k-gram を錨にする(LIS) 2) 錨の間は編集距離 DP。
//   仮名↔仮名の置換だけを「対応」とみなし、漢字差を含む不一致ブロックは丸ごと対応なし。
function align(A, B) {
  const n = A.length, m = B.length;
  const hidx = new Int32Array(n).fill(-1);
  const K = 10;
  const uniq = (S) => {
    const mp = new Map();
    for (let i = 0; i + K <= S.length; i++) { const g = S.substr(i, K); mp.set(g, mp.has(g) ? -2 : i); }
    return mp;
  };
  const ua = uniq(A), ub = uniq(B);
  const pairs = [];
  for (const [g, i] of ua) { if (i < 0) continue; const j = ub.get(g); if (j !== undefined && j >= 0) pairs.push([i, j]); }
  pairs.sort((x, y) => x[0] - y[0]);
  // LIS on j
  const tails = [], tailIdx = [], prevIdx = new Int32Array(pairs.length).fill(-1);
  for (let p = 0; p < pairs.length; p++) {
    const j = pairs[p][1];
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (tails[mid] < j) lo = mid + 1; else hi = mid; }
    tails[lo] = j; tailIdx[lo] = p; prevIdx[p] = lo > 0 ? tailIdx[lo - 1] : -1;
  }
  const chain = [];
  for (let p = tailIdx.length ? tailIdx[tailIdx.length - 1] : -1; p >= 0; p = prevIdx[p]) chain.push(pairs[p]);
  chain.reverse();

  const dpGap = (a0, a1, b0, b1) => {
    const la = a1 - a0, lb = b1 - b0;
    if (!la || !lb) return;
    if (la * lb > 36e6) return; // 巨大な不一致(章見出しの差など)は対応なし
    const W = lb + 1;
    const dir = new Uint8Array((la + 1) * W);
    let prev = new Int32Array(W), cur = new Int32Array(W);
    for (let j = 0; j <= lb; j++) { prev[j] = j; dir[j] = 2; }
    for (let i = 1; i <= la; i++) {
      cur[0] = i; dir[i * W] = 1;
      const ca = A[a0 + i - 1], ha = isHira(ca);
      for (let j = 1; j <= lb; j++) {
        const cb = B[b0 + j - 1];
        const sub = prev[j - 1] + (ca === cb ? 0 : (ha && isHira(cb) ? 1 : 2));
        const del = prev[j] + 1, ins = cur[j - 1] + 1;
        let best = sub, d = 0;
        if (del < best) { best = del; d = 1; }
        if (ins < best) { best = ins; d = 2; }
        cur[j] = best; dir[i * W + j] = d;
      }
      const t = prev; prev = cur; cur = t;
    }
    // traceback → ops
    const ops = []; // [type, i, j]  type: 0=eq 1=kanaSub 2=other
    let i = la, j = lb;
    while (i > 0 || j > 0) {
      const d = dir[i * W + j];
      if (i > 0 && j > 0 && d === 0) {
        const ca = A[a0 + i - 1], cb = B[b0 + j - 1];
        ops.push([ca === cb ? 0 : (isHira(ca) && isHira(cb) ? 1 : 2), a0 + i - 1, b0 + j - 1]); i--; j--;
      } else if (i > 0 && (d === 1 || j === 0)) { ops.push([2, a0 + i - 1, -1]); i--; }
      else { ops.push([2, -1, b0 + j - 1]); j--; }
    }
    ops.reverse();
    // 不一致の連続ブロックに「その他」が混じれば、ブロック全体を対応なしにする
    for (let p = 0; p < ops.length;) {
      if (ops[p][0] === 0) { hidx[ops[p][1]] = ops[p][2]; p++; continue; }
      let q = p, clean = true;
      while (q < ops.length && ops[q][0] !== 0) { if (ops[q][0] === 2) clean = false; q++; }
      if (clean) for (let r = p; r < q; r++) hidx[ops[r][1]] = ops[r][2];
      p = q;
    }
  };

  let ai = 0, bi = 0;
  for (const [i, j] of chain) {
    if (i < ai || j < bi) continue;
    dpGap(ai, i, bi, j);
    let x = i, y = j;
    while (x < n && y < m && A[x] === B[y]) { hidx[x] = y; x++; y++; }
    ai = x; bi = y;
  }
  dpGap(ai, n, bi, m);
  return hidx;
}

module.exports = { align, expandOdoriji, norm, isHira, VOICE, DEVOICE };
