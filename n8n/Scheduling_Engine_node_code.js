/*
 * Vajra.ai x VIIT - Smart Scheduling & Resource Allocation
 * Deterministic scheduling engine (the "solver").
 *
 * RULE: AI never does the maths. Every timetable, roster, seat plan and
 * workload figure is calculated here with plain, testable rules.
 * Gemini (in n8n) only explains the result and drafts notices.
 *
 * The SAME file runs in two places:
 *   1. Inside the n8n Code node "Scheduling Engine" (n8n Cloud)
 *   2. In the browser UI (demo mode, using sample data)
 */
var VajraEngine = (function () {
  'use strict';

  var VERSION = '1.0.0';

  var MODULE_LABELS = {
    calendar: 'Academic Calendar',
    timetable: 'Class Timetable',
    duty: 'Exam Duty & Invigilation Roster',
    seating: 'Exam Seating Plan',
    workload: 'Faculty Workload Report'
  };

  var OUTPUT = {
    calendar: { sheet: 'Calendar_Draft', headers: ['Date', 'Day', 'Week', 'Day Type', 'Events', 'Instruction Day No', 'Clash', 'Status'] },
    timetable: { sheet: 'Timetable_Draft', headers: ['Class ID', 'Day', 'Period', 'Time', 'Subject Code', 'Subject Name', 'Type', 'Faculty ID', 'Faculty Name', 'Room', 'Status'] },
    duty: { sheet: 'Duty_Roster', headers: ['Date', 'Session', 'Time', 'Room', 'Role', 'Faculty ID', 'Faculty Name', 'Department', 'Email', 'Status'] },
    seating: { sheet: 'Seating_Plan', headers: ['Date', 'Session', 'Room', 'Seat No', 'Row', 'Column', 'Roll No', 'Branch', 'Year', 'Subject Code', 'Status'] },
    workload: { sheet: 'Workload_Report', headers: ['Faculty ID', 'Faculty Name', 'Department', 'Designation', 'Timetable Periods', 'External Periods', 'Total Periods', 'Norm Min', 'Norm Max', 'Max Periods In A Day', 'Exam Duties', 'Duty Limit', 'Status', 'Suggestion'] }
  };

  var LOG_SHEETS = {
    Run_Log: ['Timestamp', 'Module', 'Result', 'Summary', 'AI Explanation'],
    Approvals: ['Timestamp', 'Module', 'Decision', 'Approved By', 'Comments', 'Notice Sent To']
  };

  var INPUT_SHEETS = ['Settings', 'Calendar_Inputs', 'Faculty', 'Workload_Norms', 'Classes', 'Subjects', 'Rooms', 'Exam_Schedule', 'Students', 'Leave'];

  var DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  /* ------------------------------------------------------------------ */
  /* Small helpers                                                       */
  /* ------------------------------------------------------------------ */
  function str(x) { return x == null ? '' : String(x).trim(); }
  function nk(s) { return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]/g, ''); }
  function int(x, def) {
    if (x === null || x === undefined || x === '') return def;
    var n = parseInt(String(x).replace(/,/g, ''), 10);
    return isNaN(n) ? def : n;
  }
  function yes(x) { return /^(y|yes|true|1|on)$/i.test(str(x)); }
  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }
  function splitList(x) { return str(x).split(/[,;\n|]+/).map(str).filter(Boolean); }
  function issue(level, message) { return { level: level, message: message }; }
  function userError(msg) { var e = new Error(msg); e.userMessage = msg; return e; }
  function uniq(a) { var s = {}, out = []; a.forEach(function (x) { if (!s[x]) { s[x] = 1; out.push(x); } }); return out; }

  /* Read a column from a row, tolerant to spacing/case differences in headers */
  /* (No hidden properties on rows: n8n Cloud's secure sandbox blocks Object.defineProperty) */
  function v(row) {
    if (!row || typeof row !== 'object') return '';
    var m = {};
    Object.keys(row).forEach(function (k) { m[nk(k)] = row[k]; });
    for (var i = 1; i < arguments.length; i++) {
      var val = m[nk(arguments[i])];
      if (val !== undefined && val !== null && str(val) !== '') return str(val);
    }
    return '';
  }

  /* Seeded random numbers so every run is reproducible */
  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  /* ------------------------------------------------------------------ */
  /* Dates (all handled as UTC midnight to avoid timezone shifts)        */
  /* ------------------------------------------------------------------ */
  function mk(y, m, d) {
    if (!(y > 1900 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
    var dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCMonth() === m - 1 ? dt : null;
  }
  function parseDate(x) {
    if (x === null || x === undefined || x === '') return null;
    if (x instanceof Date && !isNaN(x)) return mk(x.getUTCFullYear(), x.getUTCMonth() + 1, x.getUTCDate());
    if (typeof x === 'number' && x > 20000 && x < 80000) {
      var s0 = new Date(Date.UTC(1899, 11, 30) + Math.round(x) * 864e5);
      return mk(s0.getUTCFullYear(), s0.getUTCMonth() + 1, s0.getUTCDate());
    }
    var s = String(x).trim(), m;
    if ((m = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/))) return mk(+m[1], +m[2], +m[3]);
    if ((m = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})/))) return mk(+m[3], +m[2], +m[1]); // DD/MM/YYYY (India)
    if ((m = s.match(/^(\d{1,2})[-\s]([A-Za-z]{3})[A-Za-z]*[-\s,]+(\d{4})/))) {
      var mi = MON.map(nk).indexOf(nk(m[2]));
      if (mi >= 0) return mk(+m[3], mi + 1, +m[1]);
    }
    if ((m = s.match(/^[A-Za-z]{3},?\s+(\d{1,2})\s+([A-Za-z]{3})[A-Za-z]*\s+(\d{4})/))) {
      var mj = MON.map(nk).indexOf(nk(m[2]));
      if (mj >= 0) return mk(+m[3], mj + 1, +m[1]);
    }
    if (/^\d{5}(\.\d+)?$/.test(s)) return parseDate(Number(s));
    var d = new Date(s);
    if (!isNaN(d)) return mk(d.getFullYear(), d.getMonth() + 1, d.getDate());
    return null;
  }
  function ymd(d) { return d.toISOString().slice(0, 10); }
  function addDays(d, n) { return new Date(d.getTime() + n * 864e5); }
  function dow(d) { return d.getUTCDay(); }
  function fmt(d) { return DAY[dow(d)] + ' ' + String(d.getUTCDate()).padStart(2, '0') + ' ' + MON[d.getUTCMonth()] + ' ' + d.getUTCFullYear(); }
  function parseDays(x) {
    var list = splitList(x || 'Mon,Tue,Wed,Thu,Fri,Sat').map(function (s) {
      var k = nk(s).slice(0, 3);
      for (var i = 0; i < 7; i++) if (nk(DAY[i]) === k) return DAY[i];
      return null;
    }).filter(Boolean);
    return list.length ? uniq(list) : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  }
  function normSession(x) {
    var s = nk(x);
    if (/^(fn|forenoon|morning|am|s1|session1|1)$/.test(s)) return 'FN';
    if (/^(an|afternoon|evening|pm|s2|session2|2)$/.test(s)) return 'AN';
    return str(x).toUpperCase() || 'FN';
  }

  /* ------------------------------------------------------------------ */
  /* Data preparation                                                    */
  /* ------------------------------------------------------------------ */
  /* Converts a Google Sheets "values" 2-D array (first row = headers) to row objects */
  function valuesToRows(values) {
    if (!values || !values.length) return [];
    var headers = values[0].map(str);
    var rows = [];
    for (var i = 1; i < values.length; i++) {
      var r = values[i] || [], o = {}, any = false;
      headers.forEach(function (h, j) {
        if (!h) return;
        var val = r[j] === undefined || r[j] === null ? '' : r[j];
        if (str(val) !== '') any = true;
        o[h] = typeof val === 'string' ? val.trim() : val;
      });
      if (any) rows.push(o);
    }
    return rows;
  }

  function cleanRows(rows) {
    if (!Array.isArray(rows)) return [];
    return rows.filter(function (r) {
      if (!r || typeof r !== 'object') return false;
      return Object.keys(r).some(function (k) { return k !== 'row_number' && str(r[k]) !== ''; });
    });
  }

  function prepare(raw) {
    raw = raw || {};
    var D = {};
    INPUT_SHEETS.concat(['Timetable_Draft', 'Duty_Roster']).forEach(function (name) {
      var key = Object.keys(raw).filter(function (k) { return nk(k) === nk(name); })[0];
      D[name] = cleanRows(key ? raw[key] : []);
    });
    var S = {};
    D.Settings.forEach(function (r) {
      var k = v(r, 'Key', 'Setting', 'Name');
      if (k) S[k.toUpperCase().replace(/\s+/g, '_')] = v(r, 'Value');
    });
    D.settings = S;
    return D;
  }

  function facultyMap(D) {
    var F = {};
    D.Faculty.forEach(function (r) {
      var id = v(r, 'Faculty ID', 'ID', 'Emp ID');
      if (!id) return;
      var un = {};
      splitList(v(r, 'Unavailable Slots', 'Unavailable')).forEach(function (t) {
        var m = t.match(/^([A-Za-z]{3})[A-Za-z]*\s*(?:[-:]\s*P?(\d+))?$/i);
        if (!m) return;
        var d = parseDays(m[1])[0];
        if (m[2]) un[d + '-' + parseInt(m[2], 10)] = true; else un[d] = true;
      });
      F[id] = {
        id: id,
        name: v(r, 'Name', 'Faculty Name') || id,
        dept: v(r, 'Department', 'Dept'),
        desig: v(r, 'Designation'),
        email: v(r, 'Email'),
        phone: v(r, 'Phone'),
        unavail: un,
        external: int(v(r, 'External Periods', 'Other Periods'), 0),
        maxDuties: int(v(r, 'Max Duties'), null),
        exempt: yes(v(r, 'Duty Exempt'))
      };
    });
    return F;
  }

  function normsMap(D) {
    var N = {};
    D.Workload_Norms.forEach(function (r) {
      var d = nk(v(r, 'Designation'));
      if (!d) return;
      N[d] = {
        min: int(v(r, 'Min Periods Per Week', 'Min Teaching Periods', 'Min'), 0),
        max: int(v(r, 'Max Periods Per Week', 'Max Teaching Periods', 'Max'), 99),
        duties: int(v(r, 'Max Exam Duties', 'Max Duties'), 4)
      };
    });
    return N;
  }
  function normFor(N, desig) {
    return N[nk(desig)] || { min: 0, max: 99, duties: 4, missing: true };
  }
  function dutyLimit(f, N) {
    if (f.maxDuties !== null && f.maxDuties !== undefined) return f.maxDuties;
    return normFor(N, f.desig).duties;
  }

  /* ------------------------------------------------------------------ */
  /* MODULE 1: Academic Calendar Planner                                 */
  /* ------------------------------------------------------------------ */
  function catOf(c) {
    c = nk(c);
    if (/holiday|vacation|festival|leave/.test(c)) return 'holiday';
    if (/exam|test|assessment|evaluation/.test(c)) return 'exam';
    if (/last|end|closing/.test(c)) return 'last';
    if (/start|commence|begin|opening/.test(c)) return 'start';
    return 'event';
  }

  function runCalendar(D) {
    var S = D.settings, issues = [];
    var semStart = parseDate(S.SEMESTER_START), semEnd = parseDate(S.SEMESTER_END);
    if (!semStart || !semEnd) throw userError('SEMESTER_START and SEMESTER_END must be valid dates in the Settings tab (for example 2026-12-14).');
    if (semEnd < semStart) throw userError('SEMESTER_END is before SEMESTER_START in the Settings tab.');
    var working = parseDays(S.WORKING_DAYS);
    var minDays = int(S.MIN_INSTRUCTION_DAYS, 90);

    var items = [];
    D.Calendar_Inputs.forEach(function (r, i) {
      var title = v(r, 'Title', 'Event', 'Name');
      var s = parseDate(v(r, 'Start Date', 'Date', 'From')), e = parseDate(v(r, 'End Date', 'To')) || s;
      if (!s) { issues.push(issue('warning', 'Calendar_Inputs row ' + (i + 2) + ' ("' + (title || '?') + '") has no valid Start Date, so it was skipped.')); return; }
      if (e < s) { var t = s; s = e; e = t; }
      var cat = catOf(v(r, 'Category', 'Type'));
      var fx = v(r, 'Fixed');
      items.push({ title: title || v(r, 'Category'), category: v(r, 'Category') || cat, cat: cat, start: s, end: e, fixed: fx ? yes(fx) : cat !== 'event', notes: v(r, 'Notes') });
    });

    var instrStart = semStart, lastInstr = semEnd;
    items.forEach(function (it) { if (it.cat === 'start') instrStart = it.start; if (it.cat === 'last') lastInstr = it.start; });

    var byDate = {};
    items.forEach(function (it) {
      if (it.end < semStart || it.start > semEnd) {
        issues.push(issue('warning', '"' + it.title + '" (' + ymd(it.start) + ') is outside the semester dates in Settings, so it is not on the calendar.'));
      }
      if (it.cat === 'start' || it.cat === 'last') return;
      for (var d = it.start; d <= it.end; d = addDays(d, 1)) {
        var k = ymd(d);
        (byDate[k] = byDate[k] || []).push(it);
      }
    });

    var weekBase = addDays(semStart, -((dow(semStart) + 6) % 7)); // Monday of week 1
    var rows = [], info = {}, instrNo = 0, clashMap = {}, clashOrder = [];
    var cnt = { Instruction: 0, Holiday: 0, Exam: 0, Event: 0, Weekend: 0, 'No Instruction': 0 };
    var dowInstr = {};
    function names(a) { return uniq(a.map(function (x) { return x.title; })).join(' / '); }
    function addClash(msg, d) {
      if (!clashMap[msg]) { clashMap[msg] = []; clashOrder.push(msg); }
      clashMap[msg].push(d);
    }

    for (var d = semStart; d <= semEnd; d = addDays(d, 1)) {
      var key = ymd(d), its = byDate[key] || [], dn = DAY[dow(d)], isW = working.indexOf(dn) >= 0;
      var hol = its.filter(function (x) { return x.cat === 'holiday'; });
      // A multi-day exam window simply skips non-working days (e.g. Sundays inside the range)
      var ex = its.filter(function (x) { return x.cat === 'exam' && (isW || ymd(x.start) === ymd(x.end)); });
      var ev = its.filter(function (x) { return x.cat === 'event'; });
      var type;
      if (hol.length) type = 'Holiday';
      else if (ex.length) type = 'Exam';
      else if (!isW) type = 'Weekend';
      else if (ev.length) type = 'Event';
      else if (d < instrStart || d > lastInstr) type = 'No Instruction';
      else type = 'Instruction';

      var clashes = [];
      if (ex.length && hol.length) clashes.push('Exam "' + names(ex) + '" falls on holiday "' + names(hol) + '"');
      if (ex.length && !isW) clashes.push('Exam "' + names(ex) + '" is on a non-working day (' + dn + ')');
      if (uniq(ex.map(function (x) { return x.title; })).length > 1) clashes.push('Two different exams on the same day: ' + names(ex));
      ev.forEach(function (e) {
        if (ex.length) clashes.push((e.fixed ? 'Fixed' : 'Flexible') + ' event "' + e.title + '" overlaps exam "' + names(ex) + '"');
        else if (hol.length) clashes.push('Event "' + e.title + '" is on holiday "' + names(hol) + '"');
      });
      clashes.forEach(function (c) { addClash(c, d); });

      cnt[type]++;
      if (type === 'Instruction') { instrNo++; dowInstr[dn] = (dowInstr[dn] || 0) + 1; }
      info[key] = { type: type, hasEvents: its.length > 0, isW: isW };
      rows.push({
        'Date': key,
        'Day': dn,
        'Week': Math.floor((d - weekBase) / (7 * 864e5)) + 1,
        'Day Type': type,
        'Events': its.map(function (x) { return x.title; }).join(' | '),
        'Instruction Day No': type === 'Instruction' ? instrNo : '',
        'Clash': clashes.join('; '),
        'Status': 'Draft'
      });
    }

    clashOrder.forEach(function (msg) {
      var ds = clashMap[msg];
      var when = ds.length === 1 ? fmt(ds[0]) : fmt(ds[0]) + ' to ' + fmt(ds[ds.length - 1]);
      issues.push(issue('error', 'CLASH: ' + msg + ' on ' + when + '.'));
    });

    // Suggest new dates for flexible events that clash
    var suggestions = [];
    items.filter(function (it) { return it.cat === 'event' && !it.fixed; }).forEach(function (it) {
      var clashing = false;
      for (var d = it.start; d <= it.end; d = addDays(d, 1)) {
        var inf = info[ymd(d)], its = byDate[ymd(d)] || [];
        if (its.some(function (x) { return x !== it && (x.cat === 'exam' || x.cat === 'holiday'); })) clashing = true;
        if (!inf) continue;
      }
      if (!clashing) return;
      var len = 0;
      for (var d2 = it.start; d2 <= it.end; d2 = addDays(d2, 1)) if (working.indexOf(DAY[dow(d2)]) >= 0) len++;
      len = Math.max(1, len);
      function windowFrom(start, dir) {
        for (var step = 1; step <= 60; step++) {
          var s = addDays(start, dir * step);
          if (s < semStart || s > semEnd) return null;
          var got = [], cur = s, guard = 0;
          while (got.length < len && guard < 14) {
            guard++;
            var inf = info[ymd(cur)];
            if (!inf) break;
            if (inf.isW) { if (inf.type !== 'Instruction' || inf.hasEvents) break; got.push(cur); }
            cur = addDays(cur, 1);
          }
          if (got.length === len) return got;
        }
        return null;
      }
      var after = windowFrom(it.end, 1), before = windowFrom(it.start, -1);
      var pick = after || before;
      if (after && before) pick = (after[0] - it.end) <= (it.start - before[0]) ? after : before;
      var msg = pick
        ? 'Suggestion: move flexible event "' + it.title + '" to ' + fmt(pick[0]) + (pick.length > 1 ? ' - ' + fmt(pick[pick.length - 1]) : '') + ' (nearest free instruction day' + (pick.length > 1 ? 's' : '') + ').'
        : 'Suggestion: "' + it.title + '" clashes and no free instruction days were found nearby. Please choose a new date manually.';
      suggestions.push(msg);
      issues.push(issue('info', msg));
    });

    if (instrNo < minDays) issues.push(issue('warning', 'Only ' + instrNo + ' instruction days are planned, below the minimum of ' + minDays + ' set in Settings (MIN_INSTRUCTION_DAYS). Consider fewer event days or working Saturdays.'));
    var dowVals = working.filter(function (x) { return dowInstr[x]; }).map(function (x) { return x + ': ' + dowInstr[x]; });
    var dv = working.map(function (x) { return dowInstr[x] || 0; });
    if (dv.length && Math.max.apply(null, dv) - Math.min.apply(null, dv) >= 3) {
      issues.push(issue('info', 'Instruction days are uneven across weekdays (' + dowVals.join(', ') + '). Subjects taught mostly on the low-count days will lose more classes.'));
    }

    var clashCount = clashOrder.length;
    var stats = {
      semesterStart: ymd(semStart), semesterEnd: ymd(semEnd), totalDays: rows.length,
      instructionDays: instrNo, minimumRequired: minDays, holidays: cnt.Holiday, examDays: cnt.Exam,
      eventDays: cnt.Event, weekends: cnt.Weekend, clashes: clashCount, instructionDaysByWeekday: dowInstr
    };
    return {
      rows: rows, issues: issues, stats: stats,
      cards: [
        { label: 'Instruction days', value: instrNo, note: 'minimum ' + minDays, tone: instrNo >= minDays ? 'ok' : 'warn' },
        { label: 'Holidays (working days)', value: cnt.Holiday, tone: 'neutral' },
        { label: 'Exam days', value: cnt.Exam, tone: 'neutral' },
        { label: 'Clashes', value: clashCount, tone: clashCount ? 'bad' : 'ok' }
      ],
      extra: { suggestions: suggestions, instructionStart: ymd(instrStart), lastInstructionDay: ymd(lastInstr) },
      summary: 'Semester calendar drafted for ' + fmt(semStart) + ' to ' + fmt(semEnd) + ': ' + instrNo + ' instruction days (minimum ' + minDays + '), ' +
        cnt.Holiday + ' holidays, ' + cnt.Exam + ' exam days and ' + cnt.Event + ' event days. ' +
        (clashCount ? clashCount + ' clash' + (clashCount > 1 ? 'es' : '') + ' flagged for review.' : 'No clashes found.')
    };
  }

  /* ------------------------------------------------------------------ */
  /* MODULE 2: Automatic Timetable Generator                             */
  /* ------------------------------------------------------------------ */
  function runTimetable(D, opts) {
    var S = D.settings, issues = [];
    var days = parseDays(S.WORKING_DAYS);
    var P = clamp(int(S.PERIODS_PER_DAY, 7), 1, 12);
    var times = splitList(S.PERIOD_TIMES);
    var lunch = int(S.LUNCH_AFTER_PERIOD, 4);
    var maxFacDay = int(S.MAX_FACULTY_PERIODS_PER_DAY, 5);
    var maxSame = int(S.MAX_SAME_SUBJECT_PER_DAY, 1);
    var attemptsMax = clamp(int(opts.attempts || S.TIMETABLE_ATTEMPTS, 60), 1, 2000);
    var seed = int(opts.seed, 1) || 1;
    var timeLimit = clamp(int(opts.timeLimitMs, 20000), 1000, 50000);

    var F = facultyMap(D);
    var classes = {};
    D.Classes.forEach(function (r) {
      var id = v(r, 'Class ID', 'Class');
      if (id) classes[id] = { id: id, strength: int(v(r, 'Strength'), 0), home: v(r, 'Home Room', 'Room'), dept: v(r, 'Department') };
    });
    var rooms = D.Rooms.map(function (r) {
      return { id: v(r, 'Room ID', 'Room'), type: v(r, 'Type'), cap: int(v(r, 'Capacity'), 0) };
    }).filter(function (r) { return r.id; });
    var roomIds = {}; rooms.forEach(function (r) { roomIds[r.id] = r; });

    var sessions = [], facLoad = {}, unknownFac = {};
    D.Subjects.forEach(function (r, i) {
      var cls = v(r, 'Class ID', 'Class');
      var code = v(r, 'Subject Code', 'Code');
      if (!cls || !code) return;
      if (!classes[cls]) { issues.push(issue('error', 'Subjects row ' + (i + 2) + ': class "' + cls + '" is not in the Classes tab, so ' + code + ' was skipped.')); return; }
      var fac = splitList(v(r, 'Faculty ID', 'Faculty')).map(str);
      fac.forEach(function (f) { if (!F[f]) unknownFac[f] = true; });
      var type = /lab|practical|workshop/i.test(v(r, 'Type')) ? 'Lab' : 'Theory';
      var ppw = int(v(r, 'Periods Per Week', 'Periods/Week', 'Hours Per Week'), 0);
      if (ppw <= 0) { issues.push(issue('warning', 'Subjects row ' + (i + 2) + ' (' + cls + ' ' + code + ') has 0 periods per week, so it was skipped.')); return; }
      var block = type === 'Lab' ? clamp(int(v(r, 'Block Size'), Math.min(3, ppw)), 1, P) : 1;
      var roomType = v(r, 'Room Type') || (type === 'Lab' ? 'Lab' : 'Classroom');
      var pref = v(r, 'Preferred Room');
      var full = Math.floor(ppw / block), rem = ppw % block;
      var mkS = function (size) {
        sessions.push({ idx: sessions.length, cls: cls, code: code, name: v(r, 'Subject Name', 'Subject') || code, type: type, size: size, fac: fac, roomType: roomType, pref: pref });
      };
      for (var k = 0; k < full; k++) mkS(block);
      if (rem) mkS(rem);
      fac.forEach(function (f) { facLoad[f] = (facLoad[f] || 0) + ppw; });
    });
    Object.keys(unknownFac).forEach(function (f) { issues.push(issue('warning', 'Faculty ID "' + f + '" is used in Subjects but missing from the Faculty tab. It is scheduled, but has no name or availability rules.')); });
    if (!sessions.length) throw userError('No subjects to schedule. Fill the Subjects tab (Class ID, Subject Code, Type, Periods Per Week, Faculty ID).');

    // Capacity pre-checks
    var clsLoad = {};
    sessions.forEach(function (s) { clsLoad[s.cls] = (clsLoad[s.cls] || 0) + s.size; });
    Object.keys(clsLoad).forEach(function (c) {
      if (clsLoad[c] > days.length * P) issues.push(issue('error', 'Class ' + c + ' needs ' + clsLoad[c] + ' periods per week but only ' + (days.length * P) + ' slots exist. Reduce periods in the Subjects tab.'));
    });
    Object.keys(facLoad).forEach(function (f) {
      var fc = F[f], free = 0;
      days.forEach(function (d) {
        var dayFree = 0;
        for (var p = 1; p <= P; p++) if (!(fc && (fc.unavail[d] || fc.unavail[d + '-' + p]))) dayFree++;
        free += Math.min(dayFree, maxFacDay);
      });
      if (facLoad[f] > free) issues.push(issue('error', (fc ? fc.name : f) + ' (' + f + ') is allotted ' + facLoad[f] + ' periods but can teach at most ' + free + ' per week under the unavailability and daily-limit rules.'));
    });

    function sameHalf(a, b) { return (a <= lunch) === (b <= lunch); }
    function facOk(f, d, p) { var fc = F[f]; return !(fc && (fc.unavail[d] || fc.unavail[d + '-' + p])); }

    function attempt(rand) {
      var cBusy = {}, fBusy = {}, rBusy = {}, fDay = {}, sDay = {}, labDay = {}, cDay = {};
      var placed = [], unplaced = [];
      var order = sessions.slice().map(function (s) { return { s: s, r: rand() }; });
      order.sort(function (a, b) {
        return (b.s.size - a.s.size) || (b.s.fac.length - a.s.fac.length) ||
          ((facLoad[b.s.fac[0]] || 0) - (facLoad[a.s.fac[0]] || 0)) || (a.r - b.r);
      });
      order.forEach(function (o) {
        var s = o.s, best = null, cls = classes[s.cls];
        days.forEach(function (d) {
          for (var p = 1; p + s.size - 1 <= P; p++) {
            var q = p + s.size - 1, ok = true, j, k;
            if (!sameHalf(p, q)) continue;
            for (j = p; j <= q && ok; j++) if (cBusy[s.cls + '|' + d + '|' + j]) ok = false;
            if (!ok) continue;
            for (k = 0; k < s.fac.length && ok; k++) {
              var f = s.fac[k];
              if ((fDay[f + '|' + d] || 0) + s.size > maxFacDay) { ok = false; break; }
              for (j = p; j <= q; j++) if (fBusy[f + '|' + d + '|' + j] || !facOk(f, d, j)) { ok = false; break; }
            }
            if (!ok) continue;
            if (s.type === 'Theory' && (sDay[s.cls + '|' + s.code + '|' + d] || 0) >= maxSame) continue;
            // room
            var cands;
            if (s.pref) cands = [s.pref];
            else if (/class/i.test(s.roomType)) cands = cls.home ? [cls.home] : rooms.filter(function (r) { return /class/i.test(r.type) && r.cap >= cls.strength; }).map(function (r) { return r.id; });
            else {
              var typed = rooms.filter(function (r) { return nk(r.type).indexOf(nk(s.roomType)) >= 0 || nk(s.roomType).indexOf(nk(r.type)) >= 0; });
              typed.sort(function (a, b) { return ((b.cap >= cls.strength) - (a.cap >= cls.strength)) || (a.cap - b.cap); });
              cands = typed.map(function (r) { return r.id; });
            }
            var room = null;
            if (!cands.length) room = 'TBA';
            for (k = 0; k < cands.length && !room; k++) {
              var free = true;
              for (j = p; j <= q; j++) if (rBusy[cands[k] + '|' + d + '|' + j]) { free = false; break; }
              if (free) room = cands[k];
            }
            if (!room) continue;
            var score = rand() * 0.6 + (cDay[s.cls + '|' + d] || 0) * 0.9 + p * 0.08;
            if (s.type === 'Lab' && labDay[s.cls + '|' + d]) score += 4;
            if (s.type === 'Theory' && sDay[s.cls + '|' + s.code + '|' + d]) score += 3;
            s.fac.forEach(function (f) { score += (fDay[f + '|' + d] || 0) * 0.5; });
            if (!best || score < best.score) best = { d: d, p: p, q: q, room: room, score: score };
          }
        });
        if (!best) { unplaced.push(s); return; }
        for (var j = best.p; j <= best.q; j++) {
          cBusy[s.cls + '|' + best.d + '|' + j] = s;
          s.fac.forEach(function (f) { fBusy[f + '|' + best.d + '|' + j] = s; });
          if (best.room !== 'TBA') rBusy[best.room + '|' + best.d + '|' + j] = s;
        }
        s.fac.forEach(function (f) { fDay[f + '|' + best.d] = (fDay[f + '|' + best.d] || 0) + s.size; });
        sDay[s.cls + '|' + s.code + '|' + best.d] = (sDay[s.cls + '|' + s.code + '|' + best.d] || 0) + 1;
        cDay[s.cls + '|' + best.d] = (cDay[s.cls + '|' + best.d] || 0) + s.size;
        if (s.type === 'Lab') labDay[s.cls + '|' + best.d] = 1;
        placed.push({ s: s, d: best.d, p: best.p, q: best.q, room: best.room });
      });
      // soft quality: gaps inside a class day + long faculty runs
      var soft = 0;
      Object.keys(classes).forEach(function (c) {
        days.forEach(function (d) {
          var first = 0, last = 0, busy = 0;
          for (var p = 1; p <= P; p++) if (cBusy[c + '|' + d + '|' + p]) { if (!first) first = p; last = p; busy++; }
          if (busy) soft += (last - first + 1 - busy) * 2;
        });
      });
      Object.keys(facLoad).forEach(function (f) {
        days.forEach(function (d) {
          var run = 0;
          for (var p = 1; p <= P; p++) { if (fBusy[f + '|' + d + '|' + p]) { run++; if (run > 3) soft += 1; } else run = 0; }
        });
      });
      return { placed: placed, unplaced: unplaced, soft: soft, cBusy: cBusy, fBusy: fBusy, rBusy: rBusy, fDay: fDay };
    }

    var t0 = Date.now(), best = null, tries = 0;
    for (var a = 0; a < attemptsMax; a++) {
      tries++;
      var res = attempt(rng(seed * 7919 + a));
      if (!best || res.unplaced.length < best.unplaced.length || (res.unplaced.length === best.unplaced.length && res.soft < best.soft)) best = res;
      if (Date.now() - t0 > timeLimit) break;
    }

    // Explain anything that could not be placed
    best.unplaced.forEach(function (s) {
      var clsFree = 0, facFree = 0;
      days.forEach(function (d) {
        for (var p = 1; p + s.size - 1 <= P; p++) {
          var q = p + s.size - 1, cf = true, ff = true;
          if (!sameHalf(p, q)) continue;
          for (var j = p; j <= q; j++) {
            if (best.cBusy[s.cls + '|' + d + '|' + j]) cf = false;
            s.fac.forEach(function (f) { if (best.fBusy[f + '|' + d + '|' + j] || !facOk(f, d, j)) ff = false; });
          }
          if (cf) clsFree++;
          if (cf && ff) facFree++;
        }
      });
      var who = s.fac.map(function (f) { return F[f] ? F[f].name + ' (' + f + ')' : f; }).join(' & ');
      var why = !clsFree ? 'class ' + s.cls + ' has no free ' + s.size + '-period block left'
        : !facFree ? who + ' is busy or unavailable whenever ' + s.cls + ' is free'
          : 'the room, daily-limit (' + maxFacDay + '/day) or one-per-day subject rule blocks every remaining slot';
      issues.push(issue('error', 'Could not place ' + s.code + ' ' + s.name + ' (' + s.type + ', ' + s.size + ' period' + (s.size > 1 ? 's' : '') + ') for ' + s.cls + ': ' + why + '.'));
    });

    // Independent check of hard rules on the final result
    var seen = {}, violations = 0;
    best.placed.forEach(function (x) {
      for (var j = x.p; j <= x.q; j++) {
        var keys = ['C|' + x.s.cls + '|' + x.d + '|' + j];
        x.s.fac.forEach(function (f) { keys.push('F|' + f + '|' + x.d + '|' + j); if (!facOk(f, x.d, j)) violations++; });
        if (x.room !== 'TBA') keys.push('R|' + x.room + '|' + x.d + '|' + j);
        keys.forEach(function (k) { if (seen[k]) violations++; seen[k] = 1; });
      }
    });

    // Output rows: every class x day x period
    var rows = [];
    var clsIds = Object.keys(classes).filter(function (c) { return clsLoad[c]; }).sort();
    clsIds.forEach(function (c) {
      days.forEach(function (d) {
        for (var p = 1; p <= P; p++) {
          var s = best.cBusy[c + '|' + d + '|' + p];
          var pl = s ? best.placed.filter(function (x) { return x.s === s && x.d === d && p >= x.p && p <= x.q; })[0] : null;
          rows.push({
            'Class ID': c, 'Day': d, 'Period': p, 'Time': times[p - 1] || '',
            'Subject Code': s ? s.code : '', 'Subject Name': s ? s.name : 'Free',
            'Type': s ? s.type : 'Free',
            'Faculty ID': s ? s.fac.join(', ') : '',
            'Faculty Name': s ? s.fac.map(function (f) { return F[f] ? F[f].name : f; }).join(' & ') : '',
            'Room': pl ? pl.room : '',
            'Status': 'Draft'
          });
        }
      });
    });

    var totalP = sessions.reduce(function (a, s) { return a + s.size; }, 0);
    var placedP = best.placed.reduce(function (a, x) { return a + x.s.size; }, 0);
    if (!best.unplaced.length) issues.push(issue('info', 'All ' + sessions.length + ' sessions placed. Independent hard-rule check: ' + violations + ' clashes (class, faculty, room and unavailability).'));
    var heavy = [];
    Object.keys(best.fDay).forEach(function (k) { if (best.fDay[k] >= maxFacDay) heavy.push(k.split('|')[0]); });
    var facNames = {}; Object.keys(F).forEach(function (f) { facNames[f] = F[f].name; });
    return {
      rows: rows, issues: issues,
      stats: {
        classes: clsIds.length, sessions: sessions.length, periodsRequired: totalP, periodsPlaced: placedP,
        unplacedSessions: best.unplaced.length, hardRuleViolations: violations, variationsTried: tries,
        seed: seed, softPenalty: best.soft, facultyAtDailyLimit: uniq(heavy).length
      },
      cards: [
        { label: 'Classes', value: clsIds.length, tone: 'neutral' },
        { label: 'Periods placed', value: placedP + ' / ' + totalP, tone: placedP === totalP ? 'ok' : 'bad' },
        { label: 'Hard-rule clashes', value: violations, tone: violations ? 'bad' : 'ok' },
        { label: 'Variations tried', value: tries, note: 'seed ' + seed, tone: 'neutral' }
      ],
      extra: { days: days, periods: P, times: times, lunchAfter: lunch, classes: clsIds, faculty: facNames },
      summary: 'Timetable generated for ' + clsIds.length + ' classes: ' + placedP + ' of ' + totalP + ' periods placed' +
        (best.unplaced.length ? ' (' + best.unplaced.length + ' sessions could not be placed)' : '') +
        ', ' + violations + ' hard-rule clashes. Best of ' + tries + ' variations (seed ' + seed + ').'
    };
  }

  /* ------------------------------------------------------------------ */
  /* Exams: shared by Seating Plan and Duty Roster                       */
  /* ------------------------------------------------------------------ */
  function examSessions(D, issues) {
    var students = D.Students.map(function (r) {
      return { roll: v(r, 'Roll No', 'Roll Number', 'Hall Ticket No'), branch: v(r, 'Branch'), year: v(r, 'Year'), section: v(r, 'Section') };
    }).filter(function (s) { return s.roll; });
    var map = {};
    D.Exam_Schedule.forEach(function (r, i) {
      var date = parseDate(v(r, 'Date'));
      if (!date) { issues.push(issue('warning', 'Exam_Schedule row ' + (i + 2) + ' has no valid Date, so it was skipped.')); return; }
      var ses = normSession(v(r, 'Session'));
      var key = ymd(date) + '|' + ses;
      var e = map[key] = map[key] || { date: date, key: ymd(date), session: ses, start: v(r, 'Start Time', 'Start'), end: v(r, 'End Time', 'End'), exam: v(r, 'Exam Name', 'Exam'), groups: {} };
      var code = v(r, 'Subject Code', 'Code') || ('ROW' + (i + 2));
      var branch = v(r, 'Branch'), year = v(r, 'Year');
      var list = students.filter(function (s) { return nk(s.branch) === nk(branch) && nk(s.year) === nk(year); });
      if (!list.length) issues.push(issue('warning', 'No students found in the Students tab for ' + branch + ' year ' + year + ' (' + code + ' on ' + ymd(date) + ' ' + ses + ').'));
      var g = e.groups[code] = e.groups[code] || { code: code, subject: v(r, 'Subject Name', 'Subject'), students: [] };
      list.forEach(function (s) { g.students.push(s); });
    });
    return Object.keys(map).sort(function (a, b) {
      var x = map[a], y = map[b];
      return (x.date - y.date) || (x.session === y.session ? 0 : x.session === 'FN' ? -1 : 1);
    }).map(function (k) {
      var e = map[k];
      e.groups = Object.keys(e.groups).map(function (c) {
        var g = e.groups[c], seen = {};
        g.students = g.students.filter(function (s) { if (seen[s.roll]) return false; seen[s.roll] = 1; return true; });
        g.students.sort(function (a, b) { return a.roll < b.roll ? -1 : a.roll > b.roll ? 1 : 0; });
        return g;
      });
      e.total = e.groups.reduce(function (a, g) { return a + g.students.length; }, 0);
      return e;
    });
  }

  function examRooms(D) {
    return D.Rooms.map(function (r) {
      return {
        id: v(r, 'Room ID', 'Room'), block: v(r, 'Block'),
        rows: int(v(r, 'Exam Rows'), 0), cols: int(v(r, 'Exam Columns'), 0),
        use: v(r, 'Use For Exams') ? yes(v(r, 'Use For Exams')) : true,
        priority: int(v(r, 'Exam Priority'), 99)
      };
    }).filter(function (r) { return r.id && r.use && r.rows > 0 && r.cols > 0; })
      .sort(function (a, b) { return (a.priority - b.priority) || (b.rows * b.cols - a.rows * a.cols) || (a.id < b.id ? -1 : 1); });
  }

  /* Seat students so that no two neighbours (left / front) write the same subject */
  function seatSession(e, rooms) {
    var groups = e.groups.map(function (g) { return { code: g.code, subject: g.subject, list: g.students, i: 0 }; });
    var left = e.total, seats = [], used = [];
    for (var ri = 0; ri < rooms.length && left > 0; ri++) {
      var room = rooms[ri], grid = [], count = 0, ranges = {};
      for (var r = 0; r < room.rows; r++) {
        grid.push([]);
        for (var c = 0; c < room.cols; c++) {
          var L = c > 0 ? grid[r][c - 1] : null, Fr = r > 0 ? grid[r - 1][c] : null, pick = null;
          groups.forEach(function (g) {
            if (g.i >= g.list.length || g.code === L || g.code === Fr) return;
            if (!pick || (g.list.length - g.i) > (pick.list.length - pick.i)) pick = g;
          });
          grid[r].push(pick ? pick.code : null);
          if (!pick) continue;
          var st = pick.list[pick.i++];
          left--; count++;
          seats.push({ room: room.id, seat: r * room.cols + c + 1, row: r + 1, col: c + 1, st: st, code: pick.code });
          var rg = ranges[pick.code] = ranges[pick.code] || { code: pick.code, first: st.roll, last: st.roll, n: 0, branches: {} };
          rg.last = st.roll; rg.n++; rg.branches[st.branch + '-' + st.year] = 1;
        }
      }
      if (count) used.push({ room: room.id, capacity: room.rows * room.cols, seated: count, rows: room.rows, cols: room.cols, ranges: Object.keys(ranges).map(function (k) { var x = ranges[k]; x.branches = Object.keys(x.branches).join(', '); return x; }) });
    }
    return { seats: seats, used: used, unseated: left, mixed: groups.length > 1 };
  }

  /* ------------------------------------------------------------------ */
  /* MODULE 4: Seating Plan & Room Allocation                            */
  /* ------------------------------------------------------------------ */
  function runSeating(D) {
    var issues = [];
    var sessions = examSessions(D, issues);
    if (!sessions.length) throw userError('No exams found. Fill the Exam_Schedule tab (Date, Session, Branch, Year, Subject Code).');
    var rooms = examRooms(D);
    if (!rooms.length) throw userError('No exam rooms found. In the Rooms tab set Use For Exams = Yes and fill Exam Rows and Exam Columns.');
    var cap = rooms.reduce(function (a, r) { return a + r.rows * r.cols; }, 0);
    var rows = [], roomSummary = [], totalSeated = 0, totalUnseated = 0, roomsUsed = 0;
    sessions.forEach(function (e) {
      var res = seatSession(e, rooms);
      totalSeated += e.total - res.unseated; totalUnseated += res.unseated; roomsUsed += res.used.length;
      if (res.unseated) issues.push(issue('error', fmt(e.date) + ' ' + e.session + ': ' + res.unseated + ' students could not be seated. Add exam rooms or rows/columns in the Rooms tab (total exam seats: ' + cap + ', and the no-same-subject-neighbour rule needs spare seats).'));
      if (!res.mixed && e.total) issues.push(issue('info', fmt(e.date) + ' ' + e.session + ': only one subject is being written, so alternate seats are left empty to keep neighbours apart.'));
      res.seats.forEach(function (x) {
        rows.push({ 'Date': e.key, 'Session': e.session, 'Room': x.room, 'Seat No': x.seat, 'Row': x.row, 'Column': x.col, 'Roll No': x.st.roll, 'Branch': x.st.branch, 'Year': x.st.year, 'Subject Code': x.code, 'Status': 'Draft' });
      });
      res.used.forEach(function (u) {
        roomSummary.push({ date: e.key, session: e.session, time: [e.start, e.end].filter(Boolean).join(' - '), room: u.room, capacity: u.capacity, seated: u.seated, rows: u.rows, cols: u.cols, ranges: u.ranges });
      });
    });
    var subjects = {};
    sessions.forEach(function (e) { e.groups.forEach(function (g) { subjects[g.code] = g.subject; }); });
    if (!totalUnseated) issues.push(issue('info', 'Every student is seated with no same-subject neighbour on the left or in front.'));
    return {
      rows: rows, issues: issues,
      stats: { examSessions: sessions.length, studentsSeated: totalSeated, studentsUnseated: totalUnseated, roomAllocations: roomsUsed, examRoomsAvailable: rooms.length, totalExamSeats: cap },
      cards: [
        { label: 'Exam sessions', value: sessions.length, tone: 'neutral' },
        { label: 'Seats allotted', value: totalSeated, tone: 'ok' },
        { label: 'Unseated', value: totalUnseated, tone: totalUnseated ? 'bad' : 'ok' },
        { label: 'Room allocations', value: roomsUsed, tone: 'neutral' }
      ],
      extra: { roomSummary: roomSummary, subjects: subjects },
      summary: 'Seating plan prepared for ' + sessions.length + ' exam sessions: ' + totalSeated + ' seats allotted across ' + roomsUsed + ' room allocations' +
        (totalUnseated ? ', ' + totalUnseated + ' students still unseated.' : ', with no two same-subject students side by side or front to back.')
    };
  }

  /* ------------------------------------------------------------------ */
  /* MODULE 3: Duty & Invigilation Roster                                */
  /* ------------------------------------------------------------------ */
  function runDuty(D, opts) {
    var S = D.settings, issues = [];
    var sessions = examSessions(D, issues);
    if (!sessions.length) throw userError('No exams found. Fill the Exam_Schedule tab first.');
    var rooms = examRooms(D);
    if (!rooms.length) throw userError('No exam rooms found in the Rooms tab.');
    var perRoom = clamp(int(S.INVIGILATORS_PER_ROOM, 1), 1, 5);
    var reserve = clamp(int(S.RESERVE_INVIGILATORS_PER_SESSION, 1), 0, 10);
    var avoidSameDay = S.AVOID_SAME_DAY_DOUBLE_DUTY ? yes(S.AVOID_SAME_DAY_DOUBLE_DUTY) : true;
    var avoidOwn = S.AVOID_OWN_SUBJECT_DUTY ? yes(S.AVOID_OWN_SUBJECT_DUTY) : true;
    var rand = rng(int(opts.seed, 1) || 1);

    var F = facultyMap(D), N = normsMap(D);
    var fac = Object.keys(F).map(function (k) { return F[k]; }).filter(function (f) { return !f.exempt; });
    if (!fac.length) throw userError('No faculty available for duties. Fill the Faculty tab.');
    var teaches = {};
    D.Subjects.forEach(function (r) {
      splitList(v(r, 'Faculty ID', 'Faculty')).forEach(function (f) { (teaches[f] = teaches[f] || {})[v(r, 'Subject Code', 'Code')] = 1; });
    });
    var leave = {};
    D.Leave.forEach(function (r) {
      var st = v(r, 'Status');
      if (st && !/approved|sanctioned|yes/i.test(st)) return;
      var f = v(r, 'Faculty ID'), a = parseDate(v(r, 'From Date', 'From', 'Date')), b = parseDate(v(r, 'To Date', 'To')) || a;
      if (f && a) (leave[f] = leave[f] || []).push([a, b]);
    });
    function onLeave(f, d) { return (leave[f] || []).some(function (x) { return d >= x[0] && d <= x[1]; }); }

    var count = {}, dayCount = {}, rows = [], shortfalls = 0, ownSubject = 0, sameDay = 0, needed = 0;
    var tie = {}; fac.forEach(function (f) { tie[f.id] = rand(); });
    var limitOf = {}; fac.forEach(function (f) { limitOf[f.id] = dutyLimit(f, N); });

    sessions.forEach(function (e) {
      var seat = seatSession(e, rooms);
      var codes = e.groups.map(function (g) { return g.code; });
      var taken = {};
      var time = [e.start, e.end].filter(Boolean).join(' - ');
      function pick(roomId) {
        var best = null, bestScore = 0;
        fac.forEach(function (f) {
          if (taken[f.id] || onLeave(f.id, e.date) || (count[f.id] || 0) >= limitOf[f.id]) return;
          var own = avoidOwn && codes.some(function (c) { return teaches[f.id] && teaches[f.id][c]; });
          var dd = avoidSameDay && dayCount[f.id + '|' + e.key];
          var score = (count[f.id] || 0) * 10 - limitOf[f.id] * 0.5 + (dd ? 25 : 0) + (own ? 40 : 0) + tie[f.id];
          if (!best || score < bestScore) { best = f; bestScore = score; best._own = own; best._dd = dd; }
        });
        if (!best) {
          shortfalls++;
          issues.push(issue('error', 'No eligible invigilator for ' + roomId + ' on ' + fmt(e.date) + ' ' + e.session + ' (everyone is on leave, already on duty this session, or at their duty limit).'));
          return null;
        }
        if (best._own) { ownSubject++; issues.push(issue('warning', best.name + ' invigilates ' + roomId + ' on ' + fmt(e.date) + ' ' + e.session + ' while their own subject is being written (no other faculty was free).')); }
        if (best._dd) sameDay++;
        taken[best.id] = 1;
        count[best.id] = (count[best.id] || 0) + 1;
        dayCount[best.id + '|' + e.key] = 1;
        return best;
      }
      function push(roomId, role, f) {
        rows.push({ 'Date': e.key, 'Session': e.session, 'Time': time, 'Room': roomId, 'Role': role, 'Faculty ID': f ? f.id : '', 'Faculty Name': f ? f.name : 'UNASSIGNED', 'Department': f ? f.dept : '', 'Email': f ? f.email : '', 'Status': f ? 'Draft' : 'Needs attention' });
      }
      seat.used.forEach(function (u) {
        for (var k = 0; k < perRoom; k++) { needed++; push(u.room, 'Invigilator', pick(u.room)); }
      });
      for (var k = 0; k < reserve; k++) { needed++; push('Reserve', 'Reserve / Relief', pick('Reserve')); }
    });

    var onLeaveIds = Object.keys(leave);
    var counts = fac.map(function (f) { return { id: f.id, name: f.name, dept: f.dept, count: count[f.id] || 0, limit: limitOf[f.id] }; })
      .sort(function (a, b) { return b.count - a.count || (a.id < b.id ? -1 : 1); });
    var active = counts.filter(function (c) { return c.count > 0; });
    var maxC = counts.length ? counts[0].count : 0, minC = counts.length ? counts[counts.length - 1].count : 0;
    if (sameDay) issues.push(issue('info', sameDay + ' duties put a faculty member on both sessions of the same day (only where nobody else was free).'));
    if (!shortfalls) issues.push(issue('info', 'All ' + needed + ' duties assigned. Faculty on approved leave were skipped automatically (' + onLeaveIds.length + ' with leave records).'));
    var capacityTotal = fac.reduce(function (a, f) { return a + limitOf[f.id]; }, 0);
    if (capacityTotal < needed) issues.push(issue('warning', 'The duty limits allow only ' + capacityTotal + ' duties in total but ' + needed + ' are needed. Raise Max Exam Duties in Workload_Norms or add faculty.'));
    return {
      rows: rows, issues: issues,
      stats: { examSessions: sessions.length, dutiesNeeded: needed, dutiesAssigned: needed - shortfalls, unassigned: shortfalls, facultyOnDuty: active.length, maxDutiesPerPerson: maxC, minDutiesPerPerson: minC, ownSubjectCases: ownSubject, sameDayDoubleDuty: sameDay, invigilatorsPerRoom: perRoom, reservePerSession: reserve },
      cards: [
        { label: 'Duties assigned', value: (needed - shortfalls) + ' / ' + needed, tone: shortfalls ? 'bad' : 'ok' },
        { label: 'Faculty on duty', value: active.length, tone: 'neutral' },
        { label: 'Spread (min-max)', value: minC + ' - ' + maxC, note: 'duties per person', tone: maxC - minC <= 2 ? 'ok' : 'warn' },
        { label: 'Own-subject cases', value: ownSubject, tone: ownSubject ? 'warn' : 'ok' }
      ],
      extra: { facultyCounts: counts },
      summary: 'Invigilation roster prepared for ' + sessions.length + ' exam sessions: ' + (needed - shortfalls) + ' of ' + needed + ' duties assigned to ' + active.length +
        ' faculty (each person gets ' + minC + ' to ' + maxC + ' duties), respecting approved leave and duty limits.'
    };
  }

  /* ------------------------------------------------------------------ */
  /* MODULE 5: Workload & Balance Checker                                */
  /* ------------------------------------------------------------------ */
  function runWorkload(D) {
    var S = D.settings, issues = [];
    var F = facultyMap(D), N = normsMap(D);
    if (!Object.keys(F).length) throw userError('The Faculty tab is empty.');
    var maxFacDay = int(S.MAX_FACULTY_PERIODS_PER_DAY, 5);

    var alloc = {}, load = {};
    D.Subjects.forEach(function (r) {
      var ppw = int(v(r, 'Periods Per Week', 'Periods/Week'), 0);
      splitList(v(r, 'Faculty ID', 'Faculty')).forEach(function (f) {
        load[f] = (load[f] || 0) + ppw;
        (alloc[f] = alloc[f] || []).push({ cls: v(r, 'Class ID'), code: v(r, 'Subject Code'), name: v(r, 'Subject Name'), ppw: ppw, type: v(r, 'Type') });
      });
    });
    // From the saved timetable (if generated): heaviest day per faculty
    var perDay = {};
    D.Timetable_Draft.forEach(function (r) {
      splitList(v(r, 'Faculty ID')).forEach(function (f) {
        var k = f + '|' + v(r, 'Day');
        perDay[k] = (perDay[k] || 0) + 1;
      });
    });
    var maxDay = {};
    Object.keys(perDay).forEach(function (k) { var f = k.split('|')[0]; maxDay[f] = Math.max(maxDay[f] || 0, perDay[k]); });
    var hasTT = D.Timetable_Draft.length > 0;
    if (!hasTT) issues.push(issue('info', 'No saved timetable found, so "Max Periods In A Day" is blank. Generate the timetable first for the daily check.'));
    var duties = {};
    D.Duty_Roster.forEach(function (r) { var f = v(r, 'Faculty ID'); if (f) duties[f] = (duties[f] || 0) + 1; });
    if (!D.Duty_Roster.length) issues.push(issue('info', 'No saved duty roster found, so exam duties are counted as 0. Generate the roster first for the duty check.'));

    var list = Object.keys(F).map(function (id) {
      var f = F[id], n = normFor(N, f.desig);
      if (n.missing && f.desig) issues.push(issue('warning', 'Designation "' + f.desig + '" (' + f.name + ') is not in Workload_Norms, so no limits were applied.'));
      var tp = load[id] || 0, total = tp + f.external;
      return { f: f, n: n, tp: tp, total: total, duties: duties[id] || 0, limit: dutyLimit(f, N), maxDay: maxDay[id] || 0 };
    });

    // Suggestions: move one allocation from overloaded to a same-department colleague with headroom
    var virtual = {}; list.forEach(function (x) { virtual[x.f.id] = x.total; });
    var sugg = {};
    function add(id, s) { (sugg[id] = sugg[id] || []).push(s); }
    list.filter(function (x) { return x.total > x.n.max; }).sort(function (a, b) { return (b.total - b.n.max) - (a.total - a.n.max); }).forEach(function (x) {
      var excess = x.total - x.n.max;
      var options = (alloc[x.f.id] || []).slice().sort(function (a, b) { return a.ppw - b.ppw; });
      var chosen = options.filter(function (o) { return o.ppw >= excess; })[0] || options[options.length - 1];
      if (!chosen) { add(x.f.id, 'Reduce external load by ' + excess + ' periods.'); return; }
      var recv = list.filter(function (y) { return y !== x && nk(y.f.dept) === nk(x.f.dept) && virtual[y.f.id] + chosen.ppw <= y.n.max; })
        .sort(function (a, b) { return (virtual[a.f.id] - a.n.min) - (virtual[b.f.id] - b.n.min); })[0];
      if (recv) {
        add(x.f.id, 'Move ' + chosen.code + ' ' + chosen.name + ' (' + chosen.cls + ', ' + chosen.ppw + ' p/w) to ' + recv.f.name + ' (' + recv.f.id + ', ' + virtual[recv.f.id] + ' -> ' + (virtual[recv.f.id] + chosen.ppw) + ').');
        add(recv.f.id, 'Can take ' + chosen.code + ' (' + chosen.cls + ', ' + chosen.ppw + ' p/w) from ' + x.f.name + '.');
        virtual[recv.f.id] += chosen.ppw; virtual[x.f.id] -= chosen.ppw;
      } else add(x.f.id, 'Over by ' + excess + ' periods; no colleague in ' + x.f.dept + ' has room. Consider a guest faculty or reducing external load.');
    });
    list.filter(function (x) { return x.total < x.n.min && !sugg[x.f.id]; }).forEach(function (x) {
      add(x.f.id, 'Add ' + (x.n.min - x.total) + '+ periods (tutorials, remedial classes or another section).');
    });

    var rows = [], over = 0, under = 0, ok = 0, dutyOver = 0, heavyDay = 0;
    list.sort(function (a, b) { return (a.f.dept < b.f.dept ? -1 : a.f.dept > b.f.dept ? 1 : 0) || (a.f.id < b.f.id ? -1 : 1); }).forEach(function (x) {
      var st = [];
      if (x.total > x.n.max) { st.push('Overloaded'); over++; }
      else if (x.total < x.n.min) { st.push('Underloaded'); under++; }
      if (x.duties > x.limit) { st.push('Duty overload'); dutyOver++; }
      if (hasTT && x.maxDay > maxFacDay) { st.push('Heavy day'); heavyDay++; }
      if (!st.length) { st.push('Balanced'); ok++; }
      rows.push({
        'Faculty ID': x.f.id, 'Faculty Name': x.f.name, 'Department': x.f.dept, 'Designation': x.f.desig,
        'Timetable Periods': x.tp, 'External Periods': x.f.external, 'Total Periods': x.total,
        'Norm Min': x.n.missing ? '' : x.n.min, 'Norm Max': x.n.missing ? '' : x.n.max,
        'Max Periods In A Day': hasTT ? x.maxDay : '', 'Exam Duties': x.duties, 'Duty Limit': x.limit,
        'Status': st.join(' + '), 'Suggestion': (sugg[x.f.id] || []).join(' ')
      });
      if (x.total > x.n.max) issues.push(issue('warning', x.f.name + ' (' + x.f.id + ') has ' + x.total + ' periods/week, above the ' + x.f.desig + ' maximum of ' + x.n.max + '.'));
      if (x.total < x.n.min) issues.push(issue('warning', x.f.name + ' (' + x.f.id + ') has ' + x.total + ' periods/week, below the ' + x.f.desig + ' minimum of ' + x.n.min + '.'));
      if (x.duties > x.limit) issues.push(issue('warning', x.f.name + ' has ' + x.duties + ' exam duties (limit ' + x.limit + ').'));
    });
    var avg = list.length ? Math.round(list.reduce(function (a, x) { return a + x.total; }, 0) / list.length * 10) / 10 : 0;
    return {
      rows: rows, issues: issues,
      stats: { faculty: list.length, balanced: ok, overloaded: over, underloaded: under, dutyOverload: dutyOver, heavyDays: heavyDay, averagePeriodsPerWeek: avg, timetableUsed: hasTT, dutyRosterUsed: D.Duty_Roster.length > 0 },
      cards: [
        { label: 'Balanced', value: ok, tone: 'ok' },
        { label: 'Overloaded', value: over, tone: over ? 'bad' : 'ok' },
        { label: 'Underloaded', value: under, tone: under ? 'warn' : 'ok' },
        { label: 'Avg periods / week', value: avg, tone: 'neutral' }
      ],
      extra: {},
      summary: 'Workload checked for ' + list.length + ' faculty: ' + ok + ' balanced, ' + over + ' overloaded, ' + under + ' underloaded' +
        (dutyOver ? ', ' + dutyOver + ' over their exam-duty limit' : '') + '. Average teaching load is ' + avg + ' periods per week.'
    };
  }

  /* ------------------------------------------------------------------ */
  /* Prompt for Gemini: explain only, never recalculate                  */
  /* ------------------------------------------------------------------ */
  function buildPrompt(module, res, S) {
    var audience = { calendar: 'Dean Academics and HoDs', timetable: 'HoD and Dean Academics', duty: 'Exam Cell and HoDs', seating: 'Exam Cell', workload: 'HoD' }[module];
    var issues = res.issues.slice(0, 40).map(function (i) { return '- [' + i.level.toUpperCase() + '] ' + i.message; }).join('\n') || '- none';
    var extra = '';
    if (module === 'seating') extra = 'Room summary (first 20):\n' + res.extra.roomSummary.slice(0, 20).map(function (r) {
      return '- ' + r.date + ' ' + r.session + ' ' + r.room + ': ' + r.seated + '/' + r.capacity + ' seated; ' + r.ranges.map(function (g) { return g.code + ' ' + g.first + '-' + g.last + ' (' + g.n + ')'; }).join(', ');
    }).join('\n');
    if (module === 'duty') extra = 'Duties per faculty: ' + res.extra.facultyCounts.map(function (c) { return c.name + ' ' + c.count + '/' + c.limit; }).join('; ');
    if (module === 'workload') extra = 'Rows needing attention:\n' + res.rows.filter(function (r) { return r.Status !== 'Balanced'; }).slice(0, 25).map(function (r) {
      return '- ' + r['Faculty Name'] + ' (' + r.Designation + ', ' + r.Department + '): ' + r['Total Periods'] + ' p/w, norm ' + r['Norm Min'] + '-' + r['Norm Max'] + ', duties ' + r['Exam Duties'] + '/' + r['Duty Limit'] + ', status ' + r.Status + '. Solver suggestion: ' + (r.Suggestion || 'none');
    }).join('\n');
    if (module === 'calendar') extra = 'Instruction days by weekday: ' + JSON.stringify(res.stats.instructionDaysByWeekday);
    return [
      'You are the AI assistant inside the Smart Scheduling & Resource Allocation agent of ' + (S.INSTITUTE_NAME || 'the institute') + ' (' + (S.ACADEMIC_YEAR || '') + ' ' + (S.SEMESTER || '') + ').',
      'STRICT RULES:',
      '- A deterministic solver has ALREADY produced the result below. Do NOT recalculate, change or invent any numbers, dates, names, rooms or allocations. Use only the facts given.',
      '- If something is not in the data, say it is not available. Never guess.',
      '- Write for the ' + audience + ' in plain, simple English. Use short headings and bullet points (Markdown).',
      '',
      'MODULE: ' + MODULE_LABELS[module],
      'SOLVER SUMMARY: ' + res.summary,
      'SOLVER STATISTICS (JSON): ' + JSON.stringify(res.stats),
      'ISSUES FOUND BY THE SOLVER:',
      issues,
      extra,
      '',
      'Write these sections:',
      '### Summary - 2 to 3 sentences on what was generated.',
      '### Issues and why they happened - explain each error/warning simply (write "No issues" if there are none).',
      '### Suggested actions - concrete steps, e.g. which Google Sheet tab/column to change before re-running.',
      '### Draft notice - a short, formal notice (max 120 words) to send to staff AFTER the HoD/Dean approves.',
      'Keep the whole answer under 350 words.'
    ].join('\n');
  }

  /* ------------------------------------------------------------------ */
  /* Public entry point                                                  */
  /* ------------------------------------------------------------------ */
  function run(module, rawData, opts) {
    opts = opts || {};
    module = nk(module);
    var started = Date.now();
    if (!OUTPUT[module]) return { ok: false, module: module, error: 'Unknown module "' + module + '". Use one of: ' + Object.keys(OUTPUT).join(', ') };
    try {
      var D = prepare(rawData);
      var res = { calendar: runCalendar, timetable: runTimetable, duty: runDuty, seating: runSeating, workload: runWorkload }[module](D, opts);
      var headers = OUTPUT[module].headers;
      var counts = { error: 0, warning: 0, info: 0 };
      res.issues.forEach(function (i) { counts[i.level] = (counts[i.level] || 0) + 1; });
      return {
        ok: true,
        module: module,
        label: MODULE_LABELS[module],
        targetSheet: OUTPUT[module].sheet,
        headers: headers,
        rows: res.rows,
        writeValues: [headers].concat(res.rows.map(function (r) { return headers.map(function (h) { return r[h] === undefined || r[h] === null ? '' : r[h]; }); })),
        stats: res.stats,
        cards: res.cards,
        issues: res.issues,
        issueCounts: counts,
        extra: res.extra,
        summary: res.summary,
        prompt: buildPrompt(module, res, D.settings),
        engineVersion: VERSION,
        solverMs: Date.now() - started,
        generatedAt: new Date().toISOString()
      };
    } catch (e) {
      return { ok: false, module: module, error: e.userMessage || ('Engine error: ' + (e && e.message ? e.message : String(e))) };
    }
  }

  return {
    VERSION: VERSION, MODULE_LABELS: MODULE_LABELS, OUTPUT: OUTPUT, LOG_SHEETS: LOG_SHEETS, INPUT_SHEETS: INPUT_SHEETS,
    run: run, valuesToRows: valuesToRows, parseDate: parseDate, ymd: ymd, fmt: fmt
  };
})();


// ===================== n8n wrapper =====================
const req = $('Validate Request').first().json;
const resp = $input.first().json;
if (resp.error || !resp.valueRanges) {
  const d = resp.error ? (resp.error.message || JSON.stringify(resp.error)) : JSON.stringify(resp);
  return [{ json: { ok: false, module: req.module, error: 'Could not read the Google Sheet. Check SHEET_ID in the Config node, the Google Sheets credential on the HTTP nodes, and that every tab from the template exists. Details: ' + String(d).slice(0, 400) } }];
}
const data = {};
for (const vr of resp.valueRanges) {
  const name = String(vr.range || '').split('!')[0].replace(/^'|'$/g, '');
  data[name] = VajraEngine.valuesToRows(vr.values || []);
}
const result = VajraEngine.run(req.module, data, Object.assign({}, req.options, { isSchedule: req.isSchedule }));
return [{ json: result }];