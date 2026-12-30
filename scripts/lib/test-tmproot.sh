# shellcheck shell=bash
# Sourced by the shell test scripts, never run. Gives a script one throwaway
# directory in $TMPROOT and removes it on exit:
#
#   . "<repo>/scripts/lib/test-tmproot.sh" || exit 1
#   make_tmproot
#
# Call it from the script itself, not in $( ): it exits the script on failure.
#
# Why it exists: `TMPROOT=$(mktemp -d); TMPROOT=$(cd "$TMPROOT" && pwd)` turns a
# failed mktemp into the current checkout, because `cd ""` succeeds and stays
# put. On 2026-12-28 the EXIT trap then deleted a worktree. So the trap is set
# only after the directory is proven to be new, empty and outside any checkout.

_tmproot_die() { printf '%s: %s. Nothing was run.\n' "$0" "$1" >&2; exit 1; }

_tmproot_owned=""
_tmproot_cleanup() {
  [ -n "$_tmproot_owned" ] || return 0
  cd / && rm -rf -- "$_tmproot_owned"
}

make_tmproot() {
  local made dir up vars
  # The template makes macOS honour $TMPDIR; a bare `mktemp -d` ignores it,
  # which is why it is refused inside the Claude Code sandbox.
  made=$(mktemp -d "${TMPDIR:-/tmp}/test-tmproot.XXXXXX") || _tmproot_die "mktemp failed"
  [ -n "$made" ] && [ -d "$made" ] || _tmproot_die "mktemp gave no directory"
  # Physical path: on macOS /var is a symlink, and git prints resolved paths.
  dir=$(cd "$made" >/dev/null && pwd -P) || _tmproot_die "cannot enter $made"
  [ -n "$dir" ] && [ "$dir" != / ] || _tmproot_die "cannot resolve $made"
  [ -z "$(ls -A "$dir")" ] || _tmproot_die "$dir is not empty"
  up=$dir
  while :; do
    [ ! -e "$up/.git" ] || _tmproot_die "$dir is inside the git checkout $up"
    [ "$up" != / ] || break
    up=$(dirname "$up")
  done

  # GIT_DIR and friends are set when a script runs from a git hook. They beat
  # both `cd` and `git -C`, so every fixture command would hit the real repo.
  vars=$(git rev-parse --local-env-vars) || _tmproot_die "git is not available"
  # shellcheck disable=SC2086 # a list of names, split on purpose
  unset $vars

  TMPROOT=$dir
  _tmproot_owned=$dir
  trap _tmproot_cleanup EXIT
}
