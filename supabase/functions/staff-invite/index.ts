// Staff invitation admin endpoint. Caller must hold a valid Supabase JWT belonging to an
// enabled admin row in ccm_staff; the service role key never leaves this function.
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type, apikey',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed.' });

  try {
    const authHeader = req.headers.get('Authorization') ?? '';
    const jwt = authHeader.replace(/^Bearer\s+/i, '');
    if (!jwt) return json(401, { error: 'Not authorized.' });

    const admin = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    );

    // Authenticate the caller's token against the auth server.
    const { data: userData, error: userError } = await admin.auth.getUser(jwt);
    if (userError || !userData?.user) return json(401, { error: 'Not authorized.' });
    const callerId = userData.user.id;

    // Authorize: caller must be an enabled admin in ccm_staff.
    const { data: callerStaff, error: staffError } = await admin
      .from('ccm_staff')
      .select('role, enabled, display_name')
      .eq('user_id', callerId)
      .maybeSingle();
    if (staffError) return json(500, { error: 'Staff check failed.' });
    if (!callerStaff || !callerStaff.enabled || callerStaff.role !== 'admin') {
      return json(403, { error: 'Administrator access required.' });
    }

    let payload: Record<string, unknown>;
    try {
      payload = await req.json();
    } catch {
      return json(400, { error: 'Invalid request body.' });
    }

    const action = String(payload.action ?? '');
    const appUrl = String(payload.app_url ?? '').replace(/\/+$/, '');
    const redirectTo = appUrl ? appUrl + '/#invite=1' : undefined;

    const emailOf = (v: unknown) => {
      const s = String(v ?? '').trim().toLowerCase();
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : null;
    };
    const roleOf = (v: unknown) =>
      ['admin', 'management', 'ccm'].includes(String(v)) ? String(v) : null;

    if (action === 'list') {
      const { data: staff, error } = await admin
        .from('ccm_staff')
        .select('user_id, role, enabled, display_name, created_at');
      if (error) return json(500, { error: 'Could not read staff directory.' });

      // Derive account status from auth.users so pending vs active is visible.
      const { data: users, error: usersError } = await admin.auth.admin.listUsers({ perPage: 1000 });
      if (usersError) return json(500, { error: 'Could not read invitation status.' });
      const statusById = new Map<string, string>();
      for (const u of users.users) {
        const hasPassword = Array.isArray(u.identities) ? u.identities.length === 0 : false;
        statusById.set(u.id, u.invited_at && !u.last_sign_in_at ? 'pending' : u.last_sign_in_at ? 'active' : hasPassword ? 'active' : 'pending');
      }

      return json(200, {
        staff: (staff ?? []).map((s: Record<string, unknown>) => ({
          ...s,
          email: users.users.find((u) => u.id === s.user_id)?.email ?? null,
          invite_status: statusById.get(String(s.user_id)) ?? 'unknown',
        })),
      });
    }

    if (action === 'invite') {
      const email = emailOf(payload.email);
      const role = roleOf(payload.role);
      if (!email) return json(400, { error: 'A valid email address is required.' });
      if (!role) return json(400, { error: 'Choose a valid role.' });
      const displayName = String(payload.display_name ?? '').trim().slice(0, 120) || null;

      // Invite first; only persist the staff row when the invite succeeds.
      const { data: invited, error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, {
        redirectTo,
        data: display_name ? { display_name: displayName } : undefined,
      });
      if (inviteError) {
        const already = /already|exist/i.test(inviteError.message ?? '');
        return json(already ? 409 : 400, {
          error: already
            ? 'An account with this email already exists.'
            : 'The invitation could not be sent.',
        });
      }

      const userId = invited?.user?.id;
      if (userId) {
        const { error: insertError } = await admin
          .from('ccm_staff')
          .upsert({ user_id: userId, role, enabled: true, display_name: displayName }, { onConflict: 'user_id' });
        if (insertError) return json(500, { error: 'Invitation sent, but the staff entry could not be saved.' });
      }
      return json(200, { ok: true });
    }

    if (action === 'resend') {
      const email = emailOf(payload.email);
      if (!email) return json(400, { error: 'A valid email address is required.' });
      const { error } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo });
      if (error) return json(400, { error: 'The invitation could not be resent.' });
      return json(200, { ok: true });
    }

    if (action === 'revoke') {
      const userId = String(payload.user_id ?? '');
      if (!/^[0-9a-f-]{36}$/i.test(userId)) return json(400, { error: 'A valid staff member is required.' });
      if (userId === callerId) return json(400, { error: 'You cannot revoke your own access.' });
      const { error } = await admin.from('ccm_staff').update({ enabled: false }).eq('user_id', userId);
      if (error) return json(500, { error: 'Access could not be revoked.' });
      return json(200, { ok: true });
    }

    if (action === 'update') {
      const userId = String(payload.user_id ?? '');
      const role = roleOf(payload.role);
      if (!/^[0-9a-f-]{36}$/i.test(userId)) return json(400, { error: 'A valid staff member is required.' });
      if (!role) return json(400, { error: 'Choose a valid role.' });
      const patch: Record<string, unknown> = { role };
      if (payload.display_name !== undefined) patch.display_name = String(payload.display_name).trim().slice(0, 120) || null;
      const { error } = await admin.from('ccm_staff').update(patch).eq('user_id', userId);
      if (error) return json(500, { error: 'The staff entry could not be updated.' });
      return json(200, { ok: true });
    }

    if (action === 'reinstate') {
      const userId = String(payload.user_id ?? '');
      if (!/^[0-9a-f-]{36}$/i.test(userId)) return json(400, { error: 'A valid staff member is required.' });
      const { error } = await admin.from('ccm_staff').update({ enabled: true }).eq('user_id', userId);
      if (error) return json(500, { error: 'Access could not be reinstated.' });
      return json(200, { ok: true });
    }

    return json(400, { error: 'Unknown action.' });
  } catch {
    return json(500, { error: 'Unexpected server error.' });
  }
});
