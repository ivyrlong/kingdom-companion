# Watchtower Study — AI Answer Generator

Given a list of Watchtower study article **questions** (text only, no
publication prose), produce a JSON blob that fills in each question's
adult answer, Little Ones simplified answer, key words, multiple-choice
options, and supporting scripture citations.

This prompt is what the admin app assembles when you click **✨ Generate
study answers** on a Watchtower pack. You can also copy-paste it by
hand into ChatGPT / Claude web if you prefer to work outside the app.

## Doctrinal and content posture

The model is told:

- Answer from **Scripture**, not from your memory of a specific
  Watchtower article. We do not want publication prose paraphrased or
  reproduced — just scriptural reasoning in your own words.
- Use JW vocabulary: **Jehovah** (never "the Lord" alone when Jehovah
  is meant), **brothers and sisters**, **the congregation**, **the
  ministry**, **field service**, **the Kingdom**.
- No cross imagery or the word "cross". If Jesus' death comes up, say
  **Jesus' death**, **the ransom**, or **the upright stake**.
- No Caleb & Sophia (or any copyrighted children's series characters).
- Jesus may be referred to; **Jehovah himself is not depicted** — no
  face, no body, no first-person voice.

## Expected JSON shape

```json
{
  "vocabulary": ["conscience", "endurance", "Jehovah"],
  "scriptures": ["Eph. 5:17", "Rom. 2:14, 15", "Prov. 3:5, 6"],
  "keyPeople": ["Paul", "David"],
  "themes": ["conscience", "decision-making"],
  "keyPhrases": [
    "train your conscience",
    "listen to Jehovah's voice",
    "Jehovah's standards protect our heart"
  ],
  "entries": [
    {
      "index": 0,
      "answer": "Paragraph-length adult answer in your own words...",
      "simplifiedAnswer": "One or two sentences a 4-7 year old can grasp.",
      "keyWords": ["Jehovah", "trust", "providence"],
      "options": [
        "Correct phrasing A — a valid youth-level answer in different words",
        "Correct phrasing B — another valid answer or sub-point",
        "Correct phrasing C — e.g. one that cites a scripture when it fits"
      ],
      "references": ["Proverbs 3:5, 6", "Psalm 55:22"]
    }
  ]
}
```

Top-level arrays feed the family games on a pack. Minimums to unlock each game:

- `vocabulary` — 8-15 letters-only words; feeds word-search (≥5), hangman (≥5), crossword (≥4).
- `scriptures` — 6-10 Bible refs (reference only, no text); feeds scripture-memory-match and name-that-scripture (≥4 each).
- `keyPeople` — 3-8 Bible-record people; feeds who-am-i (≥3). Never store modern brothers/sisters.
- `themes` — 3-6 short tags; drives filtering, no game minimum.
- `keyPhrases` — **≥12** phrases a friend or child might actually say when commenting; feeds **meeting-bingo (≥9)**, **cryptogram (≥3)**, **tap-when-you-hear (≥5)**. Letters/spaces/apostrophes/hyphens only — no numbers, no citations, no negatives; at least 3 phrases 20-60 chars for cryptogram fit.

Rules the model follows:

- `index` **must** match the position of the question in the input list
  (0-based), so the merge step can line them up. If the model reorders
  or renumbers, the merge misses that entry.
- `answer` is paragraph-length (3–6 sentences), written in your own
  words. Never a verbatim quote from any JW publication.
- `simplifiedAnswer` is for Little Ones. Short, concrete, warm. No
  jargon ("congregation" is OK; "theocratic arrangement" is not).
- `keyWords` is 3–6 single words that would belong in a strong comment
  on this question — the comment-building word bank.
- `options` is **exactly 3 alternate CORRECT answers for youth-level
  users** — never wrong distractors. Every option must be a valid,
  meeting-acceptable answer. Shape by question type:
  - Multi-part question ("What questions will we consider?") → each
    option = one of the sub-points (paraphrased combination if the
    paragraph has fewer than 3 sub-points).
  - Several valid lessons from one paragraph → each option = one
    distinct correct lesson.
  - Single answer → each option = a different way to phrase the same
    answer.
  When it fits naturally, one option should cite or allude to a
  scripture. The audience model is three-tier: adult → `answer`,
  youth → `options`, little one → `simplifiedAnswer`.
- `references` is a list of Bible citations (verse references only, no
  verse text) that support the answer. 1–4 entries. Format as the
  reference string alone ("Matthew 5:5", "Psalm 37:10, 11").

## Prompt template (what the app sends)

The app sends a user message that looks like:

```
You are helping fill in study answers for a Watchtower study article
on the Kingdom Companion app.

Title: {{pack.title}}
Theme scripture: {{pack.themeScripture.reference}}

Here are this week's study questions, in order. Each line begins with
its index. For each question, produce a JSON entry (see shape above):

0. {{questions[0]}}
1. {{questions[1]}}
...

Answer from the Bible only. Do not quote or paraphrase the body text
of any Watchtower, Awake!, or other JW publication. Keep your tone
warm and plain-spoken, suitable for a family discussion.

Return ONE JSON object with a top-level `entries` array. No commentary
outside the JSON; code fences are fine, they are stripped on paste.
```

## When the admin pastes the response back

The app parses the JSON, matches each entry by `index` against the
pack's current `questions` array, and merges only the five generated
fields (`answer`, `simplifiedAnswer`, `keyWords`, `options`,
`references`) into the question at that index. The existing
`question` string is never overwritten. Entries whose index is out of
range are reported as `unmatched`; indexes with no entry are reported
as `missing` so the admin knows to re-run the prompt for them.
