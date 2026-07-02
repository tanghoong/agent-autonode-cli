# Connectors

## http.request

Makes HTTP requests.

```yaml
- id: fetch
  type: http.request
  with:
    method: GET          # GET, POST, PUT, DELETE, PATCH
    url: "https://api.example.com/data"
    headers:
      Authorization: "Bearer {{ secrets.API_KEY }}"
    body:               # for POST/PUT
      key: value
    query:              # query parameters
      page: "1"
```

Result: `{ status, body, headers }`

## log

Logs a message.

```yaml
- id: log_step
  type: log
  with:
    message: "Processing {{ steps.fetch.body.count }} items"
    level: info   # debug, info, warn, error
```

Result: `{ output: <message> }`

## condition

Evaluates a condition.

```yaml
- id: check
  type: condition
  with:
    if: "{{ steps.fetch.status }} == 200"
    then:
      action: proceed
    else:
      action: abort
```

Result: `{ output: true|false, branch: 'then'|'else', result: ... }`

## transform.json

Transforms JSON data.

```yaml
- id: transform
  type: transform.json
  with:
    input: "{{ steps.fetch.body }}"
    template:
      name: "$.user.name"
      email: "$.user.email"
```

Result: `{ output: <transformed> }`

### JSONPath expressions

Instead of a `template`, you can supply an `expression` that runs a JSONPath
query against `input`. The result is **always an array of matches** (empty when
nothing matches), so the output shape is predictable for any path.

```yaml
- id: active_names
  type: transform.json
  with:
    input: "{{ steps.fetch.body }}"
    expression: "$.items[?(@.active==true)].name"
# output: ["alice", "carol"]
```

Supported syntax (a safe, eval-free subset):

| Syntax | Meaning |
|---|---|
| `$` | the root value |
| `.name` / `['name']` | member access (dot or bracket) |
| `[n]` | array index (negative counts from the end) |
| `[*]` / `.*` | wildcard — all array elements or object values |
| `[?(@.path <op> lit)]` | filter array elements; `<op>` ∈ `=== !== == != >= <= > <`, `lit` ∈ `true`/`false`/`null`/number/`'string'` |

If both `expression` and `template` are given, `expression` wins. Unsupported
syntax raises a descriptive error rather than silently mis-evaluating.

## agent.prompt

Calls an AI language model.

```yaml
- id: summarize
  type: agent.prompt
  with:
    model: "gpt-4.1-mini"
    prompt: "Summarize: {{ steps.fetch.body }}"
    systemPrompt: "You are a helpful assistant."
    output:
      format: text   # or json
```

Result: `{ output: <ai response> }`

## file.read

Reads a file.

```yaml
- id: read
  type: file.read
  with:
    path: "./data/input.txt"
    encoding: utf-8
```

Result: `{ output: <file contents> }`

## file.write

Writes to a file.

```yaml
- id: write
  type: file.write
  with:
    path: "./output/result.txt"
    content: "{{ steps.summarize.output }}"
    append: false
```

Result: `{ output: <file path> }`

## notify.slack

Posts a message to a Slack [incoming webhook](https://api.slack.com/messaging/webhooks).

```yaml
- id: alert
  type: notify.slack
  with:
    webhookUrl: "{{ secrets.SLACK_WEBHOOK }}"
    text: "Deploy finished ✅"
    blocks: []          # optional Block Kit blocks for rich formatting
    timeout: 10000       # optional, default 10s
```

Result: `{ status, output: <raw response body> }`. Throws on a non-2xx response,
a network error, or a timeout — with the response body included in the error
so misconfigured webhooks are easy to diagnose.

## notify.discord

Posts a message to a Discord [incoming webhook](https://discord.com/developers/docs/resources/webhook#execute-webhook).

```yaml
- id: alert
  type: notify.discord
  with:
    webhookUrl: "{{ secrets.DISCORD_WEBHOOK }}"
    content: "Deploy finished ✅"
    embeds: []           # optional embed objects for rich formatting
    timeout: 10000        # optional, default 10s
```

Result: `{ status, output: <raw response body> }` (Discord returns `204 No
Content` on success, so `output` is often an empty string). Throws on a non-2xx
response, a network error, or a timeout.

## db.sqlite

Runs a single SQL statement against a local SQLite database file (or an
in-memory database), via [`better-sqlite3`](https://github.com/WiseLibs/better-sqlite3)
— already a dependency of this project, so this connector adds no new package.

```yaml
- id: log_event
  type: db.sqlite
  with:
    path: "data/app.db"
    query: "INSERT INTO events (name, ts) VALUES (?, ?)"
    params: ["deploy_started", "{{ trigger.body.timestamp }}"]

- id: read_events
  type: db.sqlite
  with:
    path: "data/app.db"
    query: "SELECT * FROM events WHERE name = ?"
    params: ["deploy_started"]
```

| Field | Required | Description |
|---|---|---|
| `path` | yes | Path to a `.db` file, relative to the working directory (same restriction as `file.read`/`file.write` — absolute paths and `..` are rejected), or the literal string `:memory:`. Missing parent directories are created automatically. |
| `query` | yes | A single SQL statement. |
| `params` | no | Positional values bound to `?` placeholders. **Always use `params` for values — never interpolate untrusted input directly into `query`**, the same rule as building any SQL string. |

Result shape depends on the statement: a `SELECT`-like query returns
`{ output: <rows> }` (an array); `INSERT`/`UPDATE`/`DELETE`/DDL return
`{ output: { changes, lastInsertRowid } }`.

> Each call opens a **fresh connection** and closes it before returning — this
> is a one-shot step, not a pooled/long-lived connection. For `:memory:`, that
> means state does **not** persist between steps or between `forEach`
> iterations; use a real file path (even in a temp directory) if you need data
> to survive across steps.
>
> This connector is for **local, embedded** SQLite files. A connector for
> networked databases (PostgreSQL, MySQL, …) is scoped separately — see
> `docs/v0.4-scope.md`.
