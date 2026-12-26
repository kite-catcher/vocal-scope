import { RealFFT } from '../../src/audio/dsp/fft';

/** PCM16，允许录音机附加 RIFF 块。立体声算术下混，原始文件保持不变。 */
export function readWav(b:Buffer) {
  const tag = (offset:number) => b.toString('ascii',offset,offset+4);
  if (b.length < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE' || b.readUInt32LE(4)+8 !== b.length) {
    throw Error('需要完整 RIFF WAV');
  }
  let rate = 0, channels = 0, data:Buffer|undefined;
  for (let pos=12; pos<b.length;) {
    if (pos+8>b.length) throw Error('WAV 块头损坏');
    const type = tag(pos), length = b.readUInt32LE(pos+4);
    pos += 8;
    if (pos+length+(length%2)>b.length) throw Error('WAV 块截断');
    if (type === 'fmt ') {
      if (rate || length<16 || b.readUInt16LE(pos)!==1 || b.readUInt16LE(pos+14)!==16) throw Error('只支持 PCM16 WAV');
      rate = b.readUInt32LE(pos+4);
      channels = b.readUInt16LE(pos+2);
      if (rate<8000 || rate>192000 || ![1,2].includes(channels) || b.readUInt16LE(pos+12)!==channels*2 ||
          b.readUInt32LE(pos+8)!==rate*channels*2) throw Error('WAV 采样率或通道无效');
    } else if (type === 'data') {
      if (data) throw Error('暂不支持多段 WAV');
      data = b.subarray(pos,pos+length);
    }
    pos += length + (length%2);
  }
  if (!rate || !data?.length || data.length%(channels*2)) throw Error('WAV 缺失采样或长度无效');
  const samples = new Float32Array(data.length/(2*channels));
  for (let i=0; i<samples.length; i++) {
    const p = 2*channels*i;
    samples[i] = channels === 1 ? data.readInt16LE(p)/32768 : (data.readInt16LE(p)+data.readInt16LE(p+2))/65536;
  }
  return {sampleRate:rate, samples};
}

export function describeInput(samples:Float32Array, sampleRate:number) {
  const size = 2048;
  const fft = new RealFFT(size);
  const bins = new Float64Array(size/2+1), power = new Float64Array(size/2+1);
  let sq = 0, clipped = 0, total = 0, high = 0, mid = 0;
  for (const x of samples) {
    sq += x*x;
    if (Math.abs(x) >= .999) clipped++;
  }
  for (let i=0; i+size<=samples.length; i+=size/2) {
    fft.analyzeMagnitude(samples.subarray(i,i+size),bins,power);
    for (let k=1; k<power.length; k++) {
      const hz = k*sampleRate/size;
      if (hz>=8000) break;
      if (hz<80) continue;
      total += power[k];
      if (hz>=4000) high += power[k];
      else if (hz>=2000) mid += power[k];
    }
  }
  const band = (energy:number) => sampleRate>=16000 && total>0 ? 10*Math.log10(Math.max(1e-12,energy/total)) : null;
  return {sampleRate, seconds:samples.length/sampleRate, rmsDb:sq>0 ? 10*Math.log10(sq/samples.length) : null,
    clippedFraction:clipped/samples.length, band2to4kDb:band(mid), band4to8kDb:band(high)};
}
