/**
 * EPUB → draft Watchtower study articles.
 *
 * Targets the monthly Watchtower study-edition EPUB (W{YY}{MM}_E.epub).
 * Each issue contains several study articles; each article is one or
 * more XHTML files inside the zip. The parser walks every XHTML page
 * and keeps the ones that look like a study article (have an article
 * title and a set of study questions).
 *
 * Copyright posture: body prose is READ to detect article boundaries
 * but NEVER persisted. The caller only receives the article's title,
 * theme scripture reference, and the italic question strings — the
 * same fields the WOL URL importer stores. No paragraph text leaves
 * this module.
 *
 * Heuristics are intentionally broad — WT EPUB class names drift
 * between years ("qu", "pque", "tu", …). Each article records the
 * selectors that actually fired so a future format change surfaces
 * in the admin UI's skip report instead of silently returning 0.
 */

import JSZip from "jszip";
import * as cheerio from "cheerio";

export interface EpubWatchtowerArticle {
  /** Short filename inside the EPUB, for the skip report. */
  file: string;
  /** Article title, e.g. "Why We Should Trust Jehovah". */
  title: string;
  /** Printed context line, e.g. "JANUARY 4-10, 2027". Doubles as a
   *  studyArticleLabel-style eyebrow in the admin preview. */
  contextLabel?: string;
  /** Monday of the study week, ISO midnight UTC — parsed from
   *  contextLabel so the pack's `date` column lines up with the
   *  admin week nav without manual entry. */
  weekOfIso?: string;
  /** Theme scripture reference as printed; no verse text. */
  themeReference?: string;
  /** Study-question strings, in order. Prefix numbers ("1.", "3-4.")
   *  are stripped from the question text so the AI prompt stays clean
   *  — paired with `questionLabels[i]` which preserves the printed
   *  number for admin cross-reference. */
  questions: string[];
  /** Printed question numbers ("1", "3-4", "3, 4"), parallel to
   *  `questions[]`. Empty string when no prefix was found. */
  questionLabels: string[];
}

export interface EpubWatchtowerResult {
  /** "The Watchtower—January 2027" or similar, pulled from OPF title. */
  issueLabel?: string;
  articles: EpubWatchtowerArticle[];
  /** Pages that looked like article candidates but failed mid-parse. */
  skipped: Array<{ file: string; reason: string }>;
}

/* ── Heuristics ────────────────────────────────────────────────────── */

// WT study-edition articles are tagged on the `<body>` with
// `docClass-40`. Other pages in the same EPUB (cover, TOC, "Did You
// Know?", life-story articles, etc) use different codes, so this is
// a cheap and precise filter — much stronger than title heuristics.
const STUDY_ARTICLE_BODY_CLASS = "docClass-40";

const TITLE_SELECTORS = [
  "h1.articleTitle",
  "header h1",
  ".article-title",
  "h1",
];

// The pink "JANUARY 4-10, 2027" context line above the title.
const CONTEXT_LABEL_SELECTORS = ["p.contextTtl", "header .contextTtl"];

const THEME_SCRIPTURE_SELECTORS = [
  "p.themeScrp",
  "p.ty",
  "p.themeScripture",
  "p.theme",
];

const QUESTION_SELECTORS = [
  "p.qu",
  "p.pque",
  "p.tu",
  "p.questionLine",
  "p.studyQuestion",
];

// Strip leading question numbers like "1." / "12." / "3-4." / "3, 4."
const QUESTION_PREFIX_RX = /^\s*\d+\s*(?:[-–,]\s*\d+\s*)*\.\s*/;
// Capture the number itself (without the trailing dot) for the admin
// subheading — "1", "12", "3-4", "3, 4".
const QUESTION_LABEL_RX = /^\s*(\d+\s*(?:[-–,]\s*\d+\s*)*)\.\s*/;

/** Parse a context-label date range into the Monday (UTC midnight)
 *  that starts that study week. Returns undefined for anything that
 *  doesn't look like one (Memorial week, special issues, etc). */
const MONTHS: Record<string, number> = {
  january: 0, february: 1, march: 2, april: 3, may: 4, june: 5,
  july: 6, august: 7, september: 8, october: 9, november: 10, december: 11,
};
// "JANUARY 4-10, 2027"  |  "DECEMBER 28, 2026–JANUARY 3, 2027"
const RANGE_SAME_MONTH_RX =
  /^([a-z]+)\s+(\d{1,2})\s*[-–]\s*\d{1,2},\s*(\d{4})/i;
const RANGE_CROSS_MONTH_RX =
  /^([a-z]+)\s+(\d{1,2}),?\s*\d{0,4}\s*[-–]\s*[a-z]+\s+\d{1,2},\s*(\d{4})/i;
function weekOfIsoFromContext(label: string): string | undefined {
  const clean = label.replace(/\s+/g, " ").trim();
  let m = RANGE_SAME_MONTH_RX.exec(clean);
  if (!m) m = RANGE_CROSS_MONTH_RX.exec(clean);
  if (!m) return undefined;
  const month = MONTHS[m[1].toLowerCase()];
  if (month === undefined) return undefined;
  const day = parseInt(m[2], 10);
  const year = parseInt(m[3], 10);
  // Cross-month ranges name the START year only when the first day
  // falls in that year; EPUBs we've seen print the year on the end
  // date, so the start may actually be the previous year. If the
  // start day is >= 25, assume it's the previous year.
  const isCrossMonthEarly = /[-–]\s*[a-z]+\s+\d{1,2}/i.test(clean);
  const startYear = isCrossMonthEarly && day >= 25 ? year - 1 : year;
  return new Date(Date.UTC(startYear, month, day)).toISOString();
}

/* ── Parser ────────────────────────────────────────────────────────── */

function flatten(s: string | null | undefined): string {
  return (s ?? "").replace(/\s+/g, " ").trim();
}

function firstText(
  $: cheerio.CheerioAPI,
  selectors: string[],
): string | undefined {
  for (const sel of selectors) {
    const t = flatten($(sel).first().text());
    if (t) return t;
  }
  return undefined;
}

/**
 * Pull a scripture reference out of a theme-scripture paragraph. The
 * reference is usually inside a `<noteref>` anchor; fall back to the
 * text after the em-dash if the EPUB doesn't tag it.
 */
function themeReferenceFrom(
  $: cheerio.CheerioAPI,
  selectors: string[],
): string | undefined {
  for (const sel of selectors) {
    const p = $(sel).first();
    if (!p.length) continue;

    const anchor = flatten(
      p.find('a[epub\\:type="noteref"], a[data-video]').first().text(),
    );
    if (anchor) return anchor;

    const txt = flatten(p.text());
    const dashIdx = txt.search(/[—―]/);
    if (dashIdx > 0) {
      return txt
        .slice(dashIdx + 1)
        .replace(/\.$/, "")
        .trim();
    }
    if (txt) return txt; // last-resort, raw paragraph
  }
  return undefined;
}

/** Collect question entries, trying tagged classes first and falling
 *  back to italic-only paragraphs that read like a question. Returns
 *  `{ text, label }[]` — the number prefix is stripped from `text`
 *  (so the AI prompt is clean, addressed by index) and captured in
 *  `label` (so the admin UI can still show "3-4." as a subheading
 *  for cross-reference to Watchtower paragraphs). */
function questionsFrom($: cheerio.CheerioAPI): Array<{ text: string; label: string }> {
  const out: Array<{ text: string; label: string }> = [];
  const seen = new Set<string>();
  const push = (raw: string) => {
    const labelMatch = QUESTION_LABEL_RX.exec(raw);
    const label = labelMatch ? labelMatch[1].replace(/\s+/g, "") : "";
    const text = raw.replace(QUESTION_PREFIX_RX, "").trim();
    if (text.length > 3 && !seen.has(text)) {
      seen.add(text);
      out.push({ text, label });
    }
  };
  for (const sel of QUESTION_SELECTORS) {
    $(sel).each((_, el) => push(flatten($(el).text())));
    if (out.length > 0) return out;
  }
  // Fallback — italic-only paragraphs that end in a '?' and look like
  // a question. Keeps false positives low (body prose rarely ends in
  // '?' and is almost never wrapped in a single <em>).
  $("p").each((_, p) => {
    const $p = $(p);
    const text = flatten($p.text());
    if (!text.endsWith("?")) return;
    // Node types in cheerio 1.x expose `tagName` on element nodes.
    // Loose checking here avoids importing the internal Element type,
    // which isn't re-exported by the package entry.
    const children = $p.children().toArray();
    const onlyItalic =
      children.length > 0 &&
      children.every((c) => {
        const tag = (c as { tagName?: string }).tagName;
        return tag === "em" || tag === "i";
      });
    if (!onlyItalic) return;
    push(text);
  });
  return out;
}

function parseArticlePage(
  xhtml: string,
  file: string,
): EpubWatchtowerArticle | { reason: string; file: string } {
  const $ = cheerio.load(xhtml, { xml: false });

  // Must be a WT study article. Everything else (life story, "Did You
  // Know?", table of contents) uses a different docClass code.
  const bodyClass = $("body").attr("class") ?? "";
  if (!bodyClass.split(/\s+/).includes(STUDY_ARTICLE_BODY_CLASS)) {
    return { reason: `not a study article (body lacks ${STUDY_ARTICLE_BODY_CLASS})`, file };
  }

  const title = firstText($, TITLE_SELECTORS);
  if (!title) return { reason: "no <h1>/article title", file };

  const pairs = questionsFrom($);
  if (pairs.length < 3) {
    // Should never fire now that docClass filters upstream, but keep
    // the guard so a future format shift surfaces here instead of
    // writing a pack with no questions.
    return {
      reason: `only ${pairs.length} question(s) found — likely not a study article`,
      file,
    };
  }

  const themeReference = themeReferenceFrom($, THEME_SCRIPTURE_SELECTORS);
  const contextLabel = firstText($, CONTEXT_LABEL_SELECTORS);
  const weekOfIso = contextLabel
    ? weekOfIsoFromContext(contextLabel)
    : undefined;

  return {
    file,
    title,
    contextLabel,
    weekOfIso,
    themeReference,
    questions: pairs.map((p) => p.text),
    questionLabels: pairs.map((p) => p.label),
  };
}

/** Extract issue title from the OPF manifest. Shape varies — any
 *  dc:title containing "Watchtower" is a good signal. */
async function extractIssueLabel(zip: JSZip): Promise<string | undefined> {
  const opfName = Object.keys(zip.files).find((n) =>
    /content\.opf$/i.test(n),
  );
  if (!opfName) return undefined;
  const opfXml = await zip.files[opfName].async("string");
  const m = opfXml.match(/<dc:title[^>]*>([^<]*)<\/dc:title>/);
  if (!m) return undefined;
  return flatten(m[1]) || undefined;
}

/**
 * Extract every study article from a Watchtower EPUB buffer.
 * Candidate pages are any .xhtml inside the zip; non-article pages
 * (cover, toc, index, forewords) fail parseArticlePage's heuristics
 * and land in `skipped` with a reason — only skips that look like
 * they *should* have been an article (title present) are surfaced.
 */
export async function extractWatchtowerArticlesFromEpub(
  epubBuffer: Uint8Array,
): Promise<EpubWatchtowerResult> {
  const zip = await JSZip.loadAsync(epubBuffer);

  const issueLabel = await extractIssueLabel(zip);

  const candidates = Object.keys(zip.files)
    .filter(
      (n) =>
        /\.xhtml$/i.test(n) &&
        !/\/(cover|toc|nav|pagenav|copy|credit)\./i.test(n),
    )
    .sort();

  const articles: EpubWatchtowerArticle[] = [];
  const skipped: EpubWatchtowerResult["skipped"] = [];

  for (const file of candidates) {
    const xhtml = await zip.files[file].async("string");
    const res = parseArticlePage(xhtml, file);
    if ("reason" in res) {
      // Non-study pages (most of the issue) are expected to fail the
      // docClass filter and are noisy to list — only surface pages
      // that WERE study articles but failed mid-parse.
      if (!res.reason.startsWith("not a study article")) {
        skipped.push({ file: res.file, reason: res.reason });
      }
      continue;
    }
    articles.push(res);
  }

  return { issueLabel, articles, skipped };
}
