/**
 * Shared "create a content pack with all the side effects" helper.
 *
 * Extracted from the POST /api/admin/content-packs route so other
 * ingest flows (Watchtower-from-URL, Watchtower-from-EPUB, future
 * daily-text pipelines) can create packs the same way the admin
 * create endpoint does — same scripture fill, same vocab ingest,
 * same compatible-game auto-instance seeding.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { fillScriptureTexts } from "@/lib/bible-verses";
import { ingestPackVocabulary } from "@/lib/vocabulary-ingest";

export interface CreatePackInput {
  title: string;
  source: "WATCHTOWER" | "OCLM" | "EVERGREEN" | "DAILY_TEXT";
  context: "EVERGREEN" | "MEETING_PREP" | "MEETING_LIVE" | "DAILY";
  sourceText?: string;
  vocabulary: string[];
  scriptures: Array<{ reference: string; text: string }>;
  keyPeople: string[];
  themes: string[];
  questions: unknown[];
  keyPhrases: string[];
  meetingWeekId?: string | null;
  issueLabel?: string;
  articleNumber?: number;
  themeScripture?: { reference: string };
  sourceUrl?: string;
  sourceDocId?: string;
  attribution?: string;
  publicationCode?: string;
  bibleReadingRange?: { reference: string };
  bibleReadingAssignment?: { reference: string };
  songs?: number[];
  sections?: Array<{
    kind: string;
    title: string;
    parts: Array<{ title: string; scenarioTag?: string }>;
  }>;
  /** DAILY_TEXT: the calendar date this entry is for (UTC midnight). */
  date?: Date | null;
  /** DAILY_TEXT: per-tier summaries. */
  commentByTier?: unknown;
  comment?: string | null;
  simplifiedComment?: string | null;
}

const ALWAYS_LIVE_GAMES = new Set([
  "quiet-listeners",
  "meeting-bingo",
  "tap-when-you-hear",
]);

/**
 * Monday of the week containing `d`, UTC midnight. `MeetingWeek.weekOf`
 * is unique per Monday, so every call for the same study week lands on
 * the same key regardless of what day-of-week the caller passed in.
 */
function mondayOf(d: Date): Date {
  const dow = d.getUTCDay();
  const delta = dow === 0 ? -6 : 1 - dow;
  return new Date(
    Date.UTC(
      d.getUTCFullYear(),
      d.getUTCMonth(),
      d.getUTCDate() + delta,
    ),
  );
}

/**
 * OCLM packs synthesise listening-game phrases from the imported
 * outline (part titles + ministry scenario tags), so Meeting Bingo
 * and Tap-When-You-Hear can auto-seed without admin curation.
 */
function derivedOclmKeyPhrases(data: CreatePackInput): string[] {
  const out = new Set<string>(data.keyPhrases);
  for (const s of data.sections ?? []) {
    for (const p of s.parts) {
      if (p.title) out.add(p.title);
      if (p.scenarioTag) out.add(p.scenarioTag);
    }
  }
  return [...out];
}

function isGameCompatible(
  slug: string,
  data: {
    source: string;
    vocabulary: string[];
    scriptures: unknown[];
    questions: unknown[];
    keyPeople: string[];
    keyPhrases: string[];
  },
): boolean {
  switch (slug) {
    case "bible-word-search":
      return data.vocabulary.length >= 5;
    case "scripture-memory-match":
      return data.scriptures.length >= 4;
    case "theocratic-trivia":
      return data.questions.length >= 5;
    case "who-am-i":
      return data.keyPeople.length >= 3;
    case "name-that-scripture":
      return data.scriptures.length >= 4;
    case "crossword":
      return data.vocabulary.length >= 4;
    case "cryptogram":
      return data.keyPhrases.length >= 3 || data.vocabulary.length >= 5;
    case "hangman":
      return data.vocabulary.length >= 5;
    case "quiet-listeners":
      return true;
    case "meeting-bingo":
      return data.keyPhrases.length >= 9;
    case "tap-when-you-hear":
      return data.keyPhrases.length >= 5 || data.vocabulary.length >= 5;
    case "meeting-maze":
      return data.source === "OCLM";
    case "coloring-page":
      return false;
    default:
      return false;
  }
}

/**
 * Create a ContentPack and run every side effect the admin create
 * endpoint runs. Vocab ingestion and game-instance seeding failures
 * are logged but do NOT fail pack creation — the pack is more
 * valuable than a perfectly seeded catalog on the first write.
 */
export async function createPackWithSideEffects(
  prisma: PrismaClient,
  data: CreatePackInput,
  opts: { generateInstances?: boolean } = {},
) {
  const generateInstances = opts.generateInstances !== false;

  const filledScriptures = await fillScriptureTexts(prisma, data.scriptures);

  // If the caller supplied a `date` on a meeting-shaped pack and did
  // NOT already supply a `meetingWeekId`, upsert a MeetingWeek for
  // the Monday of that week and link the pack to it. This is what
  // the user-facing `/meeting` page filters on (not pack.date), so
  // without the linkage the pack never shows up for members.
  let meetingWeekId = data.meetingWeekId || null;
  if (
    !meetingWeekId &&
    data.date &&
    (data.source === "WATCHTOWER" || data.source === "OCLM")
  ) {
    const monday = mondayOf(data.date);
    const week = await prisma.meetingWeek.upsert({
      where: { weekOf: monday },
      update: {},
      create: {
        weekOf: monday,
        title: `Week of ${monday.toLocaleDateString("en-US", {
          month: "long",
          day: "numeric",
          year: "numeric",
          timeZone: "UTC",
        })}`,
      },
    });
    meetingWeekId = week.id;
  }

  const contentPack = await prisma.contentPack.create({
    data: {
      title: data.title,
      source: data.source,
      context: data.context,
      sourceText: data.sourceText,
      vocabulary: data.vocabulary,
      scriptures: filledScriptures as unknown as Prisma.InputJsonValue,
      keyPeople: data.keyPeople,
      themes: data.themes,
      questions: data.questions as Prisma.InputJsonValue,
      keyPhrases: data.keyPhrases,
      meetingWeekId,
      issueLabel: data.issueLabel,
      articleNumber: data.articleNumber,
      themeScripture: data.themeScripture,
      sourceUrl: data.sourceUrl,
      sourceDocId: data.sourceDocId,
      attribution: data.attribution,
      publicationCode: data.publicationCode,
      bibleReadingRange: data.bibleReadingRange,
      bibleReadingAssignment: data.bibleReadingAssignment,
      songs: data.songs,
      sections: data.sections as Prisma.InputJsonValue | undefined,
      date: data.date ?? null,
      commentByTier: data.commentByTier as Prisma.InputJsonValue | undefined,
      comment: data.comment ?? null,
      simplifiedComment: data.simplifiedComment ?? null,
    },
  });

  try {
    await ingestPackVocabulary(prisma, contentPack.id, {
      vocabulary: data.vocabulary,
      keyPhrases: data.keyPhrases,
    });
  } catch (e) {
    console.error(
      "[vocab-ingest] failed for pack",
      contentPack.id,
      e instanceof Error ? e.message : String(e),
    );
  }

  if (generateInstances) {
    try {
      const games = await prisma.game.findMany({ where: { isActive: true } });
      const seedingData = {
        source: data.source,
        vocabulary: data.vocabulary,
        scriptures: filledScriptures,
        questions: data.questions,
        keyPeople: data.keyPeople,
        keyPhrases:
          data.source === "OCLM"
            ? derivedOclmKeyPhrases(data)
            : data.keyPhrases,
      };

      const instancesToCreate = [];
      for (const game of games) {
        if (!isGameCompatible(game.slug, seedingData)) continue;
        instancesToCreate.push({
          gameId: game.id,
          contentPackId: contentPack.id,
          context: ALWAYS_LIVE_GAMES.has(game.slug)
            ? "MEETING_LIVE"
            : data.context,
          title: `${game.title} — ${data.title}`,
        });
      }

      if (instancesToCreate.length > 0) {
        await prisma.gameInstance.createMany({ data: instancesToCreate });
      }
    } catch (e) {
      console.error(
        "[game-instances] failed for pack",
        contentPack.id,
        e instanceof Error ? e.message : String(e),
      );
    }
  }

  return contentPack;
}
