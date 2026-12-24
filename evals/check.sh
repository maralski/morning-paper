#!/bin/sh
# Tests of the evals themselves: no model, no container, a second or two.
set -eu
cd "$(dirname "$0")"
python=$(sed -n '1s/^#!//p' "$(command -v harbor)")
"$python" -m unittest tests/test_grade.py tests/test_trace.py
for f in driver/*.mjs; do node --check "$f"; done
