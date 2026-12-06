// 気になったものリスト(端末ごと)。共有された写真を受け取り、裏でAIに探させて結果をとっておく。
// 端末ごとに1つの Durable Object。端末ID(アプリが作るランダムな文字列)が鍵の代わり。
import { runBackground } from "./worker.js";
import { sendPush } from "./push.js";

const MAX_ENTRIES = 60;
const MAX_IMAGE = 1_500_000; // base64 の文字数(約1.1MB)
const MAX_PER_DAY = 40;

export const validDevice = (d) => typeof d === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(d);

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8" } });

// --- 診断ログ(原因切り分け用) ---------------------------------------------
// 全端末のイベントを固定名 "__log__" の DO に少しだけ貯める。GET /api/_debug?k=KEY で読む。
// 入れるのは「いつ・何が起きたか・端末IDの末尾6文字」だけ。トークンや画像や本文は入れない。
export const DEBUG_KEY = "ot7x92dbg5";
export async function logEvent(env, ev) {
  if (!env.INBOX) return;
  try {
    const stub = env.INBOX.get(env.INBOX.idFromName("__log__"));
    await stub.fetch(new Request("https://inbox/_logpush", {
      method: "POST",
      body: JSON.stringify({ t: new Date().toISOString().slice(5, 19).replace("T", " "), ...ev }),
    }));
  } catch {}
}
export async function debugDump(env) {
  if (!env.INBOX) return [];
  try {
    const stub = env.INBOX.get(env.INBOX.idFromName("__log__"));
    return await (await stub.fetch(new Request("https://inbox/_logdump"))).json();
  } catch { return []; }
}

// /api/inbox/* を、その端末の Durable Object に回す
export async function inboxRoute(req, env, url) {
  if (!env.INBOX) return json({ error: "not_configured" }, 501);
  let device, body = null;
  if (req.method === "GET") device = url.searchParams.get("device");
  else {
    try { body = await req.json(); } catch { return json({ error: "bad_json" }, 400); }
    device = body?.device;
  }
  if (!validDevice(device)) return json({ error: "bad_device" }, 400);
  const stub = env.INBOX.get(env.INBOX.idFromName(device));
  const sub = url.pathname.replace(/^\/api\/inbox\/?/, "") || "list";
  // 到達ログ(どの操作がどの端末から来たか)
  if (sub === "add" || sub === "token") {
    logEvent(env, { op: sub, dev: device.slice(-6), has_img: sub === "add" ? !!body?.image : undefined, thumb: sub === "add" ? (body?.thumb ? body.thumb.length : 0) : undefined });
  }
  return stub.fetch(new Request("https://inbox/" + sub + url.search, { method: req.method, body: body ? JSON.stringify(body) : undefined }));
}

export class InboxDO {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; }

  async fetch(req) {
    const url = new URL(req.url);
    const op = url.pathname.slice(1);
    const body = req.method === "POST" ? await req.json().catch(() => ({})) : null;
    // 診断ログ用DO(固定名 __log__)
    if (op === "_logpush") {
      const log = (await this.ctx.storage.get("log")) || [];
      log.push(body); if (log.length > 80) log.splice(0, log.length - 80);
      await this.ctx.storage.put("log", log);
      return json({ ok: true });
    }
    if (op === "_logdump") return json((await this.ctx.storage.get("log")) || []);
    // この端末の端末IDを覚えておく(通知ログで末尾を出すため)
    if (body?.device) await this.ctx.storage.put("dev", body.device);
    if (op === "add" && body) return this.add(body);
    // プッシュ通知の送り先(APNsトークン)を覚える。アプリが起動時に送ってくる
    if (op === "token" && body) {
      if (typeof body.token === "string" && body.token.length >= 32 && body.token.length <= 400) await this.ctx.storage.put("apns", body.token);
      return json({ ok: true });
    }
    if (op === "list") return json({ entries: await this.list() });
    if (op === "item") return json({ entry: (await this.ctx.storage.get("e:" + url.searchParams.get("id"))) || null });
    if (op === "delete" && body) { await this.ctx.storage.delete(["e:" + body.id, "img:" + body.id]); return json({ ok: true }); }
    if (op === "retry" && body) return this.retry(String(body.id || ""));
    return json({ error: "not_found" }, 404);
  }

  async add({ image, thumb, text }) {
    if (image && (typeof image !== "string" || image.length > MAX_IMAGE)) return json({ error: "too_large" }, 413);
    if (!image && !text) return json({ error: "empty" }, 400);
    // 1日の上限(AI代の使いすぎ防止)
    const day = new Date().toISOString().slice(0, 10);
    const count = ((await this.ctx.storage.get("count:" + day)) || 0) + 1;
    if (count > MAX_PER_DAY) return json({ error: "daily_limit", message: "今日はもう上限です。明日また送ってください。" }, 429);
    await this.ctx.storage.put("count:" + day, count);

    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const entry = {
      id, created: Date.now(), status: "pending",
      thumb: typeof thumb === "string" && thumb.length < 120_000 ? thumb : null,
      text: typeof text === "string" ? text.slice(0, 300) : "",
    };
    await this.ctx.storage.put({ ["e:" + id]: entry, ...(image ? { ["img:" + id]: image } : {}) });
    await this.trim();
    await this.ctx.storage.setAlarm(Date.now());
    return json({ ok: true, id });
  }

  async retry(id) {
    const e = await this.ctx.storage.get("e:" + id);
    if (!e) return json({ error: "not_found" }, 404);
    if (!(await this.ctx.storage.get("img:" + id)) && !e.text) return json({ error: "image_gone", message: "写真が残っていないので、もう一度共有してください" }, 410);
    e.status = "pending"; delete e.error;
    await this.ctx.storage.put("e:" + id, e);
    await this.ctx.storage.setAlarm(Date.now());
    return json({ ok: true });
  }

  async list() {
    const m = await this.ctx.storage.list({ prefix: "e:" });
    return [...m.values()].sort((a, b) => b.created - a.created);
  }

  async trim() {
    const all = await this.list();
    const old = all.slice(MAX_ENTRIES);
    if (old.length) await this.ctx.storage.delete(old.flatMap((e) => ["e:" + e.id, "img:" + e.id]));
  }

  // 待っている写真を1つずつ探す
  async alarm() {
    const pending = (await this.list()).filter((e) => e.status === "pending").reverse();
    for (const e of pending) {
      const image = await this.ctx.storage.get("img:" + e.id);
      let r;
      try { r = await runBackground(this.env, { image, text: e.text }); }
      catch (err) { r = { status: "error", error: String(err?.message || err) }; }
      const done = { ...e, ...r, status: r.status, finished: Date.now() };
      await this.ctx.storage.put("e:" + e.id, done);
      const dev0 = (await this.ctx.storage.get("dev")) || "";
      logEvent(this.env, { op: "search", dev: dev0.slice(-6), status: r.status, n: (r.items || []).length, err: r.status === "error" ? String(r.error || "").slice(0, 60) : undefined });
      // 探し終わった写真は消す(サムネイルだけ残す)。失敗したときはやり直せるよう残す
      if (r.status !== "error") await this.ctx.storage.delete("img:" + e.id);
      // 見つかった/見つからなかったらプッシュで知らせる(動画を見たままでも気づける)
      if (r.status === "found" || r.status === "not_found") await this.notify(done);
    }
  }

  // 1件の結果をプッシュ通知する。トークンが無効(410)なら消す
  async notify(e) {
    const token = await this.ctx.storage.get("apns");
    const dev0 = ((await this.ctx.storage.get("dev")) || "").slice(-6);
    if (!token) { logEvent(this.env, { op: "push", dev: dev0, status: e.status, sent: false, why: "no_token" }); return; }
    const top = (e.items && e.items[0]) || null;
    const title = e.status === "found" ? "見つかりました" : "見つかりませんでした";
    const body = e.status === "found"
      ? (e.identified || top?.name || "商品") + (top?.price ? " ¥" + Number(top.price).toLocaleString("ja-JP") : "")
      : (e.text || "共有したもの") + " は見つかりませんでした。タップして相談できます";
    const r = await sendPush(this.env, token, {
      title, body,
      category: e.status === "found" ? "FOUND" : undefined,
      imageUrl: e.status === "found" ? (top?.image || undefined) : undefined,
      data: { entryId: e.id, buyUrl: (e.status === "found" && top?.url) || "" },
    }).catch((err) => ({ error: String(err?.message || err) }));
    logEvent(this.env, { op: "push", dev: dev0, status: e.status, sent: !r?.error, result: r?.error || "ok", body: body.slice(0, 50) });
    if (r?.error === "apns_410") await this.ctx.storage.delete("apns");
  }
}
