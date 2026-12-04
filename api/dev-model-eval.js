// 一時的なモデル比較用（プレビューだけで動く）。マージ前に削除する
import { generateFortune } from "../lib/fortune/index.js";
import { modelOverride } from "../lib/fortune/openaiClient.js";

export const config = { maxDuration: 300 };

const PRICE = { "gpt-4.1": [2, 0.5, 8], "gpt-4.1-mini": [0.4, 0.1, 1.6], "gpt-6-luna": [0.1, 0.01, 0.5], "gpt-6.1-terra": [1, 0.05, 5], "gpt-6.2-sol": [2, 0.1, 10] };

// 架空の相談
const INTAKE = {
  version: "1.3", persona: { name: "みお" },
  user: { birthday: "1999-04-12", gender: "女性", birth_time: null, birth_prefecture: "東京都", mbti: "INFP" },
  partner: { birthday: "1997-10-03", gender: "男性", birth_prefecture: null, age_range: "26〜28", birth_time: null, mbti: "ESTP",
    relation: "片思い（マッチングアプリで知り合って2回デートした）", recent_event: "2回目のデートの後、既読はつくのに返信が1日以上来なくなった" },
  concern: { free_text: "このまま連絡を待つべきか、自分から誘うべきか知りたい。前の恋で急に連絡が来なくなったことがあって、また同じになるのが怖い。" },
  derived: { user_mini_reading: null, partner_mini_reading: null },
  meta: { session_id: "eval" },
};

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opt = {}) => {
  const st = modelOverride.getStore();
  if (!st || !String(url).includes("api.openai.com")) return realFetch(url, opt);
  const b = JSON.parse(opt.body);
  const r = await realFetch(url, opt);
  if (r.ok) r.clone().json().then((j) => { st.__calls.push({ model: b.model, effort: b.reasoning_effort || "", usage: j.usage }); }).catch(() => {});
  return r;
};

async function run(key, cfg, mode, intake) {
  const [model, effort = ""] = cfg.split(":");
  const st = { [key]: { model, effort }, __calls: [] };
  const t0 = Date.now();
  let out, error;
  try { out = await modelOverride.run(st, () => generateFortune({ mode, intake: structuredClone(intake), req: { headers: {} } })); }
  catch (e) { error = String(e?.openaiBody || e).slice(0, 400); }
  await new Promise((r) => setTimeout(r, 50));
  const p = PRICE[model];
  const yen = p ? Math.round(st.__calls.reduce((a, c) => { const u = c.usage || {}; const cached = u.prompt_tokens_details?.cached_tokens || 0; return a + ((u.prompt_tokens - cached) * p[0] + cached * p[1] + u.completion_tokens * p[2]) / 1e6; }, 0) * 150 * 100) / 100 : null;
  const text = out?.content || "";
  return { cfg, mode, ms: Date.now() - t0, chars: text.length, calls: st.__calls.length, yen, error, out: text };
}

const kv = async (cmd) => {
  const r = await realFetch(`${process.env.KV_REST_API_URL}`, { method: "POST", headers: { Authorization: `Bearer ${process.env.KV_REST_API_TOKEN}` }, body: JSON.stringify(cmd) });
  return (await r.json()).result;
};
const save = (k, v) => kv(["SET", `eval:baya:${k}`, JSON.stringify(v), "EX", 172800]);
const load = async (k) => { const s = await kv(["GET", `eval:baya:${k}`]); return s ? JSON.parse(s) : null; };

export default async function handler(req, res) {
  if (process.env.VERCEL_ENV !== "preview") return res.status(404).end();
  const q = req.query || {};
  try {
    if (q.get) return res.status(200).json((await load(q.get)) || { missing: q.get });
    if (!process.env.EVAL_RUN_ENABLED && q.lock) return res.status(403).json({ error: "locked" });
    const cfg = String(q.cfg || "");
    if (q.step === "mini") {
      const [u, p] = await Promise.all([run("FREE", cfg, "mini_user", INTAKE), run("FREE", cfg, "mini_partner", INTAKE)]);
      const r = { cfg, user: u, partner: p };
      await save(`mini:${cfg}`, r); return res.status(200).json(r);
    }
    const mini = await load(`mini:${q.src}`);
    if (!mini) return res.status(400).json({ error: "no mini " + q.src });
    const intake = { ...INTAKE, derived: { user_mini_reading: mini.user.out, partner_mini_reading: mini.partner.out } };
    if (q.step === "free") { const r = await run("FREE", cfg, "free_report", intake); await save(`free:${cfg}:${q.src}`, r); return res.status(200).json(r); }
    if (q.step === "paid") { const mode = String(q.mode || "paid_1980"); const r = await run("PAID", cfg, mode, intake); await save(`${mode}:${cfg}:${q.src}`, r); return res.status(200).json(r); }
    return res.status(400).json({ error: "step" });
  } catch (e) {
    return res.status(500).json({ error: String(e).slice(0, 400) });
  }
}
