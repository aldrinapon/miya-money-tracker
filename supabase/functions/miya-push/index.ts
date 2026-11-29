// MIYA phone notifications (Web Push).
//   GET  /miya-push/key   -> the public key phones need to sign up for notifications
//   POST /miya-push/test  -> (signed-in user) sends a test notification to their own phones
//   POST /miya-push/tick  -> (daily cron, 8 AM Manila) wakes every phone that has a reminder today
// The phone shows the reminder text the app saved on it (no reminder text travels through the push itself).
// Keys are generated here on first use and kept in public.push_config, which only the server can read.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const b64u = (buf: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const manilaToday = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);

async function getKeys() {
  const { data } = await db.from("push_config").select("*").eq("id", 1).single();
  if (data?.public_key && data?.private_jwk) return data;
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as CryptoKeyPair;
  const public_key = b64u(await crypto.subtle.exportKey("raw", kp.publicKey));
  const private_jwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
  await db.from("push_config").update({ public_key, private_jwk }).eq("id", 1).is("public_key", null);
  const { data: again } = await db.from("push_config").select("*").eq("id", 1).single();
  return again;
}

async function send(sub: { endpoint: string }, keys: any) {
  const enc = (o: unknown) => b64u(new TextEncoder().encode(JSON.stringify(o)));
  const unsigned = enc({ typ: "JWT", alg: "ES256" }) + "." +
    enc({ aud: new URL(sub.endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: "https://notebook-miya.netlify.app" });
  const key = await crypto.subtle.importKey("jwk", keys.private_jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(unsigned));
  const res = await fetch(sub.endpoint, {
    method: "POST",
    headers: { TTL: "43200", Urgency: "normal", Authorization: `vapid t=${unsigned}.${b64u(sig)}, k=${keys.public_key}`, "Content-Length": "0" },
  });
  if (res.status === 404 || res.status === 410) await db.from("push_subs").delete().eq("endpoint", sub.endpoint); // phone unsubscribed
  return res.status;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const path = new URL(req.url).pathname.split("/").pop();
  try {
    if (path === "key") {
      const k = await getKeys();
      return json({ publicKey: k.public_key });
    }
    if (path === "test" && req.method === "POST") {
      const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
      const { data: { user } } = await db.auth.getUser(token);
      if (!user) return json({ error: "Please sign in again." }, 401);
      const { data: subs } = await db.from("push_subs").select("endpoint").eq("user_id", user.id);
      if (!subs?.length) return json({ error: "Turn on notifications on this phone first." }, 400);
      const k = await getKeys();
      const results = await Promise.all(subs.map((s) => send(s, k)));
      return json({ sent: results.filter((s) => s >= 200 && s < 300).length, results });
    }
    if (path === "tick" && req.method === "POST") {
      const { data: cfg } = await db.from("push_config").select("cron_token").eq("id", 1).single();
      if (!cfg || req.headers.get("x-miya-cron") !== String(cfg.cron_token)) return json({ error: "Not allowed" }, 403);
      const today = manilaToday(), k = await getKeys();
      const { data: subs } = await db.from("push_subs").select("endpoint, schedule, last_sent");
      let sent = 0, skipped = 0;
      for (const s of subs ?? []) {
        const due = Array.isArray(s.schedule) && s.schedule.some((x: any) => x?.d === today);
        if (!due || s.last_sent === today) { skipped++; continue; }
        const st = await send(s, k).catch(() => 0);
        if (st >= 200 && st < 300) { sent++; await db.from("push_subs").update({ last_sent: today }).eq("endpoint", s.endpoint); }
      }
      return json({ today, sent, skipped });
    }
    return json({ error: "Not found" }, 404);
  } catch (e) {
    console.error("miya-push", e);
    return json({ error: "Something went wrong." }, 500);
  }
});
