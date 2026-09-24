import { useEffect, useRef, useState } from "react";
import { INVALID_CREDENTIALS_MESSAGE, readRememberedExternal, suggestExternalAccount, type ExternalMatch } from "../auth";

/**
 * Sign-in for partners/contractors outside the NDS network.
 * Credentials are checked against `app_users` only — never Active Directory.
 *
 * The "Is this you?" question appears immediately when this browser already
 * signed in a partner before (name only, kept locally). Otherwise it appears
 * once the typed text covers about 60% of exactly one username. Yes fills that
 * username and reveals the password. No on a remembered name returns to the
 * username field. No while typing keeps the text and reveals the password.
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
  const [remembered, setRemembered] = useState<ExternalMatch | null>(() => readRememberedExternal());
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [match, setMatch] = useState<ExternalMatch | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [declinedUsername, setDeclinedUsername] = useState<string | null>(null);
  const latestUsername = useRef(username);
  const declinedRef = useRef(declinedUsername);
  latestUsername.current = username;
  declinedRef.current = declinedUsername;

  useEffect(() => {
    const typed = username.trim();
    if (typed === "") {
      setMatch(null);
      return;
    }
    // Keep the request. A pause-only timer never fired until the username was
    // finished, so the question showed up too late.
    const timer = window.setTimeout(() => {
      const snap = typed;
      void suggestExternalAccount(snap).then((found) => {
        const now = latestUsername.current.trim().toLowerCase();
        const snapKey = snap.toLowerCase();
        if (!now.startsWith(snapKey)) return;
        const declined = declinedRef.current;
        if (
          found &&
          found.username !== declined &&
          (found.username.startsWith(now) || now.startsWith(found.username))
        ) {
          setMatch(found);
          return;
        }
        if (!found && now === snapKey) {
          setMatch(null);
          if (snapKey.length >= 4) setShowPassword(true);
        }
      });
    }, typed.length >= 4 ? 120 : 400);
    return () => {
      if (typed.length < 4) window.clearTimeout(timer);
    };
  }, [username]);

  const prompt = remembered ?? match;

  const acceptMatch = () => {
    if (!prompt) return;
    setUsername(prompt.username);
    setDeclinedUsername(prompt.username);
    setRemembered(null);
    setMatch(null);
    setShowPassword(true);
  };

  const declineMatch = () => {
    if (!prompt) return;
    if (remembered) {
      setRemembered(null);
      setUsername("");
      setShowPassword(false);
      return;
    }
    setDeclinedUsername(prompt.username);
    setMatch(null);
    setShowPassword(true);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || !showPassword || username.trim() === "" || password === "") return;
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
          {!(remembered && !showPassword) && (
          <label className="signin-field">
            <span>Username</span>
            <input
              type="text"
              autoComplete="username"
              value={username}
              onChange={(event) => {
                setUsername(event.target.value);
                if (
                  declinedUsername &&
                  !event.target.value.trim().toLowerCase().startsWith(declinedUsername.slice(0, 4))
                ) {
                  setDeclinedUsername(null);
                }
              }}
              placeholder="your.username"
              disabled={busy}
            />
          </label>
          )}

          {prompt && (
            <div className="signin-confirm" role="group" aria-label="Confirm account">
              <p>
                Is this you, <strong>{prompt.name}</strong>?
              </p>
              <div className="signin-confirm-actions">
                <button type="button" className="btn btn-primary" onClick={acceptMatch} disabled={busy}>
                  Yes
                </button>
                <button type="button" className="btn btn-ghost" onClick={declineMatch} disabled={busy}>
                  No
                </button>
              </div>
            </div>
          )}

          {showPassword && (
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
          )}

          <button
            type="submit"
            className="btn btn-primary"
            disabled={busy || !showPassword || username.trim() === "" || password === ""}
          >
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>
      </div>
    </div>
  );
}
