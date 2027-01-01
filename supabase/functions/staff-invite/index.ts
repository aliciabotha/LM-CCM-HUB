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
    headers: { ...CORS, 'Cache-Control':'no-store', 'Content-Type': 'application/json' },
  });

function passwordProblem(password: string, email: string): string | null {
  if (password.length < 12 || password.length > 128) return "The temporary password must be 12 to 128 characters long.";
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
    return "The temporary password needs upper and lower case letters, a number and a symbol.";
  }
  const local = email.split("@")[0];
  if (local.length >= 3 && password.toLowerCase().includes(local)) return "The temporary password must not contain the email address.";
  return null;
}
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

    const emailOf = (v: unknown) => {
      const s = String(v ?? '').trim().toLowerCase();
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : null;
    };
    const roleOf = (v: unknown) =>
      typeof v === 'string' && ['admin', 'management', 'ccm', 'department'].includes(v) ? v : null;

    if (action === 'list') {
      const { data: staff, error } = await admin
        .from('ccm_staff')
        .select('user_id, role, enabled, display_name, created_at, must_change_password, setup_suspended');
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
          enabled:s.must_change_password ? !s.setup_suspended : s.enabled,
          invite_status: s.must_change_password ? "temporary" : statusById.get(String(s.user_id)) ?? 'unknown',
        })),
      });
    }

    if(action==='add_staff'){
      const email=emailOf(payload.email),role=roleOf(payload.role);
      const name=String(payload.display_name??'').trim().slice(0,80);
      const password=String(payload.password??'');
      if(!email||email.length>254||!role||!name)return json(400,{error:'Enter a valid email, name and role.'});
      const problem=passwordProblem(password,email);
      if(problem)return json(400,{error:problem});
      const {data,error}=await admin.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{full_name:name}});
      if(error||!data?.user?.id)return json(400,{error:/already|registered|exist/i.test(error?.message??'')?'This email already has an account. Check Staff.':'Account could not be created. Check the email address and password.'});
      const {error:save}=await admin.from('ccm_staff').insert({user_id:data.user.id,role,enabled:false,must_change_password:true,display_name:name});
      if(save)return json(409,{error:'Login created but staff access was not saved. Contact the administrator before retrying.'});
      return json(200,{ok:true});
    }
    if (action === 'replace_link') {
      const email = emailOf(payload.email);
      const role = roleOf(payload.role);
      if (!email || /^(test@gmail\.com)$|@(?:example\.(com|org|net)|.+\.(test|invalid))$/i.test(email)) return json(400,{error:'Use a real staff email address.'});
      const id = String(payload.user_id ?? '');
      {
        if (!/^[a-f0-9-]{36}$/i.test(id)) return json(400,{error:'Select a pending staff member.'});
        const {data: staff,error} = await admin.from('ccm_staff').select('enabled').eq('user_id',id).maybeSingle();
        if (error || !staff?.enabled) return json(409,{error:'Only enabled pending users can receive a link.'});
        const {data: account,error:err} = await admin.auth.admin.getUserById(id);
        const u=account?.user;
        if (err || !u?.invited_at || u.last_sign_in_at || u.email_confirmed_at || u.email?.toLowerCase()!==email)
          return json(409,{error:'This account is not awaiting activation. Refresh Staff.'});
      }
      // Invite only. Never issue a recovery or login token for an existing active user.
      const {data,error} = await admin.auth.admin.generateLink({type:'invite',email,
        options: {} });
      if(error) {
        if(error.code==='email_address_invalid')return json(400,{error:'This email address was rejected. Use a real staff address.'});
        if(error.status===429)return json(429,{error:'Too many requests. Wait a minute and try again.'});
        if(/already|exist|registered/i.test(error.message))return json(409,{error:'Account already exists. Check Staff for a pending setup link.'});
        return json(400,{error:'Setup link could not be generated. Check the address and try again.'});
      }
      const u=data?.user, hash=data?.properties?.hashed_token;
      if (!u?.id || !hash || u.email?.toLowerCase()!==email || u.last_sign_in_at || u.email_confirmed_at || u.id!==id)
        return json(409,{error:'Cannot issue a setup link for this account.'});
      return json(200,{setup_hash:hash});
    }

    if(action==='revoke'||action==='reinstate'){
      const id=String(payload.user_id??'');
      if(id===callerId||!/^[a-f0-9-]{36}$/i.test(id))return json(400,{error:'Choose another staff member.'});
      const {data:row,error:read}=await admin.from('ccm_staff').select('must_change_password').eq('user_id',id).single();
      if(read||!row)return json(404,{error:'Staff member not found.'});
      const suspend=action==='revoke';
      const {error}=await admin.from('ccm_staff').update({enabled:!suspend&&!row.must_change_password,setup_suspended:suspend}).eq('user_id',id).eq('must_change_password',row.must_change_password).select('user_id').single();
      if(error)return json(409,{error:'Refresh Staff before trying again.'});
      return json(200,{ok:true});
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

    return json(400, { error: 'Unknown action.' });
  } catch {
    return json(500, { error: 'Unexpected server error.' });
  }
});
