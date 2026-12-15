---
description: Review uncommitted changes for bugs without editing anything
argument-hint: "[focus]"
---
Review the uncommitted changes in this repository. Focus: ${@:-correctness, edge cases, and anything that breaks existing behaviour}.

This review is read-only, so do not edit, write or format any file, and do not commit.

1. Run `git status` and `git diff` (and `git diff --staged` if anything is staged) to see the changes.
2. For each changed file, read enough of the surrounding code to understand what the change affects.
3. Report only real problems, most serious first. For each one, give the file and line, what goes wrong, and a concrete input or situation that triggers it. Say how sure you are when you are inferring rather than reading it from the code.

If you find nothing serious, say so plainly instead of inventing small issues.
