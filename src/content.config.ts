import { defineCollection } from "astro:content";
import { docsSchema } from "@astrojs/starlight/schema";
import { glob } from "astro/loaders";
import { z } from "astro/zod";

export const collections = {
  docs: defineCollection({
    loader: glob({ pattern: "**/*.{md,mdx}", base: "./src/content/docs" }),
    schema: docsSchema({
      extend: z.object({
        description: z.string().min(1),
        lastUpdated: z.date(),
        robots: z.string().optional(),
      }),
    }),
  }),
};
