#!/usr/bin/env bash
set -euo pipefail

VENV=~/dymo/venv
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../python" && pwd)"

exec "$VENV/bin/python" "$DIR/print_text.py" "$@"