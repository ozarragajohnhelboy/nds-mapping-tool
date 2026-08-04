import { useState } from "react";
import { INVALID_AD_CREDENTIALS_MESSAGE } from "../auth";

/**
 * Staff fallback when seamless Windows/NTLM sign-in did not complete.
 * Only shown to clients detected as inside the NDS network.
 * Password is validated against Active Directory (not app_users).
 */
export function InternalSignInScreen({
  onRetryWindows,
  onAdLogin,
  invalidCredentials,
  error,
  showWindowsSignIn,
}: {
  onRetryWindows: () => void;
  onAdLogin: (username: string, password: string) => Promise<void>;
  invalidCredentials: boolean;
  error: string;
  showWindowsSignIn: boolean;
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || username.trim() === "" || password === "") return;
    setBusy(true);
    try {
      await onAdLogin(username.trim(), password);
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
          <h1 className="signin-title">Staff sign-in</h1>
          <p className="signin-sub">
            Automatic Windows sign-in did not complete. Use your NDS employee ID
            and device password, or try Windows sign-in again.
          </p>
        </div>

        {(invalidCredentials || error !== "") && (
          <p className={`signin-alert ${error !== "" ? "is-warn" : ""}`} role="alert">
            {error !== "" ? error : INVALID_AD_CREDENTIALS_MESSAGE}
          </p>
        )}

        {showWindowsSignIn && (
          <>
            <button
              type="button"
              className="btn btn-primary signin-windows"
              onClick={onRetryWindows}
              disabled={busy}
            >
              Try Windows sign-in again
            </button>

            <div className="signin-divider">
              <span>or sign in with your NDS account</span>
            </div>
          </>
        )}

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
