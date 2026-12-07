/* Simulates the n8n Code nodes locally with mocked $input / $() and fake Google API replies.
 * Run: node tools/simulate-workflow.js */
const wf = require('../n8n/Vajra_VIIT_Smart_Scheduling_Agent.json');
const { data, outputs } = require('./sample-data.json');
let fails = 0;
const ok = (c, m) => { console.log((c ? '  PASS ' : '  FAIL ') + m); if (!c) fails++; };

const node = n => wf.nodes.find(x => x.name === n);
// Mimic n8n Cloud's secure sandbox, which silently ignores Object.defineProperty
Object.defineProperty = function (o) { return o; };
function runCode(name, input, ctx) {
  const js = node(name).parameters.jsCode;
  const $input = { first: () => ({ json: input }), all: () => [{ json: input }] };
  const $ = n => { if (!(n in ctx)) throw new Error('Node ' + n + ' has not run'); return { first: () => ({ json: ctx[n] }), all: () => [{ json: ctx[n] }] }; };
  const fn = new Function('$input', '$', js);
  const out = fn($input, $);
  ctx[name] = out[0] && out[0].json;
  return out;
}
const toValues = rows => { if (!rows.length) return []; const h = Object.keys(rows[0]); return [h].concat(rows.map(r => h.map(k => String(r[k])))); };
const sheets = Object.assign({}, data, Object.fromEntries(Object.keys(outputs).map(k => [k, []])));
const batch = names => ({ valueRanges: names.map(n => ({ range: `'${n}'!A1:Z1000`, values: toValues(sheets[n] || []) })) });

const cfg = { SHEET_ID: 'https://docs.google.com/spreadsheets/d/1AbC_dEf-123/edit#gid=0', ACCESS_KEY: 'k', HOD_EMAIL: 'hod@x.edu', NOTICE_TO: 'all@x.edu', TEST_MODE: 'true' };
const hook = body => Object.assign({ headers: {}, body }, cfg);

// Validation lane
let ctx = { Config: cfg };
ok(runCode('Validate Request', hook({ action: 'run', module: 'timetable', key: 'bad' }), ctx)[0].json.routeIndex === 4, 'wrong key -> deny');
ok(ctx['Validate Request'].sheetId === '1AbC_dEf-123', 'sheet id extracted from URL');
ok(runCode('Validate Request', hook({ action: 'getData', sheet: 'Secret', key: 'k' }), ctx)[0].json.routeIndex === 4, 'unknown tab -> deny');
ok(runCode('Validate Request', Object.assign({ timestamp: 'x' }, cfg), ctx)[0].json.module === 'workload', 'schedule trigger -> workload');

// RUN lane for every module
for (const m of ['calendar', 'timetable', 'duty', 'seating', 'workload']) {
  ctx = { Config: cfg };
  runCode('Validate Request', hook({ action: 'run', module: m, key: 'k', options: { seed: 3 } }), ctx);
  const names = node('Read All Sheets').parameters.url.match(/ranges=(\w+)/g).map(s => s.slice(7));
  const eng = runCode('Scheduling Engine', batch(names), ctx)[0].json;
  ok(eng.ok, m + ': engine ok - ' + (eng.summary || eng.error));
  if (!eng.ok) continue;
  sheets[eng.targetSheet] = eng.rows;          // pretend Write Output Tab succeeded
  ctx['Write Output Tab'] = { spreadsheetId: 'x', updatedRows: eng.rows.length };
  const resp = runCode('Build Response', { text: '### Summary\nAI text' }, ctx)[0].json;
  ok(resp.ok && resp.saved && resp.rows.length === eng.rows.length && resp.logValues[0].length === 5, m + ': response built (' + resp.rows.length + ' rows)');
  const r2 = runCode('Build Response', { error: { message: 'API key invalid' } }, ctx)[0].json;
  ok(/unavailable/.test(r2.ai), m + ': graceful when Gemini fails');
}
// Sheet read failure
ctx = { Config: cfg };
runCode('Validate Request', hook({ action: 'run', module: 'timetable', key: 'k' }), ctx);
ok(runCode('Scheduling Engine', { error: { message: 'Unable to parse range: Leave' } }, ctx)[0].json.ok === false, 'missing tab -> friendly error');

// GET DATA lane
ctx = { Config: cfg };
runCode('Validate Request', hook({ action: 'getData', sheet: 'Timetable_Draft', key: 'k' }), ctx);
const pk = runCode('Pack Rows', { range: 'Timetable_Draft!A1:K300', values: toValues(sheets.Timetable_Draft) }, ctx)[0].json;
ok(pk.ok && pk.rows.length === sheets.Timetable_Draft.length, 'getData packs ' + pk.rows.length + ' rows');
ok(runCode('Pack Rows', { range: 'Run_Log!A1:E1', values: [['Timestamp']] }, ctx)[0].json.rows.length === 0, 'getData on empty tab');

// APPROVE lane
ctx = { Config: cfg };
runCode('Validate Request', hook({ action: 'approve', module: 'duty', key: 'k', approver: 'Dr. HoD', comments: 'ok' }), ctx);
const pa = runCode('Prepare Approval', batch(['Settings', 'Faculty', 'Duty_Roster']), ctx)[0].json;
ok(pa.personal.length > 0 && pa.personal.every(p => p.to === 'hod@x.edu'), 'test mode routes ' + pa.personal.length + ' duty emails to HoD');
console.log('    sample duty email:\n      ' + pa.personal[0].body.split('\n').slice(0, 6).join('\n      '));
ctx['Log Approval'] = { updates: {} };
const ar = runCode('Approval Response', { text: 'Dear Faculty, ...' }, ctx)[0].json;
ok(ar.ok && ar.logged, 'approval response');
ok(runCode('Personal Duty Emails', {}, ctx).length === pa.personal.length, 'one email item per faculty');

// PING
ctx = { Config: cfg };
runCode('Validate Request', hook({ action: 'ping', key: 'k' }), ctx);
const pg = runCode('Ping Info', { range: 'Settings!A1:C20', values: toValues(sheets.Settings) }, ctx)[0].json;
ok(pg.ok && pg.institute.includes('Vignan'), 'ping reads Settings: ' + pg.institute);

// Wiring sanity
const names = new Set(wf.nodes.map(n => n.name));
let badLinks = 0;
for (const [from, types] of Object.entries(wf.connections)) {
  if (!names.has(from)) badLinks++;
  for (const outs of Object.values(types)) for (const o of outs) for (const c of o) if (!names.has(c.node)) badLinks++;
}
ok(badLinks === 0, 'all connections point at existing nodes');
ok(wf.nodes.length === names.size, 'node names unique');

console.log(fails ? `\n${fails} FAILURE(S)` : '\nWORKFLOW SIMULATION PASSED');
process.exit(fails ? 1 : 0);
