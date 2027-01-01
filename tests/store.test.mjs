import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { lib } from "./helpers.mjs";

/*
 * The browser side of sync, run against the real server merge rules. It needs a
 * localStorage and a /api/state, both faked here; each fake request can be held
 * open, because the bugs are in what happens while one is in flight.
 */
const { resolveWrite } = lib("syncMerge");

// The store reschedules a failed push. Left as ordinary timers, one failure kept
// this process alive, and the whole suite hung instead of reporting it.
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (...args) => realTimeout(...args).unref();

const disk = new Map();
let refuse = null; // a key whose saves fail, as on a full device
let server;
let hold = null;

globalThis.window = {
  localStorage: {
    getItem: (k) => disk.get(k) ?? null,
    setItem: (k, v) => {
      if (k === refuse) throw new Error("QuotaExceededError");
      disk.set(k, String(v));
    },
    removeItem: (k) => disk.delete(k),
  },
  addEventListener() {},
  dispatchEvent() {},
};
globalThis.localStorage = globalThis.window.localStorage;

globalThis.fetch = async (url, init) => {
  let body;
  if (init?.method === "POST") {
    const results = {};
    for (const [k, entry] of Object.entries(JSON.parse(init.body).data)) {
      const cur = server[k] || { env: null, rev: 0 };
      const res = resolveWrite(k, entry, cur.env, cur.rev, Date.now());
      if (res.write) server[k] = { env: res.write, rev: cur.rev + 1 };
      results[k] = { rev: server[k].rev, at: server[k].env.at };
      if (res.adopt) results[k].value = res.adopt.value;
    }
    body = { ok: true, results };
    if (hold) await hold;
  } else if (String(url).includes("revs=1")) {
    body = { configured: true, revs: Object.fromEntries(Object.entries(server).map(([k, v]) => [k, v.rev])) };
  } else {
    body = {
      configured: true,
      data: Object.fromEntries(
        Object.entries(server).map(([k, v]) => [k, { value: v.env.value, at: v.env.at, rev: v.rev }])
      ),
    };
  }
  return Response.json(JSON.parse(JSON.stringify(body)));
};

const { store, sync } = lib("store");
const mail = (uid, handled = false) => ({ uid, subject: uid, handled });
const ids = (list) => list.map((m) => m.uid).sort();
const tick = () => new Promise((r) => realTimeout(r, 5));

beforeEach(async () => {
  disk.clear();
  refuse = null;
  hold = null;
  server = {};
  await sync.init();
});

test("an item deleted while its upload is in flight stays deleted", async () => {
  store.setInbox([mail("a")]);
  await sync.pushNow();

  let release;
  hold = new Promise((r) => (release = r));
  store.setInbox([mail("a"), mail("x")]);
  const inFlight = sync.pushNow();
  await tick();
  store.setInbox([mail("a")]);
  release();
  hold = null;
  await inFlight;
  await sync.pushNow();

  assert.deepEqual(ids(store.getInbox()), ["a"]);
  assert.deepEqual(ids(server.cp_inbox.env.value), ["a"]);
});

test("a change undone while in flight stays undone, and another device's item survives", async () => {
  store.setInbox([mail("a")]);
  await sync.pushNow();
  // The phone adds "b" meanwhile.
  server.cp_inbox = {
    env: { ...server.cp_inbox.env, value: [...server.cp_inbox.env.value, mail("b")] },
    rev: server.cp_inbox.rev + 1,
  };

  let release;
  hold = new Promise((r) => (release = r));
  store.setInbox([mail("a", true)]);
  const inFlight = sync.pushNow();
  await tick();
  store.setInbox([mail("a", false)]);
  release();
  hold = null;
  await inFlight;
  await sync.pushNow();

  assert.deepEqual(ids(store.getInbox()), ["a", "b"]);
  assert.equal(server.cp_inbox.env.value.find((m) => m.uid === "a").handled, false);
});

test("a save that did not fit is still reported after the next sync", async () => {
  const log = console.error;
  console.error = () => {};
  refuse = "cp_inbox";
  store.setInbox([mail("a")]);
  console.error = log;
  await sync.init();
  assert.equal(sync.getState().state, "error");
  assert.match(sync.getState().error, /storage is full/);

  refuse = null;
  store.setInbox([mail("a")]);
  await sync.pushNow();
  assert.equal(sync.getState().state, "idle");
});
