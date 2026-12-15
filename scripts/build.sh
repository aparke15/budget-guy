#!/bin/sh
# Builds dist/, which is what Cloudflare Pages serves.
#
# On Pages that's the new app, on every branch: main is the live site, and the others are previews.
# Anywhere else, CI included, this builds the app it replaced, which stays here until it's clear
# that nobody needs to go back to it.
set -e

if [ "$CF_PAGES" = 1 ]; then
  pnpm --filter @app/budget build
  rm -rf dist
  cp -R apps/budget/dist dist
else
  tsc -b
  vite build
fi
