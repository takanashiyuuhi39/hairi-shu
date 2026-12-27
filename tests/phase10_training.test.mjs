import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DAY_MS,
  defaultSm2State,
  formatNextDueCountdown,
  formatSm2Feedback,
  isDue,
  moveItemToQueueTail,
  normalizeSm2State,
  partitionAndSortMistakes,
  scheduleSm2,
} from '../static/sm2.js';
import {
  CHALLENGE_TOTAL,
  advanceChallenge,
  countSolvedInBank,
  createChallengeState,
  formatChallengeReport,
  formatDuration,
  gradeChallenge,
  isBetterChallenge,
  recordChallengeAnswer,
} from '../static/training_stats.js';
import { HEQIE_BANK, pickNextCuratedPuzzle } from '../static/heqie_bank.js';

test('SM-2 normalizes legacy records and advances intervals 1d -> 3d -> round(interval*ease)', () => {
  const legacy = normalizeSm2State(undefined);
  assert.deepEqual(legacy, defaultSm2State());
  assert.equal(isDue(legacy, 1000), true);

  const t0 = 1_700_000_000_000;
  // 1st correct: 1 day, ease 2.6
  const s1 = scheduleSm2(legacy, true, t0);
  assert.equal(s1.reps, 1);
  assert.equal(s1.intervalDays, 1);
  assert.equal(s1.ease, 2.6);
  assert.equal(s1.nextReviewAt, t0 + 1 * DAY_MS);
  assert.equal(isDue(s1, t0 + 1000), false);
  assert.equal(isDue(s1, t0 + DAY_MS), true);

  // 2nd correct: 3 days, ease 2.7
  const s2 = scheduleSm2(s1, true, s1.nextReviewAt);
  assert.equal(s2.reps, 2);
  assert.equal(s2.intervalDays, 3);
  assert.equal(s2.ease, 2.7);
  assert.equal(s2.nextReviewAt, s1.nextReviewAt + 3 * DAY_MS);

  // 3rd correct: round(3 * 2.7) = 8 days, ease 2.8
  const s3 = scheduleSm2(s2, true, s2.nextReviewAt);
  assert.equal(s3.reps, 3);
  assert.equal(s3.intervalDays, Math.round(3 * 2.7));
  assert.equal(s3.ease, 2.8);

  // Ease caps at 3.0
  let high = s3;
  for (let i = 0; i < 10; i += 1) high = scheduleSm2(high, true, high.nextReviewAt);
  assert.equal(high.ease, 3.0);

  // Wrong resets reps/interval and drops ease with floor 1.3
  const w1 = scheduleSm2(s3, false, t0 + 10 * DAY_MS);
  assert.equal(w1.reps, 0);
  assert.equal(w1.intervalDays, 0);
  assert.equal(w1.ease, 2.6);
  assert.equal(w1.nextReviewAt, t0 + 10 * DAY_MS);
  assert.equal(isDue(w1, t0 + 10 * DAY_MS), true);

  let low = w1;
  for (let i = 0; i < 20; i += 1) low = scheduleSm2(low, false, t0 + 10 * DAY_MS);
  assert.equal(low.ease, 1.3);

  assert.match(formatSm2Feedback(s2, true), /3 天后复习/);
  assert.match(formatSm2Feedback(w1, false), /移至队尾/);
  assert.match(formatNextDueCountdown(t0 + 2 * 3_600_000, t0), /2 小时/);
});

test('SM-2 partition/sort and Guardrail #3 moveItemToQueueTail', () => {
  const now = 1_700_000_000_000;
  const items = [
    { mistake_id: 'm1', created_at: '2026-12-01' }, // never reviewed -> due first
    { mistake_id: 'm2', created_at: '2026-12-02' }, // due older
    { mistake_id: 'm3', created_at: '2026-12-03' }, // mastered future
    { mistake_id: 'm4', created_at: '2026-12-04' }, // due newer
  ];
  const map = {
    m2: { ease: 2.3, intervalDays: 0, reps: 0, nextReviewAt: now - 5000 },
    m3: { ease: 2.6, intervalDays: 3, reps: 2, nextReviewAt: now + 3 * DAY_MS },
    m4: { ease: 2.5, intervalDays: 0, reps: 0, nextReviewAt: now - 1000 },
  };
  const part = partitionAndSortMistakes(items, now, map);
  assert.equal(part.dueCount, 3);
  assert.equal(part.masteredCount, 1);
  assert.deepEqual(part.due.map(x => x.mistake_id), ['m1', 'm2', 'm4']);
  assert.equal(part.nextDueAt, now + 3 * DAY_MS);

  // Guardrail #3: move wrong item to tail
  const shifted = moveItemToQueueTail(part.due, 0);
  assert.deepEqual(shifted.map(x => x.mistake_id), ['m2', 'm4', 'm1']);
  // Single item queue remains untouched
  const single = moveItemToQueueTail([part.due[0]], 0);
  assert.equal(single.length, 1);
  assert.equal(single[0].mistake_id, 'm1');
});

test('10-question challenge state machine, grading, best comparison, and report text', () => {
  assert.equal(gradeChallenge(10, 300_000, 10), 'S');
  assert.equal(gradeChallenge(9, 120_000, 10), 'S');
  assert.equal(gradeChallenge(9, 120_001, 10), 'A');
  assert.equal(gradeChallenge(8, 200_000, 10), 'A');
  assert.equal(gradeChallenge(7, 200_000, 10), 'B');
  assert.equal(gradeChallenge(6, 200_000, 10), 'B');
  assert.equal(gradeChallenge(5, 200_000, 10), 'C');

  assert.equal(isBetterChallenge({ correct: 9, elapsedMs: 100_000 }, { correct: 8, elapsedMs: 20_000 }), true);
  assert.equal(isBetterChallenge({ correct: 8, elapsedMs: 40_000 }, { correct: 8, elapsedMs: 50_000 }), true);
  assert.equal(isBetterChallenge({ correct: 8, elapsedMs: 60_000 }, { correct: 8, elapsedMs: 50_000 }), false);
  assert.equal(formatDuration(85_000), '01:25');

  let state = createChallengeState('efficiency', { subLabel: '精选专题', total: CHALLENGE_TOTAL, nowMs: 1000 });
  for (let i = 0; i < 10; i += 1) {
    state = recordChallengeAnswer(state, {
      key: `curated:iso-${String(i + 1).padStart(2, '0')}`,
      prompt: `Q${i + 1}`,
      userAnswer: '切 1万',
      expectedAnswer: '切 1万',
      correct: i < 9,
    });
    assert.equal(state.answered, true);
    state = advanceChallenge(state, 1000 + 60_000);
  }
  assert.equal(state.finished, true);
  assert.equal(state.active, false);
  assert.equal(state.correct, 9);
  assert.equal(state.grade, 'S');
  assert.equal(state.elapsedMs, 60_000);
  assert.equal(state.seenKeys.length, 10);

  const report = formatChallengeReport({ ...state, isNewBest: true }, { correct: 9, total: 10, elapsedMs: 60_000 });
  assert.match(report, /10 题挑战战报/);
  assert.match(report, /评级：S 级（新纪录）/);
  assert.match(report, /得分：9 \/ 10/);
  assert.match(report, /用时：01:00/);
});

test('100-puzzle progress tracking and onlyUnsolved/dedup picking', () => {
  const solved = new Set(HEQIE_BANK.filter(p => p.topic === 'dora_yaku').map(p => p.id));
  const total = countSolvedInBank(HEQIE_BANK, solved, 'all');
  const dora = countSolvedInBank(HEQIE_BANK, solved, 'dora_yaku');
  assert.deepEqual(total, { solved: 15, total: 100 });
  assert.deepEqual(dora, { solved: 15, total: 15 });

  // When all puzzles in a topic are solved and onlyUnsolved=true -> returns null
  assert.equal(
    pickNextCuratedPuzzle({ topic: 'dora_yaku', solvedIds: solved, onlyUnsolved: true }),
    null,
  );

  // Deduplication: pick 10 unique puzzles from dora_yaku (15 available)
  const excludeIds = [];
  for (let i = 0; i < 10; i += 1) {
    const p = pickNextCuratedPuzzle({ topic: 'dora_yaku', excludeIds });
    assert.ok(p && p.curated);
    assert.ok(!excludeIds.includes(p.curated.id), `duplicate puzzle ${p.curated.id}`);
    excludeIds.push(p.curated.id);
  }
  assert.equal(new Set(excludeIds).size, 10);
});
