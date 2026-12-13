# Madrid 101

Русскоязычный справочник о жизни в Мадриде: https://madrid101.xyz/

Статьи лежат в `src/content/docs/` (Markdown / MDX на Astro + Starlight). Редакционные принципы — в [`AGENTS.md`](./AGENTS.md).

## Как внести правку

```bash
npm install
npm run dev          # локальный сервер на http://localhost:4321
```

Перед открытием PR:

```bash
npm run format       # автоформатирование (Oxfmt)
npm run sort-sidebar # обновить порядок страниц, если добавили или переименовали файл
npm run check        # ESLint, форматирование и проверки контента
npm run build        # сборка сайта и проверка внутренних ссылок
```
