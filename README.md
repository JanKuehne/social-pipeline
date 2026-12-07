# social-pipeline

Every weekday morning: today's crypto/banking news → 3 ranked LinkedIn post
ideas, each with 2–3 angles, one question for Jan and a draft in the language
of its news (German or English), sent to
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

A root LaunchDaemon, so it also runs after an authrestart, when nobody is
logged in. Claude Code needs a long-lived token there, once:

```zsh
claude setup-token        # put the token in .env.local as CLAUDE_CODE_OAUTH_TOKEN
sudo install -m 644 -o root -g wheel launchd/com.jan.social-pipeline.plist /Library/LaunchDaemons/
sudo launchctl bootstrap system /Library/LaunchDaemons/com.jan.social-pipeline.plist
```

Weekdays 07:05 Berlin, after the news digest (06:30). Test the daemon's
environment with `env -i HOME=$HOME PATH=/opt/homebrew/bin:$HOME/.local/bin:/usr/bin:/bin zsh scripts/daily.sh`.

## Visuals

Each idea comes with a PNG (1080 × 1350) in `drafts/` and on Telegram, drawn
from one of four templates. Needs Google Chrome on the Studio (any Chromium
works; set `CHROME_BIN` if it is somewhere unusual). To make one by hand,
copy a file from `design/examples/`, change the data, then:

```zsh
npm run visuals -- --spec my-visual.json --out ~/Desktop
```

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

## After you posted

```zsh
pbpaste | npm run published -- 2026-12-05 1          # the text as it went out
npm run published -- 2026-12-05 1 --impressions 3100  # a week later
```

That text becomes a voice sample, so drafts drift towards your edits.
