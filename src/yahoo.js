// Yahoo!ショッピング 商品検索API(v3)
// 必要な値: YAHOO_CLIENT_ID(Yahoo!デベロッパーネットワークのClient ID)
// 任意: YAHOO_VC_SID / YAHOO_VC_PID(バリューコマースのsid・pid。入れると商品リンクに紹介料が付く)

const API = "https://shopping.yahooapis.jp/ShoppingWebService/V3/itemSearch";

export const yahooReady = (env) => Boolean(env.YAHOO_CLIENT_ID);

const SORTS = { "+itemPrice": "+price", "-reviewAverage": "-review_count", "-reviewCount": "-review_count", standard: "-score" };

async function call(env, params) {
  const q = new URLSearchParams({ appid: env.YAHOO_CLIENT_ID, results: "5", in_stock: "true", ...params });
  const r = await fetch(`${API}?${q}`, { headers: { "User-Agent": "otsukai-ai/0.3" } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) return { error: "yahoo_error", message: d?.Error?.Message || d?.error?.message || "HTTP " + r.status };
  return (d.hits || []).map((h) => normalizeYahoo(h, env)).filter((x) => x.url && x.price > 0);
}

// Yahoo商品画像を大きいサイズ(/i/l/)にする
function bigImg(url) {
  return url && /item-shopping\.c\.yimg\.jp\/i\/[a-z]\//.test(url) ? url.replace(/\/i\/[a-z]\//, "/i/l/") : url;
}

// バリューコマースのMyLink形式。Yahooの商品URLを包むと、そのまま紹介料のつくリンクになる
export function vcLink(env, url) {
  if (!env?.YAHOO_VC_SID || !env?.YAHOO_VC_PID || !url) return url;
  return `https://ck.jp.ap.valuecommerce.com/servlet/referral?sid=${env.YAHOO_VC_SID}&pid=${env.YAHOO_VC_PID}&vc_url=${encodeURIComponent(url)}`;
}

export function normalizeYahoo(h, env) {
  const ship = Number(h?.shipping?.code);
  return {
    item_code: "yahoo:" + h.code,
    store: "Yahoo!ショッピング",
    name: h.name || "",
    price: Number(h.price) || 0,
    // 2: 送料無料 / 3: 条件付き送料無料 / 1: 設定なし(送料がかかることが多い)
    postage_included: ship === 2 ? true : ship === 3 ? null : false,
    shop: h?.seller?.name || "",
    review: h?.review?.count ? { average: h.review.rate, count: h.review.count } : null,
    url: vcLink(env, h.url),
    // Yahoo画像は /i/g/(約7KB)が極小なので /i/l/(大・約68KB)に差し替えて鮮明にする
    image: bigImg(h?.image?.medium || h?.image?.small),
    jan: h.janCode || undefined,
  };
}

export async function yahooSearch(env, input) {
  const p = { sort: SORTS[input.sort] || "-score" };
  if (input.jan) p.jan_code = String(input.jan).replace(/\D/g, "").slice(0, 14);
  else p.query = String(input.keyword || "").slice(0, 100);
  if (input.max_price) p.price_to = String(input.max_price | 0);
  if (input.min_price) p.price_from = String(input.min_price | 0);
  return call(env, p);
}

// 注文ボタン用に、今の値段とリンクを取り直す。JAN → 商品名 → 商品コードの順で探し、同じ商品コードのものを返す
export async function yahooItem(env, code, jan, name) {
  const tries = [];
  if (jan) tries.push({ jan_code: String(jan), results: "20" });
  if (name) tries.push({ query: String(name).slice(0, 100), results: "20" });
  tries.push({ query: String(code), results: "10" });
  for (const p of tries) {
    const r = await call(env, p);
    const hit = Array.isArray(r) ? r.find((x) => x.item_code === "yahoo:" + code) : null;
    if (hit) return hit;
  }
  return null;
}
