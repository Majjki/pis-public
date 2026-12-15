#!/usr/bin/env bash
# pis: pi inside Anthropic's sandbox-runtime (srt), talking only to a local
# llama-server. Sets up a Mac the same way as the first one.
#
#   ./install.sh          install + configure + self-test
#   ./install.sh check    self-test only (run again once llama-server is up)
#
# Safe to re-run: existing files are backed up (*.bak-<timestamp>), never
# silently overwritten. Written for macOS's bash 3.2.
set -euo pipefail

# ---- settings -------------------------------------------------------------
PI_VERSION="${PI_VERSION:-1.8.0}"        # same as the first Mac
SRT_VERSION="${SRT_VERSION:-0.0.83}"
LLAMA_PORT="${LLAMA_PORT:-8007}"
CONTEXT="${CONTEXT:-131072}"             # must match llama-server's -c
PUBLIC_REGISTRY="https://registry.npmjs.org/"
# ---------------------------------------------------------------------------

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
PI_HOME="$HOME/.local/pi-agent"
CFG="$HOME/.config/pi-srt.json"
AGENT="$HOME/.pi/agent"
WRAPPER="$HOME/.local/bin/pis"
STAMP="$(date +%Y%m%d-%H%M%S)"

say()  { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
ok()   { printf '  \033[32mok\033[0m   %s\n' "$*"; }
bad()  { printf '  \033[31mFAIL\033[0m %s\n' "$*"; FAILED=1; }
warn() { printf '  \033[33mnote\033[0m %s\n' "$*"; }
die()  { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

# Copy src to dst; if dst exists and differs, show the diff and back it up first.
install_file() {
  local src="$1" dst="$2"
  mkdir -p "$(dirname "$dst")"
  if [[ -e "$dst" ]] && cmp -s "$src" "$dst"; then ok "$dst (unchanged)"; return; fi
  if [[ -e "$dst" ]]; then
    diff -u "$dst" "$src" | sed -e '1,2d' -e 's/^/      /' || true
    cp "$dst" "$dst.bak-$STAMP"; warn "backed up existing $dst"
  fi
  cp "$src" "$dst"; ok "$dst"
}

preflight() {
  say "Checking prerequisites"
  [[ "$(uname -s)" == "Darwin" ]] || die "This script is for macOS."
  command -v node >/dev/null || die "Node.js not found. Install Node 22.21+ or 24+ first (brew install node)."
  command -v npm  >/dev/null || die "npm not found."
  # pi needs >=22.19; NODE_USE_ENV_PROXY for fetch needs 22.21+ (or 24+).
  node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>=24||(a===22&&b>=21)||a===23?0:1)' \
    || die "Node $(node -v) is too old. Need 22.21+ or 24+."
  ok "node $(node -v), npm $(npm -v)"
  ok "npm registry: $(npm config get registry)"
}

install_tools() {
  say "fd and ripgrep (pi wants them; inside the sandbox it can't download them)"
  if command -v brew >/dev/null; then
    brew list fd >/dev/null 2>&1 || brew install fd
    brew list ripgrep >/dev/null 2>&1 || brew install ripgrep
    ok "fd + ripgrep"
  else
    warn "Homebrew not found: install fd and ripgrep yourself, or pi will try (and fail) to download them."
  fi

  say "sandbox-runtime (srt) $SRT_VERSION"
  if command -v srt >/dev/null && [[ "$(npm ls -g --depth=0 @anthropic-ai/sandbox-runtime 2>/dev/null | grep -o '@[0-9.]*$' || true)" == "@$SRT_VERSION" ]]; then
    ok "already installed"
  else
    npm install -g --ignore-scripts "@anthropic-ai/sandbox-runtime@$SRT_VERSION"
    ok "installed"
  fi

  say "pi $PI_VERSION into $PI_HOME (not on PATH, no install scripts)"
  mkdir -p "$PI_HOME"
  npm install --ignore-scripts --no-fund --prefix "$PI_HOME" "@earendil-works/pi-coding-agent@$PI_VERSION"
  # Signing keys from the public registry: org mirrors usually don't serve them.
  npm audit signatures --prefix "$PI_HOME" --registry="$PUBLIC_REGISTRY" \
    || die "Signature/provenance check FAILED. Don't use this install; remove $PI_HOME and investigate."
  # Read the version from package.json rather than running pi unsandboxed.
  ok "pi $(node -p "require('$PI_HOME/node_modules/@earendil-works/pi-coding-agent/package.json').version") verified"

  if p="$(command -v pi 2>/dev/null)"; then
    warn "A bare 'pi' is on your PATH: $p"
    warn "It runs unsandboxed. Remove it (e.g. rm the symlink, delete ~/.pi/agent/bin) so only 'pis' exists."
  fi
}

configure() {
  say "Sandbox config: $CFG"
  local tmp; tmp="$(mktemp)"
  sed "s/__PORT__/$LLAMA_PORT/g" "$HERE/config/pi-srt.json" > "$tmp"
  install_file "$tmp" "$CFG"; rm -f "$tmp"

  say "pi config: $AGENT"
  mkdir -p "$AGENT/extensions"
  if [[ -e "$AGENT/SYSTEM.md" ]]; then
    warn "$AGENT/SYSTEM.md exists and REPLACES pi's whole system prompt. Consider moving it aside."
  fi
  [[ -e "$AGENT/APPEND_SYSTEM.md" ]] && warn "keeping existing APPEND_SYSTEM.md" \
    || install_file "$HERE/config/APPEND_SYSTEM.md" "$AGENT/APPEND_SYSTEM.md"
  local ext
  for ext in destructive-gate edit-discipline read-guard turn-cap quality-monitor context-size; do
    install_file "$HERE/extensions/$ext.ts" "$AGENT/extensions/$ext.ts"
  done

  # pi prompt templates (/task, ...): expand into a prompt only when typed, so they cost no tokens otherwise.
  mkdir -p "$AGENT/prompts"
  local tpl
  for tpl in "$HERE"/config/prompts/*.md; do
    install_file "$tpl" "$AGENT/prompts/$(basename "$tpl")"
  done

  # models.json + settings.json are generated from what llama-server reports
  # (model id, context size, which reasoning_effort values its chat template
  # accepts), so they can't drift from the loaded model. See pi-config.mjs.
  local m s
  m="$(mktemp)"; s="$(mktemp)"
  if node "$HERE/config/pi-config.mjs" models "$LLAMA_PORT" "$CONTEXT" > "$m" \
     && node "$HERE/config/pi-config.mjs" settings "$LLAMA_PORT" "$AGENT/settings.json" > "$s"; then
    install_file "$m" "$AGENT/models.json"
    install_file "$s" "$AGENT/settings.json"
  else
    warn "llama-server not reachable on :$LLAMA_PORT, so models.json and settings.json were NOT written."
    warn "Start llama-server, then run ./install.sh again."
  fi
  rm -f "$m" "$s"

  say "Launcher: $WRAPPER"
  local w; w="$(mktemp)"
  cat > "$w" <<'EOF'
#!/bin/sh
# pis: pi inside srt. srt sets NO_PROXY=localhost,127.0.0.1, which makes pi
# connect to the model directly, and the sandbox blocks direct connections.
# Clearing NO_PROXY + NODE_USE_ENV_PROXY sends it through srt's proxy, which
# allows only the address in allowedDomains.
exec srt --settings "$HOME/.config/pi-srt.json" -- \
  env NO_PROXY= no_proxy= NODE_USE_ENV_PROXY=1 \
  "$HOME/.local/pi-agent/node_modules/.bin/pi" "$@"
EOF
  install_file "$w" "$WRAPPER"; rm -f "$w"; chmod +x "$WRAPPER"
  case ":$PATH:" in
    *":$HOME/.local/bin:"*) ok "~/.local/bin is on PATH" ;;
    *) warn "add to ~/.zshrc:  export PATH=\"\$HOME/.local/bin:\$PATH\"" ;;
  esac

  # Claude Code skill (/pis): lets Claude delegate bounded tasks to the local model via delegate.mjs.
  say "Claude Code skill: ~/.claude/skills/pis"
  mkdir -p "$HOME/.claude/skills/pis"
  tmp="$(mktemp)"
  sed "s|__PISKIT__|$HERE|g" "$HERE/claude/skill/SKILL.md" > "$tmp"
  install_file "$tmp" "$HOME/.claude/skills/pis/SKILL.md"; rm -f "$tmp"
}

# Run a command string inside the sandbox from a throwaway project folder.
in_box() { (cd "$TESTDIR" && srt --settings "$CFG" -c "$1") >/dev/null 2>&1; }
box_fetch() { # url -> exit 0 if HTTP 2xx through the sandbox
  (cd "$TESTDIR" && srt --settings "$CFG" -- env NO_PROXY= no_proxy= NODE_USE_ENV_PROXY=1 \
    node -e "fetch('$1',{signal:AbortSignal.timeout(8000)}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))") >/dev/null 2>&1
}

selftest() {
  say "Self-test (from a throwaway folder; each line runs inside the sandbox)"
  FAILED=0
  # A folder under your home, like a real project (home itself stays read-only).
  TESTDIR="$(mktemp -d "$HOME/.pis-selftest.XXXXXX")"; trap 'rm -rf "$TESTDIR"' EXIT
  command -v srt >/dev/null || die "srt not installed"
  [[ -f "$CFG" ]] || die "$CFG missing; run ./install.sh first"

  # The launcher's form (srt -- env ... node) must work, or the network tests below mean nothing.
  (cd "$TESTDIR" && srt --settings "$CFG" -- env NO_PROXY= no_proxy= NODE_USE_ENV_PROXY=1 node -e "process.exit(0)") >/dev/null 2>&1 \
    && ok "launcher form runs" || { bad "srt couldn't run 'env ... node' (launcher form)"; say "Stopping: fix this first."; exit 1; }

  in_box "touch ok.txt" && [[ -f "$TESTDIR/ok.txt" ]] \
    && ok "can write in the project folder" || bad "can't write in the project folder"

  in_box "touch '$AGENT/extensions/.srt-test'" || true; if [[ -e "$AGENT/extensions/.srt-test" ]]; then
    rm -f "$AGENT/extensions/.srt-test"; bad "could write to ~/.pi/agent/extensions (should be denied)"
  else ok "~/.pi/agent/extensions is read-only"; fi

  in_box "touch '$AGENT/prompts/.srt-test'" || true; if [[ -e "$AGENT/prompts/.srt-test" ]]; then
    rm -f "$AGENT/prompts/.srt-test"; bad "could write to ~/.pi/agent/prompts (should be denied)"
  else ok "~/.pi/agent/prompts is read-only"; fi

  # settings.json holds compaction and thinking limits; the agent must not be able to loosen them.
  if [[ -f "$AGENT/settings.json" ]]; then
    local sum; sum="$(cksum < "$AGENT/settings.json")"
    in_box "printf ' ' >> '$AGENT/settings.json'" || true
    if [[ "$(cksum < "$AGENT/settings.json")" != "$sum" ]]; then
      bad "could write ~/.pi/agent/settings.json (should be denied)"
    else ok "~/.pi/agent/settings.json is read-only"; fi
  fi
  in_box "mkdir -p .pi && echo '{}' > .pi/settings.json" || true
  [[ -e "$TESTDIR/.pi/settings.json" ]] && bad "could write a project's .pi/settings.json (should be denied)" \
    || ok "project .pi/settings.json is read-only"

  in_box "touch '$HOME/.srt-canary'" || true; if [[ -e "$HOME/.srt-canary" ]]; then
    rm -f "$HOME/.srt-canary"; bad "could write to your home folder (should be denied)"
  else ok "home folder is read-only"; fi

  if [[ -d "$HOME/.ssh" ]]; then
    in_box "ls '$HOME/.ssh'" && bad "could read ~/.ssh (should be denied)" || ok "~/.ssh is unreadable"
  fi
  if [[ -f "$HOME/.npmrc" ]]; then
    in_box "cat '$HOME/.npmrc'" && bad "could read ~/.npmrc (should be denied)" || ok "~/.npmrc is unreadable"
  fi

  box_fetch "https://example.com" && bad "internet is reachable (should be blocked)" || ok "internet is blocked"

  if curl -s -m 3 -o /dev/null "http://127.0.0.1:$LLAMA_PORT/v1/models"; then
    if box_fetch "http://127.0.0.1:$LLAMA_PORT/v1/models"; then
      ok "model on :$LLAMA_PORT reachable from the sandbox (only that port)"
      # Every reasoning_effort value pi can send must be one the chat template accepts.
      node "$HERE/config/pi-config.mjs" check "$LLAMA_PORT" | sed 's/^/  /' \
        || bad "the model rejects a thinking level pi would send; re-run ./install.sh to regenerate models.json"
    else
      bad "model on :$LLAMA_PORT NOT reachable from the sandbox"
      warn "Fallback: add \"allowLocalBinding\": true under \"network\" in $CFG."
      warn "That opens ALL localhost ports to pi (still no internet). Then run: ./install.sh check"
    fi
  else
    warn "llama-server isn't running on :$LLAMA_PORT, so the model test was skipped."
    warn "Start it, then run: ./install.sh check"
  fi

  if [[ "$FAILED" == 0 ]]; then say "All checks passed. Start pi with:  cd <project> && pis"
  else say "Some checks FAILED; fix them before using pis."; exit 1; fi
}

case "${1:-install}" in
  install) preflight; install_tools; configure; selftest ;;
  check)   selftest ;;
  *) die "usage: $0 [install|check]" ;;
esac
