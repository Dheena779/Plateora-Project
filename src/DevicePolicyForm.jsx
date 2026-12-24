import React, { useState } from "react";
export default function DevicePolicyForm({ api, base, initial, onSaved }) {
  const [form, setForm] = useState(initial),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api(base + "/device-policy", {
        method: "PATCH",
        body: {

          offlineDays: Number(form.offlineDays),
        },
      });
      onSaved();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="platform-password-form" onSubmit={save}>
      <h3>Offline access</h3>
      <p>
        Owners sign in and activate their computer using the licence assigned to
        this restaurant. A serial number is not needed for the new sign-in flow.
      </p>
      <div className="platform-form-grid">
        <label className="field">
          Offline access (days)
          <input
            aria-label="Account offline access"
            type="number"
            min="1"
            max="30"
            required
            value={form.offlineDays}
            disabled={busy}
            onChange={(e) => setForm({ ...form, offlineDays: e.target.value })}
          />
        </label>
      </div>
      <p>
        Device settings update at the next successful renewal. Offline records synchronize through the restaurant’s primary billing computer.
      </p>
      {error && (
        <p className="error-message" role="alert">
          {error}
        </p>
      )}
      <button className="button secondary" disabled={busy}>
        {busy ? "Saving…" : "Save computer policy"}
      </button>
    </form>
  );
}
