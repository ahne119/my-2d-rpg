class RetroSound {
  constructor() {
    this.ctx = null;
    this.muted = localStorage.getItem("rpg_muted") === "1";
  }

  ensureCtx() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume();
    }
    return this.ctx;
  }

  toggleMute() {
    this.muted = !this.muted;
    localStorage.setItem("rpg_muted", this.muted ? "1" : "0");
    return this.muted;
  }

  tone(freq, endFreq, duration, type = "square", gainVal = 0.08, delay = 0) {
    const ctx = this.ensureCtx();
    if (!ctx) return;

    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq && endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    }

    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  attack()  { this.tone(360, 140, 0.08, "triangle", 0.09); }
  hit()     { this.tone(150, 65, 0.09, "sawtooth", 0.08); }
  skillQ()  { this.tone(240, 520, 0.16, "sawtooth", 0.09); this.tone(420, 180, 0.15, "triangle", 0.07, 0.08); }
  skillE()  { this.tone(720, 260, 0.14, "square", 0.07); }
  loot()    { this.tone(988, 988, 0.07, "square", 0.06); this.tone(1318, 1318, 0.14, "square", 0.06, 0.07); }
  heal()    { this.tone(523, 784, 0.12, "sine", 0.09); this.tone(784, 1046, 0.14, "sine", 0.08, 0.1); }
  portal()  { this.tone(300, 880, 0.25, "sine", 0.08); }
  levelup() {
    this.tone(523, 523, 0.1, "square", 0.07, 0.00);
    this.tone(659, 659, 0.1, "square", 0.07, 0.10);
    this.tone(784, 784, 0.1, "square", 0.07, 0.20);
    this.tone(1046, 1046, 0.28, "square", 0.08, 0.30);
  }

  npc()        { this.tone(660, 880, 0.08, "sine", 0.07); }
  enhanceOk()  { this.tone(587, 587, 0.09, "square", 0.08); this.tone(880, 1174, 0.22, "square", 0.09, 0.1); }
  enhanceFail(){ this.tone(220, 110, 0.25, "sawtooth", 0.08); }
}

const SFX = new RetroSound();