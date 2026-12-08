import { envVar } from "./brand.js";
import type { Deps } from "./deps.js";
import { fetchLimited, parseJson } from "./http.js";
import { asArray, asRecord, asString } from "./text.js";
import type { Report } from "./types.js";

export async function maybeSummarize(report: Report, deps: Deps): Promise<{ text: string; note: string } | null> {
  const anthropic = deps.env.ANTHROPIC_API_KEY;
  const openai = deps.env.OPENAI_API_KEY;
  if (!anthropic && !openai) return null;
  const prompt = [
    "Summarize this security check in two short plain-English sentences.",
    "Use only the JSON. Do not invent indicators, counts, or URLs.",
    "If conclusion is pass and there are no signals, say that no risk signals were found. Do not call that legit or safe.",
    "If conclusion is inconclusive, say the check did not finish. Do not call the target legit, safe, or clean.",
    "If the score is high, say not to install or enter credentials.",
    JSON.stringify({
      target: report.target,
      risk: report.risk,
      verdict: report.verdictLabel,
      conclusion: report.conclusion,
      coverageComplete: report.coverage?.complete ?? false,
      signals: report.signals.map((signal) => ({ id: signal.id, weight: signal.weight, detail: signal.detail })),
      notes: report.notes,
    }),
  ].join("\n");
  try {
    if (anthropic) {
      const text = await anthropicSummary(prompt, anthropic, deps);
      return text ? { text, note: "Summary phrased by Anthropic. The signals above are deterministic and were not chosen by the model." } : null;
    }
    const text = await openaiSummary(prompt, openai ?? "", deps);
    return text ? { text, note: "Summary phrased by OpenAI. The signals above are deterministic and were not chosen by the model." } : null;
  } catch (err) {
    return { text: report.summary, note: `LLM summary failed and the deterministic summary was kept: ${err instanceof Error ? err.message : String(err)}` };
  }
}

async function anthropicSummary(prompt: string, key: string, deps: Deps): Promise<string | null> {
  const response = await fetchLimited("https://api.anthropic.com/v1/messages", deps, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": key,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: deps.env[envVar("LLM_MODEL")] || "claude-haiku-4-5",
      max_tokens: 200,
      messages: [{ role: "user", content: prompt }],
    }),
  });
  if (response.status !== 200) throw new Error(`Anthropic HTTP ${response.status}`);
  const content = asArray(asRecord(parseJson(response.text))?.content);
  const text = content.map((block) => asString(asRecord(block)?.text) ?? "").join("").trim();
  return text || null;
}

async function openaiSummary(prompt: string, key: string, deps: Deps): Promise<string | null> {
  const response = await fetchLimited("https://api.openai.com/v1/chat/completions", deps, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: deps.env[envVar("LLM_MODEL")] || "gpt-4o-mini",
      max_tokens: 200,
      messages: [{ role: "user", content: prompt }],
    }),
  });
  if (response.status !== 200) throw new Error(`OpenAI HTTP ${response.status}`);
  const choices = asArray(asRecord(parseJson(response.text))?.choices);
  const text = asString(asRecord(asRecord(choices[0])?.message)?.content)?.trim();
  return text || null;
}
