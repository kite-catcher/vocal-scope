// 仅用于隔离的复盘浏览器测试。
function singing(frequency, weak) {
  const rate = 48000, n = 4 * rate;
  const wav = Buffer.alloc(44 + n * 2);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = i/rate;
    const phase = 2*Math.PI*frequency*t + .55*Math.sin(2*Math.PI*4*t);
    const level = t>=3.5 ? 0 : weak && t>=1 ? .0005 : .1;
    const x = level*(1+.28*Math.sin(14*t))*(Math.sin(phase) +
      (.55+.12*Math.cos(16*t))*Math.sin(2*phase) + (.35+.1*Math.sin(19*t))*Math.sin(3*phase)
      +.23*Math.sin(4*phase)+.12*Math.sin(5*phase));
    wav.writeInt16LE(Math.round(32767*x), 44+2*i);
  }
  return wav;
}

// 独立合成多段频率测试信号。实唱与参考的时间、基频均不同。
function steps(semitones, delay, scale) {
  const wav = singing(220,false);
  const levels = [260, 215, 330, 252, 369, 320, 247, 296];
  for(let i=0;i<4*48000;i++) {
    const sec=(i/48000-delay)/scale;
    const index=Math.floor(sec/.38);
    const hz=levels[index];
    const within=sec-index*.38;
    const amp=hz ? Math.max(0,Math.min(1,(within-.025)/.02,(.36-within)/.02)) : 0;
    const phase=2*Math.PI*(hz||0)*2**(semitones/12)*i/48000;
    const signal=Math.sin(phase)+.42*Math.sin(2*phase)+.3*Math.sin(3*phase)+.23*Math.sin(4*phase);
    wav.writeInt16LE(Math.round(amp*10000*signal),44+i*2);
  }
  return wav;
}

module.exports={singing,steps};
