import { CORS_HEADERS, jsonResponse, upgradeThumbUrl, ytmPost } from "./_innertube.js";

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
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

    return jsonResponse(
      {
        ok: true,
        signedIn: true,
        name: info.name,
        handle: info.handle,
        avatar: info.avatar,
      },
      200,
      { "Cache-Control": "private, no-store" }
    );
  } catch (err) {
    return jsonResponse(
      { ok: false, error: err.message || "Authentication failed" },
      401,
      { "Cache-Control": "private, no-store" }
    );
  }
}
