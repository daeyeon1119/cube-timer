import { modes } from './model.mjs?v=4';

export const roundSize = modes.wca.size;

export function restoreRound(saved, records) {
  try {
    const round = JSON.parse(saved);
    if (!round || typeof round.id !== 'string' || !Number.isInteger(round.index)
      || round.index < 0 || round.index > roundSize || !Array.isArray(round.scrambles)
      || round.scrambles.length > roundSize
      || !round.scrambles.every((scramble) => typeof scramble?.notation === 'string'
        && /^[URFDLB]{54}$/.test(scramble.facelets))) return null;
    if (round.pending) {
      const { pending } = round;
      if (round.index >= roundSize || !round.scrambles[round.index]
        || pending.id !== `${round.id}:${round.index + 1}` || pending.mode !== 'wca'
        || pending.round !== round.id || typeof pending.scramble !== 'string'
        || !Number.isFinite(Date.parse(pending.date))
        || !Number.isSafeInteger(pending.centiseconds) || pending.centiseconds < 0) return null;
      if (records.some((record) => record.id === pending.id)) advanceRound(round);
    }
    return round;
  } catch {
    return null;
  }
}

export function advanceRound(round) {
  round.index += 1;
  round.ready = false;
  round.pending = null;
}

export function createTwoPadInput(holdMilliseconds) {
  const pointers = new Map();
  let togetherSince = null;
  let releasing = false;

  return {
    has(side) { return [...pointers.values()].includes(side); },
    ready(now) { return releasing || (togetherSince !== null && now - togetherSince >= holdMilliseconds); },
    down(pointer, side, now) {
      if (pointers.has(pointer) || this.has(side)) return false;
      releasing = false;
      pointers.set(pointer, side);
      if (pointers.size !== 2) return false;
      togetherSince = now;
      return true;
    },
    up(pointer, now) {
      if (!pointers.has(pointer)) return false;
      releasing = this.ready(now);
      pointers.delete(pointer);
      togetherSince = null;
      if (pointers.size || !releasing) return false;
      releasing = false;
      return true;
    },
    reset() {
      pointers.clear();
      togetherSince = null;
      releasing = false;
    },
  };
}
