const test = require("node:test"),
  assert = require("node:assert/strict");
const { validateBid, utr, nextBid } = require("../auction");
test("UTR normalization preserves zeros", () => {
  assert.equal(utr(" 001aa123 "), "001AA123");
  assert.throws(() => utr("  "));
  assert.throws(() => utr({}));
});
test("bidding and squad limits", () => {
  assert.deepEqual([0, 450, 500, 600].map(nextBid), [50, 500, 600, 700]);
  const team = {
    playerCount: 24,
    maxPlayers: 25,
    totalPoints: 15000,
    spentPoints: 14950,
  };
  validateBid(team, 50);
  assert.throws(() => validateBid(team, 100));
  assert.throws(() => validateBid({ ...team, playerCount: 25 }, 50));
});
