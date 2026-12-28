"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import { buildBlanks, shuffle } from "@/lib/fill-in-blank";
import Confetti from "@/components/Confetti";

export interface DailyImage {
  /** Absolute `/uploads/...` path, ready to render. */
  path: string;
  altText: string;
}

export interface DailyTextPanelProps {
  ageGroup: string;
  packId: string;
  reference: string;
  text: string;
  comment: string | null;
  simplifiedComment: string | null;
  /** Legacy: first visible image (same as `images[0]?.path`). */
  imageUrl: string | null;
  /** Every image on the pack that passes this viewer's age filter. */
  images: DailyImage[];
  vocabulary: string[];
  questions: string[];
  savedResponses: Record<number, string>;
}


/* ── Shared celebration ────────────────────────────────────────────── */

function useCelebrate(): [boolean, () => void] {
  const [on, setOn] = useState(false);
  const fire = useCallback(() => {
    setOn(true);
    window.setTimeout(() => setOn(false), 1600);
  }, []);
  return [on, fire];
}

/* ── Component ─────────────────────────────────────────────────────── */

export default function DailyTextPanel(props: DailyTextPanelProps) {
  const [celebrating, fire] = useCelebrate();

  return (
    <>
      <Confetti active={celebrating} duration={1500} count={60} />
      {props.ageGroup === "LITTLE_ONES" ? (
        <LittleOnes {...props} fire={fire} />
      ) : props.ageGroup === "YOUTH" || props.ageGroup === "FAMILY" ? (
        <Youth {...props} fire={fire} />
      ) : (
        <Adult {...props} />
      )}
    </>
  );
}

/* ── Little Ones: 3 tap-to-reveal cards ────────────────────────────── */

function LittleOnes({
  reference,
  text,
  simplifiedComment,
  imageUrl,
  fire,
}: DailyTextPanelProps & { fire: () => void }) {
  const [refOpen, setRefOpen] = useState(false);
  const [imgOpen, setImgOpen] = useState(false);
  const [qOpen, setQOpen] = useState(false);

  const tap = (open: boolean, set: (v: boolean) => void) => {
    if (!open) {
      set(true);
      fire();
    }
  };

  const cardBase =
    "rounded-3xl border-2 p-5 flex flex-col items-center justify-center text-center min-h-[220px] select-none transition-transform active:scale-95 shadow-md";

  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
      {/* 1 — Scripture reference. Tap reveals the verse text alongside
          the reference, so the celebration lands on content a grown-up
          can read aloud rather than just a "Yay!". */}
      <button
        onClick={() => tap(refOpen, setRefOpen)}
        className={`${cardBase} ${
          refOpen
            ? "bg-gradient-to-br from-coral-100 to-golden-100 border-coral-300 dark:from-coral-900/30 dark:to-golden-900/20 dark:border-coral-700"
            : "bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800"
        }`}
      >
        <span className="text-xs font-medium text-zinc-400 mb-2">
          Today&apos;s scripture
        </span>
        <span
          className={`font-extrabold leading-tight transition-all ${
            refOpen
              ? "text-2xl sm:text-3xl bg-gradient-to-r from-coral-600 to-golden-500 bg-clip-text text-transparent"
              : "text-xl text-zinc-700 dark:text-zinc-300"
          }`}
        >
          {reference}
        </span>
        {refOpen ? (
          text ? (
            <span className="mt-3 text-sm sm:text-base italic text-zinc-700 dark:text-zinc-200 leading-relaxed">
              &ldquo;{text}&rdquo;
            </span>
          ) : (
            <span className="mt-3 text-sm text-zinc-400">✨ Yay! ✨</span>
          )
        ) : (
          <span className="mt-3 text-sm text-zinc-400">Tap me!</span>
        )}
      </button>

      {/* 2 — Linked image: B&W → colour */}
      <button
        onClick={() => tap(imgOpen, setImgOpen)}
        className={`${cardBase} relative overflow-hidden p-0 ${
          imgOpen
            ? "border-sky-300 dark:border-sky-700"
            : "border-zinc-200 dark:border-zinc-800"
        }`}
      >
        {imageUrl ? (
          <>
            {/* object-contain + letterbox bg so the whole picture is
                visible inside the card at any screen size, with the
                card itself still looking like a tile. */}
            <div className="absolute inset-0 bg-zinc-50 dark:bg-zinc-900 flex items-center justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={imageUrl}
                alt=""
                className={`max-w-full max-h-full object-contain p-2 transition-all duration-700 ${
                  imgOpen ? "grayscale-0" : "grayscale"
                }`}
              />
            </div>
            <span className="absolute bottom-2 left-0 right-0 text-sm text-zinc-700 dark:text-zinc-200 font-medium drop-shadow-sm bg-white/70 dark:bg-zinc-900/70 py-1">
              {imgOpen ? "✨ Beautiful! ✨" : "Tap to colour me!"}
            </span>
          </>
        ) : (
          <div className="flex flex-col items-center justify-center h-full text-zinc-400">
            <span className="text-5xl mb-2">🖼️</span>
            <span className="text-sm">Picture coming soon</span>
          </div>
        )}
      </button>

      {/* 3 — Simplified lesson behind a ? */}
      <button
        onClick={() => tap(qOpen, setQOpen)}
        className={`${cardBase} ${
          qOpen
            ? "bg-gradient-to-br from-violet-100 to-sky-100 border-violet-300 dark:from-violet-900/30 dark:to-sky-900/20 dark:border-violet-700"
            : "bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800"
        }`}
      >
        {qOpen ? (
          <>
            <span className="text-xs font-semibold text-violet-600 dark:text-violet-300 mb-2">
              Today&apos;s lesson
            </span>
            <span className="text-base text-zinc-800 dark:text-zinc-100 leading-relaxed whitespace-pre-wrap">
              {simplifiedComment?.trim() ||
                "Ask a grown-up to talk about today's scripture with you!"}
            </span>
          </>
        ) : (
          <>
            <span className="text-6xl font-black text-violet-400">?</span>
            <span className="mt-3 text-sm text-zinc-400">Tap to find out!</span>
          </>
        )}
      </button>
    </div>
  );
}

/* ── Image gallery strip ──────────────────────────────────────────── */

function ImageStrip({ images }: { images: DailyImage[] }) {
  if (images.length === 0) return null;
  return (
    <div
      className={`grid gap-3 ${
        images.length === 1
          ? "grid-cols-1"
          : images.length === 2
            ? "grid-cols-1 sm:grid-cols-2"
            : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
      }`}
    >
      {images.map((img, i) => (
        // Fixed-aspect tile with a letterbox background and object-contain
        // so the whole picture is always visible — no cropping — while the
        // tile itself scales fluidly with the grid column width.
        <div
          key={i}
          className="relative w-full aspect-[4/3] rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 overflow-hidden"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={img.path}
            alt={img.altText}
            className="absolute inset-0 w-full h-full object-contain p-2"
          />
        </div>
      ))}
    </div>
  );
}

/* ── Youth: fill-in-the-blank + comment + questions ────────────────── */

function Youth({
  packId,
  reference,
  text,
  comment,
  images,
  vocabulary,
  questions,
  savedResponses,
  fire,
}: DailyTextPanelProps & { fire: () => void }) {
  const { tokens, answers } = useMemo(
    () => buildBlanks(text, vocabulary),
    [text, vocabulary],
  );
  const [placed, setPlaced] = useState<(string | null)[]>(
    answers.map(() => null),
  );
  // Deterministic order on first render so SSR HTML matches the client's
  // hydration pass; then shuffle once after mount (client-only).
  const [bank, setBank] = useState<string[]>(answers);
  useEffect(() => {
    setBank(shuffle(answers));
    // Only re-shuffle when the underlying answer set changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answers.join("|")]);
  const [celebrated, setCelebrated] = useState(false);

  const placeWord = (word: string) => {
    const slot = placed.findIndex((p) => p === null);
    if (slot < 0) return;
    const nextPlaced = [...placed];
    nextPlaced[slot] = word;
    setPlaced(nextPlaced);
    const bi = bank.indexOf(word);
    if (bi >= 0) {
      const nb = [...bank];
      nb.splice(bi, 1);
      setBank(nb);
    }
    if (
      nextPlaced.every((p, i) => (p ?? "").toLowerCase() === answers[i].toLowerCase()) &&
      !celebrated
    ) {
      setCelebrated(true);
      fire();
    }
  };

  const removeWord = (slot: number) => {
    const w = placed[slot];
    if (!w) return;
    const nextPlaced = [...placed];
    nextPlaced[slot] = null;
    setPlaced(nextPlaced);
    setBank((b) => [...b, w]);
  };

  const allFilled = placed.every((p) => p !== null);
  const allCorrect =
    allFilled &&
    placed.every(
      (p, i) => (p ?? "").toLowerCase() === answers[i].toLowerCase(),
    );

  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm font-semibold text-coral-600 dark:text-coral-400">
          {reference}
        </p>
        <p className="mt-2 text-lg leading-relaxed text-zinc-800 dark:text-zinc-100">
          {tokens.map((t, i) =>
            t.blank === undefined ? (
              <span key={i}>{t.w} </span>
            ) : (
              <span key={i}>
                {t.pre}
                <button
                  onClick={() => placed[t.blank!] && removeWord(t.blank!)}
                  className={`inline-flex min-w-[5rem] justify-center mx-0.5 px-2 py-0.5 rounded-md border-b-2 align-baseline ${
                    placed[t.blank!]
                      ? "bg-coral-50 dark:bg-coral-900/20 border-coral-400 text-coral-700 dark:text-coral-300"
                      : "bg-zinc-100 dark:bg-zinc-800 border-zinc-400 text-transparent"
                  }`}
                >
                  {placed[t.blank!] ?? "____"}
                </button>
                {t.post}{" "}
              </span>
            ),
          )}
        </p>

        {bank.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2">
            {bank.map((w, i) => (
              <button
                key={`${w}-${i}`}
                onClick={() => placeWord(w)}
                className="px-3 py-1.5 rounded-lg bg-violet-100 dark:bg-violet-900/30 text-violet-700 dark:text-violet-300 text-sm font-medium hover:bg-violet-200 dark:hover:bg-violet-900/50 transition"
              >
                {w}
              </button>
            ))}
          </div>
        )}
        {allFilled && (
          <p
            className={`mt-3 text-sm font-medium ${
              allCorrect
                ? "text-green-600 dark:text-green-400"
                : "text-amber-600 dark:text-amber-400"
            }`}
          >
            {allCorrect ? "✓ Nice work — that's the verse!" : "Almost — tap a word to move it back and try again."}
          </p>
        )}
      </div>

      {comment && (
        <div>
          <p className="text-sm font-semibold text-zinc-700 dark:text-zinc-300 mb-1">
            Comment
          </p>
          <p className="text-zinc-700 dark:text-zinc-300 leading-relaxed whitespace-pre-wrap">
            {comment}
          </p>
        </div>
      )}

      <ImageStrip images={images} />

      {questions.length > 0 && (
        <div className="space-y-4">
          {questions.map((q, idx) => (
            <ResponseBox
              key={idx}
              packId={packId}
              index={idx}
              question={q}
              initial={savedResponses[idx] ?? ""}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function ResponseBox({
  packId,
  index,
  question,
  initial,
}: {
  packId: string;
  index: number;
  question: string;
  initial: string;
}) {
  const [value, setValue] = useState(initial);
  const [status, setStatus] = useState<"" | "saving" | "saved" | "error">("");

  const save = async () => {
    if (value === initial && status === "") return;
    setStatus("saving");
    try {
      const res = await fetch("/api/daily/response", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contentPackId: packId,
          questionIndex: index,
          question,
          response: value,
        }),
      });
      setStatus(res.ok ? "saved" : "error");
    } catch {
      setStatus("error");
    }
  };

  return (
    <div>
      <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">
        {question}
      </label>
      <textarea
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          setStatus("");
        }}
        onBlur={save}
        rows={3}
        placeholder="Write your answer here…"
        className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-coral-500"
      />
      <p className="h-4 mt-1 text-xs text-zinc-400">
        {status === "saving"
          ? "Saving…"
          : status === "saved"
            ? "Saved ✓ (your guardian can see this)"
            : status === "error"
              ? "Couldn't save — check your connection."
              : ""}
      </p>
    </div>
  );
}

/* ── Adult: plain ──────────────────────────────────────────────────── */

function Adult({ reference, text, comment, images }: DailyTextPanelProps) {
  return (
    <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 p-6 sm:p-8 space-y-5">
      <div>
        <p className="text-sm font-semibold text-coral-600 dark:text-coral-400 mb-1">
          {reference}
        </p>
        <p className="text-lg text-zinc-800 dark:text-zinc-100 leading-relaxed">
          “{text}”
        </p>
      </div>
      {comment && (
        <p className="text-zinc-700 dark:text-zinc-300 leading-relaxed whitespace-pre-wrap">
          {comment}
        </p>
      )}
      <ImageStrip images={images} />
    </div>
  );
}
