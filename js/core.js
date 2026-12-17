/*
 * core.js — pure helpers for Sieve (no DOM). Loaded by the app and by tests.html.
 */
(function (root) {
  'use strict';

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));

  function toDate(v) {
    if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
    const d = new Date(v);
    return isNaN(d.getTime()) ? null : d;
  }
  function keyOfDate(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function numOfDate(d) {
    return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
  }

  function dayKey(v) {
    const d = toDate(v);
    return d ? keyOfDate(d) : 'unknown';
  }

  function dayLabel(v, now) {
    const d = toDate(v);
    if (!d) return 'Undated';
    const n = toDate(now == null ? Date.now() : now) || new Date();
    const dn = numOfDate(d), nn = numOfDate(n);
    if (dn === nn) return 'Today';
    if (dn === nn - 1) return 'Yesterday';
    const sameYear = d.getFullYear() === n.getFullYear();
    const base = d.toLocaleDateString('en-US', sameYear
      ? { month: 'short', day: 'numeric' }
      : { month: 'short', day: 'numeric', year: 'numeric' });
    const diff = nn - dn;
    if (diff > 1 && diff < 7) return d.toLocaleDateString('en-US', { weekday: 'long' }) + ' · ' + base;
    return base;
  }

  function relTime(v, now) {
    const d = toDate(v);
    if (!d) return '';
    const n = toDate(now == null ? Date.now() : now) || new Date();
    const s = Math.max(0, Math.floor((n.getTime() - d.getTime()) / 1000));
    if (s < 60) return 'just now';
    const m = Math.floor(s / 60);
    if (m < 60) return m + 'm ago';
    const h = Math.floor(m / 60);
    if (h < 24) return h + 'h ago';
    const days = Math.floor(h / 24);
    if (days < 7) return days + 'd ago';
    return d.toLocaleDateString('en-US', d.getFullYear() === n.getFullYear()
      ? { month: 'short', day: 'numeric' }
      : { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function fmtDuration(sec) {
    sec = Math.max(0, Math.round(Number(sec) || 0));
    if (sec < 60) return sec + 's';
    const m = Math.round(sec / 60);
    if (m < 60) return m + 'm';
    const h = Math.floor(m / 60), mm = m % 60;
    return mm ? h + 'h ' + mm + 'm' : h + 'h';
  }

  function fmtCount(n) {
    n = Number(n) || 0;
    if (n < 1000) return String(n);
    if (n < 1e6) return (n / 1e3).toFixed(1) + 'K';
    return (n / 1e6).toFixed(1) + 'M';
  }

  function filterItems(items, ui, savedSet) {
    const q = ((ui && ui.query) || '').trim().toLowerCase();
    const type = (ui && ui.type) || 'all';
    const savedOnly = !!(ui && ui.savedOnly);
    return (items || []).filter((it) => {
      if (type !== 'all' && it.type !== type) return false;
      if (savedOnly && !(savedSet && savedSet.has(it.id))) return false;
      if (q) {
        const hay = [it.title, it.summary, it.source, it.gist || '', (it.meta && it.meta.authors) || '']
          .join(' ').toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
  }

  function groupByDay(items, now) {
    const map = new Map();
    for (const it of items || []) {
      const k = dayKey(it.published);
      if (!map.has(k)) map.set(k, { key: k, label: dayLabel(it.published, now), items: [] });
      map.get(k).items.push(it);
    }
    return Array.from(map.values());
  }

  function countsByType(items) {
    const c = { all: 0, paper: 0, video: 0, podcast: 0, story: 0 };
    for (const it of items || []) {
      c.all++;
      if (c[it.type] !== undefined) c[it.type]++;
    }
    return c;
  }

  root.SieveCore = { esc, dayKey, dayLabel, relTime, fmtDuration, fmtCount, filterItems, groupByDay, countsByType };
})(typeof window !== 'undefined' ? window : globalThis);
