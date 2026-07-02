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

- **Sequential, and stateful across iterations.** Unlike `parallel`/`forEach`,
  each iteration sees the **accumulated results of every prior iteration** —
  `{{ steps.check.body }}` inside iteration 3 reflects the *third* call, and
  later steps outside the loop see the *last* iteration's values. This is the
  whole point of a loop (polling needs to see whether the last check changed
  anything).
- **`while` is pre-test, `until` is post-test** — the classic distinction. Pick
  `until` when you always want to try at least once (the common polling
  shape); pick `while` when the very first check might already say "don't
  bother."
- **Result shape.** The loop is one logical step. Its result is an **array of
  per-iteration output maps** (keyed by sub-step id), available as
  `{{ steps.<loopId>.output }}` — e.g. `steps.poll.output.length` tells you how
  many iterations ran.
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
