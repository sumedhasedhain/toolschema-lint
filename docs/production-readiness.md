# Production readiness

An honest assessment of version 0.1.0.

**Good enough to use:** as a check in development and CI, to find documented incompatibilities early.

**Not good enough for:** proof that a request will succeed. No rule was tried against a live API.

| Area           | State                                                                                                                                                    |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rules          | Read from official pages on 2026-12-22, each with an exact quote. Nothing checks for changes automatically; a person has to read the pages again         |
| Rewrites       | Safe ones compared with Ajv on fixed and random schemas. The random values are a fixed set of about 45, so an unusual difference could be missed         |
| Input handling | Limits on size, depth, tools and references, with tests                                                                                                  |
| Speed          | Linting a file at the size limits takes about a second. Deeply nested schemas with thousands of rewrites can take several, because each pass lints again |
| Output formats | SARIF output was validated once against the 2.1.0 schema by hand; tests check the fields used by code scanning. Not tried in GitHub code scanning        |
| Accessibility  | axe finds no violations at desktop and 390 px widths; not tested with a screen reader                                                                    |
| Platforms      | Developed and tested on Windows with Node 24. CI is set up for Linux                                                                                     |
| Release        | Not published to npm                                                                                                                                     |
| Maintenance    | One maintainer                                                                                                                                           |

Interpretations that could be wrong are written as notes in [rules.md](rules.md). The main ones: a
nesting level is counted as an object schema, `exclusiveMinimum` is taken to be a numeric constraint
"such as `minimum`", and the 20/24/16 limits assume all tools in a file go into one strict request.
