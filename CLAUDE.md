# social-pipeline

Daily news → 3 ranked LinkedIn post ideas with English drafts for Jan. Brief:
`docs/brief.md`. **Never posts anything.** Jan reviews and posts by hand.

## Hard rules

- **No Claude API, no API key.** The editorial step runs as `claude -p` on the
  Claude subscription (Mac Studio). Do not add `@anthropic-ai/sdk` or any
  per-token call. Cheap work (scoring, summarising) goes to the local models
  behind LiteLLM (`local-worker`, `local-summary`).
- Personal brand, not AMINA: no AMINA branding, AMINA news only by exception.
- Drafts never contain links (link goes in the first comment). No invented
  facts or figures: only what the candidates say.
- **Posts are in English** (Jan's decision 5 Dec 2026; the brief's "auf Deutsch" is superseded).
- Tone rules live in `config/style.md`, built from Jan's own posts in
  `config/style-samples/posts.md`. Jan's corrections are appended there,
  never overwritten.

## Flow

```
06:30  ~/llm-stack news_digest  → ~/llm-stack/jobs/state/items/<date>.jsonl
07:05  scripts/daily.sh (launchd, weekdays)
         1 scripts/collect.mjs   digest + inbox/<source>/ (+ Serper) → dedupe
                                 → skip stories used in last 14 days
                                 → score: local-worker 70% + heuristic 30%
                                 → state/candidates/<date>.json (top 12)
         2 claude -p prompts/ideas.md → state/ideas/<date>.json (one file; each
                                 idea lists its facts with verbatim quotes)
         3 scripts/deliver.mjs   validate + grounding check → render
                                 drafts/<date>.md → ubervault copy → Telegram
later  npm run finalize -- <date> <rank> "<Jan's answer>"
         claude -p prompts/finalize.md → drafts/<date>-<rank>-final.md
```

The digest JSONL is the same file the prospecting app (mica-entities-dashboard,
`scripts/import-news-digest.mjs`) imports, so both see the same news. Fields:
`link, title, summary, one_line, why_it_matters, source, published, topic,
actor, entities, kept, language`.

## Where things are

| Path | What |
|---|---|
| `inbox/<source>/` | Slot for other feeds (YouTube via Hermes, podcasts, X bookmarks): drop daily JSONL, see inbox/README.md |
| `config/pillars.json` | Content pillars, keywords, boosts, drop-list, Serper topic queries |
| `config/style.md` | Jan's tone profile v1 |
| `config/style-samples/posts.md` | Jan's own posts, transcribed, with impressions |
| `prompts/` | The two Claude steps |
| `lib/items.mjs` | Item shape, dedupe, heuristic score, sources |
| `lib/local-model.mjs` | LiteLLM scoring, null on failure (heuristic takes over) |
| `lib/ideas.mjs` | Validation of Claude's output, Telegram and markdown rendering |
| `lib/grounding.mjs` | Checks every source URL, quote and figure of an idea against the candidates |
| `state/`, `drafts/` | Daily output, gitignored |
| `docs/sample/` | One real run (5 Dec 2026) for reference |

## Dev

`npm test` (node:test, no deps). Dry run without any key:
`node scripts/collect.mjs --digest-dir test/fixtures/items --date 2026-12-05 --no-search --no-model`
then `node scripts/deliver.mjs --date 2026-12-05 --dry-run`.
