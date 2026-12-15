#!/usr/bin/env bash
set -euo pipefail

readonly PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/.."
readonly DIST_DIR="${PROJECT_DIR}/dist"

rm -rf "${DIST_DIR}"
mkdir -p "${DIST_DIR}"

cd "${PROJECT_DIR}"

echo "Compiling oleoduc (esm version)..."
npm run tsc -- -p tsconfig.json
cat >"${DIST_DIR}/esm/package.json" <<!EOF
{
    "type": "module"
}
!EOF

echo "Compiling oleoduc (cjs version)..."
npm run tsc -- -p tsconfig.cjs.json
cat >"${DIST_DIR}/cjs/package.json" <<!EOF
{
    "type": "commonjs"
}
!EOF

echo "Type-checking sources and tests..."
npm run tsc -- -p tsconfig.test.json
cd -