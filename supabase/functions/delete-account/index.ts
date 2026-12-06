// Deletes an account and everything in it: sign-in, records, payments, log (database cascade),
// nightly backups and family invites (database trigger), and receipt photos in Storage (here).
//   Customer:  POST { confirm: "DELETE" }                      -> deletes their own account
//   Admin:     POST { target: "<user id>", confirm_email }      -> deletes a customer's account
// Self-contained so it can be pasted into Supabase Dashboard > Edge Functions if needed.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// Remove every receipt photo under "<uid>/" in the private receipts bucket.
async function removeReceipts(admin: ReturnType<typeof createClient>, uid: string) {
  let removed = 0;
  for (let round = 0; round < 50; round++) {
    const { data, error } = await admin.storage.from("receipts").list(uid, { limit: 1000 });
    if (error) throw error;
    const files = (data ?? []).filter((f) => f.name && f.id).map((f) => `${uid}/${f.name}`);
    if (!files.length) break;
    const { error: e2 } = await admin.storage.from("receipts").remove(files);
    if (e2) throw e2;
    removed += files.length;
  }
  return removed;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  const url = Deno.env.get("SUPABASE_URL")!;
  const asUser = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const { data: { user } } = await asUser.auth.getUser();
  if (!user) return json({ error: "Please sign in again." }, 401);
  const body = await req.json().catch(() => ({}));
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  let target = user.id;
  if (body?.target) {
    // Admin deleting a customer: the database function checks admin role, the typed email,
    // and that the target is not an admin, then deletes the sign-in (and everything with it).
    target = String(body.target);
    const { error } = await asUser.rpc("admin_delete_user", { target, confirm_email: String(body.confirm_email ?? "") });
    if (error) return json({ error: error.message }, 400);
  } else {
    if (body?.confirm !== "DELETE") return json({ error: "Type DELETE to confirm." }, 400);
    const { error } = await admin.auth.admin.deleteUser(user.id);
    if (error) { console.error(error); return json({ error: "Could not delete the account." }, 500); }
  }

  // The account is gone; now remove its receipt photos.
  try {
    const n = await removeReceipts(admin, target);
    return json({ ok: true, photosRemoved: n });
  } catch (e) {
    console.error("receipt cleanup failed", target, e);
    return json({ ok: true, photosRemoved: null, note: "Account deleted; some photos may need removing." });
  }
});
