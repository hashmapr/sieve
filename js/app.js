/*
 * app.js — Sieve reader. Fetches data/feed.json, renders a filterable, saveable,
 * phone-first reading list with day grouping and inline podcast playback.
 */
(function () {
  'use strict';

  const Core = window.SieveCore;
  const esc = Core.esc;
  const STORE_KEY = 'sieve:v1';

  const TYPES = [
    { id: 'all', name: 'All' },
    { id: 'paper', name: 'Papers' },
    { id: 'video', name: 'Videos' },
    { id: 'podcast', name: 'Podcasts' },
    { id: 'story', name: 'Stories' },
  ];
  const TYPE_LABEL = { paper: 'PAPER', video: 'VIDEO', podcast: 'PODCAST', story: 'STORY' };

  const $ = (sel, el) => (el || document).querySelector(sel);
  const feedEl = $('#feed');
  const tabsEl = $('#tabs');
  const searchEl = $('#searchInput');
  const savedBtn = $('#savedBtn');
  const savedStar = $('#savedStar');
  const savedCountEl = $('#savedCount');
  const updatedEl = $('#updated');
  const countEl = $('#itemCount');

  let feed = null;
  const uiState = { type: 'all', query: '', savedOnly: false };
  let saved = new Set();
  let read = new Set();
  let audioEl = null;
  let audioId = null;
  let searchTimer = 0;

  // ---------- persistence ----------
  function loadState() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE_KEY) || '{}') || {};
      saved = new Set(Array.isArray(s.saved) ? s.saved : []);
      read = new Set(Array.isArray(s.read) ? s.read : []);
    } catch (e) {
      saved = new Set();
      read = new Set();
    }
  }
  function saveState() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        saved: Array.from(saved).slice(-500),
        read: Array.from(read).slice(-1200),
      }));
    } catch (e) { /* private mode */ }
  }

  // ---------- rendering ----------
  function bookmarkSvg(on) {
    return '<svg viewBox="0 0 24 24" fill="' + (on ? 'currentColor' : 'none') +
      '" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z"/></svg>';
  }

  function emptyHtml(title, body) {
    return '<div class="empty">' +
      '<div class="empty-mark" aria-hidden="true">篩</div>' +
      '<h2>' + esc(title) + '</h2>' +
      '<p>' + esc(body) + '</p>' +
      '</div>';
  }

  function cardHtml(it) {
    const t = it.type;
    const isRead = read.has(it.id);
    const isSaved = saved.has(it.id);
    const m = it.meta || {};

    const bits = [];
    if (t === 'paper' && m.authors) bits.push(m.authors);
    if (t === 'video' && m.views != null) bits.push(Core.fmtCount(m.views) + ' views');
    if (t === 'podcast' && m.duration != null) bits.push(Core.fmtDuration(m.duration));
    if (t === 'story') {
      bits.push((m.points != null ? m.points : 0) + ' pts · ' + (m.comments != null ? m.comments : 0) + ' comments' +
        (m.domain ? ' · ' + m.domain : ''));
    }

    const acts = [];
    if (t === 'paper' && m.pdf) {
      acts.push('<a class="act" href="' + esc(m.pdf) + '" target="_blank" rel="noopener noreferrer">PDF ↗</a>');
    }
    if (t === 'podcast' && m.audio) {
      acts.push('<button class="act play" type="button" data-audio="' + esc(m.audio) +
        '" data-audio-id="' + esc(it.id) + '">▶ Listen</button>');
    }
    if (t === 'story' && m.hn) {
      acts.push('<a class="act" href="' + esc(m.hn) + '" target="_blank" rel="noopener noreferrer">HN ↗</a>');
    }

    const topMeta =
      '<div class="top-meta">' +
        '<span class="type-tag t-' + esc(t) + '"><span class="tdot"></span>' + esc(TYPE_LABEL[t] || t) + '</span>' +
        '<span class="src">' + esc(it.source || '') + '</span>' +
        '<span aria-hidden="true">·</span>' +
        '<time datetime="' + esc(it.published || '') + '">' + esc(Core.relTime(it.published)) + '</time>' +
        '<button class="save ' + (isSaved ? 'on' : '') + '" type="button" data-save="' + esc(it.id) +
          '" aria-pressed="' + isSaved + '" aria-label="' + (isSaved ? 'Unsave' : 'Save') + '">' +
          bookmarkSvg(isSaved) + '</button>' +
      '</div>';

    const thumb = (t === 'video' && it.image)
      ? '<a class="thumb" href="' + esc(it.url) + '" target="_blank" rel="noopener noreferrer" data-read="' +
        esc(it.id) + '" tabindex="-1" aria-hidden="true"><img src="' + esc(it.image) +
        '" alt="" loading="lazy" referrerpolicy="no-referrer"><span class="play-badge">▶</span></a>'
      : '';

    const art = (t === 'podcast' && it.image)
      ? '<img class="art" src="' + esc(it.image) + '" alt="" loading="lazy" referrerpolicy="no-referrer">'
      : '';

    const gist = it.gist
      ? '<p class="gist"><span class="gist-mark" aria-hidden="true">✦</span>' + esc(it.gist) + '</p>'
      : '';
    const summary = it.summary
      ? '<p class="summary" title="Tap to expand">' + esc(it.summary) + '</p>'
      : '';
    const foot = (bits.length || acts.length)
      ? '<div class="card-foot"><span class="meta-text">' + esc(bits.join(' · ')) + '</span>' +
        (acts.length ? '<span class="acts">' + acts.join('') + '</span>' : '') + '</div>'
      : '';

    const metaBlock = art
      ? '<div class="pod-row">' + art + '<div class="pod-meta">' + topMeta + '</div></div>'
      : topMeta;

    return '<article class="card type-' + esc(t) + ' ' + (isRead ? 'read' : '') + '" data-id="' + esc(it.id) + '">' +
      thumb + metaBlock +
      '<h3 class="title"><a href="' + esc(it.url) + '" target="_blank" rel="noopener noreferrer" data-read="' +
        esc(it.id) + '">' + esc(it.title) + '</a></h3>' +
      gist + summary + foot +
      '</article>';
  }

  function renderTabs() {
    const c = Core.countsByType(feed ? feed.items : []);
    tabsEl.innerHTML = TYPES.map((t) =>
      '<button class="tab ' + (uiState.type === t.id ? 'active' : '') + '" type="button" data-type="' + t.id +
      '" aria-pressed="' + (uiState.type === t.id) + '">' + t.name +
      '<span class="n">' + (c[t.id] || 0) + '</span></button>'
    ).join('');
  }

  function updateSavedCount() {
    const n = feed ? feed.items.filter((i) => saved.has(i.id)).length : 0;
    savedCountEl.textContent = String(n);
    savedStar.textContent = uiState.savedOnly ? '★' : '☆';
    savedBtn.classList.toggle('on', uiState.savedOnly);
    savedBtn.setAttribute('aria-pressed', String(uiState.savedOnly));
  }

  function renderFeed() {
    if (!feed) return;
    const items = Core.filterItems(feed.items, uiState, saved);
    if (!items.length) {
      if (uiState.savedOnly && !uiState.query && uiState.type === 'all') {
        feedEl.innerHTML = emptyHtml('Nothing saved yet', 'Tap the bookmark on any card and it will wait for you here.');
      } else if (uiState.query) {
        feedEl.innerHTML = emptyHtml('Nothing matches “' + uiState.query + '”', 'Try a shorter query or clear the search box.');
      } else {
        feedEl.innerHTML = emptyHtml('Nothing passes the sieve', 'Try a different filter, or clear the search.');
      }
      return;
    }
    const groups = Core.groupByDay(items);
    feedEl.innerHTML = groups.map((g) =>
      '<section class="day" aria-label="' + esc(g.label) + '">' +
        '<h2 class="day-label"><span>' + esc(g.label) + '</span></h2>' +
        g.items.map(cardHtml).join('') +
      '</section>'
    ).join('');
  }

  // ---------- interactions ----------
  function toggleSave(id, btn) {
    const on = !saved.has(id);
    if (on) saved.add(id); else saved.delete(id);
    saveState();
    if (uiState.savedOnly) {
      renderFeed();
      updateSavedCount();
      return;
    }
    if (btn) {
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', String(on));
      btn.setAttribute('aria-label', on ? 'Unsave' : 'Save');
      btn.innerHTML = bookmarkSvg(on);
    }
    updateSavedCount();
  }

  function markRead(id, card) {
    if (!read.has(id)) { read.add(id); saveState(); }
    if (card) card.classList.add('read');
  }

  function stopAudio() {
    if (audioEl) { try { audioEl.pause(); } catch (e) { /* ignore */ } }
    audioEl = null;
    audioId = null;
  }

  function syncAudioButtons() {
    const buttons = document.querySelectorAll('[data-audio-id]');
    for (let i = 0; i < buttons.length; i++) {
      const b = buttons[i];
      const on = !!(audioId && b.dataset.audioId === audioId && audioEl && !audioEl.paused);
      b.textContent = on ? '⏸ Pause' : '▶ Listen';
      b.classList.toggle('playing', on);
    }
  }

  function togglePodcast(btn) {
    const id = btn.dataset.audioId;
    const src = btn.dataset.audio;
    if (!src) return;
    if (audioEl && audioId === id) {
      if (audioEl.paused) { audioEl.play().catch(function () {}); } else { audioEl.pause(); }
      syncAudioButtons();
      return;
    }
    stopAudio();
    try {
      audioEl = new Audio(src);
    } catch (e) {
      audioEl = null;
      return;
    }
    audioId = id;
    audioEl.addEventListener('ended', function () { stopAudio(); syncAudioButtons(); });
    audioEl.addEventListener('pause', syncAudioButtons);
    audioEl.addEventListener('play', syncAudioButtons);
    audioEl.play().catch(function () { stopAudio(); syncAudioButtons(); });
    syncAudioButtons();
  }

  // ---------- events ----------
  feedEl.addEventListener('click', function (e) {
    if (!e.target || !e.target.closest) return;
    const saveBtn = e.target.closest('[data-save]');
    if (saveBtn) {
      e.preventDefault();
      toggleSave(saveBtn.dataset.save, saveBtn);
      return;
    }
    const audioBtn = e.target.closest('[data-audio]');
    if (audioBtn) {
      e.preventDefault();
      togglePodcast(audioBtn);
      return;
    }
    const readLink = e.target.closest('[data-read]');
    if (readLink) {
      markRead(readLink.dataset.read, readLink.closest('.card'));
      return;
    }
    const sum = e.target.closest('.summary');
    if (sum) sum.classList.toggle('open');
  });

  tabsEl.addEventListener('click', function (e) {
    const b = e.target && e.target.closest ? e.target.closest('[data-type]') : null;
    if (!b) return;
    uiState.type = b.dataset.type;
    renderTabs();
    renderFeed();
  });

  searchEl.addEventListener('input', function () {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(function () {
      uiState.query = searchEl.value;
      renderFeed();
    }, 100);
  });

  savedBtn.addEventListener('click', function () {
    uiState.savedOnly = !uiState.savedOnly;
    updateSavedCount();
    renderFeed();
  });

  // ---------- boot ----------
  async function boot() {
    loadState();
    renderTabs();
    updateSavedCount();
    try {
      const res = await fetch('data/feed.json', { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (!data || !Array.isArray(data.items)) throw new Error('bad feed');
      data.items.sort(function (a, b) {
        return (Date.parse(b.published) || 0) - (Date.parse(a.published) || 0);
      });
      feed = data;
      updatedEl.textContent = 'updated ' + Core.relTime(feed.generatedAt);
      countEl.textContent = feed.items.length + ' items in the sieve';
      renderTabs();
      updateSavedCount();
      renderFeed();
    } catch (err) {
      updatedEl.textContent = 'offline';
      feedEl.innerHTML = emptyHtml('The sieve is empty',
        'Could not load data/feed.json. Refresh it with python3 scripts/fetch.py, then serve this folder over HTTP (python3 -m http.server).');
    }
  }

  boot();

  // Small debug hook for automated checks
  window.__sieve = {
    feed: function () { return feed; },
    ui: function () { return uiState; },
    saved: function () { return Array.from(saved); },
    read: function () { return Array.from(read); },
  };
})();
