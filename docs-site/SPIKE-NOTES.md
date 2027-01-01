# D0 Spike Notes — Nimbus docs-site scaffold verification

Date: 2027-01-01 · Machine: macOS (Darwin 27.2.0), Node **v26.13.0**, npm **11.20.0**
Scratch scaffold: `/tmp/nimbus-spike-d0/site` (left in /tmp for reference; not part of the repo).

## 1. Scaffolder run (scratch, outside repo)

```sh
mkdir -p /tmp/nimbus-spike-d0 && cd /tmp/nimbus-spike-d0
npx --yes @cloudflare/create-nimbus-docs@0.10.0 site --yes --package-manager npm   # exit 0
```

Generated: `astro.config.ts` (two-layer, with `@astrojs/cloudflare` adapter + `cf build` scripts),
`cloudflare.config.ts`, `nimbus.json` (starter record, `lastReviewedNimbusVersion: "0.21.0"`),
`tsconfig.json` (extends `astro/tsconfigs/strict`, `@/* → src/*` alias), full starter `src/`
(layouts, pages incl. llms/og/markdown routes, UI components, `components.ts` MDX registry,
`content.config.ts` with `docsCollection()` / `partialsCollection()`), `public/`.
Scaffolder also ran `git init` + first commit **inside /tmp only**.

Scaffolder wrote `"@cloudflare/nimbus-docs": "^0.21.0"`; npm resolved **0.21.1**.
Pinned to exact `0.21.1` in scratch package.json + `npm install` → exit 0, version confirmed 0.21.1.
`engines`: `{"node": ">=22.23.4"}`. Astro resolved **7.5.1** (scaffolder pins exact).

## 2. Confirmed config API (from installed `dist/*.d.ts` of 0.21.1)

### Inner layer — `defineConfig` (alias `defineNimbusConfig`)
- Exported from `@cloudflare/nimbus-docs` (default entry) **and** side-effect-free
  `@cloudflare/nimbus-docs/config`. Signature: `defineConfig(config: NimbusConfig): NimbusConfig`
  (identity function; unknown keys are type errors).
- `NimbusConfig` fields (dist/types.d.ts:83): `site` (required), `title` (required),
  `description?`, `locale?` (single site-wide string — **no i18n**), `homeLabel?`,
  `github?: string|null`, `editPattern?: string|null`, `socialImage?`, `socialImageAlt?`,
  `head?: HeadElement[]`, `sidebar?: SidebarConfig`, `features?`, `search?: SearchConfig|false`
  (absent = Pagefind), `versions?`, `api?: ApiSpec[]`, `sources?`, `apiReferences?`,
  `rendering?: RenderingConfig`, `agents?: AgentsConfig`, `review?`.
- `editPattern`: `{path}` is replaced with `entry.filePath` **relative to the site project root**
  (e.g. `src/content/docs/index.mdx`) — verified in `getEditUrl` (dist/runtime.js:1542).
  Hence our pattern prefixes `docs-site/sites/ja/`.
- `AgentsConfig`: `{ mcp?: boolean (default false, needs server adapter), discovery?: boolean
  (default true) }`. With a `base`, discovery files land under `/bloodstone/ja/.well-known/`
  and the build warns agents only read the origin root → we set `agents: { discovery: false }`
  per shell; the combined artifact's root owner handles discovery in D1+.
  `llms.txt` / per-page Markdown are unaffected by `discovery: false`.
- `RenderingConfig`: `{ default?: "build"|"request", collections?: Record<string, RenderingMode> }`.
  `"request"` requires the `@astrojs/cloudflare` adapter (dist/index.js:6173). Not used in D0.
- **No `llms` config key exists.** Agent publishing is implemented by starter routes:
  `src/pages/llms.txt.ts`, `llms-full.txt.ts`, `[...section]/llms.txt.ts`,
  `[...slug]/index.md.ts`, `[...slug]/index.mdx.ts` (+ integration route
  `[...section]/llms-full.txt`). All base-aware (verified in dist output below).

### Outer layer — `nimbus()` integration
- `declare function nimbus(rawConfig: NimbusConfig, options?: NimbusIntegrationOptions): AstroIntegration`
  (default export of `@cloudflare/nimbus-docs`).
- `NimbusIntegrationOptions` keys (dist/index.d.ts): `mdx?`, `sitemap?: boolean|SitemapOptions`
  (default enabled when `site` set), `markdown?: { processor?, hastPlugins?, mdastPlugins?,
  features?, componentMap?, partialResolver? }`, `validateMdx?` (default true), `admonitions?`
  (default true), `icons?` (default true), `rules?: RulesConfig` (authoring lint severities,
  off by default; materialized to `.nimbus/lint.json`; **build never gated on authoring rules**),
  `redirectsFile?`, `collections?`, `api?`.
- Default markdown processor is Sätteri (`markdown.features: { headingAttributes: true }`
  enables `## H {#id}`). `tableScroll()` hast plugin from `@cloudflare/nimbus-docs/markdown`.

### Sidebar shape (`SidebarConfig`, dist/types.d.ts:818)
- `items?: SidebarConfigItem[]`, `scope?: "full"|"section"`, `isolate?: { boundaries: string[] }`,
  `defaultCollapsed?`, `overviewLabel?: boolean|string`, `indexDisplay?: "header-link"|"overview-leaf"`.
- `SidebarConfigItem` = `string` (entry id) | `{ label, link, badge? }` |
  `{ label?, autogenerate: { directory } | { collection, prefix? }, collapsed?, badge?, icon? }` |
  `{ label, items: SidebarConfigItem[], collapsed?, badge?, icon?, segment?, landing? }`.
- **Verified:** `autogenerate` over a missing/empty directory builds fine — the group renders
  as a header with no children. Our placeholder nav (5 sections) works before content lands.

### `socialImage` path semantics — **base IS prefixed automatically**
- Type doc: "Site-relative (e.g. `/og.png`) or absolute URL."
- `NimbusHead.astro` (src/components/NimbusHead.astro:240-244):
  `socialImagePath = socialImage ?? config.socialImage ?? headDefaults.socialImage`, then
  `new URL(withBase(socialImagePath, import.meta.env.BASE_URL), Astro.site).href`.
- `withBase` (dist/url-BdUPybFB.js:40): absolute URLs pass through unchanged; site-relative
  paths get the Astro `base` prefix. So config `socialImage: "/og.png"` →
  `https://ozekimasaki.github.io/bloodstone/ja/og.png`. Do NOT pre-prefix base yourself.
- We omit `socialImage`: the starter generates per-page OG cards (`src/pages/og/[...slug].ts`,
  satori + @resvg/resvg-js). Verified `og:image` = `…/bloodstone/ja/og/index.png`.

### `base` + `trailingSlash: 'always'` + `build.format: 'directory'`
- Integration reads `astroConfig.base` / `astroConfig.trailingSlash` (dist/index.js:4937-4941)
  and prefixes all generated URLs (canonical, og, llms, sitemap, markdown links).
- **`dist/` is FLAT**: `dist/index.html`, `dist/404.html` — Astro does NOT create a
  `bloodstone/ja/` subdirectory in dist. The combined Pages artifact must place each shell's
  `dist/` under `bloodstone/<locale>/` at deploy time (D1 build-combine step).
- Directory format verified: pages emit `<slug>/index.html`; internal hrefs end with `/`
  (`href="/bloodstone/ja/"`), asset/file URLs keep extensions (`/bloodstone/ja/index.md`).
- Static output **without any adapter works**: build log
  `nimbus: output=static · adapter=none · docs prerendered=…`. The scaffolder's
  `@astrojs/cloudflare` adapter + `cf` CLI are only needed for Cloudflare server deploy;
  removed for GitHub Pages. Server-only features (mcp, request rendering, tryIt proxy)
  would require an adapter (dist/index.js:6166).

## 3. docs-site workspace (created)

- Root `package.json`: private, workspaces `["packages/*","sites/*"]`, scripts
  sync / dev:ja / build / check / lint / parity (D1 stub) / preview. `.nvmrc` = 22.23.4 (floor).
- `packages/theme` (`@bloodstone/docs-theme`): `config.mjs` → `bloodstoneConfig(locale)`
  (two-layer factory; ja implemented, other locales throw explicitly), `sidebar.mjs` →
  `sidebarFor(locale)` (index + Getting Started / Concepts / Guides / Reference / Project
  autogenerate groups). Deps pinned exact: nimbus-docs 0.21.1, astro 7.5.1, @tailwindcss/vite 4.3.5.
- `sites/ja` (`@bloodstone/site-ja`): starter `src/` + `public/` copied from the verified
  scratch scaffold (demo pages `writing-pages.mdx` / `components.mdx` removed;
  `public/_headers` removed — Cloudflare-specific). `astro.config.ts` is exactly
  `import { bloodstoneConfig } from "@bloodstone/docs-theme/config"; export default bloodstoneConfig("ja");`.
  All deps pinned exact (versions resolved by the scratch lockfile): astro 7.5.1,
  @fontsource-variable/inter 5.3.2, jetbrains-mono 5.3.1, @iconify-json/ph 1.2.2,
  @resvg/resvg-js 2.6.2, clsx 2.1.1, satori 0.63.2, sharp 0.35.6, tailwind-merge 3.7.3,
  tailwindcss + @tailwindcss/vite 4.3.5, pagefind 1.6.0, typescript 5.9.3.
  Workspace dep `"@bloodstone/docs-theme": "*"` (npm has no `workspace:` protocol;
  symlinks verified in node_modules/@bloodstone/).
- `src/content/docs/index.mdx`: title Bloodstone, hero placeholder, fact box
  ABI 15 / FRAME 5 / SCENE 11 / MATERIAL 4 / 208 exports (see §5 discrepancy note).

## 4. Smoke build — commands + results (docs-site root)

| Command | Exit | Result |
| --- | --- | --- |
| `npm install` | 0 | 337 packages; workspace symlinks OK |
| `npm run build` | 0 | `astro build` ja: 2 pages (index + 404), Pagefind indexed 1 page / 223 words / lang ja, sitemap emitted |
| `npm run sync` | 0 | content synced, types generated |
| `npm run lint` (`nimbus-docs lint`) | 0 | "2 file(s) lint clean" |
| `npm run check` (`nimbus-docs check --src-dir src`) | **1** | 1 known limitation — see below |
| `npx nimbus-docs check --structure --lint --types --migrations --src-dir src` (in sites/ja) | 0 | all non-env categories pass |
| `npx nimbus-docs migrate --src-dir src --yes` (in sites/ja) | 0 | recorded 0.21.1 as reviewed baseline in nimbus.json |

Build output verified in `sites/ja/dist/`:
- `canonical = https://ozekimasaki.github.io/bloodstone/ja/`
- `og:image = https://ozekimasaki.github.io/bloodstone/ja/og/index.png`
- `llms.txt` / `llms-full.txt` / `index.md` / `index.mdx` / `robots.txt` / `sitemap-index.xml`
  present, all URLs base-prefixed; internal hrefs trailing-slashed.

### Known limitation: `nimbus-docs check` env category vs factory pattern
`check` parses `astro.config.ts` **as text, never executes it**
(`parseNimbusConfig`, dist/route-files-LxJ1hXNn.js:113+). It hard-requires a literal
`import nimbus from "@cloudflare/nimbus-docs"` and a `nimbus(<object literal>)` call in that
file. Our mandated factory shape (`export default bloodstoneConfig("ja")`) therefore trips
`nimbus/config-no-import` (error, exit 1) even though the build is fully valid.
A computed config *inside* the file downgrades to a note ("no-object"), but a config behind
an import is a hard error — pre-1.0 friction worth reporting upstream.
Also: the migration scan needs `--src-dir src` when the config is computed (without it:
"could not establish the partial-resolver migration scan boundary"); with it, migrate/check
migrations pass. Workarounds: category-flag check (above), or in D1 keep a thin literal
`nimbus({...})` call per site fed by theme-exported plain objects.

## 5. Fact-box discrepancy (honesty note)

Task specified ABI 15 / FRAME 5 / SCENE 11 / MATERIAL 4 / 208 exports as CURRENT.
Verified in working tree: FRAME_VERSION=5 (engine/world.blood), scene writes `"version":11`
(engine/scene.blood:2627), MATERIAL_FORMAT_VERSION=4, 208 `@export`s — all match.
**But** working-tree `engine/world.blood:3` already has `ABI_VERSION: u32 = 16` and modified
`docs/SPEC.md` targets ABI 16 (committed HEAD SPEC says ABI 13) — an uncommitted ABI bump is
in flight. The fact box uses **ABI 15 as instructed**; S1 must reconcile with the actual
engine constant before publishing.

## 6. Environment noise (not blockers)

- npm 11.20 `install-scripts` gating: `fsevents` postinstall blocked (optional macOS watcher;
  no build impact). In scratch, `workerd` postinstall was blocked — irrelevant here since the
  Cloudflare adapter was removed.
- `mise` shell warnings (lockfile version) appear on every command; unrelated to this project.