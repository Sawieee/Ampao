const SUPABASE_URL = 'sb_publishable_yIaYsvr2hNH869bImIEBxQ_LDycnUpS';
const SUPABASE_ANON_KEY = 'sb_secret_XDbR_OY2HFR0Swv6_9uCBQ_5F1oTLdg';

window.db = window.supabase.createClient(
  SUPABASE_URL,
  SUPABASE_ANON_KEY
);
