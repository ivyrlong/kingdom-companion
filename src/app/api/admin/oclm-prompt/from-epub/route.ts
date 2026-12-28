import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { extractOclmWeeksFromEpub } from "@/lib/oclm-epub";
import { buildOclmBatchPrompt } from "@/lib/oclm-batch-prompt";

export const runtime = "nodejs";

/**
 * Two-step endpoint for the OCLM EPUB flow:
 *
 *   multipart/form-data  { file }         → { weeks, issueLabel }
 *     — parses the whole workbook once; returned weeks are the
 *       source of truth the client holds.
 *
 *   application/json     { weeks, indexes } → { prompt }
 *     — builds the AI prompt covering only the selected week indexes.
 *       Separate from parse so the admin can regenerate the prompt
 *       for different batches without re-uploading the EPUB.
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

  const contentType = req.headers.get("content-type") ?? "";

  // ── multipart branch — parse the EPUB ─────────────────────────────
  if (contentType.includes("multipart/form-data")) {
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
      return NextResponse.json(
        { error: "Failed to read upload." },
        { status: 400 },
      );
    }

    let result;
    try {
      result = await extractOclmWeeksFromEpub(buffer);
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

    if (result.weeks.length === 0) {
      return NextResponse.json(
        {
          error:
            "No meeting weeks were found in that EPUB. Check that it's a Life & Ministry workbook (mwb_E_…), not a Watchtower or Awake!",
          skipped: result.skipped,
        },
        { status: 400 },
      );
    }

    return NextResponse.json({
      weeks: result.weeks,
      issueLabel: result.issueLabel,
      issueYear: result.issueYear,
      skipped: result.skipped,
    });
  }

  // ── JSON branch — build a prompt for selected week indexes ────────
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const b = body as {
    weeks?: unknown;
    indexes?: unknown;
  };
  if (!Array.isArray(b.weeks) || !Array.isArray(b.indexes)) {
    return NextResponse.json(
      { error: "Body must include `weeks` and `indexes` arrays." },
      { status: 400 },
    );
  }
  const weeks = b.weeks as Array<{ index: number }>;
  const indexes = new Set((b.indexes as unknown[]).filter((x) => typeof x === "number") as number[]);
  const selected = weeks.filter((w) => indexes.has(w.index));
  if (selected.length === 0) {
    return NextResponse.json(
      { error: "No weeks selected." },
      { status: 400 },
    );
  }
  const prompt = buildOclmBatchPrompt(selected as Parameters<typeof buildOclmBatchPrompt>[0]);
  return NextResponse.json({ prompt, selectedCount: selected.length });
}
