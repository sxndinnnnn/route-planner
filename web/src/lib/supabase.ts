import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url: string | undefined = import.meta.env.VITE_SUPABASE_URL;
// A publishable key (sb_publishable_...) or a legacy anon key. Both are safe in a browser.
const key: string | undefined = import.meta.env.VITE_SUPABASE_ANON_KEY;

// Invite and reset emails land here with their result after the "#". Read it before
// the client starts, because the client clears it.
const link = new URLSearchParams(window.location.hash.slice(1));
const NEEDS_PASSWORD = "needs-password";
if (link.has("access_token") && ["invite", "recovery"].includes(link.get("type") ?? "")) {
  sessionStorage.setItem(NEEDS_PASSWORD, "1");
}

export const linkFailed = link.has("error");
export const needsPassword = () => sessionStorage.getItem(NEEDS_PASSWORD) === "1";
export const passwordDone = () => sessionStorage.removeItem(NEEDS_PASSWORD);

export const isConfigured = Boolean(url && key);
// Only used once isConfigured has been checked, in App.
export const supabase = (isConfigured ? createClient(url!, key!) : null) as SupabaseClient;
