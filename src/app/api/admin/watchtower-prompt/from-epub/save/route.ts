import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { z } from "zod";
import { applyBatchResponse } from "@/lib/watchtower-batch-prompt";
import { createPackWithSideEffects } from "@/lib/content-pack-create";

export const runtime = "nodejs";

/**
 * POST /api/admin/watchtower-prompt/from-epub/save
 * Body: { articles: [...], response: string, issueLabel?: string }
 *
 * `articles` is what the /from-epub route returned to the client. We
 * trust the client's copy — the user typed the response, pasted it in,
 * and submitted; re-parsing the EPUB here would cost nothing but add
 * complexity (the client already paid the parse cost once).
 *
 * Returns a per-article result row so the admin UI can show which
 * articles got written, which were partial, and which were skipped.
 */

async function authorize() {
  const session = await auth();
  if (!session?.user || (session.user as { role?: string }).role !== "ADMIN") {
    return null;
  }
  return session;
}

const articleSchema = z.object({
  index: z.number().int().min(0),
  title: z.string().min(1),
  contextLabel: z.string().optional(),
  weekOfIso: z.string().optional(),
  themeReference: z.string().optional(),
  questions: z.array(z.string().min(1)).min(1),
  /** Printed question-number labels ("1", "3-4") parallel to
   *  questions[]. May be empty strings when the EPUB didn't print
   *  a number — or omitted entirely by older clients. */
  questionLabels: z.array(z.string()).optional(),
});

const bodySchema = z.object({
  articles: z.array(articleSchema).min(1).max(16),
  response: z.string().min(1),
  issueLabel: z.string().optional(),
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

  const { articles, response, issueLabel } = parsed.data;

  let batchResults;
  try {
    batchResults = applyBatchResponse(
      articles.map((a) => ({
        index: a.index,
        title: a.title,
        themeReference: a.themeReference,
        questions: a.questions,
      })),
      response,
    );
  } catch (e) {
    return NextResponse.json(
      {
        error:
          e instanceof Error ? e.message : "Failed to parse batch response.",
      },
      { status: 400 },
    );
  }

  // Create packs one by one. Any failure (DB, unique-violation on
  // title, etc.) is captured per article so the rest of the batch
  // still lands.
  const results: Array<{
    title: string;
    packId?: string;
    matched: number;
    missing: number;
    error?: string;
  }> = [];

  for (let i = 0; i < articles.length; i++) {
    const article = articles[i];
    const r = batchResults.find((x) => x.articleIndex === article.index);
    if (!r) {
      results.push({
        title: article.title,
        matched: 0,
        missing: article.questions.length,
        error: "No entries matched this article in the AI response.",
      });
      continue;
    }

    // Pack title is just the article title — the week date goes on
    // `pack.date` and the admin Manage tab's week nav picks it up
    // from there. Keeps titles scan-friendly.
    const title = article.title;
    const date = article.weekOfIso ? new Date(article.weekOfIso) : undefined;

    // Make sure the theme scripture is included in the game-side
    // scripture pool even when the AI forgot to repeat it.
    const scriptures = [...r.scriptures];
    if (
      article.themeReference &&
      !scriptures.some(
        (s) =>
          s.reference.toLowerCase() === article.themeReference!.toLowerCase(),
      )
    ) {
      scriptures.unshift({ reference: article.themeReference, text: "" });
    }

    // Stamp the printed question number onto each question's
    // `subheading` so the admin can still read "3-4" next to the
    // question text in the pack editor, even though the question
    // body itself is stripped of the prefix.
    const labels = article.questionLabels ?? [];
    const questionsWithLabels = r.updatedQuestions.map((q, i) => {
      const lbl = labels[i];
      return lbl ? { ...q, subheading: lbl } : q;
    });

    try {
      const created = await createPackWithSideEffects(prisma, {
        title,
        source: "WATCHTOWER",
        context: "MEETING_PREP",
        date,
        vocabulary: r.vocabulary,
        scriptures,
        keyPeople: r.keyPeople,
        themes: r.themes,
        questions: questionsWithLabels,
        keyPhrases: r.keyPhrases,
        themeScripture: article.themeReference
          ? { reference: article.themeReference }
          : undefined,
        issueLabel,
      });
      results.push({
        title,
        packId: created.id,
        matched: r.matched,
        missing: r.missing.length,
      });
    } catch (e) {
      results.push({
        title,
        matched: 0,
        missing: article.questions.length,
        error:
          e instanceof Error
            ? e.message
            : "Failed to create pack for this article.",
      });
    }
  }

  return NextResponse.json({ results });
}
