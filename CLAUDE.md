# CLAUDE.md

Guidance for Claude Code (and other agents) working in this repository.

## What this is

**Autonode** — a YAML-driven workflow automation CLI. Workflows are YAML files
of *steps*; each step calls a *connector* (HTTP request, LLM prompt, file I/O,
SQLite query, Slack/Discord notification, etc.) or a control-flow construct
(`parallel`, `forEach`, `loop`). Triggered manually, on a cron schedule, or via
webhook. See `README.md` for the user-facing overview.

pnpm monorepo, TypeScript, CommonJS output, Node ≥ 20.

## Commands

```bash
pnpm install                # install deps (native better-sqlite3 addon builds automatically)
pnpm build                  # tsc build across all packages — REQUIRED before tests on a fresh clone
pnpm test                   # vitest run, whole repo (207 tests as of v0.4)
pnpm exec vitest run <path> # run a single test file
pnpm lint                   # eslint over apps/ and packages/
node apps/cli/dist/index.js <command>   # run the built CLI directly (after `pnpm build`)
```

Workspace packages resolve via `dist/`, not source — **tests fail on a fresh
clone until `pnpm build` runs once.** CI (`.github/workflows/ci.yml`) does
install → build → test → verify CLI, in that order.

If `better-sqlite3`'s native addon is stale/missing (only matters when
touching `packages/storage` or `packages/connectors/src/db-sqlite.ts`
directly, e.g. after switching pnpm versions locally):
```bash
cd node_modules/.pnpm/better-sqlite3@*/node_modules/better-sqlite3 && npm run build-release
```

## Architecture

```
apps/cli/            Commander.js CLI — commands in src/commands/
packages/shared/      Zod schemas, TS types, logger, plugin contract (no other workspace deps)
packages/engine/       YAML parser, validator, executor, interpolation (depends on shared)
packages/connectors/   Built-in connectors + createDefaultRegistry() (depends on engine, shared)
packages/storage/       SQLite run/step persistence, better-sqlite3 (depends on shared)
packages/agent/         OpenAI-compatible LLM client (depends on shared)
```

Dependency direction is one-way: `shared ← engine ← connectors`, and
`shared ← storage`/`agent`. **`engine` must never depend on `connectors`** —
that's why `packages/engine/src/condition-eval.ts` exists as a standalone copy
of the safe-comparison logic also used by `packages/connectors/src/condition.ts`,
rather than being shared across that boundary.

### Execution model (`packages/engine/src/executor.ts`)

A `StepDefinition` sets **exactly one** of `type` (a connector), `parallel`
(concurrent children, isolated from each other), `forEach` (dynamic fan-out
over a runtime array, bounded concurrency), or `loop` (`while`/`until`,
sequential, each iteration sees prior iterations' results). All four route
through the recursive `runStep()`. **These three don't persist sub-steps the
same way — don't assume one behaves like the other:**

- **`parallel`**: children run *with* the outer `ExecutionHooks` (`runStep(child,
  context, connectors, hooks)`), so each child *is* individually persisted as
  its own step record, and each child's result is merged into the outer
  context under **its own id** — the group's own id never appears in the
  result. See `docs/parallel.md`.
- **`forEach`/`loop`**: children run *without* hooks (`runStep(child,
  itemContext, connectors)` — no 4th arg), so sub-steps are **not**
  individually persisted and their ids don't leak into the outer context.
  Only the parent step's own id appears, holding an array of per-iteration
  result maps. See `docs/foreach.md`, `docs/loops.md`.

### Security conventions (follow these for any new connector)

- **No `eval`/`new Function()` anywhere.** `condition` connector and
  `condition-eval.ts` implement a small safe comparison grammar instead.
  `packages/connectors/src/jsonpath.ts` is a hand-rolled, eval-free JSONPath
  subset for the same reason.
- **Path traversal protection** on any connector taking a filesystem path
  (`file.read`, `file.write`, `db.sqlite`): relative-to-cwd only, reject
  absolute paths and `..`. Copy the `safeResolvePath` pattern from
  `packages/connectors/src/file-write.ts`.
- **SQL params are always positional** (`db.sqlite`) — never string-interpolate
  a value into a query.

## Known interpolation limitations (easy to get wrong — verified by hand more
## than once while building loop/forEach examples)

- `{{ }}` template paths only do plain property access. `.length` works
  (it's a normal JS property); **array indexing (`output[0]`) does not** —
  the resolver splits on `.` and never parses brackets. Use `transform.json`'s
  JSONPath `expression` (supports `[n]`, `[-1]`, filters) to pull a specific
  array element instead.
- `http.request`'s result is `{ status, body, headers }` — **no `output`
  field.** `db.sqlite`, `transform.json`, `log`, `file.read`/`write`,
  `notify.*` do have `output`; don't assume every connector does.
- A whole-string single expression (`"{{ trigger.body }}"`) resolves to the
  **raw value** (object, array, etc.), not a JSON string — fine for a
  connector's `with` field, but not a valid SQL scalar param or similar.

## Testing conventions

- Unit tests live next to source (`*.test.ts`). Integration tests live in
  `apps/cli/src/integration/` and exercise parse → validate → execute →
  SQLite persistence together, the same path `autonode run` takes.
- Prefer testing against **real connectors** over ad-hoc mocks where practical
  — several real bugs (see git log for `db.sqlite`, `while`/`until` loops)
  were only caught by running an actual workflow through the CLI, not by unit
  tests with mocked I/O.
- When adding a step type to `StepDefinition`, update: `packages/shared/src/types.ts`,
  `workflow-schema.ts` (including the "exactly one of ..." refine), the
  executor, and the registry test's fixed connector list
  (`apps/cli/src/utils/registry.test.ts`) if it's a new connector.

## Git / PR workflow specific to this repo

- PRs are **squash-merged**. After a merge, the remote feature branch still
  holds the pre-merge commit — restart local work with
  `git fetch origin main && git checkout -B <branch> origin/main` rather than
  trying to fast-forward the old branch.
- If the designated working branch's remote ref still holds stale pre-merge
  history and a push is rejected, prefer pushing to a **new branch** over
  force-pushing; force-push needs explicit user confirmation each time (prior
  authorization does not carry over to a new instance of the same situation).
- Every PR gets CI (`Build and Type Check` — build + full test suite) and
  frequently an automated Codex review. Treat Codex findings like a human
  reviewer's — verify against the actual code before dismissing or fixing.

## Current status (update this section as milestones land)

- **v0.1–v0.3: complete.** MVP, testing/security/CI hardening, and
  Extensibility (JSONPath, dynamic `condition`, plugin system, `parallel`
  groups). See `docs/v0.3-scope.md`.
- **v0.4: in progress.** Shipped: `forEach` loops, `notify.slack`/`notify.discord`,
  `db.sqlite`, `while`/`until` loops. **On hold** (pending real-world usage
  feedback before deciding how to proceed): PostgreSQL and S3 connectors.
  **Deferred to their own scoping docs**: `needs:` DAG execution (large
  executor rewrite), Web UI + DAG visualization + OpenTelemetry (different
  surface — server + frontend, not a CLI package). See `docs/v0.4-scope.md`
  for the full breakdown and rationale.
- 207 tests passing, lint clean, 10 example workflows in `examples/` (all kept
  passing `autonode validate`).
