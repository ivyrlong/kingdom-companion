/**
 * Watchtower study AI assistant — manual copy-paste flow.
 *
 * Mirrors the ✨ AI Insights pattern used for OCLM packs
 * (src/lib/oclm-insights.ts), but produces per-question study answers
 * instead of per-part meeting summaries. No Anthropic API key is used:
 * the admin runs the generated prompt through ChatGPT / Claude web and
 * pastes the JSON reply back.
 *
 * Copyright posture: the prompt tells the model to answer from the
 * Bible only, NOT from the Watchtower article. We never store or
 * transmit publication prose. See the doctrinal rules in `buildPrompt`.
 */

export interface WatchtowerPackInput {
  title: string;
  /** Pack-level theme scripture reference, if any (text never stored). */
  themeReference?: string | null;
  /**
   * Current pack questions. Only the `question` text is sent to the
   * model; existing `answer` / `simplifiedAnswer` / etc. are ignored
   * so the admin can regenerate without stale state leaking in.
   */
  questions: Array<{ question: string }>;
}

export interface WatchtowerAiEntry {
  index: number;
  answer: string;
  simplifiedAnswer: string;
  keyWords: string[];
  options: string[];
  /** Bible citations ("Matthew 5:5"), never verse text. */
  references: string[];
}

/**
 * Assemble the paste-into-ChatGPT prompt for this pack's questions.
 * Keeps the shape stable so the markdown reference under
 * `prompts/watchtower.md` stays accurate.
 */
export function buildPrompt(pack: WatchtowerPackInput): string {
  const questions = pack.questions
    .map((q, i) => `${i}. ${q.question.trim()}`)
    .filter((line) => line.length > 3) // drop blank slots
    .join("\n");

  const theme = pack.themeReference?.trim()
    ? `Theme scripture: ${pack.themeReference.trim()}\n`
    : "";

  return `You are helping fill in study answers for a Watchtower study article on the Kingdom Companion app (Jehovah's Witness family audience).

Title: ${pack.title}
${theme}
Here are this week's study questions, in order. Each line begins with its index. For each one, produce a JSON entry (shape below).

${questions}

Rules — follow all of them:
- Answer from the Bible only. DO NOT quote or paraphrase the body prose of any Watchtower, Awake!, or other JW publication, even if you remember one. We only want scriptural reasoning in your own words.
- Use JW vocabulary: "Jehovah" (never "the Lord" alone when Jehovah is meant), "brothers and sisters", "the congregation", "the ministry", "field service", "the Kingdom".
- No cross imagery and never the word "cross". If Jesus' death comes up, write "Jesus' death", "the ransom", or "the upright stake".
- No Caleb & Sophia or any other copyrighted children's series characters.
- Jesus may be named; Jehovah himself is not depicted — no face, no body, no first-person voice.

We serve three audience tiers for each question. Hit all three:
  • adult  → the "answer" field
  • youth  → the "options" array (3 alternate CORRECT phrasings; detail below)
  • little one (4-7 yrs) → the "simplifiedAnswer" field

For EACH question, output:
- "index": number — MUST match the question's index above (0-based).
- "answer": string — paragraph-length (3-6 sentences) adult answer in your own words. Warm, plain-spoken, suitable for a family discussion.
- "simplifiedAnswer": string — 1-2 sentences for a 4-7 year old. Short, concrete, no jargon.
- "keyWords": string[] — 3-6 single words that belong in a strong comment on this question (a comment-building word bank).
- "options": string[] — EXACTLY 3 alternate CORRECT answers for youth-level users (NOT wrong distractors — every option must be right). These help kids and teens learn to answer in their own words instead of reading the paragraph verbatim. Shape by question type:
    • Multi-part question ("What questions will we consider?"): each option = one of the sub-points. If the paragraph has fewer than 3 sub-points, make the extra option(s) a paraphrased combination plus why those questions matter.
    • Question with several valid lessons from one paragraph: each option = one distinct correct lesson.
    • Question with a single answer: each option = a different way to phrase that same answer.
  When it fits naturally, one of the three options should cite or allude to a scripture (e.g. "Trust Jehovah fully, as Proverbs 3:5, 6 encourages.").
  Every option is a good, meeting-acceptable answer. None are wrong.
- "references": string[] — 1-4 Bible citations supporting the answer, e.g. ["Proverbs 3:5, 6", "Psalm 55:22"]. REFERENCES ONLY — do not include verse text.

Return ONE JSON object with a top-level "entries" array, one object per question, in the same index order. No commentary outside the JSON; code fences are fine (they are stripped on paste).

Expected shape:
{
  "entries": [
    {
      "index": 0,
      "answer": "...",
      "simplifiedAnswer": "...",
      "keyWords": ["..."],
      "options": ["correct phrasing A", "correct phrasing B", "correct phrasing C"],
      "references": ["Matthew 5:5"]
    }
  ]
}`;
}

/* ── Response parsing ──────────────────────────────────────────────── */

const FENCE_RX = /^\s*```(?:json)?\s*\n?|\n?```?\s*$/gi;

function stripFences(s: string): string {
  return s.replace(FENCE_RX, "").trim();
}

/**
 * Extract the first balanced JSON object from the response. Tolerates
 * leading/trailing chatter, code fences, and a bare array (wraps it as
 * { entries: [...] } so the merge step has one shape to deal with).
 */
function extractJson(raw: string): unknown {
  const text = stripFences(raw);
  // Bare array → wrap.
  const trimmed = text.trim();
  if (trimmed.startsWith("[")) {
    return { entries: JSON.parse(trimmed) };
  }
  // Object: find first "{" and the matching close.
  const start = text.indexOf("{");
  if (start < 0) {
    throw new Error("No JSON object found in response.");
  }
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
      if (depth === 0) {
        return JSON.parse(text.slice(start, i + 1));
      }
    }
  }
  throw new Error("JSON object is unterminated.");
}

interface ExistingQuestion {
  question: string;
  answer?: string;
  simplifiedAnswer?: string;
  keyWords?: string[];
  options?: string[];
  imageUrl?: string;
  subheading?: string;
  references?: Array<{
    type: "scripture" | "publication" | "crossArticle" | "footnote" | "internal";
    label: string;
    url?: string;
    scriptureRef?: string;
  }>;
}

export interface ApplyResult {
  updatedQuestions: ExistingQuestion[];
  matched: number;
  /** Indexes the pack has but the response didn't fill in. */
  missing: number[];
  /** Indexes the response referenced that the pack doesn't have. */
  unmatched: number[];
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

/**
 * Merge a parsed response into the pack's existing questions. Per-index
 * match so reordering in the AI reply is caught (indexes outside the
 * pack's current question range land in `unmatched`).
 */
export function applyPastedResponse(
  existing: ExistingQuestion[],
  rawResponse: string,
): ApplyResult {
  const parsed = extractJson(rawResponse) as {
    entries?: unknown;
  };
  if (!parsed || !Array.isArray(parsed.entries)) {
    throw new Error(
      'Response JSON must have an "entries" array at the top level.',
    );
  }

  const seen = new Set<number>();
  const unmatched: number[] = [];
  const updated: ExistingQuestion[] = existing.map((q) => ({ ...q }));

  for (const entryUnknown of parsed.entries) {
    if (!entryUnknown || typeof entryUnknown !== "object") continue;
    const e = entryUnknown as Partial<WatchtowerAiEntry>;
    const index = typeof e.index === "number" ? e.index : -1;

    if (index < 0 || index >= updated.length) {
      if (index >= 0) unmatched.push(index);
      continue;
    }
    if (seen.has(index)) continue; // first entry wins on duplicates
    seen.add(index);

    const q = updated[index];
    const answer = toStr(e.answer);
    const simplified = toStr(e.simplifiedAnswer);
    const keyWords = toStrArr(e.keyWords);
    const options = toStrArr(e.options);
    const refs = toStrArr(e.references).map((r) => ({
      type: "scripture" as const,
      label: r,
      scriptureRef: r,
    }));

    if (answer) q.answer = answer;
    if (simplified) q.simplifiedAnswer = simplified;
    if (keyWords.length) q.keyWords = keyWords;
    if (options.length) q.options = options;
    if (refs.length) q.references = refs;
  }

  const missing: number[] = [];
  for (let i = 0; i < updated.length; i++) {
    if (!seen.has(i)) missing.push(i);
  }

  return {
    updatedQuestions: updated,
    matched: seen.size,
    missing,
    unmatched,
  };
}
