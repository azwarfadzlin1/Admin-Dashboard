import test from "node:test";
import assert from "node:assert/strict";

import {
  normalizePace,
  parseDurationSeconds,
  parsePaceMinutesPerKm,
  resolveSessionDistanceKm,
  resolveSessionDurationSeconds
} from "../public/js/activity-metrics.mjs";

test("reads the live Firestore activity schema", () => {
  const session = {
    distanceKm: 0.017523000717163086,
    durationSeconds: 23,
    avgPace: "22:44 /km",
    paceMsPerKm: 1364492
  };

  const distanceKm = resolveSessionDistanceKm(session, 1000);
  const durationSec = resolveSessionDurationSeconds(session);

  assert.equal(distanceKm, session.distanceKm, "explicit kilometres must not use the legacy metre scale");
  assert.equal(durationSec, 23);
  assert.ok(Math.abs(normalizePace(session, distanceKm, durationSec) - (22 + 44 / 60)) < 1e-9);
});

test("supports explicit distance units and legacy distance scaling", () => {
  assert.equal(resolveSessionDistanceKm({ distanceMeters: 1250 }), 1.25);
  assert.equal(resolveSessionDistanceKm({ distance: "250 m" }), 0.25);
  assert.equal(resolveSessionDistanceKm({ distance: 250 }, 1000), 0.25);
  assert.equal(resolveSessionDistanceKm({ distanceKm: 250 }, 1000), 250);
});

test("supports duration field aliases and clock strings", () => {
  assert.equal(resolveSessionDurationSeconds({ durationSec: 42 }), 42);
  assert.equal(resolveSessionDurationSeconds({ durationSeconds: 42 }), 42);
  assert.equal(resolveSessionDurationSeconds({ durationMs: 42000 }), 42);
  assert.equal(resolveSessionDurationSeconds({ durationMinutes: 1.5 }), 90);
  assert.equal(parseDurationSeconds("00:23"), 23);
  assert.equal(parseDurationSeconds("1:02:03"), 3723);
  assert.equal(parseDurationSeconds("PT1M30S"), 90);
});

test("derives duration from start and end timestamps when necessary", () => {
  assert.equal(resolveSessionDurationSeconds({
    startedAt: "2026-07-22T10:00:00.000Z",
    endedAt: "2026-07-22T10:01:15.000Z"
  }), 75);
});

test("parses Firestore pace strings and millisecond pace values", () => {
  assert.ok(Math.abs(parsePaceMinutesPerKm("22:44 /km") - (22 + 44 / 60)) < 1e-9);
  assert.equal(parsePaceMinutesPerKm("6.1"), 6.1);
  assert.equal(parsePaceMinutesPerKm("--"), null);
  assert.ok(Math.abs(normalizePace({ avgPace: "--", paceMsPerKm: 1364492 }, 0.017523, 23) - (1364492 / 60000)) < 1e-9);
});

test("derives pace from duration and distance as a final fallback", () => {
  assert.equal(normalizePace({}, 5, 1800), 6);
});
