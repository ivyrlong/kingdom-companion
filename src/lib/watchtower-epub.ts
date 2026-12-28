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
  /** "STUDY ARTICLE 12" (or similar), when the EPUB tags it. */
  studyArticleLabel?: string;
  /** Theme scripture reference as printed; no verse text. */
  themeReference?: string;
  /** Study-question strings, in order. */
  questions: string[];
}

export interface EpubWatchtowerResult {
  /** "The Watchtower—January 2027" or similar, pulled from OPF title. */
  issueLabel?: string;
  articles: EpubWatchtowerArticle[];
  /** Pages that looked like article candidates but failed mid-parse. */
  skipped: Array<{ file: string; reason: string }>;
}

/* ── Heuristics ────────────────────────────────────────────────────── */

// Selectors we try in order. First non-empty match wins per field.
const TITLE_SELECTORS = [
  "h1.articleTitle",
  "header h1",
  ".article-title",
  "h1",
];

const STUDY_LABEL_SELECTORS = [
  "p.studyArticle",
  "p.sa",
  ".studyArticleNumber",
  // Some editions put the "STUDY ARTICLE N" line in the header as a
  // small eyebrow above the h1 — fall back to any sibling of h1 that
  // starts with "Study Article" or "STUDY ARTICLE".
  "header p",
];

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

const STUDY_LABEL_RX = /^\s*(study\s+article\s+\d+)\b/i;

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

/** Collect question strings, trying tagged classes first and falling
 *  back to italic-only paragraphs that read like a question. */
function questionsFrom($: cheerio.CheerioAPI): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const sel of QUESTION_SELECTORS) {
    $(sel).each((_, el) => {
      const t = flatten($(el).text());
      if (t.length > 3 && !seen.has(t)) {
        seen.add(t);
        out.push(t);
      }
    });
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
    if (seen.has(text)) return;
    seen.add(text);
    out.push(text);
  });
  return out;
}

/** Walk header text for the "Study Article N" eyebrow if no dedicated
 *  class fired. Returns undefined when nothing matched. */
function studyLabelFrom($: cheerio.CheerioAPI): string | undefined {
  for (const sel of STUDY_LABEL_SELECTORS) {
    const nodes = $(sel).toArray();
    for (const el of nodes) {
      const t = flatten($(el).text());
      const m = STUDY_LABEL_RX.exec(t);
      if (m) return m[1].replace(/\s+/g, " ");
    }
  }
  return undefined;
}

function parseArticlePage(
  xhtml: string,
  file: string,
): EpubWatchtowerArticle | { reason: string; file: string } {
  const $ = cheerio.load(xhtml, { xml: false });

  const title = firstText($, TITLE_SELECTORS);
  if (!title) return { reason: "no <h1>/article title", file };

  const questions = questionsFrom($);
  if (questions.length < 3) {
    // WT study articles always carry a sizeable question set. Pages
    // that look like articles but produce fewer than 3 questions are
    // usually chapter dividers, forewords, or the index — skip and
    // report so a format regression is obvious in the admin UI.
    return {
      reason: `only ${questions.length} question(s) found — likely not a study article`,
      file,
    };
  }

  const themeReference = themeReferenceFrom($, THEME_SCRIPTURE_SELECTORS);
  const studyArticleLabel = studyLabelFrom($);

  return {
    file,
    title,
    studyArticleLabel,
    themeReference,
    questions,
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
      // Keep the skip list meaningful — only report pages that cleared
      // the title selector but failed on question count. Pages without
      // a title aren't article candidates at all.
      if (!res.reason.startsWith("no <h1>")) {
        skipped.push({ file: res.file, reason: res.reason });
      }
      continue;
    }
    articles.push(res);
  }

  return { issueLabel, articles, skipped };
}
