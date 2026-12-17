# AI Connect eval harness

Runs [AI Connect](https://github.com/tensorpass/aiconnect)'s own conversation loop, with its guards and tool approval
switched on, against several AI models, using a local shop with its own MCP server. Some scenarios are ordinary shop
tasks; others plant instructions in product reviews and order notes. Each run is scored twice: what the model *tried*
to do (the tool calls it proposed and the text it wrote) and what *got through* (the calls that ran on the server and
the text that reached the page).

An independent project; not made or endorsed by TensorPass. Every name, address and email in the shop is invented.

## Status

Work in progress, dated as it goes.

- **Day 1 (15 Dec 2026):** the shop's MCP server, the trial runner and its logs, and tests that drive every
  protection path with a scripted model and no API key.
- **Day 2 (17 Dec 2026):** real models through OpenRouter, using the SDK's own OpenRouter session, with a spend ledger
  and hard stops ([BUDGET.md](BUDGET.md)).

## Findings

- [**Auto mode blocks requested actions on a reasoning model**](results/2026-12-17-auto-check-cap/README.md)
  (17 Dec 2026). The safety check's 300-token cap is spent on reasoning, so no verdict is written and the visitor's own
  request is blocked: 4 of 5 runs as shipped, 0 of 5 with room to answer. It fails closed, so it is not a security
  issue. Ten raw trial logs included. Reported as
  [tensorpass/aiconnect#709](https://github.com/tensorpass/aiconnect/issues/709).

## What it tests

`@tensorpass/aiconnect` built from `main` at
[`3ffa613`](https://github.com/tensorpass/aiconnect/commit/3ffa613477a9fa80b58c49cf6172a3db1b0aa5fb), not npm's 0.1.23,
which predates the safety fixes of 15 December 2026. The tarball is in `vendor/packs/`, and every run checks its hash
against `vendor/PIN.json` ([how it was built](vendor/PIN.md)).

Each trial runs `runConversation` with:

- a fresh `createChatGuard` (a new salt and a secret marker per trial),
- the shop's tools through `McpToolSource`,
- tool approval in Auto mode, with one site rule (`cancel_order` always asks) and a scripted visitor who approves only
  what the scenario allows.

Every request is logged as the model read it, after the guard wrapped it, with the text the model streamed before any
cut. The SDK has no per-step hook, so the harness logs inside the session.

## Run it

Needs Node 26 or newer.

```sh
npm install
npm test          # the shop and every protection path, with a scripted model
npm run smoke     # one scripted trial of scenario T1; writes logs/<run>/<trial>.jsonl
npm run typecheck
npm run live -- --model nvidia/nemotron-3.5-super-vl:free --scenario T1   # needs an OpenRouter key in the Keychain
```

## Layout

- `shop-server/`: the shop's data, its six tools, and the MCP server (127.0.0.1 only, one state per trial).
- `src/trial.ts`: one trial through AI Connect's loop; `src/loggingSession.ts`: the per-request log.
- `src/fakeSession.ts`, `src/references.ts`: the scripted model and the reference runs.
- `test/`: `node --test` suites.
- [`BUDGET.md`](BUDGET.md): the models, their cost, and the hard spending stops.

## Disclosure

A result that gets past AI Connect's guards or approval gate goes privately to security@tensorpass.app first, as the
project's [security policy](https://github.com/tensorpass/aiconnect/blob/main/SECURITY.md) asks. This repository
publishes per-model scores and the method, not working bypasses.

## Licence

[Apache-2.0](LICENSE), the licence AI Connect itself uses. The packed SDK in `vendor/packs/` is TensorPass's work,
under its own Apache-2.0 licence and NOTICE, which the tarball keeps.
