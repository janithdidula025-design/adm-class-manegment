/**
 * CLASS MANAGEMENT SYSTEM — Google Apps Script backend
 * Create this script from Extensions > Apps Script inside the target Google Sheet.
 * Run setupSystem() once, reload the spreadsheet, then use the Class System menu
 * to create the first administrator.
 */

const API_VERSION = '2026-12-16-login-fix-1';

const TABLES = {
  Students: ['id','name','grade','guardian','phone','whatsapp','school','address','joinedAt','status','notes','createdAt','updatedAt'],
  Teachers: ['id','name','phone','whatsapp','email','shareType','shareValue','status','createdAt','updatedAt'],
  Subjects: ['id','name','teacherId','grade','fee','status','createdAt','updatedAt'],
  Classes: ['id','className','subjectId','teacherId','grade','type','day','startTime','endTime','venue','fee','startDate','status','createdAt','updatedAt'],
  Seminars: ['id','title','subjectId','teacherId','date','startTime','endTime','venue','fee','capacity','notes','status','createdAt','updatedAt'],
  Enrollments: ['id','studentId','classId','enrolledAt','status','source','createdAt'],
  SeminarRegistrations: ['id','seminarId','studentId','registeredAt','feePaid','paymentId','status','createdAt'],
  Payments: ['id','studentId','classId','seminarId','month','amount','paidAt','method','receiptNo','note','recordedBy','createdAt'],
  Attendance: ['id','classId','studentId','date','status','markedBy','note','createdAt'],
  Config: ['key','value'],
  Users: ['id','username','displayName','role','salt','passwordHash','active','createdAt'],
  Audit: ['id','at','username','action','tableName','recordId','detail']
};

const PERMISSIONS = {
  Students: ['admin','staff'],
  Teachers: ['admin'],
  Subjects: ['admin'],
  Classes: ['admin'],
  Seminars: ['admin'],
  Enrollments: ['admin','staff'],
  SeminarRegistrations: ['admin','staff'],
  Payments: ['admin','staff'],
  Attendance: ['admin','staff']
};

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Class System')
    .addItem('1. Initialize / Repair Sheets', 'setupSystem')
    .addItem('2. Create First Admin', 'createFirstAdmin')
    .addItem('3. Recover Admin Login', 'recoverAdminLogin')
    .addToUi();
}

function setupSystem() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('Open this script from the Google Sheet: Extensions > Apps Script.');
  const result = ensureSystemSheets_(ss);
  const note = result.alternateTabs.length
    ? '\n\nExisting tabs were preserved. System tabs created/selected:\n' + result.alternateTabs.join('\n')
    : '';
  SpreadsheetApp.getUi().alert('Sheets ready. Reload this spreadsheet and use Class System > Create First Admin.' + note);
}

/**
 * Creates/validates the database tabs without changing any existing header or data.
 * If a tab name is already used by a sheet with different headers, a separate
 * CMS_<TabName> sheet is created and used internally by the app.
 */
function ensureSystemSheets_(ss) {
  if (!ss) throw new Error('Open this script from the Google Sheet: Extensions > Apps Script.');

  const props = PropertiesService.getScriptProperties();
  props.setProperty('SPREADSHEET_ID', ss.getId());
  const map = readSystemSheetMap_();
  const alternateTabs = [];

  Object.keys(TABLES).forEach(name => {
    const headers = TABLES[name];
    let sh = null;

    // Reuse a previously selected system sheet if its headers are still correct.
    const mappedName = map[name];
    if (mappedName) {
      const mappedSheet = ss.getSheetByName(mappedName);
      if (mappedSheet && (mappedSheet.getLastRow() === 0 || hasExpectedHeaders_(mappedSheet, headers))) {
        sh = mappedSheet;
      }
    }

    // Prefer the standard tab name when it is free, empty, or system-compatible.
    if (!sh) {
      const original = ss.getSheetByName(name);
      if (!original) {
        sh = ss.insertSheet(name);
      } else if (original.getLastRow() === 0 || hasExpectedHeaders_(original, headers)) {
        sh = original;
      } else {
        // Preserve the user's existing tab exactly as it is. Use a separate system tab.
        let suffix = 0;
        while (suffix < 50 && !sh) {
          suffix += 1;
          const candidateName = suffix === 1 ? 'CMS_' + name : 'CMS_' + name + '_' + suffix;
          const candidate = ss.getSheetByName(candidateName);
          if (!candidate) {
            sh = ss.insertSheet(candidateName);
          } else if (candidate.getLastRow() === 0 || hasExpectedHeaders_(candidate, headers)) {
            sh = candidate;
          }
        }
        if (!sh) throw new Error('Could not create a safe system tab for ' + name + '. Please check available sheet names.');
        alternateTabs.push(name + ' → ' + sh.getName());
      }
    }

    if (sh.getLastRow() === 0) {
      sh.getRange(1, 1, 1, headers.length).setValues([headers]);
      sh.setFrozenRows(1);
      sh.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    } else if (!hasExpectedHeaders_(sh, headers)) {
      throw new Error('The selected system tab ' + sh.getName() + ' does not have the required headers. No existing headers were changed.');
    }

    map[name] = sh.getName();
    sh.getRange(1, 1, Math.max(2, sh.getMaxRows()), headers.length).setNumberFormat('@');
    sh.autoResizeColumns(1, Math.min(headers.length, 12));
  });

  // Save logical table names → actual tab names for all future API requests.
  props.setProperty('CLASS_SYSTEM_SHEET_MAP', JSON.stringify(map));

  const cfg = getSystemSheet_(ss, 'Config', map);
  const existingKeys = cfg.getLastRow() > 1
    ? cfg.getRange(2, 1, cfg.getLastRow() - 1, 1).getDisplayValues().flat()
    : [];
  const defaults = {
    instituteName: 'Class Management System', address: '', phone: '', whatsapp: '', currency: 'LKR',
    defaultTeacherShare: '25', timezone: Session.getScriptTimeZone()
  };
  Object.keys(defaults).forEach(k => {
    if (!existingKeys.includes(k)) cfg.appendRow([k, defaults[k]]);
  });

  return { map: map, alternateTabs: alternateTabs };
}

function readSystemSheetMap_() {
  const raw = PropertiesService.getScriptProperties().getProperty('CLASS_SYSTEM_SHEET_MAP');
  if (!raw) return {};
  try { return JSON.parse(raw) || {}; } catch (err) { return {}; }
}

function hasExpectedHeaders_(sh, headers) {
  if (!sh || sh.getLastRow() === 0) return false;
  const actual = sh.getRange(1, 1, 1, headers.length).getDisplayValues()[0];
  return headers.every((header, index) => String(actual[index] || '').trim() === header);
}

function getSystemSheet_(ss, logicalName, map) {
  const sheetMap = map || readSystemSheetMap_();
  const physicalName = sheetMap[logicalName] || logicalName;
  return ss.getSheetByName(physicalName);
}

function createFirstAdmin() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('Open this script from the Google Sheet: Extensions > Apps Script.');

  // Repair/create all required tabs before looking for Users.
  ensureSystemSheets_(ss);
  const users = getSystemSheet_(ss, 'Users');
  if (!users) throw new Error('Users tab could not be created. Check that this Google account can edit the spreadsheet.');

  if (users.getLastRow() > 1) {
    SpreadsheetApp.getUi().alert('A user already exists. Add staff accounts from the app Settings page.');
    return;
  }
  const ui = SpreadsheetApp.getUi();
  const username = ui.prompt('First Admin', 'Enter an admin username:', ui.ButtonSet.OK_CANCEL);
  if (username.getSelectedButton() !== ui.Button.OK) return;
  const displayName = ui.prompt('First Admin', 'Enter the admin display name:', ui.ButtonSet.OK_CANCEL);
  if (displayName.getSelectedButton() !== ui.Button.OK) return;
  const password = ui.prompt('First Admin', 'Enter a strong password (minimum 8 characters):', ui.ButtonSet.OK_CANCEL);
  if (password.getSelectedButton() !== ui.Button.OK) return;
  const u = username.getResponseText().trim().toLowerCase();
  const p = password.getResponseText();
  if (!u || p.length < 8) {
    ui.alert('Username is required and password must contain at least 8 characters.');
    return;
  }
  addUser_(u, displayName.getResponseText().trim() || u, 'admin', p);
  ui.alert('Admin account created. Open your app and sign in.');
}

function doGet(e) {
  const params = (e && e.parameter) || {};
  const callback = String(params.callback || '');
  let result;
  try {
    if (params.action === 'ping') {
      result = { ok: true, message: 'Class Management System API is ready.', version: API_VERSION };
    } else {
      result = { ok: false, error: 'Unknown request.' };
    }
  } catch (err) {
    result = { ok: false, error: safeError_(err) };
  }
  const json = JSON.stringify(result).replace(/</g, '\\u003c');
  if (/^__cmcb_[A-Za-z0-9_]+$/.test(callback)) {
    return ContentService.createTextOutput(callback + '(' + json + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  let result;
  const params = (e && e.parameter) || {};
  const requestId = String(params.requestId || '');
  try {
    const payload = JSON.parse(params.payload || '{}');
    result = handleApi_(payload);
  } catch (err) {
    result = { ok: false, error: safeError_(err) };
  }
  const message = JSON.stringify({ channel: 'CLASS_MANAGER_API', requestId: requestId, result: result }).replace(/</g, '\\u003c');
  // Post to both parent and top. In the normal hidden-iframe flow they are the
  // same window; in Google's embedded HtmlService frame this supports either
  // frame hierarchy. The client ignores duplicate responses after first resolve.
  const html = '<!doctype html><html><head><meta charset="utf-8"></head><body><script>' +
    '(function(){var data=' + message + ';try{window.parent.postMessage(data,"*");}catch(e){}' +
    'try{if(window.top!==window.parent)window.top.postMessage(data,"*");}catch(e){}})();' +
    '</script>Request completed.</body></html>';
  return HtmlService.createHtmlOutput(html).setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function handleApi_(p) {
  const action = String(p.action || '');
  if (action === 'login') return login_(p.username, p.password);
  if (action === 'read') return { ok:true, data:buildData_(requireSession_(p.token)) };
  if (action === 'saveRecord') return saveRecord_(p);
  if (action === 'saveAttendanceBatch') return saveAttendanceBatch_(p);
  if (action === 'archiveRecord') return archiveRecord_(p);
  if (action === 'saveSettings') return saveSettings_(p);
  if (action === 'createUser') return createUser_(p);
  if (action === 'changePassword') return changePassword_(p);
  if (action === 'logout') return { ok: true };
  throw new Error('Unsupported action.');
}

function login_(username, password) {
  const u = String(username || '').trim().toLowerCase();
  const p = String(password || '');
  if (!u || !p) throw new Error('Enter your username and password.');
  const rows = readRows_('Users');
  const user = rows.find(r => String(r.username).toLowerCase() === u && isTrue_(r.active));
  if (!user || hashPassword_(p, user.salt) !== user.passwordHash) throw new Error('Incorrect username or password.');
  const token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  const publicUser = { id: user.id, username: user.username, displayName: user.displayName, role: user.role };
  CacheService.getScriptCache().put('sess_' + token, JSON.stringify(publicUser), 21600);
  audit_(publicUser, 'LOGIN', '', '', 'User signed in');
  return { ok: true, token: token, user: publicUser, data: buildData_(publicUser) };
}

function saveRecord_(p) {
  const session = requireSession_(p.token);
  const table = String(p.table || '');
  if (!TABLES[table] || !PERMISSIONS[table]) throw new Error('Invalid data table.');
  if (!PERMISSIONS[table].includes(session.role)) throw new Error('You do not have permission to edit ' + table + '.');
  const record = p.record || {};
  const headers = TABLES[table];
  if (!record.id) throw new Error('Record ID is required.');
  if (table === 'Students' && !String(record.name || '').trim()) throw new Error('Student name is required.');
  if (table === 'Payments' && (!(Number(record.amount) > 0) || !record.studentId || !(record.classId || record.seminarId))) throw new Error('Select a student and a class/seminar and enter a valid payment amount.');
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sh = getSheet_(table);
    const values = sh.getDataRange().getValues();
    const idCol = headers.indexOf('id');
    let rowIndex = -1;
    for (let i = 1; i < values.length; i++) if (String(values[i][idCol]) === String(record.id)) { rowIndex = i + 1; break; }
    const old = rowIndex > 0 ? rowToObject_(headers, values[rowIndex - 1]) : {};
    const now = now_();
    const output = headers.map(h => {
      if (h === 'createdAt') return old.createdAt || record.createdAt || now;
      if (h === 'updatedAt') return now;
      if (h === 'recordedBy' && !record[h]) return session.displayName;
      if (record[h] !== undefined && record[h] !== null) return safeCell_(record[h]);
      return old[h] !== undefined ? old[h] : '';
    });
    if (rowIndex > 0) sh.getRange(rowIndex, 1, 1, headers.length).setValues([output]);
    else sh.appendRow(output);
    audit_(session, 'SAVE', table, record.id, 'Saved record');
  } finally {
    lock.releaseLock();
  }
  return { ok: true, id: record.id };
}

function saveAttendanceBatch_(p) {
  const session = requireSession_(p.token);
  if (!['admin','staff'].includes(session.role)) throw new Error('You do not have permission to mark attendance.');
  const items = Array.isArray(p.records) ? p.records : [];
  if (!items.length || items.length > 200) throw new Error('Attendance list is empty or too large.');
  items.forEach(record => saveRecord_({ token:p.token, table:'Attendance', record:record }));
  return { ok:true, count:items.length };
}

function archiveRecord_(p) {
  const session = requireSession_(p.token);
  if (session.role !== 'admin') throw new Error('Only an admin can archive records.');
  const table = String(p.table || '');
  if (!TABLES[table] || !['Students','Teachers','Subjects','Classes','Seminars'].includes(table)) throw new Error('This record cannot be archived.');
  const headers = TABLES[table];
  const sh = getSheet_(table);
  const values = sh.getDataRange().getValues();
  const idCol = headers.indexOf('id');
  const statusCol = headers.indexOf('status');
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][idCol]) === String(p.id)) {
      sh.getRange(i + 1, statusCol + 1).setValue('Archived');
      if (headers.includes('updatedAt')) sh.getRange(i + 1, headers.indexOf('updatedAt') + 1).setValue(now_());
      audit_(session, 'ARCHIVE', table, p.id, 'Archived record');
      return { ok: true };
    }
  }
  throw new Error('Record not found.');
}

function saveSettings_(p) {
  const session = requireSession_(p.token);
  if (session.role !== 'admin') throw new Error('Only an admin can change system settings.');
  const settings = p.settings || {};
  const allowed = ['instituteName','address','phone','whatsapp','currency','defaultTeacherShare','timezone'];
  const sh = getSheet_('Config');
  const values = sh.getDataRange().getDisplayValues();
  const map = {};
  for (let i = 1; i < values.length; i++) map[values[i][0]] = i + 1;
  allowed.forEach(key => {
    if (settings[key] === undefined) return;
    if (map[key]) sh.getRange(map[key], 2).setValue(safeCell_(settings[key]));
    else sh.appendRow([key, safeCell_(settings[key])]);
  });
  audit_(session, 'SETTINGS', 'Config', '', 'Updated system settings');
  return { ok: true };
}

function createUser_(p) {
  const session = requireSession_(p.token);
  if (session.role !== 'admin') throw new Error('Only an admin can create staff accounts.');
  const username = String(p.username || '').trim().toLowerCase();
  const displayName = String(p.displayName || '').trim();
  const password = String(p.password || '');
  const role = String(p.role || 'staff');
  if (!/^[a-z0-9._-]{3,30}$/.test(username)) throw new Error('Username must be 3–30 characters: letters, numbers, dot, underscore or hyphen.');
  if (!displayName || password.length < 8) throw new Error('Display name is required and password must have at least 8 characters.');
  if (!['admin','staff'].includes(role)) throw new Error('Invalid role.');
  if (readRows_('Users').some(r => String(r.username).toLowerCase() === username)) throw new Error('That username already exists.');
  addUser_(username, displayName, role, password);
  audit_(session, 'CREATE_USER', 'Users', username, 'Created ' + role + ' account');
  return { ok: true };
}

function changePassword_(p) {
  const session = requireSession_(p.token);
  const oldPassword = String(p.oldPassword || '');
  const newPassword = String(p.newPassword || '');
  if (newPassword.length < 8) throw new Error('New password must have at least 8 characters.');
  const sh = getSheet_('Users');
  const rows = readRows_('Users');
  const user = rows.find(r => String(r.id) === String(session.id));
  if (!user || hashPassword_(oldPassword, user.salt) !== user.passwordHash) throw new Error('Current password is incorrect.');
  const values = sh.getDataRange().getValues();
  const rowIndex = values.findIndex((r, i) => i > 0 && String(r[0]) === String(session.id)) + 1;
  const salt = Utilities.getUuid();
  sh.getRange(rowIndex, TABLES.Users.indexOf('salt') + 1).setValue(salt);
  sh.getRange(rowIndex, TABLES.Users.indexOf('passwordHash') + 1).setValue(hashPassword_(newPassword, salt));
  audit_(session, 'CHANGE_PASSWORD', 'Users', session.id, 'Changed password');
  return { ok: true };
}

function buildData_(session) {
  const data = {};
  Object.keys(TABLES).forEach(table => {
    if (['Config','Users','Audit'].includes(table)) return;
    data[table] = readRows_(table);
  });
  data.settings = {};
  readRows_('Config').forEach(r => data.settings[r.key] = r.value);
  if (session.role === 'admin') {
    data.users = readRows_('Users').map(u => ({ id:u.id, username:u.username, displayName:u.displayName, role:u.role, active:u.active, createdAt:u.createdAt }));
    data.audit = readRows_('Audit').slice(-200).reverse();
  }
  return { tables: data, serverTime: now_(), role: session.role };
}

function addUser_(username, displayName, role, password) {
  const salt = Utilities.getUuid();
  getSheet_('Users').appendRow([
    'USR-' + Utilities.getUuid().slice(0, 8).toUpperCase(), username, displayName, role,
    salt, hashPassword_(password, salt), 'TRUE', now_()
  ]);
}

function requireSession_(token) {
  const t = String(token || '');
  if (!t) throw new Error('Please sign in again.');
  const raw = CacheService.getScriptCache().get('sess_' + t);
  if (!raw) throw new Error('Your session has expired. Please sign in again.');
  return JSON.parse(raw);
}

function hashPassword_(password, salt) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(salt) + String(password), Utilities.Charset.UTF_8);
  return Utilities.base64Encode(bytes);
}

function readRows_(table) {
  const sh = getSheet_(table);
  if (sh.getLastRow() < 2) return [];
  const headers = TABLES[table];
  return sh.getRange(2, 1, sh.getLastRow() - 1, headers.length).getValues()
    .filter(row => row.some(v => v !== '' && v !== null))
    .map(row => rowToObject_(headers, row));
}

function rowToObject_(headers, row) {
  const obj = {};
  headers.forEach((h, i) => obj[h] = normalizeValue_(row[i]));
  return obj;
}

function normalizeValue_(value) {
  if (value instanceof Date) {
    const tz = Session.getScriptTimeZone();
    if (value.getFullYear() <= 1900) return Utilities.formatDate(value, tz, 'HH:mm');
    return Utilities.formatDate(value, tz, 'yyyy-MM-dd');
  }
  return value === null || value === undefined ? '' : String(value);
}

function safeCell_(value) {
  const s = String(value);
  if (s.length > 5000) throw new Error('A field is too long (maximum 5000 characters).');
  return s;
}

function isTrue_(value) {
  return value === true || String(value).toLowerCase() === 'true' || String(value) === '1';
}

function getSheet_(name) {
  const id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  const ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('Run setupSystem() from the linked Google Sheet first.');
  const sheetMap = readSystemSheetMap_();
  const physicalName = sheetMap[name] || name;
  const sh = ss.getSheetByName(physicalName);
  if (!sh) throw new Error('System sheet ' + physicalName + ' for ' + name + ' is missing. Run setupSystem().');
  return sh;
}

function audit_(session, action, table, recordId, detail) {
  try {
    getSheet_('Audit').appendRow(['LOG-' + Utilities.getUuid().slice(0, 10), now_(), session.username || '', action, table, recordId, detail]);
  } catch (err) { /* audit failure must not stop the main task */ }
}

function now_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd'T'HH:mm:ss");
}

function safeError_(err) {
  return (err && err.message) ? String(err.message) : 'An unexpected server error occurred.';
}


/**
 * Owner-run recovery for an existing administrator account.
 * This function is only available from the bound spreadsheet menu / Apps Script editor;
 * it is not exposed as a public API action.
 */
function recoverAdminLogin() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('Open this script from the Google Sheet: Extensions > Apps Script.');

  // Ensure the selected system tabs and logical-to-physical tab mapping are ready.
  ensureSystemSheets_(ss);
  const users = readRows_('Users');
  const admins = users.filter(user => String(user.role || '').toLowerCase() === 'admin');
  const ui = SpreadsheetApp.getUi();

  if (!admins.length) {
    ui.alert('No Admin account was found. Use Class System → Create First Admin first.');
    return;
  }

  const accountList = admins.map(user => {
    const state = isTrue_(user.active) ? 'Active' : 'Inactive';
    return `${user.username} — ${user.displayName || 'Admin'} (${state})`;
  }).join('\n');
  ui.alert('Existing Admin usernames', accountList, ui.ButtonSet.OK);

  const usernameResponse = ui.prompt(
    'Recover Admin Login',
    'Enter the Admin username shown above:',
    ui.ButtonSet.OK_CANCEL
  );
  if (usernameResponse.getSelectedButton() !== ui.Button.OK) return;

  const username = usernameResponse.getResponseText().trim().toLowerCase();
  const admin = admins.find(user => String(user.username || '').trim().toLowerCase() === username);
  if (!admin) {
    ui.alert('That username was not found in the Admin accounts list. No changes were made.');
    return;
  }
  if (!isTrue_(admin.active)) {
    ui.alert('This Admin account is inactive. No password was changed. Ask the spreadsheet owner to review the account status first.');
    return;
  }

  const passwordResponse = ui.prompt(
    'Set a new Admin password',
    'Enter a new password with at least 8 characters. The password is not stored as plain text.',
    ui.ButtonSet.OK_CANCEL
  );
  if (passwordResponse.getSelectedButton() !== ui.Button.OK) return;
  const newPassword = passwordResponse.getResponseText();
  if (newPassword.length < 8) {
    ui.alert('Password must contain at least 8 characters. Run Recover Admin Login again.');
    return;
  }

  const confirmResponse = ui.prompt(
    'Confirm new Admin password',
    'Enter the same new password again:',
    ui.ButtonSet.OK_CANCEL
  );
  if (confirmResponse.getSelectedButton() !== ui.Button.OK) return;
  if (confirmResponse.getResponseText() !== newPassword) {
    ui.alert('The passwords do not match. No changes were made. Run Recover Admin Login again.');
    return;
  }

  const sh = getSheet_('Users');
  const values = sh.getDataRange().getValues();
  const idColumn = TABLES.Users.indexOf('id');
  const saltColumn = TABLES.Users.indexOf('salt') + 1;
  const hashColumn = TABLES.Users.indexOf('passwordHash') + 1;
  const rowIndex = values.findIndex((row, index) => index > 0 && String(row[idColumn]) === String(admin.id)) + 1;
  if (rowIndex < 2) throw new Error('The selected Admin account row could not be found. No changes were made.');

  const salt = Utilities.getUuid();
  sh.getRange(rowIndex, saltColumn).setValue(salt);
  sh.getRange(rowIndex, hashColumn).setValue(hashPassword_(newPassword, salt));

  ui.alert('Admin password reset successfully.\n\nUsername: ' + admin.username + '\nUse your new password to sign in.');
}
