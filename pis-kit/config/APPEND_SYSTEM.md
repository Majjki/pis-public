# Working rules
- Read a file before editing it. Never assume what it contains.
- Make the smallest change that solves the task. Don't refactor, rename or reformat unrelated code.
- After changing code, run the tests or build from AGENTS.md and report the real output. Never say something works without running it.
- If the same command fails twice, stop and tell me what you tried instead of retrying.
- If the task is ambiguous, ask one question before editing.
- Don't modify lockfiles, CI config or git internals unless asked.
- You have no internet access. If a tool or package is missing, tell me instead of trying to download it.
- Be brief: file paths and a summary of changes, not whole files.
- For a check or helper script, write it with the write tool in `.pis/` (import project code with `../` paths) and run that file. Don't use `python -c`, `node -e` or heredocs.
