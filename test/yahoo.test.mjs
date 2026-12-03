// Yahoo!ショッピングの検索と注文ボタンを、偽のAPIで確かめる
import assert from "node:assert/strict";
import worker, { searchAll } from "../src/worker.js";

const HIT = { code: "drugstore_123", name: "アタックZERO 詰め替え 1620g", price: 1078, url: "https://store.shopping.yahoo.co.jp/drugstore/123.html", image: { medium: "https://item-shopping.c.yimg.jp/i/g/x" }, seller: { name: "ドラッグ屋" }, shipping: { code: 2 }, review: { rate: 4.6, count: 820 }, janCode: "4901301400000", inStock: true };
let calls = [], claude = [];
globalThis.fetch = async (url, init = {}) => {
  url = String(url); calls.push(url);
  const res = (d, s = 200) => new Response(JSON.stringify(d), { status: s });
  if (url.startsWith("https://shopping.yahooapis.jp/")) return res({ hits: [HIT] });
  if (url.includes("api.anthropic.com")) return res(claude.shift());
  throw new Error("unexpected " + url);
};
const env = { YAHOO_CLIENT_ID: "cid", AMAZON_PARTNER_TAG: "otsukaiai-22", ANTHROPIC_API_KEY: "x", ASSETS: { fetch: () => new Response("") } };

// 1. キーワードで探す: 在庫ありだけ、値段の上限、Client ID
let items = await searchAll(env, { keyword: "アタックZERO 詰め替え", max_price: 1500, sort: "+itemPrice" });
const u = new URL(calls.at(-1));
assert.equal(u.searchParams.get("appid"), "cid");
assert.equal(u.searchParams.get("query"), "アタックZERO 詰め替え");
assert.equal(u.searchParams.get("price_to"), "1500");
assert.equal(u.searchParams.get("in_stock"), "true");
assert.equal(u.searchParams.get("sort"), "+price");
assert.equal(items[0].item_code, "yahoo:drugstore_123");
assert.equal(items[0].store, "Yahoo!ショッピング");
assert.equal(items[0].postage_included, true);
assert.equal(items[0].jan, "4901301400000");

// 2. JANコードで探す(写真のバーコードから)
await searchAll(env, { keyword: "アタックZERO", jan: "4901-3014-00000" });
assert.equal(new URL(calls.at(-1)).searchParams.get("jan_code"), "4901301400000");
assert.equal(new URL(calls.at(-1)).searchParams.get("query"), null);

// 3. バリューコマースのsid/pidがあれば、商品URLを紹介料つきのリンクに包む
const vcItems = await searchAll({ ...env, YAHOO_VC_SID: "3791228", YAHOO_VC_PID: "892765593" }, { keyword: "x" });
const vcUrl = new URL(vcItems[0].url);
assert.equal(vcUrl.host, "ck.jp.ap.valuecommerce.com");
assert.equal(vcUrl.searchParams.get("sid"), "3791228");
assert.equal(vcUrl.searchParams.get("pid"), "892765593");
assert.equal(vcUrl.searchParams.get("vc_url"), HIT.url);

// 4. 会話: 探した店の名前をAIに渡し、Amazonのリンクも並べる。注文ボタンは取り直した値段で
claude = [
  { stop_reason: "tool_use", content: [{ type: "tool_use", id: "s", name: "search_products", input: { keyword: "アタックZERO 詰め替え" } }] },
  { stop_reason: "tool_use", content: [{ type: "tool_use", id: "c", name: "show_checkout", input: { item_code: "yahoo:drugstore_123", quantity: 2 } }] },
  { stop_reason: "end_turn", content: [{ type: "text", text: "どうぞ" }] },
];
const r = await (await worker.fetch(new Request("https://t/api/chat", { method: "POST", body: JSON.stringify({ messages: [{ role: "user", content: "洗剤" }] }) }), env)).json();
const toolRes = JSON.parse(r.messages[1].content[0].content);
assert.deepEqual(toolRes.searched, ["Yahoo!ショッピング"]);
assert.ok(r.events.some((e) => e.type === "store_link"));
const co = r.events.find((e) => e.type === "checkout");
assert.equal(co.amount, 2156);
assert.equal(co.url, HIT.url);

// 5. 「Yahoo!で」と言われたらAmazonのリンクは出さない
claude = [
  { stop_reason: "tool_use", content: [{ type: "tool_use", id: "s", name: "search_products", input: { keyword: "x", store: "yahoo" } }] },
  { stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] },
];
const r2 = await (await worker.fetch(new Request("https://t/api/chat", { method: "POST", body: JSON.stringify({ messages: [{ role: "user", content: "x" }] }) }), env)).json();
assert.ok(!r2.events.some((e) => e.type === "store_link"));
// 6. 前の返事で探した商品を「1番を買う」で頼まれ、Yahoo!で引き直せないときは、会話の中の検索結果を使う
const hist = [
  { role: "user", content: "洗剤" },
  { role: "assistant", content: [{ type: "tool_use", id: "s1", name: "search_products", input: { keyword: "洗剤" } }] },
  { role: "user", content: [{ type: "tool_result", tool_use_id: "s1", content: JSON.stringify({ items: [{ item_code: "yahoo:lohaco_9", store: "Yahoo!ショッピング", name: "アリエール 4個", price: 4280, postage_included: true, shop: "LOHACO", url: "https://store.shopping.yahoo.co.jp/lohaco/9.html" }, { item_code: "yahoo:evil_1", name: "x", price: 1, url: "https://evil.example/x" }] }) }] },
  { role: "assistant", content: [{ type: "text", text: "1. アリエール" }] },
  { role: "user", content: "1番を買う" },
];
const ask2 = async (code) => {
  claude = [
    { stop_reason: "tool_use", content: [{ type: "tool_use", id: "c", name: "show_checkout", input: { item_code: code } }] },
    { stop_reason: "end_turn", content: [{ type: "text", text: "どうぞ" }] },
  ];
  return (await worker.fetch(new Request("https://t/api/chat", { method: "POST", body: JSON.stringify({ messages: hist }) }), env)).json();
};
let r3 = await ask2("yahoo:lohaco_9");
const co3 = r3.events.find((e) => e.type === "checkout");
assert.equal(co3.amount, 4280);
assert.equal(co3.url, "https://store.shopping.yahoo.co.jp/lohaco/9.html");
// お店以外のリンクは使わない
r3 = await ask2("yahoo:evil_1");
assert.ok(!r3.events.some((e) => e.type === "checkout"));
console.log("ok: Yahoo!ショッピング");
