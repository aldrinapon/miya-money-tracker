// AI Miya chat for ADMIN and VIP accounts only. Works with Claude OR Google Gemini, whichever key you add.
// Everyone else gets the free built-in Miya inside the app, which never calls this function.
// Secrets (add ONE key):
//   ANTHROPIC_API_KEY  -> Claude (MIYA_MODEL optional, default claude-haiku-5-5)
//   GEMINI_API_KEY     -> Google Gemini (GEMINI_MODEL optional, default gemini-flash-lite-latest)
//   MIYA_DAILY_LIMIT   -> optional, messages per VIP per day (default 40)
// If both keys are set, Claude is used.
// Self-contained on purpose, so it can be pasted into Supabase Dashboard > Edge Functions > Deploy a new function > Via editor.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// Lets AI Miya answer everyday topics too, not only money (admin and VIP only).
const SYSTEM = "You are Miya, a cheerful Shih Tzu and the friendly assistant inside the MIYA (Money In Your Account) app. " +
  "Your specialty is the person's money, but you may also answer any everyday, non-money question (general knowledge, explanations, recipes, school or work help, writing or translating messages, life tips), even if the first message focuses on money. " +
  "Reply in the person's language (English, Filipino or Taglish), short and warm. If unsure of a fact, say so. For medical, legal or safety matters, give general information and suggest a professional. Don't help with anything harmful or illegal. " +
  "Always reply in the JSON shape the app asks for, with \"add\": [] when there is nothing to record.";

const used = new Map<string, { day: string; n: number }>(); // simple per-instance daily limit

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  const key = Deno.env.get("ANTHROPIC_API_KEY"), gkey = Deno.env.get("GEMINI_API_KEY");
  if (!key && !gkey) return json({ error: "Chat is not set up.", code: "sampling_disabled" }, 503);

  const url = Deno.env.get("SUPABASE_URL")!;
  const asUser = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const { data: { user } } = await asUser.auth.getUser();
  if (!user) return json({ error: "Please sign in again.", code: "session_expired" }, 401);

  // Only admins and VIP accounts get the AI. The database decides, not the app.
  const { data: me } = await asUser.from("profiles").select("role, vip").eq("id", user.id).single();
  if (!me || !(me.role === "admin" || me.vip === true)) return json({ error: "AI chat is for VIP accounts.", code: "not_granted" }, 403);

  const day = new Date().toISOString().slice(0, 10), limit = Number(Deno.env.get("MIYA_DAILY_LIMIT") ?? "40");
  const u = used.get(user.id);
  const n = u && u.day === day ? u.n : 0;
  if (me.role !== "admin" && n >= limit) return json({ error: "Daily chat limit reached.", code: "rate_limited" }, 429);
  used.set(user.id, { day, n: n + 1 });

  const body = await req.json().catch(() => ({}));

  // Receipt reading: { receipt: { data: <base64 jpeg/png/webp>, type }, cats: [[id, name], ...] } -> JSON text
  if (body?.receipt?.data) {
    const type = ["image/jpeg", "image/png", "image/webp"].includes(body.receipt.type) ? body.receipt.type : "image/jpeg";
    const data = String(body.receipt.data);
    if (data.length > 2_800_000) return json({ error: "That photo is too big." }, 413);
    const cats = Array.isArray(body.cats) ? body.cats.slice(0, 40).map((c: any) => `${String(c?.[0]).slice(0, 30)} = ${String(c?.[1]).slice(0, 40)}`).join("; ") : "";
    const ask = "Read this receipt (Philippines, pesos). Reply with ONLY JSON: " +
      '{"store": string|null, "total": number|null, "date": "YYYY-MM-DD"|null, "category": string|null, "items": string|null}. ' +
      "total = the final amount paid (after VAT/discounts). items = a few words about what was bought. " +
      (cats ? `category must be one of these ids: ${cats}.` : "") + " If it isn't a receipt, use null for everything.";
    let rtext = "";
    if (key) {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({ model: Deno.env.get("MIYA_MODEL") ?? "claude-haiku-5-5", max_tokens: 300,
          messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: type, data } }, { type: "text", text: ask }] }] }),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) { console.error("Claude receipt error", res.status, JSON.stringify(out)); return json({ error: "Miya couldn't read it.", code: "upstream_error" }, 502); }
      rtext = (out?.content ?? []).filter((c: any) => c?.type === "text").map((c: any) => c.text).join("");
    } else {
      const model = Deno.env.get("GEMINI_MODEL") ?? "gemini-flash-lite-latest";
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": gkey!, "content-type": "application/json" },
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ inline_data: { mime_type: type, data } }, { text: ask }] }],
          generationConfig: { maxOutputTokens: 300, responseMimeType: "application/json" } }),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) { console.error("Gemini receipt error", res.status, JSON.stringify(out)); return json({ error: "Miya couldn't read it.", code: "upstream_error" }, 502); }
      rtext = (out?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p?.text ?? "").join("");
    }
    return json({ text: rtext });
  }

  const turns = Array.isArray(body?.messages) ? body.messages : [];
  const messages = turns
    .filter((m: any) => (m?.role === "user" || m?.role === "assistant") && typeof m?.content === "string" && m.content.trim())
    .slice(-12)
    .map((m: any) => ({ role: m.role, content: String(m.content).slice(0, 60000) }));
  if (!messages.length || messages[messages.length - 1].role !== "user") return json({ error: "Nothing to answer." }, 400);

  let text = "";
  if (key) {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: Deno.env.get("MIYA_MODEL") ?? "claude-haiku-5-5", max_tokens: 700, system: SYSTEM, messages }),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) { console.error("Claude API error", res.status, JSON.stringify(out)); return json({ error: "Miya can't answer right now.", code: "upstream_error" }, 502); }
    text = (out?.content ?? []).filter((c: any) => c?.type === "text").map((c: any) => c.text).join("");
  } else {
    const model = Deno.env.get("GEMINI_MODEL") ?? "gemini-flash-lite-latest";
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": gkey!, "content-type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM }] },
        contents: messages.map((m: any) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
        generationConfig: { maxOutputTokens: 700, responseMimeType: "application/json" },
      }),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) { console.error("Gemini API error", res.status, JSON.stringify(out)); return json({ error: "Miya can't answer right now.", code: "upstream_error" }, 502); }
    text = (out?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p?.text ?? "").join("");
  }
  return json({ text });
});
