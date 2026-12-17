import {
  CORS_HEADERS,
  encodeB64Url,
  jsonResponse,
  makeSessionCookie,
} from "./_innertube.js";

// Official Google OAuth 2.0 TV & Limited-Input Device Flow (RFC 8628)
// Lets the user sign in via https://www.google.com/device with an 8-letter code
// and stores the resulting YouTube Bearer access_token + refresh_token in an HttpOnly cookie
// so every iOS Safari <audio src="/api/stream"> request authenticates automatically.

const DEVICE_CODE_URL = "https://oauth2.googleapis.com/device/code";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/youtube";

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestPost({ request }) {
  try {
    const body = await request.json().catch(() => ({}));
    const action = (body.action || "").trim();
    const clientId = String(body.clientId || "").trim();
    const clientSecret = String(body.clientSecret || "").trim();

    if (action === "start") {
      if (!clientId) {
        return jsonResponse({ ok: false, error: "Google OAuth TV Client ID is required" }, 400, {
          "Cache-Control": "no-store",
        });
      }
      const resp = await fetch(DEVICE_CODE_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: clientId, scope: SCOPE }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.device_code) {
        return jsonResponse(
          { ok: false, error: data.error_description || data.error || `Google OAuth HTTP ${resp.status}` },
          400,
          { "Cache-Control": "no-store" }
        );
      }
      return jsonResponse(
        {
          ok: true,
          deviceCode: data.device_code,
          userCode: data.user_code,
          verificationUrl: data.verification_url || "https://www.google.com/device",
          expiresIn: data.expires_in || 1800,
          interval: data.interval || 5,
        },
        200,
        { "Cache-Control": "no-store" }
      );
    }

    if (action === "poll") {
      const deviceCode = String(body.deviceCode || "").trim();
      if (!clientId || !deviceCode) {
        return jsonResponse({ ok: false, error: "Missing clientId or deviceCode" }, 400, {
          "Cache-Control": "no-store",
        });
      }
      const params = new URLSearchParams({
        client_id: clientId,
        device_code: deviceCode,
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      });
      if (clientSecret) params.set("client_secret", clientSecret);

      const resp = await fetch(TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: params,
      });
      const data = await resp.json().catch(() => ({}));
      if (data.error === "authorization_pending" || data.error === "slow_down") {
        return jsonResponse({ ok: true, status: "pending" }, 200, { "Cache-Control": "no-store" });
      }
      if (!resp.ok || !data.access_token) {
        return jsonResponse(
          { ok: false, status: "error", error: data.error_description || data.error || `Token HTTP ${resp.status}` },
          400,
          { "Cache-Control": "no-store" }
        );
      }

      const payload = encodeB64Url(
        JSON.stringify({
          accessToken: data.access_token,
          refreshToken: data.refresh_token || "",
          clientId,
          clientSecret,
          expiresAt: Date.now() + (Number(data.expires_in) || 3500) * 1000,
          poToken: "",
        })
      );

      return jsonResponse(
        { ok: true, status: "authorized", hasOAuthToken: true },
        200,
        {
          "Cache-Control": "no-store",
          "Set-Cookie": makeSessionCookie("opus_yt_oauth", payload),
        }
      );
    }

    return jsonResponse({ ok: false, error: "Invalid action" }, 400, { "Cache-Control": "no-store" });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message || "OAuth request failed" }, 500, {
      "Cache-Control": "no-store",
    });
  }
}
