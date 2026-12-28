"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

// Grouped admin nav. Kept inline — it's the single source of truth for
// which pages exist under /admin, and small enough that factoring it
// into another file would hurt more than it helps.
const NAV_GROUPS: {
  heading?: string;
  items: { label: string; href: string }[];
}[] = [
  {
    items: [{ label: "Dashboard", href: "/admin" }],
  },
  {
    heading: "Content",
    items: [
      { label: "Content Packs", href: "/admin/content" },
      { label: "Daily Responses", href: "/admin/daily-responses" },
    ],
  },
  {
    heading: "Media",
    items: [
      { label: "Images", href: "/admin/images" },
      { label: "Game Images", href: "/admin/games" },
      { label: "Stickers", href: "/admin/stickers" },
      { label: "Scenes", href: "/admin/scenes" },
    ],
  },
  {
    heading: "Library",
    items: [
      { label: "Encyclopedia", href: "/admin/encyclopedia" },
      { label: "Vocabulary", href: "/admin/vocabulary" },
    ],
  },
];

/**
 * Dashboard matches exactly; every other link highlights on any route
 * that starts with its href, so /admin/content/anything still lights up
 * "Content Packs" if we ever add sub-pages later.
 */
function isActive(pathname: string, href: string): boolean {
  if (href === "/admin") return pathname === "/admin";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export default function AdminSidebar() {
  const pathname = usePathname() ?? "";

  return (
    <nav
      aria-label="Admin navigation"
      className="md:w-56 md:shrink-0 md:border-r md:border-zinc-200 md:dark:border-zinc-800 md:min-h-[calc(100vh-4rem)] bg-white dark:bg-zinc-950 border-b md:border-b-0 border-zinc-200 dark:border-zinc-800"
    >
      {/* Mobile: horizontal scrollable chip strip.
          md+: vertical grouped nav. */}
      <div className="md:hidden overflow-x-auto px-4 py-3 flex gap-2 whitespace-nowrap">
        {NAV_GROUPS.flatMap((g) => g.items).map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className={`px-3 py-1.5 rounded-md text-sm font-medium transition ${
              isActive(pathname, item.href)
                ? "bg-coral-600 text-white shadow-sm"
                : "bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700"
            }`}
          >
            {item.label}
          </Link>
        ))}
      </div>

      <div className="hidden md:block px-3 py-5 space-y-6">
        {NAV_GROUPS.map((group, gi) => (
          <div key={group.heading ?? `top-${gi}`} className="space-y-1">
            {group.heading && (
              <p className="px-3 text-xs uppercase tracking-wide font-semibold text-zinc-500 dark:text-zinc-400 mb-1.5">
                {group.heading}
              </p>
            )}
            {group.items.map((item) => {
              const active = isActive(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`block px-3 py-1.5 rounded-md text-sm font-medium transition ${
                    active
                      ? "bg-coral-50 dark:bg-coral-900/30 text-coral-700 dark:text-coral-300"
                      : "text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  }`}
                  aria-current={active ? "page" : undefined}
                >
                  {item.label}
                </Link>
              );
            })}
          </div>
        ))}
      </div>
    </nav>
  );
}
