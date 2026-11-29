// Starts a PayMongo checkout for the signed-in customer and returns the checkout page link.
// Secrets: PAYMONGO_SECRET_KEY, APP_URL, PRICE_CENTAVOS (optional, default 9900), PAYMENT_METHODS (optional).
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { PAYMONGO_API, basicAuth, cors, json } from "../_shared/paymongo.ts";

const MONTH_OPTIONS = [1, 3, 6, 12];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const secretKey = Deno.env.get("PAYMONGO_SECRET_KEY");
    const appUrl = Deno.env.get("APP_URL");
    if (!secretKey || !appUrl) return json({ error: "Payments are not set up yet." }, 500);

    // Who is paying comes from their sign-in token, never from the request body.
    const asUser = createClient(url, anon, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: { user } } = await asUser.auth.getUser();
    if (!user) return json({ error: "Please sign in again." }, 401);

    const body = await req.json().catch(() => ({}));
    const months = MONTH_OPTIONS.includes(Number(body.months)) ? Number(body.months) : 1;
    const price = Math.max(2000, Number(Deno.env.get("PRICE_CENTAVOS") ?? "9900")); // PayMongo minimum is ₱20
    const amount = price * months;
    const methods = (Deno.env.get("PAYMENT_METHODS") ?? "gcash,paymaya,card").split(",").map((s) => s.trim()).filter(Boolean);

    const res = await fetch(`${PAYMONGO_API}/checkout_sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: basicAuth(secretKey) },
      body: JSON.stringify({ data: { attributes: {
        line_items: [{ name: `Notebook Premium, ${months} month${months > 1 ? "s" : ""}`, amount, currency: "PHP", quantity: 1 }],
        payment_method_types: methods,
        description: "Notebook Money Tracker subscription",
        reference_number: crypto.randomUUID(),
        success_url: `${appUrl}?paid=1`,
        cancel_url: `${appUrl}?paid=0`,
        send_email_receipt: true,
        show_description: true,
        show_line_items: true,
        metadata: { user_id: user.id, months: String(months) },
      } } }),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.error("PayMongo checkout error", res.status, JSON.stringify(out));
      return json({ error: "Could not start the payment. Try again in a moment." }, 502);
    }
    const checkoutId: string = out?.data?.id;
    const checkoutUrl: string = out?.data?.attributes?.checkout_url;
    if (!checkoutId || !checkoutUrl) return json({ error: "Could not start the payment." }, 502);

    const admin = createClient(url, service);
    const { error } = await admin.from("payments").insert({ user_id: user.id, checkout_id: checkoutId, amount, months });
    if (error) { console.error(error); return json({ error: "Could not record the payment." }, 500); }

    return json({ url: checkoutUrl });
  } catch (e) {
    console.error(e);
    return json({ error: "Something went wrong." }, 500);
  }
});
