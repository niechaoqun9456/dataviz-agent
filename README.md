# dataviz-agent

An agent that answers questions about a PostgreSQL database by exploring its schema, running SQL, and drawing Vega-Lite charts of the results. The agent loop is written by hand in TypeScript and uses DeepSeek through its OpenAI-compatible API. A Next.js chat UI streams every step of the agent's work as it happens.

## Quick start

Requires Node 22.18+ (runs TypeScript directly), pnpm, and Docker.

```sh
pnpm install
pnpm db:up                       # downloads sample dumps, starts Postgres on :5432
cp .env.example .env             # then set DEEPSEEK_API_KEY
pnpm dev                         # chat UI at http://localhost:3000
pnpm ask "Which 5 genres earned the most revenue in Chinook?"   # or one question from the terminal
```

Every run saves a full trace (model reasoning, tool calls, timings, tokens, chart) to `runs/<id>.json`. In the UI, follow-ups such as "make it a line chart" continue the same conversation.

## Sample data

One database, `demo`, with a schema per classic sample dataset:

| Schema      | Domain                                       | Source                                                                  |
| ----------- | -------------------------------------------- | ----------------------------------------------------------------------- |
| `chinook`   | Music store: invoices, tracks, customers     | [lerocha/chinook-database](https://github.com/lerocha/chinook-database) |
| `pagila`    | DVD rental: films, rentals, payments         | [devrimgunduz/pagila](https://github.com/devrimgunduz/pagila)           |
| `northwind` | Trading company: orders, products, suppliers | [pthom/northwind_psql](https://github.com/pthom/northwind_psql)         |

`db/fetch.sh` downloads the dumps from pinned commits; `db/init/` loads them the first time the container starts. `pnpm db:reset` rebuilds from scratch.

## How it works

- [`src/agent.ts`](src/agent.ts): the loop. Call the model with the tools, run every tool call it makes, send the results back, and stop when it answers without calling a tool or after 20 steps. DeepSeek's thinking mode requires every earlier `reasoning_content` to be sent back, so assistant messages stay whole in the history.
- [`src/prompt.ts`](src/prompt.ts): the system prompt.
- [`src/tools.ts`](src/tools.ts): `list_tables`, `describe_table`, `sample_rows`, `run_sql`, `render_chart`. Tool failures (bad SQL, unknown table, invalid arguments) return as error text, so the model can read them and correct itself.
- [`src/sql-guard.ts`](src/sql-guard.ts) and [`src/db.ts`](src/db.ts): model-written SQL passes three layers of protection:
  1. Postgres's own parser (`libpg-query`) accepts only one plain `SELECT`, with no data-modifying CTEs, `SELECT INTO`, or `FOR UPDATE`.
  2. The query runs as `agent_ro`, a role with `SELECT` on the sample schemas only, in a `READ ONLY` transaction with a 5 s timeout and a 200-row cap.
  3. The transaction always rolls back, so not even a session setting changed by the query survives it.

### Charts only show real query results

`run_sql` returns a `query_id`. `render_chart` takes that id and a Vega-Lite spec without data, and [`src/chart.ts`](src/chart.ts) fills in the query's rows, so the model cannot draw numbers it made up. Before a chart reaches the user, the spec must pass the Vega-Lite JSON Schema, reference only real columns, and compile without warnings. Each failure goes back to the model as a fixable error. This catches mistakes Vega-Lite would otherwise draw as an empty chart, such as a misspelled `encoding` key.

## Scripts

| Command                        | What it does                        |
| ------------------------------ | ----------------------------------- |
| `pnpm dev`                     | Chat UI on :3000                    |
| `pnpm ask "<question>"`        | Run the agent once                  |
| `pnpm check`                   | Format check, typecheck, and tests  |
| `pnpm format`                  | Apply Prettier                      |
| `pnpm db:up` / `pnpm db:reset` | Start / rebuild the sample database |
