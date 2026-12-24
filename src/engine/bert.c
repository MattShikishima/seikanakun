// bert.c — ModernBERT の順方向の計算(1 文、短い字句の列)。重みは行ごとに目盛りを付けた 8 ビット、途中の値は f32、
// 行列の積だけ、入力を 16 ビットに丸めて整数で足す(入力の丸めの誤差は 8 ビットの重みの誤差よりずつと小さい)。
// clang --target=wasm32 -O3 -msimd128 -nostdlib -Wl,--no-entry -Wl,--export-dynamic -Wl,-z,stack-size=65536 -o bert.wasm bert.c
#include <wasm_simd128.h>
#define EX __attribute__((visibility("default")))
typedef signed char i8; typedef short i16; typedef int i32; typedef float f32;
extern unsigned char __heap_base; static unsigned long top = 0;
EX void *alloc(unsigned long n) { if (!top) top = ((unsigned long)&__heap_base + 63) & ~63ul; unsigned long p = top; top = (top + n + 63) & ~63ul; unsigned long have = __builtin_wasm_memory_size(0) << 16; if (top > have && __builtin_wasm_memory_grow(0, (top - have + 65535) >> 16) == (unsigned long)-1) return 0; return (void *)p; }
EX unsigned long mark(void) { return top; }
EX void release(unsigned long p) { top = p; }
static f32 hsum(v128_t v) { return wasm_f32x4_extract_lane(v, 0) + wasm_f32x4_extract_lane(v, 1) + wasm_f32x4_extract_lane(v, 2) + wasm_f32x4_extract_lane(v, 3); }
static i32 hsumi(v128_t v) { return wasm_i32x4_extract_lane(v, 0) + wasm_i32x4_extract_lane(v, 1) + wasm_i32x4_extract_lane(v, 2) + wasm_i32x4_extract_lane(v, 3); }
// y[t][r] = Σ x[t][j] w[r][j]。n は 8 の倍数。s は i16 の作業場(T*n)
EX void mul(const f32 *x, int T, int n, const i8 *w, const f32 *q, int R, f32 *y, i16 *s, f32 *sc) {
  for (int t = 0; t < T; t++) {
    const f32 *a = x + t * n; v128_t m = wasm_f32x4_splat(0);
    for (int j = 0; j < n; j += 4) m = wasm_f32x4_max(m, wasm_f32x4_abs(wasm_v128_load(a + j)));
    f32 mx = wasm_f32x4_extract_lane(m, 0); for (int k = 1; k < 4; k++) { f32 v = k == 1 ? wasm_f32x4_extract_lane(m, 1) : k == 2 ? wasm_f32x4_extract_lane(m, 2) : wasm_f32x4_extract_lane(m, 3); if (v > mx) mx = v; }
    // 和が 32 ビットに収まる大きさ: 127 * L * n/4 < 2^31(n = 4096 まで 16000)
    f32 L = 16000.f, k = mx > 0 ? L / mx : 0; sc[t] = mx / L; v128_t K = wasm_f32x4_splat(k); i16 *b = s + t * n;
    for (int j = 0; j < n; j += 8) wasm_v128_store(b + j, wasm_i16x8_narrow_i32x4(wasm_i32x4_trunc_sat_f32x4(wasm_f32x4_nearest(wasm_f32x4_mul(wasm_v128_load(a + j), K))), wasm_i32x4_trunc_sat_f32x4(wasm_f32x4_nearest(wasm_f32x4_mul(wasm_v128_load(a + j + 4), K)))));
  }
  for (int r = 0; r < R; r++) {
    const i8 *v = w + (long)r * n; int t = 0;
    for (; t + 4 <= T; t += 4) {
      const i16 *a = s + t * n, *b = a + n, *c = b + n, *d = c + n; v128_t A = wasm_i32x4_splat(0), B = A, C = A, D = A;
      for (int j = 0; j < n; j += 8) { v128_t z = wasm_i16x8_load8x8(v + j);
        A = wasm_i32x4_add(A, wasm_i32x4_dot_i16x8(z, wasm_v128_load(a + j))); B = wasm_i32x4_add(B, wasm_i32x4_dot_i16x8(z, wasm_v128_load(b + j)));
        C = wasm_i32x4_add(C, wasm_i32x4_dot_i16x8(z, wasm_v128_load(c + j))); D = wasm_i32x4_add(D, wasm_i32x4_dot_i16x8(z, wasm_v128_load(d + j))); }
      y[t * R + r] = hsumi(A) * (q[r] * sc[t]); y[(t + 1) * R + r] = hsumi(B) * (q[r] * sc[t + 1]); y[(t + 2) * R + r] = hsumi(C) * (q[r] * sc[t + 2]); y[(t + 3) * R + r] = hsumi(D) * (q[r] * sc[t + 3]);
    }
    for (; t < T; t++) { const i16 *a = s + t * n; v128_t A = wasm_i32x4_splat(0); for (int j = 0; j < n; j += 8) A = wasm_i32x4_add(A, wasm_i32x4_dot_i16x8(wasm_i16x8_load8x8(v + j), wasm_v128_load(a + j))); y[t * R + r] = hsumi(A) * (q[r] * sc[t]); }
  }
}
// 層の正規化(ずらしの項なし)
EX void norm(const f32 *x, int T, int n, const f32 *g, f32 eps, f32 *y) {
  for (int t = 0; t < T; t++, x += n, y += n) {
    v128_t m = wasm_f32x4_splat(0), v = m; for (int j = 0; j < n; j += 4) m = wasm_f32x4_add(m, wasm_v128_load(x + j)); v128_t M = wasm_f32x4_splat(hsum(m) / n);
    for (int j = 0; j < n; j += 4) { v128_t d = wasm_f32x4_sub(wasm_v128_load(x + j), M); v = wasm_f32x4_add(v, wasm_f32x4_mul(d, d)); }
    v128_t S = wasm_f32x4_splat(1.f / __builtin_sqrtf(hsum(v) / n + eps)); for (int j = 0; j < n; j += 4) wasm_v128_store(y + j, wasm_f32x4_mul(wasm_f32x4_mul(wasm_f32x4_sub(wasm_v128_load(x + j), M), S), wasm_v128_load(g + j)));
  }
}
// gelu(正確な形)は JS の作つた表(-8..8 を 4096 等分)を直線でつなぐ
static f32 gelu(f32 x, const f32 *G) { if (x <= -8) return 0; if (x >= 8) return x; f32 p = (x + 8) * 256; int i = (int)p; f32 r = p - i; return G[i] + (G[i + 1] - G[i]) * r; }
EX void act(f32 *x, int n, const f32 *G) { for (int i = 0; i < n; i++) x[i] = gelu(x[i], G); }
static f32 ex(f32 x) { if (x < -87) return 0; f32 k = __builtin_floorf(x * 1.44269504f + .5f); x -= k * .693359375f; x += k * 2.12194440e-4f; f32 r = 1 + x * (1 + x * (.5f + x * (1.6666667e-1f + x * (4.1666418e-2f + x * (8.3334519e-3f + x * 1.3981999e-3f))))); union { i32 i; f32 f; } u = { ((i32)k + 127) << 23 }; return r * u.f; }
// 注意: p = 問・鍵・値を並べたもの(T × 3n)、cs = 位置ごとの cos・sin(T × 2 × h/2、h = n/H)。返り値は z(T × n)
EX void attn(f32 *p, int T, int n, int H, const f32 *cs, f32 *z, f32 *a) {
  int h = n / H, e = h / 2; f32 rt = 1.f / __builtin_sqrtf(h);
  for (int t = 0; t < T; t++) { const f32 *co = cs + t * h, *si = co + e; for (int k = 0; k < 2 * H; k++) { f32 *u = p + (long)t * 3 * n + k * h; for (int j = 0; j < e; j++) { f32 A = u[j], B = u[j + e]; u[j] = A * co[j] - B * si[j]; u[j + e] = B * co[j] + A * si[j]; } } }
  for (int t = 0; t < T; t++) for (int k = 0; k < H; k++) {
    const f32 *Q = p + (long)t * 3 * n + k * h; f32 mx = -1e30f, sm = 0;
    for (int u = 0; u < T; u++) { const f32 *K = p + (long)u * 3 * n + n + k * h; v128_t s = wasm_f32x4_splat(0); for (int j = 0; j < h; j += 4) s = wasm_f32x4_add(s, wasm_f32x4_mul(wasm_v128_load(Q + j), wasm_v128_load(K + j))); a[u] = hsum(s) * rt; if (a[u] > mx) mx = a[u]; }
    for (int u = 0; u < T; u++) sm += a[u] = ex(a[u] - mx);
    f32 *o = z + (long)t * n + k * h; for (int j = 0; j < h; j++) o[j] = 0;
    for (int u = 0; u < T; u++) { const f32 *V = p + (long)u * 3 * n + 2 * n + k * h; v128_t s = wasm_f32x4_splat(a[u] / sm); for (int j = 0; j < h; j += 4) wasm_v128_store(o + j, wasm_f32x4_add(wasm_v128_load(o + j), wasm_f32x4_mul(s, wasm_v128_load(V + j)))); }
  }
}
// x += y
EX void add(f32 *x, const f32 *y, int n) { for (int j = 0; j < n; j += 4) wasm_v128_store(x + j, wasm_f32x4_add(wasm_v128_load(x + j), wasm_v128_load(y + j))); }
// MLP の門: [T × 2m] の前半を gelu にして後半を掛け、T × m に詰める
EX void glu(f32 *x, int T, int m, const f32 *G) { for (int t = 0; t < T; t++) { const f32 *a = x + (long)t * 2 * m; f32 *o = x + (long)t * m; for (int j = 0; j < m; j++) o[j] = gelu(a[j], G) * a[j + m]; } }
