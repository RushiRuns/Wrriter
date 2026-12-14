# ADR-W17: TypeScript 6 beside TypeScript 7 for the lint tools

Status: Accepted (14 December 2026)
Decided: M5, closing the Version 1 gaps

## Context
The project compiles with TypeScript 7.0, which ships no compiler API. typescript-eslint and dependency-cruiser need that API: ESLint stopped with "typescript-eslint does not support TS 7.0", and dependency-cruiser checked 2 files and no imports. So two required checks were not running.

## Decision
Install both, in the way Microsoft documents for this case:

- `"@typescript/native": "npm:typescript@7.0.2"` provides `tsc`, which still does the type check.
- `"typescript": "npm:@typescript/typescript6@6.0.2"` is what `import 'typescript'` finds, so the lint tools get the 6.0 API.

`npm run check` now runs `lint` and `checks:deps`.

## Consequences
- Two compilers in the developer tools. Nothing extra is shipped.
- Go back to one `typescript` entry when the lint tools support the TypeScript 7 line.
