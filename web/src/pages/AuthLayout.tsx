import { motion } from "motion/react";
import type { ReactNode } from "react";
import { Outlet } from "react-router";
import { Logo, ThemeSwitch } from "../components";
import { Scene } from "../Scene";

/** Signing in and passwords: a form beside the moving picture, which keeps going between them. */
export function AuthLayout({ children }: { children?: ReactNode }) {
  return (
    <div className="auth">
      <main>
        <Logo />
        {children ?? <Outlet />}
      </main>
      <div className="picture">
        <Scene lorryAt={560} />
        <ThemeSwitch />
      </div>
    </div>
  );
}

export function AuthForm({ title, children }: { title: string; children: ReactNode }) {
  return (
    <motion.div className="auth-form" initial={{ opacity: 0, x: -16 }} animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.4, ease: "easeOut" }}>
      <h1>{title}</h1>
      {children}
    </motion.div>
  );
}
