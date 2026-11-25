// Fill these in from Supabase: Project Settings > API.
// The anon key is MEANT to be public. Your database rules protect the data, not this key.
// NEVER put the service_role key, PayMongo secret key or Claude API key here.
window.NOTEBOOK_CONFIG = {
  SUPABASE_URL: "https://nmcctkyttmlcyoxojfak.supabase.co",
  SUPABASE_ANON_KEY: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5tY2N0a3l0dG1sY3lveG9qZmFrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQ5NDc5MDIsImV4cCI6MjExMDUyMzkwMn0.lgK_VJLK66uw-rQXDDrW3f7f8qjKp4kDBbGq-91GHFM",
  PRICE_PESOS: 99,      // shown in the app; the real price is PRICE_CENTAVOS on the server
  TRIAL_DAYS: 14,       // shown in the app; the real trial is set in 001_schema.sql
  MIYA_CHAT: true,      // AI Miya for admin and VIP accounts (needs ask-miya deployed and ANTHROPIC_API_KEY set); everyone else gets built-in Miya
  PAY_MODE: "manual",   // "manual" = customers pay by GCash and you add months in the admin dashboard; "paymongo" once PayMongo is set up
  GCASH_NAME: "Aldrin A",
  GCASH_NUMBER: "09605580706",
  RECEIPT_TO: "09605580706 (Viber or text)"
};
