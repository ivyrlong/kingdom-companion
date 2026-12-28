import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { extractWatchtowerArticlesFromEpub } from "@/lib/watchtower-epub";
import { buildBatchPrompt } from "@/lib/watchtower-batch-prompt";

export const runtime = "nodejs";

/**
 * POST /api/admin/watchtower-prompt/from-epub
 * multipart/form-data body with a single "file" field (the EPUB).
 *
 * Extracts every study article inside the EPUB, builds a batch prompt
 * that addresses each question by (article.index, question.index), and
 * returns the prompt alongside the extracted articles so the admin
 * client can POST them back to .../from-epub/save on submit.
 *
 * Stateless by design — we don't persist the parse result. The client
 * holds the articles payload (~10 KB per issue) and sends it on save.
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

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json(
      { error: "Expected multipart/form-data upload." },
      { status: 400 },
    );
  }
  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json(
      { error: "Missing required file field." },
      { status: 400 },
    );
  }
  if (file.size === 0) {
    return NextResponse.json({ error: "File is empty." }, { status: 400 });
  }
  if (file.size > 20 * 1024 * 1024) {
    return NextResponse.json(
      { error: "EPUB is too large (>20 MB)." },
      { status: 400 },
    );
  }

  let buffer: Uint8Array;
  try {
    buffer = new Uint8Array(await file.arrayBuffer());
  } catch {
    return NextResponse.json({ error: "Failed to read upload." }, { status: 400 });
  }

  let result;
  try {
    result = await extractWatchtowerArticlesFromEpub(buffer);
  } catch (e) {
    return NextResponse.json(
      {
        error:
          e instanceof Error
            ? `EPUB parse failed: ${e.message}`
            : "EPUB parse failed.",
      },
      { status: 400 },
    );
  }

  if (result.articles.length === 0) {
    return NextResponse.json(
      {
        error:
          "No study articles were found inside that EPUB. Check that it's a Watchtower study edition, not Awake! or an index issue.",
        skipped: result.skipped,
      },
      { status: 400 },
    );
  }

  // Assign a stable 0-based index per article. The prompt and
  // response-merger both key on this number.
  const indexed = result.articles.map((a, i) => ({ ...a, index: i }));

  const prompt = buildBatchPrompt(
    indexed.map((a) => ({
      index: a.index,
      title: a.title,
      themeReference: a.themeReference,
      questions: a.questions,
    })),
  );

  return NextResponse.json({
    prompt,
    issueLabel: result.issueLabel,
    articles: indexed,
    skipped: result.skipped,
  });
}
