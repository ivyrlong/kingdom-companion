"use client";

import { useState } from "react";

/**
 * Fastest path to a Watchtower pack: paste a wol.jw.org study URL,
 * the importer extracts the study questions, ChatGPT/Claude web fills
 * in the answers, one save creates the pack with everything in place.
 *
 * Talks to /api/admin/watchtower-prompt/from-url — see that route for
 * the two-step POST contract. Context is MEETING_PREP by default (the
 * route hard-codes it); no manual date picker because the article's
 * week-of metadata flows through the importer.
 */
export default function WatchtowerFromUrlModal({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: (title: string, matched: number, missing: number) => void;
}) {
  // Step 1 state: URL → prompt
  const [url, setUrl] = useState("");
  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState("");
  const [prompt, setPrompt] = useState("");
  const [title, setTitle] = useState("");
  const [questionCount, setQuestionCount] = useState(0);
  const [copied, setCopied] = useState(false);

  // Step 2 state: response → save
  const [pasted, setPasted] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  const havePrompt = prompt.length > 0;

  const fetchPrompt = async () => {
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

  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setSaveError("Clipboard access denied — select the prompt manually.");
    }
  };

  const save = async () => {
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

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <div className="bg-white dark:bg-zinc-900 rounded-2xl shadow-xl w-full max-w-3xl max-h-[90vh] overflow-hidden flex flex-col">
        <div className="px-5 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-baseline justify-between">
          <div>
            <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
              New Watchtower from URL
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Paste a wol.jw.org study article URL. The importer pulls the
              questions; ChatGPT/Claude fills in answers. One save creates
              the pack.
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

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          <section>
            <h3 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200 mb-2">
              1. Paste the article URL
            </h3>
            <div className="flex gap-2">
              <input
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://wol.jw.org/en/wol/d/..."
                className="flex-1 px-3 py-2 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-sm text-zinc-800 dark:text-zinc-200 outline-none focus:ring-2 focus:ring-violet-500"
              />
              <button
                onClick={fetchPrompt}
                disabled={fetching || !url.trim()}
                className="px-4 py-2 text-sm bg-violet-600 hover:bg-violet-700 text-white rounded-lg disabled:opacity-50"
              >
                {fetching ? "Fetching…" : "Fetch"}
              </button>
            </div>
            {fetchError && (
              <p className="mt-2 text-sm text-red-600 dark:text-red-400">
                {fetchError}
              </p>
            )}
            {havePrompt && (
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
          </section>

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

          {havePrompt && (
            <section>
              <h3 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200 mb-2">
                3. Paste the JSON response
              </h3>
              <textarea
                value={pasted}
                onChange={(e) => setPasted(e.target.value)}
                placeholder='{"entries": [{"index": 0, "answer": "...", ...}, ...]}'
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
        </div>

        <div className="px-5 py-3 border-t border-zinc-200 dark:border-zinc-800 flex justify-end gap-2">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-300 rounded-lg"
          >
            Close
          </button>
          <button
            onClick={save}
            disabled={saving || !havePrompt || !pasted.trim()}
            className="px-4 py-2 text-sm bg-violet-600 hover:bg-violet-700 text-white rounded-lg disabled:opacity-50"
          >
            {saving ? "Creating…" : "Create pack"}
          </button>
        </div>
      </div>
    </div>
  );
}
