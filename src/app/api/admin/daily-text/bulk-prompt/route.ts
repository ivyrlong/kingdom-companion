/**
 * POST /api/admin/daily-text/bulk-prompt
 *
 * Builds the single-paste AI prompt for a batch of daily-text drafts
 * the admin selected. Separate endpoint from /epub-parse because the
 * admin may slice the full-year extraction into month-sized batches
 * (one prompt per batch keeps each AI paste under practical limits).
 *
 * This is server-side only because `buildBulkDailyTextPrompt` lives in
 * `daily-text.ts`, which transitively imports the Prisma client — the
 * module can't load in the browser.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { buildBulkDailyTextPrompt } from "@/lib/daily-text";

export const runtime = "nodejs";

const bodySchema = z.object({
  entries: z
    .array(
      z.object({
        date: z.string().min(10),
        scriptureRef: z.string().min(1),
        scriptureText: z.string().min(1),
        sourceComment: z.string().min(1),
      }),
    )
    .min(1)
    .max(40), // practical cap: beyond this the AI output often truncates
});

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

  const prompt = buildBulkDailyTextPrompt(parsed.data.entries);
  return NextResponse.json({ prompt, entryCount: parsed.data.entries.length });
}
