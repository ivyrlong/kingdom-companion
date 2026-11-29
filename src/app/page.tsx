export const dynamic = "force-dynamic";

import Link from "next/link";
import { prisma } from "@/lib/db";
import { auth } from "@/lib/auth";
import { getAgeGroup } from "@/lib/user";
import { getTodayRange, getDayRangeFromISO } from "@/lib/week";
import { resolveCardImage } from "@/lib/card-image";
import GameCardGrid from "@/components/GameCardGrid";
import DailyTextPanel from "@/components/DailyTextPanel";
import {
  filterImagesForViewer,
  type AgeGroupValue,
} from "@/lib/image-age";

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await auth();
  const params = await searchParams;

  // Logged-out visitors get the marketing splash.
  if (!session?.user) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[calc(100vh-4rem)] bg-gradient-to-br from-peach-50 to-coral-50 dark:from-zinc-950 dark:to-zinc-900 px-4">
        <div className="text-center max-w-2xl">
          <h1 className="text-5xl font-bold text-zinc-900 dark:text-zinc-50 mb-4">
            Kingdom{" "}
            <span className="text-coral-600 dark:text-coral-400">
              Companion
            </span>
          </h1>
          <p className="text-xl text-zinc-600 dark:text-zinc-400 mb-8">
            Fun Bible-themed games for the whole family. Learn scriptures,
            explore Bible stories, and grow in knowledge — one game at a time.
          </p>
          <div className="flex flex-col sm:flex-row gap-4 justify-center">
            <Link
              href="/register"
              className="px-8 py-3 bg-coral-600 hover:bg-coral-700 text-white font-medium rounded-xl text-lg transition"
            >
              Get Started
            </Link>
            <Link
              href="/games"
              className="px-8 py-3 bg-white dark:bg-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-300 font-medium rounded-xl text-lg border border-zinc-200 dark:border-zinc-700 transition"
            >
              Browse Games
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // Logged-in home: today's games front and centre.
  const userAgeGroup = await getAgeGroup(session.user.id);
  const firstName = (session.user.name ?? "friend").split(" ")[0];

  // Admin preview: ?previewDate=YYYY-MM-DD swaps today's day range for
  // any calendar day so the admin can see how upcoming Daily Text packs
  // will render. The override is ignored for non-admins and silently
  // dropped if the value isn't a parseable date.
  const isAdmin =
    (session.user as { role?: string }).role === "ADMIN";
  const previewRaw = params.previewDate;
  const previewIso = Array.isArray(previewRaw) ? previewRaw[0] : previewRaw;
  const previewRange = isAdmin ? getDayRangeFromISO(previewIso) : null;
  const { todayStart, todayEnd } = previewRange ?? getTodayRange();

  const pack = await prisma.contentPack.findFirst({
    where: {
      source: "DAILY_TEXT",
      date: { gte: todayStart, lt: todayEnd },
    },
    include: { images: true },
  });

  const dailyInstances = await prisma.gameInstance.findMany({
    where: {
      context: "DAILY",
      isActive: true,
      contentPack: { source: "DAILY_TEXT", date: { gte: todayStart, lt: todayEnd } },
    },
    include: { game: true },
  });

  const todayCards = dailyInstances.map((inst) => ({
    id: inst.id,
    href: `/games/${inst.game.slug}?pack=${inst.contentPackId}`,
    category: inst.game.category,
    ageGroup: "Daily Text",
    gameAgeGroup: inst.game.ageGroup,
    title: inst.title,
    description: inst.game.description,
    imageUrl: resolveCardImage(inst.game.cardImages, userAgeGroup),
  }));

  // Daily scripture + comments + the user's saved question responses
  const scripture = pack
    ? ((pack.scriptures as { reference: string; text: string }[])[0] ?? null)
    : null;
  // Images visible to this viewer, in the order the admin uploaded them.
  const visibleImages = pack
    ? filterImagesForViewer(
        pack.images,
        userAgeGroup as AgeGroupValue,
      ).map((img) => ({ path: `/${img.path}`, altText: img.altText }))
    : [];
  const dailyImage = visibleImages[0]?.path ?? null;
  const dailyQuestions = pack
    ? (pack.questions as { question: string }[])
        .map((q) => q.question)
        .filter(Boolean)
        .slice(0, 2)
    : [];

  const savedResponses: Record<number, string> = {};
  if (pack) {
    const rows = await prisma.dailyResponse.findMany({
      where: { userId: session.user.id, contentPackId: pack.id },
      select: { questionIndex: true, response: true },
    });
    rows.forEach((r) => {
      savedResponses[r.questionIndex] = r.response;
    });
  }

  const previewLabel = previewRange
    ? todayStart.toLocaleDateString("en-US", {
        weekday: "long",
        month: "long",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
      })
    : null;

  return (
    <div className="max-w-6xl mx-auto px-4 py-8">
      {previewLabel && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/20 px-4 py-2 text-sm">
          <span className="text-amber-700 dark:text-amber-300">
            <span className="font-semibold">Preview:</span> showing the home
            page as of {previewLabel}.
          </span>
          <Link
            href="/"
            className="text-amber-700 dark:text-amber-300 underline hover:no-underline"
          >
            Exit preview
          </Link>
        </div>
      )}
      <h1 className="text-3xl font-bold text-zinc-900 dark:text-zinc-50 mb-1">
        Hi, {firstName}! 👋
      </h1>
      <p className="text-zinc-500 dark:text-zinc-400 mb-8">
        Here is today&apos;s Daily Text.
      </p>

      {/* Daily Text */}
      <section className="mb-12">
        {!pack || !scripture ? (
          <div className="bg-white dark:bg-zinc-900 rounded-xl border border-zinc-200 dark:border-zinc-800 p-8 text-center">
            <p className="text-zinc-500 dark:text-zinc-400">
              No Daily Text for today yet. In the meantime, explore the games
              library below!
            </p>
          </div>
        ) : (
          <DailyTextPanel
            ageGroup={userAgeGroup}
            packId={pack.id}
            reference={scripture.reference}
            text={scripture.text}
            comment={pack.comment}
            simplifiedComment={pack.simplifiedComment}
            imageUrl={dailyImage}
            images={visibleImages}
            vocabulary={pack.vocabulary as string[]}
            questions={dailyQuestions}
            savedResponses={savedResponses}
          />
        )}
      </section>

      {/* Today's games */}
      {todayCards.length > 0 && (
        <section className="mb-12">
          <h2 className="text-xl font-semibold text-zinc-900 dark:text-zinc-50 mb-4">
            Today&apos;s games
          </h2>
          <GameCardGrid cards={todayCards} />
        </section>
      )}

      {/* Where to next */}
      <section className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Link
          href="/games"
          className="group bg-gradient-to-br from-coral-50 to-peach-50 dark:from-zinc-900 dark:to-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 p-6 hover:shadow-lg hover:border-coral-300 dark:hover:border-coral-700 transition"
        >
          <h3 className="text-lg font-bold text-zinc-900 dark:text-zinc-50 group-hover:text-coral-600 dark:group-hover:text-coral-400 transition">
            Explore →
          </h3>
          <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-1">
            All the games, anytime — plus your Bible sticker encyclopedia.
          </p>
        </Link>
        <Link
          href="/meeting"
          className="group bg-gradient-to-br from-sky-50 to-violet-50 dark:from-zinc-900 dark:to-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 p-6 hover:shadow-lg hover:border-violet-300 dark:hover:border-violet-700 transition"
        >
          <h3 className="text-lg font-bold text-zinc-900 dark:text-zinc-50 group-hover:text-violet-600 dark:group-hover:text-violet-400 transition">
            Meeting →
          </h3>
          <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-1">
            Get ready for this week&apos;s meeting and play along during it.
          </p>
        </Link>
      </section>
    </div>
  );
}
