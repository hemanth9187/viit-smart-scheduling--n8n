"""Builds the Google Sheets template (upload to Google Drive -> opens as a Google Sheet).
Run: python tools/make_sheets.py  ->  google-sheets/VIIT_Smart_Scheduling_Data.xlsx"""
import json
import os
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill, Border, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = json.load(open(os.path.join(ROOT, 'tools', 'sample-data.json'), encoding='utf-8'))
data, outputs = src['data'], src['outputs']

INPUT_FILL = PatternFill('solid', fgColor='3730A3')     # indigo = you fill these
OUTPUT_FILL = PatternFill('solid', fgColor='0F766E')    # teal   = n8n writes these
LOG_FILL = PatternFill('solid', fgColor='475569')       # slate  = logs
WHITE = Font(bold=True, color='FFFFFF')
thin = Side(style='thin', color='D4D4D8')

TEXT_COLS = {'Start Date', 'End Date', 'Date', 'From Date', 'To Date', 'Roll No', 'Value', 'Start Time', 'End Time',
             'Unavailable Slots', 'Faculty ID', 'Year', 'Time', 'Timestamp'}

DESC = {
    'Settings': 'General rules. Change values in column B only. Dates as YYYY-MM-DD.',
    'Calendar_Inputs': 'University dates, holidays, exams and events. Category decides the day type. Fixed = No means the event may be moved.',
    'Faculty': 'One row per faculty. Unavailable Slots: "Sat" (whole day) or "Mon-1,Fri-7" (day-period). External Periods = teaching outside this timetable.',
    'Workload_Norms': 'Teaching norms per designation (periods per week) and exam duty limit.',
    'Classes': 'One row per class/section. Home Room is used for theory periods.',
    'Subjects': 'What each class studies and who teaches it. Several faculty: "F03,F04". Lab Block Size = consecutive periods.',
    'Rooms': 'All rooms. Labs need Type = Lab. Exam Rows x Exam Columns = seats used for exams.',
    'Exam_Schedule': 'One row per branch-year-subject exam. Session = FN or AN.',
    'Students': 'Roll list used for seating. Branch + Year must match Exam_Schedule.',
    'Leave': 'Approved leave is respected in the duty roster.',
}

wb = Workbook()
readme = wb.active
readme.title = 'README'
lines = [
    ('VIIT Smart Scheduling & Resource Allocation - Data Sheet', True),
    ('Built with Vajra.ai. Do NOT rename tabs or column headers. n8n reads them by name.', False),
    ('', False),
    ('INDIGO tabs = inputs you maintain:', True),
] + [(f'  {k}: {v}', False) for k, v in DESC.items()] + [
    ('', False),
    ('TEAL tabs = drafts written by n8n (overwritten on every run, do not edit by hand):', True),
    ('  Calendar_Draft, Timetable_Draft, Duty_Roster, Seating_Plan, Workload_Report', False),
    ('GREY tabs = logs appended by n8n: Run_Log (every run) and Approvals (every approval).', True),
    ('', False),
    ('Golden rule: the solver does all calculations; Gemini only explains and drafts notices.', True),
    ('Every timetable, roster and seat plan needs HoD / Dean approval (Approve button in the UI) before it is shared.', False),
    ('', False),
    ('Sample data is fictitious. Replace it with real VIIT data before the pilot.', True),
]
for i, (t, b) in enumerate(lines, 1):
    c = readme.cell(row=i, column=1, value=t)
    c.font = Font(bold=b, size=14 if i == 1 else 11, color='1E1B4B' if b else '334155')
readme.column_dimensions['A'].width = 140


def add_sheet(name, headers, rows, fill):
    ws = wb.create_sheet(name)
    for j, h in enumerate(headers, 1):
        c = ws.cell(row=1, column=j, value=h)
        c.fill, c.font = fill, WHITE
        c.alignment = Alignment(vertical='center', wrap_text=True)
        c.border = Border(bottom=thin)
    for i, r in enumerate(rows, 2):
        for j, h in enumerate(headers, 1):
            val = r.get(h, '')
            if h in TEXT_COLS:
                val = '' if val is None else str(val)
            c = ws.cell(row=i, column=j, value=val)
            if h in TEXT_COLS:
                c.number_format = '@'
    for j, h in enumerate(headers, 1):
        longest = max([len(str(h))] + [len(str(r.get(h, ''))) for r in rows[:200]])
        ws.column_dimensions[get_column_letter(j)].width = min(max(12, longest + 3), 60)
        if h in TEXT_COLS:  # keep future typed values as plain text too
            for i in range(len(rows) + 2, len(rows) + 300):
                ws.cell(row=i, column=j).number_format = '@'
    ws.row_dimensions[1].height = 30
    ws.freeze_panes = 'A2'
    return ws


def dropdown(ws, col_header, options, rows=600):
    headers = [c.value for c in ws[1]]
    if col_header not in headers:
        return
    col = get_column_letter(headers.index(col_header) + 1)
    dv = DataValidation(type='list', formula1='"' + ','.join(options) + '"', allow_blank=True)
    dv.add(f'{col}2:{col}{rows}')
    ws.add_data_validation(dv)


for name, rows in data.items():
    headers = list(rows[0].keys())
    ws = add_sheet(name, headers, rows, INPUT_FILL)
    if name == 'Calendar_Inputs':
        dropdown(ws, 'Category', ['Instruction Start', 'Last Instruction Day', 'Holiday', 'Mid Exam', 'Lab Exam', 'Semester Exam', 'Institute Event', 'University Event'])
        dropdown(ws, 'Fixed', ['Yes', 'No'])
    if name == 'Subjects':
        dropdown(ws, 'Type', ['Theory', 'Lab'])
        dropdown(ws, 'Room Type', ['Classroom', 'Lab'])
    if name == 'Rooms':
        dropdown(ws, 'Use For Exams', ['Yes', 'No'])
        dropdown(ws, 'Type', ['Classroom', 'Lab', 'Seminar Hall'])
    if name == 'Exam_Schedule':
        dropdown(ws, 'Session', ['FN', 'AN'])
    if name == 'Faculty':
        dropdown(ws, 'Duty Exempt', ['Yes', 'No'])
        dropdown(ws, 'Designation', ['Professor', 'Associate Professor', 'Assistant Professor'])
    if name == 'Leave':
        dropdown(ws, 'Status', ['Approved', 'Pending', 'Rejected'])

for name, headers in outputs.items():
    add_sheet(name, headers, [], LOG_FILL if name in ('Run_Log', 'Approvals') else OUTPUT_FILL)

# Settings: description column wider
wb['Settings'].column_dimensions['C'].width = 55
out_dir = os.path.join(ROOT, 'google-sheets')
os.makedirs(out_dir, exist_ok=True)
path = os.path.join(out_dir, 'VIIT_Smart_Scheduling_Data.xlsx')
wb.save(path)
print('Saved', path, '- tabs:', ', '.join(wb.sheetnames))
