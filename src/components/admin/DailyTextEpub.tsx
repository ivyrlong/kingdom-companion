"use client";

/**
 * Daily Text — EPUB bulk workflow.
 *
 *   1. Upload the annual "Examining the Scriptures Daily" EPUB.
 *   2. Server extracts all 365 drafts (verse + published comment).
 *   3. Admin picks a batch (default: one month at a time).
 *   4. Server builds ONE paste-ready prompt covering every day in the
 *      batch, which the admin feeds to ChatGPT or Claude.
 *   5. Admin pastes the returned JSON array back; server matches on
 *      date and saves one DAILY_TEXT ContentPack per day.
 *
 * The published comment is held in browser memory for prompt-building
 * only. It is never written to our DB (see src/lib/daily-text.ts).
 */

import { useMemo, useState } from "react";

interface Draft {
  date: string; // ISO datetime
  weekday: string;
  scriptureRef: string;
  scriptureTextFromEpub: string;
  publishedComment: string;
}

interface ParseResult {
  year: number;
  yearSource: string;
  drafts: Draft[];
  skipped: Array<{ file: string; reason: string }>;
}

interface SaveResult {
  total: number;
  created: number;
  replaced: number;
  skipped: number;
  unusableParaphrases: Array<{ date: string; reason: string }>;
  orphanedParaphrases: number;
  results: Array<{
    date: string;
    status: "created" | "replaced" | "no-paraphrase" | "error";
    message?: string;
    overLengthTiers?: string[];
    missingTiers?: string[];
  }>;
}

type Step = "upload" | "review" | "prompt" | "paste" | "done";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export default function DailyTextEpub() {
  const [step, setStep] = useState<Step>("upload");
  const [file, setFile] = useState<File | null>(null);
  const [defaultYear, setDefaultYear] = useState<number>(
    new Date().getUTCFullYear(),
  );
  const [parse, setParse] = useState<ParseResult | null>(null);
  const [selectedDates, setSelectedDates] = useState<Set<string>>(new Set());
  const [prompt, setPrompt] = useState<string>("");
  const [paste, setPaste] = useState<string>("");
  const [saveResult, setSaveResult] = useState<SaveResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>("");

  // ── Step: upload ────────────────────────────────────────────────────

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return;
    setLoading(true);
    setError("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("defaultYear", String(defaultYear));
      const res = await fetch("/api/admin/daily-text/epub-parse", {
        method: "POST",
        body: fd,
      });
      const data = (await res.json()) as ParseResult | { error: string };
      if (!res.ok || "error" in data) {
        throw new Error(("error" in data && data.error) || "Parse failed");
      }
      setParse(data);
      // Default selection: January if present, else the first month.
      const months = new Set(data.drafts.map((d) => d.date.slice(0, 7)));
      const firstMonth = Array.from(months).sort()[0];
      setSelectedDates(
        new Set(
          data.drafts
            .filter((d) => d.date.startsWith(firstMonth))
            .map((d) => d.date.slice(0, 10)),
        ),
      );
      setStep("review");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  // ── Step: review (pick batch) ───────────────────────────────────────

  const monthsAvailable = useMemo(() => {
    if (!parse) return [] as Array<{ key: string; label: string; count: number }>;
    const groups = new Map<string, number>();
    for (const d of parse.drafts) {
      const key = d.date.slice(0, 7); // YYYY-MM
      groups.set(key, (groups.get(key) ?? 0) + 1);
    }
    return Array.from(groups.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, count]) => {
        const [yyyy, mm] = key.split("-");
        return {
          key,
          label: `${MONTHS[parseInt(mm, 10) - 1]} ${yyyy}`,
          count,
        };
      });
  }, [parse]);

  function selectMonth(monthKey: string) {
    if (!parse) return;
    setSelectedDates(
      new Set(
        parse.drafts
          .filter((d) => d.date.startsWith(monthKey))
          .map((d) => d.date.slice(0, 10)),
      ),
    );
  }

  function toggleOne(iso: string) {
    setSelectedDates((prev) => {
      const next = new Set(prev);
      if (next.has(iso)) next.delete(iso);
      else next.add(iso);
      return next;
    });
  }

  async function handleGeneratePrompt() {
    if (!parse) return;
    setLoading(true);
    setError("");
    try {
      const entries = parse.drafts
        .filter((d) => selectedDates.has(d.date.slice(0, 10)))
        .map((d) => ({
          date: d.date.slice(0, 10),
          scriptureRef: d.scriptureRef,
          scriptureText: d.scriptureTextFromEpub,
          sourceComment: d.publishedComment,
        }));
      if (entries.length === 0) {
        throw new Error("Select at least one day first.");
      }
      if (entries.length > 40) {
        throw new Error(
          `Batch has ${entries.length} days — the AI response truncates past ~40. Split it into smaller batches.`,
        );
      }
      const res = await fetch("/api/admin/daily-text/bulk-prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entries }),
      });
      const data = (await res.json()) as
        | { prompt: string; entryCount: number }
        | { error: string };
      if (!res.ok || "error" in data) {
        throw new Error(("error" in data && data.error) || "Prompt build failed");
      }
      setPrompt(data.prompt);
      setStep("prompt");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  // ── Step: paste back + save ─────────────────────────────────────────

  async function handleSave() {
    if (!parse) return;
    setLoading(true);
    setError("");
    try {
      const drafts = parse.drafts
        .filter((d) => selectedDates.has(d.date.slice(0, 10)))
        .map((d) => ({
          date: d.date.slice(0, 10),
          scriptureRef: d.scriptureRef,
          scriptureText: d.scriptureTextFromEpub,
        }));
      const res = await fetch("/api/admin/daily-text/epub-bulk-save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ drafts, paraphrases: paste }),
      });
      const data = (await res.json()) as
        | SaveResult
        | { error: string; details?: { fieldErrors?: Record<string, string[]> } };
      if (!res.ok || "error" in data) {
        const base = ("error" in data && data.error) || "Save failed";
        const fe =
          ("details" in data && data.details?.fieldErrors) || undefined;
        const extras = fe
          ? Object.entries(fe)
              .map(([k, v]) => `${k}: ${v.join(", ")}`)
              .join(" · ")
          : "";
        throw new Error(extras ? `${base} — ${extras}` : base);
      }
      setSaveResult(data);
      setStep("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  function resetForNextBatch() {
    setPrompt("");
    setPaste("");
    setSaveResult(null);
    setStep("review");
  }

  function resetAll() {
    setFile(null);
    setParse(null);
    setSelectedDates(new Set());
    setPrompt("");
    setPaste("");
    setSaveResult(null);
    setError("");
    setStep("upload");
  }

  // ── Render ──────────────────────────────────────────────────────────

  if (step === "upload") {
    return (
      <form onSubmit={handleUpload} className="space-y-4">
        <div>
          <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">
            Yearbook EPUB
          </label>
          <input
            type="file"
            accept=".epub"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="block w-full text-sm text-zinc-900 dark:text-zinc-100 file:mr-4 file:py-2 file:px-4 file:rounded-full file:border-0 file:text-sm file:font-semibold file:bg-coral-50 file:text-coral-700 hover:file:bg-coral-100"
          />
          <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">
            The annual "Examining the Scriptures Daily" EPUB (e.g. es27_E.epub).
            The source comment is used to build an AI prompt and then dropped —
            never stored.
          </p>
        </div>
        <div>
          <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">
            Default year (used only if the EPUB doesn't declare one)
          </label>
          <input
            type="number"
            value={defaultYear}
            onChange={(e) => setDefaultYear(parseInt(e.target.value, 10))}
            className="w-32 px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100"
          />
        </div>
        {error && (
          <div className="text-sm text-red-600 dark:text-red-400">{error}</div>
        )}
        <button
          type="submit"
          disabled={!file || loading}
          className="px-4 py-2 rounded-lg bg-coral-600 text-white font-medium disabled:opacity-50"
        >
          {loading ? "Extracting…" : "Upload & extract"}
        </button>
      </form>
    );
  }

  if (step === "review" && parse) {
    const selectedCount = selectedDates.size;
    const visibleMonth =
      Array.from(selectedDates).sort()[0]?.slice(0, 7) ??
      parse.drafts[0]?.date.slice(0, 7);
    const visibleDrafts = parse.drafts.filter((d) =>
      d.date.startsWith(visibleMonth),
    );

    return (
      <div className="space-y-6">
        <div className="bg-coral-50 dark:bg-coral-900/20 border border-coral-200 dark:border-coral-800 rounded-xl p-4">
          <p className="font-medium text-coral-700 dark:text-coral-300">
            Extracted {parse.drafts.length} daily entries ({parse.year},{" "}
            {parse.yearSource})
          </p>
          {parse.skipped.length > 0 && (
            <p className="text-sm text-coral-600 dark:text-coral-400 mt-1">
              {parse.skipped.length} pages were skipped (format mismatches).
            </p>
          )}
        </div>

        <div>
          <div className="text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-2">
            Pick a batch
          </div>
          <div className="flex flex-wrap gap-2">
            {monthsAvailable.map((m) => (
              <button
                key={m.key}
                type="button"
                onClick={() => selectMonth(m.key)}
                className={`px-3 py-1.5 rounded-lg text-sm border ${
                  visibleMonth === m.key
                    ? "bg-coral-600 border-coral-600 text-white"
                    : "bg-white dark:bg-zinc-800 border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300"
                }`}
              >
                {m.label} ({m.count})
              </button>
            ))}
          </div>
        </div>

        <div className="border border-zinc-200 dark:border-zinc-700 rounded-xl overflow-hidden">
          <div className="bg-zinc-50 dark:bg-zinc-900 px-4 py-2 text-xs font-medium text-zinc-500 dark:text-zinc-400 flex gap-4">
            <span className="w-6"></span>
            <span className="w-24">Date</span>
            <span className="w-36">Scripture ref</span>
            <span className="flex-1">Comment preview</span>
          </div>
          <div className="divide-y divide-zinc-200 dark:divide-zinc-700 max-h-96 overflow-y-auto">
            {visibleDrafts.map((d) => {
              const iso = d.date.slice(0, 10);
              const selected = selectedDates.has(iso);
              return (
                <label
                  key={iso}
                  className="flex items-start gap-4 px-4 py-3 text-sm hover:bg-zinc-50 dark:hover:bg-zinc-900 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    className="w-6 mt-1"
                    checked={selected}
                    onChange={() => toggleOne(iso)}
                  />
                  <span className="w-24 font-medium text-zinc-700 dark:text-zinc-300">
                    {iso}
                  </span>
                  <span className="w-36 text-zinc-600 dark:text-zinc-400">
                    {d.scriptureRef}
                  </span>
                  <span className="flex-1 text-zinc-500 dark:text-zinc-400 line-clamp-2">
                    {d.publishedComment.slice(0, 180)}…
                  </span>
                </label>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleGeneratePrompt}
            disabled={selectedCount === 0 || loading}
            className="px-4 py-2 rounded-lg bg-coral-600 text-white font-medium disabled:opacity-50"
          >
            {loading ? "Building…" : `Build prompt for ${selectedCount} day${selectedCount === 1 ? "" : "s"}`}
          </button>
          <button
            type="button"
            onClick={resetAll}
            className="px-3 py-2 text-sm text-zinc-500 hover:text-zinc-700"
          >
            Upload a different EPUB
          </button>
        </div>
        {error && (
          <div className="text-sm text-red-600 dark:text-red-400">{error}</div>
        )}
      </div>
    );
  }

  if (step === "prompt") {
    return (
      <div className="space-y-4">
        <div className="text-sm text-zinc-600 dark:text-zinc-400">
          Copy the prompt below, paste it into ChatGPT or Claude, then copy
          the JSON array it returns and paste that back on the next screen.
        </div>
        <textarea
          value={prompt}
          readOnly
          rows={14}
          className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-xs font-mono text-zinc-900 dark:text-zinc-100"
        />
        <div className="flex gap-3">
          <button
            type="button"
            onClick={() => {
              navigator.clipboard.writeText(prompt);
            }}
            className="px-4 py-2 rounded-lg bg-coral-600 text-white font-medium"
          >
            Copy prompt
          </button>
          <button
            type="button"
            onClick={() => setStep("paste")}
            className="px-4 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300"
          >
            I've got the AI response →
          </button>
          <button
            type="button"
            onClick={() => setStep("review")}
            className="px-3 py-2 text-sm text-zinc-500 hover:text-zinc-700"
          >
            ← back to batch
          </button>
        </div>
      </div>
    );
  }

  if (step === "paste") {
    return (
      <div className="space-y-4">
        <div className="text-sm text-zinc-600 dark:text-zinc-400">
          Paste the JSON array the AI returned. On save, each day becomes
          a DAILY_TEXT ContentPack with auto-generated game instances.
        </div>
        <textarea
          value={paste}
          onChange={(e) => setPaste(e.target.value)}
          rows={14}
          placeholder='[{"date":"2027-01-01","littleOnes":{"summary":"…"},"youth":{"summary":"…"},"adult":{"summary":"…"},"family":{"summary":"…","discussionQuestion":"…"}}, …]'
          className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs font-mono text-zinc-900 dark:text-zinc-100"
        />
        <div className="flex gap-3">
          <button
            type="button"
            onClick={handleSave}
            disabled={!paste.trim() || loading}
            className="px-4 py-2 rounded-lg bg-coral-600 text-white font-medium disabled:opacity-50"
          >
            {loading ? "Saving…" : "Save all"}
          </button>
          <button
            type="button"
            onClick={() => setStep("prompt")}
            className="px-3 py-2 text-sm text-zinc-500 hover:text-zinc-700"
          >
            ← back to prompt
          </button>
        </div>
        {error && (
          <div className="text-sm text-red-600 dark:text-red-400">{error}</div>
        )}
      </div>
    );
  }

  if (step === "done" && saveResult) {
    const errors = saveResult.results.filter((r) => r.status === "error");
    const noPara = saveResult.results.filter(
      (r) => r.status === "no-paraphrase",
    );
    return (
      <div className="space-y-4">
        <div className="bg-coral-50 dark:bg-coral-900/20 border border-coral-200 dark:border-coral-800 rounded-xl p-4">
          <p className="font-medium text-coral-700 dark:text-coral-300">
            {saveResult.created} created, {saveResult.replaced} replaced,{" "}
            {saveResult.skipped} skipped out of {saveResult.total} days.
          </p>
          {saveResult.orphanedParaphrases > 0 && (
            <p className="text-sm text-coral-600 dark:text-coral-400 mt-1">
              {saveResult.orphanedParaphrases} pasted entries didn't carry a
              usable `date` field.
            </p>
          )}
        </div>
        {errors.length > 0 && (
          <div className="border border-red-200 dark:border-red-800 rounded-xl p-3">
            <p className="font-medium text-red-700 dark:text-red-400 text-sm mb-1">
              Errors ({errors.length})
            </p>
            <ul className="text-xs text-red-600 dark:text-red-400 space-y-1">
              {errors.slice(0, 20).map((r) => (
                <li key={r.date}>
                  {r.date}: {r.message}
                </li>
              ))}
            </ul>
          </div>
        )}
        {noPara.length > 0 && (
          <div className="border border-amber-200 dark:border-amber-800 rounded-xl p-3">
            <p className="font-medium text-amber-700 dark:text-amber-400 text-sm mb-1">
              Days with no matching paraphrase ({noPara.length})
            </p>
            <p className="text-xs text-amber-600 dark:text-amber-400">
              Build a new prompt for just these days and rerun.
            </p>
          </div>
        )}
        <div className="flex gap-3">
          <button
            type="button"
            onClick={resetForNextBatch}
            className="px-4 py-2 rounded-lg bg-coral-600 text-white font-medium"
          >
            Next batch
          </button>
          <button
            type="button"
            onClick={resetAll}
            className="px-3 py-2 text-sm text-zinc-500 hover:text-zinc-700"
          >
            Upload a different EPUB
          </button>
        </div>
      </div>
    );
  }

  return null;
}
