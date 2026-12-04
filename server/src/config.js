import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(root, '.env'), quiet: true });

export const config = {
  root,
  dataDir: path.join(root, 'data'),
  webDir: path.resolve(root, '..', 'web'),
  host: process.env.HOST || '0.0.0.0',
  port: Number(process.env.PORT || 8080),
  httpsPort: Number(process.env.HTTPS_PORT || 8443),
  sheetId: process.env.SHEET_ID || '',
  credentials: path.resolve(root, process.env.GOOGLE_APPLICATION_CREDENTIALS || 'credentials/service-account.json'),
  syncIntervalSec: Number(process.env.SYNC_INTERVAL_SEC || 20),
  reminderIntervalSec: Number(process.env.REMINDER_INTERVAL_SEC || 60),
  accessPin: process.env.ACCESS_PIN || '',
};

export const PROJECT_COLS = ['ID', 'Project', 'Category', 'Description', 'Status', 'Priority', 'Start Date', 'Target Date', 'Owner', 'Color', 'Tab', 'Updated At'];
export const TASK_COLS = ['ID', 'Task', 'Description', 'Frequency', 'Severity', 'Status', 'Progress %', 'Start Date', 'Due Date', 'Last Done', 'Reminder', 'Owner', 'Notes', 'Updated At'];
export const RULE_COLS = ['Severity', 'Lead Times', 'Overdue Repeat (hours)', 'Channels', 'Sound', 'Notes'];
export const SETTING_COLS = ['Key', 'Value', 'Notes'];

// sheet column  <->  JSON field
export const PROJECT_MAP = { ID: 'id', Project: 'name', Category: 'category', Description: 'description', Status: 'status', Priority: 'priority', 'Start Date': 'startDate', 'Target Date': 'targetDate', Owner: 'owner', Color: 'color', Tab: 'tab', 'Updated At': 'updatedAt' };
export const TASK_MAP = { ID: 'id', Task: 'title', Description: 'description', Frequency: 'frequency', Severity: 'severity', Status: 'status', 'Progress %': 'progress', 'Start Date': 'startDate', 'Due Date': 'dueDate', 'Last Done': 'lastDone', Reminder: 'reminder', Owner: 'owner', Notes: 'notes', 'Updated At': 'updatedAt' };
export const RULE_MAP = { Severity: 'severity', 'Lead Times': 'leadTimes', 'Overdue Repeat (hours)': 'overdueRepeatHours', Channels: 'channels', Sound: 'sound', Notes: 'notes' };

export const FREQUENCIES = ['One-time', 'Daily', 'Weekly', 'Monthly', 'Quarterly'];
export const SEVERITIES = ['Critical', 'High', 'Medium', 'Low'];
export const STATUSES = ['Not Started', 'In Progress', 'Blocked', 'Done'];
