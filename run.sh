#!/usr/bin/env bash

# =============================================================================
# Run Script — starts Lector api and web dev servers concurrently with
# color-coded prefixed logs, optional Biome lint/format passes, and graceful
# shutdown on Ctrl+C.
# =============================================================================

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# ---------------------------------------------------------------------------
# Colors (cycle: blue, green, cyan, magenta, yellow, red)
# ---------------------------------------------------------------------------
COLORS=(
    $'\033[0;34m'  # blue
    $'\033[0;32m'  # green
    $'\033[0;36m'  # cyan
    $'\033[0;35m'  # magenta
    $'\033[0;33m'  # yellow
    $'\033[0;31m'  # red
)
RED=$'\033[0;31m'
YELLOW=$'\033[0;33m'
NC=$'\033[0m'

# ---------------------------------------------------------------------------
# Server Configuration (parallel indexed arrays)
# ---------------------------------------------------------------------------
LABELS=("api" "web")
DIRS=("${SCRIPT_DIR}/apps/api" "${SCRIPT_DIR}/apps/web")
CMDS=("pnpm run dev" "pnpm run dev")
PKG_MANAGER="pnpm"

PIDS=()
LINT=0
PRETTIFY=0
CLEANING_UP=0
INTERRUPTED=0

# ---------------------------------------------------------------------------
# Argument Parsing
# ---------------------------------------------------------------------------
usage() {
    echo "Usage: $0 [options]"
    echo "Options:"
    echo "  -l, --lint       Run root linting (${PKG_MANAGER} run lint) before starting"
    echo "  -p, --prettify   Run root formatting (${PKG_MANAGER} run format) before starting"
    echo "  -h, --help       Show this help message"
    exit 0
}

parse_args() {
    while [[ "$#" -gt 0 ]]; do
        case "$1" in
            -l|--lint)     LINT=1 ;;
            -p|--prettify) PRETTIFY=1 ;;
            -h|--help)     usage ;;
            *)
                echo -e "${RED}Unknown parameter: $1${NC}"
                echo "Use -h or --help for usage."
                exit 1
                ;;
        esac
        shift
    done
}

# ---------------------------------------------------------------------------
# Helper — run a command in a directory, prefixing every output line
# ---------------------------------------------------------------------------
run_with_prefix() {
    local prefix="$1"
    local dir="$2"
    local cmd="$3"

    if [[ ! -d "$dir" ]]; then
        echo -e "${RED}Directory '${dir}' not found!${NC}"
        return 1
    fi

    (
        cd "$dir"
        FORCE_COLOR=1 eval "$cmd" 2>&1 | while IFS= read -r line || [[ -n "$line" ]]; do
            printf "%s %s\n" "$prefix" "$line"
        done
        exit "${PIPESTATUS[0]}"
    )
}

# ---------------------------------------------------------------------------
# Pre-run Lint & Format (root Biome configuration)
# ---------------------------------------------------------------------------
run_lint() {
    echo -e "${YELLOW}==> Starting linting (${PKG_MANAGER} run lint)...${NC}"
    (
        cd "$SCRIPT_DIR"
        "$PKG_MANAGER" run lint
    )
    echo -e "${YELLOW}==> Linting completed.${NC}\n"
}

run_prettify() {
    echo -e "${YELLOW}==> Starting formatting (${PKG_MANAGER} run format)...${NC}"
    (
        cd "$SCRIPT_DIR"
        "$PKG_MANAGER" run format
    )
    echo -e "${YELLOW}==> Formatting completed.${NC}\n"
}

# ---------------------------------------------------------------------------
# Process Tree Cleanup
# ---------------------------------------------------------------------------
kill_tree() {
    local pid="$1"
    local child
    for child in $(pgrep -P "$pid" 2>/dev/null || true); do
        kill_tree "$child"
    done
    kill -TERM "$pid" 2>/dev/null || true
}

cleanup() {
    local exit_code="${1:-0}"
    if [[ $CLEANING_UP -eq 1 ]]; then
        return
    fi
    CLEANING_UP=1

    trap - SIGINT SIGTERM EXIT
    echo -e "\n${YELLOW}==> Shutting down servers...${NC}"
    for pid in "${PIDS[@]}"; do
        kill_tree "$pid"
    done
    for pid in "${PIDS[@]}"; do
        wait "$pid" 2>/dev/null || true
    done
    echo -e "${YELLOW}==> All servers stopped.${NC}"

    if [[ $INTERRUPTED -eq 1 ]]; then
        exit 0
    fi
    exit "$exit_code"
}

on_interrupt() {
    INTERRUPTED=1
    cleanup 0
}

# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
parse_args "$@"

for dir in "${DIRS[@]}"; do
    if [[ ! -d "$dir" ]]; then
        echo -e "${RED}Required directory '${dir}' not found!${NC}"
        exit 1
    fi
done

[[ $PRETTIFY -eq 1 ]] && run_prettify
[[ $LINT -eq 1 ]] && run_lint

set +e
trap on_interrupt SIGINT SIGTERM
trap 'cleanup $?' EXIT

echo -e "${YELLOW}==> Starting ${#LABELS[@]} servers concurrently...${NC}"
echo -e "${YELLOW}Press Ctrl+C to stop all servers${NC}\n"

for i in "${!LABELS[@]}"; do
    color="${COLORS[$((i % ${#COLORS[@]}))]}"
    prefix="${color}[${LABELS[$i]}]${NC}"
    run_with_prefix "$prefix" "${DIRS[$i]}" "${CMDS[$i]}" &
    PIDS+=($!)
done

# Wait for the first server to exit; if one crashes or stops, shut down the rest
wait -n
FIRST_EXIT=$?
cleanup "$FIRST_EXIT"
