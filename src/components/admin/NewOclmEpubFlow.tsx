"use client";

/**
 * New Life & Ministry (OCLM) via EPUB. The bi-monthly workbook holds
 * 8 weeks; the admin picks which batch to send to the AI (1 / 2 / 4
 * weeks per prompt, default 2 — any more overflows ChatGPT web for
 * the richer three-tier output). Each selected week becomes its own
 * pack via the shared `createPackWithSideEffects` helper.
 */

import { useMemo, useState } from "react";

interface OclmItem {
  key: string;
  kind: string;
  subheading: string;
  sourceText: string;
  references: Array<{
    citation: string;
    prose?: string;
    embeddedQuestions?: Array<{ label: string; question: string }>;
  }>;
  scenarioTag?: string;
}

interface OclmWeek {
  index: number;
  file: string;
  dateRange: string;
  weekOfIso: string;
  bibleReadingRange: string;
  bibleReadingText?: string;
  cbsAssignment?: string;
  livingPartTitle?: string;
  items: OclmItem[];
}

interface SaveResult {
  weekIndex: number;
  title: string;
  packId?: string;
  questions: number;
  missing: number;
  error?: string;
}

type BatchSize = 1 | 2 | 4;

export default function NewOclmEpubFlow({ onBack }: { onBack: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [issueLabel, setIssueLabel] = useState<string | undefined>();
  const [weeks, setWeeks] = useState<OclmWeek[]>([]);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [batchSize, setBatchSize] = useState<BatchSize>(2);
  const [batchCursor, setBatchCursor] = useState(0);

  const [prompt, setPrompt] = useState("");
  const [copied, setCopied] = useState(false);
  const [pasted, setPasted] = useState("");

  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [results, setResults] = useState<SaveResult[] | null>(null);

  // Split the selected week indexes into contiguous batches of `batchSize`.
  const batches = useMemo(() => {
    const picked = [...selected].sort((a, b) => a - b);
    const out: number[][] = [];
    for (let i = 0; i < picked.length; i += batchSize) {
      out.push(picked.slice(i, i + batchSize));
    }
    return out;
  }, [selected, batchSize]);

  const currentBatch = batches[batchCursor] ?? [];

  const selectAll = () => setSelected(new Set(weeks.map((w) => w.index)));
  const selectNone = () => setSelected(new Set());
  const toggleWeek = (i: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });
    setPrompt("");
    setPasted("");
    setResults(null);
  };

  const parseEpub = async () => {
    if (!file) return;
    setFetching(true);
    setFetchError("");
    setWeeks([]);
    setResults(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/admin/oclm-prompt/from-epub", {
        method: "POST",
        body: form,
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFetchError(body.error || `Parse failed (${res.status})`);
        return;
      }
      setWeeks(body.weeks ?? []);
      setIssueLabel(body.issueLabel);
      // Default to selecting all weeks.
      setSelected(new Set((body.weeks ?? []).map((w: OclmWeek) => w.index)));
      setBatchCursor(0);
    } catch (e) {
      setFetchError(e instanceof Error ? e.message : "EPUB parse failed.");
    } finally {
      setFetching(false);
    }
  };

  const generatePrompt = async () => {
    if (currentBatch.length === 0) return;
    setFetching(true);
    setFetchError("");
    setPrompt("");
    setPasted("");
    try {
      const res = await fetch("/api/admin/oclm-prompt/from-epub", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ weeks, indexes: currentBatch }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFetchError(body.error || `Prompt build failed (${res.status})`);
        return;
      }
      setPrompt(body.prompt ?? "");
    } catch (e) {
      setFetchError(e instanceof Error ? e.message : "Prompt build failed.");
    } finally {
      setFetching(false);
    }
  };

  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setSaveError("Clipboard denied — select the prompt manually.");
    }
  };

  const saveBatch = async () => {
    if (!pasted.trim() || currentBatch.length === 0) {
      setSaveError("Paste the AI JSON response before saving.");
      return;
    }
    setSaving(true);
    setSaveError("");
    try {
      const res = await fetch("/api/admin/oclm-prompt/from-epub/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          weeks,
          response: pasted,
          issueLabel,
          onlyIndexes: currentBatch,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSaveError(body.error || `Save failed (${res.status})`);
        return;
      }
      setResults(body.results || []);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "Save failed.");
    } finally {
      setSaving(false);
    }
  };

  const nextBatch = () => {
    setBatchCursor((c) => Math.min(c + 1, batches.length - 1));
    setPrompt("");
    setPasted("");
    setResults(null);
  };

  const havePrompt = prompt.length > 0;
  const hasWeeks = weeks.length > 0;

  return (
    <div className="max-w-5xl mx-auto px-6 py-6">
      <button
        onClick={onBack}
        className="text-sm text-zinc-500 hover:text-zinc-700 mb-4"
      >
        ← Back to Create
      </button>
      <h2 className="text-2xl font-semibold mb-1">
        New Life &amp; Ministry — from EPUB
      </h2>
      <p className="text-sm text-zinc-500 mb-6">
        Upload the bi-monthly workbook (<code>mwb_E_YYYYMM.epub</code>),
        pick which weeks to generate, run the prompt through ChatGPT or
        Claude, and paste the JSON back. Each week becomes its own pack
        linked to its Monday.
      </p>

      {/* Step 1 — upload */}
      <section className="mb-6">
        <h3 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200 mb-2">
          1. Upload the EPUB
        </h3>
        <div className="flex gap-2 items-center">
          <input
            type="file"
            accept=".epub,application/epub+zip"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setWeeks([]);
              setPrompt("");
              setResults(null);
            }}
            className="text-sm text-zinc-600 dark:text-zinc-300"
          />
          <button
            onClick={parseEpub}
            disabled={!file || fetching}
            className="px-4 py-2 text-sm bg-sky-600 hover:bg-sky-700 text-white rounded-lg disabled:opacity-50"
          >
            {fetching ? "Parsing…" : "Parse"}
          </button>
        </div>
        {fetchError && (
          <p className="mt-2 text-sm text-red-600 dark:text-red-400">
            {fetchError}
          </p>
        )}
      </section>

      {/* Step 2 — pick weeks + batch size */}
      {hasWeeks && (
        <section className="mb-6">
          <div className="flex items-baseline justify-between mb-2">
            <h3 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">
              2. Pick weeks and batch size
            </h3>
            <div className="text-xs text-zinc-500">
              {issueLabel} · {weeks.length} weeks
            </div>
          </div>
          <div className="flex gap-2 text-xs mb-2">
            <button
              onClick={selectAll}
              className="text-sky-600 hover:underline"
            >
              Select all
            </button>
            <span className="text-zinc-300">·</span>
            <button
              onClick={selectNone}
              className="text-sky-600 hover:underline"
            >
              Select none
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {weeks.map((w) => (
              <label
                key={w.index}
                className={`flex items-start gap-2 p-2 rounded border text-sm cursor-pointer ${
                  selected.has(w.index)
                    ? "border-sky-400 bg-sky-50 dark:bg-sky-900/20"
                    : "border-zinc-200 dark:border-zinc-700"
                }`}
              >
                <input
                  type="checkbox"
                  checked={selected.has(w.index)}
                  onChange={() => toggleWeek(w.index)}
                  className="mt-0.5"
                />
                <div className="flex-1">
                  <div className="font-medium text-zinc-800 dark:text-zinc-200">
                    {w.dateRange}{" "}
                    <span className="text-zinc-400 font-normal">
                      · {w.bibleReadingRange}
                    </span>
                  </div>
                  <div className="text-xs text-zinc-500 mt-0.5">
                    {w.items.length} items
                    {(() => {
                      const grounded = w.items.reduce(
                        (n, it) =>
                          n + it.references.filter((r) => r.prose).length,
                        0,
                      );
                      return grounded > 0 ? (
                        <> · {grounded} refs grounded</>
                      ) : null;
                    })()}
                    {w.cbsAssignment && <> · CBS: {w.cbsAssignment}</>}
                  </div>
                </div>
              </label>
            ))}
          </div>

          <div className="mt-3 flex items-center gap-3 text-sm">
            <span className="text-zinc-600 dark:text-zinc-300">
              Batch size:
            </span>
            {([1, 2, 4] as BatchSize[]).map((n) => (
              <button
                key={n}
                onClick={() => {
                  setBatchSize(n);
                  setBatchCursor(0);
                  setPrompt("");
                  setPasted("");
                  setResults(null);
                }}
                className={`px-3 py-1 rounded ${
                  batchSize === n
                    ? "bg-sky-600 text-white"
                    : "bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300"
                }`}
              >
                {n} week{n === 1 ? "" : "s"}
              </button>
            ))}
            <span className="text-xs text-zinc-500 ml-2">
              → {batches.length} batch{batches.length === 1 ? "" : "es"} of
              up to {batchSize} week{batchSize === 1 ? "" : "s"}
            </span>
          </div>
        </section>
      )}

      {/* Step 3 — generate + copy prompt */}
      {hasWeeks && currentBatch.length > 0 && (
        <section className="mb-6">
          <div className="flex items-baseline justify-between mb-2">
            <h3 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">
              3. Prompt for batch {batchCursor + 1} of {batches.length} —
              weeks{" "}
              {currentBatch
                .map((i) => weeks.find((w) => w.index === i)?.dateRange)
                .filter(Boolean)
                .join(", ")}
            </h3>
            <div className="flex gap-2">
              <button
                onClick={generatePrompt}
                disabled={fetching}
                className="text-xs px-3 py-1 rounded bg-sky-100 dark:bg-sky-900/40 hover:bg-sky-200 text-sky-700 dark:text-sky-300"
              >
                {havePrompt ? "Regenerate" : "Generate prompt"}
              </button>
              {havePrompt && (
                <button
                  onClick={copyPrompt}
                  className="text-xs px-3 py-1 rounded bg-sky-600 hover:bg-sky-700 text-white"
                >
                  {copied ? "✓ Copied" : "Copy prompt"}
                </button>
              )}
            </div>
          </div>
          {havePrompt && (
            <textarea
              value={prompt}
              readOnly
              rows={10}
              className="w-full font-mono text-xs px-3 py-2 rounded border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300"
            />
          )}
        </section>
      )}

      {/* Step 4 — paste response */}
      {havePrompt && !results && (
        <section className="mb-6">
          <h3 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200 mb-2">
            4. Paste the JSON response
          </h3>
          <textarea
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
            placeholder='{"weeks": [{"week": 0, "vocabulary": [...], "entries": [...]}, ...]}'
            rows={8}
            className="w-full font-mono text-xs px-3 py-2 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 outline-none focus:ring-2 focus:ring-sky-500"
          />
          {saveError && (
            <p className="mt-2 text-sm text-red-600 dark:text-red-400">
              {saveError}
            </p>
          )}
          <div className="mt-3 flex gap-2">
            <button
              onClick={saveBatch}
              disabled={saving || !pasted.trim()}
              className="px-4 py-2 text-sm bg-sky-600 hover:bg-sky-700 text-white rounded-lg disabled:opacity-50"
            >
              {saving
                ? "Creating…"
                : `Create ${currentBatch.length} pack${currentBatch.length === 1 ? "" : "s"}`}
            </button>
          </div>
        </section>
      )}

      {/* Step 5 — results */}
      {results && (
        <section className="rounded-xl border border-emerald-200 dark:border-emerald-900/40 bg-emerald-50 dark:bg-emerald-900/10 p-4 mb-6">
          <p className="text-sm font-semibold text-emerald-700 dark:text-emerald-300">
            ✓ Batch {batchCursor + 1}: created{" "}
            {results.filter((r) => r.packId).length} of {results.length} pack
            {results.length === 1 ? "" : "s"}
          </p>
          <ul className="mt-2 space-y-1 text-sm">
            {results.map((r, i) => (
              <li key={i} className="flex justify-between gap-2">
                <span className="truncate text-zinc-800 dark:text-zinc-200">
                  {r.packId ? "✓" : "✗"} {r.title}
                </span>
                <span className="shrink-0 text-zinc-500">
                  {r.error
                    ? r.error
                    : `${r.questions} Qs${r.missing > 0 ? ` · ${r.missing} missing` : ""}`}
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex gap-2">
            {batchCursor < batches.length - 1 && (
              <button
                onClick={nextBatch}
                className="px-4 py-2 text-sm bg-sky-600 hover:bg-sky-700 text-white rounded-lg"
              >
                Next batch →
              </button>
            )}
            <button
              onClick={onBack}
              className="px-4 py-2 text-sm bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-300 rounded-lg"
            >
              Done
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
