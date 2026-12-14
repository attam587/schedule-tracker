/*
 * schedule.js – builds everything the screens show from the imported files:
 * courses, merged sessions per day (VPIS + Moodle), detected changes,
 * deadlines, holidays and Career Service events.
 *
 * Core rule: a VPIS session is compared with Moodle only if Moodle lists that
 * course at that weekday and start time (±15 min) on some date. Matching uses
 * the START time, not overlap – the faulty Moodle Group 1 entries (12:15–16:15)
 * overlap the Group 2 session and would otherwise match by mistake.
 */
(function (root) {
  'use strict';
  const CM = root.CalendarModel || (typeof require !== 'undefined' && require('./calendar-model.js'));
  const TOL = 15;

  /* ---------- small helpers ---------- */
  const min = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  const dayNo = d => Math.round(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 864e5);
  const weekday = d => new Date(dayNo(d) * 864e5).getUTCDay();
  const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const WDL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const fD = d => `${WD[weekday(d)]} ${+d.slice(8, 10)} ${MO[+d.slice(5, 7) - 1]}`;
  const dm = d => `${+d.slice(8, 10)} ${MO[+d.slice(5, 7) - 1]}`;
  const uniq = a => [...new Set(a)];

  /* ---------- course names ---------- */
  const SHORT = { 'it service management': 'ITSM', 'information management': 'IM', 'enhancement and configuration of erp systems': 'ERP',
    'internship erp-systems': 'ERP-I', 'smart factories: sap leonardo for industry 4.0': 'SF', 'cross culture management and business ethics': 'CCM',
    'data science project seminar: driving corporate performance': 'DSPS', 'einführungsveranstaltung zum master i&b': 'Intro', 'machine learning': 'ML',
    'agile project management': 'APM', 'design thinking': 'DT', 'advanced analytics': 'AdvA' };
  const NICE = { 'enhancement and configuration of erp systems': 'ERP Systems', 'einführungsveranstaltung zum master i&b': 'Introduction to the Master I&B' };
  const HOLIDAY_EN = { 'tag d. dt. einheit': 'German Unity Day', 'allerheiligen': "All Saints' Day", '1. weihnachtstag': 'Christmas Day',
    '2. weihnachtstag': '2nd Day of Christmas', 'neujahr': "New Year's Day", 'karfreitag': 'Good Friday', 'ostermontag': 'Easter Monday',
    'tag der arbeit': 'Labour Day', 'christi himmelfahrt': 'Ascension Day', 'pfingstmontag': 'Whit Monday', 'fronleichnam': 'Corpus Christi' };
  function initials(s) { return s.split(/\s+/).filter(w => /^[A-ZÄÖÜ]/.test(w)).map(w => w[0]).join(''); }

  function labelFromMoodle(title) {
    if (/exercise|übung/i.test(title)) return 'exercise';
    if (/lecture|vorlesung/i.test(title)) return 'lecture';
    if (/lab|praktikum/i.test(title)) return 'lab';
    if (/seminar/i.test(title)) return 'seminar';
    return null;
  }

  // Keep only the Moodle items of the selected semester (a Moodle export can span several).
  // Career Service events have no semester: kept if their date falls into it.
  function onlySemester(D, sem) {
    if (!D || !sem) return D;
    const inSem = x => (x.semester ? x.semester === sem : CM.semesterFromDate(x.date) === sem);
    const sessions = D.sessions.filter(inSem), deadlines = D.deadlines.filter(inSem), career = D.career.filter(inSem);
    const codes = [...new Set(sessions.concat(deadlines).map(x => x.code))].filter(c => D.codes.includes(c));
    return Object.assign({}, D, { sessions, deadlines, career, codes });
  }

  function buildSchedule(V, D, groups, parallel, files, semester) {
    D = onlySemester(D, semester);
    groups = groups || { vpis: {}, moodle: {} };
    parallel = parallel || { vpis: [], moodle: [] };
    files = files || {};
    const out = { courses: {}, byDate: {}, byKey: {}, holidays: {}, career: [], deadlines: [], changes: [], hasVpis: !!V, hasMoodle: !!D, coverage: {} };

    /* courses */
    if (V) for (const c of Object.values(V.courses)) {
      const base = c.name.split(' - ')[0].trim(), low = base.toLowerCase();
      out.courses[c.key] = { key: c.key, name: NICE[low] || base, long: c.name.replace(/ - /g, ' – '), short: SHORT[low] || initials(base) || base, moodleCode: null, moodleLink: c.moodleLink };
    }
    const codeKey = {};
    if (D) {
      const map = V ? CM.mapCodes(D.codes, V.courses) : {};
      for (const code of D.codes) {
        if (map[code]) { codeKey[code] = map[code]; out.courses[map[code]].moodleCode = code; out.courses[map[code]].short = code; }
        else { codeKey[code] = 'M:' + code; out.courses['M:' + code] = { key: 'M:' + code, name: code, long: code + ' (Moodle course, not in your VPIS timetable)', short: code, moodleCode: code, moodleLink: null }; }
      }
    }

    /* coverage of each file */
    if (V) { const s = CM.summarize(V); out.coverage.vpis = [s.from, s.to]; }
    if (D) { const s = CM.summarize(D); out.coverage.moodle = [s.from, s.to]; }
    const inMoodle = d => D && d >= out.coverage.moodle[0] && d <= out.coverage.moodle[1];

    /* holidays + career */
    if (V) for (const h of V.holidays) out.holidays[h.date] = HOLIDAY_EN[h.name.toLowerCase()] || h.name;
    if (D) out.career = D.career.map(c => ({ d: c.date, s: c.start, t: c.title, p: c.location || 'See Moodle' }));

    /* deadlines */
    if (D) out.deadlines = D.deadlines.map(x => ({ id: x.uid, c: codeKey[x.code] || null, kind: x.kind, t: x.title, d: x.date, time: x.start,
      src: 'Moodle', cond: x.conditional, desc: x.description || '' }));

    /* group filters */
    const vOpt = {}; // courseKey -> { chosen, others:Set(sig), labelOf: sig->label }
    for (const p of parallel.vpis) {
      const chosen = groups.vpis[p.courseKey];
      vOpt[p.courseKey] = { chosen: chosen && chosen !== 'all' ? chosen : null, sigs: new Set(p.options.map(o => o.id)), labelOf: Object.fromEntries(p.options.map(o => [o.id, o.label])) };
    }
    const sig = s => s.groups.slice().sort().join(' ');
    const vSessions = V ? V.sessions.filter(s => { const o = vOpt[s.courseKey]; return !o || !o.chosen || !o.sigs.has(sig(s)) || sig(s) === o.chosen; }) : [];
    const mSessions = D ? D.sessions.filter(s => { const g = groups.moodle[s.code]; return !g || g === 'all' || !s.group || String(s.group) === g; }) : [];

    /* which (course, weekday, start) slots does Moodle list? */
    const mSlots = mSessions.map(m => ({ c: codeKey[m.code], wd: weekday(m.date), s: min(m.start), m }));
    const slotOf = (c, d, start) => mSlots.filter(x => x.c === c && x.wd === weekday(d) && Math.abs(x.s - min(start)) <= TOL);
    const lastVpisOfCourse = {};
    for (const s of vSessions) if (!lastVpisOfCourse[s.courseKey] || s.date > lastVpisOfCourse[s.courseKey]) lastVpisOfCourse[s.courseKey] = s.date;

    /* merge per date + course */
    const buckets = {};
    const put = (d, c, kind, x) => { const k = d + '|' + c; (buckets[k] = buckets[k] || { d, c, v: [], m: [] })[kind].push(x); };
    vSessions.forEach(s => put(s.date, s.courseKey, 'v', s));
    mSessions.forEach(s => put(s.date, codeKey[s.code], 'm', s));

    const raw = [];
    for (const b of Object.values(buckets)) {
      const freeM = b.m.slice();
      for (const v of b.v.sort((x, y) => min(x.start) - min(y.start))) {
        let best = null, bd = 1e9;
        freeM.forEach(m => { const dd = Math.abs(min(m.start) - min(v.start)); if (dd <= TOL && dd < bd) { bd = dd; best = m; } });
        const o = opt => Object.assign({ key: v.uid, c: v.courseKey, f: v.format, s: v.start, e: v.end, r: v.room, date: v.date, online: !!v.online, onlineVpis: !!v.online, remark: v.remark || null, note: vOpt[v.courseKey] ? vOpt[v.courseKey].labelOf[sig(v)] || null : null }, opt);
        if (best) {
          freeM.splice(freeM.indexOf(best), 1);
          const changed = best.end !== v.end || best.start !== v.start;
          const lbl = labelFromMoodle(best.title);
          raw.push(o({ src: 'both', status: changed ? 'changed' : 'confirmed', s: best.start, e: best.end, oldS: best.start !== v.start ? v.start : null, oldE: best.end !== v.end ? v.end : null,
            online: best.hybrid || !!v.online, label: lbl, note: best.group ? (lbl ? lbl[0].toUpperCase() + lbl.slice(1) + ', ' : '') + 'Group ' + best.group : null, moodleTitle: best.title, vpisS: v.start, vpisE: v.end }));
          continue;
        }
        const tracked = D && slotOf(v.courseKey, v.date, v.start).length > 0;
        if (tracked && inMoodle(v.date)) {
          const ref = slotOf(v.courseKey, v.date, v.start)[0].m;
          const lbl = labelFromMoodle(ref.title);
          raw.push(o({ src: 'vpis-missing', status: 'cancelled', label: lbl, note: ref.group ? (lbl ? lbl[0].toUpperCase() + lbl.slice(1) + ', ' : '') + 'Group ' + ref.group : null }));
        } else if (tracked) raw.push(o({ src: 'vpis-early', status: 'confirmed' }));
        else raw.push(o({ src: D ? 'vpis' : 'vpis-nomoodle', status: 'confirmed' }));
      }
      for (const m of freeM) {
        const c = codeKey[m.code];
        const vref = vSessions.find(v => v.courseKey === c && weekday(v.date) === weekday(m.date) && Math.abs(min(v.start) - min(m.start)) <= TOL);
        const lbl = labelFromMoodle(m.title);
        const base = { key: m.uid, c, f: vref ? vref.format : (lbl ? lbl[0].toUpperCase() + lbl.slice(1) : 'Class'), s: m.start, e: m.end, r: null, date: m.date, online: m.hybrid, label: lbl,
          note: m.group ? (lbl ? lbl[0].toUpperCase() + lbl.slice(1) + ', ' : '') + 'Group ' + m.group : null, moodleTitle: m.title, dataIssue: m.dataIssue };
        if (V && out.courses[c] && !String(c).startsWith('M:')) raw.push(Object.assign(base, { src: 'moodle-only', status: 'check', afterEnd: m.date > (lastVpisOfCourse[c] || '') }));
        else raw.push(Object.assign(base, { src: 'moodle-novpis', status: 'confirmed' }));
      }
    }

    /* ---------- turn differences into change items ---------- */
    const C = out.courses;
    const what = s => s.label || (s.f || 'class').toLowerCase();
    const groupsOf = {};
    for (const s of raw) {
      if (s.status === 'confirmed') continue;
      let id;
      if (s.status === 'cancelled') id = `cancel|${s.c}|${s.date}|${s.s}`;
      else if (s.status === 'changed') id = `time|${s.c}|${weekday(s.date)}|${s.vpisS}-${s.vpisE}|${s.s}-${s.e}|${s.online ? 'h' : ''}`;
      else id = `only|${s.c}|${s.afterEnd ? 'after' : 'gap'}`;
      s.change = id;
      (groupsOf[id] = groupsOf[id] || []).push(s);
    }
    const stamp = [files.vpis, files.moodle].filter(Boolean).sort().pop() || null;
    for (const [id, list] of Object.entries(groupsOf)) {
      list.sort((a, b) => (a.date + a.s).localeCompare(b.date + b.s));
      const f = list[0], c = C[f.c], dates = uniq(list.map(x => x.date)), sh = c.short, lbl = what(f);
      const ch = { id, c: f.c, kind: f.status, dates, online: list.some(x => x.online), found: stamp };
      if (f.status === 'cancelled') {
        const next = mSessions.filter(m => codeKey[m.code] === f.c && m.date > f.date && weekday(m.date) === weekday(f.date) && Math.abs(min(m.start) - min(f.s)) <= TOL).map(m => m.date).sort()[0];
        Object.assign(ch, {
          title: `${sh} ${lbl} may be cancelled`, short: `${sh} ${lbl} (${f.s}) may be cancelled`,
          when: `${fD(f.date)} · ${f.s}–${f.e}${f.r ? ' · ' + f.r : ''}`,
          before: `Confirmed · ${f.s}–${f.e}${f.r ? ' · ' + f.r : ''}`, now: 'Possibly cancelled',
          rows: [['Date', fD(f.date), 'Not listed', true], ['Time', `${f.s}–${f.e}`, '—', true], ['Room', f.r || '—', '— (Moodle has no rooms)', false], ['Status', 'Session', 'No session', true]],
          meaning: `VPIS (the official timetable) still lists this session, but Moodle has no entry for it.${next ? ` Moodle lists the ${lbl} again from ${fD(next)}.` : ''} One of the two sources is out of date – check the Moodle course page or ask the lecturer before you travel to campus.`
        });
      } else if (f.status === 'changed') {
        const same = dates.every(d => weekday(d) === weekday(dates[0]));
        const parts = [];
        if (f.oldS) parts.push(`starts ${f.s}`);
        if (f.oldE) parts.push(`ends ${f.e}`);
        if (f.online) parts.push('hybrid');
        const shorter = min(f.e) - min(f.s) < min(f.vpisE) - min(f.vpisS);
        Object.assign(ch, {
          title: `${sh} ${lbl}: ${shorter && f.online ? 'shorter and hybrid' : parts.join(', ')}`, short: `${sh} ${lbl} (${f.vpisS}) ${parts.join(', ')}`,
          when: same && dates.length > 1 ? `Every ${WDL[weekday(dates[0])]} from ${dm(dates[0])} · ${f.s}` : dates.map(fD).join(', ') + ` · ${f.s}`,
          before: `${f.vpisS}–${f.vpisE}${f.r ? ' · ' + f.r : ''}`, now: `${f.s}–${f.e}${f.online ? (f.r ? ' · ' + f.r + ' or Zoom' : ' · hybrid') : ''}`,
          rows: [['Date', same ? WDL[weekday(dates[0])] + 's' : dates.map(dm).join(', '), same ? WDL[weekday(dates[0])] + 's' : dates.map(dm).join(', '), false],
            ['Time', `${f.vpisS}–${f.vpisE}`, `${f.s}–${f.e}`, true],
            ['Room', f.r || '—', f.online ? 'Hybrid – Zoom link' : '— (Moodle has no rooms)', !!f.online],
            ['Status', f.online ? `${lbl[0].toUpperCase() + lbl.slice(1)} in room` : 'Session', f.online ? `Hybrid ${lbl}` : 'Session (new time)', !!f.online]],
          meaning: `Both sources list the ${lbl}, but Moodle says it ${[f.oldS ? `starts at ${f.s} instead of ${f.vpisS}` : '', f.oldE ? `ends at ${f.e} instead of ${f.vpisE}` : ''].filter(Boolean).join(' and ')}${f.online ? ' and that it is hybrid with a Zoom link' : ''}.${f.online ? ` You can attend${f.r ? ' in ' + f.r : ''} or join online. The Zoom link is on the Moodle course page.` : ''}`
        });
      } else {
        const after = f.afterEnd, times = uniq(list.map(x => `${WD[weekday(x.date)]} ${x.s}–${x.e}`));
        const last = lastVpisOfCourse[f.c];
        Object.assign(ch, {
          kind: 'check',
          title: after ? `${sh} ${lbl} after the last VPIS session` : `${sh} sessions listed only in Moodle`,
          short: `${sh} session${dates.length > 1 ? 's' : ''} only in Moodle`,
          when: dates.map(fD).join(', '),
          before: after ? `No class (VPIS ends ${dm(last)})` : 'No class (not in VPIS)', now: 'Only in Moodle – check',
          rows: [['Date', after ? `Last session ${fD(last)}` : 'Not listed', dates.map(dm).join(', '), true], ['Time', '—', times.join(', '), true],
            ['Room', '—', 'Not given', false], ['Status', 'No session', 'Session', true]],
          meaning: after
            ? `In VPIS the ${c.name} sessions end on ${fD(last)}, but Moodle lists more. Check with the lecturer whether these sessions take place.`
            : `Moodle lists these ${c.name} sessions, but VPIS has no class on these dates. They may be repeating Moodle entries that were not removed (for example in a break). Do not plan around them until the lecturer confirms.`
        });
        if (list.some(x => x.dataIssue)) ch.meaning += ` Note: some of these Moodle entries look wrong (${list.find(x => x.dataIssue).dataIssue.toLowerCase()}).`;
      }
      out.changes.push(ch);
    }
    out.changes.sort((a, b) => a.dates[0].localeCompare(b.dates[0]));

    for (const s of raw) { (out.byDate[s.date] = out.byDate[s.date] || []).push(s); out.byKey[s.key] = s; }
    for (const d in out.byDate) out.byDate[d].sort((a, b) => min(a.s) - min(b.s));
    return out;
  }

  const api = { buildSchedule };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Schedule = api;
})(typeof window !== 'undefined' ? window : globalThis);
