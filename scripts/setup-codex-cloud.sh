#!/usr/bin/env bash
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
node -e 'if (process.versions.node.split(".")[0] !== "24") throw new Error("Select Node.js 24 before setting up Glossa")'

# Includes source aliases, dictionary fixtures and native-plugin permission tests.
git submodule update --init -- packages \
  apps/readest-app/src-tauri/plugins
expected_pnpm=$(node -p 'require("./package.json").packageManager')
if [[ "pnpm@$(pnpm --version)" != "$expected_pnpm" ]]; then
  echo "Install $expected_pnpm from package.json before continuing." >&2
  exit 1
fi

pnpm install --frozen-lockfile
pnpm --filter @readest/readest-app setup-vendors
test -s apps/readest-app/public/vendor/pdfjs/pdf.min.mjs
test -s apps/readest-app/public/vendor/simplecc/simplecc_wasm_bg.wasm
pnpm --filter @readest/readest-app exec playwright install --with-deps chromium
