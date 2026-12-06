// APNs(Apple プッシュ通知)にプッシュを1件送る。ES256 の JWT で認証する。
// 必要な秘密: APNS_KEY_P8(.p8 の中身), APNS_KEY_ID, APNS_TEAM_ID。トピックはアプリのバンドルID。
// TestFlight / 製品版のアプリは本番APNs(api.push.apple.com)を使う。
const BUNDLE_ID = "io.github.ut181749ut.otsukai";
const APNS_HOST = "https://api.push.apple.com";

export const apnsReady = (env) => Boolean(env.APNS_KEY_P8 && env.APNS_KEY_ID && env.APNS_TEAM_ID);

let cached = null; // { jwt, exp }

function b64url(buf) {
  let bin;
  if (typeof buf === "string") bin = buf;
  else { bin = ""; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i++) bin += String.fromCharCode(u[i]); }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function pemToBuffer(pem) {
  const b64 = pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const bin = atob(b64);
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return buf.buffer;
}

async function makeJwt(env) {
  const now = Math.floor(Date.now() / 1000);
  if (cached && cached.exp > now + 60) return cached.jwt;
  const header = b64url(JSON.stringify({ alg: "ES256", kid: env.APNS_KEY_ID }));
  const payload = b64url(JSON.stringify({ iss: env.APNS_TEAM_ID, iat: now }));
  const data = header + "." + payload;
  const key = await crypto.subtle.importKey("pkcs8", pemToBuffer(env.APNS_KEY_P8), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(data));
  const jwt = data + "." + b64url(sig);
  cached = { jwt, exp: now + 3000 }; // APNsのJWTは最大1時間。余裕をもって約50分で作り直す
  return jwt;
}

// 1台にプッシュを送る。戻り値は { ok } か { error }。失敗してもアプリ全体は止めない。
export async function sendPush(env, token, { title, body, data, category, imageUrl }) {
  if (!apnsReady(env) || !token) return { error: "not_ready" };
  let jwt;
  try { jwt = await makeJwt(env); } catch (e) { cached = null; return { error: "jwt", message: String(e?.message || e) }; }
  const aps = { alert: { title, body }, sound: "default" };
  if (category) aps.category = category;        // 「買う」ボタン用のカテゴリ
  if (imageUrl) aps["mutable-content"] = 1;      // 画像を出すため(Service Extensionが受け取る)
  const r = await fetch(APNS_HOST + "/3/device/" + token, {
    method: "POST",
    headers: {
      authorization: "bearer " + jwt,
      "apns-topic": BUNDLE_ID,
      "apns-push-type": "alert",
      "apns-priority": "10",
    },
    body: JSON.stringify({ aps, ...(imageUrl ? { image_url: imageUrl } : {}), ...data }),
  });
  if (r.ok) return { ok: true };
  const text = await r.text().catch(() => "");
  // 410 = トークンが無効(アプリを消した等)。呼び出し側で消せるように reason を返す
  let reason = ""; try { reason = JSON.parse(text)?.reason || ""; } catch {}
  return { error: "apns_" + r.status, reason };
}
