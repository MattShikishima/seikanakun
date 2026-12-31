// web-ext の設定(npm run lint / build / sign)。配布物には拡張機能の実行に要るものだけを入れる。
export default {
  artifactsDir: "web-ext-artifacts",
  ignoreFiles: [
    "aozora", "backup-0.6.0", "browser-test", "data", "docs", "luna", "train", "web", "web-ext-artifacts", "index.html", "updates.json", ".nojekyll",
    "src/engine/bert.c", "src/engine/reverse.js", "*.cjs", "*.py", "*.mjs", "*.md", "*.tar.gz", "seikanakun-laptop*", "package.json", "package-lock.json",
  ],
  build: { filename: "seikanakun-{version}.xpi", overwriteDest: true },
};
