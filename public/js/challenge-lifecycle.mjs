export function deriveChallengeStatus(challenge, now = new Date()) {
  const currentTime = toDateValue(now) || new Date();
  const start = toDateValue(challenge?.startDate);
  const end = toDateValue(challenge?.endDate);

  if (end && end < currentTime) return "ended";
  if (challenge?.isActive === false) return "draft";
  if (start && start > currentTime) return "upcoming";
  return "active";
}

function toDateValue(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value.toDate === "function") return value.toDate();
  if (Number.isFinite(Number(value.seconds))) {
    return new Date((Number(value.seconds) * 1000) + (Number(value.nanoseconds || 0) / 1e6));
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}
