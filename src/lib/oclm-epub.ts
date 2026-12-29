/**
 * EPUB → draft OCLM study-guide items for the Kingdom Companion app.
 *
 * Targets the bi-monthly Life & Ministry Meeting Workbook EPUB
 * (mwb_E_YYYYMM.epub). Each file holds ~8 weeks; every week is one
 * XHTML page tagged `docClass-106`. We walk each week and collect
 * the ANSWERABLE items — the things a child or family would prep
 * before the meeting — and ignore the agenda chrome (songs, opening
 * / closing comments, durations). The output is per-week:
 *
 *   bibleReadingRange   — e.g. "Ezekiel 11-12" (for context)
 *   bibleReadingText    — the verbatim appended Bible text (OK to
 *                         store; Bible text is in the clear)
 *   items[]             — one per question-worthy point. Each carries
 *                         a stable `key` so the AI response can be
 *                         routed back to the right slot.
 *
 * The item kinds are:
 *
 *   talkSubPoint      Treasures Part 1 sub-bullet (declarative line
 *                     with scripture + publication refs — the AI
 *                     will turn it into a question + answer)
 *   meditation        "FOR MEDITATION" / "ASK YOURSELF" prompt — the
 *                     EPUB already phrases it as a question; AI just
 *                     fills the three-tier answer
 *   gemsPreset        The preset Spiritual Gems Q with its scripture
 *   gemsOpen          The "what gems did YOU find?" prompt — AI
 *                     produces 3-5 suggested gems as options
 *   ministryPart      Part 4-6 ministry demo (scenario + instructions
 *                     → AI generates "what might you say?" question
 *                     with scripted opener + householder responses)
 *   livingSubQuestion Living-section discussion sub-question — the
 *                     EPUB already phrases it as a question
 *   cbs               Congregation Bible Study assignment — AI
 *                     generates 3 review questions covering the
 *                     paragraph range
 *
 * Nothing in this module calls an AI. The AI is driven downstream by
 * oclm-batch-prompt.ts which takes an `OclmWeekDraft` and emits a
 * copy-paste prompt.
 */

import JSZip from "jszip";
import * as cheerio from "cheerio";

export type OclmItemKind =
  | "talkSubPoint"
  | "meditation"
  | "gemsPreset"
  | "gemsOpen"
  | "ministryPart"
  | "livingSubQuestion"
  | "cbs";

/** One reference anchor on an OCLM item — citation text plus, when
 *  available, the publication's verbatim prose for that paragraph
 *  (pulled from the workbook EPUB's companion `-extracted.xhtml`). */
export interface OclmReference {
  /** Anchor label as printed in the workbook, e.g. "w22.11 2-3 ¶2-4". */
  citation: string;
  /** Verbatim prose from the referenced publication. Absent for
   *  scripture (we inject the full Bible reading at the week level
   *  instead) and for anchors the companion file didn't carry. */
  prose?: string;
  /** Study questions already embedded in the publication's prose
   *  ("1-2. What does the book of Ezekiel reveal about Jehovah's
   *  name?" and the like). Present when the parser finds any;
   *  otherwise empty/undefined. CBS packs use these as the pack's
   *  actual questions instead of letting the AI invent review Qs. */
  embeddedQuestions?: Array<{ label: string; question: string }>;
}

export interface OclmItem {
  /** Stable `week.part.slot` address, e.g. "0.treasures.talk.0" — the
   *  AI reply uses this to route entries back to the right slot. */
  key: string;
  kind: OclmItemKind;
  /** Short label for the pack's `subheading` column, e.g.
   *  "Treasures · Talk · Point 1". The study panel groups questions
   *  by this prefix. */
  subheading: string;
  /** For items the EPUB already phrases as a question, this is that
   *  question verbatim. For declarative items (talkSubPoint,
   *  ministryPart, cbs), this is the raw source text the AI reshapes
   *  into a question. */
  sourceText: string;
  /** Scripture + publication references attached to the item. Each
   *  reference carries its citation text ("w22.11 2-3 ¶2-4", "rr 63
   *  ¶15") plus, when the workbook's companion `-extracted.xhtml`
   *  file supplies it, the full verbatim publication prose the AI
   *  needs to ground its answer in. */
  references: OclmReference[];
  /** Ministry parts only — "HOUSE TO HOUSE" / "INFORMAL WITNESSING" /
   *  "PUBLIC WITNESSING" / "Discussion" / "Talk". */
  scenarioTag?: string;
}

export interface OclmWeekDraft {
  /** 0-based position in the EPUB's week list. */
  index: number;
  /** Short filename inside the EPUB, for the skip report. */
  file: string;
  /** "JANUARY 4-10", "FEBRUARY 22-28". */
  dateRange: string;
  /** Monday of the study week, ISO midnight UTC. */
  weekOfIso: string;
  /** "Ezekiel 11-12" — plain reference, used for the pack title and
   *  as game-fit context. */
  bibleReadingRange: string;
  /** Verbatim appended Bible text. Bible text is storable; the
   *  workbook's body prose is not. */
  bibleReadingText?: string;
  /** Short title for the ministry Part 7 / Living discussion item,
   *  if any (e.g. "Don't Forget to Go Back"). */
  livingPartTitle?: string;
  /** The CBS assignment reference ("gwt book 26 ¶1-6, box 26-A") if
   *  the week has one. */
  cbsAssignment?: string;
  /** Everything a child would prep. */
  items: OclmItem[];
}

export interface OclmEpubResult {
  issueLabel?: string;
  issueYear?: number;
  weeks: OclmWeekDraft[];
  skipped: Array<{ file: string; reason: string }>;
}

/* ────────────────────────────────────────────────────────────────── */

const STUDY_WEEK_BODY_CLASS = "docClass-106";

/** Maps full month names (as the H1 date range prints them) to 0-based
 *  month indexes. Lowercase for case-insensitive match. */
const MONTH_INDEX: Record<string, number> = {
  january: 0, february: 1, march: 2, april: 3, may: 4, june: 5,
  july: 6, august: 7, september: 8, october: 9, november: 10, december: 11,
};

// "JANUARY 4-10" | "JANUARY 25-31"
const DATE_RANGE_SAME_MONTH = /^([A-Z]+)\s+(\d{1,2})\s*[-–]\s*\d{1,2}/i;
// "FEBRUARY 22-MARCH 2" | "JANUARY 29-FEBRUARY 4"
const DATE_RANGE_CROSS_MONTH = /^([A-Z]+)\s+(\d{1,2})\s*[-–]\s*[A-Z]+\s+\d{1,2}/i;

function mondayFromDateRange(
  range: string,
  year: number,
): string | undefined {
  const clean = range.replace(/\s+/g, " ").trim();
  let m = DATE_RANGE_SAME_MONTH.exec(clean);
  if (!m) m = DATE_RANGE_CROSS_MONTH.exec(clean);
  if (!m) return undefined;
  const month = MONTH_INDEX[m[1].toLowerCase()];
  if (month === undefined) return undefined;
  const day = parseInt(m[2], 10);
  // Snap to the week's Monday even if the printed day lands mid-week
  // (shouldn't, but defensive).
  const d = new Date(Date.UTC(year, month, day));
  const dow = d.getUTCDay();
  const delta = dow === 0 ? -6 : 1 - dow;
  return new Date(
    Date.UTC(year, month, day + delta),
  ).toISOString();
}

function flatten(s: string | null | undefined): string {
  return (s ?? "").replace(/\s+/g, " ").trim();
}

/** Collect scripture + publication reference strings from the given
 *  element. We take the hyperlink text; the EPUB's anchors always
 *  carry the citation ("Eze 12:1, 2", "w22.11 2-3 ¶2-4"). */
/** One anchor inside an item: citation text + the ref-file fragment
 *  ("w22.11 2-3 ¶2-4" → "pcitation2") the companion `-extracted.xhtml`
 *  uses to key its prose block. The fragment is used later, after the
 *  whole XHTML walk, to pull the matching `<div class="extPubRef">`
 *  content and attach it to the reference. */
interface RawRef {
  citation: string;
  anchorHref: string | null;
}

function refsIn(
  $: cheerio.CheerioAPI,
  $el: ReturnType<cheerio.CheerioAPI>,
): RawRef[] {
  const out: RawRef[] = [];
  const seen = new Set<string>();
  $el.find("a").each((_, a) => {
    const t = flatten($(a).text());
    // Skip empty anchors, note-back arrows, and page-nav crumbs.
    if (!t || t.length > 60) return;
    if (/^[\u2191\u2193\u2190\u2192^]+$/.test(t)) return;
    if (!seen.has(t)) {
      seen.add(t);
      out.push({ citation: t, anchorHref: $(a).attr("href") ?? null });
    }
  });
  return out;
}

/** Parse a week's companion `-extracted.xhtml` into
 *  `pcitationId → verbatim publication prose`. The workbook's anchors
 *  all point into this file (`202027001-extracted.xhtml#pcitation8`
 *  etc.), and each citation's content lives in a sibling
 *  `<div class="extPubRef">` keyed by that id.
 *
 *  The div's text includes a leading attribution header (the
 *  publication name + page) wrapped in `<strong>` plus trailing
 *  scripture-quote footnotes marked with `^`. Those are useful
 *  context, so we keep them intact. We DO strip boilerplate
 *  `"Your answer"` placeholder lines the EPUB stuffs into UI slots. */
function parseExtractedProse(
  $: cheerio.CheerioAPI,
): Record<string, string> {
  const out: Record<string, string> = {};
  $("div.extPubRef").each((_, el) => {
    const $el = $(el);
    // Prefer the id on the containing div; fall back to any
    // descendant pcitationN marker.
    let id = $el.attr("id") ?? "";
    if (!id || !/^pcitation\d+$/.test(id)) {
      id = $el.find("[id^='pcitation']").first().attr("id") ?? "";
    }
    if (!id) return;
    const text = trimExtPubRef(
      flatten($el.text()).replace(/\s*Your answer\s*/gi, " "),
    );
    if (text) out[id] = text;
  });
  return out;
}

/** Trim the trailing appended scripture quotes from an extPubRef
 *  block. Every block is shaped as
 *    "^ ***attribution*** paragraph-body [^ (Scripture) quote ...]+"
 *  — the `^` markers set off segments; the FIRST segment holds the
 *  attribution and paragraph body (what the AI needs for grounding);
 *  every segment after that is a scripture quote appended by the
 *  EPUB (which we drop, because the week-level BIBLE READING block
 *  already carries the verbatim text, and keeping them here balloons
 *  the prompt by 5-10x). */
function trimExtPubRef(raw: string): string {
  const parts = raw.split(/\s*\^\s*/).filter((p) => p.trim());
  if (parts.length === 0) return "";
  // Keep only the first `^`-delimited segment — the attribution +
  // paragraph body. When a block has no `^` markers at all (older
  // publications) the whole raw string is that first segment.
  return parts[0].trim();
}

/** Pull the study questions that a JW study-book publication already
 *  embeds inside each paragraph — "1-2. What does the book of
 *  Ezekiel reveal about Jehovah's name?", "7. What do we know about
 *  the prophet Ezekiel?", etc. For CBS packs these ARE the week's
 *  questions; the AI's job becomes answering each at three tiers,
 *  not inventing review Qs from scratch.
 *
 *  Heuristic: loose anchor on any whitespace before a label (`N.`
 *  or `N-M.`) followed by a capital letter — the strict
 *  sentence-boundary anchor missed real paragraph breaks where the
 *  previous paragraph body ended without `.`/`?` (e.g.
 *  "…the book of Ezekiel 3. What details…"). To offset that
 *  looseness, labels are filtered through the citation's own
 *  paragraph range (`¶1-6` → labels must be in [1, 6]) so stray
 *  mid-prose numbers don't slip through.
 *
 *  Each label's region is sliced to the next label (or 500 chars
 *  cap). The question is then up to the first `?` — preferred,
 *  catches context-plus-question lines like "Uriah was a Hittite.
 *  So why was he part of David's army?" — or the first full sentence
 *  as a fallback for imperative prompts ("Describe the occasion of
 *  sheepshearing"). */
function extractEmbeddedStudyQuestions(
  prose: string,
  citation: string,
): Array<{ label: string; question: string }> {
  const body = prose.replace(/^\s*\*\*\*[^*]+\*\*\*\s*/, "");
  const anchor = /(?:^|\s)(\d+(?:-\d+)?)\.\s+(?=[A-Z])/g;
  const hits: Array<{ index: number; labelEnd: number; label: string }> = [];
  let m: RegExpExecArray | null;
  while ((m = anchor.exec(body)) !== null) {
    hits.push({
      index: m.index + (m[0].length - m[1].length - 2),
      labelEnd: anchor.lastIndex,
      label: m[1],
    });
  }
  // Parse the citation's ¶range (e.g., "gwt book 26 ¶1-6",
  // "boxes 26-B and 26-C ¶4-7"). If present, restrict labels to
  // that range — this filters stray mid-prose numbers that happen
  // to be followed by ". Capital…".
  const rangeMatch = /¶(\d+)(?:[-–](\d+))?/.exec(citation);
  const [min, max] = rangeMatch
    ? [
        parseInt(rangeMatch[1], 10),
        parseInt(rangeMatch[2] ?? rangeMatch[1], 10),
      ]
    : [null, null];
  const labelInRange = (label: string) => {
    if (min === null || max === null) return true;
    const parts = label.split("-").map((s) => parseInt(s, 10));
    const low = parts[0];
    const high = parts[parts.length - 1];
    return low >= min && high <= max;
  };
  return hits
    .filter((h) => labelInRange(h.label))
    .map((h, i, filtered) => {
      const sliceEnd = Math.min(
        i + 1 < filtered.length ? filtered[i + 1].index : body.length,
        h.labelEnd + 500,
      );
      const region = body.slice(h.labelEnd, sliceEnd);
      const qMatch = region.match(/^([^?]{10,500}?\?)/);
      if (qMatch) return { label: h.label, question: qMatch[1].trim() };
      const impMatch = region.match(/^([^.!]{10,500}[.!])/);
      return {
        label: h.label,
        question: (impMatch ? impMatch[1] : region.slice(0, 200)).trim(),
      };
    });
}

/** Extract the pcitationN fragment from a workbook anchor's href, or
 *  null if the href doesn't follow the pattern. The workbook packages
 *  every external reference as `href="NNNNNN-extracted.xhtml#pcitationN"`. */
function anchorToCitationId(href: string | null): string | null {
  if (!href) return null;
  const m = /#(pcitation\d+)\b/.exec(href);
  return m ? m[1] : null;
}

/** Strip any leading "(N min.)" badge off a label. */
function stripDuration(s: string): string {
  return s.replace(/^\s*\(\d+\s*min\.?\)\s*/i, "").trim();
}

/** The Treasures / Ministry / Living / Concluding section headings
 *  are plain H2 text nodes with no distinguishing class — detect by
 *  phrase. */
function sectionOf(h2Text: string): "treasures" | "ministry" | "living" | "other" {
  const t = h2Text.toUpperCase();
  if (t.includes("TREASURES")) return "treasures";
  if (t.includes("APPLY YOURSELF")) return "ministry";
  if (t.includes("LIVING AS CHRISTIANS")) return "living";
  return "other";
}

/** One of the ministry scenario tags that the EPUB bolds in ALL CAPS
 *  at the front of a part body: "HOUSE TO HOUSE.", "INFORMAL
 *  WITNESSING.", "PUBLIC WITNESSING.", "Discussion.", "Talk." */
const SCENARIO_RX =
  /\b(HOUSE TO HOUSE|INFORMAL WITNESSING|PUBLIC WITNESSING|Discussion|Talk)\b\.?\s*/;

function extractScenarioTag(body: string): string | undefined {
  const m = SCENARIO_RX.exec(body);
  return m ? m[1] : undefined;
}

/* ────────────────────────────────────────────────────────────────── */

/**
 * Parse one week's XHTML into a draft. Returns a `{ reason }` object
 * for pages that fail the study-week filter so the caller can keep a
 * skip log.
 */
function parseWeekPage(
  xhtml: string,
  file: string,
  index: number,
  issueYear: number,
  /** pcitationN → verbatim publication prose, parsed from the week's
   *  companion `-extracted.xhtml`. Empty if the companion wasn't
   *  present (older EPUBs). */
  referenceProseById: Record<string, string>,
): OclmWeekDraft | { reason: string; file: string } {
  const $ = cheerio.load(xhtml, { xml: false });

  const bodyClass = $("body").attr("class") ?? "";
  if (!bodyClass.split(/\s+/).includes(STUDY_WEEK_BODY_CLASS)) {
    return { reason: `not a study week (body lacks ${STUDY_WEEK_BODY_CLASS})`, file };
  }

  const dateRange = flatten($("h1").first().text());
  if (!dateRange) return { reason: "no <h1> date range", file };

  // The H2 right after H1 is the Bible reading range. Later H2s are
  // the section headers (TREASURES, APPLY YOURSELF, LIVING).
  const allH2 = $("h2")
    .toArray()
    .map((el) => flatten($(el).text()));
  const bibleReadingRange = allH2[0] ?? "";

  const weekOfIso =
    mondayFromDateRange(dateRange, issueYear) ??
    new Date(Date.UTC(issueYear, 0, 1)).toISOString();

  const items: OclmItem[] = [];

  // Each H3 is a Part. Each H2 is a Section header. They're all inside
  // sibling container <div>s rather than being siblings themselves, so
  // we can't use cheerio's nextUntil(). Instead walk every element in
  // document order via a recursive DFS, maintaining "current section"
  // (set on H2) and "current part" (set on H3). Everything after a
  // part header — paragraphs, list items, tables — accumulates into
  // that part's body collector until the next part header fires.
  //
  // Each H3's accumulated body is then dispatched to a kind-specific
  // extractor (talk sub-points, Gems preset Q, ministry instructions,
  // CBS assignment, etc).

  type PartAccumulator = {
    section: "treasures" | "ministry" | "living" | "other";
    title: string;
    partNum?: number;
    paragraphs: Array<{ text: string; refs: RawRef[] }>;
  };

  /** Convert raw anchors into the exported OclmReference shape,
   *  attaching the publication's verbatim prose when the anchor
   *  pointed at the companion `-extracted.xhtml`'s `pcitationN`
   *  block, and extracting any study questions the publication
   *  already provides inside that prose. Keeps every anchor (even
   *  unresolved ones) so the UI still shows the citation text to
   *  the reader. */
  const toRefs = (raw: RawRef[]): OclmReference[] =>
    raw.map((r) => {
      const id = anchorToCitationId(r.anchorHref);
      const prose = id ? referenceProseById[id] : undefined;
      if (!prose) return { citation: r.citation };
      const embedded = extractEmbeddedStudyQuestions(prose, r.citation);
      return embedded.length > 0
        ? { citation: r.citation, prose, embeddedQuestions: embedded }
        : { citation: r.citation, prose };
    });
  const parts: PartAccumulator[] = [];
  let section: PartAccumulator["section"] = "other";
  let current: PartAccumulator | null = null;

  const walk = (node: unknown): void => {
    const el = node as { type?: string; tagName?: string };
    if (el.type !== "tag") return;
    const tag = el.tagName;
    const $node = $(el as never);

    if (tag === "h2") {
      section = sectionOf(flatten($node.text()));
      return;
    }
    if (tag === "h3") {
      const title = stripDuration(flatten($node.text()));
      const m = /^(\d+)\.\s*/.exec(title);
      current = {
        section,
        title: title.replace(/^\d+\.\s*/, ""),
        partNum: m ? parseInt(m[1], 10) : undefined,
        paragraphs: [],
      };
      parts.push(current);
      return;
    }
    if (current && tag === "p") {
      const t = flatten($node.text());
      if (t && !/^\(\d+\s*min\.?\)\s*$/i.test(t)) {
        current.paragraphs.push({ text: t, refs: refsIn($, $node) });
      }
      return; // don't descend into <p> children, text is already flat
    }
    // <li> wraps content paragraphs in several part types (Spiritual
    // Gems, "What Would You Say?", themed Living discussions). The
    // <li>'s flattened text includes a trailing "Your answer" label
    // that we don't want — so skip capturing the LI itself and let
    // the DFS descend to its inner <p>, which carries clean text.
    // Recurse into children for all other element types (divs, uls,
    // headers, articles, li).
    const children = (el as unknown as { children?: unknown[] }).children;
    if (children) for (const c of children) walk(c);
  };
  walk($("body")[0]);

  // Dispatch each accumulated part into zero-or-more OclmItems.
  for (const p of parts) {
    const partNum = p.partNum;
    const partTitleClean = p.title;
    const bodyText = p.paragraphs.map((x) => x.text).join(" ");

    if (p.section === "treasures") {
      if (partNum === 1) {
        // Talk sub-bullets are plain <p> children; filter out the
        // duration badge and the MEDITATION/ASK paragraph.
        const bullets = p.paragraphs.filter(
          (x) =>
            x.text.length >= 20 &&
            !/^(FOR MEDITATION|ASK YOURSELF)/i.test(x.text),
        );
        bullets.forEach((b, i) => {
          items.push({
            key: `${index}.treasures.talk.${i}`,
            kind: "talkSubPoint",
            subheading: `Treasures · ${partTitleClean} · Point ${i + 1}`,
            sourceText: b.text,
            references: toRefs(b.refs),
          });
        });

        // FOR MEDITATION / ASK YOURSELF prompt (always a paragraph).
        const med = p.paragraphs.find((x) =>
          /^(FOR MEDITATION|ASK YOURSELF)/i.test(x.text),
        );
        if (med) {
          items.push({
            key: `${index}.treasures.meditation`,
            kind: "meditation",
            // Meditation belongs to the same agenda item as the
            // talk sub-points, so share the talk title as segment[1]
            // and let the study panel's secondary pill row group
            // them under one tab.
            subheading: `Treasures · ${partTitleClean} · Meditation`,
            sourceText: med.text.replace(
              /^(FOR MEDITATION|ASK YOURSELF):\s*/i,
              "",
            ),
            references: toRefs(med.refs),
          });
        }
      } else if (partNum === 2) {
        // Spiritual Gems: first body paragraph is the preset Q.
        const preset = p.paragraphs[0];
        if (preset) {
          items.push({
            key: `${index}.treasures.gemsPreset`,
            kind: "gemsPreset",
            subheading: "Treasures · Spiritual Gems",
            sourceText: preset.text,
            references: toRefs(preset.refs),
          });
        }
        items.push({
          key: `${index}.treasures.gemsOpen`,
          kind: "gemsOpen",
          // "Find Your Own Gems" is the open-ended half of the
          // Spiritual Gems agenda item, not a separate section —
          // group under the same segment[1] so the pill row shows
          // one tab labeled "Spiritual Gems" covering both.
          subheading: "Treasures · Spiritual Gems · Find Your Own",
          sourceText: bibleReadingRange,
          references: [],
        });
      }
      // Part 3 (Bible Reading) is an assignment — pack metadata,
      // not a Q&A item.
    } else if (p.section === "ministry") {
      items.push({
        key: `${index}.ministry.${partNum ?? items.length}`,
        kind: "ministryPart",
        // Ministry items are each their own agenda line
        // ("Starting a Conversation", "Making Disciples", …).
        // Put the part title as segment[1] so the pill row keys
        // directly off it; the "Part N" prefix is redundant with
        // the agenda ordering the pack already preserves.
        subheading: `Ministry · ${partTitleClean}`,
        sourceText: bodyText,
        references: toRefs(p.paragraphs.flatMap((x) => x.refs)),
        scenarioTag: extractScenarioTag(bodyText),
      });
    } else if (p.section === "living") {
      if (/Congregation Bible Study/i.test(partTitleClean)) {
        const assignP = p.paragraphs[0];
        const assign = assignP?.text.replace(
          /^\(\d+\s*min\.?\)\s*/i,
          "",
        );
        if (assign) {
          items.push({
            key: `${index}.living.cbs`,
            kind: "cbs",
            subheading: "Living · Congregation Bible Study",
            sourceText: assign,
            references: toRefs(assignP?.refs ?? []),
          });
        }
      } else {
        // Themed discussion — italic sub-questions ending in '?'.
        const qs = p.paragraphs.filter((x) => x.text.endsWith("?"));
        qs.forEach((q, i) => {
          items.push({
            key: `${index}.living.${partNum ?? "x"}.${i}`,
            kind: "livingSubQuestion",
            subheading: `Living · ${partTitleClean} · Q${i + 1}`,
            sourceText: q.text,
            references: toRefs(q.refs),
          });
        });
      }
    }
  }

  // Bible-reading verbatim text is appended at the bottom inside
  // `extScrpCiteTxt` spans, one per verse-range block. Concatenate.
  const bibleText = $(".extScrpCiteTxt")
    .toArray()
    .map((el) => flatten($(el).text()))
    .filter(Boolean)
    .join(" ");

  return {
    index,
    file,
    dateRange,
    weekOfIso,
    bibleReadingRange,
    bibleReadingText: bibleText || undefined,
    livingPartTitle: undefined, // caller doesn't need it; subheadings carry it
    cbsAssignment: items.find((i) => i.kind === "cbs")?.sourceText,
    items,
  };
}

/* ────────────────────────────────────────────────────────────────── */

export async function extractOclmWeeksFromEpub(
  epubBuffer: Uint8Array,
): Promise<OclmEpubResult> {
  const zip = await JSZip.loadAsync(epubBuffer);

  // Pull "Life and Ministry Meeting Workbook, January-February 2027"
  // out of the OPF, then grab the year off the end.
  let issueLabel: string | undefined;
  let issueYear = new Date().getUTCFullYear();
  const opfName = Object.keys(zip.files).find((n) =>
    /content\.opf$/i.test(n),
  );
  if (opfName) {
    const opfXml = await zip.files[opfName].async("string");
    const titleMatch = opfXml.match(/<dc:title[^>]*>([^<]*)<\/dc:title>/);
    if (titleMatch) {
      issueLabel = flatten(titleMatch[1]);
      const yearMatch = titleMatch[1].match(/\b(20\d{2})\b/);
      if (yearMatch) issueYear = parseInt(yearMatch[1], 10);
    }
  }

  const candidates = Object.keys(zip.files)
    .filter(
      (n) =>
        /\.xhtml$/i.test(n) &&
        !/\/(cover|toc|nav|pagenav|copy|credit)\./i.test(n) &&
        !/-extracted\.xhtml$/i.test(n),
    )
    .sort();

  const weeks: OclmWeekDraft[] = [];
  const skipped: OclmEpubResult["skipped"] = [];
  let index = 0;

  for (const file of candidates) {
    const xhtml = await zip.files[file].async("string");
    // Companion file: same basename with the `-extracted.xhtml`
    // suffix. Parse its publication-prose blocks once and pass them
    // in so each reference on this week gets its matching verbatim
    // prose attached.
    const extractedName = file.replace(/\.xhtml$/i, "-extracted.xhtml");
    let referenceProseById: Record<string, string> = {};
    if (zip.files[extractedName]) {
      try {
        const extractedXhtml =
          await zip.files[extractedName].async("string");
        referenceProseById = parseExtractedProse(
          cheerio.load(extractedXhtml, { xml: false }),
        );
      } catch {
        // Fall through — refs without prose still get the citation
        // chip in the UI; only the AI-grounding payload is missing.
      }
    }
    const res = parseWeekPage(
      xhtml,
      file,
      index,
      issueYear,
      referenceProseById,
    );
    if ("reason" in res) {
      // Only surface skips that aren't the body-class filter — those
      // are cover/TOC pages the admin doesn't care about.
      if (!res.reason.startsWith("not a study week")) {
        skipped.push({ file: res.file, reason: res.reason });
      }
      continue;
    }
    weeks.push(res);
    index++;
  }

  return { issueLabel, issueYear, weeks, skipped };
}
