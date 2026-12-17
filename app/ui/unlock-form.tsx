"use client";

import { useState } from "react";
import { adminFetch } from "./admin-fetch";

export function UnlockForm({ configured }: { configured: boolean }) {
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError("");
    const response = await adminFetch("/api/admin/session", { method: "POST", body: { token } });
    setPending(false);
    if (response.ok) window.location.reload();
    else setError(response.status === 429 ? "Too many attempts. Wait a few minutes." : "That admin token was not accepted.");
  }

  return (
    <main className="shell narrow">
      <p className="kicker">Cash App / Bitcoin / Stablecoins</p>
      <h1>Amboss for Cloudbeds</h1>
      {configured ? (
        <>
          <p className="lede">Hotel setup is locked. Enter the connector admin token. Guests never need it.</p>
          <form className="card" onSubmit={submit}>
            <label htmlFor="admin-token">Admin token</label>
            <input
              id="admin-token"
              type="password"
              autoComplete="current-password"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              required
            />
            {error ? <p className="error">{error}</p> : null}
            <div className="actions">
              <button type="submit" disabled={pending}>{pending ? "Checking…" : "Unlock"}</button>
            </div>
          </form>
        </>
      ) : (
        <p className="lede">
          Setup is disabled until the server has a <code>CONNECTOR_ADMIN_TOKEN</code> environment variable. Set it, restart, and
          reload this page.
        </p>
      )}
    </main>
  );
}
