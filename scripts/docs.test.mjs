import { globSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { checkSidebarOrder, parseFrontmatterMeta } from "./sort-sidebar.mjs";

const DOCS_DIR = resolve("src/content/docs");
const ASTRO_CONFIG = resolve("astro.config.mjs");

const LEGACY_IMAGES = new Set([
  "src/assets/images/tarjeta_azul.png",
  "src/assets/images/tarjeta_infantil.png",
  "src/assets/images/tarjeta_multi.png",
  "src/assets/images/tarjeta_personal.png",
  "src/content/docs/documents/pics/image1.png",
  "src/content/docs/documents/pics/image2.png",
  "src/content/docs/documents/pics/image3.png",
  "src/content/docs/documents/pics/image4.png",
  "src/content/docs/documents/pics/image5.png",
  "src/content/docs/transport/pics/combinado-cercanias-ticket.png",
  "src/content/docs/transport/pics/goto_details.jpeg",
]);

const docFiles = globSync("**/*.{md,mdx}", { cwd: DOCS_DIR }).sort();

function parseDoc(relPath) {
  const fullPath = resolve(DOCS_DIR, relPath);
  const raw = readFileSync(fullPath, "utf8");
  const match = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  const frontmatter = match?.[1] ?? "";
  const body = match?.[2] ?? raw;
  const meta = parseFrontmatterMeta(raw);
  const bodyNoCode = body.replace(/```[\s\S]*?```/g, "");
  return { relPath, fullPath, raw, frontmatter, body, bodyNoCode, meta };
}

const docs = docFiles.map(parseDoc);

describe("docs repository invariants", () => {
  it.each(docs)("$relPath uses kebab-case path segments", ({ relPath }) => {
    const segments = relPath.replace(/\.(md|mdx)$/, "").split("/");
    for (const seg of segments) {
      expect(seg).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    }
  });

  it.each(docs.filter((d) => d.relPath.endsWith(".mdx")))(
    "$relPath uses MDX only when importing or rendering JSX components",
    ({ bodyNoCode }) => {
      const hasImport = /^import\s+/m.test(bodyNoCode);
      const hasJsx = /<[A-Z][A-Za-z0-9]*\b/.test(bodyNoCode);
      expect(hasImport || hasJsx).toBe(true);
    },
  );

  it.each(docs)("$relPath contains no <script> or <style> tags", ({ bodyNoCode }) => {
    expect(bodyNoCode).not.toMatch(/<script\b/i);
    expect(bodyNoCode).not.toMatch(/<style\b/i);
  });

  it("uses no global CSS files or customCss config", () => {
    expect(globSync("**/*.css", { cwd: resolve("src") })).toEqual([]);
    const astroConfig = readFileSync(ASTRO_CONFIG, "utf8");
    expect(astroConfig).not.toMatch(/\bcustomCss\b/);
  });

  it.each(docs)(
    "$relPath has required frontmatter (title, description, YYYY-MM-DD lastUpdated, not draft, sidebar.label for long titles)",
    ({ frontmatter, meta }) => {
      expect(frontmatter).not.toMatch(/^draft:\s*true\b/m);
      expect(meta.title.length).toBeGreaterThan(0);
      const descMatch = frontmatter.match(/^description:\s*(.+)$/m);
      expect(descMatch?.[1]?.trim().replace(/^["']|["']$/g, "").length ?? 0).toBeGreaterThan(0);
      const luMatch = frontmatter.match(/^lastUpdated:\s*(.+)$/m);
      expect(luMatch?.[1]?.trim()).toMatch(/^["']?\d{4}-\d{2}-\d{2}["']?$/);
      if (meta.title.length > 50) {
        expect(meta.label).toBeTruthy();
      }
    },
  );

  it.each(docs)("$relPath has no extra H1 headings or empty headings", ({ bodyNoCode }) => {
    expect(bodyNoCode).not.toMatch(/^#\s+/m);
    expect(bodyNoCode).not.toMatch(/^#{1,6}\s*$/m);
  });

  it.each(docs)(
    "$relPath uses root-relative internal page links, non-empty targets, and descriptive link text",
    ({ bodyNoCode }) => {
      expect(bodyNoCode).not.toMatch(/\[[^\]]+\]\(\s*\)/);
      for (const match of bodyNoCode.matchAll(/(?<!!)\[([^\]]+)\]\(([^)]+)\)/g)) {
        const label = match[1].trim();
        const target = match[2].trim();
        expect(label).not.toMatch(/^https?:\/\//i);
        expect(target).toMatch(/^(?:\/|#|https?:\/\/|mailto:|tel:)/i);
      }
    },
  );

  it.each(docs)(
    "$relPath contains no bare URLs or unlinked Spanish phone numbers",
    ({ bodyNoCode }) => {
      for (const line of bodyNoCode.split("\n")) {
        if (/^\s*import\s/.test(line)) continue;
        const withoutUrlsAndCode = line
          .replace(/\[[^\]]*\]\([^)]+\)/g, "")
          .replace(/href=["'][^"']+["']/g, "")
          .replace(/`[^`]+`/g, "");
        expect(withoutUrlsAndCode).not.toMatch(/https?:\/\/[^\s)>"]+/i);

        const withoutJsxAttrs = withoutUrlsAndCode.replace(/[a-zA-Z-]+=["'][^"']*["']/g, "");
        expect(withoutJsxAttrs).not.toMatch(
          /(?:\+34[\s-]?\d{2,3}[\s-]?\d{2,3}|\b[6789]\d{2}[\s-]\d{3}[\s-]\d{3}\b)/,
        );
      }
    },
  );

  it.each(docs)(
    "$relPath writes dates in Russian prose instead of ISO/numeric dates",
    ({ bodyNoCode }) => {
      const prose = bodyNoCode.replace(/`[^`]+`/g, "").replace(/https?:\/\/[^\s)>"]+/g, "");
      expect(prose).not.toMatch(/\b\d{4}-\d{2}-\d{2}\b/);
      expect(prose).not.toMatch(/\b\d{2}\.\d{2}\.\d{4}\b/);
    },
  );

  it.each(docs)("$relPath images have non-empty alt text", ({ bodyNoCode }) => {
    for (const match of bodyNoCode.matchAll(/!\[([^\]]*)\]\([^)]+\)/g)) {
      expect(match[1].trim().length).toBeGreaterThan(0);
    }
  });

  it("enforces image size <= 512 KB and modern formats for newly added images", () => {
    const assetsImages = globSync("assets/**/*.{png,jpg,jpeg,webp,avif,gif,svg}", {
      cwd: resolve("src"),
    }).map((f) => `src/${f}`);
    const docsImages = globSync("**/*.{png,jpg,jpeg,webp,avif,gif,svg}", { cwd: DOCS_DIR }).map(
      (f) => `src/content/docs/${f}`,
    );
    for (const rel of [...assetsImages, ...docsImages]) {
      const sizeBytes = statSync(resolve(rel)).size;
      expect(sizeBytes, `${rel} exceeds 512 KB`).toBeLessThanOrEqual(512 * 1024);
      if (!LEGACY_IMAGES.has(rel)) {
        expect(rel, `${rel} should use .webp, .avif, or .svg`).toMatch(/\.(webp|avif|svg)$/i);
      }
    }
  });

  it("keeps sidebar.order sorted (Latin A-Z then Cyrillic А-Я) in autogenerated directories", () => {
    expect(checkSidebarOrder()).toEqual([]);
  });
});

describe("provider guide structural invariants", () => {
  it("telecom.mdx follows heading, badge, and LinkCard structure", () => {
    const { bodyNoCode } = parseDoc("housing/providers/telecom.mdx");
    expect(bodyNoCode).toMatch(
      /^import\s+\{[^}]*\bBadge\b[^}]*\bLinkCard\b[^}]*\}\s+from\s+["']@astrojs\/starlight\/components["']/m,
    );

    const operatorMatches = [...bodyNoCode.matchAll(/^####\s+(.+)$/gm)];
    expect(operatorMatches.length).toBeGreaterThan(0);

    for (let i = 0; i < operatorMatches.length; i++) {
      const heading = operatorMatches[i][1];
      expect(heading).not.toMatch(/<[^>]+>/);
      const start = operatorMatches[i].index;
      const end = i + 1 < operatorMatches.length ? operatorMatches[i + 1].index : bodyNoCode.length;
      const section = bodyNoCode.slice(start, end);

      const badges = [...section.matchAll(/<Badge\b([^>]*)\/>/g)];
      expect(badges.length).toBeLessThanOrEqual(4);
      for (const badge of badges) {
        const attrs = badge[1];
        expect(attrs).toMatch(/text=["'][^"']+["']/);
        expect(attrs).toMatch(/size=["']small["']/);
        expect(attrs).toMatch(/variant=["'](?:success|note|tip|caution)["']/);
      }
      expect(section).toMatch(/<LinkCard\b[^>]*href=["']https?:\/\/[^"']+["']/);
    }
  });

  it("utilities.mdx links the CNMC comparator and lists all 4 TUR suppliers", () => {
    const { bodyNoCode } = parseDoc("housing/providers/utilities.mdx");
    expect(bodyNoCode).toContain("https://comparador.cnmc.gob.es/");
    for (const supplier of ["Baser", "Comercializadora Regulada", "Curenergía", "Energía XXI"]) {
      expect(bodyNoCode).toContain(supplier);
    }
  });
});
