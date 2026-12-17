# AGENTS.md

Guidance for coding agents working in this repository. The README covers what the project is and how to run it.

## Layout

| Path               | Owns                                                              |
| ------------------ | ----------------------------------------------------------------- |
| `src/agent.ts`     | The agent loop and the `RunTrace` it records                      |
| `src/session.ts`   | Chat history and query results shared across follow-ups           |
| `src/chart.ts`     | Validates Vega-Lite specs and injects the query rows              |
| `src/llm.ts`       | DeepSeek client and model name                                    |
| `src/grade.ts`     | Grades an answer against gold query rows                          |
| `evals/`           | Eval questions with gold SQL, and the `pnpm eval` runner          |
| `src/traces.ts`    | Saves each run to `runs/<id>.json`                                |
| `src/prompt.ts`    | The system prompt                                                 |
| `src/tools.ts`     | Tool definitions and `runTool`                                    |
| `src/sql-guard.ts` | Parser-based check that model SQL is one read-only SELECT         |
| `src/db.ts`        | Connection pool and read-only query helpers                       |
| `src/cli.ts`       | `pnpm ask` entry point                                            |
| `app/`             | Next.js UI; `app/api/chat/route.ts` streams each run as NDJSON    |
| `db/`              | Sample database download, schema loading, and the `agent_ro` role |

## Commands

```sh
pnpm db:up        # Postgres with sample data on :5432 (needs Docker)
pnpm check        # format check, typecheck, tests: run before every commit
pnpm format       # apply Prettier
pnpm ask "..."    # live run; needs DEEPSEEK_API_KEY and costs API credit
pnpm dev          # web UI on :3000
pnpm eval         # eval set; ~20 live runs, costs API credit
```

Node runs the CLI and tests from `src/` directly (type stripping), so there is no build step. Use only erasable TypeScript syntax: no `enum`, `namespace`, or constructor parameter properties. Import local files with their `.ts` extension.

## Rules

- **Safety layers.** Model-written SQL must go through `checkReadOnlySql`, then `runCappedQuery`. Do not weaken the guard, the `agent_ro` grants, or the read-only transaction without saying so explicitly in the change.
- **Tools never crash the run.** A tool throws an `Error` whose message tells the model what to fix; `runTool` turns it into `ok: false` output. Keep error messages actionable for the model.
- **Adding a tool:** define a `Tool` object in `src/tools.ts` and add it to the `tools` array. Its `description` is what the model reads, so say when to use it.
- **DeepSeek thinking mode:** keep each assistant message whole in the history. Dropping `reasoning_content` makes the API return 400.
- **Charts only show queried rows.** `render_chart` takes a `query_id`, never data; `buildChart` rejects a spec with `data` and fills it from the session.
- **Evals:** add a question only with gold SQL you ran yourself and whose answer has no ties. Run `pnpm eval` after changing the prompt, a tool, or the loop, and report the pass rate.
- **Traces are the contract** for the CLI, and later for the UI and evals. Changing `RunTrace` or `TraceStep` means updating every reader.
- **Tests** run with `node:test` next to the code (`*.test.ts`). Add tests for safety behavior and pure logic, not for model output.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
