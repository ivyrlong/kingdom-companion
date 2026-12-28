"use client";

import { useState } from "react";
import WatchtowerFromUrlModal from "./WatchtowerFromUrlModal";
import NewOclmEpubFlow from "./NewOclmEpubFlow";
import DailyTextEpub from "./DailyTextEpub";

/**
 * Create-tab landing: three source-specific entry points, nothing else.
 *
 * Replaces the old monolithic ContentIngestion form. Each card owns a
 * single ingest path:
 *   - Watchtower: URL + AI prompt + JSON paste → pack with answers
 *   - Life & Ministry: URL → confirm preview → pack
 *   - Daily Text: EPUB upload (the existing bulk flow)
 *
 * No game-context dropdown, no manual week-of picker — context is
 * baked into each path (MEETING_PREP / MEETING_PREP / DAILY) and
 * dates ride along with the source data (article metadata, JSON
 * entries, Monday-anchored by downstream consumers).
 */

type Mode = "landing" | "watchtower" | "oclm" | "daily";

export default function CreateContentLanding() {
  const [mode, setMode] = useState<Mode>("landing");
  const [wtMsg, setWtMsg] = useState<string>("");

  if (mode === "watchtower") {
    // Watchtower is a modal rather than an inline flow so the landing
    // still shows behind it — easier to pick a different source if the
    // admin realises mid-stream they grabbed the wrong URL.
    return (
      <>
        <Landing openMode={setMode} toast={wtMsg} />
        <WatchtowerFromUrlModal
          onClose={() => setMode("landing")}
          onSaved={(title, matched, missing) => {
            setMode("landing");
            setWtMsg(
              `✓ Created "${title}" with ${matched} answered question${matched === 1 ? "" : "s"}${missing > 0 ? ` (${missing} still missing — open the pack to review)` : ""}.`,
            );
          }}
        />
      </>
    );
  }

  if (mode === "oclm") {
    return <NewOclmEpubFlow onBack={() => setMode("landing")} />;
  }

  if (mode === "daily") {
    return (
      <div className="space-y-4">
        <button
          onClick={() => setMode("landing")}
          className="text-sm text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300"
        >
          ← Back
        </button>
        <DailyTextEpub />
      </div>
    );
  }

  return <Landing openMode={setMode} toast={wtMsg} />;
}

function Landing({
  openMode,
  toast,
}: {
  openMode: (m: Mode) => void;
  toast: string;
}) {
  return (
    <div className="space-y-6">
      {toast && (
        <div className="text-sm text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-900/20 rounded-lg px-3 py-2">
          {toast}
        </div>
      )}

      <div>
        <h2 className="text-xl font-semibold text-zinc-900 dark:text-zinc-50">
          What are you creating?
        </h2>
        <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-1">
          Pick a source to start. Each one has a tight, source-specific
          flow — no context dropdowns, no manual date entry.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <SourceCard
          label="New Watchtower"
          description="Paste one study URL or upload a whole monthly EPUB. Either way: one AI prompt, one JSON paste, packs created with answers filled in."
          accent="violet"
          onClick={() => openMode("watchtower")}
        />
        <SourceCard
          label="New Life & Ministry"
          description="Upload the bi-monthly workbook EPUB. Pick weeks and batch size; AI fills three-tier answers for every question, gem, meditation, ministry opener and CBS review."
          accent="sky"
          onClick={() => openMode("oclm")}
        />
        <SourceCard
          label="New Daily Text"
          description="Upload a Daily Text EPUB. Batch-generate age-tiered summaries via a single AI prompt."
          accent="amber"
          onClick={() => openMode("daily")}
        />
      </div>
    </div>
  );
}

const ACCENT_CLASSES: Record<string, string> = {
  violet:
    "border-violet-200 dark:border-violet-900/40 hover:border-violet-400 dark:hover:border-violet-600 hover:bg-violet-50/50 dark:hover:bg-violet-900/10",
  sky: "border-sky-200 dark:border-sky-900/40 hover:border-sky-400 dark:hover:border-sky-600 hover:bg-sky-50/50 dark:hover:bg-sky-900/10",
  amber:
    "border-amber-200 dark:border-amber-900/40 hover:border-amber-400 dark:hover:border-amber-600 hover:bg-amber-50/50 dark:hover:bg-amber-900/10",
};

const LABEL_ACCENT: Record<string, string> = {
  violet: "text-violet-700 dark:text-violet-300",
  sky: "text-sky-700 dark:text-sky-300",
  amber: "text-amber-700 dark:text-amber-300",
};

function SourceCard({
  label,
  description,
  accent,
  onClick,
}: {
  label: string;
  description: string;
  accent: "violet" | "sky" | "amber";
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`text-left bg-white dark:bg-zinc-900 rounded-2xl border-2 p-5 transition shadow-sm ${ACCENT_CLASSES[accent]}`}
    >
      <p className={`text-sm font-semibold ${LABEL_ACCENT[accent]}`}>
        {label} →
      </p>
      <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
        {description}
      </p>
    </button>
  );
}
