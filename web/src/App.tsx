import type { Session } from "@supabase/supabase-js";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { Navigate, NavLink, Route, Routes } from "react-router";
import { Card, Notice } from "./components";
import { api, ApiError, type Me } from "./lib/api";
import { isConfigured, needsPassword, passwordDone, supabase } from "./lib/supabase";
import { Jobs } from "./pages/Jobs";
import { ForgotPassword } from "./pages/ForgotPassword";
import { Login } from "./pages/Login";
import { SetPassword } from "./pages/SetPassword";
import { TruckTypes } from "./pages/TruckTypes";

// The map library is large, so it loads after sign-in.
const Restrictions = lazy(() => import("./pages/Restrictions"));
const NewJob = lazy(() => import("./pages/NewJob"));
const JobResult = lazy(() => import("./pages/JobResult"));

export function App() {
  return isConfigured ? (
    <Main />
  ) : (
    <Card title="Not set up yet">
      <Notice kind="error">
        This site is missing its Supabase settings. An admin needs to add VITE_SUPABASE_URL and
        VITE_SUPABASE_ANON_KEY, then deploy again.
      </Notice>
    </Card>
  );
}

function Main() {
  const [session, setSession] = useState<Session | null>();
  const [choosePassword, setChoosePassword] = useState(needsPassword);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => data.subscription.unsubscribe();
  }, []);

  if (session === undefined) return <Card title="Loading…" />;
  if (!session) {
    return (
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }
  if (choosePassword) {
    return (
      <SetPassword
        email={session.user.email ?? ""}
        onDone={() => {
          passwordDone();
          setChoosePassword(false);
        }}
      />
    );
  }
  // The key drops one person's data when another signs in.
  return <SignedIn key={session.user.id} />;
}

function SignedIn() {
  const [me, setMe] = useState<Me>();
  const [error, setError] = useState<ApiError>();

  const load = useCallback(() => {
    setError(undefined);
    api<Me>("/me").then(setMe, setError);
  }, []);
  useEffect(load, [load]);

  if (error) {
    return (
      <Card title="You can't get in yet">
        <Notice kind="error">{error.message}</Notice>
        <div className="actions">
          <button onClick={load}>Try again</button>
          <SignOut />
        </div>
      </Card>
    );
  }
  if (!me) return <Card title="Loading…" />;
  return (
    <>
      <header className="bar">
        <strong>Truck-safe routing</strong>
        <nav>
          <NavLink to="/" end>Restrictions</NavLink>
          <NavLink to="/jobs">Jobs</NavLink>
          <NavLink to="/truck-types">Truck types</NavLink>
        </nav>
        <span className="who">
          {me.full_name || me.email} <span className="role">{me.role}</span>
        </span>
        <SignOut />
      </header>
      <Suspense fallback={<Card title="Loading…" />}>
        <Routes>
          <Route path="/" element={<Restrictions canEdit={me.role === "admin"} />} />
          <Route path="/jobs" element={<Jobs />} />
          <Route path="/jobs/new" element={<NewJob />} />
          <Route path="/jobs/:id" element={<JobResult />} />
          <Route path="/truck-types" element={<TruckTypes canEdit={me.role === "admin"} />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </>
  );
}

function SignOut() {
  return (
    <button className="quiet" onClick={() => supabase.auth.signOut({ scope: "local" })}>
      Sign out
    </button>
  );
}
