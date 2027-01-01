#!/usr/bin/env node
// Coverage gate for the Bloodstone docs migration (SPEC.md -> docs-site).
// The PRD (docs/PRD.md) is an internal planning artifact and is deliberately not
// published to the docs site; only SPEC headings must map to pages.
// Enforces that every markdown heading at level 2-4 in docs/SPEC.md
// is assigned exactly once in docs-site/migration-map.json, that no map key is stale,
// and that every mapped page exists as .mdx under sites/en, sites/ja and sites/zh.
// Run from anywhere: paths are resolved relative to this file. Zero dependencies.

import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(scriptDir, '..', '..'); // worktree root
const docsSite = path.join(root, 'docs-site');

const SOURCES = [
  { name: 'SPEC', file: path.join(root, 'docs', 'SPEC.md') },
];
const LANGS = ['en', 'ja', 'zh'];
const key = (source, text) => `${source} §${text}`;

// Parse level 2-4 headings, skipping fenced code blocks and leading YAML frontmatter.
function parseHeadings(file) {
  const lines = readFileSync(file, 'utf8').split('\n');
  let start = 0;
  if (lines[0] && lines[0].trim() === '---') {
    const close = lines.indexOf('---', 1);
    if (close !== -1) start = close + 1;
  }
  const headings = [];
  let fence = null;
  for (let i = start; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (fence) {
      if (trimmed.startsWith(fence)) fence = null;
      continue;
    }
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      fence = trimmed.slice(0, 3);
      continue;
    }
    const m = line.match(/^(#{2,4}) (.+)$/);
    if (m) headings.push(m[2].trim());
  }
  return headings;
}

const violations = [];
const parsedKeys = []; // keys of every parsed source heading (duplicates detectable)
for (const { name, file } of SOURCES) {
  if (!existsSync(file)) {
    console.error(`coverage: source missing: ${path.relative(root, file)}`);
    process.exit(1);
  }
  for (const text of parseHeadings(file)) parsedKeys.push(key(name, text));
}

const mapPath = path.join(docsSite, 'migration-map.json');
let map;
try {
  map = JSON.parse(readFileSync(mapPath, 'utf8'));
} catch (err) {
  console.error(`coverage: cannot load migration-map.json: ${err.message}`);
  process.exit(1);
}

// 1. Every parsed heading appears exactly once as a map key.
const parsedCounts = new Map();
for (const k of parsedKeys) parsedCounts.set(k, (parsedCounts.get(k) || 0) + 1);
for (const [k, count] of parsedCounts) {
  if (count > 1) violations.push(`duplicate source heading (seen ${count}x): ${k}`);
  if (!(k in map)) violations.push(`missing key in migration-map.json: ${k}`);
}

// 2. No stale map keys.
for (const k of Object.keys(map)) {
  if (!parsedCounts.has(k)) violations.push(`stale key (no such heading in sources): ${k}`);
}

// 3. Every mapped page exists under en/ja/zh (normalized: slug.mdx or slug/index.mdx).
function resolvePage(docsDir, slug) {
  if (typeof slug !== 'string' || slug === '' || path.isAbsolute(slug) || slug.split('/').includes('..')) return null;
  const direct = path.join(docsDir, `${slug}.mdx`);
  if (existsSync(direct)) return path.relative(docsDir, direct);
  const indexed = path.join(docsDir, slug, 'index.mdx');
  if (existsSync(indexed)) return path.relative(docsDir, indexed);
  return null;
}
const pages = new Set();
const enDocsDir = path.join(docsSite, 'sites', 'en', 'src', 'content', 'docs');
for (const [k, slug] of Object.entries(map)) {
  const rel = resolvePage(enDocsDir, slug);
  if (!rel) {
    violations.push(`mapped page missing (en): ${k} -> ${slug}`);
    continue;
  }
  pages.add(rel);
  for (const lang of LANGS) {
    if (lang === 'en') continue;
    const mirror = path.join(docsSite, 'sites', lang, 'src', 'content', 'docs', rel);
    if (!existsSync(mirror)) violations.push(`mirror page missing (${lang}): ${k} -> ${slug}`);
  }
}

if (violations.length) {
  for (const v of violations) console.log(v);
  console.error(`coverage: FAIL (${violations.length} violation${violations.length === 1 ? '' : 's'})`);
  process.exit(1);
}
console.log(`coverage: ok ${parsedKeys.length} sections -> ${pages.size} pages`);
