import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { Field, Notice } from "../components/ui";
import { supabase } from "../lib/supabase";
import { AuthForm } from "../components/AuthLayout";

export function ForgotPassword() {
  const [state, setState] = useState<"idle" | "busy" | "sent">("idle");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("email"));
    setState("busy");
    setError("");
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/`,
    });
    if (error) {
      setError(
        error.status === 429
          ? "Too many emails were sent. Wait an hour and try again."
          : "The email could not be sent. Try again, or ask an admin.",
      );
    }
    setState(error ? "idle" : "sent");
  }

  return (
    <AuthForm title="Reset your password">
      {state === "sent" ? (
        // The same answer for unknown addresses, so this page doesn't reveal who has an account.
        <Notice kind="info">
          If that address has an account, a reset link is on its way. Check your spam folder too.
        </Notice>
      ) : (
        <form onSubmit={submit}>
          {error && <Notice kind="error">{error}</Notice>}
          <Field required label="Email" name="email" type="email" autoComplete="username" />
          <button disabled={state === "busy"}>
            {state === "busy" ? "Sending…" : "Send reset link"}
          </button>
        </form>
      )}
      <Link to="/login">Back to sign in</Link>
    </AuthForm>
  );
}
