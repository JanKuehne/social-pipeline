#!/bin/zsh
# Turn Jan's 1-2 sentence answer into the final draft for one idea.
#   npm run finalize -- 2026-12-05 1 "Die meisten Häuser fragen nach …"
#   npm run finalize -- 2026-12-05 1 "kürzer, und ohne den letzten Satz" revise
#   npm run finalize -- 2026-12-05 1 "role: Chief Business Officer" visual
# Usually started by scripts/telegram-listener.mjs when Jan replies in Telegram.
# Writes drafts/<date>-<rank>-final.md (and copies it to the vault staging
# folder). Runs on the Claude subscription, like the daily step, and with the
# same lock: dontAsk, only its own files (see daily.sh for why not acceptEdits).
cd "${0:A:h}/.." || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$PATH"
DATE="$1"; RANK="$2"; ANSWER="$3"; MODE="${4:-finalize}"
if [[ -z "$DATE" || -z "$RANK" || -z "$ANSWER" ]]; then
  echo 'usage: npm run finalize -- <date> <rank> "<answer>" [revise]'; exit 2
fi
# These two go into file names and a prompt: nothing but a date and a number.
[[ "$DATE" =~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' && "$RANK" =~ '^[0-9]$' ]] || { echo "bad date or rank"; exit 2; }
[ -f "state/ideas/$DATE.json" ] || { echo "no state/ideas/$DATE.json"; exit 1; }
FINAL="drafts/$DATE-$RANK-final.md"
if [[ "$MODE" == "visual" ]]; then
  # Jan wants the image changed: $ANSWER says how. Claude edits the spec,
  # revise-visual.mjs checks it and draws the PNG again (see below).
  node scripts/revise-visual.mjs prepare "$DATE" "$RANK" || exit 1
  PROMPT="$(cat prompts/visual.md)"
elif [[ "$MODE" == "revise" ]]; then
  # A second pass on an existing final draft: $ANSWER is Jan's feedback on it.
  [ -f "$FINAL" ] || { echo "no $FINAL to revise"; exit 1; }
  cp "$FINAL" "drafts/$DATE-$RANK-final.prev.md"
  PROMPT="$(cat prompts/revise.md)"
else
  # A rerun must not pass off the earlier final as the new one.
  [ -f "$FINAL" ] && mv "$FINAL" "drafts/$DATE-$RANK-final.prev.md"
  PROMPT="$(cat prompts/finalize.md)"
fi
PROMPT="${PROMPT//\{\{DATE\}\}/$DATE}"
PROMPT="${PROMPT//\{\{RANK\}\}/$RANK}"
PROMPT="${PROMPT//\{\{ANSWER\}\}/$ANSWER}"
[ -f .env.local ] && chmod 600 .env.local
PROMPT_FILE="$(mktemp -t social-prompt)"
print -r -- "$PROMPT" > "$PROMPT_FILE"
node scripts/run-claude.mjs "$PROMPT_FILE" \
  ${SOCIAL_CLAUDE_MODEL:+--model "$SOCIAL_CLAUDE_MODEL"} \
  --allowedTools "Read(./config/**)" "Read(./state/**)" "Read(./drafts/**)" "Glob" \
                 "Write(./drafts/**)" "Edit(./drafts/**)" "Edit(./config/style.md)" \
  --disallowedTools "Read(./.env*)" "Read(~/llm-stack/**)" \
                    "Read(~/Developer/**)" "Read(~/.ssh/**)" "Bash" \
  --permission-mode dontAsk
crc=$?; rm -f "$PROMPT_FILE"
if (( crc != 0 )); then
  # A half-edited visual spec must not be taken for the current one next time.
  [[ "$MODE" == "visual" && -f "drafts/$DATE-$RANK-visual.prev.json" ]] && cp "drafts/$DATE-$RANK-visual.prev.json" "drafts/$DATE-$RANK-visual.json"
  echo "finalize failed (exit $crc)"; exit $crc
fi
if [[ "$MODE" == "visual" ]]; then
  node scripts/revise-visual.mjs apply "$DATE" "$RANK" "$ANSWER"
  exit $?
fi
[ -s "$FINAL" ] || { echo "Claude finished but wrote no $FINAL"; exit 1; }
VAULT="$(node -e 'import("./lib/env.mjs").then(m=>console.log(m.loadEnv().VAULT_STAGING_DIR||""))')"
if [[ -n "$VAULT" ]]; then
  mkdir -p "$VAULT" && cp "$FINAL" "$VAULT/LinkedIn Post $DATE-$RANK FINAL.md"
fi
