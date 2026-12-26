/* Clack sound engine. All sounds are made in the browser with Web Audio. No audio files. */
(function () {
  'use strict';

  const PROFILES = {
    classic: { label: 'Old typewriter', tone: 172, noise: 2900, gain: 0.58, decay: 0.03,  thump: 132, bell: 1920, ratchet: 2250 },
    heavy:   { label: 'Heavy',          tone: 118, noise: 2000, gain: 0.72, decay: 0.042, thump: 84,  bell: 1420, ratchet: 1700 },
    soft:    { label: 'Soft',           tone: 220, noise: 3200, gain: 0.34, decay: 0.02,  thump: 168, bell: 2150, ratchet: 2500 },
    modern:  { label: 'Modern',         tone: 340, noise: 4600, gain: 0.32, decay: 0.014, thump: 250, bell: 2480, ratchet: 3000 }
  };

  let ctx = null;
  let profile = 'classic';
  let volume = 0.6;
  let enabled = true;
  let bellEnabled = true;
  const stats = { keys: 0, bells: 0, enters: 0, feeds: 0 };

  function unlock() {
    if (!enabled) return;
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try { ctx = new AC(); } catch (e) { return; }
    }
    if (ctx.state === 'suspended' && ctx.resume) {
      try { const p = ctx.resume(); if (p && p.catch) p.catch(function () {}); } catch (e) {}
    }
  }

  function tone(t0, type, freq, peak, decay, endFreq) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (endFreq) o.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t0 + Math.max(0.02, decay));
    const g = ctx.createGain();
    const gg = g.gain;
    gg.setValueAtTime(0.0001, t0);
    gg.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + 0.003);
    gg.exponentialRampToValueAtTime(0.0001, t0 + 0.003 + decay);
    o.connect(g);
    g.connect(ctx.destination);
    o.start(t0);
    o.stop(t0 + decay + 0.1);
  }

  /* Short filtered noise burst: the click of metal parts. */
  function noiseBurst(t0, freq, q, peak, decay, type) {
    const dur = Math.max(0.03, decay + 0.02);
    const len = Math.max(1, Math.ceil(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const bp = ctx.createBiquadFilter();
    bp.type = type || 'bandpass';
    bp.frequency.value = freq;
    bp.Q.value = q || 1.2;
    const g = ctx.createGain();
    const gg = g.gain;
    gg.setValueAtTime(0.0001, t0);
    gg.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + 0.0015);
    gg.exponentialRampToValueAtTime(0.0001, t0 + Math.max(0.012, decay));
    src.connect(bp);
    bp.connect(g);
    g.connect(ctx.destination);
    src.start(t0);
  }

  /* Swept noise: the slide of the carriage on its rail. */
  function sweep(t0, dur, f1, f2, peak) {
    const len = Math.max(1, Math.ceil(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const k = i / len;
      data[i] = (Math.random() * 2 - 1) * Math.sin(Math.PI * k);
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.4;
    bp.frequency.setValueAtTime(f1, t0);
    bp.frequency.exponentialRampToValueAtTime(Math.max(40, f2), t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(bp);
    bp.connect(g);
    g.connect(ctx.destination);
    src.start(t0);
  }

  function ding(t0, p, peak, decay) {
    tone(t0, 'sine', p.bell, peak, decay);
    tone(t0, 'sine', p.bell * 1.005, peak * 0.36, decay * 0.85);
    tone(t0, 'sine', p.bell * 2.76, peak * 0.32, decay * 0.55);
    tone(t0, 'sine', p.bell * 5.4, peak * 0.12, decay * 0.25);
    noiseBurst(t0, p.bell * 1.8, 3, peak * 0.25, 0.01);
  }

  function key(kind) {
    if (!enabled) return;
    unlock();
    if (!ctx) return;
    const p = PROFILES[profile] || PROFILES.classic;
    const t = ctx.currentTime + 0.001;
    const v = volume;
    stats.keys++;
    const j = 0.94 + Math.random() * 0.12;
    if (kind === 'space') {
      /* Space bar: a long bar hits the platen with a deep thunk. */
      noiseBurst(t, p.noise * 0.34, 0.8, 0.34 * p.gain * v, p.decay * 1.6);
      tone(t, 'sine', p.thump * 0.72, 0.55 * p.gain * v, p.decay * 2.4, p.thump * 0.5);
      tone(t + 0.055, 'triangle', p.tone * 0.9, 0.1 * p.gain * v, 0.03);
    } else if (kind === 'enter') {
      /* Carriage return: slide, ratchet ticks, thud, and the end-of-line ding. */
      const dur = 0.22;
      sweep(t, dur, p.ratchet * 0.55, p.ratchet * 1.35, 0.2 * p.gain * v);
      const ticks = 8;
      for (let i = 0; i < ticks; i++) {
        const tt = t + 0.015 + i * (dur / ticks);
        noiseBurst(tt, p.ratchet * (0.85 + Math.random() * 0.3), 3.5, (0.12 + Math.random() * 0.08) * p.gain * v, 0.016);
      }
      tone(t + dur, 'sine', p.thump * 0.85, 0.5 * p.gain * v, 0.07, p.thump * 0.45);
      noiseBurst(t + dur, p.noise * 0.3, 0.9, 0.28 * p.gain * v, 0.03);
      if (bellEnabled) ding(t + dur - 0.02, p, 0.2 * v, 0.9);
      stats.enters++;
    } else if (kind === 'backspace') {
      /* Backspace: one lighter key click, no carriage step. */
      noiseBurst(t, p.noise * j * 0.75, 1.6, 0.24 * p.gain * v, p.decay * 0.9);
      tone(t, 'sine', p.tone * 0.8, 0.24 * p.gain * v, p.decay * 1.2);
      tone(t + 0.05, 'triangle', p.tone * 0.7, 0.08 * p.gain * v, 0.02);
    } else {
      /* Letter key: typebar strike, low body thump, then the key lever release. */
      noiseBurst(t, p.noise * j, 1.1, (0.34 + Math.random() * 0.08) * p.gain * v, p.decay);
      noiseBurst(t, p.noise * j * 1.6, 2.2, 0.15 * p.gain * v, p.decay * 0.65);
      tone(t, 'sine', p.thump * j, 0.5 * p.gain * v, p.decay * 1.7, p.thump * 0.62);
      tone(t, 'triangle', p.tone * j, 0.3 * p.gain * v, p.decay * 1.25);
      const late = 0.028 + Math.random() * 0.016;
      noiseBurst(t + late, p.tone * 2.1, 2.8, 0.07 * p.gain * v, 0.014);
      tone(t + late, 'triangle', p.tone * 1.15, 0.08 * p.gain * v, 0.022);
    }
  }

  /* Old paper feed: the finished sheet slides up out of the platen, then the new sheet rolls in. */
  function feed() {
    if (!enabled) return;
    unlock();
    if (!ctx) return;
    const p = PROFILES[profile] || PROFILES.classic;
    const t = ctx.currentTime + 0.001;
    const g = p.gain * volume;
    stats.feeds++;
    sweep(t, 0.2, p.noise * 0.45, p.noise * 0.9, 0.16 * g);
    for (let i = 0; i < 5; i++) {
      const tt = t + 0.02 + i * 0.034 + Math.random() * 0.012;
      noiseBurst(tt, p.noise * (0.5 + Math.random() * 0.4), 0.9, (0.08 + Math.random() * 0.04) * g, 0.022);
    }
    tone(t + 0.19, 'sine', p.thump * 0.8, 0.16 * g, 0.055, p.thump * 0.55);
    noiseBurst(t + 0.19, p.noise * 0.32, 0.8, 0.1 * g, 0.03);
  }

  function bell() {
    if (!bellEnabled) return;
    /* The visual bell swings even when the sound is muted. */
    try { document.dispatchEvent(new CustomEvent('clack:bell')); } catch (e) {}
    if (!enabled) return;
    unlock();
    if (!ctx) return;
    const p = PROFILES[profile] || PROFILES.classic;
    const t = ctx.currentTime + 0.001;
    const v = volume;
    stats.bells++;
    ding(t, p, 0.5 * v, 1.25);
  }

  window.ClackSound = {
    profiles: PROFILES,
    stats: stats,
    unlock: unlock,
    key: key,
    bell: bell,
    feed: feed,
    setProfile: function (name) { if (PROFILES[name]) profile = name; },
    getProfile: function () { return profile; },
    setVolume: function (v) { volume = Math.max(0, Math.min(1, Number(v) || 0)); },
    setEnabled: function (on) { enabled = !!on; },
    setBellEnabled: function (on) { bellEnabled = !!on; },
    isReady: function () { return !!ctx; }
  };
})();
