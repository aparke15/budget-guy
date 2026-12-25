#!/bin/sh
# Whether a pull request changes nothing outside the paths given (git pathspecs):
#
#   sh scripts/only-changes.sh docs '*.md'
#
# For CI, to leave out a check that those paths can't affect. When in doubt the answer is no, so the
# check runs: outside a pull request, or when the commit it's compared with isn't there. CI checks out
# a merge of the pull request, whose first parent is the branch it goes into; that takes a
# `fetch-depth` of 2.
[ "$GITHUB_EVENT_NAME" = pull_request ] || exit 1
for path do
  shift
  set -- "$@" ":(exclude)$path"
done
# Without --no-renames, a file moved out of the app would only count where it went.
changed=$(git diff --name-only --no-renames HEAD^1 HEAD -- . "$@") || exit 1
[ -z "$changed" ]
