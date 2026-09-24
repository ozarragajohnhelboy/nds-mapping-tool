/**
 * Shown only when this browser is inside the NDS network and seamless
 * Windows sign-in did not finish. Staff do not get a username/password
 * form — their door is the Windows session. Partners never see this screen.
 */
export function InternalSignInScreen({
  onRetryWindows,
  error,
}: {
  onRetryWindows: () => void;
  error: string;
}) {
  return (
    <div className="signin-screen">
      <div className="signin-card">
        <div className="signin-brand">
          <span className="eyebrow">NDS Mapping Tool</span>
          <h1 className="signin-title">Windows sign-in</h1>
          <p className="signin-sub">
            Automatic Windows sign-in did not complete. Try again with the
            Windows session on this PC.
          </p>
        </div>

        {error !== "" && (
          <p className="signin-alert is-warn" role="alert">
            {error}
          </p>
        )}

        <button type="button" className="btn btn-primary signin-windows" onClick={onRetryWindows}>
          Try Windows sign-in again
        </button>
      </div>
    </div>
  );
}
