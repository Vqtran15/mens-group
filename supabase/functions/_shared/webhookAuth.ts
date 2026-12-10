// The push functions are called by database triggers / pg_cron via pg_net
// using the project's *public* anon key, which anyone can read out of the
// web app. That alone would let anyone replay a real message/reaction id
// at these endpoints and spam a group with duplicate notifications. The
// callers now also send an x-webhook-secret header read from Supabase
// Vault (see migration 0055_push_webhook_secret.sql); this checks it.
//
// Enforced only once PUSH_WEBHOOK_SECRET is set on the functions, so the
// rollout can be: create the Vault secret -> apply the migration (callers
// start sending the header) -> set the function secret -> redeploy,
// without any window where real notifications are rejected.
export function isAuthorizedWebhook(req: Request): boolean {
  const expected = Deno.env.get("PUSH_WEBHOOK_SECRET");
  if (!expected) return true;
  const provided = req.headers.get("x-webhook-secret") ?? "";
  if (provided.length !== expected.length) return false;
  // Constant-time compare so the secret can't be recovered via timing.
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

export function unauthorizedResponse(): Response {
  return Response.json({ error: "unauthorized" }, { status: 401 });
}
