# Smart Scheduling & Resource Allocation Agent: No-Code Build (n8n Cloud)

**VIIT, Visakhapatnam · Team 1 of 3 · Consultation partner: Vajra.ai**

This guide takes you from zero to a working pilot in about **45 minutes**. No coding is needed. You will:

1. Put the data in a **Google Sheet** (template provided)
2. Import **one n8n workflow** (provided)
3. Connect 3 logins: Google Sheets, Gemini, Gmail
4. Open the **web dashboard** (provided) and connect it to n8n

> **Golden rule:** AI never does the maths. Every timetable, roster, seat plan and workload figure is calculated by the **Scheduling Engine**, a fixed set of rules inside n8n that gives the same answer every time. **Gemini only explains** the result and **drafts notices**. **The HoD / Dean approves** everything before it is shared.

---

## 0. What is in the folder

```
smart-scheduling-agent/
├── SETUP_GUIDE.md                         ← this guide
├── google-sheets/
│   └── VIIT_Smart_Scheduling_Data.xlsx    ← the Google Sheet template (18 tabs, sample data)
├── n8n/
│   └── Vajra_VIIT_Smart_Scheduling_Agent.json  ← the workflow to import into n8n Cloud
├── ui/                                    ← the web dashboard (open index.html)
│   ├── index.html   styles.css   app.js   config.js
│   ├── engine.js        ← the scheduling engine (same code that runs inside n8n)
│   └── sample-data.js   ← sample data for Demo mode
└── tools/                                 ← only for maintainers (rebuild + tests)
```

**Try it right now with no setup:** double-click `ui/index.html`. It opens in **Demo mode** with sample data. Click **Generate** on any module.

---

## 1. Accounts you need (all have free tiers)

| Account | Used for | Where |
|---|---|---|
| Google account (preferably an institute account such as `scheduling@viit…`) | Google Sheet, Gmail, Gemini key | accounts.google.com |
| n8n Cloud | Runs the workflow | https://n8n.io → **Get started** (14-day trial, then Starter plan) |
| Google AI Studio | Gemini API key | https://aistudio.google.com |

> Tip: use **one shared institute Google account** for the Sheet, Gmail and the Gemini key, not a personal account. Then the agent keeps working when people change roles.

---

## 2. Create the Google Sheet (5 min)

1. Open **Google Drive** → **New → File upload** → choose `google-sheets/VIIT_Smart_Scheduling_Data.xlsx`.
2. Double-click the uploaded file → it opens in Google Sheets.
3. Click **File → Save as Google Sheets**. A new copy opens. **Use this copy from now on.** n8n needs a real Google Sheet, not an .xlsx file.
4. Rename it, for example: `VIIT Smart Scheduling – 2026-27 Even Sem`.
5. **Copy the Sheet ID** from the address bar. It is the long part between `/d/` and `/edit`:
   ```
   https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=0
                                          └──────────── this is the Sheet ID ────────────┘
   ```
   (You may also paste the whole URL later; n8n extracts the ID automatically.)
6. Check that these **18 tabs** exist. **Do not rename tabs or header cells.**

| Colour | Tabs | Who edits |
|---|---|---|
| 🟦 Indigo = **inputs** | Settings, Calendar_Inputs, Faculty, Workload_Norms, Classes, Subjects, Rooms, Exam_Schedule, Students, Leave | Faculty lead / HoD |
| 🟩 Teal = **drafts** | Calendar_Draft, Timetable_Draft, Duty_Roster, Seating_Plan, Workload_Report | Written by n8n (overwritten each run) |
| ⬜ Grey = **logs** | Run_Log, Approvals | Appended by n8n |

Keep the sample data for the first test. Replace it with real data later (see §9).

---

## 3. Get a Gemini API key (2 min)

1. Go to **https://aistudio.google.com** → sign in.
2. Click **Get API key → Create API key** (choose or create a Google Cloud project).
3. Copy the key (starts with `AIza…`). Keep it private.

---

## 4. Import and configure the n8n workflow (15 min)

### 4.1 Import
1. Log in to **n8n Cloud** (`https://YOURNAME.app.n8n.cloud`).
2. **Overview → Create Workflow** (or **+** → Workflow).
3. Click the **⋯** menu (top right) → **Import from File…** → choose `n8n/Vajra_VIIT_Smart_Scheduling_Agent.json`.
4. You will see 4 lanes with yellow setup notes:

```
Webhook ─┐                         ┌─ ▶ RUN:  Read All Sheets → Scheduling Engine → Engine OK? → Clear/Write draft tab
Weekly  ─┴→ Config → Validate → Route ┤                                       └→ AI Explain (Gemini) → Build Response → Respond / Log Run
                                      ├─ 📄 GET DATA: Read One Tab → Pack Rows → Respond
                                      ├─ ✅ APPROVE: Read Approval Data → Prepare → Log Approval + Draft Notice (Gemini) → Respond → Gmail
                                      ├─ 🔌 PING:   Read Settings Tab → Ping Info → Respond
                                      └─ ❌ DENY:   Respond Denied
```

### 4.2 Fill the **Config** node
Double-click **Config** and set the 5 values:

| Field | What to enter | Example |
|---|---|---|
| `SHEET_ID` | Sheet ID from §2 (or the full Sheet URL) | `1AbCdEf…789` |
| `ACCESS_KEY` | A password of your choice. The dashboard must send the same key | `viit-sched-7Kq92` |
| `HOD_EMAIL` | HoD / faculty-lead email. Gets test emails + weekly workload report | `hod.cse@viit.ac.in` |
| `NOTICE_TO` | Who receives approval notices when live (comma-separated or a Google Group) | `cse-faculty@viit.ac.in` |
| `TEST_MODE` | Keep `true` during the pilot. **All emails then go only to HOD_EMAIL** | `true` |

### 4.3 Connect Google Sheets (8 blue HTTP nodes)
These nodes talk to the Google Sheets API directly. This is faster and uses fewer quota calls than the standard Sheets node.

1. Double-click **Read All Sheets**.
2. *Authentication* is already **Predefined Credential Type** and *Credential Type* is **Google Sheets OAuth2 API**.
3. In **Google Sheets OAuth2 API** → **Create New Credential** → click **Sign in with Google** → choose the Google account that owns the Sheet → **Allow**.
4. Close the node. Open each of the other HTTP nodes and **select the same credential** from the dropdown:
   `Clear Output Tab`, `Write Output Tab`, `Log Run`, `Read One Tab`, `Read Approval Data`, `Log Approval`, `Read Settings Tab`.

> If a node still shows a red ⚠, it has no credential yet.

### 4.4 Connect Gemini (2 nodes)
1. Double-click **Gemini (Explain)** (small node under *AI Explain*).
2. **Credential → Create New** → type **Google Gemini (PaLM) API** → paste your API key. Leave Host as `https://generativelanguage.googleapis.com` → **Save**.
3. **Model**: keep `models/gemini-2.5-flash` or pick the newest *Flash* model in the list.
4. Open **Gemini (Notice)** and select the same credential.

### 4.5 Connect Gmail (3 nodes)
1. Double-click **Send Notice Email** → **Credential → Create New → Gmail OAuth2 API → Sign in with Google** (use the institute account that should send the mails).
2. Select the same credential in **Send Duty Email** and **Email HoD (Weekly)**.

> Gmail nodes are set to *continue on error*, so a mail problem never blocks the dashboard. Check **Executions** if a mail does not arrive.

### 4.6 Save, activate and copy the URL
1. Click **Save** (Ctrl+S).
2. Switch the workflow **on**: click **Publish** (newer n8n) or set the **Active** toggle (older n8n) at the top right.
3. Double-click **Webhook** → open the **Production URL** tab → **copy** the URL:
   ```
   https://YOURNAME.app.n8n.cloud/webhook/vajra-scheduler
   ```
   ⚠ Do **not** use the *Test URL* (`/webhook-test/…`). It only works while the editor is listening.

### 4.7 Quick test from your computer (optional)
Windows PowerShell:
```powershell
Invoke-RestMethod -Method Post -Uri "https://YOURNAME.app.n8n.cloud/webhook/vajra-scheduler" `
  -ContentType "application/json" -Body '{"action":"ping","key":"YOUR_ACCESS_KEY"}'
```
Expected: `ok: True, message: Connected: n8n OK, Google Sheet OK, institute: Vignan's Institute …`

---

## 5. Connect the web dashboard (3 min)

1. Open `ui/index.html` (double-click; Chrome or Edge recommended).
2. Go to **⚙️ Settings**.
3. **Untick Demo mode**, paste the **Production URL**, type the **ACCESS_KEY** → **💾 Save**.
4. Click **🔌 Test connection**. You should see *Connected: n8n OK, Google Sheet OK*.

*Alternative:* put the URL and key in `ui/config.js` (`webhookUrl`, `accessKey`) so every computer that opens the folder is pre-configured.

### Sharing the dashboard with HoDs / Exam Cell
Any of these work (the dashboard is static HTML; it has no server of its own):
- **Simplest:** copy the `ui` folder to a shared drive; users double-click `index.html`.
- **Web link:** drag the `ui` folder onto **https://app.netlify.com/drop** (free) → you get a link.
- **College server:** copy the `ui` folder to any web server (Apache/Nginx/IIS).

> 🔒 Anyone with the URL **and** the access key can run the agent. Share the key only with HoD / Dean / Exam Cell staff. Change `ACCESS_KEY` in the Config node any time.

---

## 6. First full test run (10 min)

Run the modules **in this order** (later modules use earlier results):

| # | Page | Click | What you should see |
|---|---|---|---|
| 1 | 📅 Academic Calendar | **▶ Generate** | 85 instruction days, **2 clashes** (Tech Fest overlaps Mid-I; Mid-II on a holiday) + a suggested new date |
| 2 | 🗓️ Timetable | **▶ Generate** | 132/132 periods placed, **0 clashes**, colour grid per class / faculty / room |
| 3 | 🪑 Seating Plan | **▶ Generate** | 1,580 seats, 0 unseated, no same-subject neighbours, printable seat maps |
| 4 | 🧑‍🏫 Duty Roster | **▶ Generate** | 57/57 duties; F04 is skipped on 8–9 Feb (approved leave) |
| 5 | ⚖️ Workload | **▶ Generate** | 1 overloaded (F02), 1 underloaded (F14), with a concrete re-allocation suggestion |

Each run takes about 10–40 seconds. Then:
- Open the Google Sheet. The teal draft tab is filled and **Run_Log** has a new row.
- Each page shows **Solver findings** (from the engine) and an **AI explanation** (from Gemini).
- Click **✓ Approve** → enter the approver name → Gemini drafts a notice → it is emailed (to `HOD_EMAIL` while TEST_MODE = true). For the **Duty Roster**, every faculty member also gets **their own duties** by email (all redirected to HOD_EMAIL in test mode).
- **🖨 Print / PDF** prints the current view (choose *Save as PDF*). On the Seating page each room prints on its own page for notice boards.
- **⬇ CSV** downloads the rows. **⤓ Load saved** reloads the last draft from the Sheet.

**Weekly workload check:** every Monday 08:00 the workflow runs the workload check by itself and emails the summary to `HOD_EMAIL`. Change the time in the **Weekly Workload Check** node.

---

## 7. How each module works (plain English)

| Module | Inputs (tabs) | Rules the engine applies | Output tab |
|---|---|---|---|
| **Academic Calendar** | Settings, Calendar_Inputs | Day type per date (Instruction / Holiday / Exam / Event / Weekend); counts instruction days vs `MIN_INSTRUCTION_DAYS`; flags exam-on-holiday, event-during-exam, two exams same day; suggests the nearest free instruction days for **flexible** events | Calendar_Draft |
| **Timetable** | Settings, Classes, Subjects, Faculty, Rooms | No class / faculty / room double-booking; faculty unavailability; labs in continuous blocks that never cross lunch; max periods per faculty per day; one theory period per subject per day; spreads load; tries `TIMETABLE_ATTEMPTS` variations and keeps the best; then **re-checks every hard rule independently** | Timetable_Draft |
| **Seating Plan** | Exam_Schedule, Students, Rooms | Rooms in order of size; students in roll-number order; **no same-subject neighbour on the left or in front**; single-subject sessions get alternate seating | Seating_Plan |
| **Duty Roster** | Exam_Schedule, Students, Rooms, Faculty, Workload_Norms, Leave, Subjects | `INVIGILATORS_PER_ROOM` + `RESERVE_INVIGILATORS_PER_SESSION`; skips **approved** leave; respects duty limits; fewest duties first; avoids own-subject and same-day double duty | Duty_Roster |
| **Workload** | Faculty, Workload_Norms, Subjects, Timetable_Draft, Duty_Roster | Teaching + external periods vs designation min/max; heaviest day; exam duties vs limit; suggests a same-department move for overload | Workload_Report |

**Variation number** (Timetable / Duty): the same data and the same number always give the same result. A different number gives a different, equally valid arrangement. Use 🎲 to try another.

---

## 8. Moving from pilot to live

1. Replace the sample data with real data (§9). Generate each module and review it with the HoD.
2. In **Config**: set `TEST_MODE` = `false` and `NOTICE_TO` = the real faculty list / Google Group.
3. Make sure faculty **Email** addresses in the Faculty tab are correct (used for personal duty mails).
4. **Save** the workflow. It stays active.

---

## 9. Entering real data: column reference

**General:** one row per item, no merged cells, no blank header cells. Dates as **YYYY-MM-DD** (DD/MM/YYYY also works). Lists are separated by commas.

### Settings
| Key | Meaning |
|---|---|
| `SEMESTER_START`, `SEMESTER_END` | Range shown on the calendar |
| `WORKING_DAYS` | e.g. `Mon,Tue,Wed,Thu,Fri,Sat` |
| `MIN_INSTRUCTION_DAYS` | University minimum (e.g. 90) |
| `PERIODS_PER_DAY`, `PERIOD_TIMES`, `LUNCH_AFTER_PERIOD` | Day structure |
| `MAX_FACULTY_PERIODS_PER_DAY` | Hard daily limit per faculty |
| `MAX_SAME_SUBJECT_PER_DAY` | Theory periods of one subject per class per day |
| `TIMETABLE_ATTEMPTS` | Variations tried (60 is plenty; more = slower) |
| `INVIGILATORS_PER_ROOM`, `RESERVE_INVIGILATORS_PER_SESSION` | Exam duty sizing |
| `AVOID_SAME_DAY_DOUBLE_DUTY`, `AVOID_OWN_SUBJECT_DUTY` | `Yes` / `No` |

### Calendar_Inputs
`Start Date`, `End Date` (blank = one day), `Title`, `Category`, `Fixed` (Yes/No), `Notes`.
Categories: **Instruction Start**, **Last Instruction Day**, **Holiday**, **Mid Exam / Lab Exam / Semester Exam** (any category containing "Exam"), **Institute Event / University Event**. `Fixed = No` means the event may be moved, so the engine suggests a new date if it clashes.

### Faculty
`Faculty ID` (unique, e.g. F01), `Name`, `Department`, `Designation` (must match Workload_Norms), `Email`, `Phone`,
`Unavailable Slots` (`Sat` = whole day, `Mon-1,Fri-7` = day-period), `External Periods` (teaching outside this timetable), `Max Duties` (blank = from norms), `Duty Exempt` (Yes/No).

### Workload_Norms
`Designation`, `Min Periods Per Week`, `Max Periods Per Week`, `Max Exam Duties`.

### Classes
`Class ID` (e.g. CSE-2A), `Department`, `Year`, `Section`, `Strength`, `Home Room` (theory room; must exist in Rooms).

### Subjects (one row per class × subject)
`Class ID`, `Subject Code`, `Subject Name`, `Type` (Theory/Lab), `Periods Per Week`, `Faculty ID` (two teachers: `F03,F04`), `Block Size` (labs: 2 or 3 continuous periods), `Room Type` (Classroom/Lab; Soft Skills etc. can be Lab-type in Classroom), `Preferred Room` (optional fixed room).

### Rooms
`Room ID`, `Block`, `Type` (Classroom / Lab / Seminar Hall), `Capacity`, `Exam Rows`, `Exam Columns` (seats = rows × columns), `Use For Exams` (Yes/No). Optional column `Exam Priority` (1 = fill first).

### Exam_Schedule (one row per branch-year-subject paper)
`Exam Name`, `Date`, `Session` (FN/AN), `Start Time`, `End Time`, `Branch`, `Year`, `Subject Code`, `Subject Name`.

### Students
`Roll No`, `Branch`, `Year`, `Section`. Branch and Year must match Exam_Schedule exactly (e.g. `CSE` + `2`). Paste from the university / ERP export.

### Leave
`Faculty ID`, `From Date`, `To Date`, `Reason`, `Status` (only **Approved** is respected).

---

## 10. Troubleshooting

| Symptom | Cause → Fix |
|---|---|
| *Could not reach n8n (network or CORS)* | Wrong URL, or workflow not Active/Published. Use the **Production URL**. |
| *HTTP 404 … no JSON* | Workflow is off, or you used the Test URL. |
| *Wrong access key* | Key in dashboard Settings ≠ `ACCESS_KEY` in Config. |
| *Setup incomplete: paste your Google Sheet ID* | Config → `SHEET_ID` still has the placeholder. |
| *Could not read the Google Sheet … Unable to parse range: Leave* | A tab is missing or renamed. Tab names must match exactly. |
| *…The caller does not have permission / 403* | The Google credential's account cannot open the Sheet. Share the Sheet with that account (Editor). |
| *AI explanation unavailable (…)* | Gemini credential missing/invalid or free quota reached. The solver result is still complete; fix the key and re-run. |
| *Not saved to Sheet* chip | Write step failed. Open n8n → **Executions** → click the run → see the red node. |
| Timetable shows *Could not place …* | Not enough free slots. The message names the blocker (class full, faculty busy/unavailable, room/daily limit). Relax `Unavailable Slots`, raise `MAX_FACULTY_PERIODS_PER_DAY`, add a lab room, or try another Variation. |
| Seating shows *students could not be seated* | Add exam rooms or rows/columns in Rooms (the neighbour rule needs spare seats, about 2× the largest subject group). |
| Duty shows *No eligible invigilator* | Too many on leave or limits too low. Raise `Max Exam Duties` or add faculty. |
| Emails not arriving | TEST_MODE = true sends everything to HOD_EMAIL. Check spam, and the Gmail node in Executions. |
| *Too many requests (429)* | Google Sheets quota (60 reads/min). Wait a minute. |

**Where to look first:** n8n → **Executions** (left menu). Every run is listed; click one to see each node's input and output.

---

## 11. Architecture (for the consultant / reviewers)

```
 Dashboard (ui/index.html) ── POST {action, module, key} ──► n8n Webhook (one URL)
                                                              │
   Google Sheet ◄── batchGet (1 call, 12 tabs) ───────────────┤ Scheduling Engine (Code node)
   Google Sheet ◄── clear + write draft tab, append Run_Log ──┤   deterministic solver, no AI
   Gemini       ◄── "explain only, never recalculate" prompt ─┤ AI Explain / Draft Notice
   Gmail        ◄── notices + personal duty mails (approved) ─┘ only after HoD/Dean approval
```

- **Why no OR-Tools server?** n8n Cloud cannot install Python libraries. The engine is a constraint solver written in JavaScript (greedy placement + many seeded variations + an independent hard-rule check). It runs inside the n8n Code node with no extra server, which keeps the no-code build simple. For larger institutes (dozens of departments), the *coding way* replaces it with Google OR-Tools behind the same webhook actions. The dashboard and Sheet do not change.
- **Same engine twice:** `ui/engine.js` runs inside n8n *and* in the dashboard's Demo mode, so the demo shows exactly what the live system does.
- **Audit trail:** Run_Log (every generation + AI text) and Approvals (who approved what, when, to whom it was sent).

### Maintainers: changing the engine
Edit `ui/engine.js`, then run (Node.js 18+ and Python 3 with `openpyxl`):
```bash
node tools/build-sample-data.js   # sample data → tools/sample-data.json, ui/sample-data.js
node tools/test-engine.js         # hard-rule tests on all 5 modules
node tools/build-workflow.js      # rebuilds n8n/Vajra_VIIT_Smart_Scheduling_Agent.json
node tools/simulate-workflow.js   # runs every n8n Code node locally with mocked Google replies
python tools/make_sheets.py       # rebuilds the Google Sheet template
```
After rebuilding, either re-import the workflow, or open the **Scheduling Engine** node in n8n and paste the new code.

---

## 12. Weekly operating rhythm (suggested)

| When | Who | Action |
|---|---|---|
| Start of semester | Dean Academics | Update Calendar_Inputs → Generate calendar → fix clashes → Approve |
| 2 weeks before classes | HoD | Update Subjects/Faculty → Generate timetable → review → Approve |
| Every Monday 08:00 | Automatic | Workload check emailed to HoD |
| 1 week before exams | Exam Cell | Update Exam_Schedule, Students, Leave → Seating → Duty → Approve (faculty get personal duty mails) |
| Any change (leave, swap) | Exam Cell | Update Leave → Generate duty again → Approve |

*Sample names, emails and dates in the template are fictitious. Verify holiday dates against the official university / state calendar.*
