/* Builds the sample dataset used by the Google Sheet template and the UI demo mode.
 * Run:  node tools/build-sample-data.js
 * Writes: tools/sample-data.json and ui/sample-data.js
 * All names are fictitious sample data - replace with real data in Google Sheets. */
const fs = require('fs');
const path = require('path');
const E = require('../ui/engine.js');

const Settings = [
  ['INSTITUTE_NAME', "Vignan's Institute of Information Technology, Visakhapatnam", 'Shown on notices and AI explanations'],
  ['ACADEMIC_YEAR', '2026-27', ''],
  ['SEMESTER', 'Even Semester (II)', ''],
  ['SEMESTER_START', '2026-12-14', 'First date covered by the calendar (YYYY-MM-DD)'],
  ['SEMESTER_END', '2027-05-08', 'Last date covered by the calendar (YYYY-MM-DD)'],
  ['WORKING_DAYS', 'Mon,Tue,Wed,Thu,Fri,Sat', 'Comma separated'],
  ['MIN_INSTRUCTION_DAYS', '90', 'University minimum instruction days'],
  ['PERIODS_PER_DAY', '7', ''],
  ['PERIOD_TIMES', '09:00-09:50,09:50-10:40,10:50-11:40,11:40-12:30,13:20-14:10,14:10-15:00,15:00-15:50', 'One time range per period, comma separated'],
  ['LUNCH_AFTER_PERIOD', '4', 'Lab blocks never cross lunch'],
  ['MAX_FACULTY_PERIODS_PER_DAY', '5', 'Hard limit per faculty per day'],
  ['MAX_SAME_SUBJECT_PER_DAY', '1', 'Theory periods of one subject per class per day'],
  ['TIMETABLE_ATTEMPTS', '60', 'Variations the solver tries; best one is kept'],
  ['INVIGILATORS_PER_ROOM', '1', ''],
  ['RESERVE_INVIGILATORS_PER_SESSION', '1', 'Relief / standby staff per session'],
  ['AVOID_SAME_DAY_DOUBLE_DUTY', 'Yes', 'Avoid FN + AN duty on the same day'],
  ['AVOID_OWN_SUBJECT_DUTY', 'Yes', 'Avoid invigilating own subject exam']
].map(([Key, Value, Description]) => ({ Key, Value, Description }));

const Calendar_Inputs = [
  ['2026-12-14', '', 'Commencement of Class Work', 'Instruction Start', 'Yes', ''],
  ['2026-12-25', '', 'Christmas', 'Holiday', 'Yes', ''],
  ['2027-01-01', '', 'New Year', 'Holiday', 'Yes', ''],
  ['2027-01-13', '2027-01-15', 'Sankranti (Bhogi, Sankranti, Kanuma)', 'Holiday', 'Yes', ''],
  ['2027-01-23', '', 'Annual Sports Day', 'Institute Event', 'No', 'Flexible'],
  ['2027-01-26', '', 'Republic Day', 'Holiday', 'Yes', ''],
  ['2027-02-08', '2027-02-13', 'Mid Examinations - I', 'Mid Exam', 'Yes', ''],
  ['2027-02-12', '2027-02-13', 'Annual Technical Fest', 'Institute Event', 'No', 'Deliberate clash for demo'],
  ['2027-03-06', '', 'Maha Shivaratri', 'Holiday', 'Yes', 'Verify date'],
  ['2027-03-13', '', 'Graduation Day', 'Institute Event', 'Yes', ''],
  ['2027-03-26', '', 'Good Friday', 'Holiday', 'Yes', ''],
  ['2027-04-07', '', 'Ugadi', 'Holiday', 'Yes', 'Verify date'],
  ['2027-04-10', '', 'Last Instruction Day', 'Last Instruction Day', 'Yes', ''],
  ['2027-04-12', '2027-04-17', 'Mid Examinations - II', 'Mid Exam', 'Yes', ''],
  ['2027-04-14', '', 'Dr. B.R. Ambedkar Jayanti', 'Holiday', 'Yes', 'Deliberate clash for demo'],
  ['2027-04-19', '2027-04-24', 'Laboratory External Exams', 'Lab Exam', 'Yes', ''],
  ['2027-04-26', '2027-05-08', 'Semester End Examinations', 'Semester Exam', 'Yes', '']
].map(([a, b, c, d, e, f]) => ({ 'Start Date': a, 'End Date': b, 'Title': c, 'Category': d, 'Fixed': e, 'Notes': f }));

const fac = [
  ['F01', 'Dr. K. Venkata Rao', 'CSE', 'Professor', 'Sat', 2],
  ['F02', 'Dr. P. Lakshmi Prasanna', 'CSE', 'Associate Professor', '', 4],
  ['F03', 'Mr. S. Ravi Kumar', 'CSE', 'Assistant Professor', '', 6],
  ['F04', 'Ms. M. Swathi', 'CSE', 'Assistant Professor', '', 6],
  ['F05', 'Mr. B. Naveen Chandra', 'CSE', 'Assistant Professor', '', 4],
  ['F06', 'Dr. G. Sunitha', 'CSE', 'Associate Professor', 'Fri-6,Fri-7', 6],
  ['F07', 'Mr. T. Kiran Babu', 'CSE', 'Assistant Professor', '', 7],
  ['F08', 'Ms. Ch. Divya Sree', 'CSE', 'Assistant Professor', '', 6],
  ['F09', 'Mr. V. Sai Teja', 'AIML', 'Assistant Professor', '', 6],
  ['F10', 'Dr. R. Madhavi Latha', 'AIML', 'Associate Professor', '', 0],
  ['F11', 'Ms. N. Harika', 'AIML', 'Assistant Professor', '', 6],
  ['F12', 'Mr. D. Pavan Kumar', 'CSE', 'Assistant Professor', '', 6],
  ['F13', 'Dr. A. Suresh Babu', 'BSH', 'Associate Professor', 'Mon-1,Mon-2', 6],
  ['F14', 'Ms. K. Anusha', 'BSH', 'Assistant Professor', '', 4],
  ['F15', 'Mr. J. Mohan Krishna', 'BSH', 'Assistant Professor', '', 3],
  ['F16', 'Ms. P. Bhavani', 'CSE', 'Assistant Professor', '', 6],
  ['F17', 'Mr. Y. Rajesh', 'ECE', 'Assistant Professor', '', 12],
  ['F18', 'Ms. S. Keerthi', 'ECE', 'Assistant Professor', '', 12],
  ['F19', 'Mr. L. Ganesh', 'EEE', 'Assistant Professor', '', 16],
  ['F20', 'Dr. M. Ramana Murthy', 'ECE', 'Professor', '', 10]
];
const Faculty = fac.map(([id, name, dept, desig, un, ext]) => ({
  'Faculty ID': id, 'Name': name, 'Department': dept, 'Designation': desig,
  'Email': id.toLowerCase() + '@example.edu', 'Phone': '',
  'Unavailable Slots': un, 'External Periods': ext, 'Max Duties': '', 'Duty Exempt': 'No'
}));

const Workload_Norms = [
  ['Professor', 8, 14, 2],
  ['Associate Professor', 12, 16, 3],
  ['Assistant Professor', 14, 18, 5]
].map(([d, a, b, c]) => ({ 'Designation': d, 'Min Periods Per Week': a, 'Max Periods Per Week': b, 'Max Exam Duties': c }));

const Classes = [
  ['CSE-2A', 'CSE', 2, 'A', 64, 'A-201'],
  ['CSE-2B', 'CSE', 2, 'B', 62, 'A-202'],
  ['CSE-3A', 'CSE', 3, 'A', 60, 'A-301'],
  ['CSE-3B', 'CSE', 3, 'B', 58, 'A-302'],
  ['AIML-2A', 'AIML', 2, 'A', 60, 'B-201']
].map(([id, d, y, s, n, r]) => ({ 'Class ID': id, 'Department': d, 'Year': y, 'Section': s, 'Strength': n, 'Home Room': r }));

const T = (cls, code, name, ppw, fac) => ({ 'Class ID': cls, 'Subject Code': code, 'Subject Name': name, 'Type': 'Theory', 'Periods Per Week': ppw, 'Faculty ID': fac, 'Block Size': '', 'Room Type': 'Classroom', 'Preferred Room': '' });
const L = (cls, code, name, ppw, fac, block, room = 'Lab') => ({ 'Class ID': cls, 'Subject Code': code, 'Subject Name': name, 'Type': 'Lab', 'Periods Per Week': ppw, 'Faculty ID': fac, 'Block Size': block, 'Room Type': room, 'Preferred Room': '' });
const Subjects = [
  T('CSE-2A', '23BS201', 'Probability & Statistics', 4, 'F13'),
  T('CSE-2A', '23CS201', 'Operating Systems', 4, 'F03'),
  T('CSE-2A', '23CS202', 'Database Management Systems', 4, 'F02'),
  T('CSE-2A', '23CS203', 'Software Engineering', 3, 'F05'),
  T('CSE-2A', '23HS201', 'Managerial Economics', 3, 'F15'),
  L('CSE-2A', '23CS2L1', 'Operating Systems Lab', 3, 'F03,F04', 3),
  L('CSE-2A', '23CS2L2', 'DBMS Lab', 3, 'F02,F16', 3),
  L('CSE-2A', '23CS2L3', 'Full Stack Development Lab', 2, 'F07', 2),

  T('CSE-2B', '23BS201', 'Probability & Statistics', 4, 'F14'),
  T('CSE-2B', '23CS201', 'Operating Systems', 4, 'F04'),
  T('CSE-2B', '23CS202', 'Database Management Systems', 4, 'F16'),
  T('CSE-2B', '23CS203', 'Software Engineering', 3, 'F05'),
  T('CSE-2B', '23HS201', 'Managerial Economics', 3, 'F15'),
  L('CSE-2B', '23CS2L1', 'Operating Systems Lab', 3, 'F04,F12', 3),
  L('CSE-2B', '23CS2L2', 'DBMS Lab', 3, 'F16,F08', 3),
  L('CSE-2B', '23CS2L3', 'Full Stack Development Lab', 2, 'F07', 2),

  T('CSE-3A', '23CS301', 'Machine Learning', 4, 'F06'),
  T('CSE-3A', '23CS302', 'Cryptography & Network Security', 4, 'F01'),
  T('CSE-3A', '23CS303', 'Compiler Design', 3, 'F08'),
  T('CSE-3A', '23CS304', 'Cloud Computing', 3, 'F12'),
  T('CSE-3A', '23OE301', 'Open Elective - Internet of Things', 3, 'F17'),
  L('CSE-3A', '23CS3L1', 'Machine Learning Lab', 3, 'F06,F03', 3),
  L('CSE-3A', '23CS3L2', 'Cryptography & NS Lab', 3, 'F01,F05', 3),
  L('CSE-3A', '23HS3L1', 'Soft Skills', 2, 'F15', 2, 'Classroom'),

  T('CSE-3B', '23CS301', 'Machine Learning', 4, 'F10'),
  T('CSE-3B', '23CS302', 'Cryptography & Network Security', 4, 'F02'),
  T('CSE-3B', '23CS303', 'Compiler Design', 3, 'F08'),
  T('CSE-3B', '23CS304', 'Cloud Computing', 3, 'F12'),
  T('CSE-3B', '23OE301', 'Open Elective - Internet of Things', 3, 'F18'),
  L('CSE-3B', '23CS3L1', 'Machine Learning Lab', 3, 'F10,F09', 3),
  L('CSE-3B', '23CS3L2', 'Cryptography & NS Lab', 3, 'F02,F07', 3),
  L('CSE-3B', '23HS3L1', 'Soft Skills', 2, 'F15', 2, 'Classroom'),

  T('AIML-2A', '23BS201', 'Probability & Statistics', 4, 'F13'),
  T('AIML-2A', '23AM201', 'Artificial Intelligence', 4, 'F11'),
  T('AIML-2A', '23CS201', 'Operating Systems', 4, 'F09'),
  T('AIML-2A', '23CS202', 'Database Management Systems', 4, 'F10'),
  T('AIML-2A', '23CS203', 'Software Engineering', 3, 'F05'),
  T('AIML-2A', '23HS201', 'Managerial Economics', 3, 'F15'),
  L('AIML-2A', '23AM2L1', 'Artificial Intelligence Lab', 3, 'F11,F09', 3),
  L('AIML-2A', '23CS2L2', 'DBMS Lab', 3, 'F10,F11', 3),
  L('AIML-2A', '23CS2L3', 'Full Stack Development Lab', 2, 'F07', 2)
];

const Rooms = [
  ['A-201', 'A', 'Classroom', 66, 6, 6, 'Yes'],
  ['A-202', 'A', 'Classroom', 66, 6, 6, 'Yes'],
  ['A-203', 'A', 'Classroom', 60, 6, 6, 'Yes'],
  ['A-301', 'A', 'Classroom', 66, 6, 6, 'Yes'],
  ['A-302', 'A', 'Classroom', 66, 6, 6, 'Yes'],
  ['A-303', 'A', 'Classroom', 60, 6, 6, 'Yes'],
  ['B-201', 'B', 'Classroom', 66, 6, 6, 'Yes'],
  ['B-202', 'B', 'Classroom', 60, 6, 6, 'Yes'],
  ['B-203', 'B', 'Classroom', 60, 6, 6, 'Yes'],
  ['B-301', 'B', 'Classroom', 60, 6, 6, 'Yes'],
  ['SH-1', 'A', 'Seminar Hall', 120, 10, 8, 'Yes'],
  ['CSE-LAB-1', 'A', 'Lab', 70, '', '', 'No'],
  ['CSE-LAB-2', 'A', 'Lab', 70, '', '', 'No'],
  ['CSE-LAB-3', 'B', 'Lab', 70, '', '', 'No']
].map(([id, b, t, c, r, col, u]) => ({ 'Room ID': id, 'Block': b, 'Type': t, 'Capacity': c, 'Exam Rows': r, 'Exam Columns': col, 'Use For Exams': u }));

const ex = (date, ses, br, yr, code, name) => ({
  'Exam Name': 'Mid Examinations - I', 'Date': date, 'Session': ses,
  'Start Time': ses === 'FN' ? '10:00' : '14:00', 'End Time': ses === 'FN' ? '11:30' : '15:30',
  'Branch': br, 'Year': yr, 'Subject Code': code, 'Subject Name': name
});
const Exam_Schedule = [
  ex('2027-02-08', 'FN', 'CSE', 2, '23CS201', 'Operating Systems'),
  ex('2027-02-08', 'FN', 'AIML', 2, '23AM201', 'Artificial Intelligence'),
  ex('2027-02-08', 'FN', 'CSE', 3, '23CS301', 'Machine Learning'),
  ex('2027-02-08', 'AN', 'CSE', 2, '23BS201', 'Probability & Statistics'),
  ex('2027-02-08', 'AN', 'AIML', 2, '23BS201', 'Probability & Statistics'),
  ex('2027-02-08', 'AN', 'CSE', 3, '23CS302', 'Cryptography & Network Security'),
  ex('2027-02-09', 'FN', 'CSE', 2, '23CS202', 'Database Management Systems'),
  ex('2027-02-09', 'FN', 'AIML', 2, '23CS202', 'Database Management Systems'),
  ex('2027-02-09', 'FN', 'CSE', 3, '23CS303', 'Compiler Design'),
  ex('2027-02-09', 'AN', 'CSE', 2, '23CS203', 'Software Engineering'),
  ex('2027-02-09', 'AN', 'AIML', 2, '23CS203', 'Software Engineering'),
  ex('2027-02-09', 'AN', 'CSE', 3, '23CS304', 'Cloud Computing'),
  ex('2027-02-10', 'FN', 'CSE', 2, '23HS201', 'Managerial Economics'),
  ex('2027-02-10', 'FN', 'AIML', 2, '23HS201', 'Managerial Economics'),
  ex('2027-02-10', 'FN', 'CSE', 3, '23OE301', 'Open Elective - Internet of Things'),
  ex('2027-02-10', 'AN', 'AIML', 2, '23CS201', 'Operating Systems')
];

// JNTU-style roll numbers: 01..99, then A0..Z9
function rollSuffix(n) {
  if (n < 100) return String(n).padStart(2, '0');
  const k = n - 100;
  return String.fromCharCode(65 + Math.floor(k / 10)) + (k % 10);
}
const Students = [];
function addStudents(prefix, branch, year, sections) {
  let n = 1;
  sections.forEach(([sec, count]) => {
    for (let i = 0; i < count; i++) Students.push({ 'Roll No': prefix + rollSuffix(n++), 'Branch': branch, 'Year': year, 'Section': sec });
  });
}
addStudents('25L31A05', 'CSE', 2, [['A', 64], ['B', 62]]);
addStudents('24L31A05', 'CSE', 3, [['A', 60], ['B', 58]]);
addStudents('25L31A42', 'AIML', 2, [['A', 60]]);

const Leave = [
  ['F04', '2027-02-08', '2027-02-09', 'Medical leave', 'Approved'],
  ['F12', '2027-02-10', '2027-02-10', 'Conference (FDP)', 'Approved'],
  ['F07', '2027-02-09', '2027-02-09', 'Personal', 'Pending']
].map(([f, a, b, r, s]) => ({ 'Faculty ID': f, 'From Date': a, 'To Date': b, 'Reason': r, 'Status': s }));

const data = { Settings, Calendar_Inputs, Faculty, Workload_Norms, Classes, Subjects, Rooms, Exam_Schedule, Students, Leave };

const out = {
  data,
  outputs: Object.fromEntries(Object.values(E.OUTPUT).map(o => [o.sheet, o.headers]).concat(Object.entries(E.LOG_SHEETS)))
};
fs.writeFileSync(path.join(__dirname, 'sample-data.json'), JSON.stringify(out, null, 2));
fs.writeFileSync(path.join(__dirname, '..', 'ui', 'sample-data.js'),
  '/* Sample data for DEMO MODE only (same as the Google Sheet template). Generated by tools/build-sample-data.js */\n' +
  'window.VAJRA_SAMPLE_DATA = ' + JSON.stringify(data) + ';\n');
console.log('Sample data written:', Object.entries(data).map(([k, v]) => k + '=' + v.length).join(', '));
