/* Builds the importable n8n workflow JSON with the scheduling engine embedded.
 * Run: node tools/build-workflow.js  ->  n8n/Vajra_VIIT_Smart_Scheduling_Agent.json */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const E = require('../ui/engine.js');

const root = path.join(__dirname, '..');
const engineSrc = fs.readFileSync(path.join(root, 'ui', 'engine.js'), 'utf8')
  .split('\n').filter(l => !l.startsWith('/*EXPORT*/')).join('\n');

const nodes = [];
const connections = {};
const id = () => crypto.randomUUID();
const SHEETS_API = "=https://sheets.googleapis.com/v4/spreadsheets/{{ $('Validate Request').first().json.sheetId }}";
const CORS = { responseHeaders: { entries: [{ name: 'Access-Control-Allow-Origin', value: '*' }] } };

function add(node) { nodes.push(Object.assign({ id: id() }, node)); return node.name; }
function link(from, to, outIndex = 0, type = 'main') {
  connections[from] = connections[from] || {};
  const arr = connections[from][type] = connections[from][type] || [];
  while (arr.length <= outIndex) arr.push([]);
  arr[outIndex].push({ node: to, type, index: 0 });
}
const code = (name, js, pos, extra = {}) => add(Object.assign({ name, type: 'n8n-nodes-base.code', typeVersion: 2, position: pos, parameters: { jsCode: js } }, extra));
const http = (name, method, url, pos, body) => add({
  name, type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: pos, onError: 'continueRegularOutput',
  parameters: Object.assign({ method, url, authentication: 'predefinedCredentialType', nodeCredentialType: 'googleSheetsOAuth2Api', options: {} },
    body ? { sendBody: true, specifyBody: 'json', jsonBody: body } : {})
});
const respond = (name, pos, responseCode = 200) => add({
  name, type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.1, position: pos,
  parameters: { respondWith: 'firstIncomingItem', options: Object.assign({ responseCode }, CORS) }
});
const switchExpr = (name, outputs, expr, pos) => add({
  name, type: 'n8n-nodes-base.switch', typeVersion: 3.2, position: pos,
  parameters: { mode: 'expression', numberOutputs: outputs, output: expr, options: {} }
});
const gmail = (name, pos, sendTo, subject, message) => add({
  name, type: 'n8n-nodes-base.gmail', typeVersion: 2.1, position: pos, onError: 'continueRegularOutput',
  parameters: { sendTo, subject, emailType: 'text', message, options: { appendAttribution: false } }
});
const llm = (chainName, modelName, pos) => {
  add({ name: chainName, type: '@n8n/n8n-nodes-langchain.chainLlm', typeVersion: 1.5, position: pos, onError: 'continueRegularOutput',
    parameters: { promptType: 'define', text: '={{ $json.prompt }}' } });
  add({ name: modelName, type: '@n8n/n8n-nodes-langchain.lmChatGoogleGemini', typeVersion: 1, position: [pos[0] + 20, pos[1] + 200],
    parameters: { modelName: 'models/gemini-2.5-flash', options: { temperature: 0.3, maxOutputTokens: 2048 } } });
  link(modelName, chainName, 0, 'ai_languageModel');
};
const sticky = (content, pos, w, h, color) => add({ name: 'Note ' + (nodes.length + 1), type: 'n8n-nodes-base.stickyNote', typeVersion: 1, position: pos, parameters: { content, width: w, height: h, color } });

/* ------------------------------ notes ------------------------------ */
sticky(`## ⚙️ SETUP (5 minutes)
1. Open **Config** → paste your **Google Sheet ID** (or full URL), set ACCESS_KEY, HOD_EMAIL, NOTICE_TO.
2. Every **blue HTTP node** → Credential: *Google Sheets OAuth2 API* (Sign in with Google).
3. **Gemini (Explain)** & **Gemini (Notice)** → Credential: *Google Gemini (PaLM) API* (key from aistudio.google.com).
4. **Gmail** nodes → Credential: *Gmail OAuth2*.
5. Save → toggle **Active/Publish** → copy the **Production URL** from the Webhook node into the UI ⚙️ Settings.

Keep TEST_MODE = true until the HoD approves a pilot — all emails then go only to HOD_EMAIL.`, [-420, -420], 560, 380, 4);
sticky(`### ▶ RUN a module
Reads all tabs in ONE call → the **Scheduling Engine** (deterministic solver, no AI) computes the result → writes the draft tab → **Gemini** only explains it → reply to the UI + Run_Log.`, [880, -420], 760, 170, 5);
sticky(`### 📄 GET DATA\nReturns any tab as JSON for the UI.`, [880, 860], 420, 110, 6);
sticky(`### ✅ APPROVE & PUBLISH\nLogs the approval → Gemini drafts the notice → emails it. For the duty roster, each faculty member also gets their own duties by email.`, [880, 1130], 760, 130, 3);
sticky(`### 🔌 PING / ❌ DENY\nConnection test from the UI, and the reply for a wrong key or a bad request.`, [880, 1600], 420, 110, 7);

/* ------------------------------ triggers ------------------------------ */
add({ name: 'Webhook', type: 'n8n-nodes-base.webhook', typeVersion: 2, position: [-380, 200], webhookId: id(),
  parameters: { httpMethod: 'POST', path: 'vajra-scheduler', responseMode: 'responseNode', options: { allowedOrigins: '*' } } });
add({ name: 'Weekly Workload Check', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [-380, 420],
  parameters: { rule: { interval: [{ field: 'weeks', triggerAtDay: [1], triggerAtHour: 8 }] } } });

add({ name: 'Config', type: 'n8n-nodes-base.set', typeVersion: 3.4, position: [-140, 300],
  parameters: {
    assignments: { assignments: [
      { id: id(), name: 'SHEET_ID', value: 'PASTE_YOUR_GOOGLE_SHEET_ID_HERE', type: 'string' },
      { id: id(), name: 'ACCESS_KEY', value: 'viit-2026-change-me', type: 'string' },
      { id: id(), name: 'HOD_EMAIL', value: 'hod@example.edu', type: 'string' },
      { id: id(), name: 'NOTICE_TO', value: 'faculty@example.edu', type: 'string' },
      { id: id(), name: 'TEST_MODE', value: 'true', type: 'string' }
    ] },
    includeOtherFields: true, options: {}
  } });
link('Webhook', 'Config');
link('Weekly Workload Check', 'Config');

code('Validate Request', `// Checks the access key and decides which lane to run
const item = $input.first().json;
const isSchedule = !item.body && !item.headers;           // started by the weekly schedule
const body = isSchedule ? { action: 'run', module: 'workload' } : (item.body || {});
const MODULES = ${JSON.stringify(Object.keys(E.OUTPUT))};
const READABLE = ${JSON.stringify(E.INPUT_SHEETS.concat(Object.values(E.OUTPUT).map(o => o.sheet), Object.keys(E.LOG_SHEETS)))};
const raw = String(item.SHEET_ID || '').trim();
const m = raw.match(/\\/d\\/([a-zA-Z0-9_-]+)/);
const sheetId = m ? m[1] : raw;
const out = {
  isSchedule, sheetId,
  action: String(body.action || ''),
  module: String(body.module || '').toLowerCase(),
  sheet: String(body.sheet || ''),
  options: (body.options && typeof body.options === 'object') ? body.options : {},
  approver: String(body.approver || '').slice(0, 120),
  comments: String(body.comments || '').slice(0, 1000)
};
const deny = (msg) => [{ json: { ...out, ok: false, routeIndex: 4, error: msg } }];
if (!sheetId || sheetId.includes('PASTE')) return deny('Setup incomplete: open the "Config" node in n8n and paste your Google Sheet ID.');
if (!isSchedule && String(body.key || '') !== String(item.ACCESS_KEY || '')) return deny('Wrong access key. The key in the UI Settings must match ACCESS_KEY in the n8n Config node.');
if (out.action === 'run') return MODULES.includes(out.module) ? [{ json: { ...out, ok: true, routeIndex: 0 } }] : deny('Unknown module "' + out.module + '".');
if (out.action === 'getData') return READABLE.includes(out.sheet) ? [{ json: { ...out, ok: true, routeIndex: 1 } }] : deny('Tab not allowed: "' + out.sheet + '".');
if (out.action === 'approve') {
  if (!MODULES.includes(out.module)) return deny('Unknown module "' + out.module + '".');
  if (!out.approver) return deny('Please enter the approver name.');
  return [{ json: { ...out, ok: true, routeIndex: 2 } }];
}
if (out.action === 'ping') return [{ json: { ...out, ok: true, routeIndex: 3 } }];
return deny('Unknown action "' + out.action + '". Use run, getData, approve or ping.');`, [80, 300]);
link('Config', 'Validate Request');

switchExpr('Route', 5, '={{ $json.routeIndex }}', [300, 300]);
link('Validate Request', 'Route');

/* ------------------------------ RUN lane ------------------------------ */
const inputRanges = E.INPUT_SHEETS.concat(['Timetable_Draft', 'Duty_Roster']).map(s => 'ranges=' + s).join('&');
http('Read All Sheets', 'GET', SHEETS_API + '/values:batchGet?' + inputRanges + '&valueRenderOption=FORMATTED_VALUE', [560, -100]);
link('Route', 'Read All Sheets', 0);

code('Scheduling Engine', engineSrc + `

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
return [{ json: result }];`, [780, -100]);
link('Read All Sheets', 'Scheduling Engine');

switchExpr('Engine OK?', 2, '={{ $json.ok ? 0 : 1 }}', [1000, -100]);
link('Scheduling Engine', 'Engine OK?');

http('Clear Output Tab', 'POST', SHEETS_API + "/values/{{ $json.targetSheet }}:clear", [1240, -240]);
http('Write Output Tab', 'PUT', SHEETS_API + "/values/{{ $('Scheduling Engine').first().json.targetSheet }}?valueInputOption=RAW",
  [1460, -240], "={{ JSON.stringify({ values: $('Scheduling Engine').first().json.writeValues }) }}");
link('Engine OK?', 'Clear Output Tab', 0);
link('Clear Output Tab', 'Write Output Tab');

llm('AI Explain', 'Gemini (Explain)', [1240, -20]);
link('Engine OK?', 'AI Explain', 0);

respond('Respond Engine Error', [1240, 380], 400);
link('Engine OK?', 'Respond Engine Error', 1);

code('Build Response', `const e = $('Scheduling Engine').first().json;
const req = $('Validate Request').first().json;
const ai = $input.first().json || {};
let aiText = ai.text || (ai.response && ai.response.text) || '';
if (!aiText) {
  const err = ai.error ? (ai.error.message || JSON.stringify(ai.error)) : 'empty reply';
  aiText = '⚠️ AI explanation unavailable (' + String(err).slice(0, 300) + '). Check the Gemini credential in n8n. The solver result itself is complete and valid.';
}
let saved = true, saveError = null;
try {
  const w = $('Write Output Tab').first().json;
  if (w.error) { saved = false; saveError = w.error.message || JSON.stringify(w.error); }
} catch (x) { saved = false; saveError = 'Write step did not run'; }
const now = new Date().toISOString();
const errors = (e.issues || []).filter(i => i.level === 'error').length;
return [{ json: {
  ok: true, module: e.module, label: e.label, targetSheet: e.targetSheet, saved, saveError,
  generatedAt: now, stats: e.stats, cards: e.cards, issues: e.issues, issueCounts: e.issueCounts,
  extra: e.extra, summary: e.summary, ai: aiText, headers: e.headers, rows: e.rows, solverMs: e.solverMs,
  isSchedule: req.isSchedule,
  logValues: [[now, e.label, errors ? 'Needs attention (' + errors + ' errors)' : 'OK', e.summary, aiText.slice(0, 40000)]]
} }];`, [1500, -20]);
link('AI Explain', 'Build Response');

switchExpr('Scheduled Run?', 2, '={{ $json.isSchedule ? 0 : 1 }}', [1720, -60]);
link('Build Response', 'Scheduled Run?');
gmail('Email HoD (Weekly)', [1960, -180], "={{ $('Config').first().json.HOD_EMAIL }}",
  "=Weekly faculty workload check - {{ $now.toFormat('dd LLL yyyy') }}",
  "={{ $json.summary + '\\n\\n' + $json.ai + '\\n\\nFull report (Workload_Report tab): https://docs.google.com/spreadsheets/d/' + $('Validate Request').first().json.sheetId }}");
respond('Respond Result', [1960, 0]);
link('Scheduled Run?', 'Email HoD (Weekly)', 0);
link('Scheduled Run?', 'Respond Result', 1);

http('Log Run', 'POST', SHEETS_API + '/values/Run_Log:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS', [1720, 180],
  "={{ JSON.stringify({ values: $('Build Response').first().json.logValues }) }}");
link('Build Response', 'Log Run');

/* ------------------------------ GET DATA lane ------------------------------ */
http('Read One Tab', 'GET', SHEETS_API + '/values/{{ $json.sheet }}?valueRenderOption=FORMATTED_VALUE', [560, 1000]);
link('Route', 'Read One Tab', 1);
code('Pack Rows', `const req = $('Validate Request').first().json;
const r = $input.first().json;
if (r.error || !('range' in r)) {
  const d = r.error ? (r.error.message || JSON.stringify(r.error)) : 'unknown error';
  return [{ json: { ok: false, sheet: req.sheet, error: 'Could not read tab "' + req.sheet + '": ' + String(d).slice(0, 300) } }];
}
const values = r.values || [];
const headers = (values[0] || []).map(h => String(h).trim());
const rows = values.slice(1)
  .filter(v => v.some(x => String(x).trim() !== ''))
  .map(v => Object.fromEntries(headers.map((h, i) => [h, v[i] === undefined ? '' : v[i]])));
return [{ json: { ok: true, sheet: req.sheet, headers, rows, count: rows.length } }];`, [780, 1000]);
link('Read One Tab', 'Pack Rows');
respond('Respond Data', [1000, 1000]);
link('Pack Rows', 'Respond Data');

/* ------------------------------ APPROVE lane ------------------------------ */
http('Read Approval Data', 'GET', SHEETS_API + '/values:batchGet?ranges=Settings&ranges=Faculty&ranges=Duty_Roster&valueRenderOption=FORMATTED_VALUE', [560, 1300]);
link('Route', 'Read Approval Data', 2);
code('Prepare Approval', `const req = $('Validate Request').first().json;
const cfg = $('Config').first().json;
const r = $input.first().json || {};
const toRows = (values) => {
  if (!values || !values.length) return [];
  const h = values[0].map(x => String(x).trim());
  return values.slice(1).filter(v => v.some(x => String(x).trim() !== ''))
    .map(v => Object.fromEntries(h.map((k, i) => [k, v[i] === undefined ? '' : String(v[i]).trim()])));
};
const data = {};
(r.valueRanges || []).forEach(vr => { data[String(vr.range || '').split('!')[0].replace(/^'|'$/g, '')] = toRows(vr.values); });
const S = {};
(data.Settings || []).forEach(x => { if (x.Key) S[String(x.Key).trim().toUpperCase()] = x.Value; });
const LABELS = ${JSON.stringify(E.MODULE_LABELS)};
const label = LABELS[req.module];
const testMode = String(cfg.TEST_MODE).trim().toLowerCase() !== 'false';
const hod = String(cfg.HOD_EMAIL || '').trim();
const noticeTo = testMode ? hod : (String(cfg.NOTICE_TO || '').trim() || hod);
const sheetUrl = 'https://docs.google.com/spreadsheets/d/' + req.sheetId;
const today = new Date().toISOString().slice(0, 10);
const office = (req.module === 'duty' || req.module === 'seating') ? 'Exam Cell' : 'Office of the Dean Academics';
const prompt = [
  'You write short official notices for ' + (S.INSTITUTE_NAME || 'the institute') + '.',
  'Facts (use ONLY these, never invent dates, numbers or names):',
  '- Document: ' + label + ' for ' + (S.SEMESTER || '') + ' ' + (S.ACADEMIC_YEAR || ''),
  '- Approved by: ' + req.approver + ' on ' + today,
  '- Approver comments: ' + (req.comments || 'none'),
  '- Where to view it: ' + sheetUrl,
  '- Issued by: ' + office,
  'Write the notice as a plain-text email body (no Markdown, no placeholders like [Name]), max 150 words,',
  'addressed to all faculty members. Ask them to check the document and report any problem to the ' + office + ' within 2 working days.'
].join('\\n');
let personal = [];
if (req.module === 'duty') {
  const fac = {};
  (data.Faculty || []).forEach(f => { fac[f['Faculty ID']] = f; });
  const by = {};
  (data.Duty_Roster || []).forEach(d => { const k = d['Faculty ID']; if (k) (by[k] = by[k] || []).push(d); });
  personal = Object.keys(by).map(k => {
    const f = fac[k] || {};
    const name = f.Name || by[k][0]['Faculty Name'] || k;
    const email = String(by[k][0].Email || f.Email || '').trim();
    const lines = by[k].map(d => '- ' + d.Date + ' ' + d.Session + ' (' + d.Time + '): ' + d.Room + ', ' + d.Role).join('\\n');
    return {
      to: testMode ? hod : email,
      subject: 'Your exam invigilation duties - ' + (S.SEMESTER || '') + (testMode ? ' [TEST - meant for ' + email + ']' : ''),
      body: 'Dear ' + name + ',\\n\\nYour invigilation duties, approved by ' + req.approver + ', are:\\n\\n' + lines +
        '\\n\\nPlease report to the Exam Cell 15 minutes before each session. For a swap, contact the Exam Cell at least 24 hours in advance.\\n\\nRegards,\\nExam Cell\\n' + (S.INSTITUTE_NAME || '')
    };
  }).filter(p => p.to);
}
const approvalValues = [[new Date().toISOString(), label, 'Approved', req.approver, req.comments,
  noticeTo + (personal.length ? ' + ' + personal.length + ' personal duty emails' : '') + (testMode ? ' (TEST MODE)' : '')]];
return [{ json: {
  module: req.module, label, prompt, noticeTo, sheetUrl, testMode, approvalValues, personal, personalCount: personal.length,
  subject: (label + ' approved - ' + (S.SEMESTER || '') + ' ' + (S.ACADEMIC_YEAR || '')).trim() + (testMode ? ' [TEST]' : '')
} }];`, [780, 1300]);
link('Read Approval Data', 'Prepare Approval');

http('Log Approval', 'POST', SHEETS_API + '/values/Approvals:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS', [1020, 1300],
  "={{ JSON.stringify({ values: $('Prepare Approval').first().json.approvalValues }) }}");
link('Prepare Approval', 'Log Approval');

llm('Draft Notice', 'Gemini (Notice)', [1020, 1460]);
link('Prepare Approval', 'Draft Notice');

code('Approval Response', `const p = $('Prepare Approval').first().json;
const ai = $input.first().json || {};
let notice = ai.text || (ai.response && ai.response.text) || '';
if (!notice) notice = 'Dear Faculty,\\n\\nThe ' + p.label + ' has been approved. Please view it here: ' + p.sheetUrl + '\\n\\nRegards';
let logged = true;
try { if ($('Log Approval').first().json.error) logged = false; } catch (e) { logged = false; }
return [{ json: { ok: true, module: p.module, label: p.label, notice, noticeTo: p.noticeTo, personalCount: p.personalCount, testMode: p.testMode, logged } }];`, [1260, 1460]);
link('Draft Notice', 'Approval Response');
respond('Respond Approval', [1480, 1460]);
link('Approval Response', 'Respond Approval');
gmail('Send Notice Email', [1700, 1460], '={{ $json.noticeTo }}', "={{ $('Prepare Approval').first().json.subject }}", '={{ $json.notice }}');
link('Respond Approval', 'Send Notice Email');
code('Personal Duty Emails', `// One email per faculty member (duty roster only). Empty for other modules.
return ($('Prepare Approval').first().json.personal || []).map(p => ({ json: p }));`, [1920, 1460]);
link('Send Notice Email', 'Personal Duty Emails');
gmail('Send Duty Email', [2140, 1460], '={{ $json.to }}', '={{ $json.subject }}', '={{ $json.body }}');
link('Personal Duty Emails', 'Send Duty Email');

/* ------------------------------ PING & DENY ------------------------------ */
http('Read Settings Tab', 'GET', SHEETS_API + '/values/Settings?valueRenderOption=FORMATTED_VALUE', [560, 1740]);
link('Route', 'Read Settings Tab', 3);
code('Ping Info', `const req = $('Validate Request').first().json;
const cfg = $('Config').first().json;
const r = $input.first().json || {};
if (r.error || !('range' in r)) {
  const d = r.error ? (r.error.message || JSON.stringify(r.error)) : 'unknown error';
  return [{ json: { ok: false, error: 'n8n is reachable, but the Google Sheet could not be read. Check SHEET_ID in Config and the Google Sheets credential on the HTTP nodes. Details: ' + String(d).slice(0, 300) } }];
}
const S = {};
(r.values || []).slice(1).forEach(v => { if (v[0]) S[String(v[0]).trim().toUpperCase()] = v[1]; });
return [{ json: {
  ok: true, message: 'Connected: n8n OK, Google Sheet OK',
  institute: S.INSTITUTE_NAME || '', academicYear: S.ACADEMIC_YEAR || '', semester: S.SEMESTER || '',
  sheetUrl: 'https://docs.google.com/spreadsheets/d/' + req.sheetId,
  testMode: String(cfg.TEST_MODE).trim().toLowerCase() !== 'false', engineVersion: '${E.VERSION}'
} }];`, [780, 1740]);
link('Read Settings Tab', 'Ping Info');
respond('Respond Ping', [1000, 1740]);
link('Ping Info', 'Respond Ping');
respond('Respond Denied', [560, 1940], 400);
link('Route', 'Respond Denied', 4);

const wf = {
  name: 'Vajra x VIIT - Smart Scheduling & Resource Allocation (No-Code)',
  nodes, connections, pinData: {},
  settings: { executionOrder: 'v1', saveManualExecutions: true, callerPolicy: 'workflowsFromSameOwner' },
  active: false, meta: { templateCredsSetupCompleted: false }, tags: []
};
fs.mkdirSync(path.join(root, 'n8n'), { recursive: true });
const outFile = path.join(root, 'n8n', 'Vajra_VIIT_Smart_Scheduling_Agent.json');
fs.writeFileSync(outFile, JSON.stringify(wf, null, 2));
// Also save the engine node's code on its own, for pasting into an existing workflow
fs.writeFileSync(path.join(root, 'n8n', 'Scheduling_Engine_node_code.js'), nodes.find(n => n.name === 'Scheduling Engine').parameters.jsCode);
console.log('Workflow written:', outFile, '-', nodes.length, 'nodes');
