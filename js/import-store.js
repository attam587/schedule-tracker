/*
 * import-store.js – keeps the student's imported calendars, per semester.
 * Files are read on the device and kept only in this browser (localStorage).
 * Needs ics-parser.js and calendar-model.js.
 *
 * Each semester ("WS2026", "SS2027", …) has its own VPIS + Moodle file and its own
 * group choices. One semester is active; the screens show only that one.
 */
(function (root) {
  'use strict';
  const P = root.IcsParser || (typeof require !== 'undefined' && require('./ics-parser.js'));
  const M = root.CalendarModel || (typeof require !== 'undefined' && require('./calendar-model.js'));
  const KEY = 'stc.calendars.v2';
  const OLD_KEY = 'stc.calendars.v1'; // before semesters: { slots, groups }
  const LABEL = { vpis: 'VPIS timetable', moodle: 'Moodle calendar' };

  function makeStorage() {
    try { const s = root.localStorage; const k = '__stc_test'; s.setItem(k, '1'); s.removeItem(k); return s; }
    catch (e) { return null; } // private mode / blocked: works for this visit only
  }
  const emptySem = () => ({ slots: {}, groups: { vpis: {}, moodle: {} } });
  const todayUtc = () => new Date().toISOString().slice(0, 10);

  function createStore(storage, opts) {
    if (storage === undefined) storage = makeStorage();
    opts = opts || {};
    const today = () => (typeof opts.today === 'function' ? opts.today() : opts.today) || todayUtc();
    const currentSem = () => M.semesterFromDate(today());
    let state = { v: 2, active: null, sem: {} };
    const cache = {};

    function persist() {
      if (!storage) return false;
      try { storage.setItem(KEY, JSON.stringify(state)); return true; }
      catch (e) { return false; }
    }
    function semOfText(text) {
      try { return M.buildModel(P.parseIcs(text)).semesters[0] || null; } catch (e) { return null; }
    }
    function load() {
      if (!storage) return;
      try {
        const raw = storage.getItem(KEY);
        if (raw) { const s = JSON.parse(raw); if (s && s.sem) state = Object.assign({ v: 2, active: null, sem: {} }, s); return; }
        // Move files saved before semesters existed into the semester they belong to
        const old = storage.getItem(OLD_KEY);
        if (old) {
          const o = JSON.parse(old);
          if (o && o.slots && (o.slots.vpis || o.slots.moodle)) {
            const id = semOfText((o.slots.vpis || o.slots.moodle).text) || currentSem();
            state.sem[id] = { slots: o.slots, groups: o.groups || { vpis: {}, moodle: {} } };
            state.active = id;
            persist();
          }
          storage.removeItem(OLD_KEY);
        }
      } catch (e) { /* ignore broken storage */ }
    }

    function active() {
      if (!state.active) {
        const withFiles = Object.keys(state.sem).filter(id => hasFiles(id));
        state.active = withFiles.includes(currentSem()) ? currentSem() : (withFiles.sort(M.compareSemesters).pop() || currentSem());
      }
      if (!state.sem[state.active]) state.sem[state.active] = emptySem();
      return state.active;
    }
    const cur = () => state.sem[active()];
    function hasFiles(id) { const s = state.sem[id]; return !!(s && (s.slots.vpis || s.slots.moodle)); }

    function model(slot) {
      const id = active(), s = cur().slots[slot];
      if (!s) return null;
      const k = id + '|' + slot;
      if (!cache[k] || cache[k].text !== s.text) {
        const parsed = P.parseIcs(s.text);
        cache[k] = { text: s.text, parsed, model: M.buildModel(parsed) };
      }
      return cache[k];
    }

    /*
     * Try to add a file to a slot of the ACTIVE semester. Returns one of:
     *  { ok:true, slot, summary, warnings, semester, switched }   – switched: the app moved to the file's semester
     *  { ok:false, code, error }                                   – unreadable / not VPIS or Moodle
     *  { ok:false, code:'WRONG_SLOT', wrongSlot, error }           – a Moodle file on the VPIS card (or the reverse)
     *  { ok:false, code:'WRONG_SEMESTER', fileSemesters, error }   – file is for another semester than the selected one
     */
    function addFile(slot, text, fileName, now) {
      let parsed;
      try { parsed = P.parseIcs(text); }
      catch (e) { return { ok: false, code: e.code || 'NOT_ICS', error: e.message || P.MESSAGES.NOT_ICS }; }
      const source = M.detectSource(parsed);
      if (source === 'unknown') {
        return { ok: false, code: 'UNKNOWN_SOURCE', error: 'This calendar is not from VPIS or Moodle, so the app cannot tell which events are your courses. Please upload the file exported from VPIS or Moodle.' };
      }
      if (source !== slot) {
        return { ok: false, code: 'WRONG_SLOT', wrongSlot: source, error: `This looks like your ${LABEL[source]}, not your ${LABEL[slot]}.` };
      }
      const sems = M.buildModel(parsed).semesters;
      let id = active(), switched = false;
      if (sems.length && !sems.includes(id)) {
        if (hasFiles(id)) {
          return { ok: false, code: 'WRONG_SEMESTER', fileSemesters: sems,
            error: `This file is for the ${M.semesterLabel(sems[sems.length - 1])}, but you selected the ${M.semesterLabel(id)}.` };
        }
        // Nothing added for the selected semester yet: simply move to the file's semester
        id = sems.includes(currentSem()) ? currentSem() : sems[sems.length - 1];
        setActive(id); switched = true;
      }
      cur().slots[slot] = { text, fileName: fileName || 'calendar.ics', importedAt: now || new Date().toISOString() };
      const saved = persist();
      const m = model(slot);
      return { ok: true, slot, saved, summary: M.summarize(m.model), warnings: parsed.warnings, semester: id, switched };
    }

    function setActive(id) { if (!state.sem[id]) state.sem[id] = emptySem(); state.active = id; persist(); }
    function remove(slot) { const s = cur(); delete s.slots[slot]; s.groups[slot] = {}; persist(); }
    function clearAll() { state = { v: 2, active: null, sem: {} }; Object.keys(cache).forEach(k => delete cache[k]); persist(); }
    function info(slot) {
      const s = cur().slots[slot]; if (!s) return null;
      const m = model(slot);
      return { fileName: s.fileName, importedAt: s.importedAt, summary: M.summarize(m.model), model: m.model, warnings: m.parsed.warnings };
    }
    // Semesters to offer: those with files, the current and the next one, and any with a course list (extra)
    function semesters(extra) {
      const c = currentSem();
      const ids = new Set(Object.keys(state.sem).filter(hasFiles).concat([c, M.nextSemester(c), active()], extra || []));
      return [...ids].sort(M.compareSemesters).map(id => ({
        id, label: M.semesterLabel(id), short: M.shortSemester(id), current: id === c, active: id === active(), past: M.compareSemesters(id, c) < 0,
        files: ['vpis', 'moodle'].filter(sl => state.sem[id] && state.sem[id].slots[sl]).length
      }));
    }

    /* ---------- Parallel groups: ask the student once ---------- */
    // VPIS: same course + date + format at different times with different student groups (ITSM A / B).
    function vpisParallel(V) {
      const byKey = {};
      for (const s of V.sessions) (byKey[s.courseKey + '|' + s.date + '|' + s.format] = byKey[s.courseKey + '|' + s.date + '|' + s.format] || []).push(s);
      const found = {};
      for (const list of Object.values(byKey)) {
        if (list.length < 2) continue;
        const sigs = [...new Set(list.map(s => s.groups.slice().sort().join(' ')))];
        if (sigs.length < 2) continue;
        const sets = sigs.map(x => new Set(x.split(' ')));
        const disjoint = sets.every((a, i) => sets.every((b, j) => i === j || [...a].every(g => !b.has(g))));
        if (!disjoint) continue;
        const c = list[0].courseKey;
        found[c] = found[c] || { courseKey: c, course: V.courses[c].name, format: list[0].format, options: {} };
        for (const s of list) {
          const sig = s.groups.slice().sort().join(' ');
          if (!found[c].options[sig]) {
            const letters = [...new Set(s.groups.map(g => (/-([A-Z])$/.exec(g) || [])[1]).filter(Boolean))];
            found[c].options[sig] = { id: sig, label: letters.length === 1 ? 'Group ' + letters[0] : 'Groups ' + s.groups.join(', '), start: s.start, end: s.end, date: s.date };
          }
        }
      }
      return Object.values(found).map(f => Object.assign(f, { options: Object.values(f.options).sort((a, b) => a.start.localeCompare(b.start)) }));
    }
    // Moodle: sessions numbered "Group 1", "Group 2" in the same course (of the active semester).
    function moodleParallel(D) {
      const byCode = {}, sem = active();
      for (const s of D.sessions) if (s.group && (!s.semester || s.semester === sem)) {
        byCode[s.code] = byCode[s.code] || {};
        if (!byCode[s.code][s.group]) byCode[s.code][s.group] = { id: String(s.group), label: 'Group ' + s.group, start: s.start, end: s.end, date: s.date, dataIssue: s.dataIssue };
      }
      return Object.entries(byCode).filter(([, g]) => Object.keys(g).length > 1)
        .map(([code, g]) => ({ code, options: Object.values(g).sort((a, b) => a.id.localeCompare(b.id)) }));
    }
    function parallelGroups() {
      const v = model('vpis'), d = model('moodle');
      return { vpis: v ? vpisParallel(v.model) : [], moodle: d ? moodleParallel(d.model) : [] };
    }
    function setGroup(slot, key, value) { cur().groups[slot][key] = value; persist(); }
    function getGroups() { return cur().groups; }
    function hasAny() { return hasFiles(active()); }
    function hasAnyAnywhere() { return Object.keys(state.sem).some(hasFiles); }

    load();
    return {
      addFile, remove, clearAll, info, model: s => (model(s) || {}).model || null, parallelGroups, setGroup, getGroups,
      hasAny, hasAnyAnywhere, getActive: active, setActive, semesters, currentSemester: currentSem,
      persistent: !!storage, LABEL
    };
  }

  const api = { createStore, KEY, OLD_KEY };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ImportStore = api;
})(typeof window !== 'undefined' ? window : globalThis);
