# tavla-lib

Pure TypeScript modules from a kanban app: ordering ranks, text translation, drag-and-drop
geometry and keyboard moves. No dependencies.

## Commands
- Test all: `node --test`
- One file: `node --test src/rank.test.ts`

## Conventions
- Node runs the `.ts` files directly (type stripping): no `enum`, no namespaces, no parameter properties.
- Tests import `describe`, `it` and `expect` from `../test-support/expect.ts`, not from vitest.
- Imports use the `.ts` extension.
