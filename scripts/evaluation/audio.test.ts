import { expect,it } from 'vitest';
import { encodeWavMono16 } from '../../src/audio/wavEncoder';
import { readWav, describeInput } from './audio';

it('标准 PCM16、含奇数字节附加块的 WAV 解码一致，拒绝截断及空波形', async () => {
  const file = Buffer.from(await encodeWavMono16([new Float32Array([0,-1,.5])],48000).arrayBuffer());
  const metadata = Buffer.from([74,85,78,75,1,0,0,0,123,0]);
  const extra = Buffer.concat([file.subarray(0,36), metadata, file.subarray(36)]);
  extra.writeUInt32LE(extra.length-8,4);
  expect(readWav(extra)).toEqual(readWav(file));
  expect(readWav(file).samples[1]).toBe(-1);
  expect(() => readWav(extra.subarray(0,-1))).toThrow();
  expect(() => readWav(Buffer.alloc(44))).toThrow();
});

it('估计录音分频段相对能量，低采样率或静音不伪报高频衰减', () => {
  const tone = (frequency:number) => Float32Array.from({length:48000},(_,i)=>.5*Math.sin(2*Math.PI*frequency*i/48000));
  const high = describeInput(tone(6000),48000);
  expect(high.rmsDb).toBeCloseTo(-9.03,1);
  expect(high.band4to8kDb).toBeGreaterThan(-1);
  expect(describeInput(tone(400),48000).band4to8kDb).toBeLessThan(-50);
  expect(describeInput(tone(400),8000).band4to8kDb).toBeNull();
  expect(describeInput(new Float32Array(4096),48000).band4to8kDb).toBeNull();
});
