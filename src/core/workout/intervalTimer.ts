export type IntervalPresetId = 'ride30' | 'ride45' | 'hiit' | 'custom';

export type IntervalPhaseKind = 'warmup' | 'hard' | 'easy' | 'cooldown' | 'ride';

export interface IntervalSegment {
  kind: IntervalPhaseKind;
  label: string;
  durationSec: number;
  round?: number;
  totalRounds?: number;
}

export interface IntervalSnapshot {
  phaseKind: IntervalPhaseKind;
  phaseLabel: string;
  totalDurationSec: number;
  remainingTotalSec: number;
  remainingPhaseSec: number;
  phaseProgressPct: number;
  segmentIndex: number;
  round?: number;
  totalRounds?: number;
  completed: boolean;
}

export const INTERVAL_PRESETS: { id: IntervalPresetId; label: string; detail: string }[] = [
  { id: 'ride30', label: '30m Ride', detail: 'Warm-up + steady endurance + cool-down' },
  { id: 'ride45', label: '45m Ride', detail: 'Warm-up + sustained tempo + cool-down' },
  { id: 'hiit', label: 'HIIT 1m Hard · 1m Easy', detail: '5m warm-up + 8× (1m/1m) + 3m cool-down' },
  { id: 'custom', label: 'Custom', detail: 'Set any workout length in minutes' },
];

export function buildTimerSegments(
  preset: IntervalPresetId,
  customMinutes: number = 20,
): IntervalSegment[] {
  if (preset === 'ride30') {
    return [
      { kind: 'warmup', label: 'WARM-UP', durationSec: 3 * 60 },
      { kind: 'ride', label: 'STEADY RIDE', durationSec: 24 * 60 },
      { kind: 'cooldown', label: 'COOL-DOWN', durationSec: 3 * 60 },
    ];
  }
  if (preset === 'ride45') {
    return [
      { kind: 'warmup', label: 'WARM-UP', durationSec: 5 * 60 },
      { kind: 'ride', label: 'STEADY RIDE', durationSec: 35 * 60 },
      { kind: 'cooldown', label: 'COOL-DOWN', durationSec: 5 * 60 },
    ];
  }
  if (preset === 'hiit') {
    const totalRounds = 8;
    const segments: IntervalSegment[] = [
      { kind: 'warmup', label: 'WARM-UP', durationSec: 5 * 60 },
    ];
    for (let r = 1; r <= totalRounds; r++) {
      segments.push({
        kind: 'hard',
        label: 'HARD SPRINT',
        durationSec: 60,
        round: r,
        totalRounds,
      });
      segments.push({
        kind: 'easy',
        label: 'EASY RECOVERY',
        durationSec: 60,
        round: r,
        totalRounds,
      });
    }
    segments.push({ kind: 'cooldown', label: 'COOL-DOWN', durationSec: 3 * 60 });
    return segments;
  }

  const mins = Math.max(1, Math.min(240, Math.round(Number.isFinite(customMinutes) ? customMinutes : 20)));
  return [{ kind: 'ride', label: 'WORKOUT', durationSec: mins * 60 }];
}

export function resolveTimerPhase(
  segments: readonly IntervalSegment[],
  elapsedSec: number,
): IntervalSnapshot {
  const safeSegments = segments.length > 0 ? segments : buildTimerSegments('custom', 20);
  const totalDurationSec = safeSegments.reduce((sum, s) => sum + s.durationSec, 0);
  const clampedElapsed = Math.max(0, Number.isFinite(elapsedSec) ? elapsedSec : 0);

  if (clampedElapsed >= totalDurationSec) {
    const last = safeSegments[safeSegments.length - 1]!;
    return {
      phaseKind: last.kind,
      phaseLabel: 'COMPLETE',
      totalDurationSec,
      remainingTotalSec: 0,
      remainingPhaseSec: 0,
      phaseProgressPct: 100,
      segmentIndex: safeSegments.length - 1,
      round: last.round,
      totalRounds: last.totalRounds,
      completed: true,
    };
  }

  let acc = 0;
  for (let i = 0; i < safeSegments.length; i++) {
    const seg = safeSegments[i]!;
    if (clampedElapsed < acc + seg.durationSec) {
      const inPhase = clampedElapsed - acc;
      return {
        phaseKind: seg.kind,
        phaseLabel: seg.label,
        totalDurationSec,
        remainingTotalSec: Math.ceil(totalDurationSec - clampedElapsed),
        remainingPhaseSec: Math.ceil(seg.durationSec - inPhase),
        phaseProgressPct: Math.min(100, (inPhase / seg.durationSec) * 100),
        segmentIndex: i,
        round: seg.round,
        totalRounds: seg.totalRounds,
        completed: false,
      };
    }
    acc += seg.durationSec;
  }

  const last = safeSegments[safeSegments.length - 1]!;
  return {
    phaseKind: last.kind,
    phaseLabel: 'COMPLETE',
    totalDurationSec,
    remainingTotalSec: 0,
    remainingPhaseSec: 0,
    phaseProgressPct: 100,
    segmentIndex: safeSegments.length - 1,
    completed: true,
  };
}
