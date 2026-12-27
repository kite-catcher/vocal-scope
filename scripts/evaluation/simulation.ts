// 确定性的房间早期反射 + 两级 5 kHz 低通，不叠加白噪。
export function reverb(samples: Float32Array, rate: number) {
  const delays = [.009,.023,.041].map(t => Math.round(t*rate));
  const alpha = 1 - Math.exp(-2*Math.PI*5000/rate);
  let first = 0, second = 0;
  return samples.map((v,i) => {
    const x = .60*(v + .34*(samples[i-delays[0]]??0) - .21*(samples[i-delays[1]]??0) + .12*(samples[i-delays[2]]??0));
    first += alpha*(x-first);
    second += alpha*(first-second);
    return second;
  });
}

// 固定反射与 20 dB 信噪比，只在内存中生成扰动。两版本可使用相同输入复测。
export function room(samples: Float32Array, rate: number) {
  let state = 17;
  const rms = Math.sqrt(samples.reduce((sum,x)=>sum+x*x,0)/samples.length);
  const delay = Math.round(.023 * rate);
  return samples.map((v,i)=>{
    state = (Math.imul(state,1664525)+1013904223) >>> 0;
    const noise = (state/4294967296-.5)*Math.sqrt(12)*rms*.1;
    return .75*(v + .22*(samples[i-delay]??0) + .09*(samples[i-delay*3]??0) + noise);
  });
}
