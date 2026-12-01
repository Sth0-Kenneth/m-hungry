import{AuthForm}from"@/components/auth-form";import{redirectIfSignedIn}from"@/lib/auth";export default async function Page(){await redirectIfSignedIn();return <AuthForm mode="register"/>}
