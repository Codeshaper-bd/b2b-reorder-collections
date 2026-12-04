#!/usr/bin/env bash
set -euo pipefail
cd /workspaces/b2b-reorder-collections
expected='postgresql://b2b_dev:local_dev_only@postgres:5432/b2b_dev'
if [[ "${DATABASE_URL:-}" != "$expected" ]]; then
  echo 'Refusing bootstrap: unexpected database URL' >&2
  exit 1
fi
npm ci --ignore-scripts
npm install --global --ignore-scripts @shopify/cli@5.2.1
shopify version
npm run setup
NODE_OPTIONS=--experimental-strip-types npm test
echo 'Development environment prepared. No Shopify app linked or started.'
