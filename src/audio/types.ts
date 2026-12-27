export type VocalRegister =
  | 'chest'
  | 'strong_mix'
  | 'light_mix'
  | 'falsetto'
  | 'breathy'
  | 'unvoiced';

export type VoiceType =
  | 'male_low'
  | 'male'
  | 'male_high'
  | 'female_low'
  | 'female'
  | 'female_high';

export type PitchEngineName = 'swiftf0' | 'yin';

export interface AcousticFeatures {
  clipped?: boolean;
  rmsDb: number;
  h1h2Db: number;
  /** 结合 H1-H2 与 H1-avg(H2,H3) 的抗元音共振峰平滑值 */
  h1h2RobustDb: number;
  /** 音高无关高次谐波总能量比：10*log10(E(H2..H10) / E(H1)) */
  harmonicEnergyRatioDb: number;
  /** 音高无关高阶泛音厚度比：10*log10(E(H4..H10) / E(H1..H3)) */
  upperHarmonicRatioDb: number;
  spectralTiltDbPerOct: number;
  alphaRatioDb: number;
  highBandRatioDb: number;
  hnrDb: number;
  cppDb: number;
  /** 5–8 kHz 几何平均谱功率相对全频平均的比值，估计宽带噪声影响。 */
  noiseRatioDb?: number;
  cppBandHz?: number;
  spectralCentroidHz: number;
  /** 前 10 阶谐波相对基频或绝对 dB 值，用于谐波示波器实时显示 */
  harmonicsDb: number[];
}

export interface RegisterEstimation {
  uncertain?: boolean;
  personalMix?: boolean;
  register: VocalRegister;
  labelZh: string;
  subLabelZh: string;
  /** 胸声占比 0..1 */
  chestRatio: number;
  /** 头声占比 0..1 */
  headRatio: number;
  /** 声带闭合度评分 0..100 */
  closureScore: number;
  /** 气声度/漏气评分 0..100 */
  breathinessScore: number;
  /** 声区判定置信度 0..1 */
  confidence: number;
}

export interface PitchFrame {
  timeSec: number;
  frequencyHz: number;
  midiFloat: number;
  noteName: string;
  cents: number;
  confidence: number;
  voiced: boolean;
  loudnessDb: number;
  register: RegisterEstimation;
  acoustics: AcousticFeatures;
  engine: PitchEngineName;
  inferenceMs?: number;
}

export interface VibratoMetrics {
  active: boolean;
  rateHz: number;
  extentCents: number;
  regularity: number;
  pitchStabilityCents: number;
}

export interface RegisterReference {
  cppDb?: number;
  cppBandHz?: number;
  hnrDb?: number;
  midi: number;
  h1h2Db: number;
  herDb?: number;
  uhrDb?: number;
  alphaRatioDb: number;
  spectralTilt: number;
  highBandRatioDb: number;
  closureScore: number;
}

export interface ReferencePair {
  /** 选定的参考音。旧档缺省时按真声实测中位值取整。 */
  targetMidi?: number;
  chestRef: RegisterReference;
  falsettoRef: RegisterReference;
  mixRef?: RegisterReference;
}

export interface CalibrationProfile {
  id: string;
  name: string;
  voiceType: VoiceType;
  calibrated: boolean;
  updatedAt: number;
  noiseFloorDb: number;
  /** 用户真假声判定微调倾向：-0.25（更偏真声）.. +0.25（更偏假声） */
  registerBias?: number;
  minMidi: number;
  maxMidi: number;
  passaggioLowMidi: number;
  passaggioHighMidi: number;
  paired?: boolean;
  /** 仅用于确定保存位置，声学比较仍使用 chestRef.midi 的实测中位值。 */
  targetMidi?: number;
  /** 其他音高的同音校准。最新一组继续使用原有顶层字段。 */
  otherPairs?: ReferencePair[];
  slideCenters?: [number, number];
  mixRef?: RegisterReference;
  passaggioSource?: "repeated" | "manual" | "preset";
  chestRef: RegisterReference;
  falsettoRef: RegisterReference;
}

export interface PracticeRecording {
  analysis?: {
    originalGateDb: number;
    enhanced: boolean;
    /** 相比仅降低门限多补出的音高帧数，旧档及 YIN 分析无此字段。 */
    recoveredFrames?: number;
    a4Hz: number;
    confidenceThreshold: number;
    profile: CalibrationProfile;
  };
  id: string;
  title: string;
  note: string;
  createdAt: number;
  durationSec: number;
  sampleRate: number;
  minMidi: number;
  maxMidi: number;
  chestMaxMidi: number;
  avgStabilityCents: number;
  registerDistribution: Record<VocalRegister, number>;
  frames: PitchFrame[];
  audioBlob?: Blob;
}

export interface UserSettings {
  professional?: boolean;
  practiceCeiling?: number;
  a4Hz: number;
  keyRoot: number;
  useSolfedge: boolean;
  rawMicMode: boolean;
  showHarmonics: boolean;
  confidenceThreshold: number;
  activeProfileId: string;
  micDeviceId: string;
  noiseGateOffsetDb: number;
}

export interface RegisterMeta {
  id: VocalRegister;
  label: string;
  shortLabel: string;
  color: string;
  bgClass: string;
  textClass: string;
  description: string;
}

export const REGISTER_META: Record<VocalRegister, RegisterMeta> = {
  chest: {
    id: 'chest',
    label: '真声 / 胸声',
    shortLabel: '真声',
    color: '#F59E0B',
    bgClass: 'bg-amber-500/12 border-amber-500/25',
    textClass: 'text-amber-300',
    description: '声带全厚度振动（M1），低中频泛音扎实、音色饱满',
  },
  strong_mix: {
    id: 'strong_mix',
    label: '强混声 / 胸混',
    shortLabel: '强混',
    color: '#EC4899',
    bgClass: 'bg-pink-500/12 border-pink-500/25',
    textClass: 'text-pink-300',
    description: '真假比例均衡且闭合集中，兼顾厚度与高频穿透力',
  },
  light_mix: {
    id: 'light_mix',
    label: '弱混声 / 头混',
    shortLabel: '弱混',
    color: '#A855F7',
    bgClass: 'bg-purple-500/12 border-purple-500/25',
    textClass: 'text-purple-300',
    description: '头声主导但保留清晰芯子与闭合，过渡柔和连贯',
  },
  falsetto: {
    id: 'falsetto',
    label: '假声 / 头声',
    shortLabel: '假声',
    color: '#38BDF8',
    bgClass: 'bg-sky-500/12 border-sky-500/25',
    textClass: 'text-sky-300',
    description: '声带边缘变薄振动（M2），基频突出、高频泛音衰减陡峭',
  },
  breathy: {
    id: 'breathy',
    label: '气声',
    shortLabel: '气声',
    color: '#2DD4BF',
    bgClass: 'bg-teal-500/12 border-teal-500/25',
    textClass: 'text-teal-300',
    description: '声门闭合偏松、空气噪声成分较高，谐噪比与倒谱峰下降',
  },
  unvoiced: {
    id: 'unvoiced',
    label: '静音 / 辅音',
    shortLabel: '无声',
    color: '#8E929E',
    bgClass: 'bg-overlay border-border',
    textClass: 'text-muted',
    description: '未检测到稳定周期性人声基频',
  },
};

export interface ExerciseStep {
  semitoneOffset: number;
  beats: number;
}

export interface VocalExercise {
  id: string;
  name: string;
  category: string;
  description: string;
  defaultBpm: number;
  defaultRootMidi: number;
  steps: ExerciseStep[];
}
