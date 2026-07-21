import test from "node:test";
import assert from "node:assert/strict";

import { deriveChallengeStatus } from "../public/js/challenge-lifecycle.mjs";

const start = new Date("2026-08-01T00:00:00.000Z");
const end = new Date("2026-08-31T23:59:59.000Z");

test("published future challenges automatically transition from upcoming to active", () => {
  const challenge = { isActive: true, startDate: start, endDate: end };

  assert.equal(deriveChallengeStatus(challenge, new Date("2026-07-31T23:59:59.000Z")), "upcoming");
  assert.equal(deriveChallengeStatus(challenge, new Date("2026-08-01T00:00:00.000Z")), "active");
});

test("draft challenges stay draft until an admin activates them", () => {
  const challenge = { isActive: false, startDate: start, endDate: end };
  assert.equal(deriveChallengeStatus(challenge, new Date("2026-08-02T00:00:00.000Z")), "draft");
});

test("challenges become ended after their end time", () => {
  const challenge = { isActive: true, startDate: start, endDate: end };
  assert.equal(deriveChallengeStatus(challenge, new Date("2026-09-01T00:00:00.000Z")), "ended");
});
