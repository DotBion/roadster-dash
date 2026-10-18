/** Fully synthesized audio: motor whine, cold-gas thruster hiss and fan hum. */
export class GameAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private motor!: OscillatorNode;
  private motor2!: OscillatorNode;
  private motorGain!: GainNode;
  private hissGain!: GainNode;
  private hissFilter!: BiquadFilterNode;
  private fanGain!: GainNode;
  private fanOsc!: OscillatorNode;
  muted = false;

  start() {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(ctx.destination);

    const motorFilter = ctx.createBiquadFilter();
    motorFilter.type = 'lowpass';
    motorFilter.frequency.value = 2200;
    this.motorGain = ctx.createGain();
    this.motorGain.gain.value = 0;
    this.motor = ctx.createOscillator();
    this.motor.type = 'sawtooth';
    this.motor2 = ctx.createOscillator();
    this.motor2.type = 'triangle';
    this.motor.connect(motorFilter);
    this.motor2.connect(motorFilter);
    motorFilter.connect(this.motorGain).connect(this.master);
    this.motor.start();
    this.motor2.start();

    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    noise.loop = true;
    this.hissFilter = ctx.createBiquadFilter();
    this.hissFilter.type = 'bandpass';
    this.hissFilter.frequency.value = 1800;
    this.hissFilter.Q.value = 0.6;
    this.hissGain = ctx.createGain();
    this.hissGain.gain.value = 0;
    noise.connect(this.hissFilter).connect(this.hissGain).connect(this.master);
    noise.start();

    this.fanOsc = ctx.createOscillator();
    this.fanOsc.type = 'square';
    this.fanOsc.frequency.value = 140;
    const fanFilter = ctx.createBiquadFilter();
    fanFilter.type = 'lowpass';
    fanFilter.frequency.value = 500;
    this.fanGain = ctx.createGain();
    this.fanGain.gain.value = 0;
    this.fanOsc.connect(fanFilter).connect(this.fanGain).connect(this.master);
    this.fanOsc.start();
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.5;
    return this.muted;
  }

  update(speed: number, throttle: number, thrust: number, fans: boolean, grounded: boolean) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const f = 60 + speed * 9;
    this.motor.frequency.setTargetAtTime(f, t, 0.05);
    this.motor2.frequency.setTargetAtTime(f * 1.5, t, 0.05);
    const mg = grounded ? 0.025 + throttle * 0.05 + Math.min(speed / 100, 1) * 0.03 : 0.01;
    this.motorGain.gain.setTargetAtTime(mg, t, 0.08);
    this.hissGain.gain.setTargetAtTime(thrust * 0.55, t, 0.04);
    this.hissFilter.frequency.setTargetAtTime(1200 + thrust * 1400, t, 0.05);
    this.fanGain.gain.setTargetAtTime(fans && grounded ? 0.018 : 0, t, 0.2);
    this.fanOsc.frequency.setTargetAtTime(130 + speed * 0.8, t, 0.1);
  }

  bang(strength = 1) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * 0.8);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 700;
    const g = ctx.createGain();
    g.gain.value = 0.9 * strength;
    src.connect(filter).connect(g).connect(this.master);
    src.start();
  }

  chime() {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    [660, 880, 1320].forEach((freq, i) => {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t + i * 0.07);
      g.gain.linearRampToValueAtTime(0.12, t + i * 0.07 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.07 + 0.5);
      o.connect(g).connect(this.master);
      o.start(t + i * 0.07);
      o.stop(t + i * 0.07 + 0.55);
    });
  }
}
