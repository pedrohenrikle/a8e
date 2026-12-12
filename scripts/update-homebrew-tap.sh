#!/usr/bin/env bash
set -euo pipefail

# Updates pedrohenrikle/homebrew-tap Formula/a8e.rb for a given release tag.
#
# Usage:
#   ./scripts/update-homebrew-tap.sh [tag] [artifacts_dir] [--dry-run]
#
# Examples:
#   ./scripts/update-homebrew-tap.sh                  # auto-detect latest GitHub release
#   ./scripts/update-homebrew-tap.sh v1.3.0           # fetch SHA256SUMS.txt from release v1.3.0
#   ./scripts/update-homebrew-tap.sh v1.3.0 artifacts # CI mode: read directly from local artifacts/
#   ./scripts/update-homebrew-tap.sh v1.3.0 --dry-run # preview Formula/a8e.rb without pushing

REPO="${A8E_REPO:-pedrohenrikle/a8e}"
TAP_REPO="${A8E_TAP_REPO:-pedrohenrikle/homebrew-tap}"
FORMULA_PATH="Formula/a8e.rb"

TAG=""
ARTIFACTS_DIR=""
DRY_RUN=false

for arg in "$@"; do
  case "$arg" in
    --dry-run)
      DRY_RUN=true
      ;;
    -h|--help)
      sed -n '3,12p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      if [ -z "$TAG" ]; then
        TAG="$arg"
      elif [ -z "$ARTIFACTS_DIR" ]; then
        ARTIFACTS_DIR="$arg"
      else
        echo "Unexpected argument: $arg" >&2
        exit 1
      fi
      ;;
  esac
done

# Use HOMEBREW_TAP_TOKEN in CI if configured; locally fall back to logged-in `gh` auth.
GH_TAP_ENV=()
if [ -n "${HOMEBREW_TAP_TOKEN:-}" ]; then
  GH_TAP_ENV=(env "GH_TOKEN=${HOMEBREW_TAP_TOKEN}")
fi

sha256_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    shasum -a 256 "$1" | awk '{print $1}'
  fi
}

base64_oneline() {
  base64 < "$1" | tr -d '\n'
}

if [ -z "$TAG" ]; then
  TAG="$(gh release list --repo "$REPO" --limit 1 --json tagName --jq '.[0].tagName')"
  if [ -z "$TAG" ]; then
    echo "Error: could not determine latest release tag from $REPO." >&2
    exit 1
  fi
  echo "Detected latest release tag: $TAG"
fi

VERSION="${TAG#v}"
SHA_ARM64=""
SHA_LINUX=""

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

extract_from_sums() {
  local sums_file="$1"
  [ -n "$SHA_ARM64" ] || SHA_ARM64="$(awk '$2 == "a8e-macos-arm64" {print $1}' "$sums_file")"
  [ -n "$SHA_LINUX" ] || SHA_LINUX="$(awk '$2 == "a8e-linux-x64" {print $1}' "$sums_file")"
}

extract_from_release_digests() {
  local json
  json="$(gh release view "$TAG" --repo "$REPO" --json assets 2>/dev/null || true)"
  if [ -z "$json" ]; then
    return
  fi
  if [ -z "$SHA_ARM64" ]; then
    SHA_ARM64="$(printf '%s' "$json" | jq -r '.assets[] | select(.name == "a8e-macos-arm64") | .digest // empty' | sed 's/^sha256://')"
  fi
  if [ -z "$SHA_LINUX" ]; then
    SHA_LINUX="$(printf '%s' "$json" | jq -r '.assets[] | select(.name == "a8e-linux-x64") | .digest // empty' | sed 's/^sha256://')"
  fi
}

if [ -n "$ARTIFACTS_DIR" ]; then
  if [ -f "$ARTIFACTS_DIR/a8e-macos-arm64" ]; then
    SHA_ARM64="$(sha256_file "$ARTIFACTS_DIR/a8e-macos-arm64")"
  fi
  if [ -f "$ARTIFACTS_DIR/a8e-linux-x64" ]; then
    SHA_LINUX="$(sha256_file "$ARTIFACTS_DIR/a8e-linux-x64")"
  fi
  if { [ -z "$SHA_ARM64" ] || [ -z "$SHA_LINUX" ]; } && [ -f "$ARTIFACTS_DIR/SHA256SUMS.txt" ]; then
    extract_from_sums "$ARTIFACTS_DIR/SHA256SUMS.txt"
  fi
fi

# Fill any missing checksum (e.g. local run or single-platform CI rebuild) from GitHub Release metadata
if [ -z "$SHA_ARM64" ] || [ -z "$SHA_LINUX" ]; then
  extract_from_release_digests
fi

if [ -z "$SHA_ARM64" ] || [ -z "$SHA_LINUX" ]; then
  echo "Fetching SHA256SUMS.txt from $REPO release $TAG..."
  if gh release download "$TAG" --repo "$REPO" -p "SHA256SUMS.txt" -D "$TMP_DIR" >/dev/null 2>&1; then
    extract_from_sums "$TMP_DIR/SHA256SUMS.txt"
  else
    echo "SHA256SUMS.txt not found on $TAG; downloading binaries to compute checksums..."
    gh release download "$TAG" --repo "$REPO" -p "a8e-macos-arm64" -p "a8e-linux-x64" -D "$TMP_DIR"
    [ -n "$SHA_ARM64" ] || SHA_ARM64="$(sha256_file "$TMP_DIR/a8e-macos-arm64")"
    [ -n "$SHA_LINUX" ] || SHA_LINUX="$(sha256_file "$TMP_DIR/a8e-linux-x64")"
  fi
fi

if [ -z "$SHA_ARM64" ] || [ -z "$SHA_LINUX" ]; then
  echo "Error: missing checksums (arm64='${SHA_ARM64}', linux='${SHA_LINUX}')." >&2
  exit 1
fi

FORMULA_FILE="$TMP_DIR/a8e.rb"
cat <<EOF > "$FORMULA_FILE"
class A8e < Formula
  desc "100% offline, stateless local codebase architecture diagram visualizer"
  homepage "https://github.com/${REPO}"
  version "${VERSION}"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/${REPO}/releases/download/${TAG}/a8e-macos-arm64", using: :nounzip
      sha256 "${SHA_ARM64}"
    end
  end

  on_linux do
    on_intel do
      url "https://github.com/${REPO}/releases/download/${TAG}/a8e-linux-x64", using: :nounzip
      sha256 "${SHA_LINUX}"
    end
  end

  def install
    binary = OS.mac? ? "a8e-macos-arm64" : "a8e-linux-x64"
    bin.install binary => "a8e"
  end

  test do
    assert_match "a8e v#{version}", shell_output("#{bin}/a8e --version")
  end
end
EOF

echo "Generated $FORMULA_PATH for $TAG:"
echo "  macos-arm64: $SHA_ARM64"
echo "  linux-x64:   $SHA_LINUX"

if [ "$DRY_RUN" = true ]; then
  echo "---"
  cat "$FORMULA_FILE"
  exit 0
fi

CURRENT_SHA="$("${GH_TAP_ENV[@]}" gh api "repos/${TAP_REPO}/contents/${FORMULA_PATH}" --jq '.sha' 2>/dev/null || true)"
CONTENT_B64="$(base64_oneline "$FORMULA_FILE")"

API_ARGS=(
  api --method PUT "repos/${TAP_REPO}/contents/${FORMULA_PATH}"
  -f "message=chore: update a8e formula to ${TAG}"
  -f "content=${CONTENT_B64}"
  --jq '.commit.sha'
)
if [ -n "$CURRENT_SHA" ]; then
  API_ARGS+=(-f "sha=${CURRENT_SHA}")
fi

COMMIT_SHA="$("${GH_TAP_ENV[@]}" gh "${API_ARGS[@]}")"
echo "Updated ${TAP_REPO}/${FORMULA_PATH} -> ${TAG} (commit ${COMMIT_SHA})"
