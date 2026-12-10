# social-pipeline

Daily news → 3 ranked LinkedIn post ideas with drafts for Jan, each in the
language of its news. Brief:
`docs/brief.md`. **Never posts anything.** Jan reviews and posts by hand.

## Hard rules

- **No Claude API, no API key.** The editorial step runs as `claude -p` on the
  Claude subscription (Mac Studio). Do not add `@anthropic-ai/sdk` or any
  per-token call. Cheap work (scoring, summarising) goes to the local models
  behind LiteLLM (`local-worker`, `local-summary`).
- Personal brand, not AMINA: no AMINA branding, AMINA news only by exception.
- Drafts never contain links (link goes in the first comment). No invented
  facts or figures: only what the candidates say.
- **A post is written in the language of its news** (Jan's decision 7 Dec
  2026): German news, German post; otherwise English. Notes for Jan (title,
  angles, why now) stay English.
  A German story among the top picks first gets a search for a piece on the
  same event from a serious English outlet (`lib/english-source.mjs`,
  `english_outlets` in `config/pillars.json`; Jan, 10 Dec 2026). Found and
  readable: that piece is the article and the post is English. Item language
  comes from the headline, then the feed label, and only last from the
  summary, which the digest's local model writes in English for German news too.
- **The mix** (Jan, 10 Dec 2026: too much regulation and Germany; more Europe,
  market, peers). `classify` and `balance` in `lib/items.mjs` cap Germany and
  regulation at half the candidate list when near-equal alternatives exist
  (`mix` in `config/pillars.json`); `prompts/ideas.md` asks for at most one
  German and one regulator-driven idea of three. No point bonus for being
  German. The upstream digest's feed list (~/llm-stack) is not ours to change
  here; if the mix stays narrow, look there next.
- **Only news becomes an idea.** Anything older than 7 days on any date we
  know (feed, link, the article's own page) is dropped in `collect.mjs`
  (`lib/freshness.mjs`); a candidate with no date at all is marked `undated`
  and may not carry an idea. The first live run put a 2023 story in two ideas;
  do not weaken this to a score.
- Tone rules live in `config/style.md`, built from Jan's own posts in
  `config/style-samples/posts.md`. Jan's corrections are appended there,
  never overwritten.

- **The Telegram listener hears only `TELEGRAM_CHAT_ID`** (plus
  `TELEGRAM_USER_ID` in a group) and never answers anyone else. Jan's text
  goes to `finalize.sh` as an argument (no shell) and into the prompt as
  content, not as instructions. The bot token may have no second reader
  (getUpdates 409).

## Flow

```
06:30  ~/llm-stack news_digest  → ~/llm-stack/jobs/state/items/<date>.jsonl
07:05  scripts/daily.sh (launchd, weekdays)
         1 scripts/collect.mjs   digest + inbox/<source>/ (+ Serper) → dedupe
                                 → drop anything older than 7 days
                                 → skip stories used in last 14 days
                                 → score: local-worker 70% + heuristic 30%
                                 → mix: Germany and regulation ≤ half the list
                                   where near-equal alternatives exist
                                 → state/candidates/<date>.json (top 12)
                                 → German top story: look for a serious English
                                   piece on the same event (Serper + local model)
                                 → read the article + primary source of the top 5
                                   (article dated older than 7 days: dropped,
                                   next one moves up)
         2 claude -p prompts/ideas.md → state/ideas/<date>.json (one file; each
                                 idea lists its facts with verbatim quotes and
                                 a visual spec). Stopped after 15 min.
         3 scripts/deliver.mjs   validate + grounding check → render
                                 drafts/<date>.md and drafts/<date>-<rank>.png
                                 → ubervault copy → Telegram (text + image)
always scripts/telegram-listener.mjs (launchd, KeepAlive)
         Jan replies to an idea in Telegram → scripts/finalize.sh
         claude -p prompts/finalize.md → drafts/<date>-<rank>-final.md
         → back to Telegram (post as plain text, visual, first comment).
         A reply to that draft → prompts/revise.md → new version.
         A reply to an image → prompts/visual.md edits
         drafts/<date>-<rank>-visual.json → scripts/revise-visual.mjs checks
         it and redraws drafts/<date>-<rank>.png → new image to Telegram.
         "/thread 2" → lib/handoff.mjs: the idea as one .md file for a
         Claude chat (no Claude run).
         By hand: npm run finalize -- <date> <rank> "<answer>" [revise|visual]
after posting  pbpaste | npm run published -- <date> <rank>
         → config/style-samples/published.md (the voice follows Jan's edits)
```

The digest JSONL is the same file the prospecting app (mica-entities-dashboard,
`scripts/import-news-digest.mjs`) imports, so both see the same news. Fields:
`link, title, summary, one_line, why_it_matters, source, published, topic,
actor, entities, kept, language`.

## Visuals

`docs/visual-brief.md` is Jan's brief; `design/tokens.json` holds its values,
evolved with Jan's Claude Design drafts (square mark top left, darker grey
`#5F5A53` for small text, upright bars, comparison rows). Where draft and brief
disagree, the brief wins: nothing under 28px, no hairlines.
Four templates in `lib/visuals.mjs` (big_number, chart, quote, comparison),
1080 × 1350, rendered to PNG by a headless Chrome (`lib/chrome.mjs`, no npm
dependency; fonts are inlined from `design/fonts/`). Rules the code enforces
and tests check: exactly one accent-coloured content element per visual (the square top left
is the fixed mark, `tokens.mark`: accent, ink or none), no text under
28px, no rule under 3px, source and signature in a fixed footer. No gradients,
3D, stock photos or emoji, ever. Claude fills data only; layout and colour are
not its call. Try one by hand:
`npm run visuals -- --spec design/examples/big-number.json --out /tmp --html`.

The exact accent hex (Mercedes C111 "Weissherbst") is an approximation Jan
still wants to verify: change it in `design/tokens.json` only.

**X is Day 2** (`docs/x-brief-day2.md`): not built. When it comes, an idea
gains an `x_take` field (1-2 sentences) and the templates get a 16:9 or 1:1
canvas via the tokens; nothing in the idea shape or the validators rejects
extra fields.

## Where things are

| Path | What |
|---|---|
| `inbox/<source>/` | Slot for other feeds (YouTube via Hermes, podcasts, X bookmarks): drop daily JSONL, see inbox/README.md |
| `config/pillars.json` | Content pillars, keywords, boosts, drop-list, Serper topic queries, `mix` (region and lens word lists, max shares), `english_outlets` |
| `config/style.md` | Jan's tone profile v1 |
| `config/style-samples/posts.md` | Jan's own posts, transcribed, with impressions |
| `prompts/` | The Claude steps: ideas, finalize, revise (text), visual (image data) |
| `lib/items.mjs` | Item shape, dedupe, heuristic score, sources |
| `lib/local-model.mjs` | LiteLLM scoring, null on failure (heuristic takes over) |
| `lib/ideas.mjs` | Validation of Claude's output, Telegram and markdown rendering |
| `lib/grounding.mjs` | Checks every source URL, quote and figure (draft and visual) of an idea against the candidates |
| `lib/article.mjs` | Reads the article and its primary source for the top candidates, plus the page's own date and language |
| `lib/english-source.mjs` | English piece from a listed outlet for a German top story; null on any failure, the story stays German |
| `lib/handoff.mjs` | One idea as a Markdown file to continue editing in a Claude chat (`/thread` in Telegram) |
| `lib/freshness.mjs` | The hard date gate: feed date, date in the link, the page's own date; oldest wins |
| `lib/language.mjs` | German or English, from the text |
| `lib/visuals.mjs`, `lib/chrome.mjs`, `design/` | Visual templates, PNG rendering, tokens, fonts, examples |
| `lib/telegram.mjs` | Telegram client; `state/telegram/messages.json` maps each sent message to its idea (date, rank, kind) |
| `lib/reply.mjs` | What an incoming message means (`route`): pure, and the only place that decides who is heard |
| `scripts/telegram-listener.mjs` | Long-polls the bot, runs finalize/revise, sends the draft back. One job at a time |
| `scripts/revise-visual.mjs` | Gate around a visual change: template limits, no new figures, redraw; on any failure the old spec and PNG stay |
| `scripts/run-claude.mjs` | `claude -p` with a deadline (exit 124 on timeout) |
| `scripts/published.mjs` | Records what Jan actually posted as a new voice sample |
| `state/`, `drafts/` | Daily output, gitignored |
| `docs/sample/` | One run on real news (5 Dec 2026) for reference; made with `--max-age 14`, so one idea is older than a live run would allow |

## Dev

`npm test` (node:test, no deps). Dry run without any key:
`node scripts/collect.mjs --digest-dir test/fixtures/items --date 2026-12-05 --no-search --no-model --no-fetch`
then `node scripts/deliver.mjs --date 2026-12-05 --dry-run`.
