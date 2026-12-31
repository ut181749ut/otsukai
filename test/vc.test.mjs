// バリューコマース商品API(提携ストア)の検索と注文ボタンを、偽のAPIで確かめる
import assert from "node:assert/strict";
import { searchAll } from "../src/worker.js";
import { vcItem, normalizeVc } from "../src/vc.js";

const mk = (o) => ({
  title: "エレコム USBケーブル Type-C 1m", link: "//ck.jp.ap.valuecommerce.com/servlet/referral?vs=1&vp=2&va=3&vc_url=http%3A%2F%2Fshop.example%2Fa",
  guid: "http://shop.example/a", pvImg: '<img src="//ad.jp.ap.valuecommerce.com/servlet/gifbanner?vs=1&vp=2" height="1" width="1" border="0">',
  merchantName: "エレコムダイレクトショップ", ecCode: "0abc", janCode: "4900000000001", price: 980,
  imageSmall: { url: "" }, imageLarge: { url: "http://shop.example/l.jpg" }, imageFree: { url: "http://shop.example/f.jpg" }, ...o,
});
const ITEMS = [
  mk({}),
  mk({ title: "じゃがりこ サラダ", guid: "http://shop.example/b", link: "//ck.jp.ap.valuecommerce.com/servlet/referral?vs=1&vp=2&vc_url=http%3A%2F%2Fshop.example%2Fb", price: 105, janCode: "" }),
  mk({ title: "ＵＳＢケーブル　Ｔｙｐｅ－Ｃ 2m", guid: "http://shop.example/c", link: "//ck.jp.ap.valuecommerce.com/servlet/referral?vs=1&vp=2&vc_url=http%3A%2F%2Fshop.example%2Fc", price: 500, janCode: "4900000000002" }),
  mk({ title: "USBケーブル 表示タグなし", guid: "http://shop.example/d", pvImg: "", price: 100 }),
  mk({ title: "USBケーブル よそのリンク", guid: "http://shop.example/e", link: "https://evil.example/x", price: 100 }),
];
let calls = [], status = "OK";
globalThis.fetch = async (url) => {
  url = String(url); calls.push(url);
  if (url.startsWith("https://webservice.valuecommerce.ne.jp/productdb/search")) {
    const pu = new URL(url).searchParams.get("product_url");
    return new Response(JSON.stringify({ status, items: pu ? ITEMS.filter((i) => i.guid === pu) : ITEMS }));
  }
  throw new Error("unexpected " + url);
};
const env = { VC_TOKEN: "tok" };

// 1. 表示カウント用の画像を出せない画面(古いアプリ)には返さない
let r = await searchAll(env, { keyword: "USBケーブル" });
assert.equal(r.error, "no_store");
assert.equal(calls.length, 0);

// 2. 出せる画面には返す。言葉が全部入っている商品だけ(全角も同じ扱い)。タグなし・よそのリンクは落とす
r = await searchAll(env, { keyword: "USBケーブル Type-C", max_price: 2000, min_price: 100 }, { pv: true });
const u = new URL(calls.at(-1));
assert.equal(u.searchParams.get("token"), "tok");
assert.equal(u.searchParams.get("format"), "json");
assert.equal(u.searchParams.get("keyword"), "USBケーブル Type-C");
assert.equal(u.searchParams.get("price_max"), "2000");
assert.equal(u.searchParams.get("price_min"), "100");
assert.equal(u.searchParams.get("ec_code"), null);
assert.deepEqual(r.map((x) => x.price), [980, 500]);
assert.equal(r[0].store, "エレコムダイレクトショップ");
assert.equal(r[0].url, "https://ck.jp.ap.valuecommerce.com/servlet/referral?vs=1&vp=2&va=3&vc_url=http%3A%2F%2Fshop.example%2Fa");
assert.equal(r[0].pv, "https://ad.jp.ap.valuecommerce.com/servlet/gifbanner?vs=1&vp=2");
assert.equal(r[0].image, "https://shop.example/f.jpg");
assert.equal(r[0].postage_included, null);
assert.match(r[0].item_code, /^vc:0abc:[a-z0-9]+$/);
assert.notEqual(r[0].item_code, r[1].item_code);

// 3. 安い順
r = await searchAll(env, { keyword: "USBケーブル Type-C", sort: "+itemPrice" }, { pv: true });
assert.deepEqual(r.map((x) => x.price), [500, 980]);

// 4. JANが合う商品があればそれだけ
r = await searchAll(env, { keyword: "USBケーブル", jan: "4900-0000-00002" }, { pv: true });
assert.deepEqual(r.map((x) => x.jan), ["4900000000002"]);

// 5. 店を指定されたら(yahooなど)提携ストアは探さない。店の絞り込み設定は ec_code に入る
const n = calls.length;
r = await searchAll(env, { keyword: "USBケーブル", store: "yahoo" }, { pv: true });
assert.equal(r.error, "no_store"); assert.equal(calls.length, n);
await searchAll({ ...env, VC_EC_CODES: "0abc, 0def" }, { keyword: "USBケーブル" }, { pv: true });
assert.equal(new URL(calls.at(-1)).searchParams.get("ec_code"), "0abc,0def");

// 6. 注文ボタン: 商品ページのURLで今の値段を引き直す
const first = normalizeVc(ITEMS[0]);
const again = await vcItem(env, first.item_code, { url: first.url });
assert.equal(new URL(calls.at(-1)).searchParams.get("product_url"), "http://shop.example/a");
assert.equal(again.item_code, first.item_code);
assert.equal(await vcItem(env, first.item_code, { url: "" }), null);

// 6b. 言葉が多くて合う商品が少ないときは、言葉を減らして探し直す。商品名に合わない物は出さない(関係ない物で埋めない)
calls = [];
r = await searchAll(env, { keyword: "エレコム USBケーブル Type-C 1m 白" }, { pv: true });
assert.deepEqual(calls.map((c) => new URL(c).searchParams.get("keyword")), ["エレコム USBケーブル Type-C 1m 白", "エレコム USBケーブル Type-C 1m", "USBケーブル Type-C 1m"]);
assert.deepEqual(r.map((x) => x.price), [980]);
r = await searchAll(env, { keyword: "洗濯機" }, { pv: true });
assert.deepEqual(r, []);

// 7. APIがエラーを返したら、エラーとして返す(落ちない)
status = "INVALID_TOKEN";
r = await searchAll(env, { keyword: "USBケーブル" }, { pv: true });
assert.equal(r.error, "vc_error"); assert.equal(r.message, "INVALID_TOKEN");
console.log("ok: valuecommerce");
