"use client";

import { useState } from "react";

/**
 * URL-first "new OCLM pack" flow. Paste a wol.jw.org workbook-week
 * URL, confirm the preview, click Create — the pack is saved with
 * context = MEETING_PREP (no context dropdown) and the week-of
 * metadata carried through from the article.
 *
 * Mirrors the WatchtowerFromUrlModal shape but reaches two different
 * endpoints:
 *   1. POST /api/admin/wol-import   — fetch + parse the article
 *   2. POST /api/admin/content-packs — save the imported pack
 *
 * Why not combine them server-side? The /wol-import route already
 * services the legacy ContentIngestion review flow; keeping it
 * stateless means both clients share the same import contract.
 */

interface OclmPreview {
  title: string;
  issueLabel?: string;
  sections: Array<{ parts: unknown[] }>;
  songs?: number[];
  scriptures: Array<{ reference: string; text: string }>;
  bibleReadingRange?: { reference: string };
  bibleReadingAssignment?: { reference: string };
  publicationCode?: string;
  sourceUrl: string;
  sourceDocId: string;
  attribution?: string;
  vocabulary: string[];
  keyPeople: string[];
  themes: string[];
  keyPhrases: string[];
}

export default function NewOclmFlow({ onBack }: { onBack: () => void }) {
  const [url, setUrl] = useState("");
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState("");
  const [preview, setPreview] = useState<OclmPreview | null>(null);

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [savedTitle, setSavedTitle] = useState<string | null>(null);

  const importPack = async () => {
    if (!url.trim()) return;
    setImporting(true);
    setImportError("");
    setPreview(null);
    try {
      const res = await fetch(`/api/admin/wol-import`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: url.trim() }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setImportError(body.error || `Failed (${res.status})`);
        return;
      }
      if (body.kind !== "OCLM") {
        setImportError(
          `That URL resolved to a ${body.kind} article. Use the New Watchtower flow for study articles.`,
        );
        return;
      }
      setPreview(body.pack as OclmPreview);
    } catch (e) {
      setImportError(
        e instanceof Error ? e.message : "Failed to import from that URL.",
      );
    } finally {
      setImporting(false);
    }
  };

  const save = async () => {
    if (!preview) return;
    setSaving(true);
    setSaveError("");
    try {
      // Context is hard-coded to MEETING_PREP — the user never picks it
      // for OCLM. Everything else flows straight from the importer.
      const res = await fetch(`/api/admin/content-packs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: preview.title,
          source: "OCLM",
          context: "MEETING_PREP",
          vocabulary: preview.vocabulary,
          scriptures: preview.scriptures,
          keyPeople: preview.keyPeople,
          themes: preview.themes,
          questions: [], // OCLM packs don't use the Watchtower Q&A shape
          keyPhrases: preview.keyPhrases,
          publicationCode: preview.publicationCode,
          bibleReadingRange: preview.bibleReadingRange,
          bibleReadingAssignment: preview.bibleReadingAssignment,
          songs: preview.songs,
          sections: preview.sections,
          sourceUrl: preview.sourceUrl,
          sourceDocId: preview.sourceDocId,
          attribution: preview.attribution,
          issueLabel: preview.issueLabel,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSaveError(body.error || `Failed (${res.status})`);
        return;
      }
      setSavedTitle(preview.title);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "Failed to save.");
    } finally {
      setSaving(false);
    }
  };

  const partsTotal = preview
    ? preview.sections.reduce((n, s) => n + s.parts.length, 0)
    : 0;

  if (savedTitle) {
    return (
      <div className="max-w-2xl space-y-4">
        <button
          onClick={onBack}
          className="text-sm text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300"
        >
          ← Back
        </button>
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/40 bg-emerald-50 dark:bg-emerald-900/10 p-5">
          <p className="text-sm font-semibold text-emerald-700 dark:text-emerald-300">
            ✓ Created
          </p>
          <p className="mt-1 text-emerald-900 dark:text-emerald-100">
            &ldquo;{savedTitle}&rdquo; is ready. Open the Manage tab to
            review, add AI insights, or link pictures.
          </p>
        </div>
        <button
          onClick={() => {
            setSavedTitle(null);
            setPreview(null);
            setUrl("");
            setImportError("");
            setSaveError("");
          }}
          className="px-4 py-2 text-sm bg-coral-600 hover:bg-coral-700 text-white rounded-lg"
        >
          Create another
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-3xl space-y-5">
      <button
        onClick={onBack}
        className="text-sm text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300"
      >
        ← Back
      </button>

      <div>
        <h2 className="text-xl font-semibold text-zinc-900 dark:text-zinc-50">
          New Life &amp; Ministry pack
        </h2>
        <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-1">
          Paste a wol.jw.org workbook-week URL. The importer pulls the
          full agenda (parts, songs, references, Bible reading range) —
          body prose stays at WOL.
        </p>
      </div>

      <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4 space-y-2">
        <div className="flex gap-2">
          <input
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://wol.jw.org/en/wol/d/..."
            className="flex-1 px-3 py-2 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-sm text-zinc-800 dark:text-zinc-200 outline-none focus:ring-2 focus:ring-sky-500"
          />
          <button
            onClick={importPack}
            disabled={importing || !url.trim()}
            className="px-4 py-2 text-sm bg-sky-600 hover:bg-sky-700 text-white rounded-lg disabled:opacity-50"
          >
            {importing ? "Importing…" : "Import"}
          </button>
        </div>
        {importError && (
          <p className="text-sm text-red-600 dark:text-red-400">
            {importError}
          </p>
        )}
      </section>

      {preview && (
        <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-3">
          <div>
            <p className="text-xs uppercase tracking-wide font-semibold text-zinc-500 dark:text-zinc-400">
              Imported
            </p>
            <h3 className="mt-1 text-lg font-semibold text-zinc-900 dark:text-zinc-50">
              {preview.title}
            </h3>
            {preview.issueLabel && (
              <p className="text-sm text-zinc-500 dark:text-zinc-400">
                {preview.issueLabel}
              </p>
            )}
          </div>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
            <dt className="text-zinc-500">Parts</dt>
            <dd className="text-zinc-800 dark:text-zinc-200 tabular-nums">
              {partsTotal} across {preview.sections.length} sections
            </dd>
            <dt className="text-zinc-500">Scriptures</dt>
            <dd className="text-zinc-800 dark:text-zinc-200 tabular-nums">
              {preview.scriptures.length}
            </dd>
            {preview.bibleReadingRange && (
              <>
                <dt className="text-zinc-500">Bible reading</dt>
                <dd className="text-zinc-800 dark:text-zinc-200">
                  {preview.bibleReadingRange.reference}
                </dd>
              </>
            )}
            {preview.songs && preview.songs.length > 0 && (
              <>
                <dt className="text-zinc-500">Songs</dt>
                <dd className="text-zinc-800 dark:text-zinc-200 tabular-nums">
                  {preview.songs.join(", ")}
                </dd>
              </>
            )}
          </dl>
          {saveError && (
            <p className="text-sm text-red-600 dark:text-red-400">
              {saveError}
            </p>
          )}
          <div className="flex justify-end pt-2">
            <button
              onClick={save}
              disabled={saving}
              className="px-4 py-2 text-sm bg-coral-600 hover:bg-coral-700 text-white rounded-lg disabled:opacity-50"
            >
              {saving ? "Creating…" : "Create pack"}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
