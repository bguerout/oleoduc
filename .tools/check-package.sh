#!/usr/bin/env bash
set -euo pipefail

# Checks the tarball that npm would publish, as a consumer would get it:
# its package.json and files (publint), its types (attw), then an ESM and a CJS import.
# Expects dist/ to be built (npm run build).

readonly PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/.."
readonly SMOKE_DIR="${PROJECT_DIR}/.tools/package-smoke"
readonly BIN_DIR="${PROJECT_DIR}/node_modules/.bin"

function main() {
  local work_dir
  local tarball

  cd "${PROJECT_DIR}"
  if [[ ! -f dist/esm/index.js || ! -f dist/cjs/index.js ]]; then
    echo "dist/ is missing, run 'npm run build' first"
    exit 1
  fi

  work_dir="$(mktemp -d -t oleoduc-package-XXXXX)"
  trap "rm -rf '${work_dir}'" EXIT

  echo "Packing oleoduc..."
  npm pack --silent --pack-destination "${work_dir}" >/dev/null
  tarball="$(ls "${work_dir}"/oleoduc-*.tgz)"

  echo "Linting package.json and published files (publint)..."
  "${BIN_DIR}/publint" run --strict "${tarball}"

  echo "Checking types for ESM and CJS consumers (attw)..."
  "${BIN_DIR}/attw" "${tarball}"

  echo "Installing the tarball in an empty project..."
  mkdir "${work_dir}/consumer"
  cp "${SMOKE_DIR}"/* "${work_dir}/consumer/"
  cd "${work_dir}/consumer"
  echo '{"name": "oleoduc-consumer", "private": true}' >package.json
  npm install --silent --no-audit --no-fund --ignore-scripts "${tarball}"

  echo "Using oleoduc from the tarball..."
  node smoke.mjs
  node smoke.cjs
}

main "$@"
