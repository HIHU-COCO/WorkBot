#!/usr/bin/env bash
set -euo pipefail

# Use the same optical sizes for standard and Retina app icons on every host.
script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec node "$script_dir/generate-workbot-icons.cjs" --mac
