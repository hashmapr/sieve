/*
 * app.js — Sieve reader + listen integration.
 * Fetches data/feed.json, renders a filterable, saveable, phone-first reading
 * list with day grouping, and wires the SievePlayer (briefing + podcasts) into
 * a mini player and a listen sheet.
 */
(function () {
  'use strict';

  const Core = window.SieveCore;
  const P = window.SievePlayer;
  const esc = Core.esc;
  const STORE_KEY = 'sieve:v1';

  const TYPES = [
    { id: 'all', name: 'All' },
    { id: 'top', name: 'Top' },
    { id: 'news', name: 'News' },
    { id: 'paper', name: 'Papers' },
    { id: 'video', name: 'Videos' },
    { id: 'podcast', name: 'Podcasts' },
    { id: 'story', name: 'Stories' },
  ];
  const TYPE_LABEL = { paper: 'PAPER', video: 'VIDEO', podcast: 'PODCAST', story: 'STORY', news: 'NEWS' };

  const $ = (sel, el) => (el || document).querySelector(sel);
  const feedEl = $('#feed');
  const tabsEl = $('#tabs');
  const searchEl = $('#searchInput');
  const savedBtn = $('#savedBtn');
  const savedStar = $('#savedStar');
  const savedCountEl = $('#savedCount');
  const updatedEl = $('#updated');
  const countEl = $('#itemCount');
  const briefBtn = $('#briefBtn');

  const mini = $('#miniPlayer');
  const miniKicker = $('#miniKicker');
  const miniTitle = $('#miniTitle');
  const miniToggle = $('#miniToggle');
  const miniInfo = $('#miniInfo');
  const miniNext = $('#miniNext');
  const miniClose = $('#miniClose');

  const sheet = $('#sheet');
  const sheetHeading = $('#sheetHeading');
  const sheetNow = $('#sheetNow');
  const sheetQueue = $('#sheetQueue');
  const sheetNote = $('#sheetNote');
  const sheetClose = $('#sheetClose');
  const ctlPrev = $('#ctlPrev');
  const ctlToggle = $('#ctlToggle');
  const ctlNext = $('#ctlNext');
  const speeds = $('#speeds');

  const reader = $('#reader');
  const readerKicker = $('#readerKicker');
  const readerTitle = $('#readerTitle');
  const readerMeta = $('#readerMeta');
  const readerBody = $('#readerBody');
  const readerActions = $('#readerActions');
  const readerClose = $('#readerClose');

  let feed = null;
  const uiState = { type: 'all', query: '', savedOnly: false };
  let saved = new Set();
  let read = new Set();
  let searchTimer = 0;
  let sheetOpen = false;
  let readerOpen = false;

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

  // ---------- rendering: feed ----------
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
    if (t === 'news') {
      bits.push((m.outlet || it.source || '') + (m.domain ? ' · ' + m.domain : ''));
    }

    const acts = [];
    if (t === 'podcast' && m.audio) {
      acts.push('<button class="act play" type="button" data-podcast="' + esc(it.id) + '">▶ Listen</button>');
    } else {
      acts.push('<button class="act" type="button" data-brief="' + esc(it.id) + '">▶ Read</button>');
    }
    if (t === 'paper' && m.pdf) {
      acts.push('<a class="act" href="' + esc(m.pdf) + '" target="_blank" rel="noopener noreferrer">PDF ↗</a>');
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
      ? '<a class="thumb" href="' + esc(it.url) + '" target="_blank" rel="noopener noreferrer" data-open="' +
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
      '<h3 class="title"><a href="' + esc(it.url) + '" target="_blank" rel="noopener noreferrer" data-open="' +
        esc(it.id) + '" data-read="' + esc(it.id) + '">' + esc(it.title) + '</a></h3>' +
      gist + summary + foot +
      '</article>';
  }

  function renderTabs() {
    const c = Core.countsByType(feed ? feed.items : []);
    const counts = Object.assign({}, c, { top: feed && Array.isArray(feed.clusters) ? feed.clusters.length : 0 });
    tabsEl.innerHTML = TYPES.map((t) =>
      '<button class="tab ' + (uiState.type === t.id ? 'active' : '') + '" type="button" data-type="' + t.id +
      '" aria-pressed="' + (uiState.type === t.id) + '">' + t.name +
      '<span class="n">' + (counts[t.id] || 0) + '</span></button>'
    ).join('');
  }

  function updateSavedCount() {
    const n = feed ? feed.items.filter((i) => saved.has(i.id)).length : 0;
    savedCountEl.textContent = String(n);
    savedStar.textContent = uiState.savedOnly ? '★' : '☆';
    savedBtn.classList.toggle('on', uiState.savedOnly);
    savedBtn.setAttribute('aria-pressed', String(uiState.savedOnly));
  }

  function currentList() {
    if (!feed) return [];
    if (uiState.type === 'top') {
      return Core.filterClusters(feed.clusters || [], uiState, saved).map(function (c) {
        return {
          id: c.id,
          type: 'news',
          source: 'Top story · ' + ((c.sources || []).length) + ' outlets',
          title: c.title,
          url: (c.sources && c.sources[0] && c.sources[0].url) || '',
          published: c.published,
          summary: c.summary || '',
          gist: c.gist || '',
        };
      });
    }
    return Core.filterItems(feed.items, uiState, saved);
  }
  function itemById(id) {
    if (!feed) return null;
    for (let i = 0; i < feed.items.length; i++) if (feed.items[i].id === id) return feed.items[i];
    return null;
  }

  function renderFeed() {
    if (!feed) return;
    if (uiState.type === 'top') { renderClusters(); return; }
    const items = currentList();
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

  // ---------- Particle-style "Top" view: clustered multi-outlet stories ----------
  function filteredClusters() {
    return feed && Array.isArray(feed.clusters) ? Core.filterClusters(feed.clusters, uiState, saved) : [];
  }

  function clusterCardHtml(c) {
    const srcs = c.sources || [];
    const outlets = [];
    srcs.forEach(function (s) {
      const o = s.outlet || s.source || '';
      if (o && outlets.indexOf(o) === -1) outlets.push(o);
    });
    const chips = outlets.slice(0, 4).map(function (n) { return '<span class="src-chip">' + esc(n) + '</span>'; }).join('') +
      (outlets.length > 4 ? '<span class="src-chip more">+' + (outlets.length - 4) + '</span>' : '');
    const isSaved = saved.has(c.lead);
    const gist = c.gist ? '<p class="gist"><span class="gist-mark" aria-hidden="true">✦</span>' + esc(c.gist) + '</p>' : '';
    const summary = c.summary ? '<p class="summary">' + esc(c.summary) + '</p>' : '';

    return '<article class="card cluster" data-cluster-open="' + esc(c.id) + '">' +
      '<div class="top-meta">' +
        '<span class="type-tag t-top"><span class="tdot"></span>TOP STORY</span>' +
        '<span class="src">' + outlets.length + ' outlets</span>' +
        '<span aria-hidden="true">·</span>' +
        '<time datetime="' + esc(c.published || '') + '">' + esc(Core.relTime(c.published)) + '</time>' +
        '<button class="save ' + (isSaved ? 'on' : '') + '" type="button" data-save="' + esc(c.lead) +
          '" aria-pressed="' + isSaved + '" aria-label="' + (isSaved ? 'Unsave' : 'Save') + '">' +
          bookmarkSvg(isSaved) + '</button>' +
      '</div>' +
      '<h3 class="title"><span class="title-btn">' + esc(c.title) + '</span></h3>' +
      gist + summary +
      '<div class="cluster-sources">' + chips + '</div>' +
      '</article>';
  }

  function renderClusters() {
    const list = filteredClusters();
    if (!list.length) {
      if (feed && !(feed.clusters || []).length) {
        feedEl.innerHTML = emptyHtml('No top stories right now',
          'Sieve clusters the same event across outlets. When two or more outlets cover a story, it shows up here.');
      } else if (uiState.savedOnly) {
        feedEl.innerHTML = emptyHtml('Nothing saved yet', 'Tap the bookmark on any card and it will wait for you here.');
      } else {
        feedEl.innerHTML = emptyHtml('Nothing matches “' + uiState.query + '”', 'Try a shorter query or clear the search box.');
      }
      return;
    }
    feedEl.innerHTML = '<section class="day" aria-label="Top stories">' +
      '<h2 class="day-label"><span>Top stories · same event, multiple outlets</span></h2>' +
      list.map(clusterCardHtml).join('') +
      '</section>';
  }

  // ---------- interactions: feed ----------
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

  // ---------- listening: mini player + sheet ----------
  function setPlayIcon(btn, isPlaying) {
    btn.textContent = isPlaying ? '⏸' : '▶';
    btn.setAttribute('aria-label', isPlaying ? 'Pause' : 'Play');
  }

  function renderSpeeds(rate) {
    const bs = speeds.querySelectorAll('.speed');
    for (let i = 0; i < bs.length; i++) {
      bs[i].classList.toggle('active', Math.abs(Number(bs[i].dataset.rate) - Number(rate)) < 0.01);
    }
  }

  function qRowHtml(it, i, active, icon) {
    return '<button class="q-row ' + (active ? 'active' : '') + '" type="button" data-jump="' + i + '">' +
      '<span class="q-idx">' + String(i + 1).padStart(2, '0') + '</span>' +
      '<span class="q-body"><span class="q-title">' + esc(it.title || '') + '</span>' +
      '<span class="q-src">' + esc(TYPE_LABEL[it.type] || it.type) + ' · ' + esc(it.source || '') + '</span></span>' +
      '<span class="q-playicon" aria-hidden="true">' + (icon || '') + '</span>' +
      '</button>';
  }

  function renderSheetIdle() {
    const items = currentList();
    const st = P.state();
    sheetHeading.textContent = 'Listen to the feed';
    sheetNow.textContent = items.length
      ? 'Tap play and Sieve reads the ' + items.length + ' items on screen — source, title, then the gist or summary. Podcasts play their own audio.'
      : 'Nothing to read yet — clear your filters first.';
    setPlayIcon(ctlToggle, false);
    renderSpeeds(st.rate);
    sheetQueue.innerHTML = items.map(function (it, i) { return qRowHtml(it, i, false, ''); }).join('');
    sheetNote.textContent = P.supported
      ? 'Read aloud with your device’s built-in voice. Speed applies to briefings.'
      : 'This browser has no speech voice (speechSynthesis). Try Safari on iPhone or Chrome on desktop.';
  }

  function renderSheet(st) {
    const item = st.item;
    if (!item) { renderSheetIdle(); return; }
    sheetHeading.textContent = st.mode === 'podcast' ? 'Episode' : 'Now reading';
    sheetNow.textContent = st.mode === 'podcast'
      ? (item.source || 'Podcast') + ' — ' + item.title
      : item.title;
    setPlayIcon(ctlToggle, st.playing);
    renderSpeeds(st.rate);
    if (st.mode === 'tts') {
      sheetQueue.innerHTML = st.queue.map(function (it, i) {
        return qRowHtml(it, i, i === st.index, i === st.index ? (st.playing ? '♪' : '⏸') : '');
      }).join('');
    } else {
      sheetQueue.innerHTML = qRowHtml(item, 0, true, st.playing ? '♪' : '⏸');
    }
    sheetNote.textContent = st.mode === 'podcast'
      ? 'Episode audio plays through your phone; lock-screen controls appear where supported.'
      : 'Read aloud with your device’s built-in voice. Speed applies to briefings.';
    const activeRow = sheetQueue.querySelector('.q-row.active');
    if (activeRow && activeRow.scrollIntoView) {
      try { activeRow.scrollIntoView({ block: 'nearest' }); } catch (e) { /* ignore */ }
    }
  }

  function openSheet() {
    sheetOpen = true;
    sheet.hidden = false;
    document.body.classList.add('sheet-on');
    const st = P.state();
    if (st.mode && st.item) renderSheet(st); else renderSheetIdle();
  }
  function closeSheet() {
    sheetOpen = false;
    sheet.hidden = true;
    if (!readerOpen) document.body.classList.remove('sheet-on');
  }

  // ---------- in-app reader (stays inside Sieve) ----------
  function extLink(href, label) {
    return '<a class="btn-reader ghost" href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' + esc(label) + '</a>';
  }

  function videoIdOf(it) {
    const id = String(it.id || '');
    if (id.indexOf('video:') === 0) return id.slice(6);
    const m = /[?&]v=([\w-]{11})/.exec(it.url || '');
    return m ? m[1] : null;
  }

  function parasHtml(text) {
    const paras = Core.paragraphs(text || '');
    if (!paras.length) return '';
    return paras.map(function (p) { return '<p>' + esc(p) + '</p>'; }).join('');
  }

  function openReader(it) {
    if (!it) return;
    // mark read on the card without leaving the page
    markRead(it.id, null);
    const card = document.querySelector('.card[data-id="' + it.id + '"]');
    if (card) card.classList.add('read');

    const m = it.meta || {};
    const bits = [];
    if (it.type === 'paper' && m.authors) bits.push(m.authors);
    if (it.type === 'video' && m.views != null) bits.push(Core.fmtCount(m.views) + ' views');
    if (it.type === 'podcast' && m.duration != null) bits.push(Core.fmtDuration(m.duration));
    if (it.type === 'story') bits.push((m.points != null ? m.points : 0) + ' pts · ' + (m.comments != null ? m.comments : 0) + ' comments');
    bits.push(Core.relTime(it.published));

    readerKicker.textContent = (TYPE_LABEL[it.type] || it.type) + ' · ' + (it.source || '');
    readerTitle.textContent = it.title || '';
    readerMeta.textContent = bits.join(' · ');
    readerBody.className = 'reader-body';
    readerBody.innerHTML = '';
    readerActions.innerHTML = '';

    if (it.type === 'video') {
      const vid = videoIdOf(it);
      if (vid) {
        readerBody.classList.add('video-wrap');
        readerBody.innerHTML = '<iframe class="reader-frame" src="https://www.youtube-nocookie.com/embed/' +
          encodeURIComponent(vid) + '?autoplay=1&playsinline=1&rel=0" title="' + esc(it.title) +
          '" allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen></iframe>';
      } else {
        readerBody.innerHTML = '<p class="reader-note">' + esc(it.summary || 'No preview available for this video.') + '</p>';
      }
      readerActions.innerHTML = extLink(it.url, 'Open on YouTube ↗');
    } else if (it.type === 'story' || it.type === 'news') {
      const html = parasHtml(it.content);
      if (html) {
        readerBody.innerHTML = html + (m.truncated ? '<p class="reader-more">…truncated — the rest is at the original.</p>' : '');
      } else {
        readerBody.innerHTML = '<p class="reader-note">Sieve could not pull the text of this page.</p>' + parasHtml(it.summary);
      }
      let acts = '';
      if (it.type === 'story') {
        if (m.hn && it.url !== m.hn) acts += extLink(it.url, 'Open original ↗');
        if (m.hn) acts += extLink(m.hn, 'HN discussion ↗');
      } else if (it.url) {
        acts += extLink(it.url, 'Open article ↗');
      }
      readerActions.innerHTML = acts;
    } else if (it.type === 'podcast') {
      const html = parasHtml(it.summary);
      readerBody.innerHTML = html || '<p class="reader-note">No show notes in the feed.</p>';
      let acts = '';
      if (m.audio) acts += '<button class="btn-reader primary" type="button" data-reader-listen="' + esc(it.id) + '">▶ Listen</button>';
      if (it.url) acts += extLink(it.url, 'Episode page ↗');
      readerActions.innerHTML = acts;
    } else {
      const html = parasHtml(it.summary);
      readerBody.innerHTML = html || '<p class="reader-note">No abstract available.</p>';
      let acts = '';
      if (m.pdf) acts += extLink(m.pdf, 'PDF ↗');
      if (it.url) acts += extLink(it.url, 'arXiv page ↗');
      readerActions.innerHTML = acts;
    }

    reader.hidden = false;
    readerOpen = true;
    document.body.classList.add('sheet-on');
    readerBody.scrollTop = 0;
  }

  function closeReader() {
    if (!readerOpen) return;
    readerOpen = false;
    reader.hidden = true;
    const frame = readerBody.querySelector('iframe');
    if (frame) frame.src = 'about:blank';
    readerBody.innerHTML = '';
    if (!sheetOpen) document.body.classList.remove('sheet-on');
  }

  // Cluster reader: synthesized brief + lead article + full coverage list
  function openCluster(c) {
    if (!c) return;
    const lead = itemById(c.lead) || {};
    if (lead.id) {
      markRead(lead.id, null);
      const card = document.querySelector('.card[data-id="' + lead.id + '"]');
      if (card) card.classList.add('read');
    }
    const srcs = c.sources || [];
    const outlets = [];
    srcs.forEach(function (s) {
      const o = s.outlet || s.source || '';
      if (o && outlets.indexOf(o) === -1) outlets.push(o);
    });

    readerKicker.textContent = 'TOP STORY · ' + outlets.length + ' OUTLETS';
    readerTitle.textContent = c.title || '';
    readerMeta.textContent = outlets.join(' · ') + ' · ' + Core.relTime(c.published);
    readerBody.className = 'reader-body';
    readerActions.innerHTML = '';

    let html = '';
    if (c.gist) {
      html += '<div class="cluster-synthesis"><span class="gist-mark" aria-hidden="true">✦</span>' + esc(c.gist) + '</div>';
    } else if (c.summary) {
      html += '<div class="cluster-synthesis">' + esc(c.summary) + '</div>';
    }
    const leadName = lead.outlet || lead.source || 'the lead article';
    if (lead.content) {
      html += '<p class="reader-note">From ' + esc(leadName) + ':</p>' + parasHtml(lead.content);
    } else if (lead.summary) {
      html += '<p class="reader-note">From ' + esc(leadName) + ':</p>' + parasHtml(lead.summary);
    }
    if (srcs.length) {
      html += '<div class="cluster-list"><div class="cluster-list-head">COVERAGE · ' + srcs.length + ' OUTLETS</div>' +
        srcs.map(function (s) {
          return '<a class="cluster-row" href="' + esc(s.url || '#') + '" target="_blank" rel="noopener noreferrer">' +
            '<span class="cluster-outlet">' + esc((s.outlet || s.source || '').toUpperCase()) + '</span>' +
            '<span class="cluster-rtitle">' + esc(s.title || '') + '</span></a>';
        }).join('') + '</div>';
    }
    readerBody.innerHTML = html;

    let acts = '';
    if (lead.url) acts += extLink(lead.url, 'Open lead article ↗');
    if (lead.meta && lead.meta.hn) acts += extLink(lead.meta.hn, 'HN discussion ↗');
    readerActions.innerHTML = acts;

    reader.hidden = false;
    readerOpen = true;
    document.body.classList.add('sheet-on');
    readerBody.scrollTop = 0;
  }

  readerClose.addEventListener('click', closeReader);
  reader.addEventListener('click', function (e) { if (e.target === reader) closeReader(); });
  readerActions.addEventListener('click', function (e) {
    const b = e.target && e.target.closest ? e.target.closest('[data-reader-listen]') : null;
    if (!b) return;
    const it = itemById(b.dataset.readerListen);
    if (it) {
      closeReader();
      P.playPodcast(it);
    }
  });

  function renderPlayer(st) {
    const active = !!(st.mode && st.item);
    if (!active) {
      mini.hidden = true;
      document.body.classList.remove('mini-on');
      if (sheetOpen) closeSheet();
      return;
    }
    mini.hidden = false;
    document.body.classList.add('mini-on');
    miniKicker.textContent = st.mode === 'podcast'
      ? ('PODCAST · ' + (st.item.source || '').toUpperCase())
      : ('SIEVE BRIEFING · ' + (st.index + 1) + ' OF ' + st.total);
    miniTitle.textContent = st.item.title || '';
    setPlayIcon(miniToggle, st.playing);
    miniNext.hidden = st.mode !== 'tts';
    if (sheetOpen) renderSheet(st);
  }

  P.on(function (st) { renderPlayer(st); });

  // Player controls
  briefBtn.addEventListener('click', function () {
    if (P.state().mode === 'tts') { openSheet(); return; }
    const list = currentList();
    if (list.length && P.supported) {
      P.playBriefing(list, 0);
      openSheet();
    } else {
      openSheet();
    }
  });

  miniToggle.addEventListener('click', function () { P.toggle(); });
  miniInfo.addEventListener('click', function () { openSheet(); });
  miniNext.addEventListener('click', function () { P.next(); });
  miniClose.addEventListener('click', function () { P.stop(); });

  ctlToggle.addEventListener('click', function () {
    const st = P.state();
    if (!st.mode) {
      const list = currentList();
      if (list.length && P.supported) { P.playBriefing(list, 0); return; }
      renderSheetIdle();
      return;
    }
    P.toggle();
  });
  ctlPrev.addEventListener('click', function () { P.prev(); });
  ctlNext.addEventListener('click', function () {
    if (P.state().mode === 'tts') P.next(); else P.stop();
  });
  sheetClose.addEventListener('click', closeSheet);
  sheet.addEventListener('click', function (e) { if (e.target === sheet) closeSheet(); });

  sheetQueue.addEventListener('click', function (e) {
    const row = e.target && e.target.closest ? e.target.closest('[data-jump]') : null;
    if (!row) return;
    const i = Number(row.dataset.jump);
    const st = P.state();
    if (st.mode === 'tts') {
      P.jump(i);
    } else if (!st.mode) {
      const list = currentList();
      if (list.length && P.supported) P.playBriefing(list, i);
    }
  });

  speeds.addEventListener('click', function (e) {
    const b = e.target && e.target.closest ? e.target.closest('.speed') : null;
    if (!b) return;
    P.setRate(Number(b.dataset.rate));
  });

  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (readerOpen) closeReader();
    else if (sheetOpen) closeSheet();
  });

  // ---------- feed events ----------
  feedEl.addEventListener('click', function (e) {
    if (!e.target || !e.target.closest) return;
    const openEl = e.target.closest('[data-open]');
    if (openEl) {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // let modified clicks go external
      e.preventDefault();
      const it = itemById(openEl.dataset.open);
      if (it) openReader(it);
      return;
    }
    const saveBtn = e.target.closest('[data-save]');
    if (saveBtn) {
      e.preventDefault();
      toggleSave(saveBtn.dataset.save, saveBtn);
      return;
    }
    const podBtn = e.target.closest('[data-podcast]');
    if (podBtn) {
      e.preventDefault();
      const it = itemById(podBtn.dataset.podcast);
      if (it) P.playPodcast(it);
      return;
    }
    const briefAt = e.target.closest('[data-brief]');
    if (briefAt) {
      e.preventDefault();
      const list = currentList();
      let i = 0;
      for (let k = 0; k < list.length; k++) if (list[k].id === briefAt.dataset.brief) { i = k; break; }
      if (list.length) P.playBriefing(list, i);
      return;
    }
    const clusterEl = e.target.closest('[data-cluster-open]');
    if (clusterEl) {
      const cid = clusterEl.dataset.clusterOpen;
      const list = (feed && feed.clusters) || [];
      for (let k = 0; k < list.length; k++) if (list[k].id === cid) { openCluster(list[k]); return; }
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
    if (sheetOpen && !P.state().mode) renderSheetIdle();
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
      if (location.hash === '#listen') openSheet();
    } catch (err) {
      updatedEl.textContent = 'offline';
      feedEl.innerHTML = emptyHtml('The sieve is empty',
        'Could not load data/feed.json. Refresh it with python3 scripts/fetch.py, then serve this folder over HTTP (python3 -m http.server).');
    }
  }

  window.addEventListener('hashchange', function () {
    if (location.hash === '#listen') openSheet();
  });

  boot();

  // Small debug hook for automated checks
  window.__sieve = {
    feed: function () { return feed; },
    ui: function () { return uiState; },
    saved: function () { return Array.from(saved); },
    read: function () { return Array.from(read); },
    player: function () { return P.state(); },
    sheetOpen: function () { return sheetOpen; },
    openSheet: openSheet,
    closeSheet: closeSheet,
    readerOpen: function () { return readerOpen; },
    openReader: openReader,
    closeReader: closeReader,
    openCluster: openCluster,
  };
})();
