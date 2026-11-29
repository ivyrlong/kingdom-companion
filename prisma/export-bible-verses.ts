/**
 * One-shot: dump every BibleVerse row from the local DB as a single
 * SQL file that can be psql'd into prod to populate the catalog
 * without re-scraping WOL from the VPS.
 *
 * Usage:
 *   npx tsx prisma/export-bible-verses.ts
 *   → writes prisma/_bible-verses.sql
 */
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { writeFileSync } from "node:fs";
import path from "node:path";
import "dotenv/config";

const adapter = new PrismaPg({
  connectionString: process.env.DATABASE_URL!,
});
const prisma = new PrismaClient({ adapter });

function esc(s: string): string {
  return s.replace(/'/g, "''");
}

async function main() {
  const rows = await prisma.bibleVerse.findMany({
    orderBy: [
      { bookNumber: "asc" },
      { chapter: "asc" },
      { verse: "asc" },
    ],
    select: {
      id: true,
      translation: true,
      bookNumber: true,
      chapter: true,
      verse: true,
      text: true,
    },
  });

  const BATCH = 500;
  const lines: string[] = [
    "-- NWT BibleVerse data dump — load with:",
    "--   psql \"$DATABASE_URL\" -f _bible-verses.sql",
    "-- Idempotent: ON CONFLICT DO NOTHING on the composite unique key.",
    "BEGIN;",
  ];

  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH);
    lines.push(
      `INSERT INTO "BibleVerse" ("id", "translation", "bookNumber", "chapter", "verse", "text", "createdAt", "updatedAt") VALUES`,
    );
    const values = batch.map((r, j) => {
      const comma = j < batch.length - 1 ? "," : "";
      return `  ('${r.id}', '${esc(r.translation)}', ${r.bookNumber}, ${r.chapter}, ${r.verse}, '${esc(r.text)}', NOW(), NOW())${comma}`;
    });
    lines.push(...values);
    lines.push(
      `ON CONFLICT ("translation", "bookNumber", "chapter", "verse") DO NOTHING;`,
      "",
    );
  }

  lines.push("COMMIT;");

  const out = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\//, "")), "_bible-verses.sql");
  writeFileSync(out, lines.join("\n"), "utf8");
  console.log(`Wrote ${rows.length} rows across ${Math.ceil(rows.length / BATCH)} INSERTs → ${out}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
