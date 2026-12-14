/*
 * courses.js – the course list of one semester and which courses the student is enrolled in.
 *
 * Courses come from two places:
 *  - the student's own files (VPIS timetable, Moodle-only courses) → start ENROLLED,
 *    because the VPIS export is the student's personal timetable
 *  - the semester's catalogue (if there is one)                    → start NOT enrolled
 * A catalogue course and a file course with the same name are one course.
 * Enrolling only changes what the app shows; it does not register anyone in VPIS.
 */
(function (root) {
  'use strict';
  const norm = s => (s || '').toLowerCase().replace(/[^a-z0-9äöüß]+/g, ' ').trim();
  const catalogueCourses = cat => (cat ? cat.groups.flatMap(g => g.courses) : []);
  const names = c => [c.name].concat(c.aliases || []).map(norm); // "ERP Systems Internship" = "Internship ERP-Systems"

  // enrol: { key: true|false } for this semester – only the student's explicit choices
  function isEnrolled(key, enrol, catalogue, name, inFile) {
    enrol = enrol || {};
    if (Object.prototype.hasOwnProperty.call(enrol, key)) return !!enrol[key];
    if (inFile && catalogue) { // chosen in the catalogue before the file was added
      const cc = catalogueCourses(catalogue).find(c => names(c).includes(norm(name)));
      if (cc && Object.prototype.hasOwnProperty.call(enrol, 'CAT:' + cc.id)) return !!enrol['CAT:' + cc.id];
    }
    return !!inFile;
  }

  // fileCourses: [{ key, name, long, short }]; counts: { key: { sessions, deadlines } }
  function buildCourseList(fileCourses, catalogue, enrol, counts) {
    counts = counts || {};
    const byName = {};
    for (const f of fileCourses) { byName[norm(f.name)] = f; byName[norm((f.long || '').split(' – ')[0])] = f; }
    const used = new Set(), groups = [];
    const entry = (key, name, extra, file) => Object.assign({
      key, name, file: file || null, sessions: (counts[key] || {}).sessions || 0, deadlines: (counts[key] || {}).deadlines || 0,
      enrolled: isEnrolled(key, enrol, catalogue, file ? file.name : name, !!file)
    }, extra);
    if (catalogue) {
      for (const g of catalogue.groups) {
        groups.push({ title: g.title, courses: g.courses.map(cc => {
          const f = names(cc).map(n => byName[n]).find(Boolean);
          if (f) used.add(f.key);
          return entry(f ? f.key : 'CAT:' + cc.id, cc.name, { parts: cc.parts, ects: cc.ects, fromCatalogue: true }, f);
        }) });
      }
    }
    const rest = fileCourses.filter(f => !used.has(f.key));
    if (rest.length) {
      const own = { title: catalogue ? 'Also in your VPIS timetable' : 'From your VPIS timetable', courses: rest.filter(f => !String(f.key).startsWith('M:')).map(f => entry(f.key, f.name, { short: f.short }, f)) };
      const moodleOnly = rest.filter(f => String(f.key).startsWith('M:'));
      if (own.courses.length) groups.unshift(own);
      if (moodleOnly.length) groups.push({ title: 'Only in your Moodle calendar', courses: moodleOnly.map(f => entry(f.key, f.name, { short: f.short }, f)) });
    }
    const unique = {};
    groups.forEach(g => g.courses.forEach(c => { unique[c.key] = c; }));
    const all = Object.values(unique);
    return {
      groups, total: all.length,
      enrolled: all.filter(c => c.enrolled).length,
      ects: all.filter(c => c.enrolled && c.ects).reduce((a, c) => a + c.ects, 0),
      sample: !!(catalogue && catalogue.sample), source: catalogue ? catalogue.source : null
    };
  }

  const api = { buildCourseList, isEnrolled, norm };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Courses = api;
})(typeof window !== 'undefined' ? window : globalThis);
