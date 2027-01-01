'use strict';
// Local development defaults point only to the existing TEST project.
// Vercel builds replace this file from environment variables; production builds
// are rejected unless explicit production Supabase settings are provided.
window.POYOZZ_RUNTIME_CONFIG = Object.freeze({
  environment: 'TEST',
  supabaseUrl: 'https://ouyewoagbmtqehbofrje.supabase.co',
  supabasePublishableKey: 'sb_publishable_MyTDqAKNTkK4zo7eap8gZA_ZGozHRMd'
});
