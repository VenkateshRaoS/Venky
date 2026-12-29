const test = require("node:test"),
  assert = require("node:assert/strict");
const sharp = require("sharp"),
  { MongoClient } = require("mongodb"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { randomUUID } = require("node:crypto");
const { createApp } = require("../server");
test(
  "registration, permissions, auction and refunds",
  { skip: !process.env.TEST_MONGODB_URI },
  async (t) => {
    const name = "sgppl_test_" + randomUUID().replaceAll("-", "");
    const client = new MongoClient(process.env.TEST_MONGODB_URI, {
      dbName: name,
    });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sgppl-"));
    process.env.ADMIN_PASSWORD = randomUUID();
    process.env.ADMIN_USERNAME = "test";
    process.env.NODE_ENV = "test";
    process.env.REGISTRATION_OPEN = "true";
    const img = await sharp({
      create: { width: 12, height: 10, channels: 3, background: "blue" },
    })
      .png()
      .toBuffer();
    for (let n = 1; n <= 3; n++)
      fs.writeFileSync(path.join(dir, "scanner" + n + ".png"), img);
    let server;
    t.after(async () => {
      server?.close();
      await client.db(name).dropDatabase();
      await client.close();
      fs.rmSync(dir, { recursive: true });
    });
    const app = await createApp(client, dir);
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const root = "http://127.0.0.1:" + server.address().port;
    const call = (path, body, headers = {}) =>
      fetch(root + "/api/" + path, {
        method: body ? "POST" : "GET",
        headers: {
          ...headers,
          "X-SGPPL": "1",
          ...(body && !(body instanceof FormData)
            ? { "Content-Type": "application/json" }
            : {}),
        },
        body:
          body instanceof FormData
            ? body
            : body
              ? JSON.stringify(body)
              : undefined,
      });
    function form(ref, cash = false, bad = false) {
      const data = new FormData();
      for (const [k, v] of Object.entries({
        name: "Player",
        phone: "9876543210",
        village: "Sandur",
        role: "Bowler",
      }))
        data.append(k, v);
      data.append("photo", new Blob([bad ? "bad" : img]), "photo.png");
      if (cash) data.append("cashReceipt", ref);
      else {
        data.append("receipt", new Blob([img]), "proof.png");
        data.append("scanner", "Scanner 1");
        data.append("utr", ref);
      }
      return data;
    }
    assert.equal((await call("admin/state")).status, 401);
    assert.equal((await call("screen/state")).status, 401);
    assert.equal((await call("public/state")).status, 404);
    assert.equal(
      (await call("register", form("BAD123", false, true))).status,
      400,
    );
    const results = await Promise.all(
      [" 001abc ", "001ABC"].map((u) => call("register", form(u))),
    );
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
    const login = await call("admin/login", {
      username: "test",
      password: process.env.ADMIN_PASSWORD,
    });
    const cookie = login.headers.get("set-cookie").split(";")[0];
    const admin = (key, body) => call("admin/" + key, body, { cookie });
    const state = async () => (await admin("state")).json();
    const id = (await state()).players[0]._id;
    const act = async (op, data = {}, expected = 200) => {
      const r = await admin("auction/" + op, {
        version: (await state()).auction.version,
        ...data,
      });
      assert.equal(r.status, expected, op + " " + (await r.text()));
    };
    await act("start", { id }, 400);
    assert.equal((await admin("verify-utr", { utr: "BAD123" })).status, 409);
    assert.equal((await admin("verify-utr", { utr: "001abc" })).status, 200);
    assert.equal((await admin("verify-utr", { utr: "001abc" })).status, 409);
    const key = (await (await admin("screen", {})).json()).key;
    const headers = { Authorization: "Bearer " + key };
    const screen = () => call("screen/state", null, headers);
    assert.equal(
      (await call("admin/media/" + id + "/receipt", null, headers)).status,
      401,
    );
    assert.equal(
      (await call("admin/auction/bid", { team: "T1" }, headers)).status,
      401,
    );
    await act("rename", { team: "T1", name: "Sandur" });
    await act("rename", { team: "T2", name: "sandur" }, 400);
    await act("start", { id });
    await act("remove", { id }, 400);
    const version = (await state()).auction.version;
    const bids = await Promise.all(
      ["T1", "T2"].map((team) => admin("auction/bid", { team, version })),
    );
    assert.deepEqual(bids.map((r) => r.status).sort(), [200, 409]);
    await act("undo");
    for (let i = 0; i < 11; i++)
      await act("bid", { team: i % 2 ? "T2" : "T1" });
    const display = await (await screen()).json();
    assert.equal(display.bid, 600);
    assert.equal(display.team, "Sandur");
    assert.deepEqual(Object.keys(display.player).sort(), [
      "_id",
      "name",
      "role",
      "serial",
      "village",
    ]);
    assert.equal((await call("screen/photo/" + id, null, headers)).status, 200);
    await act("sold");
    assert.equal((await state()).teams[0].spentPoints, 600);
    await act("requeue", { id });
    await act("start", { id });
    await act("unsold");
    await act("requeue", { id });
    await act("start", { id });
    process.env.REGISTRATION_OPEN = "false";
    assert.equal((await call("register", form("123456"))).status, 403);
    assert.equal((await admin("cash", form("000001", true))).status, 201);
    assert.equal((await state()).auction.currentPlayerId, id);
    await act("bid", { team: "T1" });
    await act("sold");
    await act("remove", { id });
    await act("remove", { id }, 409);
    const final = await state();
    assert.equal(final.teams[0].spentPoints, 0);
    assert.equal(final.teams[0].playerCount, 0);
    assert.equal(final.players.length, 1);
    process.env.REGISTRATION_OPEN = "true";
    assert.equal((await call("register", form("001abc"))).status, 409);
    await admin("logout", {});
    assert.equal((await screen()).status, 401);
  },
);
