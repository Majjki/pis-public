# butta-sudoku

The daily Sudoku logic of a World of Warcraft addon, as a plain Lua module (no game API).

## Commands
- Test: `lua test.lua` (run from this folder)

## Conventions
- Modules are tables returned at the end of the file (`return Sudoku`).
- Lua 5.1-compatible code: the game runs Lua 5.1, so no `//`, no `goto`, no integer-only features.
- 4 spaces for indentation.
