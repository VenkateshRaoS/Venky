const { ObjectId } = require("mongodb");
function check(condition, message, status = 400) {
  if (!condition)
    throw Object.assign(new Error(message), { status, expose: true });
}
function clean(value, max = 70) {
  check(
    typeof value === "string" && value.trim() && value.trim().length <= max,
    "Enter a valid value",
  );
  return value.trim().replace(/\s+/gu, " ");
}
function utr(value) {
  const key = clean(value, 40).toUpperCase();
  check(/^[A-Z0-9]{6,40}$/.test(key), "Enter a valid UTR");
  return key;
}
function id(value) {
  check(
    typeof value === "string" && /^[0-9a-f]{24}$/.test(value),
    "Choose a player",
  );
  return new ObjectId(value);
}
const idle = {
  status: "IDLE",
  currentPlayerId: null,
  currentBid: 0,
  highestTeam: "",
  bidHistory: [],
};
function nextBid(bid) {
  return bid + (bid < 500 ? 50 : 100);
}
function validateBid(team, bid) {
  check(team, "Select a team");
  check(team.playerCount < team.maxPlayers, "Squad full");
  check(team.spentPoints + bid <= team.totalPoints, "Budget exceeded");
}
async function action(db, session, body) {
  const opts = { session },
    players = db.collection("players"),
    teams = db.collection("teams"),
    auctions = db.collection("auctions");
  const a = await auctions.findOne({ key: "main" }, opts);
  check(
    body.version === a.version,
    "Auction changed. Review the latest bid.",
    409,
  );
  const live = a.status === "LIVE";
  const op = body.action;
  async function getPlayer(key) {
    const p = await players.findOne({ _id: key, removedAt: null }, opts);
    check(p, "Player unavailable", 409);
    return p;
  }
  async function refund(p) {
    if (p.status !== "SOLD") return;
    const result = await teams.updateOne(
      {
        code: p.soldTeam,
        spentPoints: { $gte: p.soldPoints },
        playerCount: { $gt: 0 },
      },
      { $inc: { spentPoints: -p.soldPoints, playerCount: -1 } },
      opts,
    );
    check(result.modifiedCount, "Check team balance", 409);
  }
  if (op === "rename") {
    const name = clean(body.name, 32);
    check(typeof body.team === "string", "Choose a team");
    check(
      !(await teams.findOne(
        { code: { $ne: body.team }, name },
        { session, collation: { locale: "en", strength: 2 } },
      )),
      "Name already in use",
    );
    check(
      (await teams.updateOne({ code: body.team }, { $set: { name } }, opts))
        .matchedCount,
      "Unknown team",
    );
  } else if (["remove", "requeue", "reject"].includes(op)) {
    const p = await getPlayer(id(body.id));
    const current = p._id.equals(a.currentPlayerId);
    check(!(live && current), "Finish or cancel this player first");
    if (op === "requeue")
      check(
        ["SOLD", "UNSOLD"].includes(p.status),
        "Select a sold or unsold player",
      );
    if (op === "reject")
      check(p.status === "PENDING", "Only pending entries can be rejected");
    await refund(p);
    const changes =
      op === "remove"
        ? { removedAt: new Date(), auctionEligible: false }
        : op === "reject"
          ? { status: "REJECTED", auctionEligible: false }
          : {
              status: "CONFIRMED",
              auctionEligible: true,
              soldTeam: "",
              soldPoints: 0,
            };
    await players.updateOne({ _id: p._id }, { $set: changes }, opts);
    if (current) Object.assign(a, idle, { bidHistory: [] });
  } else if (op === "start") {
    check(!live, "Finish the active player first");
    const p = await getPlayer(id(body.id));
    check(
      p.status === "CONFIRMED" && p.auctionEligible,
      "Verify payment first",
    );
    Object.assign(a, idle, {
      status: "LIVE",
      currentPlayerId: p._id,
      bidHistory: [],
    });
  } else {
    check(live, "Start a player first");
    const p = await getPlayer(a.currentPlayerId);
    check(p.status === "CONFIRMED", "Player unavailable");
    if (op === "bid") {
      check(
        typeof body.team === "string" && body.team !== a.highestTeam,
        "Choose a different team",
      );
      const team = await teams.findOne({ code: body.team }, opts);
      const amount = nextBid(a.currentBid);
      validateBid(team, amount);
      a.currentBid = amount;
      a.highestTeam = team.code;
      a.bidHistory.push({ team: team.code, amount, at: new Date() });
    } else if (op === "undo") {
      check(a.bidHistory.length, "No bid to undo");
      a.bidHistory.pop();
      const last = a.bidHistory.at(-1);
      a.currentBid = last?.amount || 0;
      a.highestTeam = last?.team || "";
    } else if (op === "cancel") {
      Object.assign(a, idle, { bidHistory: [] });
    } else {
      check(["sold", "unsold"].includes(op), "Unknown action");
      if (op === "sold") {
        check(a.currentBid && a.highestTeam, "Place a bid first");
        const team = await teams.findOne({ code: a.highestTeam }, opts);
        validateBid(team, a.currentBid);
        await teams.updateOne(
          { _id: team._id },
          { $inc: { spentPoints: a.currentBid, playerCount: 1 } },
          opts,
        );
      } else check(!a.currentBid, "Undo the bids first");
      a.status = op.toUpperCase();
      await players.updateOne(
        { _id: p._id },
        {
          $set: {
            status: a.status,
            auctionEligible: false,
            soldTeam: a.highestTeam,
            soldPoints: a.currentBid,
          },
          $push: { rounds: { status: a.status, bids: a.bidHistory } },
        },
        opts,
      );
    }
  }
  a.version++;
  a.updatedAt = new Date();
  await auctions.replaceOne({ _id: a._id }, a, opts);
}
module.exports = { action, check, clean, id, utr, idle, nextBid, validateBid };
