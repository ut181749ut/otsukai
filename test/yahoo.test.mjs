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

// 3. バリューコマースのIDがあれば付ける
await searchAll({ ...env, YAHOO_VC_AFFILIATE_ID: "vc123" }, { keyword: "x" });
assert.equal(new URL(calls.at(-1)).searchParams.get("affiliate_type"), "vc");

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
console.log("ok: Yahoo!ショッピング");
