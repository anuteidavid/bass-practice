// Hands raw input to the page in blocks, each stamped with its start time.
class Capture extends AudioWorkletProcessor {
  constructor() { super(); this.block = new Float32Array(1024); this.n = 0; }
  process([input]) {
    const channels = input.filter(Boolean);
    if (!channels.length) return true;
    const size = channels[0].length;
    if (this.n === 0) this.start = currentTime;
    // Interfaces often put the bass on one side only, so sum the channels.
    for (let i = 0; i < size; i++) {
      let v = 0;
      for (const c of channels) v += c[i];
      this.block[this.n++] = v;
    }
    if (this.n >= this.block.length) {
      this.port.postMessage({ time: this.start, block: this.block }, [this.block.buffer]);
      this.block = new Float32Array(1024);
      this.n = 0;
    }
    return true;
  }
}
registerProcessor('capture', Capture);
