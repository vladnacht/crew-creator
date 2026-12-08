---
description: Create a multi-agent crew plugin from a short interview (crew-creator).
---

Run crew-creator yourself, in this conversation: do not launch it as a subagent, the interview has to ask the user questions. Read `${CLAUDE_PLUGIN_ROOT}/agents/crew-creator.md`; if that path does not resolve, find the crew-creator folder with this loop and read `$CREW_CREATOR_HOME/agents/crew-creator.md`:

```bash
CFG="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"   # Claude Code configuration folder
for c in "${CLAUDE_PLUGIN_ROOT}" "${CREW_CREATOR_HOME}" \
  "$(dirname "$(dirname "$(readlink -f "$CFG/agents/crew-creator.md" 2>/dev/null)")")" \
  "$(dirname "$(dirname "$(readlink -f .claude/agents/crew-creator.md 2>/dev/null)")")" \
  "$(find "$CFG/plugins/cache/crew-creator/crew-creator" -mindepth 1 -maxdepth 1 -type d 2>/dev/null | sort -V | tail -1)" \
  "$CFG/skills/crew-creator" "$HOME/crew-creator"; do
  [ -n "$c" ] && [ -f "$c/scripts/generate.mjs" ] && { echo "CREW_CREATOR_HOME=$c"; break; }
done
```

Then follow that file step by step from Step 0, with the user's request: $ARGUMENTS
