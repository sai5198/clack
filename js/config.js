/*
 * Clack configuration.
 *
 * Clack works fully offline without any setup. To turn on login and cloud sync
 * (feature 2), create a free Supabase project and paste two values below:
 *
 *   SUPABASE_URL       Project URL, for example https://abcdefgh.supabase.co
 *   SUPABASE_ANON_KEY  The "anon public" API key from Project Settings > API
 *
 * Both values are public. Draft privacy is enforced by database rules
 * (see supabase/schema.sql). Never put the "service_role" key in this file.
 */
window.CLACK_CONFIG = {
  SUPABASE_URL: '',
  SUPABASE_ANON_KEY: ''
};
