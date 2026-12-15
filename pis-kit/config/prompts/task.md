---
description: Write a short brief, make small edits, then prove the task is done
argument-hint: "<what to do>"
---
Task: $@

Before changing anything, find the relevant code (search, then read what you'll edit) and write a short brief:

- Goal: one sentence, what and why.
- Files: the files you will change, and an existing file whose pattern you will follow.
- Done when: the exact command that proves it (a test, build or script). If none exists, say how you will check.
- Do not touch: what must stay unchanged (tests you didn't write, unrelated code, config).

If the task is ambiguous in a way that changes what you would build, ask one question and stop.

Then do the work in small edits. Run the "done when" command and report its real output. End with: files changed, the command you ran, and its result.
