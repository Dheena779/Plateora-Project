import RefreshButton from "./RefreshButton.jsx";
import React, { useState } from "react";
import {
  ArrowRight,
  CloudDownload,
  KeyRound,
  LogOut,
} from "lucide-react";
import { PasswordField, Spinner } from "./ui.jsx";
import Brand from "./Brand.jsx";
import "./account-setup.css";
export default function AccountSetup({
  request,
  onActivated,
  channel = "production",
}) {
  const [username, setUsername] = useState(""),
    [password, setPassword] = useState(""),
    [setup, setSetup] = useState(null),
    [name, setName] = useState(""),
    [newPassword, setNewPassword] = useState(""),
    [confirmation, setConfirmation] = useState(""),
    [replace, setReplace] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function run(fn) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  function signIn(event) {
    event.preventDefault();
    run(async () => {
      const result = await request("/api/hub/account-login", {
        method: "POST",
        body: { username, password },
      });
      setPassword("");
      setSetup(result);
      setName(result.computerName);
      setReplace(false);
    });
  }
  function choosePassword(event) {
    event.preventDefault();
    if (newPassword !== confirmation) {
      setError("The new passwords do not match.");
      return;
    }
    run(async () => {
      const result = await request("/api/hub/account-password", {
        method: "POST",
        body: { setupToken: setup.setupToken, newPassword },
      });
      setSetup({ ...setup, ...result });
      setNewPassword("");
      setConfirmation("");
    });
  }
  function refresh() {
    run(async () => {
      const result = await request("/api/hub/account-refresh", {
        method: "POST",
        body: { setupToken: setup.setupToken },
      });
      setSetup({ ...setup, ...result });
      setReplace(false);
    });
  }
  function finish(event) {
    event.preventDefault();
    run(async () => {
      const result = await request("/api/hub/account-complete", {
        method: "POST",
        body: {
          setupToken: setup.setupToken,
          computerName: name,
          confirmReplacement: replace,
        },
      });
      onActivated(result);
    });
  }
  function signOut() {
    run(async () => {
      try {
        await request("/api/hub/account-cancel", {
          method: "POST",
          body: { setupToken: setup.setupToken },
        });
      } finally {
        setSetup(null);
        setPassword("");
        setReplace(false);
      }
    });
  }
  const account = setup?.account,
    initial = account?.user.mustChangePassword,
    restore = !!(
      account?.hasSavedData ||
      account?.activePrimary ||
      account?.sync.version
    ),
    date = (value) =>
      value
        ? new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })
        : "No previous synchronization";
  return (
    <main className="account-setup-screen">
      <section className="account-setup-card">
        <div className="account-setup-brand">
          <Brand />
          <span>
            {channel === "test" ? "Test workspace" : "Restaurant workspace"}
          </span>
        </div>
        {!setup ? (
          <>
            <span className="account-setup-eyebrow">WELCOME</span>
            <h1>Sign in to Plateora</h1>
            <p>
              Use the restaurant owner account provided by your administrator.
              We will find your restaurant and check its licence automatically.
            </p>
            <form onSubmit={signIn}>
              <label className="field">
                Username
                <input
                  aria-label="Username"
                  type="text"
                  autoComplete="username"
                  required
                  maxLength={64}
                  value={username}
                  disabled={busy}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </label>
              <PasswordField
                autoComplete="current-password"
                required
                maxLength={256}
                value={password}
                disabled={busy}
                onChange={(event) => setPassword(event.target.value)}
              />
              <button className="button primary" disabled={busy}>
                {busy ? (
                  <Spinner label="Signing in…" />
                ) : (
                  <>
                    Sign in <ArrowRight size={17} />
                  </>
                )}
              </button>
            </form>
            <p className="account-setup-footnote">
              An internet connection is required on a new or replacement
              computer. Already configured computers keep their local data and
              offline access.
            </p>
          </>
        ) : initial ? (
          <>
            <span className="account-setup-eyebrow">ACCOUNT SECURITY</span>
            <h1>Choose your personal password</h1>
            <p>
              Signed in as {account.user.username}. Set your own password to
              continue with {account.business.name}.
            </p>
            <form onSubmit={choosePassword}>
              {[
                ["New password", newPassword, setNewPassword],
                ["Confirm new password", confirmation, setConfirmation],
              ].map(([label, value, set]) => (
                <label className="field" key={label}>
                  {label}
                  <input
                    aria-label={label}
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={8}
                    maxLength={256}
                    disabled={busy}
                    value={value}
                    onChange={(e) => set(e.target.value)}
                  />
                </label>
              ))}
              <button className="button primary" disabled={busy}>
                <KeyRound size={17} />
                {busy ? "Saving…" : "Save password and continue"}
              </button>
            </form>
          </>
        ) : (
          <>
            <span className="account-setup-eyebrow">YOUR RESTAURANT</span>
            <h1>{account.business.name}</h1>
            <p>
              Signed in as {account.user.name} · {account.user.username}
            </p>
            <div className="account-setup-license">
              <div>
                <span>Licence</span>
                <strong>{account.license.plan || "Unlicensed"}</strong>
              </div>
              <div>
                <span>Status</span>
                <strong>{account.license.effectiveStatus}</strong>
              </div>
              <div>
                <span>Valid through</span>
                <strong>{account.license.validUntil || "—"}</strong>
              </div>
            </div>
            {!account.license.writeAllowed ? (
              <div className="account-setup-notice">
                <h2>Contact your application administrator</h2>
                <p>
                  Your restaurant licence is {account.license.effectiveStatus}.
                  Your records remain available on the server. Ask the
                  administrator to activate or renew the licence, then refresh.
                </p>
                <RefreshButton label="Refresh licence" onClick={refresh} disabled={busy} />
              </div>
            ) : (
              <form onSubmit={finish}>
                <h2>
                  {restore
                    ? "Restore your restaurant"
                    : "Activate this computer"}
                </h2>
                <p>
                  {restore
                    ? "Download this restaurant’s latest saved records and continue working."
                    : "Your licence is ready. Register this billing computer to start using Plateora."}
                </p>
                {restore && (
                  <p className="account-setup-sync">
                    Last synchronized: {date(account.sync.lastSyncAt)}. Only
                    data received by the server can be restored.
                  </p>
                )}
                <label className="field">
                  Computer name
                  <input
                    aria-label="Computer name"
                    required
                    maxLength={100}
                    disabled={busy}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                {account.activePrimary && (
                  <div className="account-setup-notice">
                    <strong>
                      Registered billing computer: {account.activePrimary.name}
                    </strong>
                    <p>
                      Last server contact:{" "}
                      {date(account.activePrimary.lastSeenAt)}. Restore here
                      only when replacing the old computer. Unsynced records on
                      that computer cannot be recovered from the server.
                    </p>
                    <label className="account-setup-confirm">
                      <input
                        type="checkbox"
                        aria-label="Confirm replacement of old billing computer"
                        checked={replace}
                        disabled={busy}
                        onChange={(e) => setReplace(e.target.checked)}
                      />
                      I am replacing that billing computer and understand that
                      only synced data will be restored.
                    </label>
                    <p>
                      The old computer will lose server access. If disconnected,
                      its offline permission can last until expiry; do not
                      resume billing on it.
                    </p>
                  </div>
                )}
                <button
                  className="button primary"
                  disabled={busy || (!!account.activePrimary && !replace)}
                >
                  {busy ? (
                    <Spinner label="Preparing your restaurant…" />
                  ) : (
                    <>
                      <CloudDownload size={17} />
                      {restore ? "Restore my restaurant" : "Activate Plateora"}
                      <ArrowRight size={17} />
                    </>
                  )}
                </button>
              </form>
            )}
          </>
        )}
        {error && (
          <p className="error-message" role="alert">
            {error}
          </p>
        )}
        {setup && (
          <button className="button ghost" disabled={busy} onClick={signOut}>
            <LogOut size={16} />
            Use a different account
          </button>
        )}
        <p className="account-setup-footnote">
          Your restaurant data is kept separate from other restaurants. Licences
          are managed by your application administrator.
        </p>
      </section>
    </main>
  );
}
