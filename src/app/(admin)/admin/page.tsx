export const dynamic = "force-dynamic";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { redirect } from "next/navigation";
import Link from "next/link";

export const metadata = { title: "Admin Dashboard | Kingdom Companion" };

/** Monday of the current UTC week, as an unambiguous day boundary. */
function thisWeekBounds() {
  const now = new Date();
  const dow = now.getUTCDay(); // 0=Sun … 6=Sat
  const delta = dow === 0 ? -6 : 1 - dow;
  const monday = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() + delta,
    ),
  );
  const nextMonday = new Date(monday);
  nextMonday.setUTCDate(nextMonday.getUTCDate() + 7);
  return { monday, nextMonday };
}

export default async function AdminPage() {
  const session = await auth();
  if (!session?.user || (session.user as { role?: string }).role !== "ADMIN") {
    redirect("/");
  }

  const { monday, nextMonday } = thisWeekBounds();

  const [
    userCount,
    gameCount,
    sessionCount,
    recentSessions,
    thisWeekDaily,
    thisWeekMeeting,
    games,
    gameStats,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.game.count(),
    prisma.gameSession.count(),
    prisma.gameSession.findMany({
      take: 20,
      orderBy: { startedAt: "desc" },
      include: { user: true, game: true },
    }),
    prisma.contentPack.count({
      where: { source: "DAILY_TEXT", date: { gte: monday, lt: nextMonday } },
    }),
    prisma.contentPack.findMany({
      where: {
        source: { in: ["WATCHTOWER", "OCLM"] },
        OR: [
          { date: { gte: monday, lt: nextMonday } },
          { meetingWeek: { weekOf: { gte: monday, lt: nextMonday } } },
        ],
      },
      select: { id: true, title: true, source: true },
      take: 5,
    }),
    prisma.game.findMany(),
    prisma.gameSession.groupBy({
      by: ["gameId"],
      _count: { id: true },
      _avg: { score: true },
      orderBy: { _count: { id: "desc" } },
    }),
  ]);

  const gameMap = new Map(games.map((g) => [g.id, g]));

  const weekLabel = `${monday.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  })} – ${new Date(nextMonday.getTime() - 86_400_000).toLocaleDateString(
    "en-US",
    { month: "short", day: "numeric", timeZone: "UTC" },
  )}`;

  return (
    <div className="max-w-6xl mx-auto px-4 py-8">
      <h1 className="text-3xl font-bold text-zinc-900 dark:text-zinc-50 mb-8">
        Admin Dashboard
      </h1>

      {/* This week — one-click entry to the most common daily task */}
      <section className="mb-8">
        <div className="bg-gradient-to-br from-coral-50 to-peach-50 dark:from-coral-900/20 dark:to-zinc-900 rounded-xl border border-coral-200 dark:border-coral-900/40 p-6 flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs uppercase tracking-wide font-semibold text-coral-700 dark:text-coral-300">
              This week · {weekLabel}
            </p>
            <p className="mt-1 text-zinc-700 dark:text-zinc-200">
              {thisWeekDaily} daily text{thisWeekDaily === 1 ? "" : "s"}
              {thisWeekMeeting.length > 0 && (
                <>
                  {" · "}
                  {thisWeekMeeting.length} meeting pack
                  {thisWeekMeeting.length === 1 ? "" : "s"}
                </>
              )}
              {thisWeekDaily === 0 && thisWeekMeeting.length === 0 && (
                <span className="text-zinc-500 dark:text-zinc-400">
                  — nothing scheduled yet.
                </span>
              )}
            </p>
            {thisWeekMeeting.length > 0 && (
              <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400 truncate">
                {thisWeekMeeting.map((p) => p.title).join(" · ")}
              </p>
            )}
          </div>
          <Link
            href="/admin/content"
            className="shrink-0 px-4 py-2 bg-coral-600 hover:bg-coral-700 text-white text-sm font-medium rounded-lg transition"
          >
            Open content packs →
          </Link>
        </div>
      </section>

      {/* Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 mb-8">
        {[
          { label: "Total Users", value: userCount },
          { label: "Active Games", value: gameCount },
          { label: "Total Sessions", value: sessionCount },
        ].map((stat) => (
          <div
            key={stat.label}
            className="bg-white dark:bg-zinc-900 rounded-xl border border-zinc-200 dark:border-zinc-800 p-6"
          >
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              {stat.label}
            </p>
            <p className="text-3xl font-bold text-zinc-900 dark:text-zinc-50 mt-1">
              {stat.value.toLocaleString()}
            </p>
          </div>
        ))}
      </div>

      {/* Game Performance */}
      <div className="mb-8">
        <h2 className="text-xl font-semibold text-zinc-900 dark:text-zinc-50 mb-4">
          Game Performance
        </h2>
        {gameStats.length === 0 ? (
          <p className="text-zinc-500 dark:text-zinc-400">
            No game sessions yet.
          </p>
        ) : (
          <div className="bg-white dark:bg-zinc-900 rounded-xl border border-zinc-200 dark:border-zinc-800 overflow-hidden">
            <table className="w-full">
              <thead>
                <tr className="border-b border-zinc-200 dark:border-zinc-800">
                  <th className="text-left px-4 py-3 text-sm font-medium text-zinc-500 dark:text-zinc-400">
                    Game
                  </th>
                  <th className="text-right px-4 py-3 text-sm font-medium text-zinc-500 dark:text-zinc-400">
                    Plays
                  </th>
                  <th className="text-right px-4 py-3 text-sm font-medium text-zinc-500 dark:text-zinc-400">
                    Avg Score
                  </th>
                </tr>
              </thead>
              <tbody>
                {gameStats.map((stat) => (
                  <tr
                    key={stat.gameId}
                    className="border-b border-zinc-100 dark:border-zinc-800/50 last:border-0"
                  >
                    <td className="px-4 py-3 text-zinc-900 dark:text-zinc-100">
                      {gameMap.get(stat.gameId)?.title ?? stat.gameId}
                    </td>
                    <td className="px-4 py-3 text-right text-zinc-600 dark:text-zinc-300">
                      {stat._count.id}
                    </td>
                    <td className="px-4 py-3 text-right font-medium text-coral-600 dark:text-coral-400">
                      {Math.round(stat._avg.score ?? 0)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Recent Activity */}
      <div>
        <h2 className="text-xl font-semibold text-zinc-900 dark:text-zinc-50 mb-4">
          Recent Activity
        </h2>
        {recentSessions.length === 0 ? (
          <p className="text-zinc-500 dark:text-zinc-400">No activity yet.</p>
        ) : (
          <div className="bg-white dark:bg-zinc-900 rounded-xl border border-zinc-200 dark:border-zinc-800 overflow-hidden">
            <table className="w-full">
              <thead>
                <tr className="border-b border-zinc-200 dark:border-zinc-800">
                  <th className="text-left px-4 py-3 text-sm font-medium text-zinc-500 dark:text-zinc-400">
                    User
                  </th>
                  <th className="text-left px-4 py-3 text-sm font-medium text-zinc-500 dark:text-zinc-400">
                    Game
                  </th>
                  <th className="text-right px-4 py-3 text-sm font-medium text-zinc-500 dark:text-zinc-400">
                    Score
                  </th>
                  <th className="text-right px-4 py-3 text-sm font-medium text-zinc-500 dark:text-zinc-400">
                    Status
                  </th>
                  <th className="text-right px-4 py-3 text-sm font-medium text-zinc-500 dark:text-zinc-400">
                    Date
                  </th>
                </tr>
              </thead>
              <tbody>
                {recentSessions.map((s) => (
                  <tr
                    key={s.id}
                    className="border-b border-zinc-100 dark:border-zinc-800/50 last:border-0"
                  >
                    <td className="px-4 py-3 text-zinc-900 dark:text-zinc-100">
                      {s.user.name ?? s.user.email}
                    </td>
                    <td className="px-4 py-3 text-zinc-600 dark:text-zinc-300">
                      {s.game.title}
                    </td>
                    <td className="px-4 py-3 text-right font-medium text-coral-600 dark:text-coral-400">
                      {s.score}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <span
                        className={`text-xs px-2 py-1 rounded-full ${
                          s.status === "COMPLETED"
                            ? "bg-green-50 dark:bg-green-900/20 text-green-600 dark:text-green-400"
                            : s.status === "IN_PROGRESS"
                              ? "bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400"
                              : "bg-zinc-100 dark:bg-zinc-800 text-zinc-500"
                        }`}
                      >
                        {s.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right text-sm text-zinc-400">
                      {new Date(s.startedAt).toLocaleDateString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
