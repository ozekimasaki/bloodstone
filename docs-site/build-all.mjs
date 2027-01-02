// Build every locale shell in sites/ into _site/bloodstone/<locale>, plus a
// root picker. GitHub Pages (deploy-pages) maps the uploaded artifact root to
// the project site base /bloodstone/, so CI uploads _site/bloodstone and the
// absolute astro bases (/bloodstone/<locale>) line up. Locally, serving _site
// gives the same URLs under http://localhost:4174/bloodstone/.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const SITES = join(ROOT, "sites");
const BLOODSTONE = join(ROOT, "_site", "bloodstone");

const LABELS = { ja: "日本語", en: "English", zh: "简体中文" };
const locales = readdirSync(SITES).filter((l) =>
  existsSync(join(SITES, l, "astro.config.ts")),
);
if (locales.length === 0) {
  console.error("no site shells found in sites/");
  process.exit(1);
}

rmSync(join(ROOT, "_site"), { recursive: true, force: true });

for (const locale of locales) {
  execFileSync("npm", ["run", "build", "--workspace", `@bloodstone/site-${locale}`], {
    cwd: ROOT,
    stdio: "inherit",
  });
  cpSync(join(SITES, locale, "dist"), join(BLOODSTONE, locale), { recursive: true });
  console.log(`copied ${locale} -> _site/bloodstone/${locale}`);
}

const items = locales
  .map((l) => `      <li><a lang="${l}" hreflang="${l}" href="/bloodstone/${l}/">${LABELS[l] ?? l}</a></li>`)
  .join("\n");
const pick = locales.includes("ja") ? "ja" : locales[0];
writeFileSync(
  join(BLOODSTONE, "index.html"),
  `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Bloodstone docs</title>
<script>
  const codes = ${JSON.stringify(locales)};
  for (const tag of navigator.languages || [navigator.language]) {
    const base = (tag || "").toLowerCase().split("-")[0];
    if (codes.includes(base)) { location.replace("/bloodstone/" + base + "/"); break; }
  }
</script>
<style>
  body { font: 16px/1.6 system-ui, sans-serif; max-width: 40rem; margin: 4rem auto; padding: 0 1.5rem; }
  ul { list-style: none; padding: 0; }
  li { margin: 0.5rem 0; }
  a { color: #9a3b12; }
</style>
</head>
<body>
  <h1>Bloodstone</h1>
  <p>Documentation / ドキュメント / 文档</p>
  <ul>
${items}
  </ul>
  <noscript><a href="/bloodstone/${pick}/">Bloodstone docs</a></noscript>
</body>
</html>
`,
);
writeFileSync(
  join(ROOT, "_site", "index.html"),
  `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=/bloodstone/"><title>Bloodstone</title>`,
);
const llmsIndex = [
  "# Bloodstone documentation index",
  "",
  "Bloodstone is a 3D engine written in Blood, compiled to wasm/native, with WebGL2 / WebGPU / Metal / OpenGL hosts. ABI 18, 247 bs_* exports.",
  "",
  "## Locales",
  "",
  ...locales.map((l) => `- ${LABELS[l] ?? l}: /bloodstone/${l}/llms.txt (section index), /bloodstone/${l}/llms-full.txt (full text of all pages)`),
  "",
].join("\n");
writeFileSync(join(BLOODSTONE, "llms.txt"), llmsIndex);
writeFileSync(join(ROOT, "_site", "llms.txt"), llmsIndex);
mkdirSync(join(BLOODSTONE, "assets"), { recursive: true });
cpSync(join(ROOT, "..", "assets", "brand", "intro.mp4"), join(BLOODSTONE, "assets", "intro.mp4"));
console.log(`picker -> _site/bloodstone/index.html (locales: ${locales.join(", ")})`);
