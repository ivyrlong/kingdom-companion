/**
 * Batch prompt + response merger for the Watchtower EPUB flow.
 *
 * Shares the single-article prompt rules with `watchtower-prompt.ts`
 * (answer from Scripture only, JW vocabulary, no cross, no Caleb &
 * Sophia) but formats a whole monthly issue as one prompt with
 * (articleIndex, questionIndex) addressing. The paired response
 * applier splits the pasted JSON back into per-article updates.
 */

import { applyPastedResponse } from "./watchtower-prompt";

export interface BatchArticleInput {
  /** 0-based position in the EPUB's article list — used in matching. */
  index: number;
  title: string;
  /** Scripture reference only; no verse text. */
  themeReference?: string;
  /** Study-question strings in reading order. */
  questions: string[];
}

export function buildBatchPrompt(articles: BatchArticleInput[]): string {
  const sections = articles
    .map((a) => {
      const theme = a.themeReference ? `Theme scripture: ${a.themeReference}\n` : "";
      const qs = a.questions
        .map((q, i) => `${a.index}.${i}  ${q.trim()}`)
        .join("\n");
      return `── Article ${a.index}: ${a.title} ──\n${theme}${qs}`;
    })
    .join("\n\n");

  return `You are helping fill in Watchtower study answers for a whole month's issue on the Kingdom Companion app (Jehovah's Witness family audience).

You will receive ${articles.length} study articles at once. For EACH article, and for each question in that article, produce a JSON entry with the fields below. Entries are addressed by \`article\` (the article's index) and \`index\` (the question's index inside that article) — both must match the numbers printed before each question.

${sections}

Rules — follow all of them, for every entry:
- Answer from the Bible only. DO NOT quote or paraphrase the body prose of any Watchtower, Awake!, or other JW publication, even if you remember one. Give scriptural reasoning in your own words.
- Use JW vocabulary: "Jehovah" (never "the Lord" alone when Jehovah is meant), "brothers and sisters", "the congregation", "the ministry", "field service", "the Kingdom".
- No cross imagery and never the word "cross". If Jesus' death comes up, write "Jesus' death", "the ransom", or "the upright stake".
- No Caleb & Sophia or any other copyrighted children's series characters.
- Jesus may be named; Jehovah himself is not depicted — no face, no body, no first-person voice.

We serve three audience tiers for each question. Hit all three:
  • adult  → the "answer" field
  • youth  → the "options" array (3 alternate CORRECT phrasings; detail below)
  • little one (4-7 yrs) → the "simplifiedAnswer" field

For EACH question, output:
- "article": number — the article's index (first number before the dot).
- "index":   number — the question's index inside that article (second number).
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

Return ONE JSON object with a top-level "articles" array, one object per article, each with its own "entries" array. No commentary outside the JSON; code fences are fine (they are stripped on paste).

Expected shape:
{
  "articles": [
    {
      "article": 0,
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
    },
    { "article": 1, "entries": [ ... ] }
  ]
}`;
}

/* ── Response parsing ──────────────────────────────────────────────── */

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

export interface BatchArticleResult {
  articleIndex: number;
  title: string;
  /**
   * Questions with the AI-generated fields merged in. Mirrors
   * `applyPastedResponse`'s output (the broader `references` union
   * covers scripture + publication + others; the single-article
   * applier only ever writes scripture, but the shared schema allows
   * all of them for forward compatibility with hand-edited packs).
   */
  updatedQuestions: Array<{
    question: string;
    answer?: string;
    simplifiedAnswer?: string;
    keyWords?: string[];
    options?: string[];
    references?: Array<{
      type: "scripture" | "publication" | "crossArticle" | "footnote" | "internal";
      label: string;
      url?: string;
      scriptureRef?: string;
    }>;
  }>;
  matched: number;
  missing: number[];
  unmatched: number[];
}

/**
 * Apply the pasted batch response to the article inputs. Returns one
 * result row per article, whether or not the AI covered it — a missing
 * article shows up with matched:0 and every question in `missing`.
 */
export function applyBatchResponse(
  articles: BatchArticleInput[],
  rawResponse: string,
): BatchArticleResult[] {
  const parsed = extractJson(rawResponse) as {
    articles?: Array<{
      article?: number;
      entries?: unknown;
    }>;
  };
  if (!parsed || !Array.isArray(parsed.articles)) {
    throw new Error(
      'Response JSON must have an "articles" array at the top level.',
    );
  }

  // Index the response's article slots by their claimed `article` id
  // so we can match even if the AI reorders them.
  const byArticle = new Map<number, unknown>();
  for (const a of parsed.articles) {
    if (
      a &&
      typeof a === "object" &&
      typeof a.article === "number" &&
      Array.isArray(a.entries)
    ) {
      // First valid instance wins on duplicates.
      if (!byArticle.has(a.article)) byArticle.set(a.article, a.entries);
    }
  }

  const results: BatchArticleResult[] = [];
  for (const article of articles) {
    const entries = byArticle.get(article.index);
    const existing = article.questions.map((q) => ({ question: q }));
    if (!entries) {
      results.push({
        articleIndex: article.index,
        title: article.title,
        updatedQuestions: existing,
        matched: 0,
        missing: existing.map((_, i) => i),
        unmatched: [],
      });
      continue;
    }

    // Reuse the single-article applier by wrapping entries as a
    // { entries } envelope string and feeding it through its
    // JSON parser. Keeps the merge rules in ONE place.
    const singleBlob = JSON.stringify({ entries });
    const single = applyPastedResponse(existing, singleBlob);
    results.push({
      articleIndex: article.index,
      title: article.title,
      updatedQuestions: single.updatedQuestions,
      matched: single.matched,
      missing: single.missing,
      unmatched: single.unmatched,
    });
  }
  return results;
}
