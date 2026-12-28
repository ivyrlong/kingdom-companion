import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { z } from "zod";
import { applyOclmBatchResponse } from "@/lib/oclm-batch-prompt";
import { createPackWithSideEffects } from "@/lib/content-pack-create";

export const runtime = "nodejs";

/**
 * POST /api/admin/oclm-prompt/from-epub/save
 * Body: { weeks: OclmWeekDraft[], response: string, issueLabel?: string,
 *         onlyIndexes?: number[] }
 *
 * `weeks` is what /from-epub returned. If `onlyIndexes` is set, only
 * those weeks' packs are created; otherwise every week in `weeks`
 * that got entries in the AI response becomes a pack.
 */

async function authorize() {
  const session = await auth();
  if (!session?.user || (session.user as { role?: string }).role !== "ADMIN") {
    return null;
  }
  return session;
}

const referenceSchema = z.object({
  citation: z.string().min(1),
  prose: z.string().optional(),
  embeddedQuestions: z
    .array(z.object({ label: z.string(), question: z.string() }))
    .optional(),
});

const itemSchema = z.object({
  key: z.string().min(1),
  kind: z.string().min(1),
  subheading: z.string().min(1),
  sourceText: z.string(),
  references: z.array(referenceSchema).default([]),
  scenarioTag: z.string().optional(),
});

const weekSchema = z.object({
  index: z.number().int().min(0),
  file: z.string().optional(),
  dateRange: z.string().min(1),
  weekOfIso: z.string().min(1),
  bibleReadingRange: z.string(),
  bibleReadingText: z.string().optional(),
  cbsAssignment: z.string().optional(),
  livingPartTitle: z.string().optional(),
  items: z.array(itemSchema).min(1),
});

const bodySchema = z.object({
  weeks: z.array(weekSchema).min(1).max(12),
  response: z.string().min(1),
  issueLabel: z.string().optional(),
  onlyIndexes: z.array(z.number().int().min(0)).optional(),
});

export async function POST(req: Request) {
  if (!(await authorize())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid input", details: parsed.error.flatten() },
      { status: 400 },
    );
  }
  const { weeks, response, issueLabel, onlyIndexes } = parsed.data;

  let batch;
  try {
    batch = applyOclmBatchResponse(
      weeks as Parameters<typeof applyOclmBatchResponse>[0],
      response,
    );
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to parse response." },
      { status: 400 },
    );
  }

  const indexFilter = onlyIndexes ? new Set(onlyIndexes) : null;

  const results: Array<{
    weekIndex: number;
    title: string;
    packId?: string;
    questions: number;
    missing: number;
    error?: string;
  }> = [];

  for (const r of batch) {
    if (indexFilter && !indexFilter.has(r.weekIndex)) continue;
    const title = `Life & Ministry · ${r.dateRange} · ${titleCase(r.bibleReadingRange)}`;

    if (r.questions.length === 0) {
      results.push({
        weekIndex: r.weekIndex,
        title,
        questions: 0,
        missing: r.missingKeys.length,
        error: "AI response had no entries for this week.",
      });
      continue;
    }

    // Make sure the Bible reading range lands in the scripture pool
    // even if the AI forgot to list it explicitly.
    const scriptures = [...r.scriptures];
    if (
      r.bibleReadingRange &&
      !scriptures.some(
        (s) =>
          s.reference.toLowerCase() === r.bibleReadingRange.toLowerCase(),
      )
    ) {
      scriptures.unshift({
        reference: titleCase(r.bibleReadingRange),
        text: "",
      });
    }

    try {
      const created = await createPackWithSideEffects(prisma, {
        title,
        source: "OCLM",
        context: "MEETING_PREP",
        date: new Date(r.weekOfIso),
        vocabulary: r.vocabulary,
        scriptures,
        keyPeople: r.keyPeople,
        themes: r.themes,
        questions: r.questions,
        keyPhrases: r.keyPhrases,
        bibleReadingRange: { reference: titleCase(r.bibleReadingRange) },
        issueLabel,
      });
      results.push({
        weekIndex: r.weekIndex,
        title,
        packId: created.id,
        questions: r.questions.length,
        missing: r.missingKeys.length,
      });
    } catch (e) {
      results.push({
        weekIndex: r.weekIndex,
        title,
        questions: 0,
        missing: r.missingKeys.length,
        error:
          e instanceof Error
            ? e.message
            : "Failed to create pack for this week.",
      });
    }
  }

  return NextResponse.json({ results });
}

/** "EZEKIEL 11-12" → "Ezekiel 11-12". Tiny helper so the pack title
 *  and scripture pool don't show up SHOUTING. */
function titleCase(s: string): string {
  return s.replace(/\b([A-Z])([A-Z]+)\b/g, (_, a, b) => a + b.toLowerCase());
}
