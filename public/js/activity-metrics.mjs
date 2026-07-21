const KM_FIELDS = [
  "distanceKm",
  "distanceKM",
  "totalDistanceKm",
  "totalDistanceKM",
  "distance_km",
  "total_distance_km",
  "metrics.distanceKm",
  "stats.distanceKm",
  "summary.distanceKm"
];

const METER_FIELDS = [
  "distanceMeters",
  "distanceMetres",
  "distanceM",
  "totalDistanceMeters",
  "totalDistanceMetres",
  "distance_meters",
  "distance_metres",
  "distance_m",
  "metrics.distanceMeters",
  "stats.distanceMeters",
  "summary.distanceMeters"
];

const SECOND_FIELDS = [
  "durationSec",
  "durationSeconds",
  "elapsedTimeSec",
  "elapsedSeconds",
  "elapsedTimeSeconds",
  "totalDurationSec",
  "totalDurationSeconds",
  "movingTimeSec",
  "movingTimeSeconds",
  "timeSec",
  "timeSeconds",
  "runTimeSec",
  "runTimeSeconds",
  "duration_sec",
  "duration_seconds"
];

const MILLISECOND_FIELDS = [
  "durationMs",
  "durationMillis",
  "durationMilliseconds",
  "elapsedTimeMs",
  "elapsedTimeMillis",
  "movingTimeMs",
  "movingTimeMillis",
  "timeMs",
  "timeMillis",
  "duration_ms"
];

const MINUTE_FIELDS = [
  "durationMinutes",
  "durationMins",
  "durationMin",
  "elapsedMinutes",
  "movingTimeMinutes",
  "duration_minutes"
];

export function resolveSessionDistanceKm(session, legacyScale = 1) {
  const explicitKm = firstFiniteField(session, KM_FIELDS);
  if (Number.isFinite(explicitKm)) return Math.max(0, explicitKm);

  const explicitMeters = firstFiniteField(session, METER_FIELDS);
  if (Number.isFinite(explicitMeters)) return Math.max(0, explicitMeters / 1000);

  const rawDistance = firstField(session, ["distance", "totalDistance", "metrics.distance", "stats.distance"]);
  const parsedRaw = parseDistanceValue(rawDistance, session.distanceUnit || session.unit);
  if (parsedRaw && Number.isFinite(parsedRaw.value)) {
    if (parsedRaw.unit === "m") return Math.max(0, parsedRaw.value / 1000);
    if (parsedRaw.unit === "km") return Math.max(0, parsedRaw.value);
    return Math.max(0, parsedRaw.value / (legacyScale || 1));
  }

  return 0;
}

export function resolveSessionDurationSeconds(session) {
  const seconds = firstFiniteField(session, SECOND_FIELDS);
  if (Number.isFinite(seconds) && seconds > 0) return Math.round(seconds);

  const milliseconds = firstFiniteField(session, MILLISECOND_FIELDS);
  if (Number.isFinite(milliseconds) && milliseconds > 0) return Math.round(milliseconds / 1000);

  const minutes = firstFiniteField(session, MINUTE_FIELDS);
  if (Number.isFinite(minutes) && minutes > 0) return Math.round(minutes * 60);

  const generic = firstField(session, ["duration", "elapsedTime", "movingTime", "time", "runTime"]);
  const parsed = parseDurationSeconds(generic);
  if (parsed > 0) return parsed;

  return durationFromTimestamps(session);
}

export function parseDurationSeconds(value) {
  if (value == null || value === "") return 0;
  if (typeof value === "number" && Number.isFinite(value)) {
    if (value <= 0) return 0;
    return value > 86400 * 10 ? Math.round(value / 1000) : Math.round(value);
  }

  const text = String(value).trim();
  if (!text) return 0;
  if (/^\d+(?:\.\d+)?$/.test(text)) return parseDurationSeconds(Number(text));

  const hms = text.match(/^(\d+):([0-5]\d):([0-5]\d)$/);
  if (hms) return (Number(hms[1]) * 3600) + (Number(hms[2]) * 60) + Number(hms[3]);

  const ms = text.match(/^(\d+):([0-5]\d)$/);
  if (ms) return (Number(ms[1]) * 60) + Number(ms[2]);

  const iso = text.match(/^PT(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/i);
  if (iso) return Math.round((Number(iso[1] || 0) * 3600) + (Number(iso[2] || 0) * 60) + Number(iso[3] || 0));

  const hours = matchUnit(text, "h(?:ours?)?");
  const minutes = matchUnit(text, "m(?:in(?:ute)?s?)?");
  const seconds = matchUnit(text, "s(?:ec(?:ond)?s?)?");
  return Math.round((hours * 3600) + (minutes * 60) + seconds);
}

export function normalizePace(session, distanceKm, durationSec) {
  const direct = firstParsedPace(session, [
    "avgPace",
    "averagePace",
    "pace",
    "avgPaceMinPerKm",
    "averagePaceMinPerKm",
    "paceMinKm",
    "paceMinutesPerKm",
    "avg_pace"
  ]);
  if (Number.isFinite(direct) && direct > 0) return direct;

  const millisecondsPerKm = firstFiniteField(session, [
    "paceMsPerKm",
    "avgPaceMsPerKm",
    "paceMillisPerKm",
    "paceMillisecondsPerKm"
  ]);
  if (Number.isFinite(millisecondsPerKm) && millisecondsPerKm > 0) return millisecondsPerKm / 60000;

  const secondsPerKm = firstFiniteField(session, [
    "avgPaceSecondsPerKm",
    "averagePaceSecondsPerKm",
    "paceSecPerKm",
    "paceSecondsPerKm"
  ]);
  if (Number.isFinite(secondsPerKm) && secondsPerKm > 0) return secondsPerKm / 60;

  const speedKmh = firstFiniteField(session, ["avgSpeedKmh", "averageSpeedKmh", "speedKmh"]);
  if (Number.isFinite(speedKmh) && speedKmh > 0) return 60 / speedKmh;

  const speedMetersPerSecond = firstFiniteField(session, ["avgSpeed", "averageSpeed", "speed", "speedMetersPerSecond"]);
  if (Number.isFinite(speedMetersPerSecond) && speedMetersPerSecond > 0) {
    return 1000 / (speedMetersPerSecond * 60);
  }

  return durationSec > 0 && distanceKm > 0 ? durationSec / 60 / distanceKm : 0;
}

export function parsePaceMinutesPerKm(value) {
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : null;
  if (value == null) return null;

  const text = String(value).trim().toLowerCase();
  if (!text || text === "--" || text === "-") return null;

  const clockText = text
    .replace(/\s+/g, "")
    .replace(/(?:mins?|minutes?)?(?:\/|per)k(?:m|ilomet(?:er|re)s?)$/, "");
  const hms = clockText.match(/^(\d+):([0-5]\d):([0-5]\d)$/);
  if (hms) return (Number(hms[1]) * 60) + Number(hms[2]) + (Number(hms[3]) / 60);

  const ms = clockText.match(/^(\d+):([0-5]\d)$/);
  if (ms) return Number(ms[1]) + (Number(ms[2]) / 60);

  const decimal = text.match(/^(\d+(?:\.\d+)?)\s*(?:mins?|minutes?)?\s*(?:(?:\/|per)\s*k(?:m|ilomet(?:er|re)s?))?$/);
  if (decimal) return Number(decimal[1]);
  return null;
}

function firstParsedPace(source, paths) {
  for (const path of paths) {
    const parsed = parsePaceMinutesPerKm(getPath(source, path));
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function firstFiniteField(source, paths) {
  for (const path of paths) {
    const parsed = finiteNumber(getPath(source, path));
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function firstField(source, paths) {
  for (const path of paths) {
    const value = getPath(source, path);
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return null;
}

function getPath(source, path) {
  return String(path).split(".").reduce((value, key) => value?.[key], source);
}

function finiteNumber(value) {
  if (typeof value === "string" && !value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseDistanceValue(value, unitHint) {
  if (value == null || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? { value, unit: normalizeDistanceUnit(unitHint) } : null;

  const match = String(value).trim().toLowerCase().match(/^(-?\d+(?:\.\d+)?)\s*(km|kilomet(?:er|re)s?|m|met(?:er|re)s?)?$/);
  if (!match) return null;
  return { value: Number(match[1]), unit: normalizeDistanceUnit(match[2] || unitHint) };
}

function normalizeDistanceUnit(value) {
  const unit = String(value || "").trim().toLowerCase();
  if (/^(?:km|kilomet(?:er|re)s?)$/.test(unit)) return "km";
  if (/^(?:m|met(?:er|re)s?)$/.test(unit)) return "m";
  return "";
}

function durationFromTimestamps(session) {
  const start = timestampToMilliseconds(firstField(session, ["startTime", "startedAt", "startTimestamp"]));
  const end = timestampToMilliseconds(firstField(session, ["endTime", "endedAt", "endTimestamp"]));
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  const seconds = Math.round((end - start) / 1000);
  return seconds <= 86400 * 7 ? seconds : 0;
}

function timestampToMilliseconds(value) {
  if (value instanceof Date) return value.getTime();
  if (value && typeof value.toDate === "function") return value.toDate().getTime();
  if (value && Number.isFinite(Number(value.seconds))) {
    return (Number(value.seconds) * 1000) + (Number(value.nanoseconds || 0) / 1e6);
  }
  if (typeof value === "number") return value < 1e12 ? value * 1000 : value;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function matchUnit(text, pattern) {
  const match = text.match(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*${pattern}`, "i"));
  return match ? Number(match[1]) : 0;
}
