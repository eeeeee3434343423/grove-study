// 7-Stage Spaced Retention Engine: 1h -> 3h -> 1d -> 3d -> 7d -> 30d -> 2mo

export const SRS_INTERVALS = [
  { id: '1h', label: '1h', longLabel: '1 hour', ms: 1 * 3600 * 1000 },
  { id: '3h', label: '3h', longLabel: '3 hours', ms: 3 * 3600 * 1000 },
  { id: '1d', label: '1d', longLabel: '1 day', ms: 24 * 3600 * 1000 },
  { id: '3d', label: '3d', longLabel: '3 days', ms: 3 * 24 * 3600 * 1000 },
  { id: '7d', label: '7d', longLabel: '7 days', ms: 7 * 24 * 3600 * 1000 },
  { id: '30d', label: '30d', longLabel: '30 days', ms: 30 * 24 * 3600 * 1000 },
  { id: '2mo', label: '2mo', longLabel: '2 months', ms: 60 * 24 * 3600 * 1000 },
];

export const MASTERY_MIN_STAGE = 4; // 7d+ stage
export const MASTERY_MIN_REVIEWS = 3; // At least 3 passed spaced sessions

export function createDefaultMapSrs({
  enabled = true,
  stageIndex = 0,
  offsetMs = 0,
  passedSessions = 0,
} = {}) {
  const clampedStage = Math.max(0, Math.min(SRS_INTERVALS.length - 1, stageIndex));
  const nextTs = Date.now() + offsetMs;
  return {
    enabled: Boolean(enabled),
    stageIndex: clampedStage,
    nextReviewAt: new Date(nextTs).toISOString(),
    lastReviewedAt: passedSessions > 0 ? new Date(Date.now() - 3 * 3600 * 1000).toISOString() : null,
    passedSessions,
    history: [],
  };
}

export function createDefaultCardSrs({ stageIndex = 0, dueNow = true } = {}) {
  const clamped = Math.max(0, Math.min(SRS_INTERVALS.length - 1, stageIndex));
  return {
    stageIndex: clamped,
    nextReviewAt: dueNow
      ? new Date(Date.now() - 1000).toISOString()
      : new Date(Date.now() + SRS_INTERVALS[clamped].ms).toISOString(),
    lastReviewedAt: null,
    reviews: 0,
    lapses: 0,
  };
}

export function ensureMapSrs(map) {
  if (!map.srs) {
    map.srs = createDefaultMapSrs({ enabled: true, stageIndex: 0, offsetMs: SRS_INTERVALS[0].ms });
  }
  return map.srs;
}

export function isSrsDue(srs, nowMs = Date.now()) {
  if (!srs || srs.enabled === false) return false;
  if (!srs.nextReviewAt) return true;
  return new Date(srs.nextReviewAt).getTime() <= nowMs;
}

export function getIntervalMeta(stageIndex) {
  const idx = Math.max(0, Math.min(SRS_INTERVALS.length - 1, Number(stageIndex) || 0));
  return SRS_INTERVALS[idx];
}

export function formatTimeDelta(deltaMs) {
  const abs = Math.abs(deltaMs);
  const mins = Math.round(abs / 60000);
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m`;
  const hrs = Math.round(abs / 3600000);
  if (hrs < 48) return `${hrs}h`;
  const days = Math.round(abs / (24 * 3600000));
  if (days < 45) return `${days}d`;
  const months = Math.max(1, Math.round(days / 30));
  return `${months}mo`;
}

export function formatDueBadge(srs, nowMs = Date.now()) {
  if (!srs || srs.enabled === false) {
    return { text: 'SRS Off', state: 'off', stageLabel: 'Off' };
  }
  const meta = getIntervalMeta(srs.stageIndex);
  const targetMs = srs.nextReviewAt ? new Date(srs.nextReviewAt).getTime() : nowMs;
  const diff = targetMs - nowMs;

  if (diff <= 0) {
    const overdue = Math.abs(diff);
    return {
      text: overdue > 60 * 60 * 1000 ? `Due · ${formatTimeDelta(overdue)} ago` : `Due now (${meta.label})`,
      state: 'due',
      stageLabel: meta.label,
    };
  }
  return {
    text: `Next ${meta.label} · in ${formatTimeDelta(diff)}`,
    state: 'scheduled',
    stageLabel: meta.label,
  };
}

export function scheduleCardReview(cardSrs, rating, nowMs = Date.now()) {
  const cur = cardSrs || createDefaultCardSrs();
  let nextStage = cur.stageIndex || 0;
  let lapses = cur.lapses || 0;
  let nextMs = SRS_INTERVALS[0].ms;

  if (rating === 'again') {
    nextStage = 0;
    lapses += 1;
    nextMs = SRS_INTERVALS[0].ms; // 1h (and re-queued in session)
  } else if (rating === 'hard') {
    nextStage = Math.max(0, Math.min(SRS_INTERVALS.length - 1, nextStage));
    nextMs = SRS_INTERVALS[nextStage].ms;
  } else if (rating === 'good') {
    const stepMs = SRS_INTERVALS[nextStage].ms;
    nextStage = Math.min(SRS_INTERVALS.length - 1, nextStage + 1);
    nextMs = stepMs;
  } else if (rating === 'easy') {
    nextStage = Math.min(SRS_INTERVALS.length - 1, nextStage + 2);
    nextMs = SRS_INTERVALS[nextStage].ms;
  }

  return {
    stageIndex: nextStage,
    nextReviewAt: new Date(nowMs + nextMs).toISOString(),
    lastReviewedAt: new Date(nowMs).toISOString(),
    reviews: (cur.reviews || 0) + 1,
    lapses,
  };
}

export function getPreviewIntervalLabel(cardSrs, rating) {
  const curStage = Math.max(0, Math.min(SRS_INTERVALS.length - 1, cardSrs?.stageIndex || 0));
  if (rating === 'again') return '1h';
  if (rating === 'hard') return SRS_INTERVALS[curStage].label;
  if (rating === 'good') return SRS_INTERVALS[Math.min(SRS_INTERVALS.length - 1, curStage)].label;
  if (rating === 'easy') return SRS_INTERVALS[Math.min(SRS_INTERVALS.length - 1, curStage + 2)].label;
  return '1h';
}

export function recordMapReview(mapSrs, { mode = 'quiz', scorePct = 0, correct = 0, total = 0 }, nowMs = Date.now()) {
  const cur = mapSrs || createDefaultMapSrs();
  const passed = scorePct >= 75;
  let nextStage = cur.stageIndex || 0;
  let passedSessions = cur.passedSessions || 0;

  if (passed) {
    passedSessions += 1;
    nextStage = Math.min(SRS_INTERVALS.length - 1, nextStage + 1);
  } else {
    nextStage = Math.max(0, nextStage - 1);
  }

  const waitInterval = passed
    ? SRS_INTERVALS[Math.min(SRS_INTERVALS.length - 1, Math.max(0, nextStage - 1))]
    : SRS_INTERVALS[0];

  const entry = {
    at: new Date(nowMs).toISOString(),
    mode,
    scorePct,
    correct,
    total,
    passed,
    stageAfter: nextStage,
    nextLabel: waitInterval.label,
  };

  return {
    ...cur,
    stageIndex: nextStage,
    passedSessions,
    lastReviewedAt: entry.at,
    nextReviewAt: new Date(nowMs + waitInterval.ms).toISOString(),
    history: [entry, ...(cur.history || [])].slice(0, 30),
  };
}

export function isEligibleForTrueMastery(map) {
  if (!map) return false;
  const srs = map.srs;
  if (!srs) return false;
  return (srs.passedSessions || 0) >= MASTERY_MIN_REVIEWS || (srs.stageIndex || 0) >= MASTERY_MIN_STAGE;
}
