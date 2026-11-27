// The /mic-test talk-over takes (src/lib/voice/talkOver.ts): as pcm-recorder-worklet.js, 40 ms frames at the context
// rate, but each frame comes with the context time of its first sample (currentFrame), so the microphone and KIBO's
// voice as played can be put on one clock. One node records the microphone, another taps what goes to the speaker.
class TakeRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = Math.round(sampleRate / 25);
    this.frame = new Float32Array(this.size);
    this.n = 0;
    this.at = 0;
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    const block = channel ? channel.length : 128;
    for (let i = 0; i < block; i++) {
      if (this.n === 0) this.at = (currentFrame + i) / sampleRate;
      // No input yet (nothing connected plays): silence, so the tap's clock runs from its start as the microphone's.
      this.frame[this.n++] = channel ? channel[i] : 0;
      if (this.n === this.size) {
        this.port.postMessage({ at: this.at, frame: this.frame }, [this.frame.buffer]);
        this.frame = new Float32Array(this.size);
        this.n = 0;
      }
    }
    return true;
  }
}

registerProcessor("take-recorder", TakeRecorder);
