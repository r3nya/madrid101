import { execFileSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseFrontmatter } from "astro/markdown";

import defaultConfig from "../data/changelog.config.json";
import { REDIRECTS } from "../data/redirects.ts";

export interface ChangelogEntry {
  slug: string;
  title: string;
  href: string;
  section: string;
}

export interface ChangelogMonth {
  month: number;
  label: string;
  added: ChangelogEntry[];
  updated: ChangelogEntry[];
}

export interface ChangelogYear {
  year: number;
  months: ChangelogMonth[];
}

export interface GitFileChange {
  status: string;
  path: string;
  oldPath?: string;
}

export interface GitCommitRecord {
  hash: string;
  date: string;
  author: string;
  subject: string;
  changes: GitFileChange[];
}

export interface DocMeta {
  title: string;
  href: string;
  section: string;
}

export interface ChangelogConfig {
  ignoreSlugs: string[];
  ignoreAuthors: string[];
  ignoreSubjectPrefixes: string[];
  ignoreCommits: string[];
}

export interface ChangelogResult {
  years: ChangelogYear[];
  latestDate: Date | null;
}

const MONTH_NAMES = [
  "Январь",
  "Февраль",
  "Март",
  "Апрель",
  "Май",
  "Июнь",
  "Июль",
  "Август",
  "Сентябрь",
  "Октябрь",
  "Ноябрь",
  "Декабрь",
] as const;

const SECTION_LABELS: Record<string, string> = {
  documents: "Документы",
  housing: "Жильё",
  healthcare: "Медицина",
  finance: "Финансы",
  taxes: "Налоги",
  education: "Образование",
  transport: "Транспорт",
  food: "Еда",
  spanish: "Испанский язык",
  services: "Услуги и сервисы",
  "spare-time": "Досуг",
  "waste-management": "Отходы",
  groups: "Чаты",
};

const COMMIT_MARKER = "__COMMIT__";
const GIT_LOG_ARGS = [
  "-c",
  "core.quotePath=false",
  "log",
  "--no-merges",
  "--find-renames",
  "--name-status",
  "--date=short",
  `--format=${COMMIT_MARKER}%x1f%H%x1f%ad%x1f%an%x1f%s`,
  "--",
  "src/content/docs",
];

let cachedChangelog: ChangelogResult | null = null;

function stripEdgeSlashes(value: string): string {
  return value.replace(/^\/+|\/+$/g, "");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function getSectionLabel(slug: string): string {
  const topSegment = slug.split("/")[0] ?? "";
  return SECTION_LABELS[topSegment] ?? "Другое";
}

/**
 * Convert a repository-relative doc file path into a normalized Starlight slug.
 * Returns null for non-markdown files (such as images under src/content/docs).
 */
export function docPathToSlug(filePath: string): string | null {
  const normalized = filePath.replace(/\\/g, "/").replace(/^\.\//, "");
  const match = normalized.match(/^src\/content\/docs\/(.+)\.(md|mdx)$/i);
  if (!match) return null;

  const withoutExt = match[1];
  if (withoutExt === "index") return "index";
  return withoutExt.replace(/\/index$/i, "");
}

/**
 * Parse raw `git log --name-status` output produced with GIT_LOG_ARGS.
 * Returns commits in the same order as git log (newest to oldest).
 */
export function parseGitLog(rawOutput: string): GitCommitRecord[] {
  const commits: GitCommitRecord[] = [];
  let current: GitCommitRecord | null = null;

  for (const rawLine of rawOutput.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith(`${COMMIT_MARKER}\x1f`)) {
      const parts = line.split("\x1f");
      current = {
        hash: parts[1] ?? "",
        date: parts[2] ?? "",
        author: parts[3] ?? "",
        subject: parts.slice(4).join("\x1f"),
        changes: [],
      };
      commits.push(current);
      continue;
    }

    if (!current) continue;

    const fields = line.split("\t");
    const status = fields[0] ?? "";
    if ((status.startsWith("R") || status.startsWith("C")) && fields.length >= 3) {
      current.changes.push({
        status,
        oldPath: fields[1],
        path: fields[2],
      });
    } else if (fields.length >= 2) {
      current.changes.push({
        status,
        path: fields[1],
      });
    }
  }

  return commits;
}

function createRedirectMap(redirects: Record<string, string>): Map<string, string> {
  const map = new Map<string, string>();
  for (const [from, to] of Object.entries(redirects)) {
    const fromSlug = stripEdgeSlashes(from);
    const toSlug = stripEdgeSlashes(to);
    if (fromSlug && toSlug && fromSlug !== toSlug) {
      map.set(fromSlug, toSlug);
    }
  }
  return map;
}

function isIgnoredCommit(commit: GitCommitRecord, config: ChangelogConfig): boolean {
  const authorLower = commit.author.toLowerCase();
  if (authorLower.includes("dependabot")) return true;
  if (config.ignoreAuthors.some((author) => author.toLowerCase() === authorLower)) {
    return true;
  }

  const hashLower = commit.hash.toLowerCase();
  if (config.ignoreCommits.some((prefix) => hashLower.startsWith(prefix.toLowerCase()))) {
    return true;
  }

  if (config.ignoreSubjectPrefixes.length > 0) {
    const pattern = config.ignoreSubjectPrefixes.map(escapeRegExp).join("|");
    const prefixRegex = new RegExp(`^(?:${pattern})(?:\\([^)]*\\))?:`, "i");
    if (prefixRegex.test(commit.subject.trim())) {
      return true;
    }
  }

  return false;
}

/**
 * Build grouped changelog entries from commits (newest to oldest) and current live docs.
 */
export function buildChangelog(
  commits: GitCommitRecord[],
  docsMap: Map<string, DocMeta>,
  redirects: Record<string, string> = REDIRECTS,
  config: ChangelogConfig = defaultConfig,
): ChangelogResult {
  // Pass 1 (newest -> oldest): build forward rename map across all commits.
  const renameMap = new Map<string, string>();
  for (const commit of commits) {
    for (const change of commit.changes) {
      if (!change.status.startsWith("R") || !change.oldPath) continue;
      const oldSlug = docPathToSlug(change.oldPath);
      const newSlug = docPathToSlug(change.path);
      if (oldSlug && newSlug && oldSlug !== newSlug && !renameMap.has(oldSlug)) {
        renameMap.set(oldSlug, newSlug);
      }
    }
  }

  const redirectMap = createRedirectMap(redirects);
  const ignoreSlugs = new Set(config.ignoreSlugs);

  const resolveCanonicalSlug = (rawPath: string): string | null => {
    const initialSlug = docPathToSlug(rawPath);
    if (!initialSlug) return null;

    let slug: string = initialSlug;
    const visited = new Set<string>();
    while (!visited.has(slug)) {
      visited.add(slug);
      const next: string | undefined = renameMap.get(slug) ?? redirectMap.get(slug);
      if (!next || next === slug) break;
      slug = next;
    }
    return slug;
  };

  interface MonthBucket {
    added: Map<string, ChangelogEntry>;
    updated: Map<string, ChangelogEntry>;
  }

  const seenSlugs = new Set<string>();
  const yearMap = new Map<number, Map<number, MonthBucket>>();
  let latestDate: Date | null = null;

  // Pass 2 (oldest -> newest): track first appearances across full history.
  for (let i = commits.length - 1; i >= 0; i--) {
    const commit = commits[i];
    const dateMatch = commit.date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!dateMatch) continue;

    const year = Number(dateMatch[1]);
    const month = Number(dateMatch[2]);
    if (month < 1 || month > 12) continue;

    const ignored = isIgnoredCommit(commit, config);

    for (const change of commit.changes) {
      if (change.status.startsWith("D")) continue;

      const canonicalSlug = resolveCanonicalSlug(change.path);
      if (!canonicalSlug || ignoreSlugs.has(canonicalSlug)) continue;

      const meta = docsMap.get(canonicalSlug);
      if (!meta) continue;

      const isFirstAppearance = !seenSlugs.has(canonicalSlug);
      seenSlugs.add(canonicalSlug);

      if (ignored) continue;

      let months = yearMap.get(year);
      if (!months) {
        months = new Map<number, MonthBucket>();
        yearMap.set(year, months);
      }

      let bucket = months.get(month);
      if (!bucket) {
        bucket = {
          added: new Map<string, ChangelogEntry>(),
          updated: new Map<string, ChangelogEntry>(),
        };
        months.set(month, bucket);
      }

      const entry: ChangelogEntry = {
        slug: canonicalSlug,
        title: meta.title,
        href: meta.href,
        section: meta.section,
      };

      if (isFirstAppearance) {
        bucket.added.set(canonicalSlug, entry);
        bucket.updated.delete(canonicalSlug);
      } else if (!bucket.added.has(canonicalSlug)) {
        bucket.updated.set(canonicalSlug, entry);
      }

      const commitDate = new Date(`${commit.date}T00:00:00.000Z`);
      if (!latestDate || commitDate > latestDate) {
        latestDate = commitDate;
      }
    }
  }

  const sortByTitle = (a: ChangelogEntry, b: ChangelogEntry) =>
    a.title.localeCompare(b.title, "ru");

  const years: ChangelogYear[] = [...yearMap.entries()]
    .sort(([a], [b]) => b - a)
    .map(([year, months]) => ({
      year,
      months: [...months.entries()]
        .sort(([a], [b]) => b - a)
        .map(([month, bucket]) => ({
          month,
          label: MONTH_NAMES[month - 1] ?? String(month),
          added: [...bucket.added.values()].sort(sortByTitle),
          updated: [...bucket.updated.values()].sort(sortByTitle),
        }))
        .filter((m) => m.added.length > 0 || m.updated.length > 0),
    }))
    .filter((y) => y.months.length > 0);

  return { years, latestDate };
}

export interface SectionGroup {
  section: string;
  items: ChangelogEntry[];
}

function pluralizeRu(count: number, one: string, few: string, many: string): string {
  const mod100 = count % 100;
  if (mod100 >= 11 && mod100 <= 14) return many;
  const mod10 = count % 10;
  if (mod10 === 1) return one;
  if (mod10 >= 2 && mod10 <= 4) return few;
  return many;
}

/**
 * Format Russian added/updated counts for month and year summaries.
 */
export function formatChangelogSummary(addedCount: number, updatedCount: number): string {
  const parts: string[] = [];
  if (addedCount > 0) {
    parts.push(`+${addedCount} ${pluralizeRu(addedCount, "новая", "новые", "новых")}`);
  }
  if (updatedCount > 0) {
    parts.push(
      `${updatedCount} ${pluralizeRu(updatedCount, "обновлена", "обновлены", "обновлено")}`,
    );
  }
  return parts.join(" · ");
}

/**
 * Group changelog entries by top-level section, sorted alphabetically in Russian.
 */
export function groupEntriesBySection(entries: ChangelogEntry[]): SectionGroup[] {
  const groups = new Map<string, ChangelogEntry[]>();
  for (const entry of entries) {
    const list = groups.get(entry.section);
    if (list) {
      list.push(entry);
    } else {
      groups.set(entry.section, [entry]);
    }
  }

  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b, "ru"))
    .map(([section, items]) => ({
      section,
      items: [...items].sort((a, b) => a.title.localeCompare(b.title, "ru")),
    }));
}

/**
 * Load metadata for all live, non-draft documentation pages on disk.
 */
export function loadCurrentDocs(docsRoot = resolve("src/content/docs")): Map<string, DocMeta> {
  const map = new Map<string, DocMeta>();

  for (const relPath of globSync("**/*.{md,mdx}", { cwd: docsRoot })) {
    const slug = docPathToSlug(`src/content/docs/${relPath}`);
    if (!slug) continue;

    const raw = readFileSync(join(docsRoot, relPath), "utf8");
    const { frontmatter } = parseFrontmatter(raw);
    if (frontmatter.draft === true) continue;

    const sidebarLabel =
      typeof frontmatter.sidebar === "object" &&
      frontmatter.sidebar !== null &&
      "label" in frontmatter.sidebar &&
      typeof frontmatter.sidebar.label === "string"
        ? frontmatter.sidebar.label
        : undefined;

    const rawTitle = typeof frontmatter.title === "string" ? frontmatter.title.trim() : "";
    const rawLabel = sidebarLabel?.trim() ?? "";
    const title = rawLabel || rawTitle || slug;

    map.set(slug, {
      title,
      href: slug === "index" ? "/" : `/${slug}/`,
      section: getSectionLabel(slug),
    });
  }

  return map;
}

/**
 * Generate the site changelog from git history. Caches results during production builds.
 */
export function getChangelog(): ChangelogResult {
  const isDev = Boolean(import.meta.env?.DEV);
  if (!isDev && cachedChangelog) {
    return cachedChangelog;
  }

  try {
    const rawGitLog = execFileSync("git", GIT_LOG_ARGS, {
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    });
    const commits = parseGitLog(rawGitLog);
    const docsMap = loadCurrentDocs();
    const result = buildChangelog(commits, docsMap, REDIRECTS, defaultConfig);
    if (!isDev) {
      cachedChangelog = result;
    }
    return result;
  } catch {
    return { years: [], latestDate: null };
  }
}
