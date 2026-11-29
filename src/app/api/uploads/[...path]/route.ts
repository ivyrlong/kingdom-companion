/**
 * Serve admin-uploaded images from /public/uploads/.
 *
 * Why not just rely on Next.js static serving? Next's standalone
 * runtime snapshots the public/ directory contents at process startup,
 * so files written by the admin upload endpoint after the container
 * booted are invisible to the static handler until a restart. This
 * route sidesteps that snapshot by reading straight from disk; a
 * `beforeFiles` rewrite in next.config.ts funnels every /uploads/*
 * request here, even for files that WERE in the snapshot.
 *
 * The bind-mount is `/opt/kingdom-companion/data/uploads` on the host →
 * `/app/public/uploads` in the container, which `process.cwd()` /
 * public/uploads resolves to at runtime.
 */

import { NextResponse } from "next/server";
import { readFile, stat } from "fs/promises";
import path from "path";

export const runtime = "nodejs";
// Serve fresh every request — Next's route cache would re-introduce
// the staleness problem we're solving.
export const dynamic = "force-dynamic";

const UPLOADS_ROOT = path.resolve(process.cwd(), "public", "uploads");

const CONTENT_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
};

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const { path: parts } = await params;
  if (!parts || parts.length === 0) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // Reject any segment that could escape the uploads root. path.resolve
  // on its own would collapse "..", but then the file could sit anywhere
  // on the filesystem — we also require the final path to still be
  // inside UPLOADS_ROOT.
  if (parts.some((p) => p.includes("\0") || p === ".." || p.includes("/") || p.includes("\\"))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const target = path.resolve(UPLOADS_ROOT, ...parts);
  if (target !== UPLOADS_ROOT && !target.startsWith(UPLOADS_ROOT + path.sep)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  let stats;
  try {
    stats = await stat(target);
  } catch {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (!stats.isFile()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const ext = path.extname(target).toLowerCase();
  const contentType = CONTENT_TYPES[ext] ?? "application/octet-stream";
  const body = await readFile(target);

  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(stats.size),
      // Admin-uploaded images are mutable (admin can replace them), so
      // keep the cache short — long enough to shrug off a page refresh,
      // short enough that edits propagate within a minute.
      "Cache-Control": "public, max-age=60, must-revalidate",
    },
  });
}
