// Shared week / day range math.
//
// Meeting content is keyed to a Monday-anchored week; "today" content (Daily
// Text) to a calendar day. Boundaries are built with Date.UTC so they line up
// with the "timestamp without time zone" values Prisma stores in PostgreSQL.

export interface WeekRange {
  startOfWeek: Date;
  endOfWeek: Date;
  /** "This Week" for the current week, otherwise a "Apr 6 – Apr 12" range. */
  label: string;
}

export function getWeekRange(weekOffset = 0): WeekRange {
  const now = new Date();
  const localDay = now.getDay(); // 0=Sun … 6=Sat
  // On Sunday, treat it as the end of the current Mon–Sun week (go back 6 days)
  const mondayOffset = localDay === 0 ? -6 : 1 - localDay;
  const mondayDate = now.getDate() + mondayOffset + weekOffset * 7;

  const startOfWeek = new Date(
    Date.UTC(now.getFullYear(), now.getMonth(), mondayDate),
  );
  const endOfWeek = new Date(
    Date.UTC(now.getFullYear(), now.getMonth(), mondayDate + 6, 23, 59, 59, 999),
  );

  const label =
    weekOffset === 0
      ? "This Week"
      : startOfWeek.toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          timeZone: "UTC",
        }) +
        " – " +
        endOfWeek.toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          timeZone: "UTC",
        });

  return { startOfWeek, endOfWeek, label };
}

export function getTodayRange(): { todayStart: Date; todayEnd: Date } {
  const now = new Date();
  const todayStart = new Date(
    Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()),
  );
  const todayEnd = new Date(
    Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + 1),
  );
  return { todayStart, todayEnd };
}

/**
 * Admin preview: resolve a UTC day range for a "YYYY-MM-DD" input so
 * the home page can show the Daily Text for any date, not just today.
 * Returns null when the string isn't a parseable ISO calendar date.
 */
export function getDayRangeFromISO(
  iso: string | null | undefined,
): { todayStart: Date; todayEnd: Date } | null {
  if (!iso) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  const year = parseInt(m[1], 10);
  const month = parseInt(m[2], 10) - 1;
  const day = parseInt(m[3], 10);
  const todayStart = new Date(Date.UTC(year, month, day));
  if (Number.isNaN(todayStart.getTime())) return null;
  const todayEnd = new Date(Date.UTC(year, month, day + 1));
  return { todayStart, todayEnd };
}
