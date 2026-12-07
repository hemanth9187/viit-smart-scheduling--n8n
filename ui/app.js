/* Vajra.ai x VIIT - Smart Scheduling UI
 * Talks to ONE n8n webhook. Actions: run | getData | approve | ping.
 * Demo mode runs the same engine in the browser with sample data (no n8n needed). */
(function () {
  'use strict';

  var CFG = window.VAJRA_CONFIG || {};
  var E = window.VajraEngine;
  var SAMPLE = window.VAJRA_SAMPLE_DATA || {};

  /* ------------------------------ utils ------------------------------ */
  function qs(s, el) { return (el || document).querySelector(s); }
  function esc(s) { return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  var LS = {
    get: function (k, d) { try { var v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } }
  };
  function delay(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function uniq(a) { return a.filter(function (x, i) { return a.indexOf(x) === i; }); }
  function groupBy(rows, fn) { var m = {}; rows.forEach(function (r) { var k = fn(r); (m[k] = m[k] || []).push(r); }); return m; }
  function num(x) { var n = parseFloat(x); return isNaN(n) ? 0 : n; }
  function when(iso) { if (!iso) return ''; var d = new Date(iso); return isNaN(d) ? String(iso) : d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }
  function niceDate(s) { var d = E.parseDate(s); return d ? E.fmt(d) : String(s || ''); }
  function clsName(s) { return String(s || '').replace(/[^A-Za-z]/g, ''); }

  var PALETTE = ['#e0e7ff', '#dcfce7', '#fef3c7', '#fce7f3', '#cffafe', '#ede9fe', '#ffedd5', '#e2e8f0', '#d1fae5', '#fee2e2', '#e0f2fe', '#f5d0fe', '#fef9c3', '#ccfbf1'];
  var colorMap = {};
  function colorFor(key) {
    if (!key) return '#f8f9fc';
    if (!colorMap[key]) colorMap[key] = PALETTE[Object.keys(colorMap).length % PALETTE.length];
    return colorMap[key];
  }

  /* ------------------------------ modules ------------------------------ */
  var MODULES = {
    calendar: { n: 1, icon: '📅', title: 'Academic Calendar Planner', sheet: 'Calendar_Draft', users: 'Dean Academics, HoDs', desc: 'Drafts the semester calendar from university dates, holidays and events, counts instruction days and flags clashes with suggested new dates.' },
    timetable: { n: 2, icon: '🗓️', title: 'Automatic Timetable Generator', sheet: 'Timetable_Draft', users: 'HoDs, Dean Academics', desc: 'Builds clash-free class timetables from subjects, faculty, rooms and rules. Labs stay in continuous blocks and never cross lunch.' },
    duty: { n: 3, icon: '🧑‍🏫', title: 'Duty & Invigilation Roster', sheet: 'Duty_Roster', users: 'Exam Cell, HoDs', desc: 'Shares exam duties fairly, skips faculty on approved leave, respects duty limits and avoids own-subject and same-day double duty.' },
    seating: { n: 4, icon: '🪑', title: 'Seating Plan & Room Allocation', sheet: 'Seating_Plan', users: 'Exam Cell', desc: 'Seats students room by room in roll-number order so that no two neighbours (left or front) write the same subject. Print-ready seat maps.' },
    workload: { n: 5, icon: '⚖️', title: 'Workload & Balance Checker', sheet: 'Workload_Report', users: 'HoDs', desc: 'Checks teaching periods and exam duties per faculty against designation norms and suggests specific re-allocations.' }
  };
  var ORDER = ['calendar', 'timetable', 'duty', 'seating', 'workload'];

  /* ------------------------------ state ------------------------------ */
  var state = {
    page: 'dashboard', results: {}, busy: {}, errors: {},
    seed: { timetable: 1, duty: 1 },
    tt: { mode: 'class', id: '' }, seat: { session: '', room: 'all' }, duty: { q: '' }, table: {},
    runs: null, approvals: null, dashLoaded: false, conn: null
  };
  ORDER.forEach(function (m) { var r = LS.get('vajra.last.' + m, null); if (r) state.results[m] = r; });

  function settings() {
    var s = LS.get('vajra.settings', null) || {};
    var url = s.webhookUrl !== undefined ? s.webhookUrl : (CFG.webhookUrl || '');
    return {
      webhookUrl: url,
      accessKey: s.accessKey !== undefined ? s.accessKey : (CFG.accessKey || ''),
      demo: s.demo !== undefined ? s.demo : !url
    };
  }

  /* ------------------------------ API ------------------------------ */
  function api(action, payload) {
    var s = settings();
    payload = payload || {};
    if (s.demo) return demoApi(action, payload);
    if (!s.webhookUrl) return Promise.reject(new Error('Add the n8n webhook URL in Settings, or switch on Demo mode.'));
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, CFG.requestTimeoutMs || 180000);
    var body = Object.assign({}, payload, { action: action, key: s.accessKey });
    return fetch(s.webhookUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctrl.signal })
      .then(function (res) {
        return res.text().then(function (text) {
          var json;
          try { json = JSON.parse(text); } catch (e) {
            var hint = res.status === 404 ? ' Is the workflow switched ON (Active/Published) and are you using the Production URL (not the Test URL)?' : '';
            throw new Error('n8n replied with HTTP ' + res.status + ' but no JSON.' + hint + ' ' + text.slice(0, 160));
          }
          if (Array.isArray(json)) json = json[0] || {};
          if (!json.ok) throw new Error(json.error || json.message || ('Request failed (HTTP ' + res.status + ')'));
          return json;
        });
      })
      .catch(function (e) {
        if (e.name === 'AbortError') throw new Error('Timed out waiting for n8n. Open n8n > Executions to see what happened.');
        if (e instanceof TypeError) throw new Error('Could not reach n8n (network or CORS). Check the webhook URL in Settings and that the workflow is Active.');
        throw e;
      })
      .finally(function () { clearTimeout(timer); });
  }

  /* --- Demo mode: same engine, sample data, results kept in this browser --- */
  function demoSheet(name) { return LS.get('vajra.demo.' + name, null) || (SAMPLE[name] ? SAMPLE[name] : []); }
  function demoAppend(name, row) { var rows = LS.get('vajra.demo.' + name, []) || []; rows.push(row); LS.set('vajra.demo.' + name, rows.slice(-200)); }
  function demoApi(action, p) {
    return delay(450).then(function () {
      if (action === 'ping') return { ok: true, message: 'Demo mode: built-in sample data, nothing is sent anywhere.', institute: CFG.institute, semester: 'Even Semester (II)', academicYear: '2026-27', testMode: true };
      if (action === 'run') {
        var data = JSON.parse(JSON.stringify(SAMPLE));
        data.Timetable_Draft = demoSheet('Timetable_Draft');
        data.Duty_Roster = demoSheet('Duty_Roster');
        var r = E.run(p.module, data, p.options || {});
        if (!r.ok) throw new Error(r.error);
        LS.set('vajra.demo.' + r.targetSheet, r.rows);
        r.ai = demoExplain(r);
        r.saved = true;
        delete r.writeValues; delete r.prompt;
        demoAppend('Run_Log', { 'Timestamp': new Date().toISOString(), 'Module': r.label, 'Result': r.issueCounts.error ? 'Needs attention (' + r.issueCounts.error + ' errors)' : 'OK', 'Summary': r.summary, 'AI Explanation': '(demo)' });
        return r;
      }
      if (action === 'getData') {
        var rows = demoSheet(p.sheet) || [];
        return { ok: true, sheet: p.sheet, rows: rows, headers: rows[0] ? Object.keys(rows[0]) : [], count: rows.length };
      }
      if (action === 'approve') {
        var label = E.MODULE_LABELS[p.module];
        demoAppend('Approvals', { 'Timestamp': new Date().toISOString(), 'Module': label, 'Decision': 'Approved', 'Approved By': p.approver, 'Comments': p.comments || '', 'Notice Sent To': '(demo: no email sent)' });
        return { ok: true, module: p.module, label: label, noticeTo: '(demo: no email sent)', personalCount: 0, testMode: true, logged: true,
          notice: 'Dear Faculty Members,\n\nThe ' + label + ' for the Even Semester 2026-27 has been reviewed and approved by ' + p.approver + '. Please check the document in the shared Google Sheet and report any problem to the office within 2 working days.\n\nRegards,\nOffice of the Dean Academics\n\n(Demo mode: in live mode Gemini drafts this notice and n8n emails it.)' };
      }
      throw new Error('Unknown action');
    });
  }
  function demoExplain(r) {
    var probs = r.issues.filter(function (i) { return i.level !== 'info'; });
    var tips = {
      calendar: ['Fix each clash in the **Calendar_Inputs** tab (move the flexible event or the exam), then generate again.', 'If instruction days are below the minimum, reduce event days or add working Saturdays.'],
      timetable: ['Review the timetable for each class and faculty.', 'For a different arrangement, change the **Variation** number and generate again.', 'To fix unplaced sessions, relax unavailability in **Faculty** or add rooms in **Rooms**.'],
      duty: ['Check the per-faculty duty counts for fairness.', 'Add leave in the **Leave** tab before approving, so it is respected.'],
      seating: ['Print the room-wise seat maps for notice boards and invigilators.', 'If students are unseated, add exam rooms or seats in the **Rooms** tab.'],
      workload: ['Discuss the suggested re-allocations with the faculty concerned.', 'Update **Subjects** (Faculty ID) and re-run the timetable after any change.']
    }[r.module];
    return '### Summary\n' + r.summary + '\n\n### Issues and why they happened\n' +
      (probs.length ? probs.slice(0, 8).map(function (i) { return '- ' + i.message; }).join('\n') : 'No issues.') +
      '\n\n### Suggested actions\n' + tips.map(function (t) { return '- ' + t; }).join('\n') +
      '\n\n### Draft notice\nThe ' + r.label + ' has been prepared and is awaiting approval by the HoD/Dean. Once approved, it will be shared with all concerned staff.\n\n' +
      '_Demo mode: this text was written locally. Connect n8n to get the Gemini explanation._';
  }

  /* ------------------------------ UI helpers ------------------------------ */
  function toast(msg, tone) {
    var el = document.createElement('div');
    el.className = 'toast ' + (tone || '');
    el.textContent = msg;
    qs('#toast').appendChild(el);
    setTimeout(function () { el.remove(); }, tone === 'bad' ? 9000 : 4500);
  }
  function md(text) {
    var lines = String(text || '').replace(/\r/g, '').split('\n'), out = [], inList = false;
    function inline(s) { return esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*(?!\s)(.+?)\*/g, '$1<i>$2</i>').replace(/(^|\s)_([^_]+?)_(?=\s|$|[.,;:!?])/g, '$1<i>$2</i>').replace(/`(.+?)`/g, '<code>$1</code>'); }
    lines.forEach(function (l) {
      var t = l.trim(), m;
      if ((m = t.match(/^#{1,6}\s+(.*)/))) { if (inList) { out.push('</ul>'); inList = false; } out.push('<h4>' + inline(m[1]) + '</h4>'); return; }
      if ((m = t.match(/^(?:[-*•]|\d+[.)])\s+(.*)/))) { if (!inList) { out.push('<ul>'); inList = true; } out.push('<li>' + inline(m[1]) + '</li>'); return; }
      if (inList) { out.push('</ul>'); inList = false; }
      if (t) out.push('<p>' + inline(t) + '</p>');
    });
    if (inList) out.push('</ul>');
    return out.join('');
  }
  function chip(status) {
    var s = String(status || '');
    var tone = /over|clash|attention|unassigned|error/i.test(s) ? 'bad' : /under|heavy|warn|pending/i.test(s) ? 'warn' : /balanced|ok|approved|draft/i.test(s) ? 'ok' : 'info';
    return '<span class="chip ' + tone + '">' + esc(s) + '</span>';
  }
  function setBusy(m, v) { state.busy[m] = v; render(); }

  /* ------------------------------ actions ------------------------------ */
  function persist(m) {
    if (!LS.set('vajra.last.' + m, state.results[m])) {
      // too large for localStorage (big seating plans): keep in memory only
      LS.del('vajra.last.' + m);
    }
  }
  function generate(m) {
    if (state.busy[m]) return;
    var opts = {};
    if (state.seed[m] !== undefined) opts.seed = Number(state.seed[m]) || 1;
    state.errors[m] = null;
    setBusy(m, true);
    api('run', { module: m, options: opts }).then(function (r) {
      r.source = 'run';
      state.results[m] = r;
      persist(m);
      if (m === 'timetable') state.tt.id = '';
      if (m === 'seating') state.seat = { session: '', room: 'all' };
      if (r.saved === false) toast('Generated, but saving to the Google Sheet failed: ' + (r.saveError || ''), 'warn');
      else toast(MODULES[m].title + ': generated and saved to the "' + r.targetSheet + '" tab.', 'ok');
    }).catch(function (e) {
      state.errors[m] = e.message;
      toast(e.message, 'bad');
    }).then(function () { setBusy(m, false); });
  }
  function loadSaved(m) {
    setBusy(m, true);
    api('getData', { sheet: MODULES[m].sheet }).then(function (r) {
      if (!r.rows.length) { toast('The "' + MODULES[m].sheet + '" tab is empty. Click Generate first.', 'warn'); return; }
      state.results[m] = { source: 'sheet', rows: r.rows, headers: r.headers, generatedAt: new Date().toISOString(), label: MODULES[m].title };
      persist(m);
      toast('Loaded ' + r.rows.length + ' rows from the "' + MODULES[m].sheet + '" tab.', 'ok');
    }).catch(function (e) { toast(e.message, 'bad'); })
      .then(function () { setBusy(m, false); });
  }
  function loadDash(force) {
    if (state.dashLoaded && !force) return;
    state.dashLoaded = true;
    Promise.all([
      api('getData', { sheet: 'Run_Log' }).catch(function (e) { return { rows: [], error: e.message }; }),
      api('getData', { sheet: 'Approvals' }).catch(function (e) { return { rows: [], error: e.message }; })
    ]).then(function (res) {
      state.runs = res[0]; state.approvals = res[1];
      if (state.page === 'dashboard' || state.page === 'approvals') render();
    });
  }
  function testConnection() {
    state.conn = { busy: true };
    render();
    api('ping').then(function (r) { state.conn = r; toast(r.message || 'Connected', 'ok'); })
      .catch(function (e) { state.conn = { ok: false, error: e.message }; toast(e.message, 'bad'); })
      .then(render);
  }
  function openApprove(m) {
    var last = LS.get('vajra.approver', '');
    qs('#modal').innerHTML = '<div class="modal-box"><h3>Approve &amp; publish: ' + esc(MODULES[m].title) + '</h3>' +
      '<div class="sub">This records the approval in the <b>Approvals</b> tab. Gemini then drafts a notice and n8n emails it' +
      (m === 'duty' ? ', and <b>each faculty member gets their own duties by email</b>' : '') + '. While TEST_MODE is on, all emails go only to the HoD email.</div>' +
      '<label class="field">Approved by (name &amp; designation)<input id="ap-name" value="' + esc(last) + '" placeholder="e.g. Dr. K. Venkata Rao, HoD CSE"></label>' +
      '<label class="field">Comments (optional)<textarea id="ap-com" rows="3" placeholder="e.g. Approved for the pilot. Lab timings fine."></textarea></label>' +
      '<div class="actions" style="justify-content:flex-end;margin-top:8px"><button class="btn" data-act="close-modal">Cancel</button>' +
      '<button class="btn success" id="ap-go" data-act="do-approve" data-m="' + m + '">✓ Approve &amp; send notice</button></div></div>';
    qs('#modal').classList.remove('hidden');
    setTimeout(function () { qs('#ap-name').focus(); }, 50);
  }
  function doApprove(m) {
    var name = qs('#ap-name').value.trim(), com = qs('#ap-com').value.trim();
    if (!name) { toast('Please enter the approver name.', 'warn'); return; }
    LS.set('vajra.approver', name);
    var btn = qs('#ap-go'); btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Sending...';
    api('approve', { module: m, approver: name, comments: com }).then(function (r) {
      qs('#modal').innerHTML = '<div class="modal-box"><h3>✓ Approved</h3><div class="sub">Logged in the Approvals tab. Notice sent to <b>' + esc(r.noticeTo || '-') + '</b>' +
        (r.personalCount ? ' plus ' + r.personalCount + ' personal duty emails' : '') + (r.testMode ? ' <span class="chip warn">TEST MODE</span>' : '') + '.</div>' +
        '<label class="field">Notice drafted by Gemini</label><pre>' + esc(r.notice) + '</pre>' +
        '<div class="actions" style="justify-content:flex-end"><button class="btn primary" data-act="close-modal">Done</button></div></div>';
      state.dashLoaded = false;
      state.approvals = null;
    }).catch(function (e) {
      toast(e.message, 'bad'); btn.disabled = false; btn.textContent = 'Retry';
    });
  }
  function downloadCsv(m) {
    var r = state.results[m]; if (!r || !r.rows) return;
    var headers = r.headers || Object.keys(r.rows[0] || {});
    var csv = [headers].concat(r.rows.map(function (x) { return headers.map(function (h) { return x[h]; }); }))
      .map(function (row) { return row.map(function (c) { var s = String(c === undefined || c === null ? '' : c); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(','); }).join('\n');
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
    a.download = MODULES[m].sheet + '.csv';
    a.click();
  }

  /* ------------------------------ page shells ------------------------------ */
  function renderNav() {
    var s = settings();
    var items = [['dashboard', '🏠', 'Dashboard']].concat(ORDER.map(function (m) { return [m, MODULES[m].icon, MODULES[m].title.replace(' Generator', '').replace(' & Room Allocation', '').replace(' & Balance Checker', ' Checker').replace(' Planner', '')]; }));
    var html = '<div class="nav-label">Overview</div>' + navBtn(items[0]) + '<div class="nav-label">Modules</div>' + items.slice(1).map(navBtn).join('') +
      '<div class="nav-label">Admin</div>' + navBtn(['approvals', '✅', 'Approvals & Log']) + navBtn(['settings', '⚙️', 'Settings']);
    qs('#nav').innerHTML = html;
    qs('#mode').innerHTML = s.demo
      ? '<span class="mode-pill demo">● Demo mode</span><div>Sample data in your browser. Connect n8n in Settings.</div>'
      : '<span class="mode-pill live">● Live: n8n Cloud</span><div>Data: Google Sheets · AI: Gemini</div>';
    function navBtn(it) {
      var done = state.results[it[0]] ? ' done' : '';
      return '<button class="' + (state.page === it[0] ? 'active' : '') + '" data-act="nav" data-page="' + it[0] + '"><span class="ico">' + it[1] + '</span>' + esc(it[2]) +
        (MODULES[it[0]] ? '<span class="dot' + done + '"></span>' : '') + '</button>';
    }
  }

  function render() {
    renderNav();
    var p = state.page, html;
    try {
      if (p === 'dashboard') html = pageDashboard();
      else if (p === 'settings') html = pageSettings();
      else if (p === 'approvals') html = pageApprovals();
      else if (MODULES[p]) html = pageModule(p);
      else html = pageDashboard();
    } catch (e) {
      html = '<div class="panel"><h3>Something went wrong while drawing this page</h3><pre>' + esc(e.stack || e.message) + '</pre></div>';
      if (window.console) console.error(e);
    }
    qs('#crumb').textContent = MODULES[p] ? 'Module ' + MODULES[p].n + ' of 5' : p === 'settings' ? 'Configuration' : p === 'approvals' ? 'Governance' : 'Overview';
    qs('#view').innerHTML = html;
  }

  function pageDashboard() {
    loadDash(false);
    var s = settings();
    var html = '<div class="hero"><div class="eyebrow" style="color:#5eead4">AI Agent · Team 1 of 3 · No-code build</div>' +
      '<h1>Smart Scheduling &amp; <span>Resource Allocation</span></h1>' +
      '<p>Plans the academic calendar, builds timetables, allocates exam duties, prepares seating plans and checks faculty workload for ' + esc(CFG.institute || 'VIIT') + '. A proper solver does every calculation; the AI only explains results and drafts notices.</p>' +
      '<div class="flow"><span>1 · Data in <b>Google Sheets</b></span><span>2 · <b>n8n</b> runs the solver</span><span>3 · <b>Gemini</b> explains</span><span>4 · <b>HoD / Dean</b> approves</span><span>5 · Notices by <b>email</b></span></div></div>';
    if (s.demo) html += '<div class="panel" style="border-left:4px solid #f59e0b"><b>Demo mode is on.</b> Everything runs in this browser with sample data. To use real VIIT data, follow the setup guide and add your n8n webhook URL in <a href="#/settings">Settings</a>.</div>';
    html += '<div class="mods">' + ORDER.map(function (m) {
      var M = MODULES[m], r = state.results[m];
      var st = r ? 'Last: ' + when(r.generatedAt) + (r.source === 'sheet' ? ' (loaded from Sheet)' : '') : 'Not generated yet';
      return '<div class="mod"><div class="ico">' + M.icon + '</div><h3>' + esc(M.title) + '</h3><p>' + esc(M.desc) + '</p><div class="st">' + esc(st) + '</div>' +
        (r && r.summary ? '<div class="st" style="color:var(--ink-2)">' + esc(r.summary) + '</div>' : '') +
        '<div class="row"><button class="btn primary sm" data-act="nav" data-page="' + m + '">Open</button>' +
        '<button class="btn sm" data-act="generate" data-m="' + m + '"' + (state.busy[m] ? ' disabled' : '') + '>' + (state.busy[m] ? '<span class="spinner"></span>' : '▶') + ' Generate</button></div></div>';
    }).join('') + '</div>';
    html += '<div class="grid-2"><div class="panel"><div class="panel-head"><h3>🕑 Recent runs</h3><button class="btn sm" data-act="refresh-dash">↻ Refresh</button></div>' + logTable(state.runs, ['Timestamp', 'Module', 'Result'], 8) + '</div>' +
      '<div class="panel"><div class="panel-head"><h3>✅ Latest approvals</h3><button class="btn sm" data-act="nav" data-page="approvals">View all</button></div>' + logTable(state.approvals, ['Timestamp', 'Module', 'Approved By'], 8) + '</div></div>';
    return html;
  }
  function logTable(src, cols, limit) {
    if (!src) return '<div class="empty" style="padding:20px"><span class="spinner" style="display:inline-block;border-color:#ddd;border-top-color:var(--indigo)"></span></div>';
    if (src.error) return '<div class="issues"><li class="warning">' + esc(src.error) + '</li></div>';
    var rows = (src.rows || []).slice().reverse().slice(0, limit || 1e9);
    if (!rows.length) return '<div class="empty" style="padding:24px">Nothing yet.</div>';
    return '<div class="tbl-wrap"><table class="tbl"><thead><tr>' + cols.map(function (c) { return '<th>' + esc(c) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      rows.map(function (r) { return '<tr>' + cols.map(function (c) { var v = r[c]; return '<td>' + (c === 'Timestamp' ? esc(when(v)) : c === 'Result' || c === 'Decision' ? chip(v) : esc(v)) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>';
  }

  function pageApprovals() {
    loadDash(false);
    return '<div class="page-head"><div><div class="eyebrow">Human approval</div><h1>Approvals &amp; run log</h1><p>Every timetable, roster and seat plan must be approved by the HoD / Dean before it is shared. Approvals and runs are logged in the Google Sheet.</p></div>' +
      '<div class="actions"><button class="btn" data-act="refresh-dash">↻ Refresh</button></div></div>' +
      '<div class="panel"><h3>✅ Approvals (Approvals tab)</h3>' + logTable(state.approvals, ['Timestamp', 'Module', 'Decision', 'Approved By', 'Comments', 'Notice Sent To']) + '</div>' +
      '<div class="panel"><h3>🕑 Run log (Run_Log tab)</h3>' + logTable(state.runs, ['Timestamp', 'Module', 'Result', 'Summary']) + '</div>';
  }

  function pageSettings() {
    var s = settings(), c = state.conn;
    var connHtml = !c ? '' : c.busy ? '<p><span class="spinner" style="display:inline-block;border-color:#ddd;border-top-color:var(--indigo)"></span> Testing...</p>'
      : c.ok ? '<div class="issues"><li class="info"><span class="tag">OK</span><div><b>' + esc(c.message) + '</b><br>' + esc(c.institute || '') + ' · ' + esc(c.semester || '') + ' ' + esc(c.academicYear || '') +
        (c.sheetUrl ? '<br><a target="_blank" rel="noopener" href="' + esc(c.sheetUrl) + '">Open Google Sheet ↗</a>' : '') + (c.testMode ? '<br>TEST_MODE is ON: emails go only to the HoD email.' : '') + '</div></li></div>'
        : '<div class="issues"><li class="error"><span class="tag">Error</span>' + esc(c.error) + '</li></div>';
    return '<div class="page-head"><div><div class="eyebrow">Configuration</div><h1>Settings</h1><p>Connect this page to your n8n Cloud workflow. These values are stored only in this browser.</p></div></div>' +
      '<div class="settings-grid"><div class="panel"><h3>🔌 n8n connection</h3>' +
      '<label class="switch" style="margin-bottom:14px"><input type="checkbox" id="set-demo"' + (s.demo ? ' checked' : '') + '> Demo mode (use built-in sample data, no n8n)</label>' +
      '<label class="field">n8n Webhook Production URL<input id="set-url" class="inp" placeholder="https://yourname.app.n8n.cloud/webhook/vajra-scheduler" value="' + esc(s.webhookUrl) + '"></label><br>' +
      '<label class="field">Access key (same as ACCESS_KEY in the n8n Config node)<input id="set-key" class="inp" type="password" value="' + esc(s.accessKey) + '"></label>' +
      '<div class="actions" style="margin-top:14px"><button class="btn primary" data-act="save-settings">💾 Save</button><button class="btn" data-act="test-conn">🔌 Test connection</button></div>' +
      '<div style="margin-top:14px">' + connHtml + '</div></div>' +
      '<div class="panel"><h3>📘 Quick setup</h3><ol class="steps">' +
      '<li>Upload <code>VIIT_Smart_Scheduling_Data.xlsx</code> to Google Drive and open it as a Google Sheet.</li>' +
      '<li>In n8n Cloud, import <code>Vajra_VIIT_Smart_Scheduling_Agent.json</code>.</li>' +
      '<li>Open the <b>Config</b> node and paste the Sheet ID, an access key and the HoD email.</li>' +
      '<li>Connect credentials: Google Sheets OAuth2 (HTTP nodes), Google Gemini API, Gmail.</li>' +
      '<li>Save and switch the workflow to Active. Copy the Webhook <b>Production URL</b> here.</li>' +
      '<li>Turn Demo mode off, Save, then click <b>Test connection</b>.</li></ol>' +
      '<p style="color:var(--muted);font-size:12.5px">The full guide with screenshots-level detail is in <code>SETUP_GUIDE.md</code>.</p>' +
      '<div class="actions"><button class="btn sm" data-act="clear-local">🗑 Clear saved results in this browser</button></div></div></div>';
  }

  function pageModule(m) {
    var M = MODULES[m], r = state.results[m], busy = !!state.busy[m];
    var opts = '';
    if (m === 'timetable' || m === 'duty') {
      opts = '<label class="inline-field" title="Each number gives a different but equally valid arrangement">Variation <input class="inp" type="number" min="1" id="seed" data-m="' + m + '" value="' + esc(state.seed[m]) + '"></label>' +
        '<button class="btn ghost sm" data-act="shuffle" data-m="' + m + '" title="Try another variation">🎲</button>';
    }
    var html = '<div class="page-head"><div><div class="eyebrow">Module ' + M.n + ' · Users: ' + esc(M.users) + '</div><h1>' + M.icon + ' ' + esc(M.title) + '</h1><p>' + esc(M.desc) + '</p></div>' +
      '<div class="actions">' + opts +
      '<button class="btn primary" data-act="generate" data-m="' + m + '"' + (busy ? ' disabled' : '') + '>' + (busy ? '<span class="spinner"></span> Working...' : '▶ Generate') + '</button>' +
      '<button class="btn" data-act="load" data-m="' + m + '"' + (busy ? ' disabled' : '') + ' title="Load the last saved draft from the Google Sheet">⤓ Load saved</button>' +
      (r ? '<button class="btn" data-act="print">🖨 Print / PDF</button><button class="btn" data-act="csv" data-m="' + m + '">⬇ CSV</button><button class="btn success" data-act="approve" data-m="' + m + '">✓ Approve</button>' : '') +
      '</div></div>';
    html += '<div class="print-only print-head"><h2>' + esc(CFG.institute || '') + '</h2><div>' + esc(M.title) + ' · DRAFT for approval · generated ' + esc(when(r && r.generatedAt)) + '</div></div>';
    if (state.errors[m]) html += '<div class="issues" style="margin-bottom:14px"><li class="error"><span class="tag">Error</span>' + esc(state.errors[m]) + '</li></div>';
    if (!r) {
      return html + '<div class="panel empty"><div class="big">' + M.icon + '</div><h3>Nothing generated yet</h3><p>Click <b>Generate</b> to run the solver on the data in the Google Sheet' + (settings().demo ? ' (demo: sample data)' : '') + ', or <b>Load saved</b> to open the last draft.</p>' +
        (busy ? '<p><span class="spinner" style="display:inline-block;border-color:#ddd;border-top-color:var(--indigo)"></span> Working: reading the sheet, solving, then asking Gemini to explain. This can take 10-40 seconds.</p>' : '') + '</div>';
    }
    html += '<div class="meta-line"><span>🕑 ' + esc(when(r.generatedAt)) + '</span>' +
      (r.source === 'sheet' ? '<span class="chip info">Loaded from Google Sheet tab ' + esc(M.sheet) + '</span>'
        : (r.saved === false ? '<span class="chip bad">Not saved to Sheet: ' + esc(r.saveError || '') + '</span>' : '<span class="chip ok">Saved to tab ' + esc(r.targetSheet || M.sheet) + '</span>')) +
      (r.solverMs !== undefined ? '<span>Solver time: ' + esc(r.solverMs) + ' ms</span>' : '') + '<span>' + esc((r.rows || []).length) + ' rows</span></div>';
    if (r.cards) html += '<div class="cards">' + r.cards.map(function (c) { return '<div class="card ' + esc(c.tone) + '"><div class="lbl">' + esc(c.label) + '</div><div class="val">' + esc(c.value) + '</div>' + (c.note ? '<div class="note">' + esc(c.note) + '</div>' : '') + '</div>'; }).join('') + '</div>';
    if (r.issues || r.ai) {
      var counts = r.issueCounts || {};
      html += '<div class="grid-2"><div class="panel"><h3>🔎 Solver findings <span class="chip bad">' + (counts.error || 0) + ' errors</span><span class="chip warn">' + (counts.warning || 0) + ' warnings</span></h3>' +
        '<ul class="issues">' + (r.issues || []).map(function (i) { return '<li class="' + esc(i.level) + '"><span class="tag">' + esc(i.level) + '</span><span>' + esc(i.message) + '</span></li>'; }).join('') + '</ul></div>' +
        '<div class="panel"><h3>✨ AI explanation <span class="ai-badge">GEMINI · EXPLAINS ONLY</span></h3><div class="ai-box">' + md(r.ai || 'No AI explanation (loaded from sheet).') + '</div></div></div>';
    }
    var vis = { calendar: visCalendar, timetable: visTimetable, duty: visDuty, seating: visSeating, workload: visWorkload }[m](r);
    html += vis;
    html += tablePanel(m, r);
    return html;
  }

  function tablePanel(m, r) {
    var rows = r.rows || [], headers = r.headers || Object.keys(rows[0] || {});
    var t = state.table[m] || { q: '', all: false };
    var q = t.q.toLowerCase();
    var filtered = q ? rows.filter(function (x) { return headers.some(function (h) { return String(x[h]).toLowerCase().indexOf(q) >= 0; }); }) : rows;
    var shown = t.all ? filtered : filtered.slice(0, 300);
    return '<details class="panel"' + (t.open ? ' open' : '') + ' data-m="' + m + '" id="tbl-' + m + '"><summary>📋 All rows (' + rows.length + ') · same as the "' + esc(MODULES[m].sheet) + '" tab</summary>' +
      '<div class="panel-head"><input class="inp" style="width:280px" placeholder="Filter rows..." data-act="tbl-filter" data-m="' + m + '" value="' + esc(t.q) + '">' +
      (filtered.length > shown.length ? '<button class="btn sm" data-act="tbl-all" data-m="' + m + '">Show all ' + filtered.length + '</button>' : '<span class="chip">' + filtered.length + ' shown</span>') + '</div>' +
      '<div class="tbl-wrap"><table class="tbl"><thead><tr>' + headers.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      shown.map(function (x) { return '<tr>' + headers.map(function (h) { return '<td>' + (h === 'Status' || h === 'Day Type' ? chip(x[h]) : esc(x[h])) + '</td>'; }).join('') + '</tr>'; }).join('') +
      '</tbody></table></div></details>';
  }

  /* ------------------------------ visuals ------------------------------ */
  function visCalendar(r) {
    var rows = r.rows || [];
    var byMonth = groupBy(rows, function (x) { var d = E.parseDate(x.Date); return d ? E.ymd(d).slice(0, 7) : '?'; });
    var MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    var html = '<div class="panel"><div class="panel-head"><h3>📅 Semester at a glance</h3><div class="legend" style="margin:0">' +
      ['Instruction', 'Holiday', 'Exam', 'Event', 'Weekend', 'No Instruction'].map(function (t) { return '<span><i class="L-' + clsName(t) + '"></i>' + t + '</span>'; }).join('') +
      '<span><i style="outline:2px solid var(--bad)"></i>Clash</span></div></div><div class="months">';
    Object.keys(byMonth).sort().forEach(function (k) {
      if (k === '?') return;
      var y = +k.slice(0, 4), mo = +k.slice(5, 7);
      var first = new Date(Date.UTC(y, mo - 1, 1)), lead = (first.getUTCDay() + 6) % 7;
      var map = {}; byMonth[k].forEach(function (x) { map[E.ymd(E.parseDate(x.Date))] = x; });
      var days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
      html += '<div class="month"><h4>' + MON[mo - 1] + ' ' + y + '</h4><div class="mgrid">' + ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(function (d) { return '<div class="wd">' + d + '</div>'; }).join('');
      for (var i = 0; i < lead; i++) html += '<div></div>';
      for (var d = 1; d <= days; d++) {
        var key = k + '-' + String(d).padStart(2, '0'), x = map[key];
        if (!x) { html += '<div class="d" style="color:#d4d4d8">' + d + '</div>'; continue; }
        var tip = niceDate(key) + ' · ' + x['Day Type'] + (x.Events ? ' · ' + x.Events : '') + (x['Instruction Day No'] ? ' · Instruction day #' + x['Instruction Day No'] : '') + (x.Clash ? '\nCLASH: ' + x.Clash : '');
        html += '<div class="d ' + clsName(x['Day Type']) + (x.Clash ? ' clash' : '') + '" title="' + esc(tip) + '">' + d + '</div>';
      }
      html += '</div></div>';
    });
    html += '</div>';
    var evs = rows.filter(function (x) { return x.Events || x.Clash; });
    var seen = {};
    html += '<h3 style="margin-top:18px">Key dates</h3><div class="tbl-wrap" style="max-height:320px"><table class="tbl"><thead><tr><th>Date</th><th>Type</th><th>Events</th><th>Clash</th></tr></thead><tbody>' +
      evs.filter(function (x) { var k = x.Events + '|' + x.Clash + '|' + x['Day Type']; if (seen[k] && !x.Clash) return false; seen[k] = 1; return true; })
        .map(function (x) { return '<tr><td>' + esc(niceDate(x.Date)) + '</td><td>' + chip(x['Day Type']) + '</td><td>' + esc(x.Events) + '</td><td style="color:var(--bad)">' + esc(x.Clash) + '</td></tr>'; }).join('') +
      '</tbody></table></div></div>';
    return html;
  }

  function ttMeta(r) {
    var rows = r.rows || [], ex = r.extra || {};
    var days = ex.days || uniq(rows.map(function (x) { return x.Day; }));
    var P = ex.periods || Math.max.apply(null, rows.map(function (x) { return num(x.Period); }).concat([1]));
    var times = ex.times || [];
    if (!times.length) rows.forEach(function (x) { if (x.Time) times[num(x.Period) - 1] = x.Time; });
    return { days: days, P: P, times: times, lunch: ex.lunchAfter || 4 };
  }
  function visTimetable(r) {
    var rows = (r.rows || []).filter(function (x) { return x['Subject Code']; });
    var meta = ttMeta(r), mode = state.tt.mode;
    var classes = uniq((r.rows || []).map(function (x) { return x['Class ID']; })).sort();
    var fac = {};
    rows.forEach(function (x) {
      String(x['Faculty ID']).split(/,\s*/).forEach(function (id, i) { if (id) fac[id] = String(x['Faculty Name']).split(' & ')[i] || id; });
    });
    var rooms = uniq(rows.map(function (x) { return x.Room; }).filter(Boolean)).sort();
    var list = mode === 'class' ? classes.map(function (c) { return [c, c]; }) : mode === 'faculty' ? Object.keys(fac).sort().map(function (f) { return [f, fac[f] + ' (' + f + ')']; }) : rooms.map(function (x) { return [x, x]; });
    var ids = state.tt.id === '*' ? list.map(function (x) { return x[0]; }) : [state.tt.id && list.some(function (x) { return x[0] === state.tt.id; }) ? state.tt.id : (list[0] || [''])[0]];
    var html = '<div class="panel"><div class="panel-head"><h3>🗓️ Timetable view</h3><div class="actions">' +
      '<select class="inp" data-act="tt-mode">' + [['class', 'By class'], ['faculty', 'By faculty'], ['room', 'By room']].map(function (o) { return '<option value="' + o[0] + '"' + (mode === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>' +
      '<select class="inp" data-act="tt-id"><option value="*"' + (state.tt.id === '*' ? ' selected' : '') + '>All (for printing)</option>' + list.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (ids.length === 1 && ids[0] === o[0] ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select></div></div>';
    ids.forEach(function (id) {
      var label = (list.filter(function (x) { return x[0] === id; })[0] || [id, id])[1];
      var mine = rows.filter(function (x) {
        if (mode === 'class') return x['Class ID'] === id;
        if (mode === 'faculty') return String(x['Faculty ID']).split(/,\s*/).indexOf(id) >= 0;
        return x.Room === id;
      });
      var cell = {}; mine.forEach(function (x) { cell[x.Day + '|' + num(x.Period)] = x; });
      var total = mine.length;
      html += '<div class="tt-print-block" style="margin-bottom:18px"><h4 style="margin:4px 0 8px">' + esc(label) + ' <span class="chip">' + total + ' periods / week</span></h4><table class="tt"><thead><tr><th style="width:52px"></th>';
      for (var p = 1; p <= meta.P; p++) {
        html += '<th>P' + p + '<span class="t">' + esc(meta.times[p - 1] || '') + '</span></th>';
        if (p === meta.lunch && p < meta.P) html += '<th style="width:26px"></th>';
      }
      html += '</tr></thead><tbody>';
      meta.days.forEach(function (d, di) {
        html += '<tr><td class="day">' + esc(d) + '</td>';
        var p2 = 1;
        while (p2 <= meta.P) {
          var x = cell[d + '|' + p2], span = 1;
          var key = x ? x['Class ID'] + x['Subject Code'] + x['Faculty ID'] : null;
          while (x && p2 + span <= meta.P && !(p2 + span - 1 === meta.lunch) ) {
            var y = cell[d + '|' + (p2 + span)];
            if (y && y['Class ID'] + y['Subject Code'] + y['Faculty ID'] === key) span++; else break;
          }
          if (x) {
            var line2 = mode === 'class' ? x['Faculty Name'] : mode === 'faculty' ? x['Class ID'] : x['Class ID'] + ' · ' + x['Faculty Name'];
            html += '<td class="slot" colspan="' + span + '" style="background:' + colorFor(x['Subject Code']) + '" title="' + esc(x['Subject Code'] + ' ' + x['Subject Name'] + '\n' + x['Faculty Name'] + '\nRoom ' + x.Room) + '">' +
              '<span class="code">' + esc(x['Subject Code']) + (x.Type === 'Lab' ? ' · LAB' : '') + '</span><span class="nm">' + esc(x['Subject Name']) + '</span><span class="sub">' + esc(line2) + '</span><span class="sub">' + esc(x.Room) + '</span></td>';
          } else html += '<td class="slot free">·</td>';
          if (p2 + span - 1 === meta.lunch && p2 + span - 1 < meta.P) html += di === 0 ? '<td class="lunch" rowspan="' + meta.days.length + '">LUNCH</td>' : '';
          p2 += span;
        }
        html += '</tr>';
      });
      html += '</tbody></table></div>';
    });
    return html + '</div>';
  }

  function visDuty(r) {
    var rows = r.rows || [];
    var q = state.duty.q.toLowerCase();
    var sessions = groupBy(rows, function (x) { return x.Date + '|' + x.Session; });
    var counts = {};
    rows.forEach(function (x) { if (!x['Faculty ID']) return; var c = counts[x['Faculty ID']] = counts[x['Faculty ID']] || { name: x['Faculty Name'], dept: x.Department, n: 0, limit: null }; c.n++; });
    ((r.extra && r.extra.facultyCounts) || []).forEach(function (c) { counts[c.id] = counts[c.id] || { name: c.name, dept: c.dept, n: 0 }; counts[c.id].limit = c.limit; });
    var list = Object.keys(counts).map(function (k) { return Object.assign({ id: k }, counts[k]); }).sort(function (a, b) { return b.n - a.n || (a.id < b.id ? -1 : 1); });
    var max = Math.max.apply(null, list.map(function (c) { return Math.max(c.n, c.limit || 0); }).concat([1]));
    var html = '<div class="grid-2" style="grid-template-columns:2fr 1fr"><div class="panel"><div class="panel-head"><h3>🧑‍🏫 Duties by exam session</h3>' +
      '<input class="inp" style="width:220px" placeholder="Highlight a faculty..." data-act="duty-q" value="' + esc(state.duty.q) + '"></div><div class="sessions">';
    Object.keys(sessions).forEach(function (k) {
      var list2 = sessions[k], x0 = list2[0];
      html += '<div class="session"><h4>' + esc(niceDate(x0.Date)) + ' · ' + esc(x0.Session) + '</h4><div class="when">' + esc(x0.Time) + ' · ' + list2.length + ' duties</div><table>' +
        list2.map(function (x) {
          var hl = q && (String(x['Faculty Name']).toLowerCase().indexOf(q) >= 0 || String(x['Faculty ID']).toLowerCase() === q);
          return '<tr' + (hl ? ' class="hl"' : '') + '><td>' + esc(x.Room) + '</td><td>' + (x['Faculty ID'] ? esc(x['Faculty Name']) + ' <span style="color:var(--muted)">(' + esc(x['Faculty ID']) + ')</span>' : '<span class="chip bad">UNASSIGNED</span>') + '</td></tr>';
        }).join('') + '</table></div>';
    });
    html += '</div></div><div class="panel"><h3>⚖️ Duties per faculty</h3><div class="bars">' +
      list.map(function (c) {
        var over = c.limit !== null && c.limit !== undefined && c.n > c.limit;
        return '<div class="bar-row" title="' + esc(c.name + ' · ' + c.dept) + '"><span class="nm">' + esc(c.name) + '</span><div class="bar"><span class="' + (over ? 'over' : '') + '" style="width:' + (c.n / max * 100) + '%"></span></div><span>' + c.n + (c.limit !== null && c.limit !== undefined ? '/' + c.limit : '') + '</span></div>';
      }).join('') + '</div><div class="legend">Count / limit (limit from Workload_Norms or the Faculty Max Duties column)</div></div></div>';
    return html;
  }

  function visSeating(r) {
    var rows = r.rows || [];
    var sessKeys = uniq(rows.map(function (x) { return x.Date + '|' + x.Session; }));
    if (!sessKeys.length) return '';
    var sk = sessKeys.indexOf(state.seat.session) >= 0 ? state.seat.session : sessKeys[0];
    var sesRows = rows.filter(function (x) { return x.Date + '|' + x.Session === sk; });
    var rooms = uniq(sesRows.map(function (x) { return x.Room; }));
    var roomSel = state.seat.room === 'all' || rooms.indexOf(state.seat.room) < 0 ? 'all' : state.seat.room;
    var codes = uniq(sesRows.map(function (x) { return x['Subject Code']; }));
    var subjNames = (r.extra && r.extra.subjects) || {};
    var html = '<div class="panel"><div class="panel-head"><h3>🪑 Seat maps</h3><div class="actions">' +
      '<select class="inp" data-act="seat-session">' + sessKeys.map(function (k) { var p = k.split('|'); return '<option value="' + esc(k) + '"' + (k === sk ? ' selected' : '') + '>' + esc(niceDate(p[0]) + ' · ' + p[1]) + '</option>'; }).join('') + '</select>' +
      '<select class="inp" data-act="seat-room"><option value="all">All rooms (' + rooms.length + ')</option>' + rooms.map(function (x) { return '<option' + (x === roomSel ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join('') + '</select></div></div>' +
      '<div class="legend" style="margin:0 0 12px">' + codes.map(function (c) { return '<span><i style="background:' + colorFor(c) + ';border:1px solid #ccc"></i>' + esc(c) + (subjNames[c] ? ' ' + esc(subjNames[c]) : '') + '</span>'; }).join('') + '</div>';
    // room summary
    var byRoom = groupBy(sesRows, function (x) { return x.Room; });
    html += '<div class="tbl-wrap" style="max-height:300px;margin-bottom:14px"><table class="tbl"><thead><tr><th>Room</th><th>Seated</th><th>Subject: roll range (count), for the notice board</th></tr></thead><tbody>' +
      rooms.map(function (rm) {
        var g = groupBy(byRoom[rm], function (x) { return x['Subject Code']; });
        return '<tr><td><b>' + esc(rm) + '</b></td><td>' + byRoom[rm].length + '</td><td>' + Object.keys(g).map(function (c) {
          var rolls = g[c].map(function (x) { return String(x['Roll No']); }).sort();
          return '<b>' + esc(c) + '</b>: ' + esc(rolls[0]) + ' to ' + esc(rolls[rolls.length - 1]) + ' (' + rolls.length + ')';
        }).join(' &nbsp;·&nbsp; ') + '</td></tr>';
      }).join('') + '</tbody></table></div><div class="rooms">';
    (roomSel === 'all' ? rooms : [roomSel]).forEach(function (rm) {
      var list = byRoom[rm];
      var R = Math.max.apply(null, list.map(function (x) { return num(x.Row); })), C = Math.max.apply(null, list.map(function (x) { return num(x.Column); }));
      var at = {}; list.forEach(function (x) { at[num(x.Row) + '|' + num(x.Column)] = x; });
      html += '<div class="room"><div class="print-only"><b>' + esc(CFG.institute || '') + '</b> · Seating plan · ' + esc(niceDate(sk.split('|')[0])) + ' ' + esc(sk.split('|')[1]) + '</div>' +
        '<div class="room-head"><h4>' + esc(rm) + '</h4><span class="chip">' + list.length + ' students</span></div><div class="board">BOARD / INVIGILATOR</div>' +
        '<div class="seats" style="grid-template-columns:repeat(' + C + ',1fr)">';
      for (var i = 1; i <= R; i++) for (var j = 1; j <= C; j++) {
        var x = at[i + '|' + j];
        html += x ? '<div class="seat" style="background:' + colorFor(x['Subject Code']) + '" title="Seat ' + esc(x['Seat No']) + ' · ' + esc(x['Roll No']) + ' · ' + esc(x.Branch + '-' + x.Year) + ' · ' + esc(x['Subject Code']) + '"><b>' + esc(x['Seat No']) + '</b>' + esc(x['Roll No']) + '</div>'
          : '<div class="seat empty"><b>' + ((i - 1) * C + j) + '</b>empty</div>';
      }
      html += '</div></div>';
    });
    return html + '</div></div>';
  }

  function visWorkload(r) {
    var rows = r.rows || [];
    var maxScale = Math.max.apply(null, rows.map(function (x) { return Math.max(num(x['Total Periods']), num(x['Norm Max'])); }).concat([20])) + 2;
    return '<div class="panel"><h3>⚖️ Teaching load vs norms</h3><div class="legend" style="margin:-4px 0 12px"><span><i style="background:rgba(5,150,105,.25)"></i>Norm band (min-max)</span><span><i style="background:var(--indigo)"></i>Within</span><span><i style="background:#f59e0b"></i>Under</span><span><i style="background:var(--bad)"></i>Over</span></div>' +
      '<div class="tbl-wrap" style="max-height:none"><table class="tbl"><thead><tr><th>Faculty</th><th>Dept · Designation</th><th style="min-width:200px">Periods / week</th><th>Total</th><th>Max/day</th><th>Duties</th><th>Status</th><th>Suggestion (from solver)</th></tr></thead><tbody>' +
      rows.map(function (x) {
        var tot = num(x['Total Periods']), mn = x['Norm Min'] === '' ? null : num(x['Norm Min']), mx = x['Norm Max'] === '' ? null : num(x['Norm Max']);
        var cls = mx !== null && tot > mx ? 'over' : mn !== null && tot < mn ? 'under' : '';
        return '<tr><td><b>' + esc(x['Faculty Name']) + '</b><br><span style="color:var(--muted)">' + esc(x['Faculty ID']) + '</span></td><td>' + esc(x.Department) + '<br><span style="color:var(--muted)">' + esc(x.Designation) + '</span></td>' +
          '<td><div class="load">' + (mn !== null && mx !== null ? '<div class="band" style="left:' + (mn / maxScale * 100) + '%;width:' + ((mx - mn) / maxScale * 100) + '%"></div>' : '') +
          '<div class="fill ' + cls + '" style="width:' + (tot / maxScale * 100) + '%"></div></div><span style="font-size:11px;color:var(--muted)">' + esc(x['Timetable Periods']) + ' timetable + ' + esc(x['External Periods']) + ' external · norm ' + esc(x['Norm Min']) + '-' + esc(x['Norm Max']) + '</span></td>' +
          '<td><b>' + tot + '</b></td><td>' + esc(x['Max Periods In A Day']) + '</td><td>' + esc(x['Exam Duties']) + '/' + esc(x['Duty Limit']) + '</td><td>' + chip(x.Status) + '</td><td style="max-width:320px">' + esc(x.Suggestion) + '</td></tr>';
      }).join('') + '</tbody></table></div></div>';
  }

  /* ------------------------------ events ------------------------------ */
  document.addEventListener('click', function (ev) {
    var el = ev.target.closest('[data-act]');
    if (!el) { if (ev.target.id === 'modal') qs('#modal').classList.add('hidden'); return; }
    var act = el.getAttribute('data-act'), m = el.getAttribute('data-m');
    if (act === 'nav') { location.hash = '#/' + el.getAttribute('data-page'); }
    else if (act === 'generate') generate(m);
    else if (act === 'load') loadSaved(m);
    else if (act === 'approve') openApprove(m);
    else if (act === 'do-approve') doApprove(m);
    else if (act === 'close-modal') { qs('#modal').classList.add('hidden'); render(); }
    else if (act === 'print') window.print();
    else if (act === 'csv') downloadCsv(m);
    else if (act === 'shuffle') { state.seed[m] = 1 + Math.floor(Math.random() * 999); generate(m); }
    else if (act === 'refresh-dash') { state.runs = null; state.approvals = null; state.dashLoaded = false; render(); }
    else if (act === 'test-conn') testConnection();
    else if (act === 'tbl-all') { state.table[m] = Object.assign({ q: '' }, state.table[m], { all: true, open: true }); render(); }
    else if (act === 'save-settings') {
      var url = qs('#set-url').value.trim();
      LS.set('vajra.settings', { webhookUrl: url, accessKey: qs('#set-key').value, demo: qs('#set-demo').checked });
      state.dashLoaded = false; state.runs = null; state.approvals = null;
      toast('Settings saved.', 'ok');
      if (!qs('#set-demo').checked && url && !/\/webhook\//.test(url)) toast('The URL usually looks like https://NAME.app.n8n.cloud/webhook/vajra-scheduler', 'warn');
      if (/webhook-test/.test(url)) toast('This is the TEST URL. It only works while n8n is listening. Use the Production URL.', 'warn');
      render();
    } else if (act === 'clear-local') {
      Object.keys(localStorage).filter(function (k) { return k.indexOf('vajra.last.') === 0 || k.indexOf('vajra.demo.') === 0; }).forEach(LS.del);
      state.results = {}; toast('Cleared saved results in this browser.', 'ok'); render();
    }
  });
  document.addEventListener('change', function (ev) {
    var el = ev.target, act = el.getAttribute('data-act');
    if (el.id === 'seed') { state.seed[el.getAttribute('data-m')] = el.value; return; }
    if (act === 'tt-mode') { state.tt = { mode: el.value, id: '' }; render(); }
    else if (act === 'tt-id') { state.tt.id = el.value; render(); }
    else if (act === 'seat-session') { state.seat.session = el.value; state.seat.room = 'all'; render(); }
    else if (act === 'seat-room') { state.seat.room = el.value; render(); }
  });
  var typing;
  document.addEventListener('input', function (ev) {
    var el = ev.target, act = el.getAttribute('data-act');
    if (act !== 'tbl-filter' && act !== 'duty-q') return;
    clearTimeout(typing);
    typing = setTimeout(function () {
      var pos = el.selectionStart, m = el.getAttribute('data-m');
      if (act === 'tbl-filter') state.table[m] = { q: el.value, all: false, open: true };
      else state.duty.q = el.value;
      render();
      var again = qs('[data-act="' + act + '"]');
      if (again) { again.focus(); try { again.setSelectionRange(pos, pos); } catch (e) { /* ignore */ } }
    }, 250);
  });
  document.addEventListener('toggle', function (ev) {
    var el = ev.target;
    if (el.id && el.id.indexOf('tbl-') === 0) { var m = el.getAttribute('data-m'); state.table[m] = Object.assign({ q: '', all: false }, state.table[m], { open: el.open }); }
  }, true);
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') qs('#modal').classList.add('hidden'); });

  function route() {
    var p = (location.hash || '').replace(/^#\/?/, '').split('?')[0] || 'dashboard';
    state.page = p;
    render();
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', route);

  /* ------------------------------ self-test (?selftest) ------------------------------ */
  function selfTest() {
    LS.set('vajra.settings', { webhookUrl: '', accessKey: '', demo: true });
    var log = [];
    var chain = Promise.resolve();
    ORDER.forEach(function (m) {
      chain = chain.then(function () { return demoApi('run', { module: m, options: { seed: 1 } }); }).then(function (r) {
        r.source = 'run'; state.results[m] = r; state.page = m; render();
        var ok = qs('#view').innerHTML.indexOf('Something went wrong') < 0;
        log.push(m + ':' + (ok ? 'OK' : 'RENDER-FAIL') + ':' + r.rows.length);
      }).catch(function (e) { log.push(m + ':ERROR:' + e.message); });
    });
    chain.then(function () {
      ['dashboard', 'settings', 'approvals'].forEach(function (p) { state.page = p; render(); log.push(p + ':' + (qs('#view').innerHTML.indexOf('Something went wrong') < 0 ? 'OK' : 'RENDER-FAIL')); });
      state.page = (location.hash || '').replace(/^#\/?/, '') || 'timetable'; render();
      var out = document.createElement('pre'); out.id = 'selftest-result';
      out.style.cssText = 'position:fixed;left:0;right:0;bottom:0;margin:0;padding:4px 8px;font-size:10px;background:#fffbe6;z-index:99';
      out.textContent = 'SELFTEST ' + log.join(' | ');
      document.body.appendChild(out);
    });
  }

  if (/selftest/.test(location.search)) selfTest(); else route();
})();
