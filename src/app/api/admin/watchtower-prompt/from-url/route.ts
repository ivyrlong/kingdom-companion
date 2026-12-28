import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { importPackFromWolUrl } from "@/lib/wol-import";
import { buildPrompt, applyPastedResponse } from "@/lib/watchtower-prompt";
import { createPackWithSideEffects } from "@/lib/content-pack-create";

/**
 * Watchtower AI assistant — URL-first variant.
 *
 * Tighter loop than `/api/admin/watchtower-prompt/[id]`: the admin
 * pastes a WOL URL, gets the generated prompt immediately (no pack
 * creation yet), runs it through ChatGPT/Claude web, and pastes the
 * JSON reply back. On that second call we re-import from the URL
 * (idempotent — the article doesn't change), merge in the AI answers,
 * and create the Watchtower pack with everything in one shot.
 *
 * Why re-import on save? Cheaper and simpler than persisting the
 * step-1 draft server-side; the WOL article is stable, and this
 * keeps the two calls stateless.
 *
 * POST body shape:
 *   { url: string }                → { prompt, questionCount, title, sourceUrl }
 *   { url: string, response: str } → { packId, title, matched, missing, unmatched }
 */

async function authorize() {
  const session = await auth();
  if (!session?.user || (session.user as { role?: string }).role !== "ADMIN") {
    return null;
  }
  return session;
}

export async function POST(req: Request) {
  if (!(await authorize())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const b =
    typeof body === "object" && body !== null
      ? (body as { url?: unknown; response?: unknown })
      : {};
  const url = typeof b.url === "string" ? b.url.trim() : "";
  const response = typeof b.response === "string" ? b.response.trim() : "";

  if (!url) {
    return NextResponse.json(
      { error: "Missing required field: url (a wol.jw.org article URL)." },
      { status: 400 },
    );
  }

  // Import the article in memory. Body prose is discarded inside the
  // importer; only structure + citations + question text land here.
  let imported;
  try {
    imported = await importPackFromWolUrl(url);
  } catch (e) {
    return NextResponse.json(
      {
        error:
          e instanceof Error ? e.message : "Failed to import from that URL.",
      },
      { status: 400 },
    );
  }

  if (imported.kind !== "WATCHTOWER") {
    return NextResponse.json(
      {
        error: `That URL points at a ${imported.kind} article. Use the OCLM ingest flow for workbook weeks.`,
      },
      { status: 400 },
    );
  }

  const pack = imported.pack;
  if (pack.questions.length === 0) {
    return NextResponse.json(
      { error: "The importer found no study questions in that article." },
      { status: 400 },
    );
  }

  // ── Step 1: no response yet → return the prompt ────────────────────
  if (!response) {
    const prompt = buildPrompt({
      title: pack.title,
      themeReference: pack.themeScripture?.reference ?? null,
      questions: pack.questions.map((q) => ({ question: q.question })),
    });
    return NextResponse.json({
      prompt,
      questionCount: pack.questions.length,
      title: pack.title,
      sourceUrl: pack.sourceUrl,
    });
  }

  // ── Step 2: response is present → merge + create the pack ──────────

  let merge;
  try {
    merge = applyPastedResponse(pack.questions, response);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to parse response." },
      { status: 400 },
    );
  }

  const existingByUrl = await prisma.contentPack.findFirst({
    where: { sourceUrl: pack.sourceUrl },
    select: { id: true, title: true },
  });
  if (existingByUrl) {
    return NextResponse.json(
      {
        error: `A pack for this article already exists ("${existingByUrl.title}"). Delete that pack first if you want to re-import, or edit it from the Manage tab.`,
      },
      { status: 409 },
    );
  }

  // Union WOL-extracted fields with the AI's game-fit additions.
  // Importer gives us whatever the page markup reveals; the AI
  // produces richer keyPhrases (shaped for meeting-bingo/cryptogram),
  // vocabulary (shaped for word-search/hangman), and keyPeople.
  const unionStr = (a: string[], b: string[]) => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const s of [...a, ...b]) {
      const k = s.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        out.push(s);
      }
    }
    return out;
  };
  const unionScriptures = (
    a: Array<{ reference: string; text: string }>,
    b: Array<{ reference: string; text: string }>,
  ) => {
    const seen = new Set<string>();
    const out: Array<{ reference: string; text: string }> = [];
    for (const s of [...a, ...b]) {
      const k = s.reference.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        out.push(s);
      }
    }
    return out;
  };

  const created = await createPackWithSideEffects(prisma, {
    title: pack.title,
    source: "WATCHTOWER",
    context: "MEETING_PREP",
    vocabulary: unionStr(pack.vocabulary, merge.vocabulary),
    scriptures: unionScriptures(pack.scriptures, merge.scriptures),
    keyPeople: unionStr(pack.keyPeople, merge.keyPeople),
    themes: unionStr(pack.themes, merge.themes),
    questions: merge.updatedQuestions,
    keyPhrases: unionStr(pack.keyPhrases, merge.keyPhrases),
    issueLabel: pack.issueLabel,
    articleNumber: pack.articleNumber,
    themeScripture: pack.themeScripture,
    sourceUrl: pack.sourceUrl,
    sourceDocId: pack.sourceDocId,
    attribution: pack.attribution,
  });

  return NextResponse.json({
    packId: created.id,
    title: created.title,
    matched: merge.matched,
    missing: merge.missing,
    unmatched: merge.unmatched,
  });
}
