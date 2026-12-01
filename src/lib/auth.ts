import{redirect}from"next/navigation";import{createClient}from"@/lib/supabase/server";import{isConfigured}from"@/lib/env";export async function requireUser(){if(!isConfigured)redirect("/login?setup=1");const supabase=await createClient();const{data:{user}}=await supabase.auth.getUser();if(!user)redirect("/login");return{user,supabase}}
// Keeps signed-in users off /login and /register (e.g. via the Back button),
// where re-submitting would silently replace or switch the current session.
export async function redirectIfSignedIn(){if(!isConfigured)return;const supabase=await createClient();const{data:{user}}=await supabase.auth.getUser();if(user)redirect("/dashboard")}
