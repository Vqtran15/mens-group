import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("group_id")
    .eq("id", user.id)
    .single();

  const { endpoint, p256dh, auth } = await request.json();
  if (typeof endpoint !== "string" || typeof p256dh !== "string" || typeof auth !== "string") {
    return NextResponse.json({ error: "invalid subscription" }, { status: 400 });
  }

  // A push endpoint belongs to one browser install, not one account. If a
  // different account last registered it on this device (signed out before
  // sign-out cleaned up subscriptions, or never signed out at all), RLS
  // wouldn't let this user's upsert take that row over - the conflicting
  // update fails and the device keeps receiving the *previous* account's
  // group pushes. Holding the endpoint plus its keys proves this caller is
  // the device, so reassigning it is safe; done with the service-role
  // client because no RLS policy lets one user touch another's row.
  // Best-effort: if this fails, the upsert below still works for the common
  // case (the endpoint is new or already this user's).
  try {
    const admin = createAdminClient();
    await admin.from("push_subscriptions").delete().eq("endpoint", endpoint).neq("user_id", user.id);
  } catch {
    // Fall through.
  }

  const { error } = await supabase
    .from("push_subscriptions")
    .upsert(
      { user_id: user.id, group_id: profile?.group_id ?? null, endpoint, p256dh, auth },
      { onConflict: "endpoint" }
    );

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
