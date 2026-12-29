require("dotenv").config();
const express = require("express"),
  cookie = require("cookie-parser"),
  multer = require("multer"),
  sharp = require("sharp");
const { MongoClient, ObjectId } = require("mongodb");
const { randomBytes, timingSafeEqual, createHash } = require("node:crypto");
const path = require("node:path"),
  fs = require("node:fs");
const { action, check, clean, id, utr, idle, nextBid } = require("./auction");
const env = process.env,
  prod = env.NODE_ENV === "production";
const dir = path.join(__dirname, "public");
const token = () => randomBytes(32).toString("hex");
const digest = (x) => createHash("sha256").update(x).digest();
const receive = multer({
  limits: {
    fileSize: 10 * 1024 * 1024,
    files: 2,
    fields: 8,
    fieldSize: 512,
    parts: 12,
  },
}).fields([
  { name: "photo", maxCount: 1 },
  { name: "receipt", maxCount: 1 },
]);
async function convert(file, size) {
  check(file, "Upload the requested images");
  try {
    const img = sharp(file.buffer, { limitInputPixels: 25000000 });
    const meta = await img.metadata();
    check(
      ["png", "jpeg", "webp"].includes(meta.format) && !(meta.pages > 1),
      "Invalid format",
    );
    return await img
      .rotate()
      .resize(size, size, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();
  } catch {
    check(false, "Use a valid JPG, PNG or WebP up to 25 megapixels");
  }
}
const limits = new Map();
function limit(key, max) {
  return (req, res, next) => {
    const k = key + req.ip,
      now = Date.now();
    let entry = limits.get(k);
    if (!entry || entry.until < now)
      limits.set(k, (entry = { n: 0, until: now + 60000 }));
    check(++entry.n <= max, "Please wait a minute and retry", 429);
    next();
  };
}
const sessions = new Map(),
  screens = new Map();
function valid(key) {
  return sessions.get(key) > Date.now();
}
setInterval(() => {
  for (const [key, t] of sessions) if (t <= Date.now()) sessions.delete(key);
  for (const [key, s] of screens)
    if (!valid(s.owner) || s.until < Date.now()) screens.delete(key);
  for (const [key, l] of limits) if (l.until < Date.now()) limits.delete(key);
}, 60000).unref();
async function createApp(client, qrDir = dir) {
  const db = client.db(),
    players = db.collection("players"),
    teams = db.collection("teams"),
    auctions = db.collection("auctions"),
    media = db.collection("media");
  const tx = (fn) =>
    client.withSession((s) =>
      s.withTransaction(() => fn(s), {
        readConcern: { level: "snapshot" },
        writeConcern: { w: "majority" },
      }),
    );
  const hello = await db.admin().command({ hello: 1 });
  check(
    hello.setName || hello.msg === "isdbgrid",
    "Use a MongoDB replica set or Atlas",
  );
  check(
    env.ADMIN_USERNAME && env.ADMIN_PASSWORD?.length >= 12,
    "Set ADMIN_USERNAME and a password of at least 12 characters",
  );
  await players.createIndex({ utr: 1 }, { unique: true });
  await teams.createIndex({ code: 1 }, { unique: true });
  await auctions.createIndex({ key: 1 }, { unique: true });
  await media.createIndex({ player: 1, kind: 1 }, { unique: true });
  for (let n = 1; n <= 8; n++) {
    const code = "T" + n;
    await teams.updateOne(
      { code },
      {
        $setOnInsert: {
          code,
          name: "Team " + n,
          totalPoints: 15000,
          maxPlayers: 25,
          spentPoints: 0,
          playerCount: 0,
        },
      },
      { upsert: true },
    );
  }
  await auctions.updateOne(
    { key: "main" },
    { $setOnInsert: { ...idle, version: 0 } },
    { upsert: true },
  );
  const app = express();
  app.disable("x-powered-by");
  if (env.TRUST_PROXY_HOPS)
    app.set("trust proxy", Number(env.TRUST_PROXY_HOPS));
  app.use((req, res, next) => {
    res.set({
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy":
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    });
    if (req.method !== "GET" && req.method !== "HEAD")
      check(
        req.get("X-SGPPL") === "1" &&
          (!req.get("origin") ||
            req.get("origin") ===
              (prod ? "https" : "http") + "://" + req.get("host")),
        "Invalid request origin",
        403,
      );
    next();
  });
  app.use(cookie(), express.json({ limit: "8kb" }));
  app.get("/register.html", (req, res) =>
    res.sendFile(path.join(dir, "index.html")),
  );
  // Only ship known screens and payment QRs, even if legacy uploads are copied here.
  app.get("/", (req, res) => res.sendFile(path.join(dir, "index.html")));
  for (const file of [
    "index.html",
    "admin.html",
    "projector.html",
    "register.js",
    "admin.js",
    "projector.js",
    "scanner1.png",
    "scanner2.png",
    "scanner3.png",
  ]) {
    app.get("/" + file, (req, res) => res.sendFile(path.join(dir, file)));
  }
  const open = () =>
    env.REGISTRATION_OPEN === "true" &&
    [1, 2, 3].every((n) =>
      fs.existsSync(path.join(qrDir, "scanner" + n + ".png")),
    );
  app.get("/api/registration", (req, res) => res.json({ open: open() }));
  const opts = {
    path: "/api/admin",
    httpOnly: true,
    secure: prod,
    sameSite: "strict",
  };
  app.post("/api/admin/login", limit("login", 8), (req, res) => {
    const { username, password } = req.body || {};
    check(
      typeof password === "string" &&
        timingSafeEqual(digest(password), digest(env.ADMIN_PASSWORD)) &&
        username === env.ADMIN_USERNAME,
      "Invalid login",
      401,
    );
    sessions.delete(req.cookies.admin);
    const key = token();
    sessions.set(key, Date.now() + 12 * 3600000);
    res.cookie("admin", key, opts).json({ ok: true });
  });
  app.use("/api/admin", (req, res, next) => {
    check(valid(req.cookies.admin), "Sign in again", 401);
    next();
  });
  app.post("/api/admin/logout", (req, res) => {
    sessions.delete(req.cookies.admin);
    res.clearCookie("admin", opts).json({ ok: true });
  });
  app.post("/api/admin/screen", (req, res) => {
    const key = token();
    screens.set(key, {
      owner: req.cookies.admin,
      until: Date.now() + 6 * 3600000,
    });
    res.json({ key });
  });
  app.use("/api/screen", (req, res, next) => {
    const s = screens.get(req.get("Authorization")?.slice(7));
    check(s && s.until > Date.now() && valid(s.owner), "Display expired", 401);
    next();
  });
  let active = 0;
  function upload(req, res, next) {
    check(active < 4, "Server busy. Please retry shortly.", 503);
    active++;
    let done = false;
    const release = () => {
      if (!done) {
        active--;
        done = true;
      }
    };
    res.once("close", release);
    receive(req, res, (err) => {
      if (err)
        return next(
          Object.assign(new Error("Upload up to 10 MB per image"), {
            status: 400,
            expose: true,
          }),
        );
      next();
    });
  }
  function register(cash) {
    return async (req, res) => {
      const b = req.body;
      const player = {
        _id: new ObjectId(),
        name: clean(b.name),
        village: clean(b.village),
        phone: clean(b.phone, 10),
        role: clean(b.role, 20),
        createdAt: new Date(),
        status: cash ? "CONFIRMED" : "PENDING",
        auctionEligible: cash,
        soldTeam: "",
        soldPoints: 0,
        rounds: [],
      };
      check(/^[6-9]\d{9}$/.test(player.phone), "Check phone number");
      check(
        ["Batsman", "Bowler", "All-Rounder", "Wicket-Keeper"].includes(
          player.role,
        ),
        "Check role",
      );
      if (cash) {
        player.utr = "CASH-" + utr(b.cashReceipt);
        player.operator = env.ADMIN_USERNAME;
      } else {
        player.utr = utr(b.utr);
        player.scanner = clean(b.scanner, 10);
        check(/^Scanner [123]$/.test(player.scanner), "Choose a scanner");
      }
      const files = [
        {
          kind: "photo",
          player: player._id,
          data: await convert(req.files?.photo?.[0], 800),
        },
      ];
      if (!cash)
        files.push({
          kind: "receipt",
          player: player._id,
          data: await convert(req.files?.receipt?.[0], 1600),
        });
      await tx(async (session) => {
        const seq = await db
          .collection("counters")
          .findOneAndUpdate(
            { _id: "serial" },
            { $inc: { value: 1 } },
            { upsert: true, returnDocument: "after", session },
          );
        player.serial = seq.value;
        await players.insertOne(player, { session });
        await media.insertMany(files, { session });
      });
      res.status(201).json({ serial: player.serial });
    };
  }
  app.post(
    "/api/register",
    limit("reg", 15),
    (req, res, next) => {
      check(open(), "Registration is closed", 403);
      next();
    },
    upload,
    register(false),
  );
  app.post("/api/admin/cash", upload, register(true));
  app.post("/api/admin/verify-utr", async (req, res) => {
    const p = await players.findOneAndUpdate(
      { utr: utr(req.body?.utr), status: "PENDING", removedAt: null },
      {
        $set: {
          status: "CONFIRMED",
          auctionEligible: true,
          verifiedAt: new Date(),
        },
      },
      { returnDocument: "after" },
    );
    check(p, "No pending registration matches this UTR", 409);
    res.json({ name: p.name });
  });
  app.post("/api/admin/auction/:action", async (req, res) => {
    await tx((session) =>
      action(db, session, { ...req.body, action: req.params.action }),
    );
    res.json({ ok: true });
  });
  app.get("/api/admin/state", async (req, res) => {
    const state = await tx(async (session) => {
      const auction = await auctions.findOne({ key: "main" }, { session });
      const list = await players
        .find({ removedAt: null }, { session })
        .sort({ serial: 1 })
        .toArray();
      const squads = await teams
        .find({}, { session })
        .sort({ code: 1 })
        .toArray();
      return {
        auction,
        players: list,
        teams: squads,
        next: nextBid(auction.currentBid),
      };
    });
    res.json(state);
  });
  app.get("/api/screen/state", async (req, res) => {
    const result = await tx(async (session) => {
      const a = await auctions.findOne({ key: "main" }, { session });
      if (String(a.version) === req.query.version) return null;
      const player = a.currentPlayerId
        ? await players.findOne(
            { _id: a.currentPlayerId, removedAt: null },
            {
              session,
              projection: { name: 1, role: 1, village: 1, serial: 1 },
            },
          )
        : null;
      const team = a.highestTeam
        ? await teams.findOne({ code: a.highestTeam }, { session })
        : null;
      return {
        player,
        team: team?.name || "",
        bid: a.currentBid,
        status: a.status,
        version: a.version,
      };
    });
    if (!result) return res.status(204).end();
    res.json(result);
  });
  async function image(res, player, kind) {
    check(["photo", "receipt"].includes(kind), "Missing image", 404);
    const file = await media.findOne({ player, kind });
    check(file, "Missing image", 404);
    res.type("image/webp").send(Buffer.from(file.data.buffer));
  }
  app.get("/api/admin/media/:id/:kind", (req, res) =>
    image(res, id(req.params.id), req.params.kind),
  );
  app.get("/api/screen/photo/:id", async (req, res) => {
    const a = await auctions.findOne({
      key: "main",
      currentPlayerId: id(req.params.id),
    });
    check(a, "Player changed", 404);
    await image(res, a.currentPlayerId, "photo");
  });
  app.use((err, req, res, next) => {
    if (err.code === 11000)
      return res
        .status(409)
        .json({ error: "UTR or cash receipt already used" });
    if (!err.expose) console.error(err.name, err.code);
    res.status(err.expose ? err.status : 500).json({
      error: err.expose
        ? err.message
        : "Could not save or load data. Refresh and check before retrying.",
    });
  });
  return app;
}
module.exports = { createApp };
if (require.main === module) {
  const client = new MongoClient(
    env.MONGODB_URI || "mongodb://127.0.0.1:27017/sgppl2?directConnection=true",
  );
  createApp(client)
    .then((app) =>
      app.listen(env.PORT || 3000, prod ? "0.0.0.0" : "127.0.0.1", () =>
        console.log("SGPPL-2 ready"),
      ),
    )
    .catch((e) => {
      console.error(
        e.expose
          ? e.message
          : "Check MongoDB connection, replica set and indexes",
      );
      process.exit(1);
    });
}
