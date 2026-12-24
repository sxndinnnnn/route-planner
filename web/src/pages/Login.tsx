import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { Field, Notice } from "../components/ui";
import { linkFailed, supabase } from "../lib/supabase";
import { AuthForm } from "../components/AuthLayout";

export function Login() {
  const [error, setError] = useState(
    linkFailed
      ? "That email link has expired or was already used. Reset your password, or ask an admin for a new invite."
      : "",
  );
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    const { error } = await supabase.auth.signInWithPassword({
      email: String(form.get("email")),
      password: String(form.get("password")),
    });
    // On success, App replaces this page.
    if (error) {
      setError(
        error.code === "invalid_credentials"
          ? "That email and password don't match."
          : error.status === 429
            ? "Too many attempts. Wait a few minutes and try again."
            : "Sign-in did not work. Try again.",
      );
      setBusy(false);
    }
  }

  return (
    <AuthForm title="Sign in">
      <form onSubmit={submit}>
        {error && <Notice kind="error">{error}</Notice>}
        <Field required label="Email" name="email" type="email" autoComplete="username" />
        <Field required label="Password" name="password" type="password" autoComplete="current-password" />
        <button disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
      <Link to="/forgot-password">Forgot your password?</Link>
      <Link to="/">Back to the home page</Link>
    </AuthForm>
  );
}
