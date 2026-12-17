/*
 * player.js — playback for Sieve.
 *  - mode 'tts'     : Sieve Briefing, read aloud with the device's built-in voice (Web Speech API)
 *  - mode 'podcast' : episode audio via HTMLAudioElement + MediaSession (lock-screen controls)
 * Depends on SieveCore.speechChunks. Exposes window.SievePlayer.
 */
(function (root) {
  'use strict';

  const Core = root.SieveCore;
  const synth = (typeof root.speechSynthesis !== 'undefined' && root.speechSynthesis) ? root.speechSynthesis : null;
  const ttsSupported = !!(synth && typeof root.SpeechSynthesisUtterance === 'function');

  const listeners = [];
  let mode = null;        // 'tts' | 'podcast' | null
  let queue = [];         // items queued for the briefing
  let idx = 0;            // current item
  let chunks = [];        // chunks of the current item
  let chunkIdx = 0;       // current chunk inside the item
  let playing = false;
  let gen = 0;            // generation token: invalidates stale utterance callbacks
  let voice = null;
  let rate = 1;
  let audio = null;
  let audioItem = null;

  try {
    const saved = parseFloat(localStorage.getItem('sieve:rate') || '');
    if (saved && saved >= 0.5 && saved <= 2.5) rate = saved;
  } catch (e) { /* ignore */ }

  // ---------- state / events ----------
  function state() {
    const item = mode === 'tts' ? (queue[idx] || null) : (mode === 'podcast' ? audioItem : null);
    return {
      supported: ttsSupported,
      mode: mode,
      playing: playing,
      rate: rate,
      index: idx,
      total: mode === 'tts' ? queue.length : (item ? 1 : 0),
      item: item,
      queue: mode === 'tts' ? queue.slice() : (item ? [item] : []),
    };
  }
  function emit(extra) {
    const st = state();
    if (extra) for (const k in extra) st[k] = extra[k];
    const list = listeners.slice();
    for (let i = 0; i < list.length; i++) {
      try { list[i](st); } catch (e) { /* listener error must not break playback */ }
    }
  }
  function on(fn) { if (typeof fn === 'function') listeners.push(fn); }

  // ---------- voice selection ----------
  function pickVoice() {
    if (!synth) return null;
    let voices = [];
    try { voices = synth.getVoices() || []; } catch (e) { voices = []; }
    if (!voices.length) return null;
    const en = voices.filter(function (v) { return /^en([-_]|$)/i.test(v.lang || ''); });
    const pool = en.length ? en : voices;
    const prefs = ['samantha', 'google us english', 'aria', 'jenny', 'ava', 'allison', 'alex', 'daniel', 'karen', 'moira', 'serena', 'en-us', 'en-gb'];
    for (let p = 0; p < prefs.length; p++) {
      const want = prefs[p];
      const hit = pool.find(function (v) {
        return (v.name || '').toLowerCase().indexOf(want) !== -1 || (v.lang || '').toLowerCase() === want;
      });
      if (hit) return hit;
    }
    return pool[0] || voices[0] || null;
  }
  if (synth) {
    voice = pickVoice();
    try {
      if (typeof synth.addEventListener === 'function') {
        synth.addEventListener('voiceschanged', function () { voice = pickVoice(); });
      } else {
        synth.onvoiceschanged = function () { voice = pickVoice(); };
      }
    } catch (e) { /* ignore */ }
  }

  // ---------- media session (podcast lock-screen controls) ----------
  function setupMediaSession(item) {
    if (!root.navigator || !('mediaSession' in root.navigator)) return;
    try {
      const ms = root.navigator.mediaSession;
      if (typeof root.MediaMetadata === 'function') {
        ms.metadata = new root.MediaMetadata({
          title: item.title || 'Sieve',
          artist: item.source || 'Sieve',
          album: 'Sieve',
          artwork: [{ src: item.image || 'icons/icon-512.png', sizes: '512x512', type: 'image/png' }],
        });
      }
      const handlers = {
        play: function () { if (mode === 'podcast' && audio) { const p = audio.play(); if (p && p.catch) p.catch(function () {}); } },
        pause: function () { if (mode === 'podcast' && audio) audio.pause(); },
        stop: function () { stopInternal(true); },
        nexttrack: function () { stopInternal(true); },
        previoustrack: function () { stopInternal(true); },
      };
      for (const k in handlers) {
        try { ms.setActionHandler(k, handlers[k]); } catch (e) { /* unsupported action */ }
      }
    } catch (e) { /* ignore */ }
  }
  function clearMediaSession() {
    if (!root.navigator || !('mediaSession' in root.navigator)) return;
    try { root.navigator.mediaSession.metadata = null; } catch (e) { /* ignore */ }
  }

  // ---------- stopping ----------
  function stopInternal(doEmit) {
    gen++;
    try { if (synth) synth.cancel(); } catch (e) { /* ignore */ }
    const a = audio;
    audio = null;
    mode = null;
    queue = [];
    chunks = [];
    chunkIdx = 0;
    idx = 0;
    playing = false;
    audioItem = null;
    if (a) {
      try { a.pause(); a.removeAttribute('src'); a.load(); } catch (e) { /* ignore */ }
    }
    clearMediaSession();
    if (doEmit) emit({ event: 'stop' });
  }
  function stop() { stopInternal(true); }

  function finish() {
    stopInternal(false);
    emit({ event: 'ended' });
  }

  // ---------- TTS briefing ----------
  function speakNow() {
    if (!ttsSupported || mode !== 'tts' || !playing) return;
    if (!queue[idx]) { finish(); return; }
    if (!chunks.length) { nextItem(); return; }
    const myGen = ++gen;
    let u;
    try {
      u = new root.SpeechSynthesisUtterance(chunks[chunkIdx]);
    } catch (e) { finish(); return; }
    if (voice) { u.voice = voice; u.lang = voice.lang || 'en-US'; } else { u.lang = 'en-US'; }
    u.rate = rate;
    u.pitch = 1;
    u.volume = 1;
    u.onend = function () {
      if (myGen !== gen || mode !== 'tts' || !playing) return;
      chunkIdx++;
      if (chunkIdx < chunks.length) speakNow(); else nextItem();
    };
    u.onerror = function () {
      if (myGen !== gen || mode !== 'tts' || !playing) return;
      chunkIdx++;
      if (chunkIdx < chunks.length) speakNow(); else nextItem();
    };
    try {
      synth.speak(u);
    } catch (e) {
      finish();
    }
  }

  function startItem(i) {
    if (!queue.length) { finish(); return; }
    idx = Math.max(0, Math.min(queue.length - 1, i));
    chunkIdx = 0;
    chunks = Core.speechChunks(queue[idx]);
    if (!chunks.length) {
      if (idx + 1 < queue.length) { idx++; startItem(idx); } else { finish(); }
      return;
    }
    speakNow();
    emit({ event: 'item' });
  }

  function nextItem() {
    if (idx + 1 >= queue.length) { finish(); return; }
    startItem(idx + 1);
  }

  function playBriefing(items, startIndex) {
    stopInternal(false);
    if (!ttsSupported) { emit({ event: 'unsupported' }); return false; }
    const list = (items || []).filter(Boolean);
    if (!list.length) return false;
    if (!voice) voice = pickVoice();
    queue = list;
    mode = 'tts';
    playing = true;
    startItem(Math.max(0, Math.min(queue.length - 1, Number(startIndex) || 0)));
    return true;
  }

  // ---------- podcast episode audio ----------
  function playPodcast(item) {
    stopInternal(false);
    if (!item || !item.meta || !item.meta.audio) return false;
    let a;
    try { a = new root.Audio(item.meta.audio); } catch (e) { return false; }
    mode = 'podcast';
    audioItem = item;
    audio = a;
    playing = true;
    a.addEventListener('play', function () { if (mode === 'podcast' && audio === a) { playing = true; emit({ event: 'play' }); } });
    a.addEventListener('pause', function () { if (mode === 'podcast' && audio === a) { playing = false; emit({ event: 'pause' }); } });
    a.addEventListener('ended', function () { if (mode === 'podcast' && audio === a) finish(); });
    a.addEventListener('error', function () {
      if (mode === 'podcast' && audio === a) { stopInternal(false); emit({ event: 'error' }); }
    });
    setupMediaSession(item);
    emit({ event: 'start' });
    try {
      const p = a.play();
      if (p && p.catch) p.catch(function () {
        if (mode === 'podcast' && audio === a) { stopInternal(false); emit({ event: 'error' }); }
      });
    } catch (e) {
      stopInternal(false);
      emit({ event: 'error' });
      return false;
    }
    return true;
  }

  // ---------- transport ----------
  function pause() {
    if (mode === 'tts') {
      if (!playing) return;
      playing = false;
      gen++;
      try { synth.cancel(); } catch (e) { /* ignore */ }
      emit({ event: 'pause' });
    } else if (mode === 'podcast' && audio) {
      audio.pause();
    }
  }

  function resume() {
    if (mode === 'tts') {
      if (playing) return;
      playing = true;
      speakNow(); // re-speaks the current sentence chunk
      emit({ event: 'resume' });
    } else if (mode === 'podcast' && audio) {
      try {
        const p = audio.play();
        if (p && p.catch) p.catch(function () {});
      } catch (e) { /* ignore */ }
    }
  }

  function toggle() {
    if (!mode) return false;
    if (playing) pause(); else resume();
    return true;
  }

  function next() {
    if (mode !== 'tts') return;
    if (idx + 1 >= queue.length) { finish(); return; }
    startItem(idx + 1);
  }

  function prev() {
    if (mode !== 'tts') return;
    startItem(idx - 1);
  }

  function jump(i) {
    if (mode !== 'tts') return;
    const n = Number(i);
    if (!isFinite(n)) return;
    startItem(n);
  }

  function setRate(r) {
    r = Number(r);
    if (!isFinite(r)) return;
    rate = Math.max(0.5, Math.min(2.5, r));
    try { localStorage.setItem('sieve:rate', String(rate)); } catch (e) { /* ignore */ }
    if (mode === 'tts' && playing) {
      gen++;
      speakNow(); // restart the current chunk at the new speed
    }
    emit({ event: 'rate' });
  }

  root.SievePlayer = {
    supported: ttsSupported,
    on: on,
    state: state,
    playBriefing: playBriefing,
    playPodcast: playPodcast,
    pause: pause,
    resume: resume,
    toggle: toggle,
    next: next,
    prev: prev,
    jump: jump,
    stop: stop,
    setRate: setRate,
    getRate: function () { return rate; },
    isTts: function () { return mode === 'tts'; },
  };
})(typeof window !== 'undefined' ? window : globalThis);
