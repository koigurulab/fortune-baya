// /lib/fortune/openaiClient.js
import { AsyncLocalStorage } from "node:async_hooks";

// モデルは環境変数で差し替えられる（gpt-4.1 / gpt-4.1-mini は2027/1/14にAPIで提供終了）
//   FORTUNE_FREE_MODEL / FORTUNE_FREE_EFFORT … ミニ鑑定と無料鑑定
//   FORTUNE_PAID_MODEL / FORTUNE_PAID_EFFORT … 有料鑑定
//   推論レベル：none / low / medium / high / xhigh / max（gpt-5 / gpt-6 / o系のみ）
export const MODEL_DEFAULTS = {
  FREE: { model: "gpt-6-luna", effort: "low" },
  PAID: { model: "gpt-6-luna", effort: "medium" },
};
const REASONING_RE = /^(gpt-5|gpt-6|o\d)/;
const REASONING_ROOM = 4000; // 推論レベルが none 以外の時、上限に足す分（推論のトークンも上限に含まれる）
export const isReasoningModel = (m) => REASONING_RE.test(m);

// 比較の時だけ、呼び出しごとにモデルを差し替える（ふだんは空）
export const modelOverride = new AsyncLocalStorage();

export function modelForMode(mode) {
  const key = String(mode || "").startsWith("paid_") ? "PAID" : "FREE";
  const o = modelOverride.getStore()?.[key];
  if (o) return { model: o.model, effort: isReasoningModel(o.model) ? o.effort || "" : "" };
  const d = MODEL_DEFAULTS[key];
  const model = (process.env[`FORTUNE_${key}_MODEL`] || "").trim() || d.model;
  const envEffort = (process.env[`FORTUNE_${key}_EFFORT`] || "").trim();
  const effort = envEffort || (model === d.model ? d.effort : isReasoningModel(model) ? "low" : "");
  return { model, effort: isReasoningModel(model) ? effort : "" };
}

function params({ model, effort }, maxTokens, temperature) {
  if (isReasoningModel(model)) {
    const p = { max_completion_tokens: !effort || effort === "none" ? maxTokens : maxTokens + REASONING_ROOM };
    if (effort) p.reasoning_effort = effort;
    return p; // temperature は渡せない
  }
  return { max_tokens: maxTokens, temperature };
}

export async function callChatCompletions({
  apiKey,
  model,
  effort = "",
  system,
  prompt,
  maxTokens,
  temperature,
  timeoutMs = 120000,
  requestId = "",
}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const call = (b) => fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(b),
      signal: controller.signal,
    });
    const body = {
      model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: prompt },
      ],
      ...params({ model, effort }, maxTokens, temperature),
    };
    let openaiRes = await call(body);
    // 推論レベルがそのモデルで使えない時（例：gpt-6.2-sol は none 不可）は、low にして1回だけやり直す
    if (openaiRes.status === 400 && body.reasoning_effort && body.reasoning_effort !== "low") {
      const text = await openaiRes.text();
      if (/reasoning/i.test(text)) {
        console.warn("[fortune] reasoning_effort not supported, retry with low:", model, body.reasoning_effort);
        openaiRes = await call({ ...params({ model, effort: "low" }, maxTokens, temperature), model, messages: body.messages });
      } else {
        openaiRes = new Response(text, { status: 400 });
      }
    }

    if (!openaiRes.ok) {
      const text = await openaiRes.text();
      const err = new Error(`OpenAI API error (status ${openaiRes.status})`);
      err.statusCode = 500;
      err.openaiStatus = openaiRes.status;
      err.openaiBody = text.slice(0, 2000);
      err.requestId = requestId;
      throw err;
    }

    const data = await openaiRes.json();
    const content =
      data?.choices?.[0]?.message?.content ||
      "すみませんね。ちょっと電波が乱れたみたいです。もう一回だけお願いできますか？";

    return content;
  } catch (err) {
    // AbortController timeout
    const msg = String(err?.stack || err);
    if (msg.includes("AbortError") || msg.includes("aborted")) {
      const e = new Error("Upstream timeout");
      e.statusCode = 504;
      e.detail = msg.slice(0, 2000);
      e.requestId = requestId;
      throw e;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
