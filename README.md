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

## Reply in Telegram

| Reply to | With | You get |
|---|---|---|
| an idea's text | your 1-2 sentence answer to its question | the final draft: post as plain text to copy, the visual, the first comment |
| a final draft | what to change ("kürzer", "drop the last line") | a new version of the text |
| an image | what it should say ("role: Chief Business Officer") | a new image; the text stays as it is |

| anything of an idea | `/thread` (or send `/thread 2`) | the idea as one Markdown file: text, facts with quotes, sources, visual data, tone rules |

**Longer editing in Claude.** Upload that file to a Claude chat, or to a thread
in the project, and say what you want. It tells Claude to stay with the listed
facts and your tone rules. Copy the finished text from there; image changes
still go through a reply to the image here.

Without the reply function, start with the number: `2: your answer` (latest
ideas). `/help` repeats this.

An image change edits the image's data (wording, spelling, upper and lower
case, which figure, which data point is highlighted) and draws it again from
the same template. It cannot change colours, fonts or layout, and it refuses a
figure that is neither on the old image, in the idea's facts nor in your
message; then the old image stays and the chat says why.

Only messages from `TELEGRAM_CHAT_ID` are heard; everyone else gets no answer
at all. If that chat is a group, set `TELEGRAM_USER_ID` too. It runs
`scripts/finalize.sh`, so the same `claude -p` on the subscription as the
morning run. Nothing is posted anywhere.

The listener is a second LaunchDaemon that stays up:

```zsh
sudo install -m 644 -o root -g wheel launchd/com.jan.social-pipeline-listener.plist /Library/LaunchDaemons/
sudo launchctl bootstrap system /Library/LaunchDaemons/com.jan.social-pipeline-listener.plist
tail -f ~/Library/Logs/social-pipeline/listener.log    # "listening (chat …)"
```

After a `git pull` that touches the listener:
`sudo launchctl kickstart -k system/com.jan.social-pipeline-listener`.

**One bot, one reader.** Telegram gives a bot a single update queue. If
another process polls the same bot token (an agent, a webhook), the listener
gets a 409, says so once in the chat, and replies do not work. Then create a
bot for this pipeline with @BotFather and put its token in `.env.local`.

By hand, without Telegram:

```zsh
npm run finalize -- 2026-12-05 1 "Most banks I talk to don't want to issue. They want their corporate clients to be able to hold and settle USDC and EURC."
npm run finalize -- 2026-12-05 1 "shorter, and drop the last line" revise
npm run finalize -- 2026-12-05 1 "role: Chief Business Officer" visual
```

## Topic mix and language

`config/pillars.json` → `mix` holds the word lists that sort a story by region
(Germany, Europe, global) and kind (regulation, market, peers, practice), and
`max_share`: Germany and regulation each take at most half of the candidate
list when nearly as good alternatives exist. The morning log prints the mix.
The ideas prompt asks for at most one German and at most one regulator-driven
idea out of three, on the same condition. To shift the balance, edit the lists,
`max_share` or `topic_queries` there.

A post is written in the language of its news. For a German story among the
top picks, the run first looks for a piece on the same event from an English
outlet in `english_outlets` (one search, the local model judges "same
event"). Found and readable: the idea is built on that piece, in English.
Otherwise the post is German.

## Cost

| Step | Runs on | Cost per day |
|---|---|---|
| News digest | existing ~/llm-stack job | 0 (already running) |
| Topic search | Serper, 7 queries, plus up to 5 lookups for an English piece on a German story | ~1 cent |
| Scoring | local-worker via LiteLLM | 0 |
| Ideas + drafts | Claude Code, subscription | 0 extra |

## After you posted

```zsh
pbpaste | npm run published -- 2026-12-05 1          # the text as it went out
npm run published -- 2026-12-05 1 --impressions 3100  # a week later
```

That text becomes a voice sample, so drafts drift towards your edits.
