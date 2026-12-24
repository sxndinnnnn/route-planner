import { useState, type FormEvent } from "react";
import { Field, Notice } from "../components/ui";
import { supabase } from "../lib/supabase";
import { AuthForm } from "../components/AuthLayout";

const MIN_LENGTH = 10;

export function SetPassword({ email, onDone }: { email: string; onDone: () => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (form.get("password") !== form.get("repeat")) {
      setError("The two passwords are different.");
      return;
    }
    setBusy(true);
    setError("");
    const { error } = await supabase.auth.updateUser({ password: String(form.get("password")) });
    // "Same password" means the one they typed already works.
    if (!error || error.code === "same_password") return onDone();
    setError(
      error.code === "weak_password"
        ? "That password is too easy to guess. Choose a longer one."
        : "The password could not be saved. Ask for a new link and try again.",
    );
    setBusy(false);
  }

  return (
    <AuthForm title="Choose a password">
      <form onSubmit={submit}>
        <p>For {email}. Use at least {MIN_LENGTH} characters.</p>
        {error && <Notice kind="error">{error}</Notice>}
        <input type="hidden" name="username" autoComplete="username" value={email} readOnly />
        <Field required label="New password" name="password" type="password" minLength={MIN_LENGTH}
          autoComplete="new-password" />
        <Field required label="Repeat password" name="repeat" type="password" minLength={MIN_LENGTH}
          autoComplete="new-password" />
        <button disabled={busy}>{busy ? "Saving…" : "Save and continue"}</button>
      </form>
    </AuthForm>
  );
}
