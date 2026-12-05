# inbox/

One folder per extra source, one `YYYY-MM-DD.jsonl` per day, one article per
line, same format as the news digest:

```json
{"link":"https://…","title":"…","summary":"…","source":"Bankless Podcast","published":"2026-12-05T06:00:00Z","language":"en"}
```

Required: `link`, `title`. Optional: `summary`, `one_line`, `why_it_matters`,
`source`, `published`, `language`, `kept`.

Planned: `youtube/` (Hermes bookmark agent, in progress), `podcasts/`,
`x-bookmarks/`. Their daily files are gitignored; this README is not.
