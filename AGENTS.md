# AGENTS.md

Guidance for coding agents working in this repository. The README covers what the project is and how to run it.

## Layout

| Path               | Owns                                                              |
| ------------------ | ----------------------------------------------------------------- |
| `src/agent.ts`     | The agent loop and the `RunTrace` it records                      |
| `src/prompt.ts`    | The system prompt                                                 |
| `src/tools.ts`     | Tool definitions and `runTool`                                    |
| `src/sql-guard.ts` | Parser-based check that model SQL is one read-only SELECT         |
| `src/db.ts`        | Connection pool and read-only query helpers                       |
| `src/cli.ts`       | `pnpm ask` entry point                                            |
| `db/`              | Sample database download, schema loading, and the `agent_ro` role |

## Commands

```sh
pnpm db:up        # Postgres with sample data on :5432 (needs Docker)
pnpm check        # format check, typecheck, tests: run before every commit
pnpm format       # apply Prettier
pnpm ask "..."    # live run; needs DEEPSEEK_API_KEY and costs API credit
```

Node runs the TypeScript in `src/` directly (type stripping), so there is no build step. Use only erasable TypeScript syntax: no `enum`, `namespace`, or constructor parameter properties. Import local files with their `.ts` extension.

## Rules

- **Safety layers.** Model-written SQL must go through `checkReadOnlySql`, then `runCappedQuery`. Do not weaken the guard, the `agent_ro` grants, or the read-only transaction without saying so explicitly in the change.
- **Tools never crash the run.** A tool throws an `Error` whose message tells the model what to fix; `runTool` turns it into `ok: false` output. Keep error messages actionable for the model.
- **Adding a tool:** define a `Tool` object in `src/tools.ts` and add it to the `tools` array. Its `description` is what the model reads, so say when to use it.
- **DeepSeek thinking mode:** keep each assistant message whole in the history. Dropping `reasoning_content` makes the API return 400.
- **Traces are the contract** for the CLI, and later for the UI and evals. Changing `RunTrace` or `TraceStep` means updating every reader.
- **Tests** run with `node:test` next to the code (`*.test.ts`). Add tests for safety behavior and pure logic, not for model output.
