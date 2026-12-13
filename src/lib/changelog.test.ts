import { describe, expect, it } from "vitest";
import {
  buildChangelog,
  buildDocsMap,
  buildRecentChanges,
  docPathToSlug,
  groupEntriesBySection,
  parseGitLog,
  type ChangelogConfig,
  type DocMeta,
} from "./changelog";

const BASE_CONFIG: ChangelogConfig = {
  ignoreSlugs: ["index", "welcome", "changelog"],
  ignoreAuthors: ["dependabot[bot]", "github-actions[bot]"],
  ignoreSubjectPrefixes: ["chore", "ci", "style", "refactor", "test", "build", "perf"],
  ignoreCommits: ["deadbee"],
};

const DOCS_MAP = new Map<string, DocMeta>([
  [
    "documents/residence-registration",
    { title: "Прописка", href: "/documents/residence-registration/", section: "Документы" },
  ],
  [
    "housing/cost-of-living",
    { title: "Стоимость жизни", href: "/housing/cost-of-living/", section: "Жильё" },
  ],
  [
    "transport/bike",
    { title: "Велосипеды и Bicimad", href: "/transport/bike/", section: "Транспорт" },
  ],
  ["index", { title: "Главная", href: "/", section: "Другое" }],
  ["changelog", { title: "Что нового", href: "/changelog/", section: "Другое" }],
]);

const REDIRECTS: Record<string, string> = {
  "/faq/city-authorities/residence-registration": "/documents/residence-registration",
};

describe("docPathToSlug", () => {
  it("normalizes markdown doc paths and ignores non-doc files", () => {
    expect(docPathToSlug("src/content/docs/housing/cost-of-living.mdx")).toBe(
      "housing/cost-of-living",
    );
    expect(docPathToSlug("src/content/docs/transport/auto/index.md")).toBe("transport/auto");
    expect(docPathToSlug("src/content/docs/index.mdx")).toBe("index");
    expect(docPathToSlug("src/content/docs/documents/pics/image1.png")).toBeNull();
    expect(docPathToSlug("package.json")).toBeNull();
  });
});

describe("parseGitLog", () => {
  it("parses commit headers, file modifications, and renames", () => {
    const raw = [
      "__COMMIT__\x1f1111111\x1f2026-12-13\x1fAndrew\x1fdocs: add guide",
      "A\tsrc/content/docs/housing/cost-of-living.mdx",
      "R100\tsrc/content/docs/old.mdx\tsrc/content/docs/new.md",
      "",
      "__COMMIT__\x1f2222222\x1f2026-11-01\x1fdependabot[bot]\x1fchore(deps): bump",
      "M\tpackage.json",
    ].join("\n");

    expect(parseGitLog(raw)).toEqual([
      {
        hash: "1111111",
        date: "2026-12-13",
        author: "Andrew",
        subject: "docs: add guide",
        changes: [
          { status: "A", path: "src/content/docs/housing/cost-of-living.mdx" },
          { status: "R100", oldPath: "src/content/docs/old.mdx", path: "src/content/docs/new.md" },
        ],
      },
      {
        hash: "2222222",
        date: "2026-11-01",
        author: "dependabot[bot]",
        subject: "chore(deps): bump",
        changes: [{ status: "M", path: "package.json" }],
      },
    ]);
  });
});

describe("buildChangelog", () => {
  it("ignores dependabot, chore prefixes, explicit hashes, and ignored slugs", () => {
    const raw = [
      "__COMMIT__\x1fdeadbeef123\x1f2026-12-12\x1fAndrew\x1ffix: bulk title tweak",
      "M\tsrc/content/docs/transport/bike.md",
      "__COMMIT__\x1faaa1111\x1f2026-12-11\x1fAndrew\x1fchore(docs): format",
      "M\tsrc/content/docs/transport/bike.md",
      "__COMMIT__\x1fbbb2222\x1f2026-12-10\x1fdependabot[bot]\x1fbump something",
      "M\tsrc/content/docs/transport/bike.md",
      "__COMMIT__\x1fccc3333\x1f2026-12-09\x1fAndrew\x1fdocs: update index and changelog",
      "M\tsrc/content/docs/index.mdx",
      "M\tsrc/content/docs/changelog.mdx",
      "__COMMIT__\x1fddd4444\x1f2026-11-05\x1fAndrew\x1fdocs: add bike guide",
      "A\tsrc/content/docs/transport/bike.md",
    ].join("\n");

    const { years, latestDate } = buildChangelog(
      parseGitLog(raw),
      DOCS_MAP,
      REDIRECTS,
      BASE_CONFIG,
    );
    expect(latestDate?.toISOString()).toBe("2026-11-05T00:00:00.000Z");
    expect(years).toEqual([
      {
        year: 2026,
        months: [
          {
            month: 11,
            label: "Ноябрь",
            added: [
              {
                slug: "transport/bike",
                title: "Велосипеды и Bicimad",
                href: "/transport/bike/",
                section: "Транспорт",
              },
            ],
            updated: [],
          },
        ],
      },
    ]);
  });

  it("resolves legacy redirects, git renames, and .mdx -> .md conversions as updates", () => {
    const raw = [
      "__COMMIT__\x1f5555555\x1f2026-12-11\x1fAndrew\x1fdocs: rewrite padron in md",
      "A\tsrc/content/docs/documents/residence-registration.md",
      "D\tsrc/content/docs/documents/residence-registration.mdx",
      "__COMMIT__\x1f4444444\x1f2025-03-10\x1fAndrew\x1fdocs: move faq to documents",
      "R100\tsrc/content/docs/faq/city-authorities/residence-registration.mdx\tsrc/content/docs/documents/residence-registration.mdx",
      "__COMMIT__\x1f3333333\x1f2024-06-15\x1fAndrew\x1fdocs: initial padron guide",
      "A\tsrc/content/docs/faq/city-authorities/residence-registration.mdx",
    ].join("\n");

    const { years } = buildChangelog(parseGitLog(raw), DOCS_MAP, REDIRECTS, BASE_CONFIG);
    expect(years.map((y) => y.year)).toEqual([2026, 2025, 2024]);
    expect(years[0].months[0].added).toEqual([]);
    expect(years[0].months[0].updated.map((e) => e.slug)).toEqual([
      "documents/residence-registration",
    ]);
    expect(years[2].months[0].added.map((e) => e.slug)).toEqual([
      "documents/residence-registration",
    ]);
  });

  it("deduplicates entries in the same month, keeps new+edited pages in added, and skips deleted pages", () => {
    const raw = [
      "__COMMIT__\x1f4444444\x1f2026-12-13\x1fAndrew\x1fdocs: tweak cost of living and deleted page",
      "M\tsrc/content/docs/housing/cost-of-living.mdx",
      "M\tsrc/content/docs/removed/page.md",
      "__COMMIT__\x1f3333333\x1f2026-12-12\x1fAndrew\x1fdocs: add cost of living",
      "A\tsrc/content/docs/housing/cost-of-living.mdx",
      "__COMMIT__\x1f2222222\x1f2026-12-10\x1fAndrew\x1fdocs: update bike twice",
      "M\tsrc/content/docs/transport/bike.md",
      "__COMMIT__\x1f1111111\x1f2026-12-01\x1fAndrew\x1fdocs: update bike once",
      "M\tsrc/content/docs/transport/bike.md",
      "__COMMIT__\x1f0000000\x1f2026-10-01\x1fAndrew\x1fchore: initial bike import",
      "A\tsrc/content/docs/transport/bike.md",
    ].join("\n");

    const { years } = buildChangelog(parseGitLog(raw), DOCS_MAP, REDIRECTS, BASE_CONFIG);
    expect(years).toEqual([
      {
        year: 2026,
        months: [
          {
            month: 12,
            label: "Декабрь",
            added: [
              {
                slug: "housing/cost-of-living",
                title: "Стоимость жизни",
                href: "/housing/cost-of-living/",
                section: "Жильё",
              },
            ],
            updated: [
              {
                slug: "transport/bike",
                title: "Велосипеды и Bicimad",
                href: "/transport/bike/",
                section: "Транспорт",
              },
            ],
          },
        ],
      },
    ]);
  });
});

describe("groupEntriesBySection", () => {
  it("groups entries by section and sorts sections and titles in Russian", () => {
    const groups = groupEntriesBySection([
      { slug: "transport/taxi", title: "Такси", href: "/transport/taxi/", section: "Транспорт" },
      {
        slug: "documents/cita-previa",
        title: "Cita previa",
        href: "/documents/cita-previa/",
        section: "Документы",
      },
      {
        slug: "transport/bike",
        title: "Велосипеды",
        href: "/transport/bike/",
        section: "Транспорт",
      },
    ]);

    expect(groups.map((g) => g.section)).toEqual(["Документы", "Транспорт"]);
    expect(groups[1].items.map((i) => i.title)).toEqual(["Велосипеды", "Такси"]);
  });
});

describe("buildDocsMap", () => {
  it("normalizes collection IDs, skips drafts, and prefers sidebar label", () => {
    const map = buildDocsMap([
      { id: "index", data: { title: "Главная" } },
      { id: "transport/auto/index", data: { title: "Автомобилистам в Мадриде" } },
      {
        id: "housing/cost-of-living",
        data: { title: "Стоимость жизни в Мадриде", sidebar: { label: "Стоимость жизни" } },
      },
      { id: "draft-guide", data: { title: "Черновик", draft: true } },
    ]);

    expect([...map.keys()]).toEqual(["index", "transport/auto", "housing/cost-of-living"]);
    expect(map.get("index")?.href).toBe("/");
    expect(map.get("transport/auto")?.section).toBe("Транспорт");
    expect(map.get("housing/cost-of-living")?.title).toBe("Стоимость жизни");
  });
});

describe("buildRecentChanges", () => {
  it("returns newest deduplicated entries with added/updated kind and Russian dates", () => {
    const raw = [
      "__COMMIT__\x1f4444444\x1f2026-12-13\x1fAndrew\x1fdocs: tweak cost of living",
      "M\tsrc/content/docs/housing/cost-of-living.mdx",
      "__COMMIT__\x1f3333333\x1f2026-12-12\x1fAndrew\x1fdocs: update bike",
      "M\tsrc/content/docs/transport/bike.md",
      "__COMMIT__\x1f2222222\x1f2026-12-01\x1fAndrew\x1fdocs: add cost of living",
      "A\tsrc/content/docs/housing/cost-of-living.mdx",
      "__COMMIT__\x1f1111111\x1f2025-11-15\x1fAndrew\x1fdocs: update padron",
      "M\tsrc/content/docs/documents/residence-registration.md",
      "__COMMIT__\x1f0000000\x1f2025-10-01\x1fAndrew\x1fdocs: initial bike and padron",
      "A\tsrc/content/docs/transport/bike.md",
      "A\tsrc/content/docs/documents/residence-registration.md",
    ].join("\n");

    const recent = buildRecentChanges(parseGitLog(raw), DOCS_MAP, 2, REDIRECTS, BASE_CONFIG);
    expect(recent).toEqual([
      {
        slug: "housing/cost-of-living",
        title: "Стоимость жизни",
        href: "/housing/cost-of-living/",
        section: "Жильё",
        kind: "added",
        date: "2026-12-13",
        dateLabel: "13 декабря",
      },
      {
        slug: "transport/bike",
        title: "Велосипеды и Bicimad",
        href: "/transport/bike/",
        section: "Транспорт",
        kind: "updated",
        date: "2026-12-12",
        dateLabel: "12 декабря",
      },
    ]);

    const all = buildRecentChanges(parseGitLog(raw), DOCS_MAP, 4, REDIRECTS, BASE_CONFIG);
    expect(all[2].dateLabel).toBe("15 ноября 2025");
    expect(all[2].kind).toBe("updated");
  });
});
