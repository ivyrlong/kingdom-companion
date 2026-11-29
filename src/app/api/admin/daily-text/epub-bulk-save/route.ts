/**
 * POST /api/admin/daily-text/epub-bulk-save
 *
 * Takes:
 *   { drafts: [{date, scriptureRef, scriptureText}], paraphrases: "..." }
 *
 * - `drafts` is the subset of extracted EPUB drafts the admin wants to
 *   save (one day = one DAILY_TEXT ContentPack).
 * - `paraphrases` is the raw JSON string the admin pasted back from
 *   ChatGPT/Claude after running the bulk prompt.
 *
 * For every date present in BOTH lists, this route calls
 * `createOrReplaceDailyText` with the matched tier summaries. Dates
 * that appear in only one list are reported per-row so the admin can
 * see what was skipped and why.
 *
 * No publication prose is ever persisted — the drafts' scripture text
 * is reflowed through the BibleVerse catalog inside
 * `createOrReplaceDailyText`.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import {
  applyPastedBulkDailyText,
  createOrReplaceDailyText,
} from "@/lib/daily-text";

export const runtime = "nodejs";

const bodySchema = z.object({
  drafts: z
    .array(
      z.object({
        date: z.string().min(10), // ISO
        scriptureRef: z.string().min(1),
        // Scripture text may be empty when the EPUB page is citation-only
        // (no inline quote before the em-dash). `fillScriptureTexts`
        // backfills it from the BibleVerse catalog, so empty is fine.
        scriptureText: z.string().default(""),
      }),
    )
    .min(1),
  paraphrases: z.string().min(2),
});

interface RowResult {
  date: string;
  status: "created" | "replaced" | "no-paraphrase" | "error";
  message?: string;
  instancesCreated?: number;
  overLengthTiers?: string[];
  missingTiers?: string[];
}

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user || (session.user as { role?: string }).role !== "ADMIN") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const json = await req.json().catch(() => null);
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid input", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  let applied;
  try {
    applied = applyPastedBulkDailyText(parsed.data.paraphrases);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Could not parse paraphrases" },
      { status: 400 },
    );
  }

  const results: RowResult[] = [];
  let created = 0;
  let replaced = 0;
  let skipped = 0;

  for (const draft of parsed.data.drafts) {
    const iso = draft.date.slice(0, 10);
    const match = applied.entries.get(iso);
    if (!match) {
      results.push({
        date: iso,
        status: "no-paraphrase",
        message: "No matching entry in pasted paraphrases",
      });
      skipped += 1;
      continue;
    }

    try {
      const res = await createOrReplaceDailyText({
        date: new Date(iso + "T00:00:00Z"),
        scriptureRef: draft.scriptureRef,
        scriptureText: draft.scriptureText,
        commentByTier: match.commentByTier,
      });
      if (res.replaced) replaced += 1;
      else created += 1;
      results.push({
        date: iso,
        status: res.replaced ? "replaced" : "created",
        instancesCreated: res.instancesCreated,
        overLengthTiers: match.overLengthTiers.length
          ? match.overLengthTiers
          : undefined,
        missingTiers: match.missingTiers.length
          ? match.missingTiers
          : undefined,
      });
    } catch (e) {
      results.push({
        date: iso,
        status: "error",
        message: e instanceof Error ? e.message : "Failed to save",
      });
    }
  }

  return NextResponse.json({
    total: parsed.data.drafts.length,
    created,
    replaced,
    skipped,
    unusableParaphrases: applied.unusable,
    orphanedParaphrases: applied.orphaned,
    results,
  });
}
