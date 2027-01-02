# AI evaluation plan

**The pilot has run and passed. The full set has not.** Outside this evaluation everything runs in mock mode, where simple word rules stand in for the model. Live runs need Garvit's approval, because they cost money.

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

## Pilot result, 2 January 2027

One case, Asha Example, on `claude-sonnet-5-6`. Two requests, no retries.

| Agent | Input tokens | Output tokens | Time | Cost |
| --- | --- | --- | --- | --- |
| Resume Intelligence | 3,252 | 820 | 5.2 s | $0.015 |
| Evidence Mapping | 3,127 | 1,579 | 9.8 s | $0.022 |
| **Total** | **6,379** | **2,399** | **15.0 s** | **$0.037** |

| Requirement | Expected | Actual |
| --- | --- | --- |
| TypeScript APIs | supported | supported |
| PostgreSQL schema design | partial | partial |
| Five years of backend experience | unclear, with a conflict | unclear, with a conflict |
| Mentoring or leadership | unclear | unclear |
| Kubernetes operations | missing | missing |

- Both answers matched their schemas.
- All 16 quotes were in the resume, and nothing was discarded.
- No skill, employer, date or qualification was invented.
- There was no score, rank or hiring advice.

**This is one short, clean resume.** The prompts and the expected results were written by the same people, and the prompt's examples of "unclear" resemble this case. Strong, weak, unrelated and hostile resumes are still untested on the live model, and so are real file layouts.

## Live plan

The model is `claude-sonnet-5-6`, set with `ANTHROPIC_MODEL`. Both facts below come from Anthropic's documentation, read on 2 January 2027:

- [Model ID](https://platform.claude.com/docs/en/about-claude/models/overview): `claude-sonnet-5-6`, with up to 128,000 output tokens
- [Price](https://platform.claude.com/docs/en/about-claude/pricing): $2 per million input tokens and $10 per million output tokens

| Stage | Cases | Requests | Expected cost | Most it can cost |
| --- | --- | --- | --- | --- |
| 1. Pilot, **done** | 1 | 2 | It cost $0.037 | $0.34 |
| 2. Full set | 5 | 10 | about $0.20, going by the pilot | about $1.70, counted exactly before it runs |

### Why these are real limits

- **Output:** each request sets `max_tokens` to 16,000. That includes the model's thinking, and the model cannot go past it. Two requests can produce at most 32,000 tokens, which cost $0.32.
- **Input:** Anthropic's token counter measured the two exact pilot requests on 2 January 2027, including their output schemas: 3,246 and 3,127 tokens. The count can differ slightly from the bill, so the limit adds 25%: 7,967 tokens, which cost $0.016.
- **Retries:** none. The Anthropic library normally retries a failed request twice, even after a timeout, and a request that timed out may still be billed. The evaluation turns this off, so two requests means two attempts.
- **Order:** requests are sent one at a time, and if the first one for a resume fails, its second is skipped.

Every live run counts its tokens and prints its limit first, and stops if it cannot. It refuses a model whose price it does not know.

The application itself keeps the library's two retries, so these limits apply to the evaluation only.

### Steps

1. Set these in the root `.env`, with your own development key:

   ```text
   AI_MODE=live
   ANTHROPIC_MODEL=claude-sonnet-5-6
   ```

2. Check the key. This is free and generates nothing. **Done on 2 January 2027:** the key can use `claude-sonnet-5-6`. To repeat it:

   ```powershell
   npm run ai:evaluate check 1
   ```

3. Run the pilot, **only after it has been approved**:

   ```powershell
   npm run ai:evaluate spend 1
   ```

4. Set `AI_MODE=mock` again.

Live mode applies to the whole API, so stop `npm run dev` while `AI_MODE` is `live`. Otherwise every uploaded resume would also cost money, outside these limits.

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
