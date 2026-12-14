/*
 * catalogue.js – module catalogue per semester (what a student can enrol in).
 *
 * SS2026: VPIS course registration page, Summer semester 2026, Informatics and Business,
 * 1st semester (screenshot by the team, 6 Dec 2026). Partial: the screenshot ends after
 * the IT Quality Management group. Matches the team's real SS2026 VPIS export. Lecturer names and participant numbers are left out
 * on purpose. SWS: V = lecture, U = exercise, P = lab, S = seminar, SU = seminar-style teaching.
 */
(function (root) {
  'use strict';
  const C = {
    ccm: { name: 'Cross Culture Management and Business Ethics', ects: 5 },
    erpi: { name: 'ERP Systems Internship', aliases: ['Internship ERP-Systems'], ects: 5, parts: '4 S' },
    smart: { name: 'Smart Factories: SAP Leonardo for Industry 4.0', ects: 5, parts: '4 S' },
    itqc: { name: 'IT Quality Controlling', ects: 5, parts: '2 V / 1 U / 1 P' },
    retdd: { name: 'Requirements Engineering and Test Driven Development', ects: 5, parts: '2 V / 2 S' },
    prod: { name: 'Production technology', ects: 5, parts: '2 V / 2 S' },
    ml: { name: 'Machine Learning', ects: 5, parts: '2 U / 2 P / 2 S' }
  };
  const c = (id, parts) => Object.assign({ id }, C[id], parts ? { parts } : {});
  const CATALOGUE = {
    SS2026: {
      sample: false,
      source: 'Course list from the VPIS course registration, Summer semester 2026 (Informatics and Business, 1st semester) – partial, from a screenshot.',
      groups: [
        { title: 'Focus on ERP and Analytical Systems – mandatory modules', courses: [c('ccm', '4 S'), c('erpi'), c('smart')] },
        { title: 'Focus on ERP and Analytical Systems – elective modules A', courses: [c('itqc'), c('retdd')] },
        { title: 'Focus on ERP and Analytical Systems – elective modules B.I', courses: [c('prod')] },
        { title: 'Focus on ERP and Analytical Systems – elective modules B.II', courses: [c('ml')] },
        { title: 'Focus on IT Quality Management – mandatory modules', courses: [c('ccm', '4 SU'), c('itqc'), c('retdd')] }
      ]
    }
  };
  const PARTS = { V: 'lecture', U: 'exercise', P: 'lab', S: 'seminar', SU: 'seminar-style teaching' };
  // "2 V / 1 U / 1 P" → "2 h lecture · 1 h exercise · 1 h lab (per week)"
  function describeParts(parts) {
    if (!parts) return '';
    return parts.split('/').map(p => { const m = /(\d+)\s*([A-Z]+)/.exec(p.trim()); return m ? `${m[1]} h ${PARTS[m[2]] || m[2]}` : p.trim(); }).join(' · ');
  }
  const api = { CATALOGUE, describeParts };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Catalogue = api;
})(typeof window !== 'undefined' ? window : globalThis);
