import { useState } from "react";
import { INVALID_CREDENTIALS_MESSAGE } from "../auth";

/**
 * Full-screen sign-in — the only thing an unauthenticated visitor can reach.
 *
 * Shown when the browser's Windows prompt was cancelled or rejected. "Try
 * Windows sign-in again" re-runs the NTLM handshake (which pops that prompt
 * once more); the form below is the fallback for machines that cannot do it,
 * validated by an LDAP bind in the auth-server.
 */
export function SignInScreen({
  onRetryWindows,
  onPasswordLogin,
  invalidCredentials,
  error,
}: {
  onRetryWindows: () => void;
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
            This tool is for NDS staff. Sign in with your Windows account to build KMZ files.
          </p>
        </div>

        {(invalidCredentials || error !== "") && (
          <p className={`signin-alert ${error !== "" ? "is-warn" : ""}`} role="alert">
            {error !== "" ? error : INVALID_CREDENTIALS_MESSAGE}
          </p>
        )}

        <button
          type="button"
          className="btn btn-primary signin-windows"
          onClick={onRetryWindows}
          disabled={busy}
        >
          Try Windows sign-in again
        </button>

        <div className="signin-divider">
          <span>or use your employee ID</span>
        </div>

        <form className="signin-form" onSubmit={submit}>
          <label className="signin-field">
            <span>Employee ID</span>
            <input
              type="text"
              autoComplete="username"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="nds-00000"
              disabled={busy}
            />
          </label>
          <label className="signin-field">
            <span>Device password</span>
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
