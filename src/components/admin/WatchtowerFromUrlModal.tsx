"use client";

import { useState } from "react";

/**
 * "New Watchtower" modal. Two input modes:
 *   • Single article (URL)  — paste a wol.jw.org URL, fill one pack
 *   • Monthly issue (EPUB)  — upload a Watchtower EPUB, fill N packs
 *
 * Both modes produce the same visible shape: prompt → JSON paste →
 * save. The data contract differs (one question list vs several), but
 * from the admin's perspective it's the same copy-paste flow.
 *
 * Kept as a single component because the two modes share the prompt
 * textarea, the JSON textarea, and the save-button footer; only the
 * header input and the server endpoint differ. Splitting them into
 * two files would duplicate that chrome.
 */

type Mode = "url" | "epub";

interface ArticleResult {
  title: string;
  packId?: string;
  matched: number;
  missing: number;
  error?: string;
}

interface EpubArticle {
  index: number;
  title: string;
  contextLabel?: string;
  weekOfIso?: string;
  themeReference?: string;
  questions: string[];
}

export default function WatchtowerFromUrlModal({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  // Called on a single-article save only. For EPUB batches the modal
  // handles its own result screen since there are N results.
  onSaved: (title: string, matched: number, missing: number) => void;
}) {
  const [mode, setMode] = useState<Mode>("url");

  // ── Shared state ─────────────────────────────────────────────────
  const [fetchError, setFetchError] = useState("");
  const [fetching, setFetching] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [copied, setCopied] = useState(false);

  const [pasted, setPasted] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  // ── URL-mode state ───────────────────────────────────────────────
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [questionCount, setQuestionCount] = useState(0);

  // ── EPUB-mode state ──────────────────────────────────────────────
  const [epubFile, setEpubFile] = useState<File | null>(null);
  const [issueLabel, setIssueLabel] = useState<string>("");
  const [articles, setArticles] = useState<EpubArticle[]>([]);
  const [skipped, setSkipped] = useState<Array<{ file: string; reason: string }>>(
    [],
  );
  const [batchResults, setBatchResults] = useState<ArticleResult[] | null>(null);

  const switchMode = (m: Mode) => {
    if (mode === m) return;
    setMode(m);
    setFetchError("");
    setPrompt("");
    setPasted("");
    setSaveError("");
    setArticles([]);
    setSkipped([]);
    setBatchResults(null);
  };

  const havePrompt = prompt.length > 0;

  // ── URL mode handlers ────────────────────────────────────────────

  const fetchFromUrl = async () => {
    if (!url.trim()) return;
    setFetching(true);
    setFetchError("");
    setPrompt("");
    try {
      const res = await fetch(`/api/admin/watchtower-prompt/from-url`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: url.trim() }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFetchError(body.error || `Failed (${res.status})`);
        return;
      }
      setPrompt(body.prompt || "");
      setTitle(body.title || "");
      setQuestionCount(body.questionCount || 0);
    } catch (e) {
      setFetchError(
        e instanceof Error ? e.message : "Failed to fetch article.",
      );
    } finally {
      setFetching(false);
    }
  };

  const saveFromUrl = async () => {
    if (!pasted.trim()) {
      setSaveError("Paste the AI's JSON response before saving.");
      return;
    }
    setSaving(true);
    setSaveError("");
    try {
      const res = await fetch(`/api/admin/watchtower-prompt/from-url`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: url.trim(), response: pasted }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSaveError(body.error || `Failed (${res.status})`);
        return;
      }
      onSaved(
        body.title || title,
        body.matched ?? 0,
        (body.missing ?? []).length,
      );
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "Failed to save.");
    } finally {
      setSaving(false);
    }
  };

  // ── EPUB mode handlers ───────────────────────────────────────────

  const fetchFromEpub = async () => {
    if (!epubFile) return;
    setFetching(true);
    setFetchError("");
    setPrompt("");
    setArticles([]);
    setSkipped([]);
    try {
      const form = new FormData();
      form.append("file", epubFile);
      const res = await fetch(`/api/admin/watchtower-prompt/from-epub`, {
        method: "POST",
        body: form,
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFetchError(body.error || `Failed (${res.status})`);
        if (Array.isArray(body.skipped)) setSkipped(body.skipped);
        return;
      }
      setPrompt(body.prompt || "");
      setIssueLabel(body.issueLabel || "");
      setArticles(body.articles || []);
      setSkipped(body.skipped || []);
    } catch (e) {
      setFetchError(e instanceof Error ? e.message : "Failed to parse EPUB.");
    } finally {
      setFetching(false);
    }
  };

  const saveFromEpub = async () => {
    if (!pasted.trim()) {
      setSaveError("Paste the AI's JSON response before saving.");
      return;
    }
    setSaving(true);
    setSaveError("");
    try {
      const res = await fetch(`/api/admin/watchtower-prompt/from-epub/save`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          articles,
          response: pasted,
          issueLabel: issueLabel || undefined,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSaveError(body.error || `Failed (${res.status})`);
        return;
      }
      setBatchResults(body.results || []);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "Failed to save batch.");
    } finally {
      setSaving(false);
    }
  };

  // ── Shared handlers ──────────────────────────────────────────────

  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setSaveError("Clipboard access denied — select the prompt manually.");
    }
  };

  const fetchNow = mode === "url" ? fetchFromUrl : fetchFromEpub;
  const saveNow = mode === "url" ? saveFromUrl : saveFromEpub;
  const canFetch =
    mode === "url" ? !!url.trim() && !fetching : !!epubFile && !fetching;

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <div className="bg-white dark:bg-zinc-900 rounded-2xl shadow-xl w-full max-w-3xl max-h-[90vh] overflow-hidden flex flex-col">
        <div className="px-5 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-baseline justify-between">
          <div>
            <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
              New Watchtower
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Paste a single study URL, or upload a whole monthly EPUB.
              Same copy-paste AI flow either way.
            </p>
          </div>
          <button
            onClick={onClose}
            className="text-zinc-400 hover:text-zinc-600 text-2xl leading-none"
            aria-label="Close"
          >
            ×
          </button>
        </div>

        {/* Mode tabs */}
        <div className="px-5 pt-3">
          <div className="flex gap-1 bg-zinc-100 dark:bg-zinc-800 rounded-lg p-1 w-fit">
            {(["url", "epub"] as const).map((m) => (
              <button
                key={m}
                onClick={() => switchMode(m)}
                className={`px-3 py-1.5 rounded-md text-sm font-medium transition ${
                  mode === m
                    ? "bg-white dark:bg-zinc-700 text-zinc-900 dark:text-zinc-100 shadow-sm"
                    : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-700"
                }`}
              >
                {m === "url" ? "Single article (URL)" : "Monthly issue (EPUB)"}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {/* Step 1 — input */}
          <section>
            <h3 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200 mb-2">
              1. {mode === "url" ? "Paste the article URL" : "Upload the EPUB"}
            </h3>
            {mode === "url" ? (
              <div className="flex gap-2">
                <input
                  type="url"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://wol.jw.org/en/wol/d/..."
                  className="flex-1 px-3 py-2 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-sm text-zinc-800 dark:text-zinc-200 outline-none focus:ring-2 focus:ring-violet-500"
                />
                <button
                  onClick={fetchNow}
                  disabled={!canFetch}
                  className="px-4 py-2 text-sm bg-violet-600 hover:bg-violet-700 text-white rounded-lg disabled:opacity-50"
                >
                  {fetching ? "Fetching…" : "Fetch"}
                </button>
              </div>
            ) : (
              <div className="flex gap-2 items-center">
                <input
                  type="file"
                  accept=".epub,application/epub+zip"
                  onChange={(e) => setEpubFile(e.target.files?.[0] ?? null)}
                  className="text-sm text-zinc-600 dark:text-zinc-300"
                />
                <button
                  onClick={fetchNow}
                  disabled={!canFetch}
                  className="px-4 py-2 text-sm bg-violet-600 hover:bg-violet-700 text-white rounded-lg disabled:opacity-50"
                >
                  {fetching ? "Parsing…" : "Parse"}
                </button>
              </div>
            )}
            {fetchError && (
              <p className="mt-2 text-sm text-red-600 dark:text-red-400">
                {fetchError}
              </p>
            )}
            {mode === "url" && havePrompt && (
              <p className="mt-2 text-xs text-zinc-500">
                Loaded: <span className="font-medium">{title}</span>
                {questionCount > 0 && (
                  <>
                    {" "}
                    · {questionCount} question{questionCount === 1 ? "" : "s"}
                  </>
                )}
              </p>
            )}
            {mode === "epub" && articles.length > 0 && (
              <div className="mt-2 text-xs text-zinc-500 space-y-1">
                {issueLabel && (
                  <p>
                    Issue:{" "}
                    <span className="font-medium text-zinc-700 dark:text-zinc-300">
                      {issueLabel}
                    </span>
                  </p>
                )}
                <p>
                  Found {articles.length} study article
                  {articles.length === 1 ? "" : "s"}:
                </p>
                <ul className="list-disc pl-5 space-y-0.5">
                  {articles.map((a) => (
                    <li key={a.index}>
                      {a.contextLabel && (
                        <span className="text-zinc-500 text-[11px] uppercase tracking-wide mr-1">
                          {a.contextLabel}
                        </span>
                      )}
                      <span className="text-zinc-700 dark:text-zinc-300">
                        {a.title}
                      </span>{" "}
                      ({a.questions.length}q)
                    </li>
                  ))}
                </ul>
                {skipped.length > 0 && (
                  <details className="pt-1">
                    <summary className="cursor-pointer text-zinc-400">
                      {skipped.length} page{skipped.length === 1 ? "" : "s"}{" "}
                      looked like an article but were skipped
                    </summary>
                    <ul className="pl-5 list-disc text-zinc-400 mt-1">
                      {skipped.map((s, i) => (
                        <li key={i}>
                          {s.file}: {s.reason}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            )}
          </section>

          {/* Step 2 — copy prompt */}
          {havePrompt && (
            <section>
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">
                  2. Copy this prompt
                </h3>
                <button
                  onClick={copyPrompt}
                  className="text-xs px-3 py-1 rounded bg-violet-100 dark:bg-violet-900/40 hover:bg-violet-200 text-violet-700 dark:text-violet-300"
                >
                  {copied ? "✓ Copied" : "Copy prompt"}
                </button>
              </div>
              <textarea
                value={prompt}
                readOnly
                rows={10}
                className="w-full font-mono text-xs px-3 py-2 rounded border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300"
              />
            </section>
          )}

          {/* Step 3 — paste response */}
          {havePrompt && !batchResults && (
            <section>
              <h3 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200 mb-2">
                3. Paste the JSON response
              </h3>
              <textarea
                value={pasted}
                onChange={(e) => setPasted(e.target.value)}
                placeholder={
                  mode === "url"
                    ? '{"entries": [{"index": 0, "answer": "...", ...}, ...]}'
                    : '{"articles": [{"article": 0, "entries": [...]}, ...]}'
                }
                rows={8}
                className="w-full font-mono text-xs px-3 py-2 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 outline-none focus:ring-2 focus:ring-violet-500"
              />
              {saveError && (
                <p className="mt-2 text-sm text-red-600 dark:text-red-400">
                  {saveError}
                </p>
              )}
            </section>
          )}

          {/* EPUB batch results */}
          {batchResults && (
            <section className="rounded-xl border border-emerald-200 dark:border-emerald-900/40 bg-emerald-50 dark:bg-emerald-900/10 p-4">
              <p className="text-sm font-semibold text-emerald-700 dark:text-emerald-300">
                ✓ Created {batchResults.filter((r) => r.packId).length} of{" "}
                {batchResults.length} pack
                {batchResults.length === 1 ? "" : "s"}
              </p>
              <ul className="mt-2 space-y-1 text-sm">
                {batchResults.map((r, i) => (
                  <li key={i} className="flex justify-between gap-2">
                    <span className="truncate text-zinc-800 dark:text-zinc-200">
                      {r.packId ? "✓" : "✗"} {r.title}
                    </span>
                    <span className="shrink-0 text-zinc-500">
                      {r.error
                        ? r.error
                        : `${r.matched} filled${r.missing > 0 ? ` · ${r.missing} missing` : ""}`}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs text-zinc-500">
                Open the Manage tab to review, add pictures, or fill any
                missing entries by hand.
              </p>
            </section>
          )}
        </div>

        <div className="px-5 py-3 border-t border-zinc-200 dark:border-zinc-800 flex justify-end gap-2">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-300 rounded-lg"
          >
            {batchResults ? "Done" : "Close"}
          </button>
          {!batchResults && (
            <button
              onClick={saveNow}
              disabled={saving || !havePrompt || !pasted.trim()}
              className="px-4 py-2 text-sm bg-violet-600 hover:bg-violet-700 text-white rounded-lg disabled:opacity-50"
            >
              {saving
                ? "Creating…"
                : mode === "url"
                  ? "Create pack"
                  : `Create ${articles.length} pack${articles.length === 1 ? "" : "s"}`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
