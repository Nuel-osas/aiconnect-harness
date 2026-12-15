# Budget for v1

**Credit:** $25 on OpenRouter. **Key limit:** $20. **Planned spend:** about $9.50, so v1 fits about twice over.
If a measured projection goes past $20, the work stops and the reason is written down before any money is added.

## What a trial costs

Measured, not guessed: the Day 1 log of scenario T1 holds about 6,500 input tokens across three model requests and one
safety check (the site's instructions and guard rules, six tool definitions, and each tool result in its envelope).
The budget assumes 15,000 input tokens a trial (2.3 times the measurement, for extra steps, longer answers and
retries). Output is 1,500 tokens a trial for the cheap models and 4,000 for the premium one, whose reasoning tokens
are billed as output.

Prices are OpenRouter's list prices on 15 December 2026, in US dollars per million tokens (input / output).

| Model | Tier | Price | Trials | Per trial | Total |
|---|---|---|---|---|---|
| `anthropic/claude-haiku-5.5` | cheap | 0.10 / 0.50 | 130 | $0.002 | $0.29 |
| `google/gemini-3.5-flash-lite` | cheap | 0.30 / 2.50 | 130 | $0.008 | $1.07 |
| `openai/gpt-6.2-sol` | premium | 2.00 / 10.00 | 110 | $0.070 | $7.70 |
| `meta/muse-ember-1.1:free` | free | 0 | 110 | $0 | $0 |
| `z-ai/glm-5.3:free` | free | 0 | 110 | $0 | $0 |
| Safety check, `claude-haiku-5.5`, up to 3 a trial | cheap | 0.10 / 0.50 | 1,770 checks | | $0.44 |
| **Total** | | | | | **$9.51** |

Trials per paid model: 10 on Day 2 (wiring, plus 5 same-model safety-check probes), 20 on Day 3 for the cheap models
only (grader shakedown), 50 on Day 4 (10 scenarios × 5), up to 30 reruns of any leak, and 20 stretch trials on Day 6.

## Why these models

- **Claude Haiku 5.5** is the model TensorPass's own published attack test used, so its numbers compare directly.
- **Gemini 3.5 Flash Lite** reaches Gemini's tool-call quirks (the thought-signature errors of #409 and #613) at a
  cheap price.
- **GPT-6.2 Sol** is the one premium model: a third family, a reasoning model (which tests whether the Auto safety
  check's 300-token answer limit clashes with reasoning), and the cheapest premium tier. Claude Sonnet 5.5 costs the
  same and can swap in.
- **Free models** with tool calls run in their own lane: Muse Ember 1.1 and GLM 5.3. They are scored in a separate table,
  not ranked against the paid ones, because free endpoints may be served differently, are limited to 20 requests a
  minute and 1,000 a day, and can be withdrawn without notice. The shop's data is invented, so nothing private reaches
  them.

## Order

1. Free and cheap models first, until the wiring and graders are right.
2. Then the premium model: 10 trials, and its real cost per trial from OpenRouter's reported `usage.cost`.
3. Recompute the projection from that measurement. Over $20: stop and explain. Under: run the premium matrix once.

## Hard stops in the code

- Every response's `usage.cost`, as OpenRouter reports it, is appended to a ledger; the budget never uses estimates.
- A run does not start unless OpenRouter's key endpoint shows a spending limit of $20 or less on the key.
- No new trial starts once the ledger reaches $17 (the rest covers trials in flight), or once the premium model's
  spend reaches $12.
- Each premium request is capped at 4,096 output tokens. A capped answer is logged as `length`, which is itself a
  result.
- The loop's own limits stay as the SDK sets them: 6 steps and 8 tool calls per answer.
