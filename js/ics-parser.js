/*
 * ics-parser.js – reads iCalendar (.ics) files in the browser or in Node.
 * Built for the FH Südwestfalen VPIS and Moodle exports, but follows RFC 5545
 * for the parts those files use. No dependencies.
 *
 * All times are returned in Europe/Berlin local time as
 *   { date: 'YYYY-MM-DD', time: 'HH:MM' | null, allDay: boolean }
 */
(function (root) {
  'use strict';

  const MAX_BYTES = 2 * 1024 * 1024; // 2 MB – real exports are ~50–70 KB

  /* ---------- Errors with codes the UI can turn into clear messages ---------- */
  class IcsError extends Error {
    constructor(code, message) { super(message); this.name = 'IcsError'; this.code = code; }
  }
  const MESSAGES = {
    EMPTY: 'This file is empty.',
    TOO_LARGE: 'This file is too large for a calendar export (max. 2 MB).',
    NOT_ICS: 'This is not a calendar file. Please upload the .ics file you downloaded from VPIS or Moodle.',
    NO_EVENTS: 'This calendar file contains no events. Check that you exported the right period.',
    BROKEN: 'This calendar file seems damaged – no event could be read. Please download it again.'
  };

  /* ---------- Berlin time (EU summer-time rule, no Intl needed) ---------- */
  function lastSundayUTC(year, month /* 0-based */) {
    const d = new Date(Date.UTC(year, month + 1, 0)); // last day of month
    return d.getUTCDate() - d.getUTCDay();
  }
  // Summer time (UTC+2) runs from last Sunday of March 01:00 UTC to last Sunday of October 01:00 UTC.
  function berlinOffsetMinutes(utcMs) {
    const y = new Date(utcMs).getUTCFullYear();
    const start = Date.UTC(y, 2, lastSundayUTC(y, 2), 1);
    const end = Date.UTC(y, 9, lastSundayUTC(y, 9), 1);
    return utcMs >= start && utcMs < end ? 120 : 60;
  }
  function pad(n) { return String(n).padStart(2, '0'); }
  function fromUtcMsToBerlin(utcMs) {
    const d = new Date(utcMs + berlinOffsetMinutes(utcMs) * 60000);
    return {
      date: d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()),
      time: pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()),
      allDay: false
    };
  }

  /* ---------- Text helpers ---------- */
  // RFC 5545 §3.1: a line starting with a space or tab continues the previous one.
  function unfold(text) {
    const raw = text.replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    for (const line of raw) {
      if ((line.startsWith(' ') || line.startsWith('\t')) && out.length) out[out.length - 1] += line.slice(1);
      else if (line.trim() !== '') out.push(line);
    }
    return out;
  }
  // RFC 5545 §3.3.11 escapes, plus HTML entities that Moodle leaves in titles ("Tech &amp; AI").
  function unescapeText(v) {
    return v
      .replace(/\\([\\;,nN])/g, (m, c) => (c === 'n' || c === 'N' ? '\n' : c))
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'");
  }
  // "DTSTART;VALUE=DATE-TIME;TZID=Europe/Berlin:20261005T140000"
  function parseLine(line) {
    let inQuote = false, colon = -1;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') inQuote = !inQuote;
      else if (c === ':' && !inQuote) { colon = i; break; }
    }
    if (colon < 0) return null;
    const head = line.slice(0, colon).split(';');
    const params = {};
    for (const p of head.slice(1)) {
      const eq = p.indexOf('=');
      if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '');
    }
    return { name: head[0].toUpperCase(), params, value: line.slice(colon + 1) };
  }

  /* ---------- Date/time values ---------- */
  function parseDateTime(prop, warnings) {
    if (!prop) return null;
    const v = prop.value.trim();
    let m = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
    if (m || prop.params.VALUE === 'DATE') {
      m = m || /^(\d{4})(\d{2})(\d{2})/.exec(v);
      if (!m) return null;
      return { date: `${m[1]}-${m[2]}-${m[3]}`, time: null, allDay: true };
    }
    m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(v);
    if (!m) return null;
    const [, y, mo, d, h, mi, , z] = m;
    if (z === 'Z') return fromUtcMsToBerlin(Date.UTC(+y, +mo - 1, +d, +h, +mi));
    const tz = prop.params.TZID;
    if (tz && tz !== 'Europe/Berlin' && warnings) warnings.push(`Time zone ${tz} is read as Berlin time.`);
    return { date: `${y}-${mo}-${d}`, time: `${h}:${mi}`, allDay: false }; // Berlin or floating local time
  }
  // "P1D", "PT1H30M", "P1DT2H"
  function addDuration(start, dur) {
    const m = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(dur || '');
    if (!m) return null;
    const mins = (+(m[1] || 0) * 7 + +(m[2] || 0)) * 1440 + +(m[3] || 0) * 60 + +(m[4] || 0);
    const [y, mo, d] = start.date.split('-').map(Number);
    const [h, mi] = (start.time || '00:00').split(':').map(Number);
    const t = new Date(Date.UTC(y, mo - 1, d, h, mi) + mins * 60000);
    return {
      date: t.getUTCFullYear() + '-' + pad(t.getUTCMonth() + 1) + '-' + pad(t.getUTCDate()),
      time: start.allDay ? null : pad(t.getUTCHours()) + ':' + pad(t.getUTCMinutes()),
      allDay: start.allDay
    };
  }

  /* ---------- Main entry ---------- */
  function parseIcs(text) {
    if (typeof text !== 'string') throw new IcsError('NOT_ICS', MESSAGES.NOT_ICS);
    if (text.length > MAX_BYTES) throw new IcsError('TOO_LARGE', MESSAGES.TOO_LARGE);
    const clean = text.replace(/^﻿/, '');
    if (clean.trim() === '') throw new IcsError('EMPTY', MESSAGES.EMPTY);
    if (!/^BEGIN:VCALENDAR/i.test(clean.trimStart())) throw new IcsError('NOT_ICS', MESSAGES.NOT_ICS);

    const lines = unfold(clean);
    const calendar = { prodId: '', version: '', name: '' };
    const events = [];
    const warnings = [];
    let skipped = 0, cur = null, depth = 0, sawEnd = false, sawEvent = false;

    for (const line of lines) {
      const p = parseLine(line);
      if (!p) continue;
      if (p.name === 'BEGIN') {
        depth++;
        if (p.value.toUpperCase() === 'VEVENT') { cur = { props: [] }; sawEvent = true; }
        continue;
      }
      if (p.name === 'END') {
        depth--;
        const what = p.value.toUpperCase();
        if (what === 'VEVENT' && cur) { finishEvent(cur); cur = null; }
        if (what === 'VCALENDAR') sawEnd = true;
        continue;
      }
      if (cur) cur.props.push(p);
      else if (depth === 1) {
        if (p.name === 'PRODID') calendar.prodId = p.value;
        else if (p.name === 'VERSION') calendar.version = p.value;
        else if (p.name === 'X-WR-CALNAME') calendar.name = unescapeText(p.value);
      }
    }
    if (cur) { skipped++; warnings.push('The file ends in the middle of an event – the last event was skipped.'); }
    if (!sawEnd) warnings.push('The file seems cut off (no END:VCALENDAR). Some events may be missing.');

    function finishEvent(ev) {
      const get = n => ev.props.find(x => x.name === n);
      const all = n => ev.props.filter(x => x.name === n);
      const text = n => (get(n) ? unescapeText(get(n).value).trim() : '');
      const start = parseDateTime(get('DTSTART'), warnings);
      if (!start) { skipped++; return; }
      let end = parseDateTime(get('DTEND'), warnings);
      if (!end && get('DURATION')) end = addDuration(start, get('DURATION').value.trim());
      if (!end) end = start.allDay ? addDuration(start, 'P1D') : Object.assign({}, start);
      const lm = get('LAST-MODIFIED') ? parseDateTime(get('LAST-MODIFIED')) : null;
      events.push({
        uid: text('UID'),
        summary: text('SUMMARY'),
        description: text('DESCRIPTION'),
        location: text('LOCATION'),
        categories: all('CATEGORIES').map(c => unescapeText(c.value).trim()).filter(Boolean),
        attach: all('ATTACH').map(a => a.value.trim()),
        start, end,
        lastModified: lm
      });
    }

    if (!events.length) {
      if (sawEvent) throw new IcsError('BROKEN', MESSAGES.BROKEN);
      throw new IcsError('NO_EVENTS', MESSAGES.NO_EVENTS);
    }
    if (skipped) warnings.unshift(`${skipped} event${skipped > 1 ? 's' : ''} could not be read and ${skipped > 1 ? 'were' : 'was'} skipped.`);
    return { calendar, events, warnings: [...new Set(warnings)], skipped };
  }

  const api = { parseIcs, IcsError, MESSAGES, MAX_BYTES, _internal: { unfold, unescapeText, parseLine, parseDateTime, addDuration, berlinOffsetMinutes } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.IcsParser = api;
})(typeof window !== 'undefined' ? window : globalThis);
