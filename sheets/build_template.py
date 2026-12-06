"""Builds the Subatonik Google Sheet template (uploaded once, converted to Google Sheets)."""
import sys, datetime
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment
from openpyxl.worksheet.datavalidation import DataValidation

PROJECTS = [("WeftonCopper","Fashion Brand"),("Camoron","Mobile Apps"),("Carowsle","Mobile Apps"),
("Lazyposter","Mobile Apps"),("Saarm","Finance"),("IMAK Writing","Social Service"),("Agsus De Corp","Social Service"),
("R.E.A","Engineering"),("A D Intech","Engineering Company"),("SE In AI Era","Book Publishing"),("ARKSMEN","Novel"),
("ARISAM","Journalism"),("Man Power Consultancy","Human Resources"),("IMAK Manifesto","Book Publishing"),
("MAK Trust","Non Profit Organization"),("Herbi","Non Profit Organization"),("Healtheme","Mobile Apps")]
COLORS = ["#B87333","#4F8CFF","#7C5CFF","#00C2A8","#2EB872","#F2A93B","#E8618C","#5AC8FA","#8E8E93",
"#FF7A45","#9B59B6","#E74C3C","#16A085","#D4A017","#3FA7D6","#6AB04C","#FF6B9A"]
P_HEAD = ["ID","Project","Category","Description","Status","Priority","Start Date","Target Date","Owner","Color","Tab","Updated At"]
T_HEAD = ["ID","Task","Description","Frequency","Severity","Status","Progress %","Start Date","Due Date","Last Done","Reminder","Owner","Notes","Updated At"]
HEAD_FILL = PatternFill("solid", fgColor="1F2433"); HEAD_FONT = Font(bold=True, color="FFFFFF")

def header(ws, cols, widths):
    ws.append(cols)
    for i, c in enumerate(ws[1], 1):
        c.fill, c.font, c.alignment = HEAD_FILL, HEAD_FONT, Alignment(vertical="center")
        ws.column_dimensions[c.column_letter].width = widths[i-1] if i-1 < len(widths) else 16
    ws.freeze_panes = "A2"

def dv(ws, col, options, rows=1000):
    v = DataValidation(type="list", formula1='"' + ",".join(options) + '"', allow_blank=True)
    ws.add_data_validation(v); v.add(f"{col}2:{col}{rows}")

now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
wb = Workbook(); ws = wb.active; ws.title = "Projects"
header(ws, P_HEAD, [10,24,24,40,14,12,13,13,14,10,24,22])
for i, (name, cat) in enumerate(PROJECTS, 1):
    ws.append([f"P{i:03d}", name, cat, "", "Active", "Medium", "", "", "Raja", COLORS[i-1], name, now])
dv(ws, "E", ["Active","Planning","On Hold","Completed","Archived"]); dv(ws, "F", ["Critical","High","Medium","Low"])

r = wb.create_sheet("Reminder Rules")
header(r, ["Severity","Lead Times","Overdue Repeat (hours)","Channels","Sound","Notes"], [12,22,22,22,14,50])
for row in [["Critical","3d,1d,4h,1h",2,"phone,watch,desktop,voice","alarm","Lead times before Due Date: d=days h=hours m=minutes"],
            ["High","2d,1d,3h",4,"phone,watch,desktop","alert",""],
            ["Medium","1d,2h",12,"phone,desktop","chime",""],
            ["Low","1d",24,"desktop","soft",""]]:
    r.append(row)

s = wb.create_sheet("Settings")
header(s, ["Key","Value","Notes"], [24,24,60])
for row in [["owner_name","Raja","Used by the voice assistant"],["timezone","Asia/Kolkata",""],
            ["morning_briefing","09:00","Daily digest pushed to all devices (HH:MM)"],
            ["quiet_hours","23:00-07:00","No sounds/alerts except Critical"],
            ["daily_due_time","18:00","Default due time for Daily tasks without a Due Date"],
            ["weekly_due_day","Fri","Default day for Weekly tasks"],["monthly_due_day","28","Default day of month for Monthly tasks"],["assistant_voice","male","Assistant voice: male or female"]]:
    s.append(row)

for name, _ in PROJECTS:
    t = wb.create_sheet(name[:31])
    header(t, T_HEAD, [10,34,40,13,11,13,11,13,17,17,14,12,30,22])
    dv(t, "D", ["One-time","Daily","Weekly","Monthly","Quarterly"])
    dv(t, "E", ["Critical","High","Medium","Low"])
    dv(t, "F", ["Not Started","In Progress","Blocked","Done"])
wb.save(sys.argv[1]); print("ok", len(wb.sheetnames), "tabs")
