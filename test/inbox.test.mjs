// 「あとで探す」: 写真を受け取り、裏でAIが探し、リストに結果が残るまでを偽のAPIで確かめる
import assert from "node:assert/strict";
import worker, { InboxDO } from "../src/worker.js";

// 偽の Durable Object の保存場所
function fakeStorage() {
  const m = new Map(); let alarm = null;
  return {
    m, get alarm() { return alarm; },
    get: async (k) => m.get(k),
    put: async (k, v) => { if (typeof k === "object") for (const [a, b] of Object.entries(k)) m.set(a, b); else m.set(k, v); },
    delete: async (k) => { for (const x of [].concat(k)) m.delete(x); },
    list: async ({ prefix }) => new Map([...m].filter(([k]) => k.startsWith(prefix))),
    setAlarm: async (t) => { alarm = t; },
  };
}
const storage = fakeStorage();
let obj;
const env = {
  YAHOO_CLIENT_ID: "cid", AMAZON_PARTNER_TAG: "otsukaiai-22", ANTHROPIC_API_KEY: "x", ASSETS: { fetch: () => new Response("") },
  INBOX: { idFromName: (n) => n, get: () => ({ fetch: (r) => obj.fetch(r) }) },
};
obj = new InboxDO({ storage }, env);

const HIT = { code: "s_1", name: "アタックZERO 詰め替え 1620g", price: 1078, url: "https://store.shopping.yahoo.co.jp/s/1.html", image: { medium: "https://i/x" }, seller: { name: "ドラッグ屋" }, shipping: { code: 2 } };
let claude = [], aiCalls = [];
globalThis.fetch = async (url, init = {}) => {
  url = String(url);
  const res = (d, s = 200) => new Response(JSON.stringify(d), { status: s });
  if (url.startsWith("https://shopping.yahooapis.jp/")) return res({ hits: [HIT] });
  if (url.includes("api.anthropic.com")) { aiCalls.push(JSON.parse(init.body)); return res(claude.shift()); }
  if (url.startsWith("https://api.push.apple.com/")) { pushCalls.push({ url, headers: init.headers, body: JSON.parse(init.body) }); return new Response("", { status: 200 }); }
  throw new Error("unexpected " + url);
};
let pushCalls = [];
const api = async (path, method = "GET", body) =>
  (await worker.fetch(new Request("https://t" + path, method === "GET" ? {} : { method, body: JSON.stringify(body) }), env)).json();
const DEV = "dev_abcdefghijklmnop";

// 1. 端末IDがおかしければ断る
assert.equal((await api("/api/inbox/add", "POST", { device: "x", image: "AAAA" })).error, "bad_device");

// 2. 写真を受け取ると、すぐ返事をして「探し中」で残る
const add = await api("/api/inbox/add", "POST", { device: DEV, image: "AAAA", thumb: "data:image/jpeg;base64,BB", text: "" });
assert.ok(add.ok && add.id);
let list = (await api("/api/inbox/list?device=" + DEV)).entries;
assert.equal(list.length, 1);
assert.equal(list[0].status, "pending");
assert.ok(storage.alarm !== null);
assert.equal(aiCalls.length, 0); // まだAIは呼ばない(すぐ返す)

// 3. 裏で探す: 写真はSonnetに渡り、選ばれた商品と特定した名前が残る。写真は消える
claude = [
  { stop_reason: "tool_use", content: [{ type: "tool_use", id: "a", name: "search_products", input: { keyword: "アタックZERO 詰め替え 1620g" } }] },
  { stop_reason: "tool_use", content: [{ type: "tool_use", id: "b", name: "show_products", input: { identified: "アタックZERO 詰め替え 1620g", items: [{ item_code: "yahoo:s_1", match: "exact" }] } }] },
  { stop_reason: "end_turn", content: [{ type: "text", text: "同じ商品が見つかりました" }] },
];
await obj.alarm();
assert.equal(aiCalls[0].model, "claude-sonnet-5-5");
assert.equal(aiCalls[0].messages[0].content[0].type, "image");
assert.match(aiCalls[0].system, /あとで探す/);
const e = (await api(`/api/inbox/item?device=${DEV}&id=${add.id}`)).entry;
assert.equal(e.status, "found");
assert.equal(e.identified, "アタックZERO 詰め替え 1620g");
assert.equal(e.summary, "同じ商品が見つかりました");
assert.equal(e.items[0].url, HIT.url);
assert.equal(e.items[0].match, "exact");
assert.ok(e.amazon.url.includes("tag=otsukaiai-22"));
assert.ok(!storage.m.has("img:" + add.id));
assert.ok(e.thumb);

// 3.5 プッシュ通知: トークンを登録しておくと、見つかったときにAPNs(本番)へ送られる
const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const pkcs8 = Buffer.from(await crypto.subtle.exportKey("pkcs8", kp.privateKey)).toString("base64").replace(/(.{64})/g, "$1\n");
env.APNS_KEY_P8 = "-----BEGIN PRIVATE KEY-----\n" + pkcs8 + "\n-----END PRIVATE KEY-----\n";
env.APNS_KEY_ID = "ABC123DEF4"; env.APNS_TEAM_ID = "TEAM123456";
assert.ok((await api("/api/inbox/token", "POST", { device: DEV, token: "a".repeat(64) })).ok);
const addP = await api("/api/inbox/add", "POST", { device: DEV, image: "DDDD" });
claude = [
  { stop_reason: "tool_use", content: [{ type: "tool_use", id: "a", name: "search_products", input: { keyword: "コーヒー豆" } }] },
  { stop_reason: "tool_use", content: [{ type: "tool_use", id: "b", name: "show_products", input: { identified: "コーヒー豆 500g", items: [{ item_code: "yahoo:s_1", match: "exact" }] } }] },
  { stop_reason: "end_turn", content: [{ type: "text", text: "見つかりました" }] },
];
pushCalls = [];
await obj.alarm();
assert.equal(pushCalls.length, 1);
assert.ok(String(pushCalls[0].headers.authorization).startsWith("bearer "));
assert.equal(pushCalls[0].headers["apns-topic"], "io.github.ut181749ut.otsukai");
assert.equal(pushCalls[0].body.aps.alert.title, "見つかりました");
await api("/api/inbox/delete", "POST", { device: DEV, id: addP.id });

// 4. AIが失敗したら「エラー」で残り、写真は残る → やり直せる
const add2 = await api("/api/inbox/add", "POST", { device: DEV, image: "CCCC" });
claude = [{ type: "error", error: { message: "overloaded" } }];
globalThis.fetch = ((orig) => async (url, init) => String(url).includes("anthropic") ? new Response(JSON.stringify({ error: { message: "overloaded" } }), { status: 529 }) : orig(url, init))(globalThis.fetch);
await obj.alarm();
const e2 = (await api(`/api/inbox/item?device=${DEV}&id=${add2.id}`)).entry;
assert.equal(e2.status, "error");
assert.ok(storage.m.has("img:" + add2.id));
assert.ok((await api("/api/inbox/retry", "POST", { device: DEV, id: add2.id })).ok);

// 5. 消せる
await api("/api/inbox/delete", "POST", { device: DEV, id: add.id });
list = (await api("/api/inbox/list?device=" + DEV)).entries;
assert.ok(!list.some((x) => x.id === add.id));

// 6. 1日の上限
for (let i = 0; i < 40; i++) await obj.add({ image: "A" });
const over = await api("/api/inbox/add", "POST", { device: DEV, image: "A" });
assert.equal(over.error, "daily_limit");

console.log("ok: あとで探す(受け箱)");
