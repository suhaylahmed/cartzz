"use client";

import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";

export function AdminLogin({ busy, emailHint, secondary, onSubmit }: {
  busy: boolean;
  /** Google is the main way in, so this form starts closed. */
  secondary?: boolean;
  emailHint: string;
  onSubmit: (email: string, password: string) => void;
}) {
  const [email, setEmail] = useState(emailHint);
  const [password, setPassword] = useState("");
  useEffect(() => { if (emailHint) setEmail(current => current || emailHint); }, [emailHint]);

  const form = <form className="admin-login" id="admin-login" onSubmit={event => {
    event.preventDefault();
    onSubmit(email, password);
  }}>
    <p className="admin-login-kicker">Admin sign in</p>
    <p className="admin-login-note">This opens the same carts, pairing, history, and settings as any other account.</p>
    <label>Email
      <input id="admin-email" type="email" name="email" autoComplete="username" required maxLength={200}
        value={email} onChange={event => setEmail(event.target.value)} /></label>
    <label>Password
      <input type="password" name="password" autoComplete="current-password" required maxLength={200}
        value={password} onChange={event => setPassword(event.target.value)} /></label>
    <button className="button primary" disabled={busy}>
      {busy ? "Signing in…" : "Sign in"} <ArrowRight size={17} /></button>
  </form>;
  return secondary ? <details className="admin-more"><summary>Use the admin account instead</summary>{form}</details> : form;
}
