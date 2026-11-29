// Receives PayMongo events. Deploy with --no-verify-jwt (PayMongo cannot send a Supabase token);
// the PayMongo signature check below is what protects it.
// Secrets: PAYMONGO_SECRET_KEY, PAYMONGO_WEBHOOK_SECRET, PAYMONGO_LIVE ("true" in live mode).
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { PAYMONGO_API, basicAuth, verifyPaymongoSignature } from "../_shared/paymongo.ts";

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Use POST", { status: 405 });
  const raw = await req.text();

  const check = await verifyPaymongoSignature({
    header: req.headers.get("paymongo-signature") ?? "",
    rawBody: raw,
    secret: Deno.env.get("PAYMONGO_WEBHOOK_SECRET") ?? "",
    live: Deno.env.get("PAYMONGO_LIVE") === "true",
  });
  if (!check.ok) return new Response("Invalid signature", { status: 400 });

  let event: any;
  try { event = JSON.parse(raw); } catch { return new Response("Bad JSON", { status: 400 }); }
  const type = event?.data?.attributes?.type;
  if (type !== "checkout_session.payment.paid") return new Response("ignored", { status: 200 });

  const sessionId: string | undefined = event?.data?.attributes?.data?.id;
  if (!sessionId?.startsWith("cs_")) return new Response("no session", { status: 200 });

  // Ask PayMongo directly instead of trusting the event body, then add up what was really paid.
  const secretKey = Deno.env.get("PAYMONGO_SECRET_KEY")!;
  const res = await fetch(`${PAYMONGO_API}/checkout_sessions/${encodeURIComponent(sessionId)}`, {
    headers: { Accept: "application/json", Authorization: basicAuth(secretKey) },
  });
  if (!res.ok) { console.error("Could not confirm session", sessionId, res.status); return new Response("retry", { status: 500 }); }
  const session = (await res.json())?.data;
  const paid = (session?.attributes?.payments ?? [])
    .filter((p: any) => p?.attributes?.status === "paid")
    .reduce((sum: number, p: any) => sum + Number(p?.attributes?.amount ?? 0), 0);
  if (paid <= 0) return new Response("not paid yet", { status: 200 });

  // mark_payment_paid only counts each checkout once and refuses underpayments.
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data, error } = await db.rpc("mark_payment_paid", { p_checkout: sessionId, p_amount: paid });
  if (error) { console.error(error); return new Response("retry", { status: 500 }); }
  console.log(data ? `Subscription extended for ${sessionId}` : `Nothing to do for ${sessionId}`);
  return new Response("ok", { status: 200 });
});
