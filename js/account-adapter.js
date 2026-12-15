// account-adapter.js — the network half of signing in. Plain fetch, no SDK, like sync-adapter.js.
//
// Four calls to Supabase's own sign-in service (/auth/v1) and three to the functions in
// supabase/accounts.sql. The publishable key goes in `apikey` on all of them; the person's own
// access token goes in `Authorization` on the three that are about them. Without that token the
// functions cannot be called at all.
//
// `fetch` is a parameter so the tests can answer for the network, and so this file never needs a
// browser to be read.

export function makeAccountAdapter({ url, key, fetch: doFetch = globalThis.fetch }) {
  const base = String(url || "").replace(/\/+$/, "");

  async function call(path, { method = "POST", body, token } = {}) {
    const res = await doFetch(base + path, {
      method,
      headers: {
        apikey: key,
        Authorization: "Bearer " + (token || key),
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) {
      // Keep the status and the server's own words. "Provider is not enabled" and "invalid grant"
      // are both a 400, and they are the difference between "ask Sahil" and "try again".
      let detail = "";
      try { const j = await res.json(); detail = j.error_description || j.msg || j.message || j.error || ""; } catch { /* no body */ }
      const err = new Error("Sign-in service said " + res.status + (detail ? ": " + detail : ""));
      err.status = res.status;
      err.detail = detail;
      throw err;
    }
    if (res.status === 204) return null;
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  return {
    /** The one-time code from the address, plus the secret that never left this device. */
    exchange: (code, verifier) => call("/auth/v1/token?grant_type=pkce", { body: { auth_code: code, code_verifier: verifier } }),

    /** A Google ID token already in hand (Pause's native sign-in), instead of the redirect. */
    idToken: (token, nonce) => call("/auth/v1/token?grant_type=id_token", {
      body: nonce ? { provider: "google", id_token: token, nonce } : { provider: "google", id_token: token },
    }),

    refresh: (refreshToken) => call("/auth/v1/token?grant_type=refresh_token", { body: { refresh_token: refreshToken } }),

    /**
     * End this phone's session only. The default signs out every device the account is on, which
     * would quietly log somebody out of their other phone for pressing a button on this one.
     */
    logout: (token) => call("/auth/v1/logout?scope=local", { token }),

    /** My own row, or null when this Google account is nobody yet. */
    async get(token) {
      const rows = await call("/rest/v1/rpc/habit_account_get", { token, body: {} });
      const row = Array.isArray(rows) ? rows[0] : null;
      return row && row.trip_code && row.member_id
        ? { code: String(row.trip_code), memberId: String(row.member_id), name: String(row.name || "") }
        : null;
    },

    /** Returns the server's word: "linked" or "taken". */
    link: (token, { code, memberId, name }) => call("/rest/v1/rpc/habit_account_link", {
      token, body: { p_trip_code: code, p_member_id: memberId, p_name: name || "" },
    }),

    unlink: (token) => call("/rest/v1/rpc/habit_account_unlink", { token, body: {} }),
  };
}
