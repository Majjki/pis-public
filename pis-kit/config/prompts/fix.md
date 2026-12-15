---
description: Fix a bug by reproducing it first, finding the root cause, making the smallest fix and proving it
argument-hint: "<symptom>"
---
Bug: $@

Work in this order and don't skip ahead:

1. Reproduce. Find or write the smallest command or test that shows the bug, run it, and show the failing output. If you can't reproduce it, stop and say what you tried.
2. Find the cause. Follow the failure back to where the wrong value is first produced, because the line that fails is often not the line that is wrong. State the cause in one sentence before editing.
3. Fix the cause with the smallest change. Don't change tests to make them pass, and don't add a guard that hides the symptom.
4. Prove it. Rerun step 1 and the project's tests, and report the real output.

End with: the cause, the files changed, and the before and after output.
