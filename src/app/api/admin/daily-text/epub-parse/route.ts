/**
 * POST /api/admin/daily-text/epub-parse
 *
 * Accepts a multipart upload (field name `file`) of an ESD-style EPUB
 * yearbook and returns the extracted draft entries. The response
 * includes each day's `publishedComment` so the admin UI can build the
 * bulk-paraphrase prompt locally — nothing is persisted at this step.
 *
 * Node runtime only — unzip + cheerio parsing both need Node APIs.
 */

import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { extractDailyEntriesFromEpub } from "@/lib/daily-text-epub";

export const runtime = "nodejs";
// A full-year EPUB is ~2.5 MB; give Next's default body-size config
// some headroom but still reject anything absurd.
const MAX_BYTES = 25 * 1024 * 1024;

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user || (session.user as { role?: string }).role !== "ADMIN") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const formData = await req.formData().catch(() => null);
  if (!formData) {
    return NextResponse.json(
      { error: "Expected multipart/form-data with a `file` field." },
      { status: 400 },
    );
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json(
      { error: "Missing `file` upload." },
      { status: 400 },
    );
  }
  if (!/\.epub$/i.test(file.name)) {
    return NextResponse.json(
      { error: "File must be an .epub." },
      { status: 400 },
    );
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json(
      {
        error: `File is ${(file.size / 1_048_576).toFixed(1)} MB; limit is ${
          MAX_BYTES / 1_048_576
        } MB.`,
      },
      { status: 413 },
    );
  }

  const defaultYearRaw = formData.get("defaultYear");
  const defaultYear =
    typeof defaultYearRaw === "string" && /^\d{4}$/.test(defaultYearRaw)
      ? parseInt(defaultYearRaw, 10)
      : new Date().getUTCFullYear();

  let buf: Uint8Array;
  try {
    buf = new Uint8Array(await file.arrayBuffer());
  } catch {
    return NextResponse.json(
      { error: "Could not read uploaded file." },
      { status: 400 },
    );
  }

  try {
    const result = await extractDailyEntriesFromEpub(buf, defaultYear);
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json(
      {
        error: `Failed to parse EPUB: ${
          e instanceof Error ? e.message : String(e)
        }`,
      },
      { status: 422 },
    );
  }
}
