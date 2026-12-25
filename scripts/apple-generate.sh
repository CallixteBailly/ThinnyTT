#!/bin/bash
# Generates apple/ThinnyTT.xcodeproj from apple/project.yml with xcodegen. The generated
# project is not committed: .gitignore holds apple/ThinnyTT.xcodeproj. Nothing here needs
# the SDKs of iOS or watchOS: writing a project is not compiling one.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if ! command -v xcodegen >/dev/null 2>&1; then
  echo "xcodegen is not on the PATH: brew install xcodegen"
  exit 1
fi

cd "$root/apple"
exec xcodegen generate
