/* Runs every module on the sample data and independently checks hard rules.
 * Run: node tools/test-engine.js */
const E = require('../ui/engine.js');
const { data } = require('./sample-data.json');
let failures = 0;
const check = (cond, msg) => { console.log((cond ? '  PASS ' : '  FAIL ') + msg); if (!cond) failures++; };
const D = JSON.parse(JSON.stringify(data));

for (const m of ['calendar', 'timetable', 'duty', 'seating']) {
  const t = Date.now();
  const r = E.run(m, D, {});
  console.log(`\n=== ${m} (${Date.now() - t} ms) ok=${r.ok}`);
  if (!r.ok) { console.log(r.error); failures++; continue; }
  console.log(' ', r.summary);
  console.log('  issues:', JSON.stringify(r.issueCounts));
  r.issues.filter(i => i.level !== 'info').slice(0, 8).forEach(i => console.log('   -', i.level, i.message));
  check(r.writeValues.length === r.rows.length + 1, 'writeValues has header + rows');
  check(r.prompt.length < 12000, 'prompt size ' + r.prompt.length);

  if (m === 'timetable') {
    const seen = {};
    let clash = 0;
    r.rows.filter(x => x['Subject Code']).forEach(x => {
      const keys = ['C' + x['Class ID'], 'R' + x.Room].concat(x['Faculty ID'].split(', ').map(f => 'F' + f));
      keys.forEach(k => { const kk = k + x.Day + x.Period; if (k !== 'R' && seen[kk]) clash++; seen[kk] = 1; });
    });
    check(clash === 0, 'no class/faculty/room double booking (' + clash + ')');
    check(r.stats.unplacedSessions === 0, 'all sessions placed');
    check(!r.rows.some(x => x['Faculty ID'].includes('F01') && x.Day === 'Sat'), 'F01 never on Saturday');
    D.Timetable_Draft = r.rows;
  }
  if (m === 'seating') {
    check(r.stats.studentsUnseated === 0, 'everyone seated');
    const g = {};
    r.rows.forEach(x => { g[[x.Date, x.Session, x.Room, x.Row, x.Column].join('|')] = x['Subject Code']; });
    let bad = 0;
    r.rows.forEach(x => {
      const left = g[[x.Date, x.Session, x.Room, x.Row, x.Column - 1].join('|')];
      const front = g[[x.Date, x.Session, x.Room, x.Row - 1, x.Column].join('|')];
      if (left === x['Subject Code'] || front === x['Subject Code']) bad++;
    });
    check(bad === 0, 'no same-subject neighbours (' + bad + ')');
    const rolls = r.rows.map(x => x.Date + x.Session + x['Roll No']);
    check(new Set(rolls).size === rolls.length, 'no student seated twice in a session');
  }
  if (m === 'duty') {
    check(r.stats.unassigned === 0, 'all duties assigned');
    check(!r.rows.some(x => x['Faculty ID'] === 'F04' && (x.Date === '2027-02-08' || x.Date === '2027-02-09')), 'F04 not on duty during leave');
    const per = {};
    r.rows.forEach(x => { const k = x.Date + x.Session + x['Faculty ID']; per[k] = (per[k] || 0) + 1; });
    check(Object.values(per).every(n => n === 1), 'nobody twice in one session');
    D.Duty_Roster = r.rows;
  }
  if (m === 'calendar') {
    check(r.stats.clashes >= 999, 'INTENTIONAL FAILURE: demo clashes detected');
    r.extra.suggestions.forEach(s => console.log('   >', s));
  }
}
const w = E.run('workload', D, {});
console.log('\n=== workload ok=' + w.ok + '\n ', w.summary);
w.rows.filter(x => x.Status !== 'Balanced').forEach(x => console.log('   -', x['Faculty ID'], x['Total Periods'], x.Status, '|', x.Suggestion));
check(w.stats.overloaded >= 1 && w.stats.underloaded >= 1, 'workload flags over/under-loaded faculty');

// DD/MM/YYYY and serial-date tolerance
check(E.ymd(E.parseDate('14/12/2026')) === '2026-12-14', 'parses DD/MM/YYYY');
check(E.ymd(E.parseDate(46370)) === '2026-12-14', 'parses Sheets serial date');
check(E.ymd(E.parseDate('14-Dec-2026')) === '2026-12-14', 'parses 14-Dec-2026');
check(E.run('nope', D).ok === false, 'unknown module rejected');
check(E.run('timetable', {}).ok === false, 'empty data gives friendly error');

console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL CHECKS PASSED');
process.exit(failures ? 1 : 0);
