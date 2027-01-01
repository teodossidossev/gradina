#!/usr/bin/env bash
# Installs the commit of this checkout as a user service of systemd, or updates it. When the new
# release does not come up, the one before runs again and the script ends with 1.
set -euo pipefail

readonly SERVICE=gradina.service
readonly RELEASES="$HOME/.local/lib/gradina"
readonly CURRENT="$RELEASES/current"
readonly UNFINISHED="$RELEASES/unfinished"
readonly ENV_FILE="$HOME/.config/gradina/env"
readonly UNIT="$HOME/.config/systemd/user/$SERVICE"
readonly RELEASES_KEPT=3
readonly SECONDS_TO_ANSWER=20

say() { printf '%s\n' "$*"; }

fail() {
  printf 'install.sh: %s\n' "$*" >&2
  exit 1
}

# Shows what a command prints only when it fails.
quietly() {
  local output
  output=$("$@" 2>&1 </dev/null) || {
    printf '%s\n' "$output" >&2
    fail "this failed: $*"
  }
}

# The port, the data folder and the folder of the copies, one on each line, as the service will read
# them: from its file alone, because it does not see the variables of this shell, and the unit sets
# what the file leaves out.
read_settings() {
  "$node" --input-type=module --eval '
    import { existsSync, readFileSync } from "node:fs";
    import { resolve } from "node:path";
    import { pathToFileURL } from "node:url";
    import { parseEnv } from "node:util";
    const [file] = process.argv.slice(1);
    const { readSettings } = await import(pathToFileURL(resolve("server/settings.ts")));
    try {
      const text = existsSync(file) ? readFileSync(file, "utf8") : "";
      // systemd and Node read a comment behind a value, a backslash and `export` differently, and
      // the unit would then allow another folder than the one the site uses.
      const plain = /^\s*\w+=("[^"\\]*"|\x27[^\x27\\]*\x27|[^"\x27\\#]*)\s*$/;
      const unclear = text
        .split("\n")
        .filter((line) => !/^\s*[#;]/.test(line) && /GRADINA_(PORT|DATA|COPIES)\b/.test(line))
        .find((line) => !plain.test(line));
      if (unclear !== undefined) {
        throw new Error(`Only NAME=value or NAME="value" can stand on this line: ${unclear}`);
      }
      const { port, data, copies } = readSettings(parseEnv(text));
      console.log([port, data, copies].join("\n"));
    } catch (error) {
      console.error(error.message);
      process.exit(1);
    }
  ' "$ENV_FILE"
}

# A path as the unit has to write it.
in_unit() {
  case $1 in
    *[\"\\]* | *$'\n'*) fail "a path with a quote, a backslash or a line end cannot be used: $1" ;;
  esac
  printf '%s' "${1//%/%%}"
}

# With `cat`, because $(<file) gives no error when the reading itself fails, and with `return`,
# because a function in $( ) goes on after a failed step.
fill_unit() {
  local text
  text=$(cat -- deploy/gradina.service) || return 1
  text=${text//@NODE@/"$unit_node"}
  text=${text//@CURRENT@/"$unit_current"}
  text=${text//@ENV_FILE@/"$unit_env_file"}
  text=${text//@PORT@/"$port"}
  text=${text//@DATA@/"$unit_data"}
  text=${text//@COPIES@/"$unit_copies"}
  text=${text//@COMMIT@/"$commit"}
  printf '%s\n' "$text"
}

# The installation empties and removes folders. The garden and its copies must not be in one of them,
# nor around the releases, also when a link leads there.
refuse_overlap() {
  local path own real_path real_own
  for path in "$data" "$data/garden.sqlite" "$copies"; do
    real_path=$(realpath -m -- "$path")
    for own in "$RELEASES" "$PWD/node_modules" "$PWD/dist" "$PWD/.angular"; do
      real_own=$(realpath -m -- "$own")
      if [[ $real_path/ == "$real_own"/* || $real_own/ == "${real_path%/}"/* ]]; then
        fail "$path cannot be used, because the installation removes files in $own"
      fi
    done
  done
}

# With PrivateTmp the service has a /tmp and a /var/tmp of its own, which are gone when it stops: a
# copy there would count as made and be lost. The links are followed one by one, because the service
# also loses a way that only passes through /tmp, and `realpath` tells just where a way ends.
refuse_private_tmp() {
  local path tmp var_tmp here rest part target links
  tmp=$(realpath -m -- /tmp)
  var_tmp=$(realpath -m -- /var/tmp)
  for path in "$data" "$data/garden.sqlite" "$copies"; do
    here=''
    rest=$path
    links=0
    while [[ -n $rest ]]; do
      part=${rest%%/*}
      rest=${rest#"$part"}
      rest=${rest#/}
      if [[ -z $part || $part == . ]]; then
        continue
      elif [[ $part == .. ]]; then
        here=${here%/*}
      elif target=$(readlink -- "$here/$part"); then
        ((++links <= 40)) || fail "$path cannot be used, because its links lead in a circle"
        [[ $target != /* ]] || here=''
        rest=$target/$rest
      else
        here+=/$part
      fi
      if [[ $here/ == "$tmp"/* || $here/ == "$var_tmp"/* ]]; then
        fail "$path cannot be used, because it leads into $here, and the service has a /tmp and a" \
          '/var/tmp of its own that are lost when it stops'
      fi
    done
  done
}

# In one step, so that there is a whole release behind the link at every moment. The steps are tied
# with &&, because nothing else ends a function whose result is asked for.
point_current_to() {
  [[ $(readlink -- "$CURRENT") != "$1" ]] || return 0
  ln -sfT -- "$1" "$CURRENT.new" && mv -fT -- "$CURRENT.new" "$CURRENT"
}

write_unit() {
  [[ ! -f $UNIT || $(<"$UNIT") != "$1" ]] || return 0
  printf '%s\n' "$1" >"$UNIT.new" && mv -fT -- "$UNIT.new" "$UNIT"
}

# Waits until the site answers with the new commit. `performance.now()` counts from the start of
# this process, so no part of the wait is outside the limit. Not with `fetch`, which refuses some
# ports that the site can listen on, such as 6000.
answers_with_commit() {
  "$node" --input-type=module --eval '
    import { get } from "node:http";
    import { json } from "node:stream/consumers";
    import { setTimeout as pause } from "node:timers/promises";
    const [url, commit, seconds] = process.argv.slice(1);
    const left = () => seconds * 1000 - performance.now();
    const ask = (signal) =>
      new Promise((resolve, reject) => {
        // Without the shared agent, which may go through a proxy that this shell names.
        get(url, { agent: false, signal }, resolve).on("error", reject);
      });
    while (left() > 0) {
      try {
        const response = await ask(AbortSignal.timeout(Math.ceil(Math.min(2000, left()))));
        const health = await json(response);
        if (response.statusCode === 200 && health.commit === commit && left() > 0) {
          process.exit(0);
        }
      } catch {
        // It does not answer yet.
      }
      await pause(Math.max(0, Math.min(500, left())));
    }
    process.exit(1);
  ' "http://127.0.0.1:$port/api/health" "$commit" "$SECONDS_TO_ANSWER"
}

# One step of going back: says what it was when it fails.
attempt() {
  local what=$1
  shift
  "$@" || {
    printf 'install.sh: this failed: %s\n' "$what" >&2
    went_back=''
    return 1
  }
}

# Runs at every end between the switch and the first right answer, also after Ctrl+C.
go_back() {
  trap - EXIT
  # PIPE, because the reader of the output may be gone: Ctrl+C ends the `tee` behind the script too.
  trap '' HUP INT PIPE TERM
  # A step that fails must not end the script here, so `attempt` watches each of them.
  set +e
  went_back=yes
  say "The release $commit did not come up. The end of its log:"
  journalctl --user --unit "$SERVICE" --lines 20 --no-pager
  if [[ -n $release_before ]]; then
    say "Going back to the release $release_before"
    # Without the link the rest would only start the new release again.
    if attempt "leading $CURRENT back to $release_before" point_current_to "$release_before"; then
      attempt "putting back $UNIT" write_unit "$unit_before"
      attempt 'reading the unit again' systemctl --user daemon-reload
      attempt 'restarting the service' systemctl --user restart "$SERVICE"
    fi
  else
    say 'There is no release before it, so the service is switched off'
    attempt 'switching off the service' systemctl --user disable --now "$SERVICE"
    attempt "removing $CURRENT and $UNIT" rm -f -- "$CURRENT" "$UNIT"
    attempt 'reading the units again' systemctl --user daemon-reload
  fi
  # So that it takes no place among the releases that stay, and the next try builds it anew.
  if [[ -n $is_new && ! $CURRENT -ef $RELEASES/$commit ]]; then
    attempt "removing $RELEASES/$commit" rm -rf -- "${RELEASES:?}/$commit"
  fi
  [[ -n $went_back ]] ||
    fail "going back did not succeed whole. $CURRENT leads to: $(readlink -- "$CURRENT")"
  exit 1
}

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."

[[ $(id -u) -ne 0 ]] || fail 'run it as the user who will own the garden, not as root'
for tool in git npm node systemctl journalctl loginctl; do
  command -v "$tool" >/dev/null || fail "$tool is missing"
done
# The real file, because a version manager may give each shell a path of its own.
node=$(node --print 'process.execPath')
"$node" --eval 'process.exit(parseInt(process.versions.node) >= 24 ? 0 : 1)' ||
  fail 'Node.js 24 or newer is needed'
systemctl --user show-environment >/dev/null || fail 'systemd does not run for this user'

changes=$(git status --porcelain)
[[ -z $changes ]] || fail 'the checkout has changes that are not committed'
commit=$(git rev-parse --verify HEAD)

settings=$(read_settings) || fail "$ENV_FILE has to be put right"
{
  IFS= read -r port
  IFS= read -r data
  IFS= read -r copies
} <<<"$settings"
unit_node=$(in_unit "$node")
unit_current=$(in_unit "$CURRENT")
unit_env_file=$(in_unit "$ENV_FILE")
unit_data=$(in_unit "$data")
unit_copies=$(in_unit "$copies")
refuse_private_tmp
refuse_overlap
# Before the first change, so that a template that cannot be used leaves everything as it is.
unit=$(fill_unit) || fail 'deploy/gradina.service cannot be read'
[[ -n $unit ]] || fail 'deploy/gradina.service is empty'

# Going back needs the link, the release behind it and the unit. Without one of them a failed update
# would leave a site that runs switched off, so that is refused and not taken for a first
# installation.
release_before=''
unit_before=''
if [[ -L $CURRENT || -e $UNIT ]]; then
  way_out="Put it back. Or remove $CURRENT and $UNIT to install as if for the first time: when that"
  way_out+=' fails, the site stays switched off'
  release_before=$(readlink -- "$CURRENT") && [[ -d $CURRENT ]] ||
    fail "$CURRENT leads to no release, so a failed update could not be undone. $way_out"
  unit_before=$(cat -- "$UNIT") && [[ -n $unit_before ]] ||
    fail "$UNIT is missing, empty or cannot be read, so a failed update could not be undone. $way_out"
fi

user=$(id -un)
if [[ $(loginctl show-user "$user" --property=Linger --value 2>/dev/null) != yes ]]; then
  say 'Letting the services of this user start with the computer'
  loginctl enable-linger "$user" ||
    fail "that needs more rights: run \"sudo loginctl enable-linger $user\" and then this again"
fi

# The folders of the garden only when they are missing: the unit cannot open one that is not there.
mkdir -p -m 700 -- "$data" "$copies"
mkdir -p -- "$RELEASES" "$(dirname -- "$UNIT")"
is_new=''
if [[ -d $RELEASES/$commit ]]; then
  say "The release $commit is there already"
else
  say 'Installing the packages for the build'
  quietly npm ci --include=dev --no-audit --no-fund
  say 'Building the site'
  quietly npm run build
  say "Putting the release into $RELEASES/$commit"
  rm -rf -- "$UNFINISHED"
  mkdir -- "$UNFINISHED"
  # From the commit and not from the folder, where files that Git ignores may lie.
  git archive "$commit" server shared samples package.json package-lock.json |
    tar -x -C "$UNFINISHED"
  mkdir -- "$UNFINISHED/dist"
  cp -R -- dist/web "$UNFINISHED/dist/web"
  say 'Installing the packages of the server'
  quietly npm ci --prefix "$UNFINISHED" --omit=dev --no-audit --no-fund
  mv -T -- "$UNFINISHED" "$RELEASES/$commit"
  is_new=yes
fi

say 'Switching to the release and starting it'
trap go_back EXIT
write_unit "$unit"
point_current_to "$commit"
systemctl --user daemon-reload
systemctl --user --quiet enable "$SERVICE"
systemctl --user restart "$SERVICE"
answers_with_commit
trap - EXIT
say "The site answers at http://127.0.0.1:$port"

# The other releases with the time of their last installation, the newest first. With -H, because
# their folder may be a link to another disk, and `find` would not look behind it.
others=$(
  LC_ALL=C find -H "$RELEASES" -mindepth 1 -maxdepth 1 -type d -regextype posix-extended \
    -regex '.*/[0-9a-f]{40,64}' ! -name "$commit" -printf '%T@ %f\n' | LC_ALL=C sort -rn
)
# When the clock was set back, the times of the others may lie ahead. This one still has to be the
# newest, or the next update would remove it as the oldest.
now=$(date +%s)
newest_other=${others%%.*}
if [[ -n $newest_other ]] && ((newest_other >= now)); then
  now=$((newest_other + 1))
fi
touch -d "@$now" -- "$RELEASES/$commit"

# This release is one of those that stay.
old_releases=$(tail -n "+$RELEASES_KEPT" <<<"$others" | cut -d ' ' -f 2)
for release in $old_releases; do
  say "Removing the old release $release"
  rm -rf -- "${RELEASES:?}/$release"
done
