import { execFileSync } from "node:child_process";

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

export interface RecentChangeEntry extends ChangelogEntry {
  kind: "added" | "updated";
  date: string;
  dateLabel: string;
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

const MONTH_GENITIVE_NAMES = [
  "января",
  "февраля",
  "марта",
  "апреля",
  "мая",
  "июня",
  "июля",
  "августа",
  "сентября",
  "октября",
  "ноября",
  "декабря",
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

let cachedCommits: GitCommitRecord[] | null = null;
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

interface ChronologicalEvent {
  entry: ChangelogEntry;
  year: number;
  month: number;
  date: string;
  isFirstAppearance: boolean;
}

function collectChronologicalEvents(
  commits: GitCommitRecord[],
  docsMap: Map<string, DocMeta>,
  redirects: Record<string, string>,
  config: ChangelogConfig,
): ChronologicalEvent[] {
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

  const seenSlugs = new Set<string>();
  const events: ChronologicalEvent[] = [];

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

      events.push({
        entry: {
          slug: canonicalSlug,
          title: meta.title,
          href: meta.href,
          section: meta.section,
        },
        year,
        month,
        date: commit.date,
        isFirstAppearance,
      });
    }
  }

  return events;
}

/**
 * Format an ISO YYYY-MM-DD date into a short Russian label (e.g. "13 декабря").
 */
export function formatRussianShortDate(isoDate: string, referenceYear: number): string {
  const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return isoDate;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const monthLabel = MONTH_GENITIVE_NAMES[month - 1];
  if (!monthLabel) return isoDate;

  return year === referenceYear ? `${day} ${monthLabel}` : `${day} ${monthLabel} ${year}`;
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
  interface MonthBucket {
    added: Map<string, ChangelogEntry>;
    updated: Map<string, ChangelogEntry>;
  }

  const events = collectChronologicalEvents(commits, docsMap, redirects, config);
  const yearMap = new Map<number, Map<number, MonthBucket>>();
  let latestDate: Date | null = null;

  for (const event of events) {
    let months = yearMap.get(event.year);
    if (!months) {
      months = new Map<number, MonthBucket>();
      yearMap.set(event.year, months);
    }

    let bucket = months.get(event.month);
    if (!bucket) {
      bucket = {
        added: new Map<string, ChangelogEntry>(),
        updated: new Map<string, ChangelogEntry>(),
      };
      months.set(event.month, bucket);
    }

    const { slug } = event.entry;
    if (event.isFirstAppearance) {
      bucket.added.set(slug, event.entry);
      bucket.updated.delete(slug);
    } else if (!bucket.added.has(slug)) {
      bucket.updated.set(slug, event.entry);
    }

    const commitDate = new Date(`${event.date}T00:00:00.000Z`);
    if (!latestDate || commitDate > latestDate) {
      latestDate = commitDate;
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

/**
 * Return the latest deduplicated added/updated pages in reverse chronological order.
 */
export function buildRecentChanges(
  commits: GitCommitRecord[],
  docsMap: Map<string, DocMeta>,
  limit = 4,
  redirects: Record<string, string> = REDIRECTS,
  config: ChangelogConfig = defaultConfig,
): RecentChangeEntry[] {
  if (limit <= 0) return [];

  const events = collectChronologicalEvents(commits, docsMap, redirects, config);
  if (events.length === 0) return [];

  const firstMonthBySlug = new Map<string, string>();
  for (const event of events) {
    if (event.isFirstAppearance) {
      firstMonthBySlug.set(event.entry.slug, `${event.year}-${event.month}`);
    }
  }

  const referenceYear = events[events.length - 1].year;
  const seen = new Set<string>();
  const recent: RecentChangeEntry[] = [];

  for (let i = events.length - 1; i >= 0 && recent.length < limit; i--) {
    const event = events[i];
    if (seen.has(event.entry.slug)) continue;
    seen.add(event.entry.slug);

    const isAdded = firstMonthBySlug.get(event.entry.slug) === `${event.year}-${event.month}`;
    recent.push({
      ...event.entry,
      kind: isAdded ? "added" : "updated",
      date: event.date,
      dateLabel: formatRussianShortDate(event.date, referenceYear),
    });
  }

  return recent;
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

export interface CollectionDocEntry {
  id: string;
  data: {
    title: string;
    draft?: boolean;
    sidebar?: {
      label?: string;
    };
  };
}

/**
 * Build a metadata lookup map from Astro's `docs` content collection entries.
 */
export function buildDocsMap(docs: readonly CollectionDocEntry[]): Map<string, DocMeta> {
  const map = new Map<string, DocMeta>();

  for (const doc of docs) {
    if (doc.data.draft === true) continue;

    const rawSlug = stripEdgeSlashes(doc.id);
    if (!rawSlug) continue;
    const slug = rawSlug === "index" ? "index" : rawSlug.replace(/\/index$/i, "");

    const title = doc.data.sidebar?.label?.trim() || doc.data.title.trim() || slug;

    map.set(slug, {
      title,
      href: slug === "index" ? "/" : `/${slug}/`,
      section: getSectionLabel(slug),
    });
  }

  return map;
}

function getParsedCommits(): GitCommitRecord[] {
  const isDev = Boolean(import.meta.env?.DEV);
  if (!isDev && cachedCommits) {
    return cachedCommits;
  }

  const rawGitLog = execFileSync("git", GIT_LOG_ARGS, {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  const commits = parseGitLog(rawGitLog);
  if (!isDev) {
    cachedCommits = commits;
  }
  return commits;
}

/**
 * Generate the site changelog from git history. Caches results during production builds.
 */
export function getChangelog(docs: readonly CollectionDocEntry[]): ChangelogResult {
  const isDev = Boolean(import.meta.env?.DEV);
  if (!isDev && cachedChangelog) {
    return cachedChangelog;
  }

  try {
    const commits = getParsedCommits();
    const docsMap = buildDocsMap(docs);
    const result = buildChangelog(commits, docsMap, REDIRECTS, defaultConfig);
    if (!isDev) {
      cachedChangelog = result;
    }
    return result;
  } catch {
    return { years: [], latestDate: null };
  }
}

/**
 * Return the latest deduplicated added/updated pages from git history.
 */
export function getRecentChanges(
  docs: readonly CollectionDocEntry[],
  limit = 4,
): RecentChangeEntry[] {
  try {
    const commits = getParsedCommits();
    const docsMap = buildDocsMap(docs);
    return buildRecentChanges(commits, docsMap, limit, REDIRECTS, defaultConfig);
  } catch {
    return [];
  }
}
