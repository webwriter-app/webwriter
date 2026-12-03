# Test coverage

Run the full Vitest coverage suite from `@webwriter/domeditor` with Node.js 22.

```sh
npm run test:coverage
```

The coverage command uses one worker and a 30-second timeout for tests and hooks
in the DOM-heavy integration suites. V8 measures JavaScript and TypeScript in
`src/`, including files that no test imports. The report excludes test files, test
helpers, and type declarations. Test discovery skips hidden tooling directories,
including nested worktrees.

Reports are written to the ignored `coverage/` directory, including on failure.

| Report | Contents |
| --- | --- |
| `index.html` | Source-level statement, function, and branch gaps |
| `coverage-final.json` | Detailed Istanbul coverage data |
| `coverage-summary.json` | Aggregate and per-file coverage counts |

## Baseline

On 2026-12-01, all 11,351 tests in 266 files passed with `npm run test:coverage`
on Node.js 22.23.5 from a fixed source snapshot. The longest test took 10.67
seconds.

| Scope | Statements | Branches | Functions | Lines |
| --- | ---: | ---: | ---: | ---: |
| All source | 88.85% | 84.38% | 90.29% | 92.70% |
| TypeScript | 88.54% | 84.20% | 90.03% | 92.44% |
| JavaScript | 93.85% | 87.93% | 95.41% | 97.39% |
| TypeScript thresholds | 87.18% | 81.75% | 89.50% | 90.85% |

## Focused development

Run the nearest tests without coverage during development. Vitest evaluates
partial coverage reports against the full TypeScript thresholds.

```sh
npx vitest run src/features/selection.test.ts
```

Use the full report to find missing behaviors. Assert observable DOM, selection,
collaboration, or cleanup outcomes. Keep generated cases deterministic and
preserve small regressions when a sequence finds a bug.

[Native-browser tests](native-browser.md) measure platform editing and geometry
separately. Their execution is outside the Vitest coverage report.
