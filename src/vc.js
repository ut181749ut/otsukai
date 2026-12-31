// バリューコマース 商品API(Yahoo!以外の提携ストアをまとめて探す)
// 必要な値: VC_TOKEN(管理画面「ツール > Webサービス」のトークン)
// 任意: VC_EC_CODES(探す店を絞るときの ec_code。カンマ区切り。空なら提携済みの店すべて)
//
// 決まり: 商品を画面に出すときは、商品ごとの表示カウント用の画像(pvImg)も一緒に出す。
// そのため、pv を出せる画面(caps に "pv" を付けて送ってくる画面)にだけ結果を返す。

const API = "https://webservice.valuecommerce.ne.jp/productdb/search";
const FETCH_N = 20; // 多めに取って、関係ない物を落としてから上位を返す
const RETURN_N = 5;

export const vcReady = (env) => Boolean(env?.VC_TOKEN);
export const VC_LABEL = "提携ストア(LOHACO・家電量販店・書店など)";

const norm = (s) => String(s || "").normalize("NFKC").toLowerCase();
const https = (u) => (u ? String(u).replace(/^\/\//, "https://").replace(/^http:\/\//, "https://") : "");

// 短くて同じ商品なら同じになる番号(AIが item_code として持ち回る)
function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

function image(it) {
  const u = it?.imageFree?.url || it?.imageLarge?.url || it?.imageSmall?.url || "";
  // Yahoo系の画像置き場は /i/l/ が大きい版
  return https(/item-shopping\.c\.yimg\.jp\/i\/[a-z]\//.test(u) ? u.replace(/\/i\/[a-z]\//, "/i/l/") : u);
}

// pvImg は <img src="//ad.jp.ap.valuecommerce.com/servlet/gifbanner?vs=..&vp=.."> の形で返る。バリューコマースの画像だけ通す
function pvUrl(tag) {
  const m = /src\s*=\s*["']([^"']+)["']/i.exec(String(tag || ""));
  const u = m ? https(m[1].replace(/&amp;/g, "&")) : "";
  return /^https:\/\/[a-z0-9.-]+\.valuecommerce\.com\//.test(u) ? u : "";
}

export function normalizeVc(it) {
  const guid = String(it?.guid || "");
  const url = https(it?.link);
  return {
    item_code: "vc:" + (it?.ecCode || "x") + ":" + hash(guid || url),
    store: String(it?.merchantName || it?.subStoreName || "提携ストア"),
    name: String(it?.title || ""),
    price: Number(it?.price) || 0,
    postage_included: null, // 送料はAPIで分からない
    shop: "",
    review: null,
    url,
    image: image(it),
    pv: pvUrl(it?.pvImg),
    jan: it?.janCode || undefined,
  };
}

async function call(env, params) {
  const q = new URLSearchParams({ token: env.VC_TOKEN, format: "json", results_per_page: String(FETCH_N), ...params });
  if (env.VC_EC_CODES && !q.has("ec_code")) q.set("ec_code", String(env.VC_EC_CODES).replace(/\s+/g, ""));
  const r = await fetch(`${API}?${q}`, { headers: { "User-Agent": "otsukai-ai/0.3" } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || (d.status && d.status !== "OK")) return { error: "vc_error", message: d.status || "HTTP " + r.status };
  return (Array.isArray(d.items) ? d.items : [])
    .map(normalizeVc)
    .filter((x) => x.price > 0 && x.pv && /^https:\/\/[a-z0-9.-]+\.valuecommerce\.com\//.test(x.url));
}

export async function vcSearch(env, input) {
  const jan = String(input.jan || "").replace(/\D/g, "").slice(0, 14);
  const keyword = String(input.keyword || jan || "").slice(0, 100).trim();
  if (!keyword) return [];
  const p = { keyword };
  if (input.max_price) p.price_max = String(input.max_price | 0);
  if (input.min_price) p.price_min = String(input.min_price | 0);
  const all = await call(env, p);
  if (!Array.isArray(all)) return all;

  // このAPIは言葉の一部が合うだけの物も返すので、言葉が全部入っている商品を優先する
  const words = norm(keyword).split(/\s+/).filter(Boolean);
  const hit = all.filter((x) => { const n = norm(x.name); return words.every((w) => n.includes(w)); });
  let items = hit.length ? hit : all;
  if (jan) {
    const same = items.filter((x) => String(x.jan || "") === jan);
    if (same.length) items = same;
  }
  if (input.sort === "+itemPrice") items = [...items].sort((a, b) => a.price - b.price);
  return items.slice(0, RETURN_N);
}

// 注文ボタン用に、今の値段を取り直す。商品ページのURL(紹介リンクの vc_url)で引く
export async function vcItem(env, code, hint) {
  let guid = "";
  try { guid = new URL(String(hint?.url || "")).searchParams.get("vc_url") || ""; } catch {}
  if (!guid) return null;
  const r = await call(env, { product_url: guid, results_per_page: "5" });
  return Array.isArray(r) ? r.find((x) => x.item_code === code) || null : null;
}
