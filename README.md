# social-pipeline

Every weekday morning: today's crypto/banking news → 3 ranked LinkedIn post
ideas, each with 2–3 angles, one question for Jan and an English draft, sent to
Telegram and dropped in the ubervault. Jan answers the question, runs
`finalize`, posts by hand. See `CLAUDE.md` for the flow, `docs/sample/` for a
real run.

## Setup on the Mac Studio

```zsh
git clone git@github.com:JanKuehne/social-pipeline.git ~/social-pipeline
cd ~/social-pipeline
cp .env.example .env.local     # fill SERPER_DEV_KEY, LITELLM_*, TELEGRAM_*, VAULT_STAGING_DIR
npm test
claude --version               # must be logged in to the subscription
```

First manual run (uses today's digest file):

```zsh
zsh scripts/daily.sh && tail -50 ~/Library/Logs/social-pipeline/run-$(date +%F).log
```

## Schedule

```zsh
sed "s|__HOME__|$HOME|g" launchd/com.jankuehne.social-pipeline.plist \
  > ~/Library/LaunchAgents/com.jankuehne.social-pipeline.plist
launchctl load ~/Library/LaunchAgents/com.jankuehne.social-pipeline.plist
```

Weekdays 07:05 Berlin, after the news digest (06:30).

## Finalize a post

```zsh
npm run finalize -- 2026-12-05 1 "Most banks I talk to don't want to issue. They want their corporate clients to be able to hold and settle USDC and EURC."
```

## Cost

| Step | Runs on | Cost per day |
|---|---|---|
| News digest | existing ~/llm-stack job | 0 (already running) |
| Topic search | Serper, 5 queries | ~0.5 cents |
| Scoring | local-worker via LiteLLM | 0 |
| Ideas + drafts | Claude Code, subscription | 0 extra |
