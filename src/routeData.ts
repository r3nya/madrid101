import { defineRouteMiddleware } from "@astrojs/starlight/route-data";
import { getOldestCommitDate } from "@it-astro:content/git";
import { getCollection } from "astro:content";

import logoUrl from "./assets/logo-light.svg?url";
import { getChangelog } from "./lib/changelog.ts";

export const onRequest = defineRouteMiddleware(async (context) => {
  const { id, head } = context.locals.starlightRoute;
  if (id === "404") {
    context.locals.starlightRoute.head = head.filter(
      ({ tag, attrs }) => !(tag === "meta" && attrs?.name === "robots"),
    );
    context.locals.starlightRoute.head.push({
      tag: "meta",
      attrs: { name: "robots", content: "noindex,follow" },
    });
    return;
  }

  if (id === "changelog") {
    const { years, latestDate } = getChangelog();
    if (latestDate) {
      context.locals.starlightRoute.lastUpdated = latestDate;
    }
    const { toc } = context.locals.starlightRoute;
    if (toc && years.length > 0) {
      const [currentYear, ...pastYears] = years;
      toc.items.push({
        depth: 2,
        slug: `year-${currentYear.year}`,
        text: String(currentYear.year),
        children: currentYear.months.map((month) => ({
          depth: 3,
          slug: `month-${currentYear.year}-${month.month}`,
          text: month.label,
          children: [],
        })),
      });

      if (pastYears.length > 0) {
        toc.items.push({
          depth: 2,
          slug: "archive",
          text: "Прошлые годы",
          children: pastYears.map((year) => ({
            depth: 3,
            slug: `year-${year.year}`,
            text: String(year.year),
            children: [],
          })),
        });
      }
    }
  }

  const { lastUpdated } = context.locals.starlightRoute;
  const entry = context.locals.starlightRoute.entry.data;
  const isHomepage = !id || id === "index";
  // Reuse Starlight's canonical pathname and trailing-slash formatting.
  const canonicalUrl = head.find(({ tag, attrs }) => tag === "link" && attrs?.rel === "canonical")
    ?.attrs?.href;

  for (const tag of head) {
    if (tag.tag === "meta" && tag.attrs?.property === "og:type") {
      tag.attrs.content = isHomepage ? "website" : "article";
    }
  }

  // Get the URL of the generated image for the current page using its ID and
  // append the `.png` file extension.
  const ogImageUrl = new URL(`/og/${id || "index"}.png`, context.site);

  // Add the `<meta/>` tags for the Open Graph images.
  head.push({
    tag: "meta",
    attrs: { property: "og:image", content: ogImageUrl.href },
  });
  head.push({
    tag: "meta",
    attrs: { property: "og:image:width", content: "1200" },
  });
  head.push({
    tag: "meta",
    attrs: { property: "og:image:height", content: "630" },
  });
  head.push({
    tag: "meta",
    attrs: { name: "twitter:image", content: ogImageUrl.href },
  });

  // Add robots meta tag
  if (entry?.robots) {
    head.push({
      tag: "meta",
      attrs: { name: "robots", content: entry.robots },
    });
  }

  const publisher = {
    "@type": "Organization",
    name: "Madrid 101",
    url: context.site?.href,
    logo: {
      "@type": "ImageObject",
      url: new URL(logoUrl, context.site).href,
    },
  };
  const commonData = {
    "@context": "https://schema.org",
    description: entry.description || "FAQ по Мадриду для номадов и эмигрантов",
    url: canonicalUrl,
    image: ogImageUrl.href,
    publisher,
    inLanguage: "ru",
  };
  const structuredData = isHomepage
    ? { ...commonData, "@type": "WebSite", name: "Madrid 101" }
    : {
        ...commonData,
        "@type": "Article",
        headline: entry.title,
        // Starlight's lastUpdated honors a frontmatter override.
        datePublished: (await getOldestCommitDate("docs", id)).toISOString(),
        ...(lastUpdated && { dateModified: lastUpdated.toISOString() }),
        author: { "@type": "Organization", name: "Madrid 101", url: context.site?.href },
        mainEntityOfPage: { "@type": "WebPage", "@id": canonicalUrl },
        isPartOf: { "@type": "WebSite", name: "Madrid 101", url: context.site?.href },
      };

  head.push({
    tag: "script",
    attrs: { type: "application/ld+json" },
    content: JSON.stringify(structuredData).replace(/</g, "\\u003c"),
  });

  if (!isHomepage) {
    const docs = await getCollection("docs", ({ data }) => !data.draft);
    const segments = id.split("/");
    const breadcrumbs = ["index", ...segments.map((_, i) => segments.slice(0, i + 1).join("/"))]
      .map((id) => docs.find((doc) => doc.id === id))
      .filter((doc) => doc !== undefined);

    head.push({
      tag: "script",
      attrs: { type: "application/ld+json" },
      content: JSON.stringify({
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        itemListElement: breadcrumbs.map((doc, i) => ({
          "@type": "ListItem",
          position: i + 1,
          name: doc.data.title,
          item: new URL(doc.id === "index" ? "/" : `/${doc.id}/`, context.site).href,
        })),
      }).replace(/</g, "\\u003c"),
    });
  }
});
