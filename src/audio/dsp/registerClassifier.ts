import type {
  AcousticFeatures,
  CalibrationProfile,
  PitchFrame,
  RegisterEstimation,
  RegisterReference, ReferencePair,
  VocalRegister,
  VoiceType,
} from '../types';
import { slideTransition } from './calibration';
import { REGISTER_META } from '../types';

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function calibrationFloor(samples: number[], fallback: number) {
  return samples.length ? clamp(median(samples, fallback), -85, -25) : fallback;
}

function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

function median(values: number[], fallback: number): number {
  if (values.length === 0) return fallback;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) * 0.5 : sorted[mid];
}

export const DEFAULT_CALIBRATION_PROFILES: CalibrationProfile[] = [
  {
    id: 'preset-male',
    name: '标准男声（男中/流行）',
    voiceType: 'male',
    calibrated: false,
    updatedAt: 0,
    noiseFloorDb: -56,
    registerBias: 0,
    minMidi: 43, // G2
    maxMidi: 76, // E5
    passaggioLowMidi: 62, // D4
    passaggioHighMidi: 67, // G4
    chestRef: {
      midi: 52,
      h1h2Db: 1.5,
      herDb: 4.5,
      uhrDb: -7.5,
      alphaRatioDb: -13.5,
      spectralTilt: -4.8,
      highBandRatioDb: -21.0,
      closureScore: 78,
    },
    falsettoRef: {
      midi: 69,
      h1h2Db: 12.2,
      herDb: -8.8,
      uhrDb: -21.5,
      alphaRatioDb: -21.8,
      spectralTilt: -12.2,
      highBandRatioDb: -30.5,
      closureScore: 52,
    },
  },
  {
    id: 'preset-male-high',
    name: '男高音 / 偏亮男声',
    voiceType: 'male_high',
    calibrated: false,
    updatedAt: 0,
    noiseFloorDb: -56,
    registerBias: 0,
    minMidi: 48, // C3
    maxMidi: 79, // G5
    passaggioLowMidi: 64, // E4
    passaggioHighMidi: 69, // A4
    chestRef: {
      midi: 55,
      h1h2Db: 0.8,
      herDb: 5.2,
      uhrDb: -6.8,
      alphaRatioDb: -13.0,
      spectralTilt: -4.5,
      highBandRatioDb: -19.5,
      closureScore: 80,
    },
    falsettoRef: {
      midi: 72,
      h1h2Db: 11.5,
      herDb: -8.0,
      uhrDb: -20.5,
      alphaRatioDb: -21.0,
      spectralTilt: -11.8,
      highBandRatioDb: -29.5,
      closureScore: 54,
    },
  },
  {
    id: 'preset-male-low',
    name: '男低音 / 浑厚男声',
    voiceType: 'male_low',
    calibrated: false,
    updatedAt: 0,
    noiseFloorDb: -56,
    registerBias: 0,
    minMidi: 40, // E2
    maxMidi: 72, // C5
    passaggioLowMidi: 59, // B3
    passaggioHighMidi: 64, // E4
    chestRef: {
      midi: 48,
      h1h2Db: 1.0,
      herDb: 4.8,
      uhrDb: -7.8,
      alphaRatioDb: -14.5,
      spectralTilt: -5.0,
      highBandRatioDb: -22.0,
      closureScore: 76,
    },
    falsettoRef: {
      midi: 66,
      h1h2Db: 12.8,
      herDb: -9.2,
      uhrDb: -22.5,
      alphaRatioDb: -22.5,
      spectralTilt: -12.6,
      highBandRatioDb: -32.0,
      closureScore: 48,
    },
  },
  {
    id: 'preset-female',
    name: '标准女声（流行/次女高）',
    voiceType: 'female',
    calibrated: false,
    updatedAt: 0,
    noiseFloorDb: -56,
    registerBias: 0,
    minMidi: 55, // G3
    maxMidi: 84, // C6
    passaggioLowMidi: 66, // F#4
    passaggioHighMidi: 72, // C5
    chestRef: {
      midi: 59,
      h1h2Db: 2.0,
      herDb: 4.2,
      uhrDb: -8.2,
      alphaRatioDb: -14.0,
      spectralTilt: -5.0,
      highBandRatioDb: -21.2,
      closureScore: 76,
    },
    falsettoRef: {
      midi: 76,
      h1h2Db: 13.0,
      herDb: -9.0,
      uhrDb: -22.0,
      alphaRatioDb: -22.0,
      spectralTilt: -12.5,
      highBandRatioDb: -31.0,
      closureScore: 54,
    },
  },
  {
    id: 'preset-female-high',
    name: '女高音 / 清亮女声',
    voiceType: 'female_high',
    calibrated: false,
    updatedAt: 0,
    noiseFloorDb: -56,
    registerBias: 0,
    minMidi: 58, // Bb3
    maxMidi: 88, // E6
    passaggioLowMidi: 69, // A4
    passaggioHighMidi: 75, // D#5
    chestRef: {
      midi: 62,
      h1h2Db: 2.2,
      herDb: 4.0,
      uhrDb: -8.0,
      alphaRatioDb: -13.5,
      spectralTilt: -4.9,
      highBandRatioDb: -20.5,
      closureScore: 76,
    },
    falsettoRef: {
      midi: 79,
      h1h2Db: 13.5,
      herDb: -9.5,
      uhrDb: -22.8,
      alphaRatioDb: -21.8,
      spectralTilt: -12.4,
      highBandRatioDb: -30.5,
      closureScore: 55,
    },
  },
  {
    id: 'preset-female-low',
    name: '女低音 / 醇厚女声',
    voiceType: 'female_low',
    calibrated: false,
    updatedAt: 0,
    noiseFloorDb: -56,
    registerBias: 0,
    minMidi: 52, // E3
    maxMidi: 81, // A5
    passaggioLowMidi: 64, // E4
    passaggioHighMidi: 69, // A4
    chestRef: {
      midi: 56,
      h1h2Db: 1.6,
      herDb: 4.4,
      uhrDb: -8.5,
      alphaRatioDb: -14.2,
      spectralTilt: -5.2,
      highBandRatioDb: -21.8,
      closureScore: 77,
    },
    falsettoRef: {
      midi: 72,
      h1h2Db: 12.8,
      herDb: -9.2,
      uhrDb: -23.0,
      alphaRatioDb: -22.2,
      spectralTilt: -12.8,
      highBandRatioDb: -31.5,
      closureScore: 50,
    },
  },
];

export function getPresetByVoiceType(voiceType: VoiceType): CalibrationProfile {
  return (
    DEFAULT_CALIBRATION_PROFILES.find((p) => p.voiceType === voiceType) ??
    DEFAULT_CALIBRATION_PROFILES[0]
  );
}

/** 兼容旧版 localStorage 档案：自动补全 v2 新增的 herDb/uhrDb/registerBias 字段 */
export function normalizeProfile(profile: CalibrationProfile): CalibrationProfile {
  const preset = getPresetByVoiceType(profile.voiceType);
  const fillRef = (ref: RegisterReference, fallback: RegisterReference): RegisterReference => ({
    ...fallback,
    ...ref,
    herDb: typeof ref.herDb === 'number' ? ref.herDb : fallback.herDb,
    uhrDb: typeof ref.uhrDb === 'number' ? ref.uhrDb : fallback.uhrDb,
  });
  return {
    ...preset,
    ...profile,
    registerBias: typeof profile.registerBias === 'number' ? clamp(profile.registerBias, -0.25, 0.25) : 0,
    chestRef: fillRef(profile.chestRef, preset.chestRef),
    falsettoRef: fillRef(profile.falsettoRef, preset.falsettoRef),
  };
}

/**
 * 将特征值在 [falsettoVal, chestVal] 之间归一化为 0..1 的“偏真声分数”。
 * 经过适度 S 曲线软夹紧，保留过渡区（混声）的线性敏感度。
 */
function normalizeTowardChest(val: number, chestVal: number, falsettoVal: number): number {
  const span = chestVal - falsettoVal;
  if (Math.abs(span) < 1e-4) return 0.5;
  const linear = (val - falsettoVal) / span; // falsetto -> 0, chest -> 1
  return sigmoid((linear - 0.5) * 4.0);
}

export function calibrationTarget(pair: ReferencePair): number {
  const target = pair.targetMidi;
  return target !== undefined && Number.isInteger(target) ? target : Math.round(pair.chestRef.midi);
}

export function referencePairs(profile: CalibrationProfile): Array<ReferencePair & {targetMidi:number}> {
  if (!profile.paired) return [];
  const extra = Array.isArray(profile.otherPairs) ? profile.otherPairs.filter(p =>
    Number.isFinite(p?.chestRef?.midi) && Number.isFinite(p?.falsettoRef?.midi)) : [];
  // 顶层沿用最新一组。仅选取声学字段，避免把整个档案嵌套写进 otherPairs。
  return [profile, ...extra].map(pair => ({
    targetMidi: calibrationTarget(pair),
    chestRef: pair.chestRef, falsettoRef: pair.falsettoRef, mixRef: pair.mixRef,
  })).sort((a,b)=>a.chestRef.midi-b.chestRef.midi);
}

export function removeCalibrationTarget(profile: CalibrationProfile, target: number): CalibrationProfile {
  const pairs = referencePairs(profile);
  const kept = pairs.filter(pair => pair.targetMidi !== target);
  if (kept.length === pairs.length) return profile;
  const current = kept.find(pair => pair.targetMidi === calibrationTarget(profile)) ?? kept[0];
  const {chestRef, falsettoRef} = current ?? getPresetByVoiceType(profile.voiceType);
  return {
    ...profile, updatedAt: Date.now(), paired: !!current, calibrated: !!current,
    targetMidi: current?.targetMidi, chestRef, falsettoRef, mixRef: current?.mixRef,
    otherPairs: kept.filter(pair => pair !== current),
  };
}

function frameReference(a: AcousticFeatures, midi: number): RegisterReference {
  return {
    midi, herDb:a.harmonicEnergyRatioDb, h1h2Db:a.h1h2RobustDb, uhrDb:a.upperHarmonicRatioDb,
    spectralTilt:a.spectralTiltDbPerOct, hnrDb:a.hnrDb, cppDb:a.cppDb, cppBandHz:a.cppBandHz, alphaRatioDb:a.alphaRatioDb,
    highBandRatioDb:a.highBandRatioDb, closureScore:0,
  };
}

// 在个人真假声端点间投影。端点差别小的维度容易放大噪声，不参与计算。
function projections(ref:RegisterReference, chest:RegisterReference, falsetto:RegisterReference) {
  const values:number[]=[];
  for (const key of ['herDb','h1h2Db','uhrDb','spectralTilt','cppDb','hnrDb'] as const) {
    if (key==='cppDb' && (ref.cppBandHz!==chest.cppBandHz || ref.cppBandHz!==falsetto.cppBandHz)) continue;
    const x=ref[key],a=chest[key],b=falsetto[key];
    if (x===undefined || a===undefined || b===undefined) continue;
    if (Math.abs(a-b) < (key === 'cppDb' ? 0.5 : 3)) continue;
    values.push(clamp((x-b)/(a-b),0,1));
  }
  return values;
}

function referencePosition(ref:RegisterReference, chest:RegisterReference, falsetto:RegisterReference) {
  const values = projections(ref,chest,falsetto);
  return values.length>=2 ? median(values,.5) : NaN;
}

// 中位数相同也可能来自强烈相反的指标，不足以确认个人混声。
function resemblesMix(ref: RegisterReference, pair: ReferencePair): boolean {
  const {mixRef, chestRef, falsettoRef} = pair;
  if (!mixRef || Math.abs(mixRef.midi-ref.midi)>=5) return false;
  const current = projections(ref,chestRef,falsettoRef);
  const target = projections(mixRef,chestRef,falsettoRef);
  if (current.length<2 || current.length!==target.length) return false;
  const error = current.reduce((sum,v,i)=>sum+Math.abs(v-target[i]),0)/current.length;
  return error<=.20 && Math.abs(median(current,0)-median(target,1))<=.13;
}

// 宽带噪声底上升时，减少对绝对倒谱峰值的依赖。
function noiseImpact(acoustics: AcousticFeatures) {
  return clamp(((acoustics.noiseRatioDb ?? -45)+28)/7,0,1);
}

function isMasked(acoustics: AcousticFeatures) {
  return noiseImpact(acoustics)>.95 && acoustics.hnrDb<10;
}

// 气声是可听的音色倾向，不表示已经确定声区。保留旧存档的原始分类。
export function registerLabel(frame:Pick<PitchFrame,'acoustics'|'confidence'|'register'>, professional=false) {
  const result=frame.register;
  if (result.register==='unvoiced') return '无声';
  if (frame.acoustics.clipped || frame.confidence<.65 || isMasked(frame.acoustics)) return '待确认';
  if (result.register==='breathy') return '气声倾向';
  if (result.uncertain) return '待确认';
  if (result.personalMix) return '接近个人混声';
  if (professional) return REGISTER_META[result.register].label;
  if (result.register==='chest') return '偏真声';
  if (result.register==='falsetto') return '偏假声';
  return '过渡';
}

export function estimateClosureAndBreathiness(
  acoustics: AcousticFeatures,
  voicedConfidence = 0.9
): {
  closureScore: number;
  breathinessScore: number;
} {
  // 融合频率比例掩模 HNR、倒谱峰显著度 CPP 与神经网络有声置信度，防止颤音误判气声
  const hnrNorm = clamp((acoustics.hnrDb - 1) / 22, 0, 1);
  const cppNorm = acoustics.cppBandHz===8000 ? clamp((acoustics.cppDb-.15)/.85,0,1)
    : clamp((acoustics.cppDb - 0.25) / 1.35, 0, 1);
  const confNorm = clamp((voicedConfidence - 0.45) / 0.5, 0, 1);
  const closureRaw = 0.48 * hnrNorm + 0.37 * cppNorm + 0.15 * confNorm;
  const closureScore = Math.round(clamp(closureRaw * 100, 0, 100));

  const breathRaw = 0.52 * (1 - hnrNorm) + 0.38 * (1 - cppNorm) + 0.1 * (1 - confNorm);
  const breathinessScore = Math.round(clamp(breathRaw * 100, 0, 100));
  return { closureScore, breathinessScore };
}

export const UNVOICED_ESTIMATION: RegisterEstimation = {
  register: 'unvoiced',
  labelZh: REGISTER_META.unvoiced.shortLabel,
  subLabelZh: '等待发声',
  chestRatio: 0,
  headRatio: 0,
  closureScore: 0,
  breathinessScore: 0,
  confidence: 0,
};

/**
 * 有状态的抗元音、防音高倒挂声区分类器（含指数平滑、标签滞回与生理护栏）。
 */
export class RegisterClassifier {
  private smoothedChest = 0.5;
  private smoothedNoiseDb = -30;
  private smoothedClosure = 60;
  private smoothedBreath = 30;
  private hasState = false;
  private lastRegister: VocalRegister = 'unvoiced';
  private unvoicedFrames = 0;
  private lastVoicedMidi = 0;
  private profile: CalibrationProfile;
  private pairs: ReferencePair[];

  constructor(profile: CalibrationProfile) {
    this.profile = normalizeProfile(profile);
    this.pairs = referencePairs(this.profile);
  }

  public setProfile(profile: CalibrationProfile): void {
    this.reset();
    this.profile = normalizeProfile(profile);
    this.pairs = referencePairs(this.profile);
  }

  public reset(): void {
    this.hasState = false;
    this.lastRegister = 'unvoiced';
    this.unvoicedFrames = 0;
    this.lastVoicedMidi = 0;
  }

  public classify(
    rawAcoustics: AcousticFeatures,
    midiFloat: number,
    voicedConfidence: number,
    voiced: boolean
  ): RegisterEstimation {
    if (!voiced || midiFloat <= 0) {
      this.unvoicedFrames++;
      // 换气停顿 >= 5 帧（约 80 ms）立刻清除上一句真/假声平滑惯性，杜绝跨句拖尾误判
      if (this.unvoicedFrames >= 5) {
        this.hasState = false;
        this.lastVoicedMidi = 0;
      }
      this.lastRegister = 'unvoiced';
      return { ...UNVOICED_ESTIMATION };
    }

    const acoustics = ensureV2Acoustics(rawAcoustics);
    const { passaggioLowMidi, passaggioHighMidi } = this.profile;
    // 多音高档案的各组参考只在其附近使用，通用分数不随最后录入顺序变化。
    const {chestRef, falsettoRef} = this.pairs.length ?
      getPresetByVoiceType(this.profile.voiceType) : this.profile;
    const chestHer = chestRef.herDb ?? 4.5;
    const falsettoHer = falsettoRef.herDb ?? -8.8;
    const chestUhr = chestRef.uhrDb ?? -7.5;
    const falsettoUhr = falsettoRef.uhrDb ?? -21.5;

    // 谐波和频谱倾斜与当前档案的端点对比。
    const sHER = normalizeTowardChest(acoustics.harmonicEnergyRatioDb, chestHer, falsettoHer);
    const sH1H2 = normalizeTowardChest(acoustics.h1h2RobustDb, chestRef.h1h2Db, falsettoRef.h1h2Db);
    const sUHR = normalizeTowardChest(acoustics.upperHarmonicRatioDb, chestUhr, falsettoUhr);
    const sTilt = normalizeTowardChest(
      acoustics.spectralTiltDbPerOct,
      chestRef.spectralTilt,
      falsettoRef.spectralTilt
    );

    const passaggioMid = (passaggioLowMidi + passaggioHighMidi) * 0.5;
    const pitchPrior = sigmoid((passaggioMid - midiFloat) * 0.42);

    const spectral = .32*sHER + .22*sH1H2 + .26*sUHR + .2*sTilt;
    // 同一元音的共振峰可能使几个谐波比同时偏移，引入倒谱与周期性作独立校验。
    // 8 kHz 限带后的 CPP 量程不同。旧存档仍使用原阈值。
    const limited = acoustics.cppBandHz===8000;
    const female = this.profile.voiceType.startsWith('female');
    const noise = noiseImpact(acoustics);
    // 高频滚降、周期性减弱可能同时压低 CPP 与高次谐波。仅在这两种迹象并存时
    // 逐渐转向低阶谐波；不能把所有暗音色或所有低音都解释成真声。
    // 2.2 kHz 以下不足七阶时，低阶谐波受元音影响大，逐渐退出补偿。
    const harmonicsBelowBand = 2200 / (440 * 2**((midiFloat-69)/12));
    // 高频能量随音节变化，短窗平滑后判断通路，避免逐帧在两套证据之间反复切换。
    const noiseDb = acoustics.noiseRatioDb ?? -30;
    this.smoothedNoiseDb = this.hasState && noiseDb>this.smoothedNoiseDb
      ? .8*this.smoothedNoiseDb + .2*noiseDb : noiseDb;
    // 女声验证集有低音弱假声也呈现相同滚降，保留其大部分原始证据。
    const rolloff = limited ? (female ? .25 : 1) * clamp((-this.smoothedNoiseDb-38)/5,0,1) *
      clamp((21-acoustics.hnrDb)/6,0,1) * clamp((harmonicsBelowBand-7)/1.5,0,1) : 0;
    // 宽带噪声与高频滚降分别处理，兼容已保存的 8 kHz CPP 量程。
    const center = (female ? .95 : 1.2) * (1-.46*noise);
    const peak = limited ? sigmoid((acoustics.cppDb-center)*7) : sigmoid((acoustics.cppDb-1.65)*3);
    const periodic = sigmoid((acoustics.hnrDb - 19)*.25);
    const cppWeight = (limited ? .55-.2*noise : .38) * clamp((midiFloat - 51)/9,.20,1);
    const broadband = limited
      ? (.90-cppWeight)*(spectral - noise*.045) + cppWeight*peak + .08*periodic + .02*pitchPrior
      : (.8-cppWeight)*spectral + cppWeight*peak + .15*periodic + .05*pitchPrior;
    // 倒谱峰在滚降通路中只作辅助。音高先验最多占两成，弱低阶谐波仍保留假声证据。
    const attenuated = .35*sHER + .30*sH1H2 + .05*spectral + .20*pitchPrior +
      .10*sigmoid((acoustics.cppDb-center*.5)*4);
    const evidence = broadband + rolloff*(attenuated-broadband);
    // 只在参考音附近使用个人端点。相邻音区按距离连续混合，避免跨界时突然改判。
    let weighted = 0, total = 0, strongest = 0;
    let personalMix = false;
    if (this.pairs.length) {
      const ref = frameReference(acoustics,midiFloat);
      let nearest = Infinity;
      for (const pair of this.pairs) {
        const distance = Math.abs(midiFloat - pair.chestRef.midi);
        if (distance>=12) continue;
        const position = referencePosition(ref,pair.chestRef,pair.falsettoRef);
        if (!Number.isFinite(position)) continue;
        const proximity = 1-distance/12;
        const contribution = proximity**2 / (1+distance**2);
        weighted += contribution*position;
        total += contribution;
        strongest = Math.max(strongest,proximity);
        if (distance<nearest) {
          nearest = distance;
          personalMix = !acoustics.clipped && voicedConfidence>=.65 && resemblesMix(ref,pair);
        }
      }
    }
    const weight = .78*strongest;
    const baseChestRatio = total ? weighted/total*weight + evidence*(1-weight) : evidence;

    // 叠加用户微调倾向：registerBias > 0 更偏假声，< 0 更偏真声
    const bias = this.profile.registerBias ?? 0;
    const rawChestRatio = clamp(baseChestRatio - bias, 0, 1);

    const { closureScore: rawClosure, breathinessScore: rawBreath } =
      estimateClosureAndBreathiness(acoustics, voicedConfidence);

    // 换句首帧立即归位（alpha=1.0）；真假大跳翻音（>=3.5半音）加速跟随（alpha=0.78）
    const bigJump =
      this.hasState && this.lastVoicedMidi > 0 && Math.abs(midiFloat - this.lastVoicedMidi) >= 3.5;
    const alpha = !this.hasState ? 1.0 : bigJump ? 0.78 : 0.24;
    this.smoothedChest = this.smoothedChest + alpha * (rawChestRatio - this.smoothedChest);
    this.smoothedClosure = this.smoothedClosure + alpha * (rawClosure - this.smoothedClosure);
    this.smoothedBreath = this.smoothedBreath + alpha * (rawBreath - this.smoothedBreath);
    this.hasState = true;
    this.unvoicedFrames = 0;
    this.lastVoicedMidi = midiFloat;

    const chestRatio = clamp(this.smoothedChest, 0, 1);
    const headRatio = 1 - chestRatio;
    const closureScore = Math.round(this.smoothedClosure);
    const breathinessScore = Math.round(this.smoothedBreath);

    // 带滞回边带的主声区判定
    // 滚降时通用证据本身已收窄，避免短暂过渡把后续倾向长期锁在混声区。
    const hyst = .03 * (1-rolloff*(1-weight));
    let register: VocalRegister;
    let subLabelZh: string;

    const breathEnter = this.lastRegister === 'breathy' ? 66 : 72;
    const closureEnter = this.lastRegister === 'breathy' ? 40 : 35;

    const intermediate = Math.abs(chestRatio-.5) < ((limited ? .055-.01*rolloff*(1-weight) : .075) +
      (this.lastRegister === 'strong_mix' || this.lastRegister === 'light_mix' ? hyst : 0));
    const conflicting = weight < .3 && rolloff < .5 && (
      (Math.abs(peak - spectral) > .55 && cppWeight > .2) ||
      (spectral > .5 && periodic < .3 && peak < .25)
    );
    // 一阶偏轻而高次谐波仍强，才作为胸混候选。单凭高音不触发。
    const upperMix = weight<.3 && midiFloat>=passaggioLowMidi && sH1H2<.55 &&
      sUHR>.7 && sHER<.8 && periodic>.62 && chestRatio>=.5 &&
      (chestRatio<.82 || (limited && sHER<.6));
    const breathy = breathinessScore >= breathEnter && closureScore <= closureEnter &&
      (noise<.5 || acoustics.hnrDb < 4);
    const weakEvidence = limited && weight<.3 && Math.abs(chestRatio-.5)<.14;
    const masked = isMasked(acoustics);
    const uncertain = masked || !!acoustics.clipped || voicedConfidence<.65 || breathy ||
      (!personalMix && (intermediate || upperMix || conflicting));
    if (breathy) {
      register = 'breathy';
      subLabelZh = '声区待确认';
    } else if (personalMix || intermediate || upperMix) {
      register = chestRatio >= .5 ? 'strong_mix' : 'light_mix';
      subLabelZh = personalMix ? '接近个人混声参考' : '过渡音色 · 混声待确认';
    } else if (chestRatio > .5) {
      register = 'chest';
      subLabelZh = uncertain ? '特征不一致 · 偏真声' : '接近真声参考';
    } else {
      register = 'falsetto';
      subLabelZh = uncertain ? '特征不一致 · 偏假声' : '接近假声参考';
    }

    if (weakEvidence && (register==='chest' || register==='falsetto')) {
      subLabelZh = register==='chest' ? '接近分界 · 偏真声' : '接近分界 · 偏假声';
    }
    if (masked) subLabelZh = '背景声较强 · 靠近麦克风重试';
    if (voicedConfidence<.65) subLabelZh = '音高不稳 · 声区待确认';
    if (acoustics.clipped) subLabelZh = '输入削波 · 请降低音量';
    this.lastRegister = register;

    const featMean = (sHER + sH1H2 + sUHR + sTilt) * 0.25;
    const featVar =
      ((sHER - featMean) ** 2 +
        (sH1H2 - featMean) ** 2 +
        (sUHR - featMean) ** 2 +
        (sTilt - featMean) ** 2) *
      0.25;
    const agreement = clamp(1 - Math.sqrt(featVar) * 1.4, 0.25, 1);
    // 接近分界仍可给出倾向，但不得把不足的证据显示为高把握。
    const reliability = weakEvidence ? .65 : 1 - .25*rolloff*(1-weight);
    const confidence = voicedConfidence * (.55+.45*agreement) * reliability *
      (uncertain ? clamp(2*Math.abs(chestRatio-.5),.2,.5) : 1);

    return {
      register,
      uncertain, personalMix: personalMix && !uncertain && register !== 'breathy',
      labelZh: REGISTER_META[register].shortLabel,
      subLabelZh,
      chestRatio,
      headRatio,
      closureScore,
      breathinessScore,
      confidence,
    };
  }
}

export interface CalibrationSampleInput {
  timeSec?: number;
  midiFloat: number;
  acoustics: AcousticFeatures;
}

export const MIN_CALIBRATION_SAMPLES = 8;

export interface CalibrationBuildResult {
  profile: CalibrationProfile;
  warnings: string[];
  accepted: boolean;
  separationScore: number | null;
}

/**
 * 兼容旧版存档帧：若缺失 v2 新增的 h1h2RobustDb / HER / UHR，
 * 自动从已保存的前 10 阶 harmonicsDb 实时推算补齐，无需重唱即可精调重算。
 */
export function ensureV2Acoustics(ac: AcousticFeatures): AcousticFeatures {
  if (
    typeof ac.harmonicEnergyRatioDb === 'number' &&
    Number.isFinite(ac.harmonicEnergyRatioDb) &&
    typeof ac.upperHarmonicRatioDb === 'number' &&
    Number.isFinite(ac.upperHarmonicRatioDb) &&
    typeof ac.h1h2RobustDb === 'number' &&
    Number.isFinite(ac.h1h2RobustDb)
  ) {
    return ac;
  }
  const harms = Array.isArray(ac.harmonicsDb) ? ac.harmonicsDb : [];
  const h1 = typeof harms[0] === 'number' ? harms[0] : -60;
  const h2 = typeof harms[1] === 'number' ? harms[1] : h1 - ac.h1h2Db;
  const h3 = typeof harms[2] === 'number' ? harms[2] : -80;
  const h1h2RobustDb =
    h3 > -78
      ? clamp(0.55 * (h1 - h2) + 0.45 * (h1 - 0.5 * (h2 + h3)), -18, 30)
      : clamp(ac.h1h2Db, -18, 30);

  const powers = Array.from({ length: 10 }, (_, i) => {
    const db = typeof harms[i] === 'number' ? harms[i] : -85;
    return Math.pow(10, clamp(db, -90, 20) / 10);
  });
  const p1 = Math.max(powers[0], 1e-12);
  let sum2To10 = 0;
  const sum1To3 = p1 + powers[1] + powers[2];
  let sum4To10 = 0;
  for (let i = 1; i < 10; i++) {
    sum2To10 += powers[i];
    if (i >= 3) sum4To10 += powers[i];
  }
  const harmonicEnergyRatioDb = clamp(10 * Math.log10((sum2To10 + 1e-12) / p1), -26, 20);
  const upperHarmonicRatioDb = clamp(
    10 * Math.log10((sum4To10 + 1e-12) / Math.max(sum1To3, 1e-12)),
    -38,
    12
  );
  return {
    ...ac,
    h1h2RobustDb,
    harmonicEnergyRatioDb,
    upperHarmonicRatioDb,
  };
}

/**
 * 毫秒级复盘声区重算：不改动音频与音高，仅按新的声部档案 / 微调偏置重算整首声区标签。
 */
export function reclassifyFrames(
  frames: PitchFrame[],
  profile: CalibrationProfile
): PitchFrame[] {
  const classifier = new RegisterClassifier(profile);
  return frames.map((f) => {
    const acoustics = ensureV2Acoustics(f.acoustics);
    const register = classifier.classify(acoustics, f.midiFloat, f.confidence, f.voiced);
    return { ...f, acoustics, register };
  });
}

/**
 * 从分步校准采集的样本集生成个人声学基线。
 * 自动剔除静音/低音量气口杂帧，并用 HER / H1-H2 / UHR 中位数建档。
 */
export function buildCalibrationFromSamples(
  rawBaseProfile: CalibrationProfile,
  noiseSamplesDb: number[],
  chestSamples: CalibrationSampleInput[],
  falsettoSamples: CalibrationSampleInput[],
  slideSamples: CalibrationSampleInput[],
  mixSamples: CalibrationSampleInput[] = [],
  repeatSamples: CalibrationSampleInput[] = [],
  targetMidi?: number
): CalibrationBuildResult {
  const baseProfile = normalizeProfile(rawBaseProfile);
  const warnings: string[] = [];
  const noiseFloorDb =
    calibrationFloor(noiseSamplesDb, baseProfile.noiseFloorDb);

  // 清洗低能量静音/气口杂帧
  const cleanFloor = Math.max(-60, noiseFloorDb + 5);
  const usable = (s: CalibrationSampleInput) =>
    s.midiFloat > 0 && Number.isFinite(s.midiFloat) && !s.acoustics.clipped && s.acoustics.rmsDb >= cleanFloor &&
    [s.acoustics.h1h2RobustDb, s.acoustics.harmonicEnergyRatioDb,
      s.acoustics.upperHarmonicRatioDb, s.acoustics.spectralTiltDbPerOct].every(Number.isFinite);
  const usedChest = chestSamples.filter(usable);
  const usedFalsetto = falsettoSamples.filter(usable);
  const usedSlide = slideSamples.filter(usable);
  if (usedChest.length < MIN_CALIBRATION_SAMPLES) warnings.push('真声有效样本不足，请重采第 2 步。');
  if (usedFalsetto.length < MIN_CALIBRATION_SAMPLES) warnings.push('假声有效样本不足，请重采第 3 步。');
  if (warnings.length) {
    return { accepted: false, profile: rawBaseProfile, separationScore: null, warnings };
  }

  const extractRef = (samples: CalibrationSampleInput[], fallback: RegisterReference): RegisterReference => {
    const closures = samples.map((s) => estimateClosureAndBreathiness(s.acoustics).closureScore);
    return {
      cppBandHz: samples[0]?.acoustics.cppBandHz,
      cppDb: median(samples.map(s=>s.acoustics.cppDb),1.5),
      hnrDb: median(samples.map(s=>s.acoustics.hnrDb),17),
      midi: median(samples.map((s) => s.midiFloat), fallback.midi),
      h1h2Db: median(samples.map((s) => s.acoustics.h1h2RobustDb), fallback.h1h2Db),
      herDb: median(samples.map((s) => s.acoustics.harmonicEnergyRatioDb), fallback.herDb ?? 4.5),
      uhrDb: median(samples.map((s) => s.acoustics.upperHarmonicRatioDb), fallback.uhrDb ?? -7.5),
      alphaRatioDb: median(samples.map((s) => s.acoustics.alphaRatioDb), fallback.alphaRatioDb),
      spectralTilt: median(
        samples.map((s) => s.acoustics.spectralTiltDbPerOct),
        fallback.spectralTilt
      ),
      highBandRatioDb: median(
        samples.map((s) => s.acoustics.highBandRatioDb),
        fallback.highBandRatioDb
      ),
      closureScore: median(closures, fallback.closureScore),
    };
  };

  const chestRef = extractRef(usedChest, baseProfile.chestRef);
  const falsettoRef = extractRef(usedFalsetto, baseProfile.falsettoRef);

  // 实测中位值达到相邻半音边界时拒绝保存，原档案（包括混声）原样返回。
  const outsideTarget = (ref: RegisterReference) =>
    targetMidi !== undefined && (!Number.isInteger(targetMidi) || Math.abs(ref.midi - targetMidi) >= .5);
  if (outsideTarget(chestRef) || outsideTarget(falsettoRef)) {
    const part = outsideTarget(chestRef) ? '真声' : '假声';
    warnings.push(part + '与参考音相差至少 50 音分，请试听后重采这一项。');
    return {accepted:false, profile:rawBaseProfile, separationScore:null, warnings};
  }

  // 分离度基于音高无关指标：HER(45%) + H1-H2(35%) + UHR(20%)
  const herGap = (chestRef.herDb ?? 0) - (falsettoRef.herDb ?? 0);
  const h1h2Gap = falsettoRef.h1h2Db - chestRef.h1h2Db;
  const uhrGap = (chestRef.uhrDb ?? 0) - (falsettoRef.uhrDb ?? 0);
  const separationScore = Math.round(
    clamp(
      (clamp(herGap / 10, 0, 1) * 0.45 +
        clamp(h1h2Gap / 10, 0, 1) * 0.35 +
        clamp(uhrGap / 10, 0, 1) * 0.2) *
        100,
      0,
      100
    )
  );

  if (separationScore < 35 || [herGap,h1h2Gap,uhrGap].filter(gap => gap>=3).length<2) {
    warnings.push('两组声音差异较小。请用同一元音、舒适音量分别重采真声和假声。');
    return { accepted: false, profile: rawBaseProfile, separationScore, warnings };
  }

  // 短校准只更新参考音色。不能从两个同高的元音推断歌手的音域极限。
  const paired = Math.abs(chestRef.midi-falsettoRef.midi) <= 1.5;
  if (!paired) warnings.push('两组参考音高差距较大，只保留普通校准，建议改用同音高重采。');
  const spread = (group:CalibrationSampleInput[],ref:RegisterReference) =>
    median(group.map(s => Math.abs(s.midiFloat-ref.midi)), 0);
  if (Math.max(spread(usedChest,chestRef),spread(usedFalsetto,falsettoRef)) > .55) {
    warnings.push('持续音不稳定，请在舒适的音高重新采集。');
    return {accepted:false,profile:rawBaseProfile,separationScore,warnings};
  }

  let mixRef: RegisterReference | undefined;
  if (mixSamples.length) {
    const clean=mixSamples.filter(usable);
    const mid=extractRef(clean,chestRef);
    if (clean.length >= MIN_CALIBRATION_SAMPLES && outsideTarget(mid)) {
      warnings.push('混声与参考音相差至少 50 音分，请重采或清除本次混声。');
      return {accepted:false, profile:rawBaseProfile, separationScore, warnings};
    }
    const relative=referencePosition(mid,chestRef,falsettoRef);
    if (paired && clean.length>=MIN_CALIBRATION_SAMPLES && Math.abs(mid.midi-chestRef.midi)<=1.5 &&
        spread(clean,mid)<=.55 && relative>=.22 && relative<=.78 &&
        clean.filter(f=>resemblesMix(frameReference(f.acoustics,f.midiFloat),
          {chestRef,falsettoRef,mixRef:mid})).length >= clean.length*.7) mixRef=mid;
    else warnings.push('混声样本与两端区分不足或音高不一致，未采用个人混声参考。');
  }
  const slot = targetMidi ?? Math.round(chestRef.midi);
  const otherPairs = paired ? referencePairs(baseProfile).filter(p => p.targetMidi !== slot) : [];
  let {passaggioLowMidi,passaggioHighMidi,passaggioSource,slideCenters}=baseProfile;
  if (usedSlide.length || repeatSamples.length) {
    const first=slideTransition(usedSlide);
    const second=slideTransition(repeatSamples.filter(usable), true);
    if (first!==null && second!==null && Math.abs(first-second)<=2) {
      passaggioLowMidi=Math.floor(Math.min(first,second)-1);
      passaggioHighMidi=Math.ceil(Math.max(first,second)+1);
      passaggioSource='repeated';
      slideCenters=[first,second];
    } else {
      warnings.push('两次滑音未出现一致的持续变化，沿用原换声区。');
    }
  }

  return {
    accepted: true,
    profile: {
      ...baseProfile,
      calibrated: true,
      updatedAt: Date.now(),
      noiseFloorDb,
      registerBias: baseProfile.registerBias ?? 0,
      paired,
      targetMidi: paired ? slot : undefined,
      otherPairs,
      slideCenters,
      mixRef,
      passaggioSource,
      passaggioLowMidi,
      passaggioHighMidi,
      chestRef,
      falsettoRef,
    },
    warnings,
    separationScore,
  };
}
