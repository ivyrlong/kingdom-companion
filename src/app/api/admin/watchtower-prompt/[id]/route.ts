import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  buildPrompt,
  applyPastedResponse,
} from "@/lib/watchtower-prompt";
import type { Prisma } from "@prisma/client";

/**
 * Per-Watchtower-pack AI answer endpoint. Mirrors the OCLM insights
 * route's shape so the admin UI can reuse the same copy-paste modal
 * pattern.
 *
 *   GET  /api/admin/watchtower-prompt/[id]
 *     → { prompt: string, questionCount: number }
 *
 *   POST /api/admin/watchtower-prompt/[id]
 *     body: { response: string }
 *     → { matched: number, missing: number[], unmatched: number[] }
 */

async function authorize() {
  const session = await auth();
  if (!session?.user || (session.user as { role?: string }).role !== "ADMIN") {
    return null;
  }
  return session;
}

interface StoredQuestion {
  question: string;
  answer?: string;
  simplifiedAnswer?: string;
  keyWords?: string[];
  options?: string[];
  imageUrl?: string;
  subheading?: string;
  references?: Array<{
    type: "scripture" | "publication" | "crossArticle" | "footnote" | "internal";
    label: string;
    url?: string;
    scriptureRef?: string;
  }>;
}

async function loadWatchtowerPack(id: string) {
  const pack = await prisma.contentPack.findUnique({ where: { id } });
  if (!pack) return { error: "Not found", status: 404 as const };
  if (pack.source !== "WATCHTOWER") {
    return {
      error: `Pack is source=${pack.source}, expected WATCHTOWER.`,
      status: 400 as const,
    };
  }
  const questions = Array.isArray(pack.questions)
    ? (pack.questions as unknown as StoredQuestion[]).filter(
        (q) => q && typeof q === "object" && typeof q.question === "string",
      )
    : [];
  if (questions.length === 0) {
    return {
      error:
        "This pack has no questions yet. Enter the article's study questions first, then click Generate.",
      status: 400 as const,
    };
  }
  const theme =
    pack.themeScripture && typeof pack.themeScripture === "object"
      ? (pack.themeScripture as { reference?: string }).reference ?? null
      : null;
  return { pack, questions, themeReference: theme };
}

// ── GET — assemble the paste-into-AI prompt ───────────────────────────

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!(await authorize())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  const loaded = await loadWatchtowerPack(id);
  if ("error" in loaded) {
    return NextResponse.json({ error: loaded.error }, { status: loaded.status });
  }
  const prompt = buildPrompt({
    title: loaded.pack.title,
    themeReference: loaded.themeReference,
    questions: loaded.questions.map((q) => ({ question: q.question })),
  });
  return NextResponse.json({
    prompt,
    questionCount: loaded.questions.length,
  });
}

// ── POST — accept pasted AI response and merge it in ──────────────────

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!(await authorize())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  const loaded = await loadWatchtowerPack(id);
  if ("error" in loaded) {
    return NextResponse.json({ error: loaded.error }, { status: loaded.status });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const response =
    typeof body === "object" && body !== null && "response" in body
      ? (body as { response: unknown }).response
      : undefined;
  if (typeof response !== "string" || !response.trim()) {
    return NextResponse.json(
      { error: "Missing required field: response (the pasted AI output)." },
      { status: 400 },
    );
  }

  let result;
  try {
    result = applyPastedResponse(loaded.questions, response);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to parse response." },
      { status: 400 },
    );
  }

  // Union game-fit metadata with whatever the pack already holds, so
  // re-prompting an older pack adds the new fields without erasing
  // anything an admin may have hand-curated.
  const pack = loaded.pack;
  const unionStr = (existing: unknown, incoming: string[]): string[] => {
    const base = Array.isArray(existing)
      ? (existing as unknown[]).filter((s): s is string => typeof s === "string")
      : [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const s of [...base, ...incoming]) {
      const k = s.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        out.push(s);
      }
    }
    return out;
  };
  const unionScriptures = (
    existing: unknown,
    incoming: Array<{ reference: string; text: string }>,
  ) => {
    const base = Array.isArray(existing)
      ? (existing as Array<{ reference?: unknown; text?: unknown }>).filter(
          (x) =>
            x &&
            typeof x === "object" &&
            typeof x.reference === "string",
        ).map((x) => ({
          reference: x.reference as string,
          text: typeof x.text === "string" ? x.text : "",
        }))
      : [];
    const seen = new Set<string>();
    const out: Array<{ reference: string; text: string }> = [];
    for (const s of [...base, ...incoming]) {
      const k = s.reference.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        out.push(s);
      }
    }
    return out;
  };

  await prisma.contentPack.update({
    where: { id },
    data: {
      questions:
        result.updatedQuestions as unknown as Prisma.InputJsonValue,
      vocabulary: unionStr(pack.vocabulary, result.vocabulary),
      scriptures: unionScriptures(
        pack.scriptures,
        result.scriptures,
      ) as unknown as Prisma.InputJsonValue,
      keyPeople: unionStr(pack.keyPeople, result.keyPeople),
      themes: unionStr(pack.themes, result.themes),
      keyPhrases: unionStr(pack.keyPhrases, result.keyPhrases),
    },
  });

  return NextResponse.json({
    matched: result.matched,
    missing: result.missing,
    unmatched: result.unmatched,
    vocabulary: result.vocabulary.length,
    scriptures: result.scriptures.length,
    keyPeople: result.keyPeople.length,
    themes: result.themes.length,
    keyPhrases: result.keyPhrases.length,
  });
}
