import { createClient } from "@supabase/supabase-js";

let cachedClient = null;
let cachedConfigKey = null;

/**
 * Returns a server-only Supabase admin client configured with the service_role/secret key.
 * Never expose this client or its environment variables to browser code.
 *
 * @returns {import("@supabase/supabase-js").SupabaseClient}
 */
export function getSupabaseAdmin() {
  const url = process.env.SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!url || !serviceRoleKey) {
    throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set.");
  }

  const configKey = `${url}|${serviceRoleKey}`;
  if (cachedClient && cachedConfigKey === configKey) {
    return cachedClient;
  }

  cachedClient = createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
  cachedConfigKey = configKey;

  return cachedClient;
}
