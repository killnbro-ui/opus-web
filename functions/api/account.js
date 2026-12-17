import {
  CORS_HEADERS,
  encodeB64Url,
  extractEssentialYtmCookies,
  jsonResponse,
  makeSessionCookie,
  readAuthFromRequest,
  upgradeThumbUrl,
  ytmPost,
} from "./_innertube.js";

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestGet({ request }) {
  const auth = readAuthFromRequest(request);
  return jsonResponse(
    {
      ok: true,
      hasCookieSession: Boolean(auth.ytmCookie),
      hasOAuthToken: Boolean(auth.accessToken),
      hasPoToken: Boolean(auth.poToken),
    },
    200,
    { "Cache-Control": "private, no-store" }
  );
}

function extractAccountInfo(root) {
  let name = "";
  let handle = "";
  let avatar = "";

  function walk(node) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    const hdr = node.activeAccountHeaderRenderer;
    if (hdr) {
      name =
        (hdr.accountName?.runs || []).map((r) => r.text).join("").trim() ||
        hdr.accountName?.simpleText ||
        "";
      handle =
        (hdr.channelHandle?.runs || []).map((r) => r.text).join("").trim() ||
        hdr.channelHandle?.simpleText ||
        (hdr.email?.runs || []).map((r) => r.text).join("").trim() ||
        hdr.email?.simpleText ||
        "";
      const thumbs = hdr.accountPhoto?.thumbnails || [];
      if (thumbs.length) avatar = upgradeThumbUrl(thumbs[thumbs.length - 1].url);
      return;
    }
    for (const k of Object.keys(node)) walk(node[k]);
  }

  walk(root);
  return { name, handle, avatar };
}

export async function onRequestPost({ request }) {
  try {
    const body = await request.json().catch(() => ({}));

    if (body.action === "signout") {
      return jsonResponse(
        { ok: true, signedOut: true },
        200,
        {
          "Cache-Control": "private, no-store",
          "Set-Cookie": [
            makeSessionCookie("opus_ytm_auth", ""),
            makeSessionCookie("opus_yt_oauth", ""),
          ],
        }
      );
    }

    if (body.action === "save_token") {
      const accessToken = String(body.accessToken || "").trim();
      const poToken = String(body.poToken || "").trim();
      if (!accessToken && !poToken) {
        return jsonResponse({ ok: false, error: "Provide an OAuth access token or PO-Token" }, 400, {
          "Cache-Control": "private, no-store",
        });
      }
      const payload = encodeB64Url(
        JSON.stringify({
          accessToken,
          refreshToken: String(body.refreshToken || "").trim(),
          clientId: String(body.clientId || "").trim(),
          clientSecret: String(body.clientSecret || "").trim(),
          expiresAt: Number(body.expiresAt) || 0,
          poToken,
        })
      );
      return jsonResponse(
        { ok: true, hasOAuthToken: Boolean(accessToken), hasPoToken: Boolean(poToken) },
        200,
        {
          "Cache-Control": "private, no-store",
          "Set-Cookie": makeSessionCookie("opus_yt_oauth", payload),
        }
      );
    }

    const cookie = (request.headers.get("X-YTM-Cookie") || body.cookie || "").trim();
    if (!cookie) {
      return jsonResponse({ ok: false, error: "Cookie is required" }, 400, {
        "Cache-Control": "private, no-store",
      });
    }

    const data = await ytmPost("account/account_menu", {}, cookie);
    const info = extractAccountInfo(data);
    if (!info.name) {
      return jsonResponse(
        {
          ok: false,
          error: "Could not verify YouTube Music session. Make sure you are signed in to music.youtube.com and copied the full Cookie header.",
        },
        401,
        { "Cache-Control": "private, no-store" }
      );
    }

    const essential = extractEssentialYtmCookies(cookie) || cookie.slice(0, 3500);
    const encoded = encodeB64Url(essential);

    return jsonResponse(
      {
        ok: true,
        signedIn: true,
        streamAuthSynced: true,
        name: info.name,
        handle: info.handle,
        avatar: info.avatar,
      },
      200,
      {
        "Cache-Control": "private, no-store",
        "Set-Cookie": makeSessionCookie("opus_ytm_auth", encoded),
      }
    );
  } catch (err) {
    return jsonResponse(
      { ok: false, error: err.message || "Authentication failed" },
      401,
      { "Cache-Control": "private, no-store" }
    );
  }
}
