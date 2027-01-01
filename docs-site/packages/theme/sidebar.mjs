/**
 * Placeholder nav matching the planned page tree. Each section autogenerates
 * from its directory under src/content/docs/, so pages join the rail as they
 * land (S1+). Directories may be empty/absent for now — verified in D0 that
 * autogenerate over a missing directory builds fine (group renders as header).
 */
const SECTIONS = [
  { directory: "getting-started", labels: { ja: "はじめに", en: "Getting Started", zh: "快速上手" } },
  { directory: "concepts", labels: { ja: "概念", en: "Concepts", zh: "概念" } },
  { directory: "guides", labels: { ja: "ガイド", en: "Guides", zh: "指南" } },
  { directory: "reference", labels: { ja: "リファレンス", en: "Reference", zh: "参考" } },
  { directory: "project", labels: { ja: "プロジェクト", en: "Project", zh: "项目" } },
];

/** @param {string} locale */
export function sidebarFor(locale) {
  return {
    items: [
      "index",
      ...SECTIONS.map((s) => ({
        label: s.labels[locale] ?? s.labels.en,
        autogenerate: { directory: s.directory },
      })),
    ],
  };
}