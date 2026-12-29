/**
 * OCLM batch prompt builder + response applier.
 *
 * Takes one or more OclmWeekDraft (from oclm-epub.ts) and emits a
 * single copy-paste prompt the admin runs through ChatGPT/Claude web.
 * The response is a JSON object the applier walks, routing each entry
 * back to the right week via an item `key` + an `entryIdx` within the
 * item (some kinds produce multiple questions).
 *
 * Output per week: a pack-ready payload of
 *   - vocabulary / scriptures / keyPeople / themes / keyPhrases (game-fit)
 *   - questions[] (one per answerable item, with three-tier answers)
 *
 * Doctrinal rules mirror the Watchtower prompt: Bible-only answers,
 * JW vocabulary, no cross, no Caleb & Sophia, Jehovah not depicted.
 */

import type { OclmWeekDraft, OclmItem, OclmItemKind } from "./oclm-epub";
import { extractPackMetadata, type AiPackMetadata } from "./watchtower-prompt";

/* ── Prompt ────────────────────────────────────────────────────────── */

const ITEM_RULES: Record<OclmItemKind, string> = {
  talkSubPoint:
    "Turn the declarative sub-point into a natural question a Watchtower-style talk would ask about this verse/idea. Then answer it.",
  meditation:
    "The item text is already a FOR-MEDITATION / ASK-YOURSELF question. Answer it at three tiers — this one in particular should land for kids.",
  gemsPreset:
    "The item text is a specific Scripture-tied Q from the workbook. Answer it directly from the Bible.",
  gemsOpen:
    "Rewrite as: 'What spiritual gem did you find in <reading>?' The `options[]` must be THREE DIFFERENT gem suggestions a child could point to — each one 'at verse X, we notice …' style, grounded in the Bible reading.",
  ministryPart:
    "Rewrite as: 'What might you say in this scenario?' The `options[]` must be THREE DIFFERENT opening lines a child or teen could use in that scenario, keyed to the scenario tag. `simplifiedAnswer` is the little-ones version (one sentence, a friendly opener). `answer` is a paragraph walking through the ideal conversation arc for the scenario.",
  livingSubQuestion:
    "The item text is already a discussion question. Answer it at three tiers.",
  cbs: "The attached reference prose IS the paragraph assignment and already contains study questions the publication itself provides (shown as 'Embedded study questions' below the sourceText). Produce ONE JSON entry per embedded question, in the SAME order they appear, with entryIdx 0, 1, 2… matching that position. DO NOT invent new questions, DO NOT re-word them beyond light tightening — the embedded wording is what the family will study together. Your job is only to ANSWER each embedded question at three tiers, strictly from the paragraph(s) the question covers (the labels like ¶1-2 / ¶7 tell you which paragraph of the prose to answer from). Still don't quote the prose back verbatim — paraphrase and cite the Bible verses the paragraph points to.",
};

/**
 * True when the item has at least one reference that ships verbatim
 * publication prose. Used to detect "video-only" Living discussions
 * — which arrive as a bare question with no grounding text the AI
 * could answer from — and leave those answers blank in the pack so
 * the family fills them in after watching the video rather than
 * reading made-up answers.
 */
function hasGroundingProse(item: OclmItem): boolean {
  return item.references.some((r) => !!r.prose && r.prose.trim().length > 0);
}

/** Items the panel should render as "no answer written yet" so the
 *  user types their own after watching the referenced video.
 *  Scoped to livingSubQuestion (the kind that hosts the video-driven
 *  Christian-Living discussions) without any grounding prose. */
function isUngroundedVideoItem(item: OclmItem): boolean {
  return item.kind === "livingSubQuestion" && !hasGroundingProse(item);
}

function describeItem(item: OclmItem): string {
  const scen = item.scenarioTag ? ` · ${item.scenarioTag}` : "";
  const citations = item.references.map((r) => r.citation);
  const refs = citations.length
    ? `  refs: ${citations.join(" | ")}`
    : "";
  // Video-driven Living discussion items — the EPUB gives us the
  // question only ("After watching the VIDEO, how would you handle
  // …"); the AI has no way to know what the video shows. Tell it to
  // return empty strings so the family fills the answer in after
  // watching, instead of reading a generic invented one. The applier
  // enforces this too as a safety net.
  const ungroundedVideoNote = isUngroundedVideoItem(item)
    ? "\n  VIDEO ITEM — the family watches a video we have no transcript of. Keep `question` as-is, but set `answer`, `simplifiedAnswer`, `keyWords`, `options` to empty strings / empty arrays. `references` can stay empty too."
    : "";
  // Embedded publication questions — surface these so the AI sees
  // exactly which questions to answer and in what order. Only the
  // Congregation Bible Study uses this flow; other item kinds that
  // happen to reference "appendix A" or similar lesson books (where
  // the extractor finds 20+ bullet "truths") would otherwise balloon
  // the prompt and confuse the AI into answering 24 side-notes
  // instead of the one question at hand.
  const embedded =
    item.kind === "cbs"
      ? item.references.flatMap((r) =>
          (r.embeddedQuestions ?? []).map((q) => ({
            citation: r.citation,
            ...q,
          })),
        )
      : [];
  const embeddedSection = embedded.length
    ? `\n  Embedded study questions (answer EACH as a separate entry; entryIdx 0..${embedded.length - 1} matches this order):\n${embedded
        .map(
          (q, i) =>
            `    [${i}] ¶${q.label} — ${q.question}  (from ${q.citation})`,
        )
        .join("\n")}`
    : "";
  // Verbatim publication prose for each cited reference, pulled
  // from the workbook EPUB's own companion -extracted.xhtml. Only
  // publication refs land here — scripture is already grounded by
  // the week-level BIBLE READING block.
  const proseBlocks = item.references
    .filter((r) => r.prose && r.prose.trim())
    .map(
      (r) =>
        `    [${r.citation}]\n${(r.prose ?? "").replace(/^/gm, "      ")}`,
    )
    .join("\n");
  const proseSection = proseBlocks
    ? `\n  reference prose (verbatim — ground your answer in these words):\n${proseBlocks}`
    : "";
  return `  ${item.key}  [${item.kind}${scen}]\n    ${item.sourceText}${refs ? "\n" + refs : ""}${embeddedSection}${proseSection}${ungroundedVideoNote}`;
}

export function buildOclmBatchPrompt(weeks: OclmWeekDraft[]): string {
  const sections = weeks
    .map((w) => {
      const items = w.items.map(describeItem).join("\n");
      // Bible text is OK to pass in-prompt (it's not publication prose).
      // Having it inline massively improves alignment on talkSubPoint,
      // gemsPreset, and gemsOpen entries that cite verses in the reading.
      const bibleBlock = w.bibleReadingText
        ? `\n\n  BIBLE READING (verbatim — use this to ground your answers whenever a Bible verse is cited):\n  """\n${w.bibleReadingText.replace(/^/gm, "    ")}\n  """`
        : "";
      return `── Week ${w.index}  ${w.dateRange}  (Bible reading: ${w.bibleReadingRange}) ──\n${items}${bibleBlock}`;
    })
    .join("\n\n");

  return `You are helping fill in the Life & Ministry (OCLM) study guide for Jehovah's Witness families on the Kingdom Companion app.

You will receive ${weeks.length} meeting week${weeks.length === 1 ? "" : "s"}. For EACH item in each week, produce one or more JSON entries. Entries are addressed by \`week\` (the week's index) and \`key\` (the item's key, verbatim). Some items produce multiple entries — in that case use \`entryIdx\` 0, 1, 2 to distinguish them.

The items you'll see, and what to do with each kind:
${(Object.keys(ITEM_RULES) as OclmItemKind[])
  .map((k) => `- ${k}: ${ITEM_RULES[k]}`)
  .join("\n")}

${sections}

Rules — follow all of them for every entry:
- GROUND EVERY ANSWER IN THE SOURCE MATERIAL ATTACHED TO THAT ITEM. For Bible verses, use the BIBLE READING block above. For publication references (w22.11, rr, lmd, lff, jy, etc.), use the "reference prose" block that sits beneath the item — that block is the Watch Tower publication's own words on the paragraph the workbook cites. Your answer MUST align with what those words teach; do not invent a lesson the publication doesn't make, and do not drift to a more generic application.
- DO NOT quote the publication prose back verbatim in your \`answer\`, \`options\`, or \`simplifiedAnswer\`. The prose is for your grounding only. Paraphrase the idea in your own words, cite the Bible verses it points to, and let the reader open the publication on their own device for the exact wording.
- Where an item has no attached reference prose, answer from the Bible verses in the same item and stay general about the publication's framing.
- Use JW vocabulary: "Jehovah" (never "the Lord" alone when Jehovah is meant), "brothers and sisters", "the congregation", "the ministry", "field service", "the Kingdom".
- No cross imagery and never the word "cross". If Jesus' death comes up, write "Jesus' death", "the ransom", or "the upright stake".
- No Caleb & Sophia or any other copyrighted children's series characters.
- Jesus may be named; Jehovah himself is not depicted — no face, no body, no first-person voice.

Three-tier audience model for each entry:
  • adult  → the "answer" field
  • youth  → the "options" array (3 alternate CORRECT phrasings; detail below)
  • little one (4-7 yrs) → the "simplifiedAnswer" field

For EACH entry, output:
- "week": number — the week's index.
- "key": string — the item's key, exactly as given above.
- "entryIdx": number — 0 unless this item produces multiple entries. For a cbs item with N embedded study questions, produce one entry per question and match entryIdx 0..N-1 to the order shown in the "Embedded study questions" list.
- "question": string — the question the user will see. For items the EPUB already phrases as a question (meditation, livingSubQuestion, gemsPreset), keep it close to that text (tightened as needed). For cbs, you may leave this blank — the applier overrides it with the embedded publication wording. For declarative items (talkSubPoint, ministryPart), compose the question per the per-kind rule above.
- "answer": string — paragraph-length (3-6 sentences) adult answer in your own words.
- "simplifiedAnswer": string — 1-2 sentences for a 4-7 year old. Short, concrete, no jargon.
- "keyWords": string[] — 3-6 single words that belong in a strong comment on this question.
- "options": string[] — EXACTLY 3 alternate CORRECT answers for youth-level users (NOT wrong distractors — every option must be right). These help kids and teens learn to answer in their own words. Shape per kind:
    • gemsOpen: each option = a different spiritual gem a child could point out in the Bible reading (verse reference + the insight).
    • ministryPart: each option = a different conversation opener/response in the scenario, correct and natural.
    • other kinds: 3 different youth-level correct phrasings of the same answer.
  When it fits naturally, one of the three should cite or allude to a scripture.
- "references": string[] — 1-4 Bible citations supporting the answer, e.g. ["Proverbs 3:5, 6"]. REFERENCES ONLY — no verse text.

Also produce, FOR EACH WEEK, these top-level arrays that feed the family games:

- "vocabulary": string[] — 8-15 single words from this week's Bible reading subject matter. Letters only, 4-12 chars each, no spaces. Mix proper nouns (Bible names, places) with concept nouns. Feeds word-search, hangman, crossword (≥5 needed).
- "scriptures": string[] — 6-10 Bible citations the week's content uses, INCLUDING the Bible-reading range. Reference only, no text. Feeds scripture-memory-match, name-that-scripture (≥4 needed).
- "keyPeople": string[] — 3-8 names of Bible characters or clearly-named Bible-record people from the reading. Simple name strings. Feeds who-am-i (≥3 needed). NO modern brothers/sisters.
- "themes": string[] — 3-6 short theme tags for this week.
- "keyPhrases": string[] — AT LEAST 12 phrases a friend or child might say when commenting at a meeting on this material. Feeds meeting-bingo (≥9), cryptogram (≥3), tap-when-you-hear (≥5). Letters/spaces/apostrophes/hyphens only — no numbers, no citations, no negatives. At least 3 phrases 20-60 chars for cryptogram fit.

Return ONE JSON object with a top-level "weeks" array. Each week object carries its own vocabulary/scriptures/keyPeople/themes/keyPhrases and an "entries" array (all entries for that week, in any order). No commentary outside the JSON; code fences are fine (they are stripped on paste).

Expected shape:
{
  "weeks": [
    {
      "week": 0,
      "vocabulary": ["Ezekiel", "prophet", "..."],
      "scriptures": ["Ezekiel 11-12", "Ezekiel 12:1, 2", "..."],
      "keyPeople": ["Ezekiel", "Jehovah", "..."],
      "themes": ["obedience", "prophecy", "..."],
      "keyPhrases": [
        "Jehovah's message to Ezekiel",
        "prophesy right before their eyes",
        "stay positive in the ministry",
        "..."
      ],
      "entries": [
        {
          "week": 0,
          "key": "0.treasures.talk.0",
          "entryIdx": 0,
          "question": "Why did Jehovah send Ezekiel to a rebellious people?",
          "answer": "...",
          "simplifiedAnswer": "...",
          "keyWords": ["..."],
          "options": ["...", "...", "..."],
          "references": ["Ezekiel 12:1, 2"]
        }
      ]
    }
  ]
}`;
}

/* ── Response parsing + applier ────────────────────────────────────── */

const FENCE_RX = /^\s*```(?:json)?\s*\n?|\n?```?\s*$/gi;

function stripFences(s: string): string {
  return s.replace(FENCE_RX, "").trim();
}

function extractJson(raw: string): unknown {
  const text = stripFences(raw);
  const start = text.indexOf("{");
  if (start < 0) throw new Error("No JSON object found in response.");
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return JSON.parse(text.slice(start, i + 1));
    }
  }
  throw new Error("JSON object is unterminated.");
}

/* ── Output shape ──────────────────────────────────────────────────── */

/** One question row destined for pack.questions. Mirrors the shape the
 *  existing study panel reads for Watchtower packs. */
export interface OclmBuiltQuestion {
  question: string;
  subheading: string;
  answer?: string;
  simplifiedAnswer?: string;
  keyWords?: string[];
  options?: string[];
  references?: Array<{
    type: "scripture";
    label: string;
    scriptureRef: string;
  }>;
}

export interface OclmWeekResult extends AiPackMetadata {
  weekIndex: number;
  dateRange: string;
  weekOfIso: string;
  bibleReadingRange: string;
  questions: OclmBuiltQuestion[];
  /** Keys the week had in the EPUB but the AI never covered. */
  missingKeys: string[];
}

function toStr(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}
function toStrArr(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((x) => (typeof x === "string" ? x.trim() : ""))
    .filter((x) => x.length > 0);
}

interface AiEntry {
  week?: number;
  key?: string;
  entryIdx?: number;
  question?: string;
  answer?: string;
  simplifiedAnswer?: string;
  keyWords?: string[];
  options?: string[];
  references?: string[];
}

/**
 * Apply the pasted batch response. Returns one result row per input
 * week, whether or not the AI covered it. Items the AI omitted appear
 * in `missingKeys` so the admin can see the gap.
 */
export function applyOclmBatchResponse(
  weeks: OclmWeekDraft[],
  rawResponse: string,
): OclmWeekResult[] {
  const parsed = extractJson(rawResponse) as { weeks?: unknown[] };
  if (!parsed || !Array.isArray(parsed.weeks)) {
    throw new Error(
      'Response JSON must have a "weeks" array at the top level.',
    );
  }

  // Index response weeks by their claimed `week` id.
  const byWeek = new Map<number, Record<string, unknown>>();
  for (const w of parsed.weeks) {
    if (
      w &&
      typeof w === "object" &&
      typeof (w as { week?: unknown }).week === "number"
    ) {
      const obj = w as Record<string, unknown>;
      if (!byWeek.has(obj.week as number)) byWeek.set(obj.week as number, obj);
    }
  }

  const results: OclmWeekResult[] = [];
  for (const week of weeks) {
    const resp = byWeek.get(week.index);
    const metadata = resp
      ? extractPackMetadata(resp)
      : {
          vocabulary: [],
          scriptures: [],
          keyPeople: [],
          themes: [],
          keyPhrases: [],
        };
    const seenKeys = new Set<string>();
    const questions: OclmBuiltQuestion[] = [];

    const rawEntries = Array.isArray(resp?.entries)
      ? (resp.entries as unknown[])
      : [];
    for (const raw of rawEntries) {
      if (!raw || typeof raw !== "object") continue;
      const e = raw as AiEntry;
      const key = toStr(e.key);
      if (!key) continue;
      const item = week.items.find((i) => i.key === key);
      if (!item) continue; // unknown key — AI hallucinated
      seenKeys.add(key);

      // CBS packs use the publication's own embedded study questions,
      // indexed in the same flat order they appear in the prompt.
      // When an embedded question exists at this entryIdx, override
      // the AI's `question` field with the publication's wording.
      // Gated to kind === "cbs" — other kinds would otherwise pick
      // up stray embedded Qs from lesson-book refs (appendix A, lmd)
      // and pin unrelated wording onto the pack's question.
      const embeddedFlat =
        item.kind === "cbs"
          ? item.references.flatMap((r) => r.embeddedQuestions ?? [])
          : [];
      const entryIdx =
        typeof e.entryIdx === "number" && e.entryIdx >= 0
          ? e.entryIdx
          : 0;
      const embedded = embeddedFlat[entryIdx];
      const question = embedded
        ? embedded.question
        : toStr(e.question) || item.sourceText;
      // Video-driven discussion items: we have no transcript so the
      // AI can't honestly answer. Force-blank the answer fields no
      // matter what the response says — the family writes their own
      // after watching. Mirrors the prompt-side instruction.
      const forceBlank = isUngroundedVideoItem(item);
      const answer = forceBlank ? "" : toStr(e.answer);
      const simplifiedAnswer = forceBlank ? "" : toStr(e.simplifiedAnswer);
      const keyWords = forceBlank ? [] : toStrArr(e.keyWords);
      const options = forceBlank ? [] : toStrArr(e.options);
      const refs = toStrArr(e.references).map((r) => ({
        type: "scripture" as const,
        label: r,
        scriptureRef: r,
      }));

      // Distinguish each CBS entry in the study panel by its
      // paragraph label; non-CBS items keep the item subheading as-is.
      const subheading = embedded
        ? `${item.subheading} · ¶${embedded.label}`
        : item.subheading;
      const q: OclmBuiltQuestion = {
        question,
        subheading,
      };
      if (answer) q.answer = answer;
      if (simplifiedAnswer) q.simplifiedAnswer = simplifiedAnswer;
      if (keyWords.length) q.keyWords = keyWords;
      if (options.length) q.options = options;
      if (refs.length) q.references = refs;
      // Stash the originating item key + entryIdx so we can sort by
      // EPUB order (and by entryIdx within the same item). Stripped
      // after the sort — not persisted on the pack.
      (q as { __itemKey?: string }).__itemKey = key;
      (q as { __entryIdx?: number }).__entryIdx = entryIdx;
      questions.push(q);
    }

    // Preserve EPUB order so the pack reads in meeting order; within
    // a single item (CBS with multiple embedded Qs), preserve
    // entryIdx so the publication's paragraph order holds.
    const orderIndex = new Map(week.items.map((it, i) => [it.key, i]));
    questions.sort((a, b) => {
      const aKey = (a as { __itemKey?: string }).__itemKey ?? "";
      const bKey = (b as { __itemKey?: string }).__itemKey ?? "";
      const aOrd = orderIndex.get(aKey) ?? 0;
      const bOrd = orderIndex.get(bKey) ?? 0;
      if (aOrd !== bOrd) return aOrd - bOrd;
      const aIdx = (a as { __entryIdx?: number }).__entryIdx ?? 0;
      const bIdx = (b as { __entryIdx?: number }).__entryIdx ?? 0;
      return aIdx - bIdx;
    });
    for (const q of questions) {
      delete (q as { __itemKey?: string }).__itemKey;
      delete (q as { __entryIdx?: number }).__entryIdx;
    }

    const missingKeys = week.items
      .map((i) => i.key)
      .filter((k) => !seenKeys.has(k));

    results.push({
      weekIndex: week.index,
      dateRange: week.dateRange,
      weekOfIso: week.weekOfIso,
      bibleReadingRange: week.bibleReadingRange,
      questions,
      missingKeys,
      ...metadata,
    });
  }
  return results;
}
