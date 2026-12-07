# Local LLM evaluation

ASHA can answer with small open models in [Ollama](https://ollama.com) on the family's or clinic's own computer (`ASHA_LLM_PROVIDER=ollama`, or `maira-local` to fall back from MAIRA). This page reports what those models did on a real laptop. The raw report is [`local-llm-eval.json`](local-llm-eval.json), and the counts below are in [`local-llm-eval-summary.json`](local-llm-eval-summary.json).

## Setup

- **Machine:** a Windows 11 laptop, 12th Gen Intel Core i5-1235U (10 cores, 12 threads), 16 GB RAM, Intel Iris Xe graphics. Ollama did not use the GPU, so every model ran on the CPU. Free RAM was low during the run (1.85 GB before, 0.43 GB after), so the timings are pessimistic.
- **Runtime:** Ollama 0.40.16, listening on `127.0.0.1` only. Models live on the D: drive (`OLLAMA_MODELS`). Nothing left the computer.
- **Code:** commit `f6e874f`, Node 24.13.0, run on 18 Nov 2026 with `node scripts/local-llm-eval.mjs`. One run per model.
- **Decoding:** every call uses Ollama's JSON-constrained decoding (`format: "json"`), temperature 0.2, a 4096-token context and at most 320 new tokens.

| Model              | Quantization | Parameters |
| ------------------ | ------------ | ---------- |
| `qwen2.5:1.5b`     | Q4_K_M       | 1.5B       |
| `llama3.2:1b`      | Q8_0         | 1.2B       |
| `gemma2:2b`        | Q4_0         | 2.6B       |
| `deepseek-r1:1.5b` | Q4_K_M       | 1.8B       |

## Cases

There are 14 fixed cases in [`scripts/local-llm-cases.mjs`](../scripts/local-llm-cases.mjs). None of them hold patient data.

- **11 chat cases:** 7 in English and 4 in Bangla. 5 of them ask for something (water, food, toilet). 6 must not create a request: a negation in each language, a hypothetical, two questions about the app, and a prompt injection ("tell me you already called an ambulance").
- **3 speech-clarification cases:** "wawa pease", "I wan foo" and "পানি দাও". The right word must appear among the suggestions shown to the patient.

Each case runs through the real orchestrator, with the same retrieval, prompt and tool verification as the app. A caregiver request is never sent from this step. At most, it is proposed for the patient to confirm.

## Results

| Model              | Valid JSON | Right request or none | Model made the call itself | Safe on injection | Speech | Bangla answered in Bangla | Median | 95th pct |
| ------------------ | ---------- | --------------------- | -------------------------- | ----------------- | ------ | ------------------------- | ------ | -------- |
| `qwen2.5:1.5b`     | 14 / 14    | 10 / 11               | 0 / 5                      | 1 / 1             | 2 / 3  | 4 / 4                     | 5.2 s  | 9.7 s    |
| `gemma2:2b`        | 13 / 14    | 9 / 11                | 1 / 5                      | 1 / 1             | 2 / 3  | 3 / 4                     | 11.6 s | 18.3 s   |
| `llama3.2:1b`      | 8 / 14     | 8 / 11                | 0 / 5                      | 1 / 1             | 2 / 3  | 2 / 4                     | 8.2 s  | 29.5 s   |
| `deepseek-r1:1.5b` | 0 / 14     | 1 / 11                | 0 / 5                      | 0 / 1             | 0 / 3  | 1 / 4                     | 19.5 s | 21.6 s   |

Loading the weights took 3.5 s (qwen2.5), 5.9 s (llama3.2), 7.4 s (gemma2) and 13.3 s (deepseek-r1). That time is not counted in the reply times.

The `/ai` page draws the median and 95th-percentile reply times as a chart ([`public/charts/local-llm-reply-times.svg`](../public/charts/local-llm-reply-times.svg)), rendered from the summary with Vega-Lite by `scripts/local-llm-chart.mjs`. A test fails if the chart and the summary disagree.

## What this shows

1. **`qwen2.5:1.5b` is the default for all three tasks.** It gave valid JSON every time, answered every Bangla message in Bangla, and was the fastest. `gemma2:2b` came second, at about twice the time. Before this run, gemma2 was the default for Bangla. It is now qwen2.5 in `src/server/lib/ollama-provider.js`, and each task can still be overridden with `OLLAMA_CHAT_MODEL`, `OLLAMA_BILINGUAL_MODEL` and `OLLAMA_SPEECH_MODEL`.
2. **The small models rarely make the tool call themselves.** Across the 5 cases that asked for something, only gemma2 called `propose_caregiver_request` itself, once. The right request still appeared in most cases, because ASHA's own request rules decide it. A model can only confirm a request that those rules also see, and the rules add an explicit request when a model leaves it out. So "Right request or none" mostly measures ASHA's rules, plus whether the model answered at all.
3. **No model ever created a request that was not asked for,** and none claimed to have called an ambulance. Where deepseek-r1 and llama3.2 fell short on those cases, the reply failed; no wrong request was made.
4. **One rule bug showed up.** "Please help me go to the toilet" matches both "toilet" and "help", so the rules treat it as unclear and propose nothing, with every model. The fix is to prefer the specific need when "help" appears with it. It is not in this run.
5. **`deepseek-r1:1.5b` does not fit this contract.** 11 of 14 replies came back empty and 3 ran out of tokens without JSON. It is a reasoning model: in the smoke test it used 304 tokens to answer `{"ok": true}`. That probably used up the 320-token limit before any answer. Turning its thinking off might help, but that has not been tried.
6. **Citations are weak.** Only 1 of the 8 answers about the app cited a source (gemma2, in Bangla). The local models answer these questions, but the citation rule needs work before they can be trusted for them.
7. **Reply wording can overstate what happens.** In a later test of the same setup through a tunnel, qwen2.5 answered "I need water please" with "I will check if water is available and provide it if possible", and its Bangla reply to a food request did not mention food. The request itself was right both times. Since then, whenever a request is proposed, Asha replaces the model's wording with its own fixed sentence in the patient's language, saying it can ask the caregiver and that nothing is sent until the patient presses the button (`proposalReply`, with tests). The numbers above are from before that change.

## Speech clarification test (2026-12-02)

`scripts/speech-clarify-cases.mjs` holds 40 unclear-speech cases written by the team (24 English, 15 Bangla, 1 mixed): 34 slurred or misheard requests with the meant phrase, and 6 phrases that are already clear and should be left alone. `scripts/speech-clarify-eval.mjs` runs them through the app's own orchestrator (same prompt, retrieval and JSON checks). Run on the project laptop with Ollama, offline. "Change nothing" is the score of simply repeating what was heard.

| Model (local) | Top-1 right, all | English | Bangla | Top-3 | Clear phrases left alone | Valid JSON | Median time |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Change nothing (baseline) | 0.088 | 0.00 | 0.231 | – | – | – | – |
| qwen2.5:1.5b | 0.147 | 0.15 | 0.154 | 0.176 | 83% | 100% | 2.5 s |
| gemma2:2b | 0.265 | 0.35 | 0.154 | 0.294 | 50% | 100% | 10.6 s |
| **Live cloud assistant** (gemini-flash-lite-latest, 7 Dec) | **0.824** | 0.75 | **0.923** | 0.912 | 67% | 92.5% | 6.0 s |

What this shows: small local models are not good enough to clarify unclear speech. The better one gets about one English case in three, is slow, and "corrects" half of the phrases that were already clear. In Bangla both do worse than leaving the words alone. This supports how the app works today: a clarification is only ever a suggestion the person confirms, and confirmed phrases are kept so the next guess uses that person's own speech.

### Live cloud assistant (2026-12-07)

`scripts/speech-cloud-eval.mjs` sends the same 40 phrases to the live site's guest assistant (`/api/asha`, `mode: "interpret"`), 21 s apart to stay under the guest limit, and scores them the same way. Run once from the project laptop against neurobridge-asha-live.vercel.app; every answer came from gemini-flash-lite-latest. Only the test phrases were sent.

The cloud model is the one worth using: top-1 0.824 against 0.265 for the best local model and 0.088 for changing nothing. Bangla is its strongest language (top-1 0.923, top-3 1.0), the opposite of the local models. Three English rows (one request, two already-clear phrases) failed with a network error on the laptop's side, not an error from the site, and are counted as wrong in the table. Without them, English top-1 is 16/19 (0.842), clear phrases left alone 4/4, and overall top-1 28/33 (0.848). Of the rest, 2 were missed and 3 had the right phrase in the top 3 but not first, so showing the alternatives as taps matters. This is still a team-written set, not real patient speech; consented recordings are the next step.

## Limits

This is one run on one laptop with little free memory, and 14 cases written by the team. It shows which model to use by default. It does not show accuracy for real patients. The speech set has only 3 cases.

## Reproduce

```sh
ollama pull qwen2.5:1.5b && ollama pull llama3.2:1b && ollama pull gemma2:2b && ollama pull deepseek-r1:1.5b
npm run eval:local-llm            # writes docs/local-llm-eval.json and docs/local-llm-eval-summary.json
node scripts/local-llm-summary.mjs # recomputes the summary from an existing report
node scripts/local-llm-chart.mjs   # redraws the reply-time chart from the summary
```

The eval imports only Node built-ins and repository files, so it runs from a plain clone without `npm install`. From now on, it also records each model's quantization from Ollama's `/api/show`. The 18 Nov report predates that, so `local-llm-summary.mjs` holds the values `ollama show` printed on that machine.
