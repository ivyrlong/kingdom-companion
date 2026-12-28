import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { z } from "zod";
import { questionSchema, oclmSectionSchema } from "./_schemas";
import { createPackWithSideEffects } from "@/lib/content-pack-create";

const createSchema = z.object({
  title: z.string().min(1),
  source: z.enum(["WATCHTOWER", "OCLM", "EVERGREEN", "DAILY_TEXT"]),
  context: z.enum(["EVERGREEN", "MEETING_PREP", "MEETING_LIVE", "DAILY"]),
  sourceText: z.string().optional(),
  vocabulary: z.array(z.string()),
  scriptures: z.array(
    z.object({ reference: z.string(), text: z.string().default("") })
  ),
  keyPeople: z.array(z.string()),
  themes: z.array(z.string()),
  questions: z.array(questionSchema),
  keyPhrases: z.array(z.string()),
  meetingWeekId: z.string().optional(),
  generateInstances: z.boolean().default(true),
  // WOL metadata
  issueLabel: z.string().optional(),
  articleNumber: z.number().int().optional(),
  themeScripture: z.object({ reference: z.string() }).optional(),
  sourceUrl: z.string().optional(),
  sourceDocId: z.string().optional(),
  attribution: z.string().optional(),
  // OCLM workbook metadata — set when source=OCLM. JSON columns; admin-only.
  publicationCode: z.string().optional(),
  bibleReadingRange: z.object({ reference: z.string() }).optional(),
  bibleReadingAssignment: z.object({ reference: z.string() }).optional(),
  songs: z.array(z.number().int()).optional(),
  sections: z.array(oclmSectionSchema).optional(),
});

export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user || (session.user as { role?: string }).role !== "ADMIN") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const context = searchParams.get("context");
  // Default high enough for a full year of daily texts; capped to stay sane.
  const limit = Math.min(
    parseInt(searchParams.get("limit") || "1000", 10) || 1000,
    2000,
  );

  const packs = await prisma.contentPack.findMany({
    where: context
      ? { context: context as "EVERGREEN" | "MEETING_PREP" | "MEETING_LIVE" }
      : undefined,
    include: { meetingWeek: true, _count: { select: { instances: true } } },
    orderBy: { createdAt: "desc" },
    take: limit,
  });

  return NextResponse.json(packs);
}

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user || (session.user as { role?: string }).role !== "ADMIN") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid input", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { generateInstances, ...data } = parsed.data;

  const contentPack = await createPackWithSideEffects(prisma, data, {
    generateInstances,
  });

  return NextResponse.json(contentPack, { status: 201 });
}
