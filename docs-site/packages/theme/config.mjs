import { defineConfig } from "astro/config";
import tailwindcss from "@tailwindcss/vite";
import nimbus, {
  defineConfig as defineNimbusConfig,
} from "@cloudflare/nimbus-docs";
import { tableScroll } from "@cloudflare/nimbus-docs/markdown";
import { sidebarFor } from "./sidebar.mjs";

const SITE_ORIGIN = "https://ozekimasaki.github.io";
const REPO = "https://github.com/ozekimasaki/bloodstone";

/**
 * Per-locale shell definitions. Nimbus has no built-in i18n (`locale` is one
 * site-wide value), so each language is its own Astro site with its own base.
 * D0 shipped ja; D2 adds en (zh shell reserved for D3).
 */
const LOCALES = {
  ja: {
    base: "/bloodstone/ja",
    title: "Bloodstone",
    description:
      "Bloodstone — ブラウザとネイティブで動く 3D エンジンの公式ドキュメント。",
    homeLabel: "ホーム",
    // {path} is the entry's filePath relative to the site root
    // (e.g. src/content/docs/index.mdx) — verified against getEditUrl.
    editPrefix: "docs-site/sites/ja",
  },
  en: {
    base: "/bloodstone/en",
    title: "Bloodstone",
    description:
      "Bloodstone — official documentation for the 3D engine that runs in the browser and natively.",
    homeLabel: "Home",
    editPrefix: "docs-site/sites/en",
  },
  zh: {
    base: "/bloodstone/zh",
    title: "Bloodstone",
    description:
      "Bloodstone — 在浏览器和原生环境中运行的 3D 引擎的官方文档。",
    homeLabel: "首页",
    editPrefix: "docs-site/sites/zh",
  },
};

/**
 * Two-layer config factory:
 *   inner — defineNimbusConfig (Nimbus site config)
 *   outer — Astro defineConfig (base/output/trailingSlash + nimbus integration)
 * @param {string} locale
 */
export function bloodstoneConfig(locale) {
  const l = LOCALES[locale];
  if (!l) {
    throw new Error(
      `bloodstoneConfig: locale "${locale}" is not supported (available: ${Object.keys(LOCALES).join(", ")})`,
    );
  }

  const nimbusConfig = defineNimbusConfig({
    // Origin only — no path. base lives in the Astro layer below.
    site: SITE_ORIGIN,
    title: l.title,
    description: l.description,
    locale,
    homeLabel: l.homeLabel,
    github: REPO,
    editPattern: `${REPO}/edit/main/${l.editPrefix}/{path}`,
    sidebar: sidebarFor(locale),
    // Origin-root discovery (/.well-known/*) can only be owned by one site.
    // Each shell lives under /bloodstone/<locale>/, so leave discovery to the
    // combined artifact's root owner (D1+); llms.txt / Markdown are unaffected.
    agents: { discovery: false },
    // socialImage omitted: the starter generates per-page OG cards
    // (src/pages/og/[...slug].ts). A site-wide fallback would be a
    // site-relative path — NimbusHead prefixes Astro base automatically.
  });

  return defineConfig({
    site: SITE_ORIGIN,
    base: l.base,
    output: "static",
    trailingSlash: "always",
    build: { format: "directory" },
    session: false,
    vite: { plugins: [tailwindcss()] },
    prefetch: { prefetchAll: true, defaultStrategy: "hover" },
    integrations: [
      nimbus(nimbusConfig, {
        rules: {
          "nimbus/frontmatter-shape": "error",
          "nimbus/internal-link": "error",
        },
        markdown: {
          hastPlugins: [tableScroll()],
          features: { headingAttributes: true },
        },
      }),
    ],
  });
}