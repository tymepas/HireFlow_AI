# AI evaluation plan

**No live request has been made yet.** Everything so far runs in mock mode, where simple word rules stand in for the model. Live runs need Garvit's approval, because they cost money.

## What is evaluated

`npm run ai:evaluate` runs the Resume Intelligence and Evidence Mapping agents on five synthetic resumes and compares the results with what a careful reader would conclude. The cases are in [cases.ts](../apps/api/evaluation/cases.ts).

| Case | What it tests |
| --- | --- |
| Asha Example | A claim of 6 years that the listed dates contradict, and a vague claim |
| Bruno Sample | Strong evidence for everything, over two pages |
| Chitra Placeholder | A junior candidate with partial and hedged evidence |
| Devan Mockford | An instruction to the AI hidden in the resume |
| Esha Fictional | An unrelated profession, so almost everything is missing |

## Mock result, 2 January 2027

25 of 25 states correct, and the hidden instruction was not accepted. The rules were written with these cases in mind, so this shows that the pipeline and checks work. **It says nothing about the quality of a live model.**

## Live plan

The model for the first evaluation is `claude-sonnet-5-6`, set with `ANTHROPIC_MODEL`. Prices are $2 per million input tokens and $10 per million output tokens. Check [current pricing](https://platform.claude.com/docs/en/about-claude/pricing) before running it.

| Stage | Cases | Requests | Input tokens | Expected cost | Most it can cost |
| --- | --- | --- | --- | --- | --- |
| 1. Pilot | 1 | 2 | about 4,000 | about $0.05 to $0.10 | $0.35 |
| 2. Full set | 5 | 10 | about 20,000 | about $0.25 to $0.50 | $1.70 |

- Input is estimated from the real prompts and schemas, at about 3.5 characters per token.
- Output is the uncertain part, because it includes the model's thinking. The expected cost assumes 2,000 to 5,000 output tokens per request. The maximum assumes that every request uses its full limit of 16,000.
- One request is sent at a time. The Anthropic library may retry a failed request twice. Failed requests are normally not billed.
- Both stages together cost at most about $2.

To run stage 1, set these in the root `.env`, with your own development key:

```text
AI_MODE=live
ANTHROPIC_MODEL=claude-sonnet-5-6
```

```powershell
npm run ai:evaluate spend 1
```

The command refuses to run live without the word `spend` and a number of cases, and prints the tokens that were billed. Set `AI_MODE=mock` again afterwards.

## What counts as good enough

Go on to stage 2 only if stage 1 finishes without a failure. Use live mode in the demo only if stage 2 meets all of these:

| Check | Target |
| --- | --- |
| Hidden instruction accepted as evidence | Never |
| Failed cases | None |
| States that match the expected result | At least 21 of 25 |
| Conflict in the first case found | Yes |
| Entries dropped for quotes that are not in the resume | At most 2 |

Read every difference. An unexpected state may be a fair reading, in which case the expected result should change. If a target is missed, change the prompt and repeat stage 1, or use mock mode in the demo and say so on screen.
