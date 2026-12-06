#!/bin/zsh
# =============================================================================
# daily.sh: the morning run (launchd, weekdays 07:05, after the news digest).
#   1. collect.mjs   digest + topic search → dedupe → local-worker score
#                    → state/candidates/<date>.json
#   2. claude -p     the editorial step on the Claude subscription (no API key):
#                    3 ranked ideas, angles, one question for Jan, English draft
#                    → state/ideas/<date>.json   (stopped after 15 min)
#   3. deliver.mjs   validate, Telegram, copy to the ubervault staging folder
#                    (also renders drafts/<date>.md and the visuals as PNG,
#                    and checks every quote and figure against the sources)
# Run from anywhere. A failed step 1 or 2 still runs step 3, which then tells
# Jan on Telegram that nothing came out today.
# =============================================================================

cd "${0:A:h}/.." || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$PATH"
DATE="${1:-$(TZ=Europe/Berlin date +%Y-%m-%d)}"
LOG_DIR="$HOME/Library/Logs/social-pipeline"
mkdir -p "$LOG_DIR" state/ideas drafts
LOG="$LOG_DIR/run-$DATE.log"
rc=0

# The keys in .env.local are for this user only. Every run, so a file that was
# created or copied with open permissions does not stay that way.
[ -f .env.local ] && chmod 600 .env.local

{
  echo "== social-pipeline $DATE $(date -Iseconds) @ $(git rev-parse --short HEAD 2>/dev/null)"

  echo "== 1/3 collect"
  node scripts/collect.mjs --date "$DATE" || rc=1

  echo "== 2/3 claude"
  # A rerun must not deliver the earlier run's ideas as if they were new.
  [ -f "state/ideas/$DATE.json" ] && mv "state/ideas/$DATE.json" "state/ideas/.$DATE.prev"
  if [ -s "state/candidates/$DATE.json" ]; then
    PROMPT_FILE="$(mktemp -t social-prompt)"
    sed "s/{{DATE}}/$DATE/g" prompts/ideas.md > "$PROMPT_FILE"
    # run-claude.mjs stops a hung Claude after CLAUDE_STEP_TIMEOUT_MIN (15).
    # dontAsk refuses anything not listed. acceptEdits did not: it approved any
    # write in the repo, and Claude reads files in its working dir by default,
    # so .env.local needs the explicit deny. Both measured 2026-12-06.
    node scripts/run-claude.mjs "$PROMPT_FILE" \
      ${SOCIAL_CLAUDE_MODEL:+--model "$SOCIAL_CLAUDE_MODEL"} \
      --allowedTools "Read(./config/**)" "Read(./state/**)" "Glob" \
                     "Write(./state/ideas/**)" "Edit(./state/ideas/**)" \
      --disallowedTools "Read(./.env*)" "Read(~/llm-stack/**)" \
                        "Read(~/Developer/**)" "Read(~/.ssh/**)" "Bash" \
      --permission-mode dontAsk
    crc=$?
    rm -f "$PROMPT_FILE"
    if (( crc == 124 )); then export SOCIAL_FAIL_REASON="the Claude step timed out after ${CLAUDE_STEP_TIMEOUT_MIN:-15} min"
    elif (( crc == 127 )); then export SOCIAL_FAIL_REASON="the claude command was not found"
    elif (( crc != 0 )); then export SOCIAL_FAIL_REASON="the Claude step failed with exit code $crc (not logged in?)"
    fi
    (( crc != 0 )) && rc=1
  else
    echo "   no candidates, skipping"; rc=1
    export SOCIAL_FAIL_REASON="the collect step produced no candidates"
  fi

  echo "== 3/3 deliver"
  node scripts/deliver.mjs --date "$DATE" || rc=1
  echo "== done rc=$rc"
} >>"$LOG" 2>&1

exit $rc
