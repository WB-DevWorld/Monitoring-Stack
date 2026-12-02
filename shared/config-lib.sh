# shellcheck shell=sh
# Helpers for the start scripts of the images built here (busybox sh and awk, nothing else needed).
#
# Prometheus, Alertmanager and nginx cannot read environment variables in their own configuration files, but
# Dokploy hands every setting over as an environment variable. Each start script therefore writes the final
# configuration into /tmp (a tmpfs inside the container) from a template kept in this repository, then starts
# the program. Nothing rendered is ever written back to the repository or to a volume.

die() {
  echo "config: $*" >&2
  exit 1
}

# value NAME: print the value of the environment variable NAME (empty when unset).
value() {
  eval "printf '%s' \"\${$1:-}\""
}

# require NAME...: stop the start with a clear message when a setting is missing or empty.
require() {
  for name in "$@"; do
    [ -n "$(value "$name")" ] || die "$name is not set; see .env.example next to compose.yaml"
  done
}

# require_host NAME: the setting must be a plain host name such as ops.example.com (no scheme, path or port).
require_host() {
  require "$1"
  case "$(value "$1")" in
    *[!A-Za-z0-9.-]* | .* | *. ) die "$1 must be a host name such as ops.example.com, without https:// or a path" ;;
  esac
}

# require_secret NAME MIN_LENGTH: the setting must be at least MIN_LENGTH characters long and hold only
# letters, digits, '-' and '_' (what `openssl rand -hex 32` makes); '$', quotes and spaces break the files the
# secrets go into, and Docker Compose would read '$' in a value as the start of another variable.
require_secret() {
  require "$1"
  secret_value=$(value "$1")
  [ "${#secret_value}" -ge "$2" ] || die "$1 must be at least $2 characters long (use: openssl rand -hex 32)"
  case "$secret_value" in
    *[!A-Za-z0-9_-]*) die "$1 may hold only letters, digits, '-' and '_' (use: openssl rand -hex 32)" ;;
  esac
}

# render TEMPLATE OUTPUT: copy TEMPLATE to OUTPUT, replacing ${NAME} with the value of the environment variable
# NAME and ${NAME:-fallback} with the fallback when NAME is empty. A ${NAME} without fallback whose variable is
# empty stops the start. Prometheus's {{ $labels }} and nginx's $variables are left alone (no braces after $).
render() {
  awk '
    {
      line = $0
      out = ""
      while (match(line, /\$\{[A-Za-z_][A-Za-z0-9_]*(:-[^}]*)?\}/)) {
        token = substr(line, RSTART + 2, RLENGTH - 3)
        name = token
        fallback = ""
        has_fallback = 0
        cut = index(token, ":-")
        if (cut > 0) {
          name = substr(token, 1, cut - 1)
          fallback = substr(token, cut + 2)
          has_fallback = 1
        }
        replacement = (name in ENVIRON) ? ENVIRON[name] : ""
        if (replacement == "") {
          if (has_fallback) {
            replacement = fallback
          } else {
            printf "config: %s needs %s, which is not set; see .env.example next to compose.yaml\n", FILENAME, name > "/dev/stderr"
            failed = 1
          }
        }
        if (index(replacement, "\n") > 0) {
          printf "config: %s must be a single line\n", name > "/dev/stderr"
          failed = 1
        }
        out = out substr(line, 1, RSTART - 1) replacement
        line = substr(line, RSTART + RLENGTH)
      }
      print out line
    }
    END { exit failed ? 1 : 0 }
  ' "$1" > "$2.tmp" || { rm -f "$2.tmp"; die "could not write $2 from $1"; }
  mv "$2.tmp" "$2"
}

# secret_file NAME OUTPUT: write the value of NAME (possibly empty) to OUTPUT, readable by this user only.
secret_file() {
  (umask 077 && value "$1" > "$2")
}

# has_profile NAME: true when NAME is one of the Compose profiles listed in ENABLED_PROFILES (comma-separated,
# copied from COMPOSE_PROFILES by compose.yaml).
has_profile() {
  case ",$(printf '%s' "${ENABLED_PROFILES:-}" | tr -d ' ')," in
    *",$1,"*) return 0 ;;
  esac
  return 1
}
