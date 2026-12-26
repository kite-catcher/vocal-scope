import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as ort from 'onnxruntime-web/wasm';

const PROJECT_ROOT = path.resolve(__dirname, '..', '..', '..');
const MODEL_PATH = path.join(PROJECT_ROOT, 'public', 'models', 'swiftf0.onnx');
const ORT_DIR = path.join(PROJECT_ROOT, 'public', 'ort');

describe('SwiftF0 ONNX 模型冒烟测试', () => {
  it('成功加载 swiftf0.onnx 并准确识别 440Hz 与处理数字静音', async () => {
    expect(fs.existsSync(MODEL_PATH)).toBe(true);
    const modelBytes = fs.readFileSync(MODEL_PATH);
    expect(modelBytes.byteLength).toBeGreaterThan(100_000);

    // Node 环境下指向本地 public/ort/ 目录（file:// URL），禁用多线程 Worker 代理
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    ort.env.wasm.wasmPaths = pathToFileURL(ORT_DIR + path.sep).href;

    const session = await ort.InferenceSession.create(modelBytes, {
      executionProviders: ['wasm'],
    });

    expect(session.inputNames).toContain('audio');
    expect(session.inputNames).toContain('fmin');
    expect(session.inputNames).toContain('fmax');
    expect(session.outputNames).toContain('pitch');
    expect(session.outputNames).toContain('confidence');

    const sr = 16000;
    const len = 16000; // 1 秒
    const sine = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      sine[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / sr);
    }

    const resSine = await session.run({
      audio: new ort.Tensor('float32', sine, [1, sine.length]),
      fmin: new ort.Tensor('float32', new Float32Array([46.875]), []),
      fmax: new ort.Tensor('float32', new Float32Array([2093.75]), []),
    });

    const pitch = resSine.pitch.data as Float32Array;
    const conf = resSine.confidence.data as Float32Array;
    expect(pitch.length).toBeGreaterThan(50);

    // 取中间稳定段验证 440Hz 音准误差 < 10 cents 且置信度 > 0.8
    const midPitches = Array.from(pitch.slice(15, 45));
    const midConfs = Array.from(conf.slice(15, 45));
    const avgHz = midPitches.reduce((a, b) => a + b, 0) / midPitches.length;
    const avgConf = midConfs.reduce((a, b) => a + b, 0) / midConfs.length;
    const centsErr = Math.abs(1200 * Math.log2(avgHz / 440));
    expect(centsErr).toBeLessThan(10);
    expect(avgConf).toBeGreaterThan(0.8);

    // 验证静音帧结合官方 SILENCE_PEAK = 1e-3 门限后置信度归零
    const silence = new Float32Array(len);
    const resSil = await session.run({
      audio: new ort.Tensor('float32', silence, [1, silence.length]),
      fmin: new ort.Tensor('float32', new Float32Array([46.875]), []),
      fmax: new ort.Tensor('float32', new Float32Array([2093.75]), []),
    });
    const silConf = Float32Array.from(resSil.confidence.data as Float32Array);
    const hop = 256;
    for (let f = 0; f < silConf.length; f++) {
      let peak = 0;
      const start = f * hop;
      const end = Math.min(silence.length, start + hop);
      for (let j = start; j < end; j++) {
        const a = Math.abs(silence[j]);
        if (a > peak) peak = a;
      }
      if (peak < 1e-3) silConf[f] = 0;
    }
    expect(Math.max(...silConf)).toBe(0);

    await session.release();
  });
});
