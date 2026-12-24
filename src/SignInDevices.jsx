import React, { useState } from "react";
import { Modal } from "./ui.jsx";
import { useWorkspace, WorkspaceState } from "./WorkspaceKit.jsx";

const signedInAt = new Intl.DateTimeFormat("en-IN", { dateStyle:"medium", timeStyle:"short", timeZone:"Asia/Kolkata" });

function deviceLabel(agent) {
  const browser = /Electron\//.test(agent) ? "Plateora desktop" :
    /\bEdg\//.test(agent) ? "Edge" : /Chrome\//.test(agent) ? "Chrome" :
    /Firefox\//.test(agent) ? "Firefox" : /Safari\//.test(agent) ? "Safari" : "Browser or app";
  const platform = ["Android", "iPhone", "iPad", "Windows", "Macintosh", "Linux"].find(name => agent.includes(name));
  return platform ? `${browser} · ${platform}` : browser;
}

export default function SignInDevices({api, onClose}) {
  const remote = useWorkspace(api, "/api/me/sign-in-devices");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function change(device, forget) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/me/sign-in-devices/${device.id}${forget ? "" : "/sign-out"}`, {method:forget ? "DELETE" : "POST"});
      remote.refresh();
    } catch (err) {
      setError(err.message);
    } finally { setBusy(false); }
  }
  return <Modal title="Sign-in devices" onClose={onClose}>
    <p className="inline-note">Review where you’re signed in and sign out devices you no longer use.</p>
    <WorkspaceState remote={remote}/>
    {error && <p className="error-message" role="alert">{error}</p>}
    {remote.value?.devices.map(device => <div className="sign-in-device-row" key={device.id}>
      <div>
        <strong>{deviceLabel(device.userAgent)}</strong>
        <p>{device.current ? "This device" : device.signedIn ? "Signed in" : "Signed out"} · Last sign-in {signedInAt.format(device.lastSignedInAt)}</p>
      </div>
      {!device.current && <div className="platform-actions">
        {device.signedIn && <button type="button" className="button secondary" disabled={busy || remote.loading} onClick={() => change(device, false)}>Sign out</button>}
        <button type="button" className="button secondary" disabled={busy || remote.loading} onClick={() => change(device, true)}>Forget device</button>
      </div>}
    </div>)}
  </Modal>;
}
