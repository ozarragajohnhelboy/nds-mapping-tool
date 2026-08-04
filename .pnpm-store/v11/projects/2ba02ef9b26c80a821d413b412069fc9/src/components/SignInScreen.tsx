import { useState } from "react";
import { INVALID_CREDENTIALS_MESSAGE } from "../auth";

/**
 * Sign-in for partners/contractors outside the NDS network.
 * Credentials are checked against `app_users` only.
 */
export function SignInScreen({
  onPasswordLogin,
  invalidCredentials,
  error,
}: {
  onPasswordLogin: (username: string, password: string) => Promise<void>;
  invalidCredentials: boolean;
  error: string;
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || username.trim() === "" || password === "") return;
    setBusy(true);
    try {
      await onPasswordLogin(username.trim(), password);
    } finally {
      setBusy(false);
      setPassword("");
    }
  };

  return (
    <div className="signin-screen">
      <div className="signin-card">
        <div className="signin-brand">
          <span className="eyebrow">NDS Mapping Tool</span>
          <h1 className="signin-title">Sign in to continue</h1>
          <p className="signin-sub">
            Sign in with the username and password NDS issued you.
          </p>
        </div>

        {(invalidCredentials || error !== "") && (
          <p className={`signin-alert ${error !== "" ? "is-warn" : ""}`} role="alert">
            {error !== "" ? error : INVALID_CREDENTIALS_MESSAGE}
          </p>
        )}

        <form className="signin-form" onSubmit={submit}>
          <label className="signin-field">
            <span>Username</span>
            <input
              type="text"
              autoComplete="username"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="your.username"
              disabled={busy}
            />
          </label>
          <label className="signin-field">
            <span>Password</span>
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              disabled={busy}
            />
          </label>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={busy || username.trim() === "" || password === ""}
          >
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>
      </div>
    </div>
  );
}
