import { Moon, Sun } from "lucide-react";
import { motion } from "motion/react";
import type { InputHTMLAttributes, ReactNode } from "react";
import { pickTheme, useTheme } from "../lib/theme";

export function Logo() {
  return (
    <span className="logo">
      <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
        <rect width="30" height="30" rx="8" fill="var(--accent)" />
        <path d="M8 23V16a5 5 0 0 1 5-5h4a4 4 0 0 0 4-4" fill="none" stroke="var(--on)" strokeWidth="3" strokeLinecap="round" />
        <circle cx="8" cy="23" r="2.6" fill="var(--on)" />
        <circle cx="21.5" cy="7" r="3.4" fill="var(--on)" />
      </svg>
      Route Planner
    </span>
  );
}

export function ThemeSwitch() {
  const theme = useTheme();
  const other = theme === "dark" ? "light" : "dark";
  const Icon = theme === "dark" ? Sun : Moon;
  return (
    <button type="button" className="icon" aria-label={`Use the ${other} theme`} title={`Use the ${other} theme`}
      onClick={() => pickTheme(other)}>
      <motion.span key={theme} initial={{ rotate: -60, scale: 0.6 }} animate={{ rotate: 0, scale: 1 }}>
        <Icon size={20} aria-hidden="true" />
      </motion.span>
    </button>
  );
}

export function Loading({ children = "Loading…" }: { children?: ReactNode }) {
  return <main className="loading">{children}</main>;
}

export function Card({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <main className="card">
      <h1>{title}</h1>
      {children}
    </main>
  );
}

export function Notice({ kind, children }: { kind: "error" | "info"; children: ReactNode }) {
  return (
    <p className={`notice ${kind}`} role={kind === "error" ? "alert" : "status"}>
      {children}
    </p>
  );
}

export function Field({ label, ...input }: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="field">
      {label}
      <input {...input} />
    </label>
  );
}
