# Contributing

```sh
npm ci
npm test
npm run test:e2e     # needs Chrome
npm run lint && npm run typecheck && npm run format:check
```

## Adding or changing a rule

1. Read the provider's own documentation page. Blog posts, issues and memory are not sources.
2. Add the page to `src/sources.ts`, and the rule to `src/rules.ts` with an exact quote. Use the
   effect "rejected" only if the page says so. If you had to interpret something, write a `note`.
3. Add a failing and a passing example to `test/fixtures.ts`. The tests insist on both.
4. If the rule has a rewrite, add a case to `test/semantics.test.ts`.
5. Run `npm run docs:rules`.

`CHECKED` in `src/sources.ts` covers all pages. Change it only after reading all of them again.

Please keep the runtime free of dependencies and network calls.
