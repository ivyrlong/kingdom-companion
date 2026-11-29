/**
 * EPUB → draft daily texts.
 *
 * Targets the annual "Examining the Scriptures Daily" yearbook EPUB
 * (e.g. es27_E.epub). The EPUB is a zip of XHTML files; each daily
 * entry is its own `*-split<N>.xhtml`, structured as:
 *
 *   <h2>Sunday, January 10</h2>
 *   <p class="themeScrp"><em>...quote...​—</em><em><a>Isa. 42:1</a></em><em>.</em></p>
 *   <div class="bodyTxt">
 *     <p class="p34">...first paragraph...</p>
 *     <p class="p35">...second paragraph... <a><em>w25.10</em> 7 ¶5-6</a></p>
 *   </div>
 *
 * This is dramatically more reliable than the PDF variant: the day
 * heading, scripture reference, and comment are tagged, not inferred
 * from whitespace or em-dash positions.
 *
 * Copyright posture matches the PDF path and the existing daily-text
 * flow: the published comment is returned to the caller for
 * paraphrase, then dropped. Nothing persisted by this module carries
 * the source comment forward.
 */

import JSZip from "jszip";
import * as cheerio from "cheerio";
import { parseScriptureRef } from "@/lib/scripture";

const MONTH_INDEX: Record<string, number> = {
  January: 0,
  February: 1,
  March: 2,
  April: 3,
  May: 4,
  June: 5,
  July: 6,
  August: 7,
  September: 8,
  October: 9,
  November: 10,
  December: 11,
};

/**
 * Loose match — anywhere in the h2's flattened text. ESD heads daily
 * entries with just "Sunday, January 10", but the Memorial Date entry
 * prepends "MEMORIAL DATE / After Sundown / Monday, March 22" in the
 * same h2 (one line each, joined by <br />). The weekday+date token is
 * what we actually key off.
 */
const DAY_HEADING_RE =
  /(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday),\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})\b/;

export interface EpubDailyDraft {
  /** ISO date (UTC midnight). */
  date: string;
  weekday: string;
  /** Normalised reference as printed, e.g. "Isa. 42:1". */
  scriptureRef: string;
  /**
   * Scripture text verbatim from the EPUB. The server refills this
   * from the BibleVerse catalog before saving, so stored text always
   * matches the NWT catalog regardless of what the EPUB had.
   */
  scriptureTextFromEpub: string;
  /**
   * The published comment paragraphs, joined with blank lines. Travels
   * through the bulk prompt and is dropped once paraphrases come back.
   */
  publishedComment: string;
}

export interface EpubExtractionResult {
  year: number;
  yearSource: "epub-title" | "fallback";
  drafts: EpubDailyDraft[];
  /** XHTML files that looked like daily entries but couldn't be parsed. */
  skipped: Array<{ file: string; reason: string }>;
}

/**
 * Try to read the publication year from one of the EPUB's title-ish
 * text nodes. ESD yearbooks print `20xx` on the cover and spine.
 */
function inferYear(zip: JSZip, fallback: number): {
  year: number;
  source: "epub-title" | "fallback";
} {
  // The content.opf lists metadata including the dc:title. Cheapest
  // way to find a year; falls back to scanning cover.xhtml if missing.
  const opf = zip.file(/content\.opf$/i)[0];
  if (opf) {
    const raw = zip.files[opf.name];
    // Synchronous unavailable — the caller already awaited loadAsync,
    // but file content requires async. For year inference we settle
    // for the fallback rather than spin another await here; the
    // extractor below reads the year through the same code path by
    // scanning day headings anyway. Keeping the API simple.
    void raw;
  }
  return { year: fallback, source: "fallback" };
}

/**
 * Parse one daily-entry XHTML page.
 */
function parseEntryPage(
  xhtml: string,
  file: string,
): { draft: Omit<EpubDailyDraft, "date" | "weekday">; weekday: string; month: string; day: number } | { reason: string; file: string } {
  const $ = cheerio.load(xhtml, { xml: false });

  // Translate <br /> into a space so the Memorial Date h2 flattens to
  // "MEMORIAL DATE After Sundown Monday, March 22" and the weekday+date
  // token is still findable.
  $("h2 br").replaceWith(" ");
  const h2 = $("h2").first().text().replace(/\s+/g, " ").trim();
  const m = h2.match(DAY_HEADING_RE);
  if (!m) return { reason: `h2 has no day heading: "${h2.slice(0, 80)}"`, file };
  const weekday = m[1];
  const month = m[2];
  const day = parseInt(m[3], 10);

  const scrpP = $("p.themeScrp").first();
  if (!scrpP.length) return { reason: "no p.themeScrp", file };

  // The reference lives inside a <noteref> anchor, or failing that,
  // after the em-dash in the <em> text.
  let scriptureRef = scrpP.find('a[epub\\:type="noteref"]').first().text().trim();
  if (!scriptureRef) {
    // Fallback: pull the text after the em-dash from the raw paragraph.
    const scrpTxt = scrpP.text().replace(/\s+/g, " ").trim();
    const dashIdx = scrpTxt.search(/[—―]/);
    if (dashIdx >= 0) {
      const after = scrpTxt.slice(dashIdx + 1).replace(/\.$/, "").trim();
      scriptureRef = after;
    }
  }
  if (!scriptureRef || !parseScriptureRef(scriptureRef)) {
    return { reason: `could not resolve scripture ref: "${scriptureRef}"`, file };
  }

  // Scripture text = everything in the paragraph BEFORE the em-dash,
  // stripped of markup. "​—" is a word-joiner + em-dash; splitting on
  // the em-dash alone is enough.
  const scrpFull = scrpP.text().replace(/\s+/g, " ").trim();
  const scrpDashIdx = scrpFull.search(/[—―]/);
  const scriptureTextFromEpub =
    scrpDashIdx > 0 ? scrpFull.slice(0, scrpDashIdx).trim() : scrpFull;

  // Comment = text of each <p> inside div.bodyTxt, EXCLUDING the final
  // <a> with the publication citation (which is always the last <a>
  // in the last paragraph and contains e.g. "w25.10 7 ¶5-6").
  const bodyTxt = $("div.bodyTxt").first();
  if (!bodyTxt.length) return { reason: "no div.bodyTxt", file };

  // Strip citation anchors in-place — anything with a #pcitation target.
  bodyTxt.find('a[href*="pcitation"]').remove();

  const paragraphs: string[] = [];
  bodyTxt.find("p").each((_, p) => {
    const t = $(p).text().replace(/\s+/g, " ").trim();
    if (t) paragraphs.push(t);
  });
  const publishedComment = paragraphs.join("\n\n").trim();
  if (!publishedComment) return { reason: "empty bodyTxt", file };

  return {
    draft: {
      scriptureRef,
      scriptureTextFromEpub,
      publishedComment,
    },
    weekday,
    month,
    day,
  };
}

/**
 * Extract every daily entry from an EPUB buffer.
 *
 * `defaultYear` is the fallback when the EPUB's own metadata doesn't
 * expose a parseable year (rare — the ESD yearbook always prints one).
 */
export async function extractDailyEntriesFromEpub(
  epubBuffer: Uint8Array,
  defaultYear: number,
): Promise<EpubExtractionResult> {
  const zip = await JSZip.loadAsync(epubBuffer);

  // Pull the dc:title out of content.opf for year inference, async-safe.
  let year = defaultYear;
  let yearSource: "epub-title" | "fallback" = "fallback";
  const opfName = Object.keys(zip.files).find((n) =>
    /content\.opf$/i.test(n),
  );
  if (opfName) {
    const opfXml = await zip.files[opfName].async("string");
    const titleMatch = opfXml.match(/<dc:title[^>]*>([^<]*)<\/dc:title>/);
    const yearMatch = (titleMatch?.[1] ?? "").match(/\b(20\d{2})\b/);
    if (yearMatch) {
      year = parseInt(yearMatch[1], 10);
      yearSource = "epub-title";
    }
  }
  void inferYear; // kept for future expansion; opf path above supersedes.

  // Any *-split*.xhtml is a candidate daily-entry page. Other pages
  // (-extracted, cover, toc) don't have an h2 day heading and get
  // rejected by parseEntryPage.
  const candidates = Object.keys(zip.files)
    .filter((n) => /\.xhtml$/i.test(n) && !n.includes("extracted") && !/\/(cover|toc|pagenav)\./i.test(n))
    .sort();

  const drafts: EpubDailyDraft[] = [];
  const skipped: EpubExtractionResult["skipped"] = [];

  for (const file of candidates) {
    const xhtml = await zip.files[file].async("string");
    const res = parseEntryPage(xhtml, file);
    if ("reason" in res) {
      // Most non-entry pages are expected to skip — only surface pages
      // that *looked* like entries but failed mid-parse (h2 matched).
      if (!res.reason.startsWith("h2 is not a day heading")) {
        skipped.push({ file: res.file, reason: res.reason });
      }
      continue;
    }
    const date = new Date(Date.UTC(year, MONTH_INDEX[res.month], res.day));
    drafts.push({
      date: date.toISOString(),
      weekday: res.weekday,
      ...res.draft,
    });
  }

  // Dedupe on date — if the EPUB inlines a day twice (title page +
  // entry page), the entry page always has the richer parse, so we
  // keep the latest (loop order is spine order; later wins).
  const byDate = new Map<string, EpubDailyDraft>();
  for (const d of drafts) byDate.set(d.date, d);
  const unique = Array.from(byDate.values()).sort((a, b) =>
    a.date.localeCompare(b.date),
  );

  return { year, yearSource, drafts: unique, skipped };
}
