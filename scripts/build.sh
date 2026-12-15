#!/bin/sh
# Builds dist/, which is what Cloudflare Pages serves.
#
# One Pages project deploys this repo, and it has one build command for every branch. main is the
# live site, so it stays the current app until the rebuild replaces it. On Pages, every other branch
# is a preview of the new app. Anywhere else, CI included, this builds the current app.
set -e

if [ "$CF_PAGES" = 1 ] && [ -n "$CF_PAGES_BRANCH" ] && [ "$CF_PAGES_BRANCH" != main ]; then
  pnpm --filter @app/budget build
  rm -rf dist
  cp -R apps/budget/dist dist
else
  tsc -b
  vite build
fi
