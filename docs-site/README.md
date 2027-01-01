# Bloodstone docs-site

Cloudflare Nimbus（Astro ベース）による Bloodstone 公式ドキュメントサイト。
Phase D0 時点では **ja shell のみ**。en / zh shell と共有テーマの拡張は D1 以降。

## 構成

```
docs-site/
  packages/theme/   @bloodstone/docs-theme — 共有 config factory + sidebar
  sites/ja/         @bloodstone/site-ja   — 日本語 shell（base: /bloodstone/ja）
```

- 設定は 2 層: `defineNimbusConfig`（Nimbus サイト設定）を Astro の `defineConfig`
  （`base` / `output:'static'` / `trailingSlash:'always'` / `build.format:'directory'`）が包む。
  両層とも `packages/theme/config.mjs` の `bloodstoneConfig(locale)` が生成する。
- Nimbus に i18n は無い（`locale` はサイト全体で 1 値）。言語ごとに別 shell を持ち、
  結合ビルドで GitHub Pages の `/bloodstone/{ja,en,zh}/` に配置する（D1 以降）。
- `@cloudflare/nimbus-docs` は **exact 0.21.1** に固定（caret 禁止）。

## 必要環境

- Node **22.23.4 以上**（`.nvmrc` は下限を pin。D0 は Node 26.13 で検証）。
- npm（workspaces を使用）。

## 実行手順

```sh
cd docs-site
npm install          # workspace root で 1 回（hoist される）
npm run dev:ja       # 開発サーバー（http://localhost:4321/bloodstone/ja/）
npm run build        # 全 shell の静的ビルド（現状 ja のみ → sites/ja/dist/）
npm run preview      # ja のビルド結果をプレビュー
npm run check        # nimbus-docs check（ビルド不要の preflight）
                     # 注意: factory pattern では env カテゴリの nimbus/config-no-import が
                     # 誤検知で exit 1 になる（SPIKE-NOTES.md 参照）。回避:
                     #   cd sites/ja && npx nimbus-docs check --structure --lint --types --migrations --src-dir src
npm run lint         # nimbus-docs lint（MDX authoring lint）
npm run sync         # astro sync（content 型生成）
npm run parity       # D1 で実装予定（ja/en/zh 結合ビルドの parity）
```

**注意**: Astro の `base` は URL にのみ作用し、`dist/` 内に `bloodstone/ja/`
サブディレクトリは作られない（`dist/index.html` が直下に出る）。GitHub Pages
 artifact へはデプロイ時に `dist/` を `bloodstone/ja/` 配下へ配置すること（D1）。

## アップグレード手順

1. `npm view @cloudflare/nimbus-docs version` で新版を確認。
2. `packages/theme/package.json` と `sites/*/package.json` の
   `@cloudflare/nimbus-docs` を **exact** で書き換える（caret を付けない）。
3. `npm install` → `npm run check` → `npm run build` → `npm run lint`。
4. `npx nimbus-docs outdated` / `npx nimbus-docs migrate --dry-run` で
   starter / API migration の差分を確認し、必要なら適用。
5. `SPIKE-NOTES.md` に検証結果（バージョン・コマンド・exit code）を追記。

## ja-canonical workflow

コンテンツは **日本語を canonical** として執筆・管理する。

- 新規ページは `sites/ja/src/content/docs/` に MDX / Markdown で追加する。
  sidebar は directory autogenerate なので、所定の section ディレクトリ
  （`getting-started/` `concepts/` `guides/` `reference/` `project/`）に置けば自動的に nav に入る。
- en / zh は ja からの翻訳として後続フェーズで追加する（D0 では shell 自体が未作成）。
- 公開ビルドはページごとの Markdown（`*.md` / `*.mdx`）と `llms.txt` /
  `llms-full.txt` を自動生成する（agent publishing）。
- frontmatter は content schema に一致させること（`nimbus/frontmatter-shape: error`）。
  内部リンク切れも error（`nimbus/internal-link`）。