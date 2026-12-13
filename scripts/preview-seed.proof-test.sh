#!/bin/sh
# Runs one test of scripts/preview-seed.test.mjs for the removal-proof runner (e2e/scripts/removal-proofs.mjs), which
# passes the test's name as PROOF_TEST: matched as written, not as a pattern. A name that matches nothing runs no test
# and exits 0, so the proof is reported as not holding, never as holding.
pattern=$(node -e 'process.stdout.write(process.env.PROOF_TEST.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))')
exec npx vitest run -c scripts/preview-seed.vitest.mts "$PROOF_TEST_FILE" -t "$pattern"
