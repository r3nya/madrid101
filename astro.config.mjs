import sitemap from "@astrojs/sitemap";
import starlight from "@astrojs/starlight";
import contentUtils from "@inox-tools/content-utils";
import { defineConfig } from "astro/config";
import compress from "astro-compress";
import starlightLinksValidator from "starlight-links-validator";
import { fileURLToPath } from "node:url";

import { createSitemapSerializer } from "./scripts/sitemap.mjs";
import { SITE_CONFIG } from "./src/data/config.ts";
import { REDIRECTS } from "./src/data/redirects.ts";

// https://astro.build/config
export default defineConfig({
  site: "https://madrid101.xyz/",
  redirects: REDIRECTS,
  build: {
    inlineStylesheets: "auto",
  },
  vite: {
    build: {
      cssCodeSplit: true,
    },
  },
  integrations: [
    contentUtils(),
    starlight({
      // Use the route data middleware to add the Open Graph images.
      routeMiddleware: "./src/routeData.ts",
      components: {
        Sidebar: "./src/components/Sidebar.astro",
      },
      plugins: [starlightLinksValidator()],
      title: "Madrid 101",
      favicon: "/favicon.ico",
      head: [
        {
          tag: "link",
          attrs: {
            rel: "apple-touch-icon",
            sizes: "180x180",
            href: "/apple-touch-icon.png",
          },
        },
        {
          tag: "link",
          attrs: {
            rel: "icon",
            type: "image/png",
            sizes: "32x32",
            href: "/favicon-32x32.png",
          },
        },
        {
          tag: "link",
          attrs: {
            rel: "icon",
            type: "image/png",
            sizes: "16x16",
            href: "/favicon-16x16.png",
          },
        },
        {
          tag: "link",
          attrs: {
            rel: "manifest",
            href: "/site.webmanifest",
          },
        },
        {
          tag: "link",
          attrs: {
            rel: "sitemap",
            href: "/sitemap-index.xml",
          },
        },
        {
          tag: "meta",
          attrs: {
            name: "yandex-verification",
            content: "99657cbd8b636aa4",
          },
        },

        {
          tag: "meta",
          attrs: {
            name: "google-adsense-account",
            content: "ca-pub-9137609528971569",
          },
        },
        {
          tag: "meta",
          attrs: {
            name: "theme-color",
            content: "#40224e",
          },
        },
        {
          tag: "meta",
          attrs: {
            name: "language",
            content: "ru",
          },
        },
        {
          tag: "meta",
          attrs: {
            "http-equiv": "content-language",
            content: "ru",
          },
        },
      ],
      social: [
        {
          icon: "github",
          label: "GitHub",
          href: SITE_CONFIG.github,
        },
        {
          icon: "heart",
          label: "Поддержать гайд",
          href: "https://buymeacoffee.com/madrid101",
        },
        // {
        //   icon: "telegram",
        //   label: "Telegram chat",
        //   href: "https://t.me/+4ccS_x5DADAwMjM6",
        // },
      ],
      locales: { root: { label: "Русский", lang: "ru" } },
      lastUpdated: true,
      sidebar: [
        {
          label: "📄 Документы",
          collapsed: true,
          items: [{ autogenerate: { directory: "documents" } }],
        },
        {
          label: "🏠 Жильё и быт",
          collapsed: true,
          items: [
            {
              label: "Районы города",
              link: "housing/districts",
            },
            { label: "Стоимость жизни", link: "housing/cost-of-living" },
            { label: "Как снять жильё", link: "housing/resources" },
            { label: "Долгосрочная аренда", link: "housing/long-term-rental" },
            {
              label: "Краткосрочная аренда",
              link: "housing/short-term-rental",
            },
            { label: "Коливинг", link: "housing/co-living" },
            {
              label: "Провайдеры",
              items: [{ autogenerate: { directory: "housing/providers" } }],
            },
            {
              label: "Сортировка бытовых отходов",
              link: "housing/waste-sorting",
            },
          ],
        },
        {
          label: "🏥 Медицина",
          collapsed: true,
          items: [{ autogenerate: { directory: "healthcare" } }],
        },
        {
          label: "💰 Финансы и налоги",
          collapsed: true,
          items: [
            { autogenerate: { directory: "finance" } },
            { autogenerate: { directory: "taxes" } },
          ],
        },
        {
          label: "🎓 Язык и образование",
          collapsed: true,
          items: [
            {
              label: "Испанский язык",
              items: [{ autogenerate: { directory: "spanish" } }],
            },
            { autogenerate: { directory: "education" } },
          ],
        },
        {
          label: "🚗 Транспорт",
          collapsed: true,
          items: [
            {
              label: "Общественный транспорт",
              link: "transport/public",
            },
            {
              label: "Транспортные карты",
              link: "transport/transport-cards",
            },
            {
              label: "Автомобилистам",
              items: [{ autogenerate: { directory: "transport/auto" } }],
            },
            {
              label: "Велосипедистам",
              link: "transport/bike",
            },
            {
              label: "Каршеринг",
              link: "transport/carsharing",
            },
            {
              label: "Мотошеринг",
              link: "transport/motosharing",
            },
            {
              label: "Такси",
              link: "transport/taxi",
            },
            {
              label: "Поезда",
              link: "transport/trains",
            },
          ],
        },
        {
          label: "🫒 Еда",
          collapsed: true,
          items: [{ autogenerate: { directory: "food" } }],
        },
        {
          label: "🧞 Услуги и сервисы",
          collapsed: true,
          items: [{ autogenerate: { directory: "services" } }],
        },
        {
          label: "🧘 Досуг",
          collapsed: true,
          items: [
            {
              label: "Спорт",
              items: [{ autogenerate: { directory: "spare-time/sport" } }],
            },
            {
              label: "Футбол",
              items: [
                {
                  label: "Билеты на футбол",
                  link: "spare-time/football-tickets",
                },
                {
                  label: "Клубы",
                  collapsed: true,
                  items: [{ autogenerate: { directory: "spare-time/football" } }],
                },
              ],
            },
            {
              label: "Культура",
              items: [{ autogenerate: { directory: "spare-time/culture" } }],
            },
            {
              label: "Парки и аттракционы",
              link: "spare-time/theme-parks",
            },
            {
              label: "Книги на русском языке",
              link: "spare-time/russian-books",
            },
            {
              label: "Хобби",
              collapsed: true,
              items: [
                {
                  label: "Airsoft",
                  items: [{ autogenerate: { directory: "spare-time/airsoft" } }],
                },
                {
                  label: "Хакерспейсы",
                  link: "spare-time/hackerspaces",
                },
                {
                  label: "Сбор грибов",
                  link: "spare-time/mushroom-foraging",
                },
                { label: "420", link: "spare-time/x-420" },
              ],
            },
          ],
        },
        {
          label: "💬 Чаты",
          link: "chats",
        },
      ],
    }),
    sitemap({
      serialize: createSitemapSerializer(
        fileURLToPath(new URL("./src/content/docs/", import.meta.url)),
      ),
    }),
    compress(),
  ],
});
