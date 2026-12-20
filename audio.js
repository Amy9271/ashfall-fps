export class CombatAudio {
  constructor() {
    this.context = null;
    this.master = null;
    this.noiseBuffer = null;
    this.volume = 0.6;
    this.muted = false;
    this.ambient = null;
  }

  init() {
    if (this.context) {
      if (this.context.state === 'suspended') this.context.resume();
      return;
    }
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    this.context = new AudioContext();
    this.master = this.context.createGain();
    this.master.gain.value = this.muted ? 0 : this.volume;
    this.master.connect(this.context.destination);
    const length = this.context.sampleRate * 2;
    this.noiseBuffer = this.context.createBuffer(1, length, this.context.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      last = last * 0.82 + white * 0.18;
      data[i] = white * 0.65 + last * 0.35;
    }
    this.startAmbience();
  }

  setVolume(value) {
    this.volume = value;
    if (this.master && !this.muted) this.master.gain.setTargetAtTime(value, this.context.currentTime, 0.03);
  }

  toggle() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.context.currentTime, 0.03);
    return this.muted;
  }

  noise(duration, gain, frequency = 1600, delay = 0, type = 'lowpass') {
    if (!this.context || this.muted || gain <= 0.001) return;
    const now = this.context.currentTime + delay;
    const source = this.context.createBufferSource();
    source.buffer = this.noiseBuffer;
    const filter = this.context.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    const envelope = this.context.createGain();
    envelope.gain.setValueAtTime(Math.max(0.001, gain), now);
    envelope.gain.exponentialRampToValueAtTime(0.001, now + duration);
    source.connect(filter).connect(envelope).connect(this.master);
    source.start(now);
    source.stop(now + duration + 0.02);
  }

  tone(frequency, duration, gain, endFrequency = frequency, delay = 0, type = 'sine') {
    if (!this.context || this.muted || gain <= 0.001) return;
    const now = this.context.currentTime + delay;
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, now);
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(20, endFrequency), now + duration);
    envelope.gain.setValueAtTime(Math.max(0.001, gain), now);
    envelope.gain.exponentialRampToValueAtTime(0.001, now + duration);
    oscillator.connect(envelope).connect(this.master);
    oscillator.start(now);
    oscillator.stop(now + duration + 0.02);
  }

  shot(kind = 'ar', distance = 0) {
    if (!this.context) return;
    const attenuation = distance > 0 ? Math.max(0.025, 1 - distance / 120) : 1;
    const delay = distance > 20 ? distance / 340 : 0;
    const base = kind === 'dmr' ? 0.52 : kind === 'pistol' ? 0.3 : 0.4;
    this.noise(kind === 'dmr' ? 0.24 : 0.15, base * attenuation, kind === 'pistol' ? 2100 : 1400, delay);
    this.noise(0.055, 0.2 * attenuation, 5200, delay, 'highpass');
    this.tone(kind === 'dmr' ? 115 : 145, 0.13, 0.19 * attenuation, 45, delay, 'triangle');
    if (distance > 25) this.noise(0.3, 0.06 * attenuation, 650, delay + 0.07);
  }

  hit(headshot = false) {
    this.tone(headshot ? 1240 : 860, 0.055, 0.09, headshot ? 840 : 620, 0, 'square');
  }

  kill() {
    this.tone(440, 0.08, 0.07, 540);
    this.tone(660, 0.12, 0.065, 820, 0.08);
  }

  reload(stage = 0) {
    this.noise(0.035, 0.13, stage === 1 ? 3200 : 1900, 0, 'bandpass');
    this.tone(stage === 1 ? 430 : 260, 0.04, 0.045, 140, 0, 'square');
  }

  empty() { this.tone(750, 0.025, 0.055, 430, 0, 'square'); }
  footstep(sprint = false) { this.noise(0.065, sprint ? 0.075 : 0.045, 330); }
  pickup() { this.tone(620, 0.07, 0.05, 920); this.tone(920, 0.09, 0.04, 1180, 0.06); }
  heal() { this.tone(420, 0.18, 0.035, 620); this.tone(620, 0.24, 0.035, 850, 0.13); }
  hurt() { this.noise(0.13, 0.15, 420); this.tone(90, 0.16, 0.11, 48); }
  grenadeBounce() { this.tone(340, 0.045, 0.055, 150, 0, 'triangle'); }

  explosion(distance = 0) {
    const attenuation = Math.max(0.08, 1 - distance / 100);
    this.noise(0.85, 0.72 * attenuation, 540);
    this.noise(0.18, 0.35 * attenuation, 3400, 0, 'highpass');
    this.tone(72, 0.7, 0.4 * attenuation, 25, 0, 'sine');
  }

  zone() {
    this.tone(310, 0.22, 0.05, 310, 0, 'sine');
    this.tone(310, 0.22, 0.05, 310, 0.35, 'sine');
  }

  startAmbience() {
    if (!this.context || this.ambient) return;
    const source = this.context.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.loop = true;
    const filter = this.context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 270;
    const gain = this.context.createGain();
    gain.gain.value = 0.032;
    source.connect(filter).connect(gain).connect(this.master);
    source.start();
    this.ambient = source;
  }
}
