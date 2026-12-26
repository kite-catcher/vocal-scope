/**
 * 极简零外部依赖 AudioWorkletProcessor：
 * 累积满 512 采样点（48 kHz 下约 10.67ms）即向主线程发送单声道 Float32Array 块。
 */
class VocalCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunkSize = 512;
    this.buffer = new Float32Array(this.chunkSize);
    this.offset = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const ch0 = input[0];
    if (!ch0 || ch0.length === 0) return true;

    let read = 0;
    while (read < ch0.length) {
      const remain = this.chunkSize - this.offset;
      const copyCount = Math.min(remain, ch0.length - read);
      if (input.length > 1 && input[1]) {
        const ch1 = input[1];
        for (let i = 0; i < copyCount; i++) {
          this.buffer[this.offset + i] = 0.5 * (ch0[read + i] + ch1[read + i]);
        }
      } else {
        this.buffer.set(ch0.subarray(read, read + copyCount), this.offset);
      }
      this.offset += copyCount;
      read += copyCount;

      if (this.offset >= this.chunkSize) {
        const out = this.buffer;
        this.port.postMessage(out, [out.buffer]);
        this.buffer = new Float32Array(this.chunkSize);
        this.offset = 0;
      }
    }
    return true;
  }
}

registerProcessor('vocal-capture-processor', VocalCaptureProcessor);
