#!/bin/zsh
# Turn Jan's 1-2 sentence answer into the final draft for one idea.
#   npm run finalize -- 2026-12-05 1 "Die meisten Häuser fragen nach …"
# Writes drafts/<date>-<rank>-final.md (and copies it to the vault staging
# folder). Runs on the Claude subscription, like the daily step, and with the
# same lock: dontAsk, only its own files (see daily.sh for why not acceptEdits).
cd "${0:A:h}/.." || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$PATH"
DATE="$1"; RANK="$2"; ANSWER="$3"
if [[ -z "$DATE" || -z "$RANK" || -z "$ANSWER" ]]; then
  echo 'usage: npm run finalize -- <date> <rank> "<answer>"'; exit 2
fi
[ -f "state/ideas/$DATE.json" ] || { echo "no state/ideas/$DATE.json"; exit 1; }
PROMPT="$(cat prompts/finalize.md)"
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
(( crc != 0 )) && { echo "finalize failed (exit $crc)"; exit 1; }
VAULT="$(node -e 'import("./lib/env.mjs").then(m=>console.log(m.loadEnv().VAULT_STAGING_DIR||""))')"
if [[ -n "$VAULT" && -f "drafts/$DATE-$RANK-final.md" ]]; then
  mkdir -p "$VAULT" && cp "drafts/$DATE-$RANK-final.md" "$VAULT/LinkedIn Post $DATE-$RANK FINAL.md"
fi
