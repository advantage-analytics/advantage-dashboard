// Imported first: the Supabase browser client and the harness read these as
// their modules load, and a plain webpack bundle never substitutes
// `NEXT_PUBLIC_` names. `.test` is reserved and resolves nowhere, and the
// spec answers or blocks every request to it.
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://upload-journey.supabase.test";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "upload-journey-anon-key";

export {};
