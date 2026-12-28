"use client";

/**
 * VocabularySortHelper — manual-AI-workflow modal for categorising
 * vocabulary at scale without giving up editorial control.
 *
 * Flow:
 *   1. Pick a scope — the Inbox (uncategorised), the current filter,
 *      or every term. Loads up to 500 terms.
 *   2. "Build prompt" renders a copy-paste prompt that lists every
 *      available category (slug + name + description) and every
 *      term in scope. The admin pastes it into ChatGPT / Claude.
 *   3. Admin pastes the AI's JSON response back. Each suggestion
 *      becomes a row with a checkbox PER category — admin ticks
 *      the ones they want applied (nothing auto-applies).
 *   4. "Apply" groups the ticked pairs by category and makes one
 *      bulk /categorize call per category, so a 200-term sort goes
 *      through in ~5 network round-trips, not 200.
 */

import { useMemo, useState } from "react";

interface Category {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  icon: string | null;
}

interface Term {
  id: string;
  term: string;
  display: string;
  type: "WORD" | "PHRASE";
  bibleRef: string | null;
  categories: Array<{ id: string; slug: string; name: string }>;
}

type Scope = "inbox" | "current" | "all";

interface Suggestion {
  id: string;
  display: string;
  currentCategorySlugs: string[];
  suggestedCategorySlugs: string[];
  // Which of the suggested slugs the admin has ticked. Initialised
  // to every suggestion that isn't already applied.
  picks: Set<string>;
}

export default function VocabularySortHelper({
  categories,
  currentFilter,
  onClose,
  onApplied,
}: {
  categories: Category[];
  currentFilter:
    | { kind: "inbox" }
    | { kind: "category"; slug: string; name: string }
    | { kind: "all" };
  onClose: () => void;
  onApplied: (msg: string) => void;
}) {
  const [scope, setScope] = useState<Scope>(
    currentFilter.kind === "inbox" ? "inbox" : "current",
  );
  const [loadedTerms, setLoadedTerms] = useState<Term[] | null>(null);
  const [prompt, setPrompt] = useState("");
  const [copied, setCopied] = useState(false);
  const [pasted, setPasted] = useState("");
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const categoriesBySlug = useMemo(() => {
    const m = new Map<string, Category>();
    for (const c of categories) m.set(c.slug, c);
    return m;
  }, [categories]);

  const buildPrompt = async () => {
    setBusy(true);
    setError("");
    setSuggestions(null);
    setPasted("");
    try {
      // Translate scope → query params for /api/admin/vocabulary.
      const params = new URLSearchParams({ limit: "500" });
      if (scope === "inbox") params.set("uncategorized", "1");
      else if (scope === "current" && currentFilter.kind === "category") {
        params.set("category", currentFilter.slug);
      } else if (scope === "current" && currentFilter.kind === "inbox") {
        params.set("uncategorized", "1");
      }
      // scope === "all" uses no extra filter.
      const res = await fetch(
        `/api/admin/vocabulary?${params.toString()}`,
      );
      if (!res.ok) {
        setError(`Failed to load terms (${res.status})`);
        return;
      }
      const body = await res.json();
      const terms = (body.terms ?? []) as Term[];
      if (terms.length === 0) {
        setError("No terms in this scope.");
        return;
      }
      setLoadedTerms(terms);
      setPrompt(renderPrompt(categories, terms));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load terms.");
    } finally {
      setBusy(false);
    }
  };

  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError("Clipboard denied — select the prompt text manually.");
    }
  };

  const parseResponse = () => {
    setError("");
    if (!loadedTerms) return;
    const parsed = extractJson(pasted);
    if (!parsed || !Array.isArray(parsed.suggestions)) {
      setError(
        'Paste the AI response. Expected JSON with a top-level "suggestions" array.',
      );
      return;
    }
    const termById = new Map(loadedTerms.map((t) => [t.id, t]));
    const sugs: Suggestion[] = [];
    for (const row of parsed.suggestions as Array<{
      id?: unknown;
      categories?: unknown;
    }>) {
      if (typeof row.id !== "string") continue;
      const t = termById.get(row.id);
      if (!t) continue;
      const raw = Array.isArray(row.categories) ? row.categories : [];
      const suggested = raw
        .filter((s): s is string => typeof s === "string")
        .filter((s) => categoriesBySlug.has(s));
      const current = new Set(t.categories.map((c) => c.slug));
      // Default picks = every suggested slug the term doesn't already
      // have. Pre-ticked for speed, admin unticks the odd ones out.
      const picks = new Set(suggested.filter((s) => !current.has(s)));
      sugs.push({
        id: t.id,
        display: t.display,
        currentCategorySlugs: [...current],
        suggestedCategorySlugs: suggested,
        picks,
      });
    }
    if (sugs.length === 0) {
      setError("No matching suggestions found in the response.");
      return;
    }
    setSuggestions(sugs);
  };

  const togglePick = (termId: string, slug: string) => {
    setSuggestions((prev) => {
      if (!prev) return prev;
      return prev.map((s) => {
        if (s.id !== termId) return s;
        const next = new Set(s.picks);
        if (next.has(slug)) next.delete(slug);
        else next.add(slug);
        return { ...s, picks: next };
      });
    });
  };

  const totalTicked = useMemo(
    () => suggestions?.reduce((n, s) => n + s.picks.size, 0) ?? 0,
    [suggestions],
  );

  const apply = async () => {
    if (!suggestions) return;
    setBusy(true);
    setError("");
    try {
      // Group by (categorySlug → termIds[]), then one /categorize call
      // per category with `add: [slug's id]`.
      const bySlug = new Map<string, string[]>();
      for (const s of suggestions) {
        for (const slug of s.picks) {
          const list = bySlug.get(slug) ?? [];
          list.push(s.id);
          bySlug.set(slug, list);
        }
      }
      let applied = 0;
      for (const [slug, termIds] of bySlug) {
        const cat = categoriesBySlug.get(slug);
        if (!cat) continue;
        const res = await fetch("/api/admin/vocabulary/categorize", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ termIds, add: [cat.id] }),
        });
        if (!res.ok) {
          const b = await res.json().catch(() => ({}));
          setError(
            b.error ?? `Apply failed on "${cat.name}" (${res.status})`,
          );
          return;
        }
        applied += termIds.length;
      }
      onApplied(
        `Applied ${applied} categorisation${applied === 1 ? "" : "s"} across ${bySlug.size} categor${bySlug.size === 1 ? "y" : "ies"}.`,
      );
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Apply failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="bg-white dark:bg-zinc-900 rounded-2xl shadow-xl max-w-4xl w-full max-h-[90vh] overflow-y-auto">
        <div className="sticky top-0 bg-white dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800 px-6 py-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
            AI sort help
          </h2>
          <button
            onClick={onClose}
            className="text-sm text-zinc-500 hover:text-zinc-700"
          >
            Close
          </button>
        </div>

        <div className="p-6 space-y-5">
          {/* Step 1 — scope */}
          <section>
            <h3 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200 mb-2">
              1. Which terms?
            </h3>
            <div className="flex gap-2 text-sm">
              {(
                [
                  { k: "inbox", l: "Inbox (uncategorised)" },
                  {
                    k: "current",
                    l:
                      currentFilter.kind === "category"
                        ? `Current: ${currentFilter.name}`
                        : currentFilter.kind === "inbox"
                          ? "Current: Inbox"
                          : "Current: All",
                  },
                  { k: "all", l: "All terms" },
                ] as Array<{ k: Scope; l: string }>
              ).map((o) => (
                <button
                  key={o.k}
                  onClick={() => {
                    setScope(o.k);
                    setLoadedTerms(null);
                    setPrompt("");
                    setSuggestions(null);
                    setPasted("");
                  }}
                  className={`px-3 py-1.5 rounded ${
                    scope === o.k
                      ? "bg-sky-600 text-white"
                      : "bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300"
                  }`}
                >
                  {o.l}
                </button>
              ))}
            </div>
            <div className="mt-3">
              <button
                onClick={buildPrompt}
                disabled={busy}
                className="px-4 py-2 text-sm bg-sky-600 hover:bg-sky-700 text-white rounded-lg disabled:opacity-50"
              >
                {busy ? "Loading…" : "Build prompt"}
              </button>
            </div>
          </section>

          {/* Step 2 — prompt */}
          {prompt && (
            <section>
              <div className="flex items-baseline justify-between mb-2">
                <h3 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">
                  2. Copy the prompt into ChatGPT / Claude
                </h3>
                <span className="text-xs text-zinc-500">
                  {loadedTerms?.length ?? 0} terms · {categories.length}{" "}
                  categories
                </span>
              </div>
              <textarea
                value={prompt}
                readOnly
                rows={8}
                className="w-full font-mono text-xs px-3 py-2 rounded border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800"
              />
              <button
                onClick={copyPrompt}
                className="mt-2 text-xs px-3 py-1 rounded bg-sky-600 hover:bg-sky-700 text-white"
              >
                {copied ? "✓ Copied" : "Copy prompt"}
              </button>
            </section>
          )}

          {/* Step 3 — paste */}
          {prompt && (
            <section>
              <h3 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200 mb-2">
                3. Paste the JSON response
              </h3>
              <textarea
                value={pasted}
                onChange={(e) => setPasted(e.target.value)}
                rows={5}
                placeholder='{"suggestions": [{"id": "...", "categories": ["prayer"]}, ...]}'
                className="w-full font-mono text-xs px-3 py-2 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
              />
              <button
                onClick={parseResponse}
                disabled={!pasted.trim()}
                className="mt-2 px-3 py-1 text-xs rounded bg-sky-100 dark:bg-sky-900/40 hover:bg-sky-200 text-sky-700 dark:text-sky-300 disabled:opacity-50"
              >
                Preview suggestions
              </button>
            </section>
          )}

          {/* Step 4 — preview + apply */}
          {suggestions && (
            <section>
              <div className="flex items-baseline justify-between mb-2">
                <h3 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">
                  4. Review — tick what to apply
                </h3>
                <span className="text-xs text-zinc-500">
                  {totalTicked} assignment{totalTicked === 1 ? "" : "s"}{" "}
                  selected across {suggestions.length} term
                  {suggestions.length === 1 ? "" : "s"}
                </span>
              </div>
              <div className="border border-zinc-200 dark:border-zinc-700 rounded-lg divide-y divide-zinc-200 dark:divide-zinc-700 max-h-[50vh] overflow-y-auto">
                {suggestions.map((s) => (
                  <div key={s.id} className="p-3 text-sm">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-medium text-zinc-800 dark:text-zinc-200">
                        {s.display}
                      </span>
                      {s.currentCategorySlugs.length > 0 && (
                        <span className="text-[11px] text-zinc-500">
                          already in:{" "}
                          {s.currentCategorySlugs
                            .map(
                              (slug) =>
                                categoriesBySlug.get(slug)?.name ?? slug,
                            )
                            .join(", ")}
                        </span>
                      )}
                    </div>
                    {s.suggestedCategorySlugs.length === 0 ? (
                      <p className="mt-1 text-xs italic text-zinc-400">
                        AI returned no category for this term.
                      </p>
                    ) : (
                      <div className="mt-1 flex flex-wrap gap-2">
                        {s.suggestedCategorySlugs.map((slug) => {
                          const already =
                            s.currentCategorySlugs.includes(slug);
                          const picked = s.picks.has(slug);
                          const cat = categoriesBySlug.get(slug);
                          return (
                            <label
                              key={slug}
                              className={`flex items-center gap-1 px-2 py-0.5 rounded border text-xs cursor-pointer ${
                                already
                                  ? "border-emerald-300 bg-emerald-50 dark:bg-emerald-900/20 text-emerald-700 dark:text-emerald-300 opacity-60"
                                  : picked
                                    ? "border-sky-400 bg-sky-50 dark:bg-sky-900/30 text-sky-700 dark:text-sky-300"
                                    : "border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800"
                              }`}
                              title={already ? "Already applied" : ""}
                            >
                              <input
                                type="checkbox"
                                checked={picked}
                                onChange={() => togglePick(s.id, slug)}
                                disabled={already}
                              />
                              {cat?.name ?? slug}
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </div>
              <div className="mt-3 flex gap-2">
                <button
                  onClick={apply}
                  disabled={busy || totalTicked === 0}
                  className="px-4 py-2 text-sm bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg disabled:opacity-50"
                >
                  {busy ? "Applying…" : `Apply ${totalTicked} assignment${totalTicked === 1 ? "" : "s"}`}
                </button>
                <button
                  onClick={onClose}
                  className="px-4 py-2 text-sm bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 text-zinc-700 dark:text-zinc-300 rounded-lg"
                >
                  Cancel
                </button>
              </div>
            </section>
          )}

          {error && (
            <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
          )}
        </div>
      </div>
    </div>
  );
}

/* ── Prompt builder ────────────────────────────────────────────────── */

function renderPrompt(categories: Category[], terms: Term[]): string {
  const catLines = categories
    .map(
      (c) =>
        `  - ${c.slug}${c.name ? ` — ${c.name}` : ""}${c.description ? `: ${c.description}` : ""}`,
    )
    .join("\n");
  const termList = terms.map((t) => {
    const already = t.categories.map((c) => c.slug);
    return {
      id: t.id,
      term: t.display,
      type: t.type,
      ...(t.bibleRef ? { bibleRef: t.bibleRef } : {}),
      ...(already.length ? { alreadyIn: already } : {}),
    };
  });
  return `You are helping categorise a vocabulary catalog for a Jehovah's Witness family Bible-study app. Each word or phrase in the list below should be tagged with zero or more categories from the available list. A term can belong to multiple categories; a term that doesn't clearly fit any should be returned with an empty "categories" array.

Available categories (use the slug, NOT the name):
${catLines}

Terms to sort — the "id" is opaque, return it verbatim. "alreadyIn" (if present) tells you which categories the term is already tagged with; you may leave those out of your response, or include them if you want to confirm. The admin filters your result before applying, so err on the side of suggesting a category when a term fits:

${JSON.stringify(termList, null, 2)}

Rules:
- JW vocabulary conventions: "Jehovah" (never "the Lord" alone when Jehovah is meant), "brothers and sisters", "the congregation", "the Kingdom".
- No cross imagery; references to Jesus' death should go to a "jesus" / "ransom" category if one exists, not to anything cross-themed.
- Don't invent category slugs — only use the slugs listed above.
- Don't force a fit. Returning an empty "categories" array is correct when no category fits well.
- A term can belong to multiple categories (e.g., "David" could be "bible-characters" AND "kings-and-leaders"). Include every category that fits.

Return ONLY this JSON, nothing before or after (no code fences):

{
  "suggestions": [
    { "id": "<term id>", "categories": ["<slug>", "<slug>"] }
  ]
}`;
}

/* ── JSON extractor (tolerates stray prose or code fences) ────────── */

function extractJson(raw: string): { suggestions?: unknown } | null {
  const clean = raw.trim().replace(/^```(?:json)?\s*/, "").replace(/```\s*$/, "");
  try {
    return JSON.parse(clean);
  } catch {
    // Find the first { ... matching } block
    const start = clean.indexOf("{");
    const end = clean.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(clean.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}
