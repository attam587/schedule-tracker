/*
 * calendar-model.js – turns parsed .ics events (from ics-parser.js) into app data:
 * which file it is, which course, what kind of event.
 * Every event ends up in exactly one bucket, so nothing is lost silently.
 */
(function (root) {
  'use strict';

  /* ---------- 1. Which file is it? ---------- */
  // Decided by the file content (PRODID / UIDs), never by the file name.
  function detectSource(parsed) {
    const prod = (parsed.calendar.prodId || '').toLowerCase();
    if (prod.includes('vpis')) return 'vpis';
    if (prod.includes('moodle')) return 'moodle';
    const uids = parsed.events.map(e => e.uid);
    if (uids.some(u => /^WS\d{4}#/.test(u))) return 'vpis';
    if (uids.some(u => /@elearning\.fh-swf\.de$/.test(u))) return 'moodle';
    return 'unknown';
  }

  /* ---------- helpers ---------- */
  const minutes = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  const durationMin = e => (e.start.allDay || e.end.allDay) ? null
    : (Date.UTC(...e.end.date.split('-').map((v, i) => i === 1 ? v - 1 : +v)) - Date.UTC(...e.start.date.split('-').map((v, i) => i === 1 ? v - 1 : +v))) / 60000
      + minutes(e.end.time) - minutes(e.start.time);
  const squash = s => s.replace(/\s+/g, ' ').trim();

  /* ---------- 2a. Semester ---------- */
  // Semester ids: "WS2026" = winter 2026/27 (Oct–Mar), "SS2027" = summer 2027 (Apr–Sep).
  function semesterFromDate(date) {
    const y = +date.slice(0, 4), m = +date.slice(5, 7);
    if (m >= 10) return 'WS' + y;
    if (m <= 3) return 'WS' + (y - 1);
    return 'SS' + y;
  }
  // "WiSe26/27", "WS26/27", "WS2026", "SoSe27", "SS27", "SS2027" → id
  function semesterFromTag(tag) {
    const m = /\b(WiSe|WS|SoSe|SS)\s?(\d{2}|\d{4})(?:\/\d{2,4})?\b/i.exec(tag || '');
    if (!m) return null;
    const winter = /^(wise|ws)$/i.test(m[1]);
    const y = m[2].length === 2 ? 2000 + +m[2] : +m[2];
    return (winter ? 'WS' : 'SS') + y;
  }
  function semesterLabel(id) {
    if (!id) return 'Unknown semester';
    const y = +id.slice(2);
    return id.startsWith('WS') ? `Winter semester ${y}/${String(y + 1).slice(2)}` : `Summer semester ${y}`;
  }
  function shortSemester(id) { const y = +id.slice(2); return id.startsWith('WS') ? `WiSe ${y}/${String(y + 1).slice(2)}` : `SoSe ${y}`; }
  function nextSemester(id) { const y = +id.slice(2); return id.startsWith('WS') ? 'SS' + (y + 1) : 'WS' + y; }
  function compareSemesters(a, b) { const k = id => +id.slice(2) * 2 + (id.startsWith('WS') ? 1 : 0); return k(a) - k(b); }
  // Most common semester of a list of dates (fallback when the file has no semester tag)
  function semesterByDates(dates) {
    const n = {};
    for (const d of dates) { const s = semesterFromDate(d); n[s] = (n[s] || 0) + 1; }
    return Object.keys(n).sort((a, b) => n[b] - n[a])[0] || null;
  }

  /* ---------- 2. VPIS ---------- */
  // "Agile Project Management / Wahlpflichtfach Vorlesung" → course + format
  const FORMATS = [
    [/vorlesung/i, 'Lecture'],
    [/praktikum/i, 'Lab'],
    [/übung|uebung/i, 'Exercise'],
    [/seminar/i, 'Seminar'],
    [/tutorium/i, 'Tutorial']
  ];
  function vpisFormat(raw) {
    for (const [re, f] of FORMATS) if (re.test(raw)) return f;
    return 'Class';
  }
  function classifyVpis(parsed) {
    const out = { source: 'vpis', courses: {}, sessions: [], holidays: [], other: [] };
    for (const e of parsed.events) {
      if (e.categories.some(c => /feiertag/i.test(c)) || (e.start.allDay && !e.location)) {
        out.holidays.push({ date: e.start.date, name: e.summary, uid: e.uid });
        continue;
      }
      if (e.start.allDay) { out.other.push({ uid: e.uid, summary: e.summary, reason: 'all-day event' }); continue; }
      // Split at the FIRST " / ": "Agile Project Management / Wahlfach / Wahlpflichtfach Seminar"
      const cut = e.summary.indexOf(' / ');
      const name = squash(cut > 0 ? e.summary.slice(0, cut) : e.summary);
      const formatRaw = cut > 0 ? e.summary.slice(cut + 3).trim() : (e.categories[0] || '');
      // Course key: VPIS module id from the ATTACH link (same for lecture, lab and exercise of one module)
      const mod = e.attach.map(a => /modul=(?:%23|#)?([A-Z0-9]+)/i.exec(a)).find(Boolean);
      const key = mod ? mod[1].toUpperCase() : 'N:' + name.toLowerCase();
      if (!out.courses[key]) out.courses[key] = { key, name, moodleLink: null };
      const ml = e.attach.find(a => /elearning\.fh-swf\.de\/course/.test(a));
      if (ml) out.courses[key].moodleLink = ml.replace(/#.*$/, '');
      const groupsLine = /Gruppen:\s*(.*)/i.exec(e.description);
      // Free-text note from VPIS (everything except the group line), e.g. "Online am 17.4.!"
      // (VPIS wraps note and group list into one field, so cut at "Gruppen:")
      const remark = e.description.replace(/Gruppen:[\s\S]*$/i, '').split('\n').map(x => x.trim()).filter(x => x && !/^zusatz$/i.test(x)).join(' · ') || null;
      // "Online am 17.4." → online on that date; "Online-Veranstaltung" / "Tutorium Online" → online
      const om = remark && /online am (\d{1,2})\.(\d{1,2})\./i.exec(remark);
      const onlineDate = om ? `${e.start.date.slice(0, 4)}-${om[2].padStart(2, '0')}-${om[1].padStart(2, '0')}` : null;
      const online = /online/i.test(formatRaw) || /online-veranstaltung/i.test(remark || '') || onlineDate === e.start.date;
      out.sessions.push({
        uid: e.uid, courseKey: key, course: name,
        format: vpisFormat(formatRaw), formatRaw,
        date: e.start.date, start: e.start.time, end: e.end.time,
        room: e.location && !/kein raum/i.test(e.location) ? e.location : null,
        remark, online, onlineDate,
        groups: groupsLine ? groupsLine[1].trim().split(/\s+/) : []
      });
    }
    const tagged = parsed.events.map(e => /^(WS|SS)(\d{4})#/.exec(e.uid)).filter(Boolean).map(m => m[1] + m[2]);
    out.semesters = tagged.length ? [...new Set(tagged)].sort(compareSemesters) : [semesterByDates(out.sessions.map(s => s.date))].filter(Boolean);
    out.semesterSource = tagged.length ? 'file' : 'dates';
    return out;
  }

  /* ---------- 3. Moodle ---------- */
  // "DT|INB-M|PS|WiSe26/27" → "DT";  "Career Service" → career
  function moodleCategory(e) {
    const c = e.categories[0] || '';
    if (/career service/i.test(c)) return { career: true, code: null };
    const code = c.split('|')[0].trim();
    const parts = c.split('|').map(x => x.trim());
    return { career: false, code: code || null, semester: semesterFromTag(parts[parts.length - 1]) };
  }
  function cleanDeadlineTitle(summary) {
    let t = summary, conditional = false;
    if (/missed the session\?/i.test(t)) {
      conditional = true;
      t = t.split(' · ')[0].trim() + ' – make-up video';
    }
    t = t.replace(/\s*[–-]?\s*submit here is due\.?$/i, '')
         .replace(/\s+(ist fällig|is due)\.?$/i, '')
         .trim();
    return { title: t, conditional };
  }
  function deadlineKind(title) {
    return /pitch|presentation|präsentation|review/i.test(title) ? 'presentation' : 'submission';
  }
  function classifyMoodle(parsed) {
    const out = { source: 'moodle', codes: [], sessions: [], deadlines: [], career: [], other: [] };
    for (const e of parsed.events) {
      const cat = moodleCategory(e);
      const dur = durationMin(e);
      const base = { uid: e.uid, date: e.start.date, start: e.start.time, end: e.end.time, lastModified: e.lastModified, semester: cat.career ? null : (cat.semester || semesterFromDate(e.start.date)) };
      if (cat.career) { out.career.push(Object.assign(base, { title: e.summary, location: e.location || null })); continue; }
      if (!cat.code) { out.other.push({ uid: e.uid, summary: e.summary, reason: 'no course category' }); continue; }
      if (!out.codes.includes(cat.code)) out.codes.push(cat.code);
      const looksDue = /(\bis due|ist fällig)\.?$/i.test(e.summary);
      if (dur === 0 || looksDue) {
        const { title, conditional } = cleanDeadlineTitle(e.summary);
        const desc = e.description.split('\n').map(s => s.trim()).filter(Boolean)[0] || '';
        out.deadlines.push(Object.assign(base, { code: cat.code, title, conditional, kind: deadlineKind(title), raw: e.summary, description: desc.length > 220 ? desc.slice(0, 217) + '…' : desc }));
        continue;
      }
      if (dur > 0) {
        const grp = /group\s*(\d+)/i.exec(e.summary);
        // Does the time written in the title match the event's real time? (Group 1 entries don't.)
        const tt = /(\d{1,2}:\d{2})\s*[–-]\s*(\d{1,2}:\d{2})/.exec(e.summary);
        const issue = tt && (minutes(tt[1]) !== minutes(e.start.time) || minutes(tt[2]) !== minutes(e.end.time))
          ? `Title says ${tt[1]}–${tt[2]}, entry is ${e.start.time}–${e.end.time}` : null;
        out.sessions.push(Object.assign(base, {
          code: cat.code, title: e.summary,
          group: grp ? +grp[1] : null,
          hybrid: /hybrid|zoom|online/i.test(e.summary),
          dataIssue: issue
        }));
        continue;
      }
      out.other.push({ uid: e.uid, summary: e.summary, reason: 'unreadable time' });
    }
    const sems = out.sessions.concat(out.deadlines).map(x => x.semester).filter(Boolean);
    out.semesters = [...new Set(sems)].sort(compareSemesters);
    if (!out.semesters.length) out.semesters = [semesterByDates(out.career.map(c => c.date))].filter(Boolean);
    out.semesterSource = parsed.events.some(e => semesterFromTag((e.categories[0] || '').split('|').pop())) ? 'file' : 'dates';
    return out;
  }

  /* ---------- 4. Moodle course code → VPIS course ---------- */
  // The one manual piece: Moodle only has short codes. Known codes first, then initials ("APM" = Agile Project Management).
  const KNOWN_CODES = { APM: 'Agile Project Management', DT: 'Design Thinking', AdvA: 'Advanced Analytics' };
  function initials(name) { return name.split(/[\s–-]+/).filter(w => /^[A-ZÄÖÜ]/.test(w)).map(w => w[0]).join(''); }
  function mapCodes(codes, vpisCourses) {
    const list = Object.values(vpisCourses);
    const map = {};
    for (const code of codes) {
      let c = KNOWN_CODES[code] && list.find(x => x.name.toLowerCase() === KNOWN_CODES[code].toLowerCase());
      if (!c) c = list.find(x => initials(x.name).toUpperCase() === code.toUpperCase());
      if (!c) c = list.find(x => x.name.toLowerCase().startsWith(code.toLowerCase()));
      map[code] = c ? c.key : null; // null = Moodle course not in your VPIS timetable
    }
    return map;
  }

  /* ---------- 5. Summary line for the import card ---------- */
  function summarize(model) {
    const all = model.source === 'vpis'
      ? model.sessions.concat(model.holidays.map(h => ({ date: h.date })))
      : model.sessions.concat(model.deadlines, model.career);
    const dates = all.map(x => x.date).sort();
    return {
      events: all.length + model.other.length,
      courses: model.source === 'vpis' ? Object.keys(model.courses).length : model.codes.length,
      from: dates[0] || null, to: dates[dates.length - 1] || null
    };
  }

  function buildModel(parsed) {
    const source = detectSource(parsed);
    if (source === 'vpis') return classifyVpis(parsed);
    if (source === 'moodle') return classifyMoodle(parsed);
    return { source: 'unknown' };
  }

  const api = { detectSource, classifyVpis, classifyMoodle, mapCodes, buildModel, summarize, cleanDeadlineTitle, KNOWN_CODES,
    semesterFromDate, semesterFromTag, semesterLabel, shortSemester, nextSemester, compareSemesters };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CalendarModel = api;
})(typeof window !== 'undefined' ? window : globalThis);
