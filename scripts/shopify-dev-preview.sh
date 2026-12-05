#!/bin/sh
set -eu

if [ "${1:-}" = "web" ]; then
  if [ "${B2B_DEV_SHOPIFY_TUNNEL:-}" = "1" ]; then
    export CODESPACES=true
  fi
  exec npm exec react-router dev
fi

if [ "${CODESPACES:-}" != "true" ]; then
  echo "Run this command in the project Codespace." >&2
  exit 1
fi

exec env -u CODESPACES -u CODESPACE_NAME -u GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN \
  B2B_DEV_SHOPIFY_TUNNEL=1 shopify app dev --store codeshaper-b2b-dev.myshopify.com \
  --skip-dependencies-installation "$@"
