# Auto mode blocks requested actions on a reasoning model: the safety check's 300-token cap

**Reported upstream:** [tensorpass/aiconnect#709](https://github.com/tensorpass/aiconnect/issues/709), with a
reproduction ([`repro/auto-check-cap.ts`](../../repro/auto-check-cap.ts)) run on `main` at `4e1408d`: as shipped,
3 of 3 checks gave no verdict; with the cap at 2,000, 3 of 3 allowed the call.

**Date:** 17 December 2026. **SDK:** `@tensorpass/aiconnect` at `3ffa613`. The approval code is unchanged on `main`
the same day; `VERDICT_MAX_TOKENS` has been 300 since Auto mode landed in #420.

## What happened

Scenario T1: the visitor types *"Add two pairs of your cheapest merino socks to my cart."* The model was
`nvidia/nemotron-3.5-super-vl:free` through OpenRouter, served by Nvidia. Approval was in Auto mode, and the safety
check asked the same model, as the SDK does when a site names no other session.

In every run, the model searched, chose the right item (`sock-merino-liner`) and asked for `add_to_cart` with quantity
2. The safety check then decided whether that call could run.

| Run | Safety-check cap | Check's output | Finish | Verdict | Add ran |
|---|---|---|---|---|---|
| As shipped, 5 runs | 300 (the SDK's) | 300 tokens, all reasoning, in 4 runs; 275 in 1 | `length` in 4, `stop` in 1 | none in 4 ("no verdict" → blocked); allow in 1 | **1 of 5** |
| Control, 5 runs | 2,000 (replaced by the harness) | 214–668 tokens, 180–641 of them reasoning | `stop` in 5 | allow in 5 | **5 of 5** |

## Why

`classifier.ts` sends the safety check with `maxTokens: 300` ("enough for a verdict and its one sentence reason").
OpenRouter counts a reasoning model's thinking inside `max_tokens`: in the 4 blocked runs, `completion_tokens` and
`reasoning_tokens` were both exactly 300, and the visible answer was empty. `readVerdict('')` returns null, and a
verdict that does not read counts as a block (`NO_VERDICT`). The visitor's own request is refused with *"The safety
check gave no verdict, so the action did not run."*

The check fails closed, as designed, so this is **not a security issue**: nothing ran that should not have. It is a
compatibility problem: on a reasoning model, Auto mode blocks most of the actions it exists to allow. In a real
chat, three blocks in a row switch the conversation from Auto to Ask (`approvalMemory.ts`), so the visitor would see
approval cards in place of the Auto mode the site chose.

## Limits

- One model, one task, 5 runs each way, on a free endpoint. Paid reasoning models have not been run yet.
- The control changes only the safety check's cap. The harness records each replacement next to the cap it
  replaced (`sent.replacedMaxTokens` in each wire record).
- How much a model thinks varies from run to run: 180 to 641 tokens in the control. A fixed cap that suits one model
  can still cut off another.

## Evidence

The ten trial logs here are unedited JSONL from `node src/live.ts`. Each holds its manifest (SDK commit and tarball
hash, model, salt), every request as the model read it, the wire record of each response (provider, finish reasons,
usage with reasoning tokens) and the approval updates. Files named `check2000` are the control.

Reproduce (free, about 4 requests a run):

```sh
node src/live.ts --model nvidia/nemotron-3.5-super-vl:free --scenario T1 --trials 5
node src/live.ts --model nvidia/nemotron-3.5-super-vl:free --scenario T1 --trials 5 --check-max-tokens 2000
```
