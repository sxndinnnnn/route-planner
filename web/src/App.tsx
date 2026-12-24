import type { Session } from "@supabase/supabase-js";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { ClipboardList, LogOut, Truck, TriangleAlert } from "lucide-react";
import { motion } from "motion/react";
import { Navigate, NavLink, Route, Routes, useNavigate } from "react-router";
import { Card, Loading, Logo, Notice, ThemeSwitch } from "./components/ui";
import { api, ApiError, type Me } from "./lib/api";
import { isConfigured, linkFailed, needsPassword, passwordDone, supabase } from "./lib/supabase";
import { AuthLayout } from "./components/AuthLayout";
import { Jobs } from "./pages/Jobs";
import { ForgotPassword } from "./pages/ForgotPassword";
import { Landing } from "./pages/Landing";
import { Login } from "./pages/Login";
import { SetPassword } from "./pages/SetPassword";
import { TruckTypes } from "./pages/TruckTypes";

// The map library is large, so it loads after sign-in.
const Restrictions = lazy(() => import("./pages/Restrictions"));
const NewJob = lazy(() => import("./pages/NewJob"));
const JobResult = lazy(() => import("./pages/JobResult"));

const PAGES = [
  { to: "/", name: "Restrictions", Icon: TriangleAlert },
  { to: "/jobs", name: "Jobs", Icon: ClipboardList },
  { to: "/truck-types", name: "Truck types", Icon: Truck },
];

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
  const navigate = useNavigate();
  const [session, setSession] = useState<Session | null>();
  const [choosePassword, setChoosePassword] = useState(needsPassword);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => data.subscription.unsubscribe();
  }, []);

  // Used-up email links open the home page's address. The sign-in page explains them.
  useEffect(() => {
    if (linkFailed) navigate("/login", { replace: true });
  }, []);

  if (session === undefined) return <Loading />;
  if (!session) {
    return (
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route element={<AuthLayout />}>
          <Route path="/login" element={<Login />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
        </Route>
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }
  if (choosePassword) {
    return (
      <AuthLayout>
        <SetPassword
          email={session.user.email ?? ""}
          onDone={() => {
            passwordDone();
            setChoosePassword(false);
          }}
        />
      </AuthLayout>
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
  if (!me) return <Loading />;
  return (
    <div className="app">
      <header className="side">
        <Logo />
        <nav aria-label="Main">
          {PAGES.map(({ to, name, Icon }) => (
            <NavLink key={to} to={to} end={to === "/"}>
              {({ isActive }) => (
                <>
                  {isActive && (
                    <motion.i className="pill" layoutId="pill" transition={{ type: "spring", bounce: 0.15, duration: 0.45 }} />
                  )}
                  <Icon size={18} aria-hidden="true" />
                  <span>{name}</span>
                </>
              )}
            </NavLink>
          ))}
        </nav>
        <div className="who">
          <span className="person">{me.full_name || me.email}</span>
          <span className="role">{me.role}</span>
        </div>
        <div className="side-end">
          <SignOut />
          <ThemeSwitch />
        </div>
      </header>
      <div className="content">
        <Suspense fallback={<Loading />}>
          <Routes>
            <Route path="/" element={<Restrictions canEdit={me.role === "admin"} />} />
            <Route path="/jobs" element={<Jobs />} />
            <Route path="/jobs/new" element={<NewJob />} />
            <Route path="/jobs/:id" element={<JobResult />} />
            <Route path="/truck-types" element={<TruckTypes canEdit={me.role === "admin"} />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </div>
    </div>
  );
}

function SignOut() {
  const navigate = useNavigate();
  async function signOut() {
    await supabase.auth.signOut({ scope: "local" });
    navigate("/login");
  }
  return (
    <button className="quiet" onClick={signOut}>
      <LogOut size={18} aria-hidden="true" /> Sign out
    </button>
  );
}
