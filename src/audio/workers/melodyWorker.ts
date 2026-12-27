import { compareMelodies, type Match } from '../melodyComparison';
import type { MelodyPoint } from '../referenceMelody';

export type MelodyRequest = { take: MelodyPoint[]; reference: readonly MelodyPoint[] };

// 仅传音高点，不复制原声、完整声学帧或校准档案。
self.onmessage = ({ data }: MessageEvent<MelodyRequest>) => {
  const result: Match = compareMelodies(data.take, data.reference);
  self.postMessage(result);
};
