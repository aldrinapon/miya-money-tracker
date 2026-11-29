// Helpers shared by the payment functions. No secrets live in this file;
// they come from Supabase secrets (supabase secrets set ...).

export const PAYMONGO_API = "https://api.paymongo.com/v1";

export function basicAuth(secretKey: string): string {
  return "Basic " + btoa(secretKey + ":");
}

// "t=1700000000,te=abc...,li=" -> { t: "1700000000", te: "abc...", li: "" }
export function parseSignatureHeader(header: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of header.split(",")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// PayMongo signs "<timestamp>.<raw body>" with HMAC-SHA256 using the webhook's secret.
// Test events carry the signature in "te", live events in "li".
export async function verifyPaymongoSignature(opts: {
  header: string; rawBody: string; secret: string; live: boolean; nowSeconds?: number; toleranceSeconds?: number;
}): Promise<{ ok: boolean; reason?: string }> {
  const parts = parseSignatureHeader(opts.header || "");
  const given = opts.live ? parts.li : parts.te;
  if (!parts.t || !given) return { ok: false, reason: "missing signature" };
  const now = opts.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(parts.t)) > (opts.toleranceSeconds ?? 600)) return { ok: false, reason: "too old" };
  const expected = await hmacHex(opts.secret, `${parts.t}.${opts.rawBody}`);
  return sameText(expected, given) ? { ok: true } : { ok: false, reason: "signature mismatch" };
}

export const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}
