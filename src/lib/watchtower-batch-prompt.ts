/**
 * Batch prompt + response merger for the Watchtower EPUB flow.
 *
 * Shares the single-article prompt rules with `watchtower-prompt.ts`
 * (answer from Scripture only, JW vocabulary, no cross, no Caleb &
 * Sophia) but formats a whole monthly issue as one prompt with
 * (articleIndex, questionIndex) addressing. The paired response
 * applier splits the pasted JSON back into per-article updates.
 */

import {
  applyPastedResponse,
  extractPackMetadata,
  type AiPackMetadata,
} from "./watchtower-prompt";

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

Also produce, FOR EACH ARTICLE, these top-level arrays that feed the family games:

- "vocabulary": string[] — 8-15 single words drawn from this article's subject matter. Letters only, 4-12 chars each, no spaces. Mix proper nouns (Bible names, places) with concept nouns ("conscience", "endurance", "ransom"). Feeds word-search, hangman and crossword (needs ≥5).
- "scriptures": string[] — 6-10 Bible citations the article uses (reference only, e.g. "Prov. 3:5, 6"), INCLUDING the theme scripture for that article. Mix Hebrew and Greek Scriptures. Feeds scripture-memory-match and name-that-scripture (needs ≥4).
- "keyPeople": string[] — 3-8 names of Bible characters or clearly-named Bible-record people the article discusses. Simple name strings, no description. Feeds who-am-i (needs ≥3). DO NOT include modern brothers/sisters named in the article (privacy; also no Caleb & Sophia or other copyrighted characters).
- "themes": string[] — 3-6 short theme tags for this article. Single words or two-word phrases.
- "keyPhrases": string[] — AT LEAST 12 phrases a friend or child might actually say when commenting on this article at a Watchtower meeting. Power meeting-bingo (needs ≥9), cryptogram (needs ≥3), and tap-when-you-hear (needs ≥5). Rules every phrase must follow:
    • Short and memorable (3-8 words typical). At least 3 phrases per article should be 20-60 characters so they make a good cryptogram.
    • Letters, spaces, apostrophes, and hyphens only — NO numbers, NO scripture references, NO bracketed citations.
    • Each phrase stands alone as a true, meeting-acceptable statement. Nothing negative or warning-shaped.
    • Mix article-specific phrasing with general meeting phrasing you'd hear at any Watchtower ("trust Jehovah", "the good news").
    • No duplicate phrasings within an article; no phrases that embed another phrase in the same list.

Return ONE JSON object with a top-level "articles" array. Each article gets its own vocabulary / scriptures / keyPeople / themes / keyPhrases arrays plus its own "entries" array. No commentary outside the JSON; code fences are fine (they are stripped on paste).

Expected shape:
{
  "articles": [
    {
      "article": 0,
      "vocabulary": ["conscience", "endurance", "..."],
      "scriptures": ["Eph. 5:17", "Rom. 2:14, 15", "..."],
      "keyPeople": ["Paul", "David", "..."],
      "themes": ["conscience", "decision-making", "..."],
      "keyPhrases": [
        "train your conscience",
        "listen to Jehovah's voice",
        "Jehovah's standards protect our heart",
        "..."
      ],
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
    { "article": 1, "vocabulary": [...], "scriptures": [...], "keyPeople": [...], "themes": [...], "keyPhrases": [...], "entries": [ ... ] }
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

export interface BatchArticleResult extends AiPackMetadata {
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

const EMPTY_METADATA: AiPackMetadata = {
  vocabulary: [],
  scriptures: [],
  keyPeople: [],
  themes: [],
  keyPhrases: [],
};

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
    articles?: unknown[];
  };
  if (!parsed || !Array.isArray(parsed.articles)) {
    throw new Error(
      'Response JSON must have an "articles" array at the top level.',
    );
  }

  // Index the response's article slots by their claimed `article` id
  // so we can match even if the AI reorders them. Keep the whole
  // per-article object around (not just entries) so per-article
  // metadata (vocabulary, scriptures, …) survives the lookup.
  const byArticle = new Map<number, Record<string, unknown>>();
  for (const a of parsed.articles) {
    if (
      a &&
      typeof a === "object" &&
      typeof (a as { article?: unknown }).article === "number" &&
      Array.isArray((a as { entries?: unknown }).entries)
    ) {
      const obj = a as Record<string, unknown>;
      const id = obj.article as number;
      if (!byArticle.has(id)) byArticle.set(id, obj);
    }
  }

  const results: BatchArticleResult[] = [];
  for (const article of articles) {
    const match = byArticle.get(article.index);
    const existing = article.questions.map((q) => ({ question: q }));
    if (!match) {
      results.push({
        articleIndex: article.index,
        title: article.title,
        updatedQuestions: existing,
        matched: 0,
        missing: existing.map((_, i) => i),
        unmatched: [],
        ...EMPTY_METADATA,
      });
      continue;
    }

    // Reuse the single-article applier by wrapping entries as a
    // { entries } envelope string and feeding it through its
    // JSON parser. Keeps the merge rules in ONE place. Per-article
    // metadata is extracted separately from the same object.
    const singleBlob = JSON.stringify({ entries: match.entries });
    const single = applyPastedResponse(existing, singleBlob);
    const metadata = extractPackMetadata(match);
    results.push({
      articleIndex: article.index,
      title: article.title,
      updatedQuestions: single.updatedQuestions,
      matched: single.matched,
      missing: single.missing,
      unmatched: single.unmatched,
      ...metadata,
    });
  }
  return results;
}
