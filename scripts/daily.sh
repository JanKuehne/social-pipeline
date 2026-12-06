#!/bin/zsh
# =============================================================================
# daily.sh: the morning run (launchd, weekdays 07:05, after the news digest).
#   1. collect.mjs   digest + topic search → dedupe → local-worker score
#                    → state/candidates/<date>.json
#   2. claude -p     the editorial step on the Claude subscription (no API key):
#                    3 ranked ideas, angles, one question for Jan, English draft
#                    → state/ideas/<date>.json
#   3. deliver.mjs   validate, Telegram, copy to the ubervault staging folder
#                    (also renders drafts/<date>.md from the JSON and checks
#                    every quote and figure against the candidates)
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

{
  echo "== social-pipeline $DATE $(date -Iseconds) @ $(git rev-parse --short HEAD 2>/dev/null)"

  echo "== 1/3 collect"
  node scripts/collect.mjs --date "$DATE" || rc=1

  echo "== 2/3 claude"
  # A rerun must not deliver the earlier run's ideas as if they were new.
  [ -f "state/ideas/$DATE.json" ] && mv "state/ideas/$DATE.json" "state/ideas/.$DATE.prev"
  if [ -s "state/candidates/$DATE.json" ]; then
    PROMPT="$(sed "s/{{DATE}}/$DATE/g" prompts/ideas.md)"
    claude -p "$PROMPT" \
      ${SOCIAL_CLAUDE_MODEL:+--model "$SOCIAL_CLAUDE_MODEL"} \
      --allowedTools "Read" "Glob" "Edit(state/ideas/**)" \
      --permission-mode acceptEdits || rc=1
  else
    echo "   no candidates, skipping"; rc=1
  fi

  echo "== 3/3 deliver"
  node scripts/deliver.mjs --date "$DATE" || rc=1
  echo "== done rc=$rc"
} >>"$LOG" 2>&1

exit $rc
