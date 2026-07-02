# while / until loops

A **loop** step runs a sub-pipeline **repeatedly**, checking a condition each
time — for polling an external job until it's ready, retrying a whole section,
or any "keep going until X" scenario. This is different from both control-flow
primitives that came before it:

| | Branches known ahead of time? | Iterations see each other? |
|---|---|---|
| [`parallel`](parallel.md) | yes, fixed in YAML | no — isolated |
| [`forEach`](foreach.md) | no — from a runtime array | no — isolated |
| **`loop`** | no — runs until a condition | **yes — sequential, each sees prior outputs** |

## Syntax

A step sets exactly one of `type`, `parallel`, `forEach`, or `loop`.

```yaml
- id: poll
  loop:
    until: "{{ steps.check.body.ready }} == true"
    maxIterations: 10
    steps:
      - id: check
        type: http.request
        with:
          url: "https://api.example.com/job/{{ trigger.body.jobId }}"
```

| Field | Required | Description |
|---|---|---|
| `while` | one of `while`/`until` | **Pre-test**: checked *before* each iteration. The loop keeps running as long as this is true, and may run **zero** times if it starts out false. |
| `until` | one of `while`/`until` | **Post-test**: checked *after* each iteration. The loop always runs **at least once**, and stops once this becomes true. |
| `maxIterations` | yes | Hard cap on iterations. **Required** — an engine that can silently loop forever is a foot-gun. If the cap is reached without the loop naturally stopping, the loop throws. |
| `steps` | yes | The sub-pipeline run each iteration (at least one step). |

The condition string is evaluated the same way as a step's `condition` field:
simple truthy/falsy literals (`true`/`false`/`1`/`0`/`yes`/`no`), or a single
safe comparison (`<left> <op> <right>` with `=== !== == != >= <= > <`).

## Semantics

- **Sequential, and stateful *within* the loop.** Unlike `parallel`/`forEach`,
  each iteration sees the **accumulated results of every prior iteration** —
  inside the loop body, `{{ steps.check.body }}` on iteration 3 reflects the
  *third* call, and a later sub-step in the *same* iteration sees an *earlier*
  sub-step's output from that iteration. This is the whole point of a loop
  (polling needs to see whether the last check changed anything).
- **`while` is pre-test, `until` is post-test** — the classic distinction. Pick
  `until` when you always want to try at least once (the common polling
  shape); pick `while` when the very first check might already say "don't
  bother."
- **Result shape — and sub-steps do *not* leak outside the loop.** The loop is
  one logical step; steps *after* it only ever see `{{ steps.<loopId> }}`, not
  the sub-step ids inside it (`{{ steps.check }}` is empty outside the loop,
  same as with `forEach`). The loop's result is an **array of per-iteration
  output maps** (keyed by sub-step id): `{{ steps.poll.output.length }}` tells
  you how many iterations ran. `{{ }}` interpolation doesn't support array
  indexing (`output[0]` doesn't work — see the pitfall below), so if a later
  step needs data from a specific iteration (typically the last one), pull it
  out with `transform.json`'s JSONPath instead:
  ```yaml
  - id: last_check
    type: transform.json
    with:
      input: "{{ steps.poll.output }}"
      expression: "$[-1].check.body"   # negative index = from the end
  # steps.last_check.output -> the final iteration's `check` result, as an array
  ```
- **No cancellation mid-iteration.** Each iteration's sub-steps run to
  completion before the loop condition is re-checked; there's no way to abort
  partway through an iteration.
- **`maxIterations` failure is loud, not silent.** Hitting the cap without
  converging throws `<kind> loop '<id>' did not converge within maxIterations
  (<n>)` — a stuck poll should surface as a failed run, not quietly report
  success with stale data.
- **Step records.** The loop is recorded as a single step run; its per-iteration
  sub-steps are executed but not individually persisted (same convention as
  `forEach`).

## Gotchas

Two mistakes are easy to make when writing a loop condition — both silently
produce a falsy/empty comparison rather than an error, so they're worth
knowing up front:

- **No array indexing in `{{ }}`.** `{{ steps.poll.output[0].c }}` does not
  work — the interpolation path resolver only does plain property access.
  `.length` works (it's a normal property), but `[0]` does not. Use
  `transform.json`'s JSONPath `expression` (see above) to pull a specific
  element out of an array instead.
- **`http.request`'s result has no `output` field.** It's
  `{ status, body, headers }`. `{{ steps.check.output.ready }}` is always
  empty; `{{ steps.check.body.ready }}` is what you want. (Connectors that
  *do* have `output` — `db.sqlite`, `transform.json`, `log`, etc. — are the
  exception, not the rule; check `docs/connectors.md` for each connector's
  actual result shape.)

## Example: polling a job to completion

```yaml
name: wait-for-deploy
steps:
  - id: poll
    loop:
      until: "{{ steps.check.body.status }} == complete"
      maxIterations: 30
      steps:
        - id: check
          type: http.request
          timeout: 5000
          with:
            url: "https://api.example.com/deploys/{{ trigger.body.deployId }}"

  - id: notify
    type: notify.slack
    with:
      webhookUrl: "{{ secrets.SLACK_WEBHOOK }}"
      text: "Deploy finished after {{ steps.poll.output.length }} check(s) ✅"
```
