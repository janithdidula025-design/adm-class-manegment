'use strict';

const STORE = {
  config: 'cm_config_v1', cache: 'cm_cache_v1', session: 'cm_session_v1', queue: 'cm_queue_v1'
};
const DAYS = ['සඳුදා','අඟහරුවාදා','බදාදා','බ්‍රහස්පතින්දා','සිකුරාදා','සෙනසුරාදා','ඉරිදා'];
const GRADES = ['1 ශ්‍රේණිය','2 ශ්‍රේණිය','3 ශ්‍රේණිය','4 ශ්‍රේණිය','5 ශ්‍රේණිය','6 ශ්‍රේණිය','7 ශ්‍රේණිය','8 ශ්‍රේණිය','9 ශ්‍රේණිය','10 ශ්‍රේණිය','11 ශ්‍රේණිය','12 ශ්‍රේණිය','13 ශ්‍රේණිය','වෙනත්'];
const EMPTY_TABLES = ['Students','Teachers','Subjects','Classes','Seminars','Enrollments','SeminarRegistrations','Payments','Attendance'];

const state = {
  config: readStore(STORE.config, { apiUrl: '' }),
  data: readStore(STORE.cache, { tables: emptyTables(), settings: {}, users: [], audit: [] }),
  session: readStore(STORE.session, null),
  queue: readStore(STORE.queue, []),
  page: 'dashboard',
  selectedAttendance: { classId: '', date: today() },
  installPrompt: null,
  online: navigator.onLine
};
const pendingRequests = new Map();

function emptyTables() {
  const obj = {};
  EMPTY_TABLES.forEach(k => obj[k] = []);
  return obj;
}
function readStore(key, fallback) {
  try { const value = localStorage.getItem(key); return value ? JSON.parse(value) : fallback; }
  catch { return fallback; }
}
function writeStore(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { console.warn('Local storage is full', e); } }
function today() { return new Date().toISOString().slice(0, 10); }
function monthNow() { return today().slice(0, 7); }
function uid(prefix) {
  const d = new Date();
  const date = `${d.getFullYear()}${String(d.getMonth()+1).padStart(2,'0')}${String(d.getDate()).padStart(2,'0')}`;
  const rand = (window.crypto && crypto.randomUUID) ? crypto.randomUUID().split('-')[0].toUpperCase() : Math.random().toString(36).slice(2, 10).toUpperCase();
  return `${prefix}-${date}-${rand}`;
}
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function money(value) {
  const amount = Number(value || 0);
  const currency = state.data?.tables?.settings?.currency || state.data?.settings?.currency || 'LKR';
  return `${esc(currency)} ${amount.toLocaleString('en-US', {maximumFractionDigits:2})}`;
}
function currentUser() { return state.session?.user || null; }
function isAdmin() { return currentUser()?.role === 'admin'; }
function records(table) { return state.data?.tables?.[table] || []; }
function active(recordsArray) { return recordsArray.filter(r => !['archived','inactive','false'].includes(String(r.status || 'active').toLowerCase())); }
function byId(table, id) { return records(table).find(r => String(r.id) === String(id)); }
function nameOf(table, id, field = 'name') { return byId(table, id)?.[field] || '—'; }
function fmtDate(date) { if (!date) return '—'; const d = new Date(`${String(date).slice(0,10)}T00:00:00`); return isNaN(d) ? String(date) : d.toLocaleDateString('en-GB'); }
function initials(value) { return String(value || '?').trim().split(/\s+/).slice(0,2).map(x => x[0] || '').join('').toUpperCase(); }
function toast(message, type = '') {
  const root = document.getElementById('toastRoot');
  const node = document.createElement('div');
  node.className = `toast ${type}`;
  node.textContent = message;
  root.appendChild(node);
  setTimeout(() => node.remove(), 3400);
}
function setLoginMessage(message, type = '') {
  const el = document.getElementById('loginMessage');
  el.textContent = message;
  el.style.color = type === 'success' ? 'var(--green)' : '';
}
function apiUrl() { return String(state.config.apiUrl || '').trim(); }

// POST is transported through a hidden iframe so the browser can receive the
// Apps Script HtmlService postMessage response without enabling public CORS.
function postApi(payload) {
  return new Promise((resolve, reject) => {
    if (!apiUrl()) return reject(new Error('Google Apps Script URL එක ඇතුළත් කරන්න.'));
    if (!navigator.onLine) return reject(new Error('Internet connection is unavailable.'));
    const requestId = `r${Date.now()}${Math.random().toString(36).slice(2,9)}`;
    const timeout = setTimeout(() => {
      pendingRequests.delete(requestId);
      reject(new Error('Server response timed out. Check the Apps Script deployment URL and access settings.'));
    }, 20000);
    pendingRequests.set(requestId, result => {
      clearTimeout(timeout);
      if (result?.ok) resolve(result);
      else reject(new Error(result?.error || 'Server request failed.'));
    });
    const form = document.createElement('form');
    form.method = 'POST'; form.action = apiUrl(); form.target = 'gasTransport'; form.style.display = 'none';
    const fields = { requestId, payload: JSON.stringify(payload) };
    Object.entries(fields).forEach(([name, value]) => {
      const input = document.createElement('input'); input.type = 'hidden'; input.name = name; input.value = value; form.appendChild(input);
    });
    document.body.appendChild(form);
    form.submit();
    setTimeout(() => form.remove(), 3000);
  });
}
window.addEventListener('message', event => {
  const transportFrame = document.getElementById('gasTransport');
  if (transportFrame && event.source !== transportFrame.contentWindow) return;
  const message = event.data;
  if (!message || message.channel !== 'CLASS_MANAGER_API' || !message.requestId) return;
  const resolve = pendingRequests.get(message.requestId);
  if (resolve) { pendingRequests.delete(message.requestId); resolve(message.result); }
});

function getApi(action, params = {}) {
  return new Promise((resolve, reject) => {
    if (!apiUrl()) return reject(new Error('Google Apps Script URL එක සකසා නැත.'));
    const callback = `__cmcb_${Date.now()}_${Math.random().toString(36).slice(2,8)}`;
    const query = new URLSearchParams({ action, ...params, callback, _: String(Date.now()) });
    const script = document.createElement('script');
    const cleanup = () => { try { delete window[callback]; } catch {} script.remove(); };
    const timer = setTimeout(() => { cleanup(); reject(new Error('Google Sheets වෙතින් දත්ත ලබාගත නොහැකි විය.')); }, 20000);
    window[callback] = data => { clearTimeout(timer); cleanup(); data?.ok ? resolve(data) : reject(new Error(data?.error || 'Data loading failed.')); };
    script.onerror = () => { clearTimeout(timer); cleanup(); reject(new Error('API URL එක පරීක්ෂා කරන්න.')); };
    script.src = `${apiUrl()}?${query.toString()}`;
    document.body.appendChild(script);
  });
}

async function login(username, password, url) {
  state.config.apiUrl = url.trim(); writeStore(STORE.config, state.config);
  const result = await postApi({ action: 'login', username, password });
  state.session = { token: result.token, user: result.user, lastOnlineAt: new Date().toISOString() };
  state.data = normalizeData(result.data);
  writeStore(STORE.session, state.session); writeStore(STORE.cache, state.data);
  document.getElementById('loginPassword').value = '';
  showApp();
  toast(`ආයුබෝවන් ${result.user.displayName}`, 'success');
  refreshData().catch(err => toast(err.message, 'error'));
}
function normalizeData(data) {
  const tables = data?.tables || {};
  EMPTY_TABLES.forEach(k => { if (!Array.isArray(tables[k])) tables[k] = []; });
  tables.settings = tables.settings || {};
  tables.users = tables.users || [];
  tables.audit = tables.audit || [];
  return { tables, serverTime: data?.serverTime || '', role: data?.role || '' };
}
async function refreshData(silent = false) {
  if (!state.session?.token || !navigator.onLine) return;
  const result = await postApi({ action: 'read', token: state.session.token });
  state.data = normalizeData(result.data);
  writeStore(STORE.cache, state.data);
  if (!silent) { updateChrome(); renderPage(); }
  return state.data;
}
async function saveRecord(table, record, options = {}) {
  const existing = records(table).findIndex(r => r.id === record.id);
  if (existing >= 0) state.data.tables[table][existing] = { ...state.data.tables[table][existing], ...record };
  else state.data.tables[table].unshift(record);
  writeStore(STORE.cache, state.data);
  const job = { action: 'saveRecord', table, record, token: state.session?.token };
  if (!navigator.onLine) {
    state.queue.push(job); writeStore(STORE.queue, state.queue); updateSyncBanner();
    renderPage(); toast('දත්ත දුරකථනයේ/පරිගණකයේ සුරැකිණි. Internet ලැබුණු පසු Sync වේ.', 'success'); return;
  }
  try {
    await postApi(job);
    await refreshData(true);
    renderPage(); toast(options.success || 'දත්ත සාර්ථකව සුරැකිණි.', 'success');
  } catch (err) {
    state.queue.push(job); writeStore(STORE.queue, state.queue); updateSyncBanner(); renderPage();
    toast(`Local save කළා. Sync අවශ්‍යයි: ${err.message}`, '');
  }
}
async function archiveRecord(table, id) {
  if (!confirm('මෙම වාර්තාව Archive කරන්නද?')) return;
  const row = byId(table, id); if (!row) return;
  row.status = 'Archived'; writeStore(STORE.cache, state.data); renderPage();
  if (!navigator.onLine) {
    state.queue.push({ action:'archiveRecord', table, id, token:state.session?.token }); writeStore(STORE.queue,state.queue); updateSyncBanner(); toast('Offline archive එක සුරැකිණි.','success'); return;
  }
  try { await postApi({ action:'archiveRecord', table, id, token:state.session?.token }); await refreshData(true); renderPage(); toast('වාර්තාව Archive කළා.','success'); }
  catch(err) { state.queue.push({action:'archiveRecord',table,id,token:state.session?.token}); writeStore(STORE.queue,state.queue); updateSyncBanner(); toast(err.message,'error'); }
}
async function syncQueue() {
  if (!navigator.onLine || !state.session?.token || !state.queue.length) { updateSyncBanner(); return; }
  const queue = [...state.queue];
  let done = 0;
  for (const job of queue) {
    try {
      job.token = state.session.token;
      await postApi(job);
      done++;
      state.queue.shift(); writeStore(STORE.queue, state.queue);
    } catch (err) {
      toast(`Sync නතර විය: ${err.message}`, 'error'); break;
    }
  }
  if (done) {
    try { await refreshData(true); } catch (err) { console.warn(err); }
    toast(`${done} දත්ත Sync කළා.`, 'success');
  }
  updateSyncBanner(); renderPage();
}
function updateSyncBanner() {
  const banner = document.getElementById('syncBanner');
  const count = state.queue.length;
  banner.classList.toggle('hidden', !count);
  banner.textContent = count ? `${count} දත්ත Sync වීමට ඉතිරිව ඇත. Internet සම්බන්ධ වූ විට ස්වයංක්‍රීයව යවනු ලැබේ.` : '';
}
function updateChrome() {
  const user = currentUser();
  if (!user) return;
  const institute = state.data.tables.settings?.instituteName || 'Class Manager';
  document.getElementById('sideInstitute').textContent = institute;
  document.getElementById('userName').textContent = user.displayName || user.username;
  document.getElementById('userRole').textContent = user.role === 'admin' ? 'Administrator' : 'Staff';
  document.getElementById('userAvatar').textContent = initials(user.displayName || user.username);
  document.getElementById('todayLabel').textContent = new Date().toLocaleDateString('en-US',{weekday:'long',year:'numeric',month:'long',day:'numeric'}).toUpperCase() + ' · ' + new Date().toLocaleTimeString('en-US',{hour:'2-digit',minute:'2-digit'});
  document.querySelectorAll('[data-admin="true"]').forEach(el => el.classList.toggle('hidden', !isAdmin()));
  const pill = document.getElementById('connectionPill');
  pill.classList.toggle('offline', !navigator.onLine);
  pill.querySelector('b').textContent = navigator.onLine ? 'Online' : 'Offline';
  updateSyncBanner();
}
function showApp() {
  document.getElementById('loginView').classList.add('hidden');
  document.getElementById('appView').classList.remove('hidden');
  updateChrome(); renderPage();
  if (navigator.onLine) syncQueue();
}
function showLogin() {
  document.getElementById('appView').classList.add('hidden');
  document.getElementById('loginView').classList.remove('hidden');
  document.getElementById('loginApiUrl').value = apiUrl();
  const canOffline = !!(!navigator.onLine && state.session?.user && state.data?.tables);
  document.getElementById('offlineButton').classList.toggle('hidden', !canOffline);
}
function logout() {
  if (!confirm('Logout වෙන්නද?')) return;
  state.session = null; writeStore(STORE.session, null); showLogin();
}

function renderPage() {
  if (!currentUser()) return;
  const pages = {
    dashboard: ['Dashboard', renderDashboard], students: ['ශිෂ්‍ය ලියාපදිංචිය', renderStudents],
    teachers: ['ගුරුවරු', renderTeachers], subjects: ['විෂයයන්', renderSubjects], classes: ['පන්ති කළමනාකරණය', renderClasses],
    seminars: ['සම්මන්ත්‍රණ', renderSeminars], fees: ['පන්ති ගාස්තු', renderFees], attendance: ['පැමිණීම සටහන් කිරීම', renderAttendance],
    timetable: ['කාලසටහන', renderTimetable], reports: ['වාර්තා', renderReports], cards: ['Class Card Maker', renderCards], settings: ['පද්ධති සැකසුම්', renderSettings]
  };
  if (!pages[state.page] || (!isAdmin() && ['teachers','subjects','classes','reports','cards','settings'].includes(state.page))) state.page = 'dashboard';
  const [title, renderer] = pages[state.page];
  document.getElementById('pageHeading').textContent = title;
  document.querySelectorAll('.nav-link[data-page]').forEach(b => b.classList.toggle('active', b.dataset.page === state.page));
  document.getElementById('pageContent').innerHTML = renderer();
  drawDashboardChart();
  if (state.page === 'reports') drawReportChart();
}
function pageHeader(title, description, actions = '') {
  return `<div class="page-title-row"><div><h2>${title}</h2><p>${description}</p></div><div class="action-row">${actions}</div></div>`;
}
function statCard(label, value, icon, foot) {
  return `<div class="stat-card"><div class="stat-top"><span>${label}</span><span class="stat-icon">${icon}</span></div><div class="stat-value">${value}</div><div class="stat-foot">${foot || ''}</div></div>`;
}
function monthPayments(month = monthNow()) { return records('Payments').filter(p => String(p.paidAt || '').slice(0,7) === month); }
function sumPayments(items) { return items.reduce((sum, p) => sum + Number(p.amount || 0), 0); }
function renderDashboard() {
  const students = active(records('Students'));
  const teachers = active(records('Teachers'));
  const classes = active(records('Classes'));
  const monthPay = monthPayments();
  const recent = [...records('Payments')].sort((a,b) => String(b.paidAt).localeCompare(String(a.paidAt))).slice(0,6);
  const unpaidCount = active(records('Enrollments')).filter(e => !records('Payments').some(p => p.studentId === e.studentId && p.classId === e.classId && p.month === monthNow())).length;
  return `${pageHeader('ආයුබෝවන්, '+esc(currentUser().displayName)+' 👋','ඔබගේ ආයතනයේ අද දවසේ සාරාංශය.',`<button class="btn btn-primary" data-action="open-student">＋ නව ශිෂ්‍යයෙක්</button>`)}
    <div class="stats-grid">
      ${statCard('මුළු ශිෂ්‍යයන්',students.length,'♙','දැනට සක්‍රීය ලියාපදිංචි')}
      ${statCard('සක්‍රීය පන්ති',classes.length,'▣','පන්ති සහ කණ්ඩායම්')}
      ${statCard('මෙම මාසයේ ආදායම',money(sumPayments(monthPay)),'＄',`${monthPay.length} ගෙවීම්`) }
      ${statCard('ගුරුවරු',teachers.length,'♟','ලියාපදිංචි ගුරුවරු')}
    </div>
    <div class="dashboard-grid">
      <div class="chart-card"><div class="panel-head"><div><h3>මාසික ආදායම</h3><p>පසුගිය මාස 6 තුළ ලැබුණු පන්ති ගාස්තු</p></div><span class="badge badge-success">LIVE SUMMARY</span></div><div id="dashboardChart" class="mini-chart"></div></div>
      <div class="panel"><div class="panel-head"><div><h3>ඉක්මන් ක්‍රියාමාර්ග</h3><p>නිතර භාවිත වන කාර්යයන්</p></div></div>
        <div class="quick-grid"><button class="quick-action" data-action="open-student"><span>♙</span><b>ශිෂ්‍යයෙක් ඇතුළත් කරන්න</b><small>Student register</small></button><button class="quick-action" data-page="fees"><span>＄</span><b>ගාස්තුවක් ලබාගන්න</b><small>Fee collection</small></button><button class="quick-action" data-page="attendance"><span>✓</span><b>පැමිණීම සටහන් කරන්න</b><small>Attendance</small></button><button class="quick-action" data-page="timetable"><span>◷</span><b>කාලසටහන බලන්න</b><small>Class timetable</small></button></div>
      </div>
    </div>
    <div class="dashboard-grid">
      <div class="table-card"><div class="table-toolbar"><h3>මෑතකදී ලැබුණු ගෙවීම්</h3><button class="text-link" data-page="fees">සියල්ල බලන්න →</button></div>${recent.length ? `<div class="table-wrap"><table><thead><tr><th>ශිෂ්‍යයා</th><th>පන්තිය</th><th>දිනය</th><th>මුදල</th></tr></thead><tbody>${recent.map(p=>`<tr><td><strong>${esc(nameOf('Students',p.studentId))}</strong></td><td>${esc(classLabel(p.classId,p.seminarId))}</td><td>${fmtDate(p.paidAt)}</td><td><strong>${money(p.amount)}</strong></td></tr>`).join('')}</tbody></table></div>` : `<div class="empty-state">තවම ගෙවීම් සටහන් කර නැත.</div>`}</div>
      <div class="panel"><div class="panel-head"><div><h3>පද්ධති තත්ත්වය</h3><p>ලියාපදිංචි හා මාසික ගෙවීම්</p></div><span class="badge badge-success">ACTIVE</span></div><div class="activity-list">
       <div class="activity-item"><div class="activity-bubble">♙</div><div class="activity-text"><strong>ශිෂ්‍ය ලියාපදිංචිය</strong><small>මුළු සක්‍රීය ශිෂ්‍යයන්</small></div><b class="activity-amount">${students.length}</b></div>
       <div class="activity-item"><div class="activity-bubble">▣</div><div class="activity-text"><strong>පන්ති</strong><small>සක්‍රීය පන්ති ගණන</small></div><b class="activity-amount">${classes.length}</b></div>
       <div class="activity-item"><div class="activity-bubble">＄</div><div class="activity-text"><strong>මෙම මාසයේ ගෙවීම්</strong><small>ලැබුණු මුළු වාරික</small></div><b class="activity-amount">${monthPay.length}</b></div>
       <div class="activity-item"><div class="activity-bubble">◷</div><div class="activity-text"><strong>ගෙවීම් මතක් කළ යුතු ලියාපදිංචි</strong><small>මෙම මාසයේ ගෙවීම් නොපෙනේ</small></div><b class="activity-amount">${unpaidCount}</b></div>
      </div></div>
    </div>`;
}
function drawDashboardChart() {
  const el = document.getElementById('dashboardChart'); if (!el) return;
  const series = lastMonths(6).map(m => ({label:m.slice(5), value:sumPayments(monthPayments(m))}));
  const max = Math.max(1,...series.map(x=>x.value));
  el.innerHTML = `<div style="height:100%;display:flex;align-items:end;gap:12px;padding:12px 5px 4px">${series.map(x=>`<div style="flex:1;height:100%;display:flex;flex-direction:column;justify-content:end;align-items:center;gap:7px"><div style="font-size:9px;color:#8c96a8">${x.value ? esc(compactNumber(x.value)) : '—'}</div><div style="height:${Math.max(5,x.value/max*72)}%;width:min(34px,75%);border-radius:7px 7px 2px 2px;background:linear-gradient(180deg,#8290f7,#5265df)"></div><small style="font-size:9px;color:#9ba4b4">${esc(x.label)}</small></div>`).join('')}</div>`;
}
function lastMonths(count) {
  const out=[]; const d=new Date(); d.setDate(1);
  for(let i=count-1;i>=0;i--){const x=new Date(d.getFullYear(),d.getMonth()-i,1);out.push(`${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,'0')}`);} return out;
}
function compactNumber(value) { return value >= 1000000 ? (value/1000000).toFixed(1)+'m' : value >= 1000 ? (value/1000).toFixed(1)+'k' : Math.round(value); }

function renderStudents() {
  const rows = active(records('Students'));
  return `${pageHeader('ශිෂ්‍ය ලියාපදිංචිය','නව ශිෂ්‍යයන් ඇතුළත් කිරීම, තොරතුරු සංශෝධනය සහ සම්බන්ධතා.',`<button class="btn btn-primary" data-action="open-student">＋ Student Register</button>`)}
    <div class="table-card"><div class="table-toolbar"><h3>ලියාපදිංචි ශිෂ්‍යයන් <span class="badge badge-neutral">${rows.length}</span></h3><div class="toolbar"><input class="search-input" id="studentSearch" placeholder="නම / ID / දුරකථන අංකය සොයන්න..."></div></div>
    <div class="table-wrap"><table><thead><tr><th>ශිෂ්‍යයා</th><th>ශ්‍රේණිය</th><th>භාරකරු</th><th>දුරකථන</th><th>ලියාපදිංචි දිනය</th><th>තත්ත්වය</th><th>ක්‍රියාමාර්ග</th></tr></thead><tbody id="studentRows">${studentRows(rows)}</tbody></table></div></div>`;
}
function studentRows(rows) {
  if (!rows.length) return `<tr><td colspan="7"><div class="empty-state">ශිෂ්‍යයන් තවම ලියාපදිංචි කර නැත. “Student Register” මඟින් පළමු ශිෂ්‍යයා ඇතුළත් කරන්න.</div></td></tr>`;
  return rows.map(s=>`<tr data-search="${esc([s.id,s.name,s.phone,s.whatsapp,s.guardian,s.grade].join(' ').toLowerCase())}"><td><div class="person-cell"><div class="person-avatar">${esc(initials(s.name))}</div><div><strong>${esc(s.name)}</strong><small class="sub-cell">${esc(s.id)}</small></div></div></td><td>${esc(s.grade||'—')}</td><td>${esc(s.guardian||'—')}</td><td>${esc(s.phone||'—')}</td><td>${fmtDate(s.joinedAt)}</td><td><span class="badge ${String(s.status).toLowerCase()==='active'?'badge-success':'badge-neutral'}">${esc(s.status||'Active')}</span></td><td><div class="table-actions"><button title="Edit" data-action="edit" data-table="Students" data-id="${esc(s.id)}">✎</button><button title="WhatsApp" data-action="whatsapp-student" data-id="${esc(s.id)}">◉</button>${isAdmin()?`<button title="Archive" data-action="archive" data-table="Students" data-id="${esc(s.id)}">⌫</button>`:''}</div></td></tr>`).join('');
}
function renderTeachers() {
  const rows=active(records('Teachers'));
  return `${pageHeader('ගුරු මණ්ඩලය','ගුරුවරුන්ගේ තොරතුරු සහ ගෙවීම් ප්‍රතිශතය/ස්ථාවර මුදල කළමනාකරණය.',`<button class="btn btn-primary" data-action="new" data-table="Teachers">＋ නව ගුරුවරයෙක්</button>`)}<div class="table-card"><div class="table-toolbar"><h3>ලියාපදිංචි ගුරුවරු <span class="badge badge-neutral">${rows.length}</span></h3><input class="search-input" id="genericSearch" placeholder="ගුරුවරයෙක් සොයන්න..."></div><div class="table-wrap"><table><thead><tr><th>ගුරුවරයා</th><th>දුරකථන</th><th>විෂයයන්</th><th>ගෙවීම් ක්‍රමය</th><th>අගය</th><th>ක්‍රියාමාර්ග</th></tr></thead><tbody>${rows.length?rows.map(t=>`<tr data-search="${esc((t.name+' '+t.phone).toLowerCase())}"><td><div class="person-cell"><div class="person-avatar">${esc(initials(t.name))}</div><strong>${esc(t.name)}</strong></div></td><td>${esc(t.phone||'—')}</td><td>${esc(records('Subjects').filter(s=>s.teacherId===t.id).map(s=>s.name).join(', ')||'—')}</td><td>${t.shareType==='fixed'?'ස්ථාවර මුදල':'ප්‍රතිශතය'}</td><td><strong>${t.shareType==='fixed'?money(t.shareValue):esc(t.shareValue||25)+'%'}</strong></td><td><div class="table-actions"><button data-action="edit" data-table="Teachers" data-id="${esc(t.id)}">✎</button><button data-action="archive" data-table="Teachers" data-id="${esc(t.id)}">⌫</button></div></td></tr>`).join(''):`<tr><td colspan="6"><div class="empty-state">ගුරුවරුන් තවම ඇතුළත් කර නැත.</div></td></tr>`}</tbody></table></div></div>`;
}
function renderSubjects() {
  const rows=active(records('Subjects'));
  return `${pageHeader('විෂයයන්','විෂය නාමය, අදාළ ගුරුවරයා, ශ්‍රේණිය සහ මාසික ගාස්තුව සකසන්න.',`<button class="btn btn-primary" data-action="new" data-table="Subjects">＋ නව විෂයයක්</button>`)}<div class="table-card"><div class="table-toolbar"><h3>විෂය ලැයිස්තුව</h3><input class="search-input" id="genericSearch" placeholder="විෂයයක් සොයන්න..."></div><div class="table-wrap"><table><thead><tr><th>විෂයය</th><th>ගුරුවරයා</th><th>ශ්‍රේණිය</th><th>මාසික ගාස්තුව</th><th>තත්ත්වය</th><th>ක්‍රියාමාර්ග</th></tr></thead><tbody>${rows.length?rows.map(s=>`<tr data-search="${esc((s.name+' '+nameOf('Teachers',s.teacherId)).toLowerCase())}"><td><strong>${esc(s.name)}</strong><small class="sub-cell">${esc(s.id)}</small></td><td>${esc(nameOf('Teachers',s.teacherId))}</td><td>${esc(s.grade||'—')}</td><td>${money(s.fee)}</td><td><span class="badge badge-success">${esc(s.status||'Active')}</span></td><td><div class="table-actions"><button data-action="edit" data-table="Subjects" data-id="${esc(s.id)}">✎</button><button data-action="archive" data-table="Subjects" data-id="${esc(s.id)}">⌫</button></div></td></tr>`).join(''):`<tr><td colspan="6"><div class="empty-state">විෂයයන් ඇතුළත් කළ පසු මෙහි පෙන්වනු ඇත.</div></td></tr>`}</tbody></table></div></div>`;
}
function renderClasses() {
  const rows=active(records('Classes'));
  return `${pageHeader('පන්ති කළමනාකරණය','ශ්‍රේණි/විෂය අනුව පන්ති සකසා ශිෂ්‍යයන් ලියාපදිංචි කරන්න.',`<button class="btn btn-primary" data-action="new" data-table="Classes">＋ නව පන්තියක්</button>`)}<div class="table-card"><div class="table-toolbar"><h3>පන්ති ලැයිස්තුව <span class="badge badge-neutral">${rows.length}</span></h3><input class="search-input" id="genericSearch" placeholder="පන්තිය / විෂය / ගුරුවරයා සොයන්න..."></div><div class="table-wrap"><table><thead><tr><th>පන්තිය</th><th>විෂයය</th><th>ගුරුවරයා</th><th>ශ්‍රේණිය</th><th>දිනය / වේලාව</th><th>මාසික ගාස්තුව</th><th>ශිෂ්‍යයන්</th><th>ක්‍රියාමාර්ග</th></tr></thead><tbody>${rows.length?rows.map(c=>`<tr data-search="${esc((c.className+' '+nameOf('Subjects',c.subjectId)+' '+nameOf('Teachers',c.teacherId)).toLowerCase())}"><td><strong>${esc(c.className)}</strong><small class="sub-cell">${esc(c.id)}</small></td><td>${esc(nameOf('Subjects',c.subjectId))}</td><td>${esc(nameOf('Teachers',c.teacherId))}</td><td>${esc(c.grade||'—')}</td><td>${esc(c.day||'—')}<small class="sub-cell">${esc(c.startTime||'')} – ${esc(c.endTime||'')}</small></td><td>${money(c.fee)}</td><td><strong>${records('Enrollments').filter(e=>e.classId===c.id&&String(e.status||'Active').toLowerCase()!=='archived').length}</strong></td><td><div class="table-actions"><button title="Register student" data-action="enroll" data-id="${esc(c.id)}">＋</button><button title="Edit" data-action="edit" data-table="Classes" data-id="${esc(c.id)}">✎</button><button title="Archive" data-action="archive" data-table="Classes" data-id="${esc(c.id)}">⌫</button></div></td></tr>`).join(''):`<tr><td colspan="8"><div class="empty-state">පන්ති තවම සකසා නැත. පළමුව ගුරුවරු සහ විෂයයන් ඇතුළත් කරන්න.</div></td></tr>`}</tbody></table></div></div>`;
}
function renderSeminars() {
  const rows=active(records('Seminars'));
  return `${pageHeader('සම්මන්ත්‍රණ ලියාපදිංචිය','නව සම්මන්ත්‍රණ සකසා සහභාගී වන ශිෂ්‍යයන් ඇතුළත් කරන්න.',`${isAdmin()?'<button class="btn btn-primary" data-action="new" data-table="Seminars">＋ නව සම්මන්ත්‍රණය</button>':''}`)}
    <div class="table-card"><div class="table-toolbar"><h3>සම්මන්ත්‍රණ ලැයිස්තුව</h3><input class="search-input" id="genericSearch" placeholder="සම්මන්ත්‍රණයක් සොයන්න..."></div><div class="table-wrap"><table><thead><tr><th>සම්මන්ත්‍රණය</th><th>විෂයය / දේශකයා</th><th>දිනය</th><th>ගාස්තුව</th><th>ලියාපදිංචි</th><th>ක්‍රියාමාර්ග</th></tr></thead><tbody>${rows.length?rows.map(s=>`<tr data-search="${esc((s.title+' '+nameOf('Teachers',s.teacherId)).toLowerCase())}"><td><strong>${esc(s.title)}</strong><small class="sub-cell">${esc(s.id)}</small></td><td>${esc(nameOf('Subjects',s.subjectId))}<small class="sub-cell">${esc(nameOf('Teachers',s.teacherId))}</small></td><td>${fmtDate(s.date)}<small class="sub-cell">${esc(s.startTime||'')} – ${esc(s.endTime||'')}</small></td><td>${money(s.fee)}</td><td>${records('SeminarRegistrations').filter(r=>r.seminarId===s.id&&r.status!=='Archived').length}</td><td><div class="table-actions"><button title="New student registration" data-action="seminar-register" data-id="${esc(s.id)}">＋</button>${isAdmin()?`<button title="Edit" data-action="edit" data-table="Seminars" data-id="${esc(s.id)}">✎</button><button title="Archive" data-action="archive" data-table="Seminars" data-id="${esc(s.id)}">⌫</button>`:''}</div></td></tr>`).join(''):`<tr><td colspan="6"><div class="empty-state">සම්මන්ත්‍රණ තවම ඇතුළත් කර නැත.</div></td></tr>`}</tbody></table></div></div>`;
}
function renderFees() {
  const rows=[...records('Payments')].sort((a,b)=>String(b.paidAt).localeCompare(String(a.paidAt)));
  const total=sumPayments(monthPayments());
  return `${pageHeader('පන්ති ගාස්තු ලේඛනය','ශිෂ්‍යයන්ගේ මාසික ගෙවීම් ඇතුළත් කර රිසිට්පත් ලබාගන්න.',`<button class="btn btn-primary" data-action="new" data-table="Payments">＋ ගාස්තුවක් ලබාගන්න</button>`)}
   <div class="inline-kpis" style="margin-bottom:16px"><div class="inline-kpi">මෙම මාසයේ ලැබීම්<strong>${money(total)}</strong></div><div class="inline-kpi">ගෙවීම් ගණන<strong>${monthPayments().length}</strong></div><div class="inline-kpi">මුළු ලැබීම් වාර්තා<strong>${rows.length}</strong></div></div>
   <div class="table-card"><div class="table-toolbar"><h3>ගෙවීම් ඉතිහාසය</h3><div class="toolbar"><input type="month" id="feeMonth" value="${monthNow()}"><input class="search-input" id="genericSearch" placeholder="ශිෂ්‍යයා / Receipt No..."></div></div><div class="table-wrap"><table><thead><tr><th>රිසිට්පත් අංකය</th><th>ශිෂ්‍යයා</th><th>පන්තිය</th><th>අදාළ මාසය</th><th>ගෙවූ දිනය</th><th>ගෙවූ මුදල</th><th>ක්‍රියාමාර්ග</th></tr></thead><tbody id="feeRows">${paymentRows(rows)}</tbody></table></div></div>`;
}
function paymentRows(rows) {
  if(!rows.length)return `<tr><td colspan="7"><div class="empty-state">ගෙවීම් වාර්තා නැත.</div></td></tr>`;
  return rows.map(p=>`<tr data-month="${esc(String(p.paidAt||'').slice(0,7))}" data-search="${esc((nameOf('Students',p.studentId)+' '+p.receiptNo+' '+classLabel(p.classId,p.seminarId)).toLowerCase())}"><td><strong>${esc(p.receiptNo||p.id)}</strong></td><td>${esc(nameOf('Students',p.studentId))}</td><td>${esc(classLabel(p.classId,p.seminarId))}</td><td>${esc(p.month||'—')}</td><td>${fmtDate(p.paidAt)}</td><td><strong>${money(p.amount)}</strong></td><td><div class="table-actions"><button title="Print receipt" data-action="receipt" data-id="${esc(p.id)}">▤</button><button title="WhatsApp" data-action="payment-whatsapp" data-id="${esc(p.id)}">◉</button></div></td></tr>`).join('');
}
function renderAttendance() {
  const classes=active(records('Classes'));
  const selected=state.selectedAttendance.classId || classes[0]?.id || '';
  state.selectedAttendance.classId=selected;
  return `${pageHeader('පැමිණීම සටහන් කිරීම','පන්තිය තෝරා දිනය අනුව පැමිණීම සලකුණු කරන්න.',`<button class="btn btn-outline" data-action="print-attendance">▤ Print</button>`)}
    <div class="panel"><div class="toolbar" style="flex-wrap:wrap"><div class="field" style="min-width:220px;flex:1"><label>පන්තිය තෝරන්න</label><select id="attendanceClass">${classes.map(c=>`<option value="${esc(c.id)}" ${c.id===selected?'selected':''}>${esc(c.className)} — ${esc(nameOf('Subjects',c.subjectId))}</option>`).join('')}</select></div><div class="field" style="min-width:160px"><label>දිනය</label><input type="date" id="attendanceDate" value="${esc(state.selectedAttendance.date)}"></div><button class="btn btn-primary" data-action="load-attendance" style="align-self:end">ශිෂ්‍ය ලැයිස්තුව ලබාගන්න</button></div>
    <div id="attendanceRoster" style="margin-top:18px">${selected?attendanceRosterHtml(selected,state.selectedAttendance.date):'<div class="empty-state">පළමුව පන්තියක් සකසන්න.</div>'}</div></div>`;
}
function attendanceRosterHtml(classId,date) {
  const ids=records('Enrollments').filter(e=>e.classId===classId&&String(e.status||'Active').toLowerCase()!=='archived').map(e=>e.studentId);
  const students=ids.map(id=>byId('Students',id)).filter(s=>s&&String(s.status||'Active').toLowerCase()!=='archived');
  const prior=records('Attendance').filter(a=>a.classId===classId&&a.date===date);
  if(!students.length)return `<div class="empty-state">මෙම පන්තියට ශිෂ්‍යයන් ඇතුළත් කර නැත. පන්ති කළමනාකරණයෙන් ＋ තෝරා ලියාපදිංචි කරන්න.</div>`;
  return `<div class="panel-head"><div><h3>${esc(classLabel(classId))}</h3><p>${students.length} ශිෂ්‍යයන් · ${fmtDate(date)}</p></div><span class="badge badge-neutral">PRESENT / ABSENT / LATE</span></div><div class="attendance-list">${students.map(s=>{const p=prior.find(a=>a.studentId===s.id);const status=String(p?.status||'').toLowerCase();return `<div class="attendance-row"><div><div class="att-name">${esc(s.name)}</div><div class="att-id">${esc(s.id)} · ${esc(s.grade||'')}</div></div><button class="att-choice ${status==='present'?'selected present':''}" data-action="att-mark" data-student="${esc(s.id)}" data-status="present">Present</button><button class="att-choice ${status==='absent'?'selected absent':''}" data-action="att-mark" data-student="${esc(s.id)}" data-status="absent">Absent</button><button class="att-choice ${status==='late'?'selected late':''}" data-action="att-mark" data-student="${esc(s.id)}" data-status="late">Late</button></div>`;}).join('')}</div><div class="action-row" style="justify-content:flex-end;margin-top:18px"><button class="btn btn-primary" data-action="save-attendance" data-class="${esc(classId)}" data-date="${esc(date)}">පැමිණීම සුරකින්න</button></div>`;
}
function classLabel(id,seminarId='') { const c=byId('Classes',id); if(c)return `${c.className} (${nameOf('Subjects',c.subjectId)})`; const seminar=byId('Seminars',seminarId); return seminar ? `සම්මන්ත්‍රණය: ${seminar.title}` : '—'; }
function renderTimetable() {
  const rows=active(records('Classes'));
  return `${pageHeader('සතිපතා කාලසටහන','සක්‍රීය පන්ති දින සහ වේලාව අනුව.',`${isAdmin()?'<button class="btn btn-primary" data-action="new" data-table="Classes">＋ නව පන්තියක්</button>':''}`)}<div class="panel"><div class="week-grid">${DAYS.map(day=>`<div class="day-column"><h4>${day}</h4>${rows.filter(c=>c.day===day).sort((a,b)=>String(a.startTime).localeCompare(String(b.startTime))).map(c=>`<div class="class-mini"><strong>${esc(c.className)}</strong><small>${esc(nameOf('Subjects',c.subjectId))}</small><small>${esc(c.startTime||'')} – ${esc(c.endTime||'')}</small><small>${esc(nameOf('Teachers',c.teacherId))}</small></div>`).join('')||'<small class="muted">පන්ති නැත</small>'}</div>`).join('')}</div></div>`;
}
function renderReports() {
  const month=document.getElementById('reportMonth')?.value || monthNow();
  const payments=monthPayments(month); const total=sumPayments(payments);
  const grouped={}; payments.forEach(p=>{const label=classLabel(p.classId,p.seminarId);grouped[label]=(grouped[label]||0)+Number(p.amount||0);});
  const groupRows=Object.entries(grouped).sort((a,b)=>b[1]-a[1]);
  const activeStudents=active(records('Students')).length;
  const teacherShares=active(records('Teachers')).map(t=>{
    const classIds=records('Classes').filter(c=>c.teacherId===t.id).map(c=>c.id);
    const seminarIds=records('Seminars').filter(c=>c.teacherId===t.id).map(c=>c.id);
    const income=payments.filter(p=>classIds.includes(p.classId)||seminarIds.includes(p.seminarId)).reduce((s,p)=>s+Number(p.amount||0),0);
    const payout=t.shareType==='fixed'?Number(t.shareValue||0):income*Number(t.shareValue||state.data.tables.settings.defaultTeacherShare||25)/100;
    return {teacher:t,income,payout};
  });
  const methodTotals={};payments.forEach(p=>{const key=p.method||'Other';methodTotals[key]=(methodTotals[key]||0)+Number(p.amount||0);});
  const pieColors=['#5265df','#18a894','#e6a447','#d86479','#8792a8'];
  let pieCursor=0;const pieParts=Object.entries(methodTotals).map(([name,value],i)=>{const start=pieCursor;pieCursor+=total?value/total*100:0;return {name,value,color:pieColors[i%pieColors.length],start,end:pieCursor};});
  const pieStyle=pieParts.length?`conic-gradient(${pieParts.map(x=>`${x.color} ${x.start}% ${x.end}%`).join(',')})`:'#eef0f5';
  return `${pageHeader('මාසික වාර්තා','ආදායම්, පන්ති අනුව ලැබීම් සහ ගුරු ගෙවීම් සාරාංශය.',`<button class="btn btn-outline" data-action="export-csv">↓ CSV Export</button><button class="btn btn-primary" data-action="print-page">▤ PDF / Print</button>`)}
   <div class="panel"><div class="report-filters"><label style="font-size:10px;font-weight:700">වාර්තා මාසය</label><input type="month" id="reportMonth" value="${esc(month)}"><button class="btn btn-light" data-action="apply-report">Apply</button></div></div>
   <div class="stats-grid" style="margin-top:15px">${statCard('මාසික ආදායම',money(total),'＄',`${payments.length} ගෙවීම්`)}${statCard('සක්‍රීය ශිෂ්‍යයන්',activeStudents,'♙','දැනට ලියාපදිංචි')}${statCard('මෙම මාසයේ ගෙවීම්',payments.length,'▤','Payment records')}${statCard('පන්ති ගණන',active(records('Classes')).length,'▣','සක්‍රීය පන්ති')}</div>
   <div class="report-layout"><div class="chart-card"><div class="panel-head"><div><h3>පසුගිය මාස 6 ආදායම</h3><p>Google Sheets ගෙවීම් දත්ත අනුව</p></div></div><div id="reportChart" class="mini-chart"></div></div><div class="panel"><div class="panel-head"><div><h3>පන්ති අනුව ලැබීම්</h3><p>${esc(month)} මාසය</p></div></div><div class="bar-list">${groupRows.length?groupRows.map(([label,val])=>`<div class="bar-item"><span>${esc(label)}</span><div class="bar-track"><div class="bar-fill" style="width:${Math.max(1,val/Math.max(1,...groupRows.map(x=>x[1]))*100)}%"></div></div><span class="bar-value">${compactNumber(val)}</span></div>`).join(''):'<div class="empty-state">මෙම මාසයේ ගෙවීම් නැත.</div>'}</div></div></div>
   <div class="panel" style="margin-top:15px"><div class="panel-head"><div><h3>ගෙවීම් ක්‍රම අනුව ආදායම</h3><p>${esc(month)} මාසයේ Pie Chart සාරාංශය</p></div></div><div class="pie-layout"><div class="pie-chart" style="background:${pieStyle}"><div><strong>${compactNumber(total)}</strong><small>Total</small></div></div><div class="pie-legend">${pieParts.length?pieParts.map(x=>`<div><span class="legend-dot" style="background:${x.color}"></span><span>${esc(x.name)}</span><b>${money(x.value)}</b></div>`).join(''):'<div class="empty-state">දත්ත නැත.</div>'}</div></div></div>
   <div class="table-card" style="margin-top:15px"><div class="table-toolbar"><h3>ගුරු ගෙවීම් ඇස්තමේන්තුව</h3><span class="badge badge-neutral">${esc(month)}</span></div><div class="table-wrap"><table><thead><tr><th>ගුරුවරයා</th><th>මෙම මාසයේ පන්ති ආදායම</th><th>ගෙවීම් ක්‍රමය</th><th>ගෙවිය යුතු මුදල</th></tr></thead><tbody>${teacherShares.length?teacherShares.map(x=>`<tr><td><strong>${esc(x.teacher.name)}</strong></td><td>${money(x.income)}</td><td>${x.teacher.shareType==='fixed'?'ස්ථාවර මාසික මුදල':'ආදායමෙන් '+esc(x.teacher.shareValue||25)+'%'}</td><td><strong>${money(x.payout)}</strong></td></tr>`).join(''):'<tr><td colspan="4"><div class="empty-state">ගුරුවරුන් ඇතුළත් කර නැත.</div></td></tr>'}</tbody></table></div><div class="field-hint" style="padding:12px 17px">සටහන: ප්‍රතිශත ක්‍රමය පන්ති ආදායමෙන් ගණනය වේ. ස්ථාවර මුදල යනු ගුරුවරයාට මාසිකව නියම කළ මුදලයි.</div></div>
   <div class="table-card" style="margin-top:15px"><div class="table-toolbar"><h3>මාසික ගනුදෙනු විස්තර</h3><strong>${money(total)}</strong></div><div class="table-wrap"><table><thead><tr><th>දිනය</th><th>රිසිට්පත</th><th>ශිෂ්‍යයා</th><th>පන්තිය</th><th>ගෙවූ මුදල</th><th>ගෙවීමේ ක්‍රමය</th></tr></thead><tbody>${payments.length?[...payments].sort((a,b)=>String(a.paidAt).localeCompare(String(b.paidAt))).map(p=>`<tr><td>${fmtDate(p.paidAt)}</td><td>${esc(p.receiptNo||p.id)}</td><td><strong>${esc(nameOf('Students',p.studentId))}</strong></td><td>${esc(classLabel(p.classId,p.seminarId))}</td><td><strong>${money(p.amount)}</strong></td><td>${esc(p.method||'—')}</td></tr>`).join(''):'<tr><td colspan="6"><div class="empty-state">මෙම මාසයේ ගනුදෙනු නැත.</div></td></tr>'}</tbody></table></div></div>`;
}
function drawReportChart() { const el=document.getElementById('reportChart');if(!el)return;const data=lastMonths(6).map(m=>({label:m.slice(5),value:sumPayments(monthPayments(m))}));const max=Math.max(1,...data.map(x=>x.value));el.innerHTML=`<div style="height:100%;display:flex;align-items:end;gap:12px;padding:12px 5px 4px">${data.map(x=>`<div style="flex:1;height:100%;display:flex;flex-direction:column;justify-content:end;align-items:center;gap:7px"><div style="font-size:9px;color:#8c96a8">${x.value?esc(compactNumber(x.value)):'—'}</div><div style="height:${Math.max(5,x.value/max*72)}%;width:min(34px,75%);border-radius:7px 7px 2px 2px;background:linear-gradient(180deg,#53c2b2,#179c8c)"></div><small style="font-size:9px;color:#9ba4b4">${esc(x.label)}</small></div>`).join('')}</div>`; }
function renderCards() {
  const classes=active(records('Classes')); const classId=document.getElementById('cardClass')?.value||classes[0]?.id||'';
  const enrolled=records('Enrollments').filter(e=>e.classId===classId&&String(e.status||'Active').toLowerCase()!=='archived').map(e=>byId('Students',e.studentId)).filter(Boolean);
  const cl=byId('Classes',classId); const institute=state.data.tables.settings.instituteName||'Class Manager';
  return `${pageHeader('Class Card Maker','පන්තිය තෝරා එම පන්තියේ ශිෂ්‍යයන් සඳහා මුද්‍රණය කළ හැකි කාඩ්පත් සාදන්න.',`<button class="btn btn-primary" data-action="print-page">▤ Cards Print</button>`)}
   <div class="panel"><div class="toolbar"><div class="field" style="min-width:250px;flex:1"><label>පන්තිය තෝරන්න</label><select id="cardClass">${classes.map(c=>`<option value="${esc(c.id)}" ${c.id===classId?'selected':''}>${esc(c.className)} — ${esc(nameOf('Subjects',c.subjectId))}</option>`).join('')}</select></div><div class="inline-kpi">ශිෂ්‍යයන්<strong>${enrolled.length}</strong></div></div>
   <div class="card-preview-grid print-area" style="margin-top:18px">${enrolled.length?enrolled.map(s=>`<div class="print-class-card"><div class="card-brand">${esc(institute)}</div><h3>${esc(s.name)}</h3><p>${esc(cl?.className||'')} · ${esc(nameOf('Subjects',cl?.subjectId))}</p><p>${esc(nameOf('Teachers',cl?.teacherId))}</p><p>${esc(cl?.day||'')} ${esc(cl?.startTime||'')}</p><p>Contact: ${esc(s.phone||s.whatsapp||'—')}</p><span class="card-id">${esc(s.id)}</span></div>`).join(''):'<div class="empty-state">තෝරාගත් පන්තියට ශිෂ්‍යයන් ඇතුළත් කර නැත.</div>'}</div></div>`;
}
function renderSettings() {
  const s=state.data.tables.settings||{};
  const users=state.data.tables.users||[];
  return `${pageHeader('පද්ධති සැකසුම්','ආයතන තොරතුරු, Google Sheets සම්බන්ධතාවය සහ Staff ගිණුම්.',`<button class="btn btn-outline" data-action="export-backup">↓ Backup JSON</button>`)}
   <div class="panel setting-section"><h3>ආයතන තොරතුරු</h3><form id="settingsForm"><div class="settings-grid">
    ${settingField('instituteName','ආයතනයේ නම',s.instituteName||'')}${settingField('address','ලිපිනය',s.address||'')}${settingField('phone','දුරකථන අංකය',s.phone||'')}${settingField('whatsapp','WhatsApp අංකය',s.whatsapp||'')}${settingField('currency','මුදල් ඒකකය (උදා: LKR)',s.currency||'LKR')}${settingField('defaultTeacherShare','පෙරනිමි ගුරු ප්‍රතිශතය (%)',s.defaultTeacherShare||'25','number')}
    </div><div class="field" style="margin-top:16px"><label>Google Apps Script Web App URL</label><input id="settingsApiUrl" type="url" value="${esc(apiUrl())}" placeholder="https://script.google.com/macros/s/.../exec"><small class="field-hint">මෙම URL එක මෙම device/browser එකේ local ලෙස සුරැකේ.</small></div><div class="action-row" style="margin-top:16px"><button class="btn btn-primary" type="submit">සැකසුම් සුරකින්න</button><button class="btn btn-outline" type="button" data-action="test-api">Connection Test</button></div></form></div>
   <div class="panel setting-section"><h3>Staff / User Accounts</h3><p class="muted" style="font-size:10px;margin-top:-8px">Staff ගිණුම්වලට ශිෂ්‍ය, ගාස්තු, පැමිණීම සහ සම්මන්ත්‍රණ ලියාපදිංචි කාර්යයන් ලබාදේ.</p><form id="userForm"><div class="field-grid"><div class="field"><label>Username</label><input name="username" required minlength="3" placeholder="staff01"></div><div class="field"><label>Display Name</label><input name="displayName" required placeholder="Staff member"></div><div class="field"><label>Role</label><select name="role"><option value="staff">Staff</option><option value="admin">Admin</option></select></div><div class="field"><label>Password (min 8 characters)</label><input name="password" required minlength="8" type="password"></div></div><div class="action-row" style="margin-top:14px"><button class="btn btn-primary" type="submit">＋ User ගිණුම සාදන්න</button></div></form>
    <div class="table-wrap" style="margin-top:17px"><table><thead><tr><th>Username</th><th>Display Name</th><th>Role</th><th>Created</th></tr></thead><tbody>${users.map(u=>`<tr><td><strong>${esc(u.username)}</strong></td><td>${esc(u.displayName)}</td><td><span class="badge ${u.role==='admin'?'badge-warning':'badge-neutral'}">${esc(u.role)}</span></td><td>${fmtDate(String(u.createdAt||'').slice(0,10))}</td></tr>`).join('')}</tbody></table></div>
   </div>
   <div class="panel setting-section"><h3>Password වෙනස් කිරීම</h3><form id="passwordForm"><div class="settings-grid"><div class="field"><label>දැනට ඇති Password</label><input name="oldPassword" type="password" required></div><div class="field"><label>අලුත් Password</label><input name="newPassword" type="password" minlength="8" required></div></div><div class="action-row" style="margin-top:14px"><button class="btn btn-outline" type="submit">Password Update</button></div></form></div>
   <div class="panel setting-section"><h3>Local Data / Backup</h3><p class="muted" style="font-size:10px">මෙම browser එකේ තාවකාලික offline cache එකක් තබාගනී. Google Sheet එක ප්‍රධාන දත්ත ගබඩාවයි. නිතර Backup JSON ලබාගෙන තබාගන්න.</p><div class="action-row"><button class="btn btn-outline" data-action="export-backup">Backup Download</button><button class="btn btn-light" data-action="sync-now">දැන් Sync කරන්න</button></div></div>`;
}
function settingField(name,label,value,type='text') { return `<div class="field"><label>${label}</label><input name="${esc(name)}" value="${esc(value)}" type="${type}" ${type==='number'?'min="0" max="100"':''}></div>`; }

const FIELD_SCHEMAS = {
  Students: [
    {name:'name',label:'ශිෂ්‍යයාගේ සම්පූර්ණ නම',required:true,full:true,placeholder:'ශිෂ්‍යයාගේ නම'},
    {name:'grade',label:'ශ්‍රේණිය',type:'select',options:GRADES.map(x=>[x,x])},
    {name:'guardian',label:'භාරකරුගේ නම'},
    {name:'phone',label:'දුරකථන අංකය',type:'tel'},
    {name:'whatsapp',label:'WhatsApp අංකය',type:'tel'},
    {name:'school',label:'පාසල'},
    {name:'address',label:'ලිපිනය',full:true},
    {name:'joinedAt',label:'ලියාපදිංචි දිනය',type:'date',default:today()},
    {name:'status',label:'තත්ත්වය',type:'select',options:[['Active','Active'],['Inactive','Inactive']]},
    {name:'notes',label:'අමතර සටහන්',type:'textarea',full:true}
  ],
  Teachers: [
    {name:'name',label:'ගුරුවරයාගේ නම',required:true,full:true},
    {name:'phone',label:'දුරකථන අංකය',type:'tel'},
    {name:'whatsapp',label:'WhatsApp අංකය',type:'tel'},
    {name:'email',label:'Email',type:'email'},
    {name:'shareType',label:'ගුරු ගෙවීම් ක්‍රමය',type:'select',options:[['percentage','ආදායමෙන් ප්‍රතිශතයක්'],['fixed','ස්ථාවර මාසික මුදල']]},
    {name:'shareValue',label:'ප්‍රතිශතය (%) / ස්ථාවර මුදල',type:'number',required:true,default:state.data.tables.settings.defaultTeacherShare||25},
    {name:'status',label:'තත්ත්වය',type:'select',options:[['Active','Active'],['Inactive','Inactive']]}
  ],
  Subjects: [
    {name:'name',label:'විෂය නාමය',required:true},
    {name:'teacherId',label:'ගුරුවරයා',type:'select',options:()=>active(records('Teachers')).map(t=>[t.id,t.name])},
    {name:'grade',label:'ශ්‍රේණිය',type:'select',options:GRADES.map(x=>[x,x])},
    {name:'fee',label:'මාසික පන්ති ගාස්තුව (රු.)',type:'number',required:true,default:0},
    {name:'status',label:'තත්ත්වය',type:'select',options:[['Active','Active'],['Inactive','Inactive']]}
  ],
  Classes: [
    {name:'className',label:'පන්තියේ නම',required:true,full:true,placeholder:'උදා: 2027 O/L විද්‍යාව - 10 ශ්‍රේණිය'},
    {name:'subjectId',label:'විෂයය',type:'select',options:()=>active(records('Subjects')).map(s=>[s.id,s.name])},
    {name:'teacherId',label:'ගුරුවරයා',type:'select',options:()=>active(records('Teachers')).map(t=>[t.id,t.name])},
    {name:'grade',label:'ශ්‍රේණිය',type:'select',options:GRADES.map(x=>[x,x])},
    {name:'type',label:'පන්ති වර්ගය',type:'select',options:[['Theory','Theory'],['Revision','Revision'],['Paper','Paper Class'],['Seminar','Seminar'],['Other','Other']]},
    {name:'day',label:'දිනය',type:'select',options:DAYS.map(x=>[x,x])},
    {name:'startTime',label:'ආරම්භක වේලාව',type:'time'},
    {name:'endTime',label:'අවසන් වේලාව',type:'time'},
    {name:'venue',label:'පන්ති ස්ථානය'},
    {name:'fee',label:'මාසික ගාස්තුව (රු.)',type:'number',required:true,default:0},
    {name:'startDate',label:'ආරම්භක දිනය',type:'date',default:today()},
    {name:'status',label:'තත්ත්වය',type:'select',options:[['Active','Active'],['Inactive','Inactive']]}
  ],
  Seminars: [
    {name:'title',label:'සම්මන්ත්‍රණයේ නම',required:true,full:true},
    {name:'subjectId',label:'විෂයය',type:'select',options:()=>[['','— තෝරන්න —'],...active(records('Subjects')).map(s=>[s.id,s.name])]},
    {name:'teacherId',label:'දේශකයා',type:'select',options:()=>[['','— තෝරන්න —'],...active(records('Teachers')).map(t=>[t.id,t.name])]},
    {name:'date',label:'දිනය',type:'date',default:today()},
    {name:'startTime',label:'ආරම්භක වේලාව',type:'time'},
    {name:'endTime',label:'අවසන් වේලාව',type:'time'},
    {name:'venue',label:'ස්ථානය'},
    {name:'fee',label:'ලියාපදිංචි ගාස්තුව (රු.)',type:'number',required:true,default:0},
    {name:'capacity',label:'උපරිම සහභාගී සංඛ්‍යාව',type:'number'},
    {name:'notes',label:'සටහන්',type:'textarea',full:true},
    {name:'status',label:'තත්ත්වය',type:'select',options:[['Active','Active'],['Inactive','Inactive']]}
  ],
  Payments: [
    {name:'studentId',label:'ශිෂ්‍යයා',type:'select',required:true,options:()=>active(records('Students')).map(s=>[s.id,`${s.name} (${s.id})`]),full:true},
    {name:'classId',label:'පන්තිය (Class fee)',type:'select',options:()=>[['','— පන්ති ගාස්තුවක් නොවේ —'],...active(records('Classes')).map(c=>[c.id,`${c.className} — ${nameOf('Subjects',c.subjectId)}`])],full:true},
    {name:'seminarId',label:'සම්මන්ත්‍රණය (Seminar fee)',type:'select',options:()=>[['','— සම්මන්ත්‍රණ ගාස්තුවක් නොවේ —'],...active(records('Seminars')).map(s=>[s.id,s.title])],full:true},
    {name:'month',label:'අදාළ මාසය',type:'month',required:true,default:monthNow()},
    {name:'amount',label:'ලැබුණු මුදල (රු.)',type:'number',required:true,default:0},
    {name:'paidAt',label:'ගෙවූ දිනය',type:'date',required:true,default:today()},
    {name:'method',label:'ගෙවීමේ ක්‍රමය',type:'select',options:[['Cash','මුදල්'],['Bank','බැංකු'],['Online','Online Transfer'],['Other','වෙනත්']]},
    {name:'receiptNo',label:'රිසිට්පත් අංකය'},
    {name:'note',label:'සටහන',type:'textarea',full:true}
  ]
};

function fieldHtml(spec, value) {
  const v=value ?? spec.default ?? '';
  const cls=spec.full?'field full':'field';
  const required=spec.required?'required':'';
  if(spec.type==='select') {
    const raw=typeof spec.options==='function'?spec.options():(spec.options||[]);
    const options=raw.map(item=>Array.isArray(item)?item:[item,item]);
    return `<div class="${cls}"><label>${esc(spec.label)} ${spec.required?'<span class="required">*</span>':''}</label><select name="${esc(spec.name)}" ${required}>${options.map(([ov,ol])=>`<option value="${esc(ov)}" ${String(ov)===String(v)?'selected':''}>${esc(ol)}</option>`).join('')}</select></div>`;
  }
  if(spec.type==='textarea') return `<div class="${cls}"><label>${esc(spec.label)}</label><textarea name="${esc(spec.name)}" placeholder="${esc(spec.placeholder||'')}">${esc(v)}</textarea></div>`;
  return `<div class="${cls}"><label>${esc(spec.label)} ${spec.required?'<span class="required">*</span>':''}</label><input name="${esc(spec.name)}" type="${esc(spec.type||'text')}" value="${esc(v)}" placeholder="${esc(spec.placeholder||'')}" ${required} ${spec.type==='number'?'min="0" step="0.01"':''}></div>`;
}
function openRecordModal(table,id='') {
  const schema=FIELD_SCHEMAS[table]; if(!schema) return;
  const record=id?byId(table,id):null;
  const titleMap={Students:record?'ශිෂ්‍ය තොරතුරු සංශෝධනය':'නව ශිෂ්‍ය ලියාපදිංචිය',Teachers:record?'ගුරු තොරතුරු සංශෝධනය':'නව ගුරුවරයෙක්',Subjects:record?'විෂය සංශෝධනය':'නව විෂයයක්',Classes:record?'පන්ති තොරතුරු සංශෝධනය':'නව පන්තියක්',Seminars:record?'සම්මන්ත්‍රණය සංශෝධනය':'නව සම්මන්ත්‍රණය',Payments:'පන්ති ගාස්තු ලබාගැනීම'};
  const prefix={Students:'STU',Teachers:'TCH',Subjects:'SUB',Classes:'CLS',Seminars:'SEM',Payments:'PAY'}[table];
  const values=schema.map(f=>fieldHtml(f,record?.[f.name]));
  showModal(titleMap[table]||table,`<form id="recordForm"><div class="field-grid">${values.join('')}</div><p id="modalError" class="form-error"></p><div class="modal-foot"><button type="button" class="btn btn-light" data-action="close-modal">අවලංගු</button><button type="submit" class="btn btn-primary">සුරකින්න</button></div></form>`);
  const form=document.getElementById('recordForm');
  form.addEventListener('submit',async e=>{
    e.preventDefault(); const button=form.querySelector('[type=submit]'); button.disabled=true;
    const data=Object.fromEntries(new FormData(form).entries());
    const newRecord={...(record||{}),...data,id:record?.id||uid(prefix),status:data.status||record?.status||'Active'};
    try {
      if(table==='Students'&&!data.name.trim()) throw new Error('ශිෂ්‍යයාගේ නම ඇතුළත් කරන්න.');
      if(table==='Payments'&&Number(data.amount)<=0) throw new Error('ගෙවූ මුදල 0 ට වැඩි විය යුතුය.');
      if(table==='Payments'&&!data.classId&&!data.seminarId) throw new Error('පන්තියක් හෝ සම්මන්ත්‍රණයක් තෝරන්න.');
      await saveRecord(table,newRecord,{success:table==='Payments'?'ගෙවීම සටහන් කළා.':'දත්ත සුරැකිණි.'});
      closeModal();
    } catch(err) { document.getElementById('modalError').textContent=err.message; button.disabled=false; }
  });
  if(table==='Payments') {
    const classSelect=form.elements.classId; const seminarSelect=form.elements.seminarId; const amount=form.elements.amount;
    classSelect?.addEventListener('change',()=>{const c=byId('Classes',classSelect.value);if(classSelect.value&&seminarSelect)seminarSelect.value='';if(c&&(!amount.value||Number(amount.value)===0))amount.value=c.fee||0;});
    seminarSelect?.addEventListener('change',()=>{const s=byId('Seminars',seminarSelect.value);if(seminarSelect.value&&classSelect)classSelect.value='';if(s&&(!amount.value||Number(amount.value)===0))amount.value=s.fee||0;});
    const studentSelect=form.elements.studentId;
    if(record?.studentId) studentSelect.value=record.studentId;
  }
}
function showModal(title,body) {
  document.getElementById('modalRoot').innerHTML=`<div class="modal-backdrop" data-action="backdrop"><div class="modal-card"><div class="modal-head"><h3>${esc(title)}</h3><button class="modal-close" type="button" data-action="close-modal">✕</button></div><div class="modal-body">${body}</div></div></div>`;
}
function closeModal(){document.getElementById('modalRoot').innerHTML='';}
function openEnrollmentModal(classId) {
  const c=byId('Classes',classId); if(!c)return;
  const enrolled=records('Enrollments').filter(e=>e.classId===classId).map(e=>e.studentId);
  const available=active(records('Students')).filter(s=>!enrolled.includes(s.id));
  showModal('පන්තියට ශිෂ්‍යයෙක් ඇතුළත් කරන්න',`<form id="enrollForm"><div class="field"><label>පන්තිය</label><input readonly value="${esc(c.className)}"></div><div class="field" style="margin-top:13px"><label>ශිෂ්‍යයා තෝරන්න</label><select name="studentId" required>${available.map(s=>`<option value="${esc(s.id)}">${esc(s.name)} — ${esc(s.id)}</option>`).join('')}</select></div>${available.length?'':'<p class="form-error">ලියාපදිංචි කළ හැකි නව ශිෂ්‍යයන් නැත. පළමුව ශිෂ්‍යයෙක් ඇතුළත් කරන්න.</p>'}<div class="modal-foot"><button type="button" class="btn btn-light" data-action="close-modal">අවලංගු</button><button type="submit" class="btn btn-primary" ${available.length?'':'disabled'}>පන්තියට ඇතුළත් කරන්න</button></div></form>`);
  document.getElementById('enrollForm').addEventListener('submit',async e=>{e.preventDefault();const studentId=new FormData(e.target).get('studentId');const record={id:uid('ENR'),studentId,classId,enrolledAt:today(),status:'Active',source:'Class Register'};await saveRecord('Enrollments',record);closeModal();});
}
function openSeminarRegisterModal(seminarId) {
  const s=byId('Seminars',seminarId);if(!s)return;
  const regs=records('SeminarRegistrations').filter(r=>r.seminarId===seminarId).map(r=>r.studentId);
  const available=active(records('Students')).filter(st=>!regs.includes(st.id));
  showModal('සම්මන්ත්‍රණ නව ශිෂ්‍ය ලියාපදිංචිය',`<form id="seminarRegForm"><div class="field"><label>සම්මන්ත්‍රණය</label><input readonly value="${esc(s.title)}"></div><div class="field" style="margin-top:13px"><label>ශිෂ්‍යයා</label><select name="studentId" required>${available.map(st=>`<option value="${esc(st.id)}">${esc(st.name)} — ${esc(st.id)}</option>`).join('')}</select></div><div class="field-grid" style="margin-top:13px"><div class="field"><label>ලියාපදිංචි ගාස්තුව ගෙවා තිබේද?</label><select name="feePaid"><option value="No">නැත</option><option value="Yes">ඔව්</option></select></div><div class="field"><label>ගෙවූ මුදල (රු.)</label><input name="amount" type="number" min="0" step="0.01" value="${esc(s.fee||0)}"></div><div class="field"><label>ගෙවීමේ ක්‍රමය</label><select name="method"><option value="Cash">මුදල්</option><option value="Bank">බැංකු</option><option value="Online">Online Transfer</option></select></div><div class="field"><label>රිසිට්පත් අංකය</label><input name="receiptNo" placeholder="Optional"></div></div>${available.length?'':'<p class="form-error">ලියාපදිංචි කළ හැකි ශිෂ්‍යයන් නැත. පළමුව ශිෂ්‍යයෙක් ඇතුළත් කරන්න.</p>'}<div class="modal-foot"><button type="button" class="btn btn-light" data-action="close-modal">අවලංගු</button><button type="submit" class="btn btn-primary" ${available.length?'':'disabled'}>ලියාපදිංචි කරන්න</button></div></form>`);
  document.getElementById('seminarRegForm').addEventListener('submit',async e=>{e.preventDefault();const f=new FormData(e.target);const studentId=f.get('studentId');let paymentId='';if(f.get('feePaid')==='Yes'){const amount=Number(f.get('amount')||s.fee||0);if(amount<=0){toast('ගෙවූ මුදල ඇතුළත් කරන්න.','error');return;}paymentId=uid('PAY');await saveRecord('Payments',{id:paymentId,studentId,classId:'',seminarId,month:monthNow(),amount,paidAt:today(),method:f.get('method'),receiptNo:f.get('receiptNo'),note:'Seminar registration fee'});}await saveRecord('SeminarRegistrations',{id:uid('SRG'),seminarId,studentId,registeredAt:today(),feePaid:f.get('feePaid'),paymentId,status:'Active'});closeModal();});
}

function openWhatsApp(number, message) {
  let digits=String(number||'').replace(/\D/g,'');
  if(digits.startsWith('0'))digits='94'+digits.slice(1);
  if(!digits || digits.length<10){toast('WhatsApp අංකය ඇතුළත් කර නැත හෝ වැරදියි.','error');return;}
  const url=`https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
  window.open(url,'_blank','noopener');
}
function sendStudentWhatsApp(id) {
  const s=byId('Students',id); if(!s)return;
  const institute=state.data.tables.settings.instituteName||'අපගේ ආයතනය';
  openWhatsApp(s.whatsapp||s.phone,`ආයුබෝවන් ${s.guardian||s.name},\n${institute} වෙතින් ඔබට දැනුම්දීමකි.\nශිෂ්‍යයා: ${s.name}\nලියාපදිංචි අංකය: ${s.id}`);
}
function sendPaymentWhatsApp(id) {
  const p=byId('Payments',id);if(!p)return;
  const s=byId('Students',p.studentId);if(!s)return;
  const institute=state.data.tables.settings.instituteName||'ආයතනය';
  openWhatsApp(s.whatsapp||s.phone,`ආයුබෝවන් ${s.guardian||s.name},\n${institute}\nපන්ති ගාස්තු ගෙවීම සටහන් කරන ලදී.\nශිෂ්‍යයා: ${s.name}\nපන්තිය: ${classLabel(p.classId,p.seminarId)}\nමාසය: ${p.month}\nමුදල: ${money(p.amount)}\nරිසිට්පත් අංකය: ${p.receiptNo||p.id}\nස්තුතියි.`);
}
function printReceipt(id) {
  const p=byId('Payments',id);if(!p)return;
  const s=byId('Students',p.studentId)||{};const c=byId('Classes',p.classId)||{};const seminar=byId('Seminars',p.seminarId)||{};const settings=state.data.tables.settings||{};
  const win=window.open('','_blank','width=700,height=700');if(!win){toast('Print window blocked. Allow pop-ups.','error');return;}
  win.document.write(`<!doctype html><html><head><title>Receipt ${esc(p.receiptNo||p.id)}</title><style>body{font-family:Arial,sans-serif;padding:35px;color:#182033}h1{font-size:22px;margin:0 0 7px}.muted{color:#697386;font-size:12px}.line{border-top:1px solid #ddd;margin:20px 0}.row{display:flex;justify-content:space-between;padding:10px 0;border-bottom:1px solid #eee;font-size:14px}.total{font-size:20px;font-weight:bold;margin-top:20px;text-align:right}.foot{margin-top:45px;color:#7a8496;font-size:11px;text-align:center}@media print{button{display:none}}</style></head><body><h1>${esc(settings.instituteName||'Class Manager')}</h1><div class="muted">${esc(settings.address||'')} · ${esc(settings.phone||'')}</div><div class="line"></div><h2>PAYMENT RECEIPT</h2><div class="muted">Receipt: ${esc(p.receiptNo||p.id)} · Date: ${fmtDate(p.paidAt)}</div><div class="row"><span>Student</span><b>${esc(s.name||'')}</b></div><div class="row"><span>Student ID</span><b>${esc(s.id||'')}</b></div><div class="row"><span>Class / Seminar</span><b>${esc(c.className||seminar.title||'')}</b></div><div class="row"><span>Month</span><b>${esc(p.month||'')}</b></div><div class="row"><span>Payment method</span><b>${esc(p.method||'Cash')}</b></div><div class="total">${money(p.amount)}</div><div class="foot">Thank you for your payment.</div><script>window.onload=()=>window.print();</script></body></html>`);
  win.document.close();
}
function downloadFile(filename,content,mime='application/json') {
  const blob=new Blob([content],{type:mime});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function exportBackup() {
  const backup={app:'Class Management System',version:1,exportedAt:new Date().toISOString(),data:state.data};
  downloadFile(`class-manager-backup-${today()}.json`,JSON.stringify(backup,null,2));
  toast('Backup JSON සූදානම්.','success');
}
function exportPaymentsCsv() {
  const month=document.getElementById('reportMonth')?.value||monthNow();
  const rows=monthPayments(month);
  const header=['Receipt No','Student','Student ID','Class','Month','Paid Date','Amount','Method'];
  const body=rows.map(p=>[p.receiptNo||p.id,nameOf('Students',p.studentId),p.studentId,classLabel(p.classId,p.seminarId),p.month,p.paidAt,p.amount,p.method]);
  const csv=[header,...body].map(row=>row.map(v=>`"${String(v??'').replace(/"/g,'""')}"`).join(',')).join('\r\n');
  downloadFile(`class-fees-${month}.csv`,'\ufeff'+csv,'text/csv;charset=utf-8');
}
async function saveAttendanceBatch(classId,date) {
  const rows=[...document.querySelectorAll('.attendance-row')];
  const recordsToSave=[];
  for(const row of rows){
    const studentId=row.querySelector('[data-student]')?.dataset.student;
    const chosen=row.querySelector('.att-choice.selected');
    if(!chosen){toast('සියලුම ශිෂ්‍යයන් සඳහා Present / Absent / Late තෝරන්න.','error');return;}
    const existing=records('Attendance').find(a=>a.classId===classId&&a.studentId===studentId&&a.date===date);
    recordsToSave.push({id:existing?.id||`ATT-${classId}-${studentId}-${date}`,classId,studentId,date,status:chosen.dataset.status,markedBy:currentUser()?.displayName||'',note:''});
  }
  if(!recordsToSave.length){toast('ශිෂ්‍ය ලැයිස්තුව හිස්ය.','error');return;}
  recordsToSave.forEach(rec=>{
    const arr=state.data.tables.Attendance;const i=arr.findIndex(x=>x.id===rec.id);if(i>=0)arr[i]={...arr[i],...rec};else arr.unshift(rec);
  });
  writeStore(STORE.cache,state.data);
  const job={action:'saveAttendanceBatch',records:recordsToSave,token:state.session?.token};
  if(!navigator.onLine){state.queue.push(job);writeStore(STORE.queue,state.queue);updateSyncBanner();toast('පැමිණීම Offline ලෙස සුරැකිණි.','success');return;}
  try{await postApi(job);await refreshData(true);renderPage();toast('පැමිණීම සාර්ථකව සුරැකිණි.','success');}
  catch(err){state.queue.push(job);writeStore(STORE.queue,state.queue);updateSyncBanner();toast(`Local save කළා. Sync අවශ්‍යයි: ${err.message}`);}
}

function handlePageClick(event) {
  const button=event.target.closest('[data-action],[data-page]');if(!button)return;
  if(button.dataset.page){navigate(button.dataset.page);return;}
  const action=button.dataset.action;const table=button.dataset.table;const id=button.dataset.id;
  switch(action){
    case 'open-student': openRecordModal('Students'); break;
    case 'new': openRecordModal(table); break;
    case 'edit': openRecordModal(table,id); break;
    case 'archive': archiveRecord(table,id); break;
    case 'enroll': openEnrollmentModal(id); break;
    case 'seminar-register': openSeminarRegisterModal(id); break;
    case 'close-modal': closeModal(); break;
    case 'whatsapp-student': sendStudentWhatsApp(id); break;
    case 'payment-whatsapp': sendPaymentWhatsApp(id); break;
    case 'receipt': printReceipt(id); break;
    case 'print-page': window.print(); break;
    case 'export-csv': exportPaymentsCsv(); break;
    case 'export-backup': exportBackup(); break;
    case 'sync-now': syncQueue(); break;
    case 'test-api': testApi(); break;
    case 'apply-report': renderPage(); break;
    case 'load-attendance': {
      const cls=document.getElementById('attendanceClass')?.value||'';const date=document.getElementById('attendanceDate')?.value||today();
      state.selectedAttendance={classId:cls,date};document.getElementById('attendanceRoster').innerHTML=attendanceRosterHtml(cls,date);break;
    }
    case 'att-mark': {
      const row=button.closest('.attendance-row');row.querySelectorAll('.att-choice').forEach(x=>x.classList.remove('selected','present','absent','late'));
      button.classList.add('selected',button.dataset.status);break;
    }
    case 'save-attendance': saveAttendanceBatch(button.dataset.class,button.dataset.date); break;
    case 'print-attendance': window.print();break;
    case 'backdrop': if(event.target===button)closeModal();break;
  }
}
function navigate(page) {
  if(!isAdmin()&&['teachers','subjects','classes','reports','cards','settings'].includes(page))return;
  state.page=page;renderPage();document.getElementById('sidebar').classList.remove('open');window.scrollTo(0,0);
}
async function testApi() {
  const input=document.getElementById('settingsApiUrl'); if(input&&input.value.trim()){state.config.apiUrl=input.value.trim();writeStore(STORE.config,state.config);}
  try{const result=await getApi('ping');toast(result.message||'Connection OK','success');}
  catch(err){toast(err.message,'error');}
}

// Global UI event wiring

document.getElementById('loginForm').addEventListener('submit',async e=>{
  e.preventDefault();const btn=document.getElementById('loginButton');btn.disabled=true;setLoginMessage('Connecting to Google Sheets...');
  try{await login(document.getElementById('loginUsername').value,document.getElementById('loginPassword').value,document.getElementById('loginApiUrl').value);setLoginMessage('');}
  catch(err){setLoginMessage(err.message);}
  finally{btn.disabled=false;}
});
document.getElementById('offlineButton').addEventListener('click',()=>{
  if(!state.session?.user){setLoginMessage('Offline session එකක් නැත. මුලින් Online login වන්න.');return;}
  showApp();toast('Offline Mode: නව දත්ත Internet ලැබුණු පසු Sync වේ.');
});
document.getElementById('logoutButton').addEventListener('click',logout);
document.getElementById('mainNav').addEventListener('click',e=>{const b=e.target.closest('[data-page]');if(b)navigate(b.dataset.page);});
document.getElementById('pageContent').addEventListener('click',handlePageClick);
document.getElementById('modalRoot').addEventListener('click',handlePageClick);
document.getElementById('pageContent').addEventListener('input',e=>{
  if(e.target.id==='studentSearch'||e.target.id==='genericSearch'){
    const q=e.target.value.toLowerCase();document.querySelectorAll('#pageContent tbody tr[data-search]').forEach(row=>row.classList.toggle('hidden',!row.dataset.search.includes(q)));
  }
  if(e.target.id==='feeMonth') filterFees();
});
document.getElementById('pageContent').addEventListener('change',e=>{
  if(e.target.id==='feeMonth')filterFees();
  if(e.target.id==='cardClass')renderPage();
});
function filterFees(){const month=document.getElementById('feeMonth')?.value||'';document.querySelectorAll('#feeRows tr[data-month]').forEach(row=>row.classList.toggle('hidden',!!month&&row.dataset.month!==month));}
document.getElementById('menuToggle').addEventListener('click',()=>document.getElementById('sidebar').classList.toggle('open'));
document.getElementById('pageContent').addEventListener('submit',async e=>{
  if(e.target.id==='settingsForm'){
    e.preventDefault();const fd=new FormData(e.target);const settings=Object.fromEntries(fd.entries());
    const newUrl=document.getElementById('settingsApiUrl').value.trim();if(newUrl) {state.config.apiUrl=newUrl;writeStore(STORE.config,state.config);}
    try{await postApi({action:'saveSettings',token:state.session.token,settings});await refreshData(true);updateChrome();renderPage();toast('ආයතන සැකසුම් සුරැකිණි.','success');}catch(err){toast(err.message,'error');}
  }
  if(e.target.id==='userForm'){
    e.preventDefault();const values=Object.fromEntries(new FormData(e.target).entries());
    try{await postApi({action:'createUser',token:state.session.token,...values});await refreshData(true);renderPage();toast('User ගිණුම සාර්ථකව සාදන ලදී.','success');}catch(err){toast(err.message,'error');}
  }
  if(e.target.id==='passwordForm'){
    e.preventDefault();const values=Object.fromEntries(new FormData(e.target).entries());
    try{await postApi({action:'changePassword',token:state.session.token,...values});e.target.reset();toast('Password වෙනස් කළා.','success');}catch(err){toast(err.message,'error');}
  }
});
window.addEventListener('online',()=>{state.online=true;updateChrome();if(document.getElementById('loginView').classList.contains('hidden')===false)document.getElementById('offlineButton').classList.add('hidden');if(state.session?.token)syncQueue();});
window.addEventListener('offline',()=>{state.online=false;updateChrome();if(state.session?.user&&document.getElementById('loginView').classList.contains('hidden')===false)document.getElementById('offlineButton').classList.remove('hidden');toast('Offline mode: දත්ත device එකේ තාවකාලිකව සුරැකේ.');});
window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();state.installPrompt=event;document.getElementById('installButton').classList.remove('hidden');});
document.getElementById('installButton').addEventListener('click',async()=>{if(!state.installPrompt)return;state.installPrompt.prompt();await state.installPrompt.userChoice;state.installPrompt=null;document.getElementById('installButton').classList.add('hidden');});

// Start screen and service worker
if ('serviceWorker' in navigator) window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(err=>console.warn('Service worker registration failed',err)));
document.getElementById('loginApiUrl').value=apiUrl();
if(state.session?.user&&!navigator.onLine)document.getElementById('offlineButton').classList.remove('hidden');
updateSyncBanner();
