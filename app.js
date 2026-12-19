// ระบบทุเรียนเนื้อ · เวอร์ชัน Firebase (เฟส 1)
import { firebaseConfig, ORG_ID } from './config.js';
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, GoogleAuthProvider, signInWithPopup, updateProfile } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, collection, doc, getDoc, setDoc, addDoc, updateDoc, onSnapshot, query, where, orderBy, limit, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
// เก็บข้อมูลในเครื่องด้วย: สัญญาณหลุดที่แผงก็ยังบันทึกได้ แล้วจะส่งขึ้นเองเมื่อกลับมาออนไลน์
const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
const col = n => collection(db, 'orgs', ORG_ID, n);
const dref = (n, id) => doc(db, 'orgs', ORG_ID, n, id);

/* ---------- สิทธิ์ ---------- */
const PERMS = {
  'report.all': 'ดูภาพรวม/รายงาน', 'lot.view': 'ดูล็อตรับซื้อ', 'lot.create': 'บันทึก/ยกเลิกล็อตรับซื้อ', 'cost.view': 'เห็นราคาต้นทุน/กำไร',
  'dist.create': 'กระจายของไปจุดขาย', 'receive.confirm': 'ยืนยันรับของ/ชั่งซ้ำ', 'closing.submit': 'ส่งปิดยอดรายวัน', 'closing.approve': 'อนุมัติ/ตีกลับปิดยอด',
  'budget.manage': 'ตั้งงบ/ให้เงินทดรอง', 'expense.record': 'บันทึกค่าใช้จ่าย', 'member.manage': 'จัดการทีม/จุดขาย/สิทธิ์'
};
// ค่าเริ่มต้น เขียนลง Firestore ตอนตั้งค่าครั้งแรก หลังจากนั้นแอปอ่านบทบาทจาก Firestore
const DEFAULT_ROLES = {
  admin: { name: 'ผู้บริหาร', scope: 'all', perms: Object.keys(PERMS) },
  regional: { name: 'หัวหน้าเขต', scope: 'province', perms: ['report.all', 'receive.confirm', 'closing.approve', 'expense.record'] },
  staff: { name: 'ลูกน้อง', scope: 'own', perms: ['receive.confirm', 'closing.submit', 'expense.record'] }
};
const SCOPE = { all: 'ทุกจุด', province: 'เฉพาะจังหวัดที่ดูแล', own: 'เฉพาะจุดตัวเอง' };
const VIEWS = [
  ['dash', 'ภาพรวม', 'report.all'], ['lots', 'รับซื้อ', 'lot.view'], ['dist', 'กระจายของ', 'dist.create'], ['recv', 'รับของ', 'receive.confirm'], ['sell', 'ขายหน้าร้าน', 'closing.submit'],
  ['close', 'ปิดยอดรายวัน', 'closing.submit'], ['approve', 'อนุมัติปิดยอด', 'closing.approve'], ['exp', 'งบ/ค่าใช้จ่าย', 'expense.record'], ['team', 'ทีมและสิทธิ์', 'member.manage']
];
const CATS = ['ค่ารถขนส่ง', 'น้ำมัน', 'กล่อง/ถุง', 'น้ำแข็ง', 'ค่าเช่าที่', 'ค่าแรง', 'อื่น ๆ'];

/* ---------- สถานะ ---------- */
const S = { org: null, roles: {}, points: [], members: [], lots: [], dists: [], closings: [], budgets: [], expenses: [], advances: [], log: [], sales: [], capital: [] };
let sellPt = null, sellDay = null, saleKeep = null, focusUntil = 0;
let user = null, mem = null, phase = 'loading', view = null, editId = null, stale = false, authMode = 'in', authErr = '';
let unsubs = [], dataUnsubs = [], dataKey = '';

/* ---------- เครื่องมือ ---------- */
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits: 0 });
const f1 = n => Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits: 1 });
const pct = n => isFinite(n) && n > 0 ? (n * 100).toLocaleString('th-TH', { maximumFractionDigits: 1 }) + '%' : '–';
const sum = (a, f) => a.reduce((s, x) => s + (+f(x) || 0), 0);
const num = v => +v || 0;
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const tstr = t => { const d = t?.toDate?.(); return d ? d.toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }) : 'กำลังส่ง…'; };
const code = (p, date) => p + date.slice(2).replace(/-/g, '') + '-' + Math.random().toString(36).slice(2, 4).toUpperCase();
const toast = m => { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), 2600); };
const fail = e => { console.error(e); toast(e.code === 'permission-denied' ? 'ไม่มีสิทธิ์ทำรายการนี้' : 'บันทึกไม่สำเร็จ: ' + (e.code || e.message)); };
// แสดงผลทันที (ระบบออฟไลน์ของ Firestore) ถ้าเซิร์ฟเวอร์ปฏิเสธจะแจ้งเตือนภายหลัง
const run = (p, ok) => { if (ok) toast(ok); return p.catch(fail); };
const audit = a => addDoc(col('log'), { who: user.uid, a, at: serverTimestamp() }).catch(() => {});

const role = () => S.roles[mem?.role] || { perms: [], scope: 'own', name: '' };
const can = p => !!mem?.active && role().perms.includes(p);
const myPoints = () => { const sc = role().scope; return S.points.filter(p => sc === 'all' || (sc === 'province' && mem.provs.includes(p.prov)) || (sc === 'own' && mem.points.includes(p.id))); };
const inScope = pid => myPoints().some(p => p.id === pid);
const mName = id => S.members.find(m => m.id === id)?.name || '–';
const pName = id => S.points.find(p => p.id === id)?.name || 'ส่วนกลาง';
const pProv = id => S.points.find(p => p.id === id)?.prov ?? null;
const lot = id => S.lots.find(l => l.id === id);
/* เกรด: ล็อตหนึ่ง (ซื้อเจ้าเดียว) มีได้หลายเกรด แต่ละเกรดมีน้ำหนัก+ราคาของตัวเอง */
const G0 = 'ทั่วไป';
const GRADES = ['ตกไซส์', 'โบ้', 'เกรดรวม'];
const itemsOf = l => l?.items?.length ? l.items : (l ? [{ g: G0, kg: l.kg, price: l.price }] : []);
const lotKg = l => sum(itemsOf(l), i => i.kg);
const lotAmt = l => sum(itemsOf(l), i => i.kg * i.price);
const gOf = x => x.grade || G0;
const priceOf = (id, g) => itemsOf(lot(id)).find(i => i.g === g)?.price || 0;
const sentOf = (id, g) => sum(S.dists.filter(d => d.lot === id && (g == null || gOf(d) === g)), d => d.sent);
const allGrades = () => [...new Set([...GRADES, ...S.lots.flatMap(l => itemsOf(l).map(i => i.g))])].filter(g => g !== G0);
const gRow = (it = {}) => `<div class="form grow"><label>เกรด<input name="g" list="grades" required value="${esc(it.g || '')}" placeholder="เช่น ตกไซส์"></label><label>น้ำหนัก (กก.)<input name="gkg" type="number" step="0.1" min="0" required inputmode="decimal"></label><label>ราคา/กก.<input name="gprice" type="number" step="0.5" min="0" required inputmode="decimal"></label><button type="button" class="sm" data-act="delRow" aria-label="ลบเกรดนี้">ลบ</button></div>`;

/* ---------- คำนวณ ---------- */
const liveC = () => S.closings.filter(c => c.st !== 'rejected');
const yieldLot = (id, g) => { const c = liveC().filter(x => x.lot === id && (g == null || gOf(x) === g)), o = sum(c, x => x.opened); return o ? sum(c, x => x.flesh) / o : 0; };
const fleshCost = (id, g) => { const p = priceOf(id, g), y = yieldLot(id, g); return p && y ? p / y : 0; };
const expect = c => c.sold * c.price;
const diff = c => (num(c.cash) + num(c.tr)) - expect(c);
function ptStats(pid) {
  const cs = liveC().filter(c => c.pt === pid), ds = S.dists.filter(d => d.pt === pid && d.st === 'received');
  const rev = sum(cs, expect), cogs = sum(cs, c => c.sold * fleshCost(c.lot, gOf(c))), exp = sum(S.expenses.filter(e => e.pt === pid), e => e.amt);
  const recv = sum(ds, d => d.recv), opened = sum(cs, c => c.opened);
  return { rev, cogs, exp, profit: rev - cogs - exp, recv, opened, stock: recv - opened, flesh: sum(cs, c => c.flesh), sold: sum(cs, c => c.sold), y: opened ? sum(cs, c => c.flesh) / opened : 0 };
}
function alerts(pts) {
  const ids = pts.map(p => p.id), out = [];
  S.dists.filter(d => d.st === 'received' && ids.includes(d.pt) && d.recv < d.sent * .97).forEach(d => out.push(`น้ำหนักหายระหว่างขนส่ง ${f1(d.sent - d.recv)} กก. (${esc(d.lotCode)} ${esc(gOf(d))} → ${esc(pName(d.pt))})`));
  liveC().filter(c => ids.includes(c.pt) && diff(c) < -1).forEach(c => out.push(`เงินขาด ${fmt(-diff(c))} บาท · ${esc(pName(c.pt))} วันที่ ${esc(c.date)}`));
  if (can('budget.manage')) S.budgets.forEach(b => { const u = sum(S.expenses.filter(e => e.bud === b.id), e => e.amt); if (u > b.amt) out.push(`ใช้งบเกิน ${fmt(u - b.amt)} บาท · ${esc(b.name)}`); });
  return out;
}

/* ---------- เชื่อมข้อมูล ---------- */
const snap = (q, key, sort) => onSnapshot(q, s => { S[key] = s.docs.map(d => ({ id: d.id, ...d.data() })); if (sort) S[key].sort(sort); schedule(); }, e => console.warn(key, e.code));
const byAt = (a, b) => (a.at?.seconds ?? 9e12) - (b.at?.seconds ?? 9e12);
const stopAll = a => { a.forEach(u => u()); a.length = 0; };

onAuthStateChanged(auth, async u => {
  stopAll(unsubs); stopAll(dataUnsubs); dataKey = ''; user = u; mem = null;
  if (!u) { phase = 'login'; return render(); }
  phase = 'loading'; render();
  try {
    const o = await getDoc(doc(db, 'orgs', ORG_ID));
    if (!o.exists()) { phase = 'setup'; return render(); }
    S.org = o.data();
  } catch (e) { phase = 'error'; authErr = e.code || e.message; return render(); }
  unsubs.push(onSnapshot(dref('members', u.uid), async s => {
    if (!s.exists()) {
      await setDoc(dref('members', u.uid), { name: u.displayName || u.email, email: u.email || '', role: 'pending', active: false, points: [], provs: [], createdAt: serverTimestamp() }).catch(fail);
      return;
    }
    mem = { id: s.id, ...s.data() };
    phase = mem.active ? 'app' : 'wait';
    if (mem.active) startCore(); else render();
  }, e => { phase = 'error'; authErr = e.code; render(); }));
});

let coreOn = false;
function startCore() {
  if (!coreOn) {
    coreOn = true;
    unsubs.push(onSnapshot(col('roles'), s => { S.roles = Object.fromEntries(s.docs.map(d => [d.id, d.data()])); startData(); schedule(); }));
    unsubs.push(snap(col('points'), 'points', (a, b) => a.name.localeCompare(b.name, 'th')));
    unsubs.push(snap(col('members'), 'members', (a, b) => (a.role === 'pending' ? -1 : 0) - (b.role === 'pending' ? -1 : 0)));
    unsubs.push(snap(col('budgets'), 'budgets', byAt));
    unsubs.push(() => { coreOn = false; });
  }
  startData(); schedule();
}
// คำค้นต้องตรงกับกฎสิทธิ์: ลูกน้องดึงเฉพาะจุดตัวเอง หัวหน้าเขตดึงเฉพาะจังหวัดตัวเอง
function startData() {
  if (!mem?.active || !S.roles[mem.role]) return;
  const sc = role().scope, key = [mem.role, sc, mem.points.join(','), mem.provs.join(','), role().perms.join(',')].join('|');
  if (key === dataKey) return;
  stopAll(dataUnsubs); dataKey = key;
  ['lots', 'dists', 'closings', 'expenses', 'advances', 'log', 'sales', 'capital'].forEach(k => S[k] = []);
  const scoped = n => {
    if (sc === 'all') return col(n);
    if (sc === 'own' && mem.points.length) return query(col(n), where('pt', 'in', mem.points.slice(0, 30)));
    if (sc === 'province' && mem.provs.length) return query(col(n), where('prov', 'in', mem.provs.slice(0, 30)));
    return null;
  };
  const add = (q, k, s) => q && dataUnsubs.push(snap(q, k, s));
  if (can('lot.view')) add(col('lots'), 'lots', (a, b) => a.date.localeCompare(b.date) || byAt(a, b));
  add(can('dist.create') ? col('dists') : scoped('dists'), 'dists', byAt); // คนกระจายของต้องเห็นทุกการส่ง จะได้คิดน้ำหนักคงเหลือถูก
  add(scoped('closings'), 'closings', (a, b) => a.date.localeCompare(b.date) || byAt(a, b));
  add(scoped('sales'), 'sales', byAt);
  if (can('cost.view')) add(col('capital'), 'capital', byAt);
  add(scoped('expenses'), 'expenses', (a, b) => a.date.localeCompare(b.date) || byAt(a, b));
  add(can('budget.manage') && sc === 'all' ? col('advances') : scoped('advances'), 'advances', byAt);
  if (can('member.manage')) add(query(col('log'), orderBy('at', 'desc'), limit(100)), 'log');
}

/* ---------- วาดหน้าจอ ---------- */
// ไม่วาดทับฟอร์มที่กำลังกรอก: ถ้ามีข้อมูลใหม่ระหว่างกรอก จะขึ้นปุ่ม "ข้อมูลใหม่"
function schedule() {
  const busy = [...document.querySelectorAll('#main form')].some(f => f.dataset.dirty);
  if (busy) { stale = true; $('#fresh')?.classList.add('on'); return; }
  clearTimeout(schedule._t); schedule._t = setTimeout(render, 30);
}
function chrome() {
  const vs = VIEWS.filter(v => can(v[2]));
  $('#who').innerHTML = user ? `<button class="sm" id="fresh" data-act="refresh">ข้อมูลใหม่ · กดดู</button>${mem ? `<span>${esc(mem.name)}</span>` : ''}${role().name ? `<span class="chip">${esc(role().name)}</span>` : ''}<button class="sm" data-act="logout">ออกจากระบบ</button>` : '';
  $('#nav').hidden = phase !== 'app';
  if (phase === 'app' && !vs.some(v => v[0] === view)) view = vs[0]?.[0];
  $('#tabs').innerHTML = vs.map(v => `<button data-view="${v[0]}" aria-current="${v[0] === view}">${v[1]}</button>`).join('');
}
function render() {
  stale = false; chrome();
  const m = $('#main');
  if (phase === 'loading') m.innerHTML = '<p class="mut">กำลังโหลด…</p>';
  else if (phase === 'login') m.innerHTML = loginView();
  else if (phase === 'setup') m.innerHTML = setupView();
  else if (phase === 'wait') m.innerHTML = `<section class="login"><h1>รอผู้บริหารอนุมัติ</h1><p>บัญชี <b>${esc(user.email)}</b> สมัครแล้ว แจ้งผู้บริหารให้กำหนดบทบาทและจุดขายให้คุณในเมนู "ทีมและสิทธิ์" หน้านี้จะเปิดให้อัตโนมัติเมื่ออนุมัติแล้ว</p></section>`;
  else if (phase === 'error') m.innerHTML = `<section class="login"><h1>เชื่อมต่อไม่ได้</h1><p class="err">${esc(authErr)}</p><p class="mut">ตรวจค่าใน config.js และกฎใน Firestore ตามคู่มือ</p></section>`;
  else if (!S.roles[mem.role]) m.innerHTML = '<p class="mut">กำลังโหลดสิทธิ์…</p>';
  else m.innerHTML = R[view] ? R[view]() : '<div class="card"><p>บัญชีนี้ยังไม่มีเมนูที่ใช้ได้ แจ้งผู้บริหารให้กำหนดสิทธิ์</p></div>';
  if (view === 'sell' && Date.now() < focusUntil) $('#fSale')?.elements.kg.focus();
}
function loginView() {
  const up = authMode === 'up';
  return `<section class="login"><h1>${up ? 'สมัครใช้งาน' : 'เข้าสู่ระบบ'}</h1>
  <form class="card inp" id="fAuth">${up ? '<label>ชื่อที่ให้ทีมเห็น<input name="name" required autocomplete="name"></label>' : ''}
  <label>อีเมล<input name="email" type="email" required autocomplete="email"></label>
  <label>รหัสผ่าน (อย่างน้อย 6 ตัว)<input name="pw" type="password" minlength="6" required autocomplete="${up ? 'new-password' : 'current-password'}"></label>
  <p class="err">${esc(authErr)}</p>
  <button class="pri">${up ? 'สมัคร' : 'เข้าสู่ระบบ'}</button>
  <button type="button" data-act="google">ใช้บัญชี Google</button>
  <button type="button" data-act="mode">${up ? 'มีบัญชีแล้ว · เข้าสู่ระบบ' : 'ยังไม่มีบัญชี · สมัคร'}</button></form>
  <p class="mut">พนักงานใหม่: สมัครแล้วรอผู้บริหารอนุมัติ</p></section>`;
}
const setupView = () => `<section class="login"><h1>ตั้งค่าครั้งแรก</h1><p>ยังไม่มีข้อมูลธุรกิจในระบบ คนที่กดปุ่มนี้จะเป็น<b>เจ้าของและผู้บริหารคนแรก</b> ทำครั้งเดียวเท่านั้น</p>
  <form class="card inp" id="fSetup"><label>ชื่อธุรกิจ<input name="name" required placeholder="เช่น ทุเรียนเนื้อ นคร–ยะลา"></label><label>ชื่อของคุณ<input name="me" required value="${esc(user.displayName || '')}"></label><button class="pri">สร้างระบบ</button></form></section>`;

const opt = (arr, sel) => arr.map(([v, t]) => `<option value="${esc(v)}"${v === sel ? ' selected' : ''}>${esc(t)}</option>`).join('');
const stTag = s => ({ pending: '<span class="tag p">รออนุมัติ</span>', approved: '<span class="tag a">อนุมัติแล้ว</span>', rejected: '<span class="tag r">ตีกลับ</span>', sent: '<span class="tag p">กำลังส่ง</span>', received: '<span class="tag a">รับแล้ว</span>', cancel: '<span class="tag r">ยกเลิก</span>' }[s] || '');
const roleOpts = sel => opt(Object.entries(S.roles).map(([k, r]) => [k, r.name]), sel);

/* ทุน: ทุนที่ลง + เงินขายที่รับเข้า − ค่าซื้อทุเรียน − ค่าใช้จ่าย = เงินหมุนเวียนคงเหลือ */
function capCard(withForm) {
  const cap = sum(S.capital, x => x.amt), buy = sum(S.lots.filter(l => l.st !== 'cancel'), lotAmt), exp = sum(S.expenses, e => e.amt);
  const inn = sum(liveC(), c => num(c.cash) + num(c.tr)), bal = cap + inn - buy - exp;
  const admins = S.members.filter(m => m.role === 'admin');
  const per = admins.map(m => ({ m, amt: sum(S.capital.filter(x => x.who === m.id), x => x.amt) })), mx = Math.max(1, ...per.map(x => Math.abs(x.amt)));
  return `<div class="card"><h3>ทุนและเงินหมุนเวียน</h3><div class="kpis">
    <div class="kpi"><span>ทุนทั้งหมด</span><b>${fmt(cap)}</b><em>บาท · ${S.capital.length} รายการ</em></div>
    <div class="kpi"><span>ใช้ไป</span><b>${fmt(buy + exp)}</b><em>ซื้อ ${fmt(buy)} · ค่าใช้จ่าย ${fmt(exp)}</em></div>
    <div class="kpi"><span>รับเงินขาย</span><b>${fmt(inn)}</b><em>จากปิดยอดที่ส่งแล้ว</em></div>
    <div class="kpi"><span>เงินคงเหลือ</span><b class="${bal < 0 ? 'bad' : 'ok'}">${fmt(bal)}</b><em>${cap ? 'ทุน ' + pct(bal / cap) : 'ยังไม่ได้ลงทุน'}</em></div></div>
    <h3>ทุนแยกตามหุ้นส่วน</h3>${per.map(x => `<div class="brow"><span>${esc(x.m.name)}<br><span class="mut">${cap ? pct(x.amt / cap) + ' ของทุน' : '–'}</span></span><div class="bar"><i style="width:${Math.abs(x.amt) / mx * 100}%"></i></div><b>${fmt(x.amt)}</b></div>`).join('')}
    ${withForm ? `<form class="form" id="fCap"><label>หุ้นส่วน<select name="who">${opt(admins.map(m => [m.id, m.name]), user.uid)}</select></label>
      <label>รายการ<select name="kind">${opt([['in', 'ลงทุนเพิ่ม'], ['out', 'ถอนทุน']])}</select></label>
      <label>จำนวน (บาท)<input name="amt" type="number" min="0" required inputmode="decimal"></label>
      <label>วันที่<input name="date" type="date" value="${today()}" required></label>
      <label>หมายเหตุ<input name="note"></label><button class="pri">บันทึกทุน</button></form>
      <table class="stack"><thead><tr><th>วันที่</th><th>หุ้นส่วน</th><th>หมายเหตุ</th><th class="n">บาท</th></tr></thead><tbody>
      ${S.capital.slice().reverse().map(x => `<tr><td>${esc(x.date)}</td><td>${esc(mName(x.who))}</td><td>${esc(x.note || '')}</td><td class="n ${x.amt < 0 ? 'bad' : ''}">${fmt(x.amt)}</td></tr>`).join('')}</tbody></table>` : ''}</div>`;
}
/* ตารางสิทธิ์: เจ้าของระบบติ๊กแก้ได้ (ผู้บริหารแก้ไม่ได้ กันล็อกตัวเองออก) */
const isOwner = () => S.org?.owner === user?.uid;
function roleCard() {
  const own = isOwner(), ids = Object.keys(S.roles).sort((a, b) => (a === 'admin' ? -1 : b === 'admin' ? 1 : 0)), lock = id => !own || id === 'admin';
  return `<div class="card"><h3>ตารางสิทธิ์</h3>
    <p class="mut">${own ? 'ติ๊กเลือกสิทธิ์แล้วกด "บันทึก" ใต้บทบาทนั้น · มีผลทันทีกับทุกคนในบทบาท · บทบาทผู้บริหารล็อกไว้ไม่ให้แก้' : 'เฉพาะเจ้าของระบบแก้สิทธิ์ได้'}</p>
    <div class="scroll"><table><thead><tr><th>สิทธิ์</th>${ids.map(id => `<th class="n">${esc(S.roles[id].name)}<br><code class="mut">${esc(id)}</code></th>`).join('')}</tr></thead><tbody>
    ${Object.entries(PERMS).map(([k, t]) => `<tr><td>${esc(t)}<br><code class="mut">${k}</code></td>${ids.map(id => `<td class="n"><input type="checkbox" style="width:22px;min-height:22px" data-rp="${esc(id)}" value="${k}" aria-label="${esc(S.roles[id].name)}: ${esc(t)}"${S.roles[id].perms.includes(k) ? ' checked' : ''}${lock(id) ? ' disabled' : ''}></td>`).join('')}</tr>`).join('')}
    <tr><td><b>ขอบเขตข้อมูล</b></td>${ids.map(id => `<td class="n">${lock(id) ? esc(SCOPE[S.roles[id].scope]) : `<select data-rs="${esc(id)}" aria-label="ขอบเขต ${esc(S.roles[id].name)}">${opt(Object.entries(SCOPE), S.roles[id].scope)}</select>`}</td>`).join('')}</tr>
    ${own ? `<tr><td></td>${ids.map(id => `<td class="n">${lock(id) ? '' : `<button class="sm pri" data-act="saveRole" data-id="${esc(id)}">บันทึก</button>`}</td>`).join('')}</tr>` : ''}
    </tbody></table></div>
    ${own ? `<form class="form" id="fRole"><label>เพิ่มบทบาทใหม่ · ชื่อ<input name="name" required placeholder="เช่น ฝ่ายจัดซื้อ"></label>
      <label>รหัส (อังกฤษตัวเล็ก)<input name="id" required pattern="[a-z][a-z0-9_]{1,20}" placeholder="เช่น buyer"></label>
      <label>ขอบเขต<select name="scope">${opt(Object.entries(SCOPE), 'own')}</select></label>
      <label>เริ่มจากสิทธิ์ของ<select name="base"><option value="">ไม่มี (ว่าง)</option>${opt(ids.map(id => [id, S.roles[id].name]))}</select></label>
      <button>เพิ่มบทบาท</button></form>` : ''}
    <p class="sample">ลูกน้องควรมี "ยืนยันรับของ", "ส่งปิดยอด" และ "บันทึกค่าใช้จ่าย" · หน้ากระจายของต้องมี "ดูล็อตรับซื้อ" ด้วย ซึ่งจะเห็นราคาซื้อ</p></div>`;
}
const R = {
  dash() {
    const pts = myPoints(), st = pts.map(p => ({ p, ...ptStats(p.id) })), cv = can('cost.view');
    const rev = sum(st, s => s.rev), cogs = sum(st, s => s.cogs);
    const central = role().scope === 'all' ? sum(S.expenses.filter(e => !e.pt), e => e.amt) : 0;
    const exp = sum(st, s => s.exp) + central, profit = rev - cogs - exp;
    const op = sum(st, s => s.opened), fl = sum(st, s => s.flesh), max = Math.max(1, ...st.map(s => s.rev)), al = alerts(pts);
    const src = ['สวน', 'แผง'].map(s => { const ls = S.lots.filter(l => l.src === s && l.st !== 'cancel'), cs = liveC().filter(c => ls.some(l => l.id === c.lot)), o = sum(cs, c => c.opened), f = sum(cs, c => c.flesh), y = o ? f / o : 0, pr = ls.length ? sum(ls, lotAmt) / sum(ls, lotKg) : 0; return { s, y, pr, fc: y ? pr / y : 0 }; });
    const fcMax = Math.max(1, ...src.map(x => x.fc));
    let buyCard = '';
    if (cv) {
      const buy = S.lots.filter(l => l.st !== 'cancel'), bAmt = sum(buy, lotAmt), bKg = sum(buy, lotKg), sent = sum(S.dists.filter(d => buy.some(l => l.id === d.lot)), d => d.sent);
      const bySrc = ['สวน', 'แผง'].map(s => { const x = buy.filter(l => l.src === s); return { t: 'ซื้อจาก' + s, kg: sum(x, lotKg), amt: sum(x, lotAmt), n: x.length }; });
      const byPay = S.members.filter(m => m.role === 'admin').map(m => { const x = buy.filter(l => l.paid === m.id); return { t: m.name, kg: sum(x, lotKg), amt: sum(x, lotAmt), n: x.length }; });
      const gm = new Map(); buy.forEach(l => itemsOf(l).forEach(i => { const o = gm.get(i.g) || { t: i.g, kg: 0, amt: 0, n: 0 }; o.kg += i.kg; o.amt += i.kg * i.price; o.n++; gm.set(i.g, o); }));
      const byGrade = [...gm.values()].sort((a, b) => b.amt - a.amt);
      const mx = Math.max(1, ...bySrc.map(x => x.amt), ...byPay.map(x => x.amt), ...byGrade.map(x => x.amt));
      const rows = a => a.map(x => `<div class="brow"><span>${esc(x.t)}<br><span class="mut">${x.n} ล็อต · ${f1(x.kg)} กก.</span></span><div class="bar"><i style="width:${x.amt / mx * 100}%"></i></div><b>${fmt(x.amt)}</b></div>`).join('');
      buyCard = `<div class="card"><h3>ยอดซื้อ</h3><div class="kpis">
        <div class="kpi"><span>ยอดซื้อรวม</span><b>${fmt(bAmt)}</b><em>บาท · ${buy.length} ล็อต</em></div>
        <div class="kpi"><span>น้ำหนักซื้อรวม</span><b>${f1(bKg)}</b><em>กก. ทั้งลูก</em></div>
        <div class="kpi"><span>ราคาซื้อเฉลี่ย</span><b>${bKg ? f1(bAmt / bKg) : '–'}</b><em>บาท/กก.</em></div>
        <div class="kpi"><span>ยังไม่กระจาย</span><b>${f1(bKg - sent)}</b><em>กก. · กระจายแล้ว ${f1(sent)}</em></div></div>
        <h3>แยกตามเกรด</h3>${rows(byGrade.map(x => ({ ...x, t: x.t + ' · เฉลี่ย ' + f1(x.kg ? x.amt / x.kg : 0) + ' บ./กก.' })))}<h3>แยกตามแหล่งซื้อ</h3>${rows(bySrc)}<h3>แยกตามคนจ่ายเงิน</h3>${rows(byPay)}</div>`;
      const gs = [...gm.keys()].map(g => { const cs = liveC().filter(c => gOf(c) === g && buy.some(l => l.id === c.lot)), o = sum(cs, c => c.opened), y = o ? sum(cs, c => c.flesh) / o : 0, x = gm.get(g), pr = x.kg ? x.amt / x.kg : 0; return { g, y, pr, fc: y ? pr / y : 0 }; });
      const gMax = Math.max(1, ...gs.map(x => x.fc));
      buyCard += `<div class="card"><h3>แยกตามเกรด: ต้นทุนต่อกิโลเนื้อ</h3><p class="mut">ราคาซื้อเฉลี่ยของเกรด ÷ % เนื้อที่แกะได้จริง · ยิ่งสั้นยิ่งคุ้ม</p>
        ${gs.map(x => `<div class="brow"><span>${esc(x.g)}<br><span class="mut">${f1(x.pr)} บ./กก. · เนื้อ ${pct(x.y)}</span></span><div class="bar"><i style="width:${x.fc / gMax * 100}%"></i></div><b>${x.fc ? fmt(x.fc) + ' บ.' : 'ยังไม่แกะ'}</b></div>`).join('') || '<p class="mut">ยังไม่มีข้อมูล</p>'}</div>`;
    }
    return `<section style="display:grid;gap:6px"><h2>${cv ? (profit >= 0 ? 'กำไร ' : 'ขาดทุน ') + fmt(Math.abs(profit)) + ' บาท' : 'ขายได้ ' + fmt(rev) + ' บาท'} จาก ${pts.length} จุดขาย</h2><p class="mut">${role().scope === 'all' ? 'รวมค่าใช้จ่ายส่วนกลางแล้ว' : 'เฉพาะจุดในเขตที่คุณดูแล'}${cv ? ' · ต้นทุนคิดตามเนื้อที่ขายได้จริง' : ''}</p></section>
    <div class="kpis">
      <div class="kpi"><span>ยอดขาย</span><b>${fmt(rev)}</b><em>บาท · ${f1(sum(st, s => s.sold))} กก.เนื้อ</em></div>
      <div class="kpi"><span>% เนื้อเฉลี่ย</span><b>${pct(op ? fl / op : 0)}</b><em>แกะ ${fmt(op)} กก. ได้ ${f1(fl)} กก.</em></div>
      ${cv ? `<div class="kpi"><span>ต้นทุนทุเรียน (ตามเนื้อที่ขาย)</span><b>${fmt(cogs)}</b><em>บาท</em></div>` : ''}
      <div class="kpi"><span>ค่าใช้จ่าย</span><b>${fmt(exp)}</b><em>บาท</em></div></div>
    ${cv ? capCard(false) : ''}
    ${buyCard}
    ${al.length ? `<div class="card"><h3>ต้องดู</h3>${al.map(a => `<div class="alert">${a}</div>`).join('')}</div>` : ''}
    <div class="card"><h3>ยอดขายแยกจุด</h3>
      ${st.map(s => `<div class="brow"><span>${esc(s.p.name)}<br><span class="mut">${esc(s.p.prov)}</span></span><div class="bar"><i style="width:${s.rev / max * 100}%"></i></div><span style="text-align:end">${fmt(s.rev)}${cv ? `<br><span class="${s.profit >= 0 ? 'ok' : 'bad'}" style="font-size:13px">กำไร ${fmt(s.profit)}</span>` : ''}</span></div>`).join('') || '<p class="mut">ยังไม่มีจุดขาย</p>'}
      <div class="scroll"><table><thead><tr><th>จุด</th><th class="n">รับของ (กก.)</th><th class="n">คงเหลือทั้งลูก</th><th class="n">% เนื้อ</th><th class="n">ค่าใช้จ่ายจุด</th></tr></thead><tbody>
      ${st.map(s => `<tr><td>${esc(s.p.name)}</td><td class="n">${f1(s.recv)}</td><td class="n">${f1(s.stock)}</td><td class="n">${pct(s.y)}</td><td class="n">${fmt(s.exp)}</td></tr>`).join('')}</tbody></table></div></div>
    ${cv ? `<div class="card"><h3>สวนกับแผง: ต้นทุนต่อกิโลเนื้อ</h3><p class="mut">ยิ่งสั้นยิ่งคุ้ม · ราคาซื้อต่อกิโล ÷ % เนื้อ</p>
      ${src.map(x => `<div class="brow"><span>ซื้อจาก${x.s}<br><span class="mut">${fmt(x.pr)} บ./กก. · เนื้อ ${pct(x.y)}</span></span><div class="bar"><i style="width:${x.fc / fcMax * 100}%"></i></div><b>${x.fc ? fmt(x.fc) + ' บ.' : '–'}</b></div>`).join('')}</div>` : ''}`;
  },
  lots() {
    return `<section><h2>ล็อตรับซื้อ</h2><p class="mut">ซื้อเป็นกิโล · ระบบคำนวณยอดเงิน % เนื้อ และต้นทุนต่อกิโลเนื้อให้</p></section>
    ${can('lot.create') ? `<form class="card" id="fLot"><h3>บันทึกล็อตใหม่</h3><div class="form">
      <label>วันที่<input type="date" name="date" value="${today()}" required></label>
      <label>ซื้อจาก<select name="src">${opt([['สวน', 'สวน'], ['แผง', 'แผง']])}</select></label>
      <label>ชื่อสวน/แผง<input name="name" required placeholder="เช่น สวนลุงเดช ฉวาง"></label>
      <label>คนจ่ายเงิน<select name="paid">${opt(S.members.filter(m => m.role === 'admin').map(m => [m.id, m.name]), user.uid)}</select></label></div>
      <h3>เกรดที่ซื้อ</h3><div id="gRows" style="display:grid;gap:10px">${gRow({ g: 'ตกไซส์' })}${gRow({ g: 'โบ้' })}</div>
      <datalist id="grades">${allGrades().map(g => `<option value="${esc(g)}">`).join('')}</datalist>
      <div class="row"><button type="button" data-act="addRow">+ เพิ่มเกรด</button></div>
      <p id="lotSum" class="mut">กรอกน้ำหนักและราคาแต่ละเกรด ระบบจะรวมยอดให้</p>
      <div class="row"><button class="pri">บันทึกล็อต</button></div></form>` : ''}
    <div class="card"><table class="stack"><thead><tr><th>ล็อต</th><th>เกรด</th><th class="n">กก.</th><th class="n">บ./กก.</th><th class="n">ยอดเงิน</th><th class="n">กระจายแล้ว</th><th class="n">% เนื้อ</th><th class="n">ต้นทุน/กก.เนื้อ</th><th></th></tr></thead><tbody>
    ${S.lots.slice().reverse().map(l => { const sent = sentOf(l.id), its = itemsOf(l); return `<tr><td colspan="9" style="background:var(--bg)"><b>${esc(l.code)}</b> · ${esc(l.date)} · ${esc(l.src)} · ${esc(l.name)} <span class="mut">· จ่ายโดย ${esc(mName(l.paid))} · รวม ${f1(lotKg(l))} กก. ${fmt(lotAmt(l))} บาท</span> ${l.st === 'cancel' ? stTag('cancel') : (can('lot.create') && !sent ? `<button class="sm" data-act="cancelLot" data-id="${esc(l.id)}">ยกเลิก</button>` : '')}</td></tr>` + its.map(i => `<tr><td class="mut">${esc(l.code)}</td><td><b>${esc(i.g)}</b></td><td class="n">${f1(i.kg)}</td><td class="n">${f1(i.price)}</td><td class="n">${fmt(i.kg * i.price)}</td><td class="n">${f1(sentOf(l.id, i.g))}</td><td class="n">${pct(yieldLot(l.id, i.g))}</td><td class="n">${fleshCost(l.id, i.g) ? fmt(fleshCost(l.id, i.g)) : '–'}</td><td></td></tr>`).join(''); }).join('')}
    </tbody></table>${S.lots.length ? '' : '<p class="mut">ยังไม่มีล็อต</p>'}<p class="sample">ยกเลิกได้เฉพาะล็อตที่ยังไม่กระจาย · ไม่ลบจริง ประวัติยังอยู่</p></div>`;
  },
  dist() {
    const ls = S.lots.filter(l => l.st !== 'cancel').flatMap(l => itemsOf(l).map(i => ({ l, g: i.g, left: i.kg - sentOf(l.id, i.g) }))).filter(x => x.left > 0.001);
    return `<section><h2>กระจายของไปจุดขาย</h2><p class="mut">ส่งเป็นน้ำหนักทั้งลูก · ปลายทางต้องชั่งซ้ำและยืนยัน</p></section>
    <form class="card" id="fDist"><h3>ส่งของ</h3><div class="form">
      <label>จากล็อต/เกรด<select name="lot" required>${opt(ls.map(x => [x.l.id + '|' + x.g, `${x.l.code} · ${x.g} · ${x.l.name} (เหลือ ${f1(x.left)} กก.)`]))}</select></label>
      <label>ไปจุดขาย<select name="pt" required>${opt(myPoints().map(p => [p.id, `${p.name} (${p.prov})`]))}</select></label>
      <label>น้ำหนักที่ส่ง (กก.)<input name="kg" type="number" step="0.1" min="0.1" required inputmode="decimal"></label>
      <button class="pri"${ls.length && myPoints().length ? '' : ' disabled'}>ส่งของ</button></div></form>
    <div class="card"><table class="stack"><thead><tr><th>วันที่ส่ง</th><th>ล็อต · เกรด</th><th>จุดขาย</th><th class="n">ส่ง (กก.)</th><th class="n">รับจริง</th><th>สถานะ</th></tr></thead><tbody>
    ${S.dists.slice().reverse().map(d => `<tr><td>${esc(tstr(d.at))}</td><td>${esc(d.lotCode)} · ${esc(gOf(d))}</td><td>${esc(pName(d.pt))}</td><td class="n">${f1(d.sent)}</td><td class="n ${d.recv != null && d.recv < d.sent * .97 ? 'bad' : ''}">${d.recv == null ? '–' : f1(d.recv)}</td><td>${stTag(d.st)}</td></tr>`).join('')}
    </tbody></table></div>`;
  },
  recv() {
    const ds = S.dists.filter(d => inScope(d.pt)), wait = ds.filter(d => d.st === 'sent');
    return `<section><h2>รับของเข้าจุดขาย</h2><p class="mut">ชั่งทุเรียนที่ได้รับจริง แล้วกดยืนยัน ถ้าน้ำหนักขาดเกิน 3% ระบบจะแจ้งผู้บริหาร</p></section>
    ${wait.length ? wait.map(d => `<form class="card" data-recv="${esc(d.id)}"><h3>${esc(pName(d.pt))} · ล็อต ${esc(d.lotCode)} · ${esc(gOf(d))}</h3><p class="mut">ส่งมา ${f1(d.sent)} กก.</p><div class="form"><label>น้ำหนักที่ชั่งได้ (กก.)<input name="kg" type="number" step="0.1" min="0" required inputmode="decimal" value="${d.sent}"></label><button class="pri">ยืนยันรับของ</button></div></form>`).join('') : '<div class="card"><p>ไม่มีของที่รอรับ</p></div>'}
    <div class="card"><h3>ประวัติรับของ</h3><table class="stack"><thead><tr><th>จุด</th><th>ล็อต</th><th class="n">ส่ง</th><th class="n">รับจริง</th><th>สถานะ</th></tr></thead><tbody>
    ${ds.filter(d => d.st === 'received').reverse().map(d => `<tr><td>${esc(pName(d.pt))}</td><td>${esc(d.lotCode)} · ${esc(gOf(d))}</td><td class="n">${f1(d.sent)}</td><td class="n">${f1(d.recv)}</td><td>${stTag(d.st)}</td></tr>`).join('')}</tbody></table></div>`;
  },
  sell() {
    const pts = myPoints(), pt = sellPt && inScope(sellPt) ? sellPt : pts[0]?.id, day = sellDay || today();
    const here = liveSales().filter(x => x.pt === pt), todays = here.filter(x => x.date === day).slice().reverse();
    const amt = sum(todays, x => x.kg * x.price), cash = sum(todays.filter(x => x.pay === 'cash'), x => x.kg * x.price);
    const lastPrice = here.at(-1)?.price ?? '', custs = custSummary(here);
    const canVoid = x => x.by === user.uid || can('closing.approve');
    return `<section><h2>ขายหน้าร้าน</h2><p class="mut">บันทึกทีละลูกค้า · ตอนปิดยอด กด "ดึงจากรายการขาย" ระบบจะรวมยอดให้</p></section>
    <form class="card" id="fSale"><div class="form">
      ${pts.length > 1 ? `<label>จุดขาย<select name="pt" data-sellpt>${opt(pts.map(p => [p.id, p.name]), pt)}</select></label>` : `<input type="hidden" name="pt" value="${esc(pt || '')}">`}
      <label>ล็อต/เกรด<select name="lot" required>${opt(lotsAt(pt), saleKeep?.lot)}</select></label>
      <label>ลูกค้า (ไม่บังคับ)<input name="cust" list="custs" placeholder="ชื่อ หรือฉายา" autocomplete="off"></label>
      <label>เบอร์โทร (ไม่บังคับ)<input name="phone" type="tel" inputmode="tel" placeholder="08x-xxx-xxxx"></label>
      <label>น้ำหนักเนื้อ (กก.)<input name="kg" type="number" step="0.01" min="0.01" required inputmode="decimal"></label>
      <label>ราคา/กก.<input name="price" type="number" step="1" min="0" required inputmode="decimal" value="${esc(saleKeep?.price ?? lastPrice)}"></label>
      <label>จ่ายโดย<select name="pay">${opt([['cash', 'เงินสด'], ['transfer', 'โอน']], saleKeep?.pay)}</select></label>
      <button class="pri"${pt && lotsAt(pt).length ? '' : ' disabled'}>บันทึกการขาย</button></div>
      <datalist id="custs">${custs.slice(0, 200).map(c => `<option value="${esc(c.name)}">${esc(c.phone)}</option>`).join('')}</datalist>
      <p id="saleCalc" class="mut">${pt && !lotsAt(pt).length ? 'จุดนี้ยังไม่มีของที่ยืนยันรับแล้ว' : 'กรอกน้ำหนักและราคา ระบบคิดเงินให้'}</p></form>
    <div class="row"><label style="max-width:220px">ดูวันที่<input type="date" data-sellday value="${esc(day)}"></label></div>
    <div class="kpis"><div class="kpi"><span>ลูกค้า${day === today() ? 'วันนี้' : ''}</span><b>${todays.length}</b><em>รายการ</em></div>
      <div class="kpi"><span>ขายเนื้อ</span><b>${f1(sum(todays, x => x.kg))}</b><em>กก.</em></div>
      <div class="kpi"><span>ยอดขาย</span><b>${fmt(amt)}</b><em>บาท</em></div>
      <div class="kpi"><span>เงินสด / โอน</span><b>${fmt(cash)}</b><em>สด · โอน ${fmt(amt - cash)}</em></div></div>
    <div class="card"><h3>รายการขาย ${esc(day)} · ${esc(pName(pt))}</h3><table class="stack"><thead><tr><th>เวลา</th><th>ลูกค้า</th><th>เกรด</th><th class="n">กก.</th><th class="n">บ./กก.</th><th class="n">รวม</th><th>จ่าย</th><th></th></tr></thead><tbody>
    ${todays.map(x => `<tr><td>${esc(tstr(x.at))}</td><td>${esc(x.cust || 'ลูกค้าทั่วไป')}${x.phone ? `<br><span class="mut">${esc(x.phone)}</span>` : ''}</td><td>${esc(x.lotCode)} · ${esc(gOf(x))}</td><td class="n">${f1(x.kg)}</td><td class="n">${fmt(x.price)}</td><td class="n">${fmt(x.kg * x.price)}</td><td>${x.pay === 'cash' ? 'สด' : 'โอน'}</td><td>${canVoid(x) ? `<button class="sm" data-act="voidSale" data-id="${esc(x.id)}">ยกเลิก</button>` : ''}</td></tr>`).join('')}</tbody></table>${todays.length ? '' : '<p class="mut">ยังไม่มีรายการ</p>'}</div>
    <div class="card"><h3>ลูกค้าประจำ · ${esc(pName(pt))}</h3><table class="stack"><thead><tr><th>ลูกค้า</th><th>เบอร์</th><th class="n">ครั้ง</th><th class="n">กก.รวม</th><th class="n">ยอดรวม</th><th>ล่าสุด</th></tr></thead><tbody>
    ${custs.slice(0, 20).map(c => `<tr><td>${esc(c.name || '–')}</td><td>${esc(c.phone || '–')}</td><td class="n">${c.n}</td><td class="n">${f1(c.kg)}</td><td class="n">${fmt(c.amt)}</td><td>${esc(c.last)}</td></tr>`).join('')}</tbody></table>${custs.length ? '' : '<p class="mut">ยังไม่มีลูกค้าที่บันทึกชื่อหรือเบอร์</p>'}</div>`;
  },
  close() {
    const pts = myPoints(), e = editId ? S.closings.find(c => c.id === editId) : null, ptId = e?.pt || pts[0]?.id;
    const lotsHere = lotsAt(ptId), mine = S.closings.filter(c => inScope(c.pt)).slice().reverse();
    return `<section><h2>ปิดยอดรายวัน</h2><p class="mut">กรอกก่อนเลิกขายทุกวัน · หลังอนุมัติแล้วจะแก้ไม่ได้</p></section>
    <form class="card" id="fClose"><h3>${e ? 'แก้ไขแล้วส่งใหม่' : 'ส่งยอดวันนี้'}</h3>${e?.rejNote ? `<div class="alert">เหตุที่ตีกลับ: ${esc(e.rejNote)}</div>` : ''}<div class="form">
      <label>วันที่<input type="date" name="date" value="${esc(e?.date || today())}" required></label>
      <label>จุดขาย<select name="pt"${e ? ' disabled' : ''}>${opt(pts.map(p => [p.id, p.name]), ptId)}</select></label>
      <label>ล็อต/เกรดที่แกะ<select name="lot" required>${opt(lotsHere, e ? e.lot + '|' + gOf(e) : undefined)}</select></label>
      <label>แกะทุเรียนไป (กก. ทั้งลูก)<input name="opened" type="number" step="0.1" min="0" required inputmode="decimal" value="${e?.opened ?? ''}"></label>
      <label>ได้เนื้อ (กก.)<input name="flesh" type="number" step="0.1" min="0" required inputmode="decimal" value="${e?.flesh ?? ''}"></label>
      <label>ขายเนื้อได้ (กก.)<input name="sold" type="number" step="0.1" min="0" required inputmode="decimal" value="${e?.sold ?? ''}"></label>
      <label>ราคาขาย/กก.<input name="price" type="number" step="1" min="0" required inputmode="decimal" value="${e?.price ?? ''}"></label>
      <label>เงินสด (บาท)<input name="cash" type="number" step="1" min="0" required inputmode="decimal" value="${e?.cash ?? ''}"></label>
      <label>เงินโอน (บาท)<input name="tr" type="number" step="1" min="0" required inputmode="decimal" value="${e?.tr ?? ''}"></label>
      <label>เนื้อเหลือยกไป (กก.)<input name="left" type="number" step="0.1" min="0" inputmode="decimal" value="${e?.left ?? 0}"></label>
      <label>เนื้อเสีย/ทิ้ง (กก.)<input name="waste" type="number" step="0.1" min="0" inputmode="decimal" value="${e?.waste ?? 0}"></label>
    </div><p id="calc" class="mut">กรอกตัวเลขแล้วระบบจะเช็กยอดเงินให้</p>
    <div class="row"><button type="button" data-act="pullSales">ดึงจากรายการขาย</button><button class="pri"${pts.length ? '' : ' disabled'}>${e ? 'ส่งใหม่' : 'ส่งปิดยอด'}</button>${e ? '<button type="button" data-act="cancelEdit">ยกเลิกแก้ไข</button>' : ''}</div></form>
    <div class="card"><h3>ยอดที่ส่งแล้ว</h3><table class="stack"><thead><tr><th>วันที่</th><th>จุด</th><th class="n">% เนื้อ</th><th class="n">ขาย (กก.)</th><th class="n">ต้องได้</th><th class="n">ส่งจริง</th><th>สถานะ</th></tr></thead><tbody>
    ${mine.map(c => `<tr><td>${esc(c.date)}<br><span class="mut">${esc(c.lotCode)} · ${esc(gOf(c))}</span></td><td>${esc(pName(c.pt))}</td><td class="n">${pct(c.flesh / c.opened)}</td><td class="n">${f1(c.sold)}</td><td class="n">${fmt(expect(c))}</td><td class="n ${diff(c) < -1 ? 'bad' : ''}">${fmt(num(c.cash) + num(c.tr))}</td><td>${stTag(c.st)} ${c.st === 'rejected' && c.by === user.uid ? `<button class="sm" data-act="edit" data-id="${esc(c.id)}">แก้ไข</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
  },
  approve() {
    const pend = S.closings.filter(c => c.st === 'pending' && inScope(c.pt));
    return `<section><h2>อนุมัติปิดยอด</h2><p class="mut">${pend.length} รายการรออนุมัติ · ${esc(SCOPE[role().scope])}</p></section>
    ${pend.length ? pend.map(c => { const d = diff(c); return `<div class="card"><div class="row" style="justify-content:space-between"><h3>${esc(pName(c.pt))} · ${esc(c.date)}</h3><span class="mut">ส่งโดย ${esc(mName(c.by))}</span></div>
    <div class="kpis"><div class="kpi"><span>% เนื้อ · ${esc(c.lotCode)} · ${esc(gOf(c))}</span><b>${pct(c.flesh / c.opened)}</b><em>แกะ ${f1(c.opened)} → ${f1(c.flesh)} กก.</em></div>
    <div class="kpi"><span>ต้องได้เงิน</span><b>${fmt(expect(c))}</b><em>${f1(c.sold)} กก. × ${fmt(c.price)}</em></div>
    <div class="kpi"><span>ส่งจริง</span><b class="${d < -1 ? 'bad' : 'ok'}">${fmt(num(c.cash) + num(c.tr))}</b><em>สด ${fmt(c.cash)} · โอน ${fmt(c.tr)} · ${d < -1 ? 'ขาด ' + fmt(-d) : d > 1 ? 'เกิน ' + fmt(d) : 'ตรง'}</em></div></div>
    <div class="form"><label>เหตุผล (ถ้าตีกลับ)<input id="rej-${esc(c.id)}" placeholder="เช่น เงินสดไม่ตรง ช่วยนับใหม่"></label></div>
    <div class="row"><button class="pri" data-act="appr" data-id="${esc(c.id)}">อนุมัติ</button><button data-act="rej" data-id="${esc(c.id)}">ตีกลับให้แก้</button></div></div>`; }).join('') : '<div class="card"><p>ไม่มีรายการรออนุมัติ</p></div>'}`;
  },
  exp() {
    const pts = myPoints(), mgr = can('budget.manage'), all = role().scope === 'all';
    const exs = S.expenses.slice().reverse(), bud = S.budgets.at(-1);
    return `<section><h2>${mgr ? 'งบการปฏิบัติงาน' : 'ค่าใช้จ่ายหน้างาน'}</h2><p class="mut">${mgr ? 'ตั้งงบต่อรอบ และให้เงินทดรองแต่ละจุด แล้วติดตามว่าใช้ไปเท่าไร' : 'บันทึกทุกครั้งที่จ่ายจากเงินทดรอง'}</p></section>
    ${mgr && can('cost.view') ? capCard(true) : ''}
    ${mgr ? `<div class="grid">${S.budgets.map(b => { const u = sum(S.expenses.filter(e => e.bud === b.id), e => e.amt); return `<div class="card"><h3>${esc(b.name)}</h3><div class="bar${u > b.amt ? ' over' : ''}"><i style="width:${b.amt ? Math.min(100, u / b.amt * 100) : 0}%"></i></div><div class="row" style="justify-content:space-between"><span>ใช้ ${fmt(u)} / ${fmt(b.amt)}</span><b class="${u > b.amt ? 'bad' : 'ok'}">${u > b.amt ? 'เกิน ' : 'เหลือ '}${fmt(Math.abs(b.amt - u))}</b></div></div>`; }).join('')}
    <form class="card" id="fBud"><h3>ตั้งงบรอบใหม่</h3><label>ชื่อรอบ<input name="name" required placeholder="เช่น รอบ 19–25 ธ.ค."></label><label>งบ (บาท)<input name="amt" type="number" min="0" required inputmode="decimal"></label><button>ตั้งงบ</button></form></div>` : ''}
    <div class="card"><h3>เงินทดรองแต่ละจุด</h3>
    ${pts.map(p => { const g = sum(S.advances.filter(a => a.pt === p.id), a => a.amt), u = sum(S.expenses.filter(e => e.pt === p.id), e => e.amt); return `<div class="brow"><span>${esc(p.name)}</span><div class="bar${u > g ? ' over' : ''}"><i style="width:${g ? Math.min(100, u / g * 100) : 0}%"></i></div><span>เหลือ <b class="${g - u < 0 ? 'bad' : ''}">${fmt(g - u)}</b> / ${fmt(g)}</span></div>`; }).join('') || '<p class="mut">ยังไม่มีจุดขาย</p>'}
    ${mgr ? `<form class="form" id="fAdv"><label>ให้เงินทดรองจุด<select name="pt" required>${opt(pts.map(p => [p.id, p.name]))}</select></label><label>จำนวน (บาท)<input name="amt" type="number" min="0" required inputmode="decimal"></label><button>เพิ่มเงินทดรอง</button></form>` : ''}</div>
    <form class="card" id="fExp"><h3>บันทึกค่าใช้จ่าย</h3><div class="form">
      <label>หมวด<select name="cat">${opt(CATS.map(c => [c, c]))}</select></label>
      <label>จำนวน (บาท)<input name="amt" type="number" min="0" required inputmode="decimal"></label>
      <label>ของจุด<select name="pt">${mgr && all ? '<option value="">ส่วนกลาง</option>' : ''}${opt(pts.map(p => [p.id, p.name]))}</select></label>
      <label>ตัดจากงบ<select name="bud">${opt(S.budgets.map(b => [b.id, b.name]), bud?.id)}</select></label>
      <label>หมายเหตุ<input name="note"></label>
      <button class="pri">บันทึก</button></div></form>
    <div class="card"><table class="stack"><thead><tr><th>วันที่</th><th>หมวด</th><th>จุด</th><th>โดย</th><th class="n">บาท</th></tr></thead><tbody>
    ${exs.map(e => `<tr><td>${esc(e.date)}</td><td>${esc(e.cat)}${e.note ? `<br><span class="mut">${esc(e.note)}</span>` : ''}</td><td>${esc(pName(e.pt))}</td><td>${esc(mName(e.by))}</td><td class="n">${fmt(e.amt)}</td></tr>`).join('')}</tbody></table></div>`;
  },
  team() {
    const provs = [...new Set(S.points.map(p => p.prov))], pend = S.members.filter(m => m.role === 'pending' || !m.active);
    const care = m => { const r = S.roles[m.role]; return !r ? '–' : r.scope === 'own' ? m.points.map(pName).join(', ') || 'ยังไม่ผูกจุด' : r.scope === 'province' ? m.provs.join(', ') || 'ยังไม่ผูกจังหวัด' : 'ทุกจุด'; };
    const assign = (m, btn) => `<form class="form" data-mem="${esc(m.id)}"><label>บทบาท<select name="role">${roleOpts(m.role === 'pending' ? 'staff' : m.role)}</select></label>
      <label>จุดขาย (ลูกน้อง)<select name="pt"><option value="">–</option>${opt(S.points.map(p => [p.id, p.name]), m.points[0])}</select></label>
      <label>จังหวัด (หัวหน้าเขต)<select name="prov"><option value="">–</option>${opt(provs.map(p => [p, p]), m.provs[0])}</select></label><button class="${btn ? 'pri' : ''}">${btn || 'บันทึก'}</button></form>`;
    return `<section><h2>ทีมและสิทธิ์</h2><p class="mut">พนักงานสมัครเองแล้วมารออนุมัติที่นี่ · สิทธิ์ถูกบังคับที่เซิร์ฟเวอร์ด้วยกฎ Firestore</p></section>
    ${pend.length ? `<div class="card"><h3>รออนุมัติ ${pend.length} คน</h3>${pend.map(m => `<div style="display:grid;gap:6px"><b>${esc(m.name)} <span class="mut">${esc(m.email)}</span></b>${assign(m, 'อนุมัติเข้าทีม')}</div>`).join('<hr style="border:0;border-top:1px solid var(--line)">')}</div>` : ''}
    <div class="card"><h3>สมาชิก</h3>${S.members.filter(m => m.active).map(m => `<div style="display:grid;gap:6px"><div class="row" style="justify-content:space-between"><b>${esc(m.name)} <span class="mut">${esc(m.email)}</span></b><span><span class="chip">${esc(S.roles[m.role]?.name || m.role)}</span> <span class="mut">${esc(care(m))}</span></span></div>${m.id === user.uid ? '<span class="mut">บัญชีของคุณ (แก้บทบาทตัวเองไม่ได้)</span>' : `<details><summary class="mut">แก้บทบาท/จุด</summary>${assign(m)}<button class="sm" data-act="deact" data-id="${esc(m.id)}">ปิดการใช้งาน</button></details>`}</div>`).join('<hr style="border:0;border-top:1px solid var(--line)">')}</div>
    <div class="card"><h3>จุดขาย</h3><table><tbody>${S.points.map(p => `<tr><td>${esc(p.name)}</td><td>${esc(p.prov)}</td><td class="mut">${esc(S.members.filter(m => m.points.includes(p.id)).map(m => m.name).join(', ') || 'ยังไม่มีพนักงาน')}</td></tr>`).join('')}</tbody></table>
    <form class="form" id="fPt"><label>ชื่อจุดใหม่<input name="name" required></label><label>จังหวัด<input name="prov" required placeholder="เช่น นราธิวาส" list="provs"></label><datalist id="provs">${provs.map(p => `<option value="${esc(p)}">`).join('')}</datalist><button>เพิ่มจุดขาย</button></form></div>
    ${roleCard()}
    <div class="card"><h3>ประวัติการแก้ไข</h3><table class="stack"><thead><tr><th>เวลา</th><th>ใคร</th><th>ทำอะไร</th></tr></thead><tbody>
    ${S.log.slice(0, 50).map(l => `<tr><td>${esc(tstr(l.at))}</td><td>${esc(mName(l.who))}</td><td>${esc(l.a)}</td></tr>`).join('')}</tbody></table></div>`;
  }
};
/* ลูกค้า: ใช้เบอร์โทรเป็นตัวระบุถ้ามี ไม่มีก็ใช้ชื่อ */
const custKey = x => (x.phone || '').replace(/\D/g, '') || (x.cust || '').trim().toLowerCase();
const liveSales = () => S.sales.filter(x => x.st !== 'void');
function custSummary(list) {
  const m = new Map();
  list.filter(x => custKey(x)).forEach(x => { const k = custKey(x), o = m.get(k) || { name: x.cust || '', phone: x.phone || '', n: 0, kg: 0, amt: 0, last: '' }; o.n++; o.kg += x.kg; o.amt += x.kg * x.price; if (x.date >= o.last) { o.last = x.date; if (x.cust) o.name = x.cust; if (x.phone) o.phone = x.phone; } m.set(k, o); });
  return [...m.values()].sort((a, b) => b.amt - a.amt);
}
const lotsAt = pid => { const m = new Map(); S.dists.filter(d => d.pt === pid && d.st === 'received').forEach(d => m.set(d.lot + '|' + gOf(d), d.lotCode + ' · ' + gOf(d))); return [...m]; };

/* ---------- เหตุการณ์ ---------- */
document.addEventListener('click', ev => {
  const b = ev.target.closest('[data-view],[data-act]'); if (!b) return;
  if (b.dataset.view) { view = b.dataset.view; editId = null; render(); scrollTo(0, 0); return; }
  const a = b.dataset.act, id = b.dataset.id;
  if (a === 'logout') { coreOn = false; authMode = 'in'; authErr = ''; signOut(auth); }
  if (a === 'refresh') render();
  if (a === 'saveRole' && isOwner() && id !== 'admin') {
    const perms = [...document.querySelectorAll(`[data-rp="${CSS.escape(id)}"]:checked`)].map(x => x.value), scope = document.querySelector(`[data-rs="${CSS.escape(id)}"]`)?.value || S.roles[id].scope;
    run(setDoc(dref('roles', id), { ...S.roles[id], perms, scope }), 'บันทึกสิทธิ์ ' + S.roles[id].name + ' แล้ว');
    audit(`แก้สิทธิ์บทบาท ${S.roles[id].name}: ${perms.join(', ')} · ${SCOPE[scope]}`);
  }
  if (a === 'voidSale') { const x = S.sales.find(y => y.id === id); if (!x) return; run(updateDoc(dref('sales', id), { st: 'void', voidBy: user.uid, voidAt: serverTimestamp() }), 'ยกเลิกรายการแล้ว'); audit(`ยกเลิกการขาย ${x.cust || 'ลูกค้าทั่วไป'} ${x.kg} กก. (${pName(x.pt)})`); }
  if (a === 'pullSales') {
    const f = $('#fClose'), E = f.elements, pt = E.pt.value, key = E.lot.value, day = E.date.value;
    const xs = liveSales().filter(x => x.pt === pt && x.date === day && x.lot + '|' + gOf(x) === key);
    if (!xs.length) return toast('ไม่มีรายการขายของล็อต/เกรดนี้ในวันนั้น');
    const kg = sum(xs, x => x.kg), amt = sum(xs, x => x.kg * x.price), cash = sum(xs.filter(x => x.pay === 'cash'), x => x.kg * x.price);
    E.sold.value = +kg.toFixed(2); E.price.value = +(amt / kg).toFixed(2); E.cash.value = Math.round(cash); E.tr.value = Math.round(amt - cash);
    E.sold.dispatchEvent(new Event('input', { bubbles: true })); toast(`ดึง ${xs.length} รายการ · ${f1(kg)} กก. · ${fmt(amt)} บาท`);
  }
  if (a === 'addRow') { $('#gRows').insertAdjacentHTML('beforeend', gRow()); $('#gRows').lastElementChild.querySelector('input').focus(); }
  if (a === 'delRow') { const rows = $('#gRows'); if (rows.children.length > 1) b.closest('.grow').remove(); else toast('ต้องมีอย่างน้อย 1 เกรด'); lotSum(); }
  if (a === 'mode') { authMode = authMode === 'in' ? 'up' : 'in'; authErr = ''; render(); }
  if (a === 'google') signInWithPopup(auth, new GoogleAuthProvider()).catch(e => { authErr = authMsg(e); render(); });
  if (a === 'cancelLot') { const l = lot(id); run(updateDoc(dref('lots', id), { st: 'cancel', updatedAt: serverTimestamp() }), 'ยกเลิกล็อตแล้ว'); audit('ยกเลิกล็อต ' + l?.code); }
  if (a === 'appr' || a === 'rej') {
    const c = S.closings.find(x => x.id === id); if (!c) return;
    const note = $('#rej-' + CSS.escape(id))?.value.trim() || '';
    run(updateDoc(dref('closings', id), { st: a === 'appr' ? 'approved' : 'rejected', apprBy: user.uid, apprAt: serverTimestamp(), rejNote: a === 'rej' ? note : '' }), a === 'appr' ? 'อนุมัติแล้ว' : 'ตีกลับให้แก้ไขแล้ว');
    audit((a === 'appr' ? 'อนุมัติ' : 'ตีกลับ') + 'ปิดยอด ' + pName(c.pt) + ' ' + c.date);
  }
  if (a === 'deact') { const m = S.members.find(x => x.id === id); run(updateDoc(dref('members', id), { active: false, updatedAt: serverTimestamp() }), 'ปิดการใช้งานแล้ว'); audit('ปิดการใช้งาน ' + m?.name); }
  if (a === 'edit') { editId = id; render(); scrollTo(0, 0); }
  if (a === 'cancelEdit') { editId = null; render(); }
});
document.addEventListener('change', ev => {
  const s = ev.target;
  if (s.dataset.sellpt != null) { sellPt = s.value; render(); return; }
  if (s.dataset.sellday != null) { sellDay = s.value; render(); return; }
  if (s.name === 'pt' && s.form?.id === 'fClose') s.form.elements.lot.innerHTML = opt(lotsAt(s.value));
});
document.addEventListener('input', ev => {
  const f = ev.target.form; if (!f || !f.closest('#main')) return;
  f.dataset.dirty = 1;
  if (f.id === 'fLot') return lotSum();
  if (f.id === 'fSale') { const E = f.elements, t = num(E.kg.value) * num(E.price.value); $('#saleCalc').innerHTML = `ลูกค้าจ่าย <b>${fmt(t)}</b> บาท`; return; }
  if (f.id !== 'fClose') return;
  const g = n => num(f.elements[n].value), ex = g('sold') * g('price'), got = g('cash') + g('tr'), d = got - ex, y = g('opened') ? g('flesh') / g('opened') : 0;
  $('#calc').innerHTML = `% เนื้อ <b>${pct(y)}</b> · ต้องได้ <b>${fmt(ex)}</b> บาท · ส่งจริง <b>${fmt(got)}</b> · <b class="${d < -1 ? 'bad' : 'ok'}">${d < -1 ? 'ขาด ' + fmt(-d) : d > 1 ? 'เกิน ' + fmt(d) : 'ยอดตรง'}</b>${g('sold') > g('flesh') + 0.01 ? ' · <span class="warn">ขายมากกว่าเนื้อที่แกะวันนี้ (รวมเนื้อยกมา?)</span>' : ''}`;
});
function lotSum() {
  const f = $('#fLot'); if (!f) return;
  const F = new FormData(f), ks = F.getAll('gkg'), ps = F.getAll('gprice'), kg = sum(ks, num), amt = ks.reduce((s, k, i) => s + num(k) * num(ps[i]), 0);
  $('#lotSum').innerHTML = `รวม <b>${f1(kg)}</b> กก. · ยอดเงิน <b>${fmt(amt)}</b> บาท · เฉลี่ย <b>${kg ? f1(amt / kg) : '–'}</b> บ./กก.`;
}
const authMsg = e => ({ 'auth/invalid-credential': 'อีเมลหรือรหัสผ่านไม่ถูกต้อง', 'auth/email-already-in-use': 'อีเมลนี้สมัครแล้ว ลองเข้าสู่ระบบ', 'auth/weak-password': 'รหัสผ่านสั้นเกินไป', 'auth/popup-closed-by-user': 'ปิดหน้าต่าง Google ก่อนเสร็จ', 'auth/unauthorized-domain': 'โดเมนนี้ยังไม่ได้เพิ่มใน Firebase Authentication' }[e.code] || e.code || e.message);

document.addEventListener('submit', async ev => {
  ev.preventDefault();
  const f = ev.target, v = Object.fromEntries(new FormData(f)), uid = user?.uid;
  if (f.id === 'fAuth') {
    authErr = '';
    try {
      if (authMode === 'up') { const c = await createUserWithEmailAndPassword(auth, v.email.trim(), v.pw); await updateProfile(c.user, { displayName: v.name.trim() }); }
      else await signInWithEmailAndPassword(auth, v.email.trim(), v.pw);
    } catch (e) { authErr = authMsg(e); render(); }
    return;
  }
  if (f.id === 'fSetup') {
    try {
      await setDoc(doc(db, 'orgs', ORG_ID), { name: v.name.trim(), owner: uid, at: serverTimestamp() });
      await setDoc(dref('members', uid), { name: v.me.trim(), email: user.email || '', role: 'admin', active: true, points: [], provs: [], createdAt: serverTimestamp() });
      for (const [k, r] of Object.entries(DEFAULT_ROLES)) await setDoc(dref('roles', k), r);
      location.reload();
    } catch (e) { fail(e); }
    return;
  }
  if (f.dataset.recv) {
    const d = S.dists.find(x => x.id === f.dataset.recv), kg = num(v.kg);
    run(updateDoc(dref('dists', d.id), { recv: kg, st: 'received', recvBy: uid, recvAt: serverTimestamp() }), kg < d.sent * .97 ? 'บันทึกแล้ว · แจ้งผู้บริหารเรื่องน้ำหนักขาด' : 'รับของเรียบร้อย');
    audit(`ยืนยันรับ ${d.lotCode} ${kg} กก. (${pName(d.pt)})`);
    return render();
  }
  if (f.dataset.mem) {
    const m = S.members.find(x => x.id === f.dataset.mem), r = S.roles[v.role];
    const data = { role: v.role, active: true, points: r?.scope === 'own' && v.pt ? [v.pt] : [], provs: r?.scope === 'province' && v.prov ? [v.prov] : [], updatedAt: serverTimestamp() };
    if (r?.scope === 'own' && !v.pt) return toast('ลูกน้องต้องเลือกจุดขาย');
    if (r?.scope === 'province' && !v.prov) return toast('หัวหน้าเขตต้องเลือกจังหวัด');
    run(updateDoc(dref('members', m.id), data), 'บันทึกสิทธิ์แล้ว');
    audit(`ตั้ง ${m.name} เป็น ${r?.name} (${data.points.map(pName).join(', ') || data.provs.join(', ') || 'ทุกจุด'})`);
    return render();
  }
  switch (f.id) {
    case 'fLot': {
      const F = new FormData(f), gs = F.getAll('g'), ks = F.getAll('gkg'), ps = F.getAll('gprice');
      const items = gs.map((g, i) => ({ g: g.trim(), kg: num(ks[i]), price: num(ps[i]) })).filter(i => i.g && i.kg > 0);
      if (!items.length) return toast('ใส่อย่างน้อย 1 เกรด');
      if (new Set(items.map(i => i.g)).size !== items.length) return toast('มีเกรดซ้ำกัน รวมเป็นบรรทัดเดียว');
      const kg = sum(items, i => i.kg), amt = sum(items, i => i.kg * i.price), c = code('L', v.date);
      run(addDoc(col('lots'), { code: c, date: v.date, src: v.src, name: v.name.trim(), items, kg, amt, price: kg ? amt / kg : 0, paid: v.paid, st: 'ok', by: uid, at: serverTimestamp() }), 'บันทึกล็อต ' + c);
      audit(`สร้างล็อต ${c} ${v.name} ${items.map(i => i.g + ' ' + i.kg + ' กก.@' + i.price).join(', ')}`); break; }
    case 'fDist': {
      const [lid, g] = v.lot.split('|'), l = lot(lid), it = itemsOf(l).find(i => i.g === g), left = (it?.kg || 0) - sentOf(lid, g);
      if (num(v.kg) > left + 1e-6) return toast(`${g} ล็อตนี้เหลือแค่ ` + f1(left) + ' กก.');
      run(addDoc(col('dists'), { lot: l.id, lotCode: l.code, grade: g, pt: v.pt, prov: pProv(v.pt), sent: num(v.kg), recv: null, st: 'sent', by: uid, at: serverTimestamp() }), 'ส่งของแล้ว รอปลายทางยืนยัน');
      audit(`ส่ง ${g} ${v.kg} กก. จาก ${l.code} ไป ${pName(v.pt)}`); break;
    }
    case 'fClose': {
      const e = editId ? S.closings.find(x => x.id === editId) : null, pt = e ? e.pt : v.pt;
      if (!v.lot) return toast('จุดนี้ยังไม่มีของที่รับแล้ว');
      const [lid, g] = v.lot.split('|'), o = { date: v.date, lot: lid, grade: g || G0, lotCode: (lotsAt(pt).find(x => x[0] === v.lot)?.[1] || '').split(' · ')[0], opened: num(v.opened), flesh: num(v.flesh), sold: num(v.sold), price: num(v.price), cash: num(v.cash), tr: num(v.tr), left: num(v.left), waste: num(v.waste), st: 'pending' };
      if (e) { run(updateDoc(dref('closings', e.id), o), 'ส่งใหม่แล้ว รออนุมัติ'); audit('แก้ไขและส่งปิดยอดใหม่ ' + pName(pt) + ' ' + o.date); editId = null; }
      else { run(addDoc(col('closings'), { ...o, pt, prov: pProv(pt), by: uid, at: serverTimestamp() }), 'ส่งปิดยอดแล้ว รออนุมัติ'); audit(`ส่งปิดยอด ${pName(pt)} ${o.date}`); }
      break;
    }
    case 'fBud': run(addDoc(col('budgets'), { name: v.name.trim(), amt: num(v.amt), by: uid, at: serverTimestamp() }), 'ตั้งงบแล้ว'); audit('ตั้งงบ ' + v.name + ' ' + v.amt + ' บาท'); break;
    case 'fAdv': run(addDoc(col('advances'), { pt: v.pt, prov: pProv(v.pt), amt: num(v.amt), by: uid, at: serverTimestamp() }), 'เพิ่มเงินทดรองแล้ว'); audit(`ให้เงินทดรอง ${pName(v.pt)} ${v.amt} บาท`); break;
    case 'fExp': { const pt = v.pt || null; run(addDoc(col('expenses'), { bud: v.bud || null, pt, prov: pt ? pProv(pt) : null, cat: v.cat, amt: num(v.amt), note: v.note.trim(), by: uid, date: today(), at: serverTimestamp() }), 'บันทึกค่าใช้จ่ายแล้ว'); audit(`ค่าใช้จ่าย ${v.cat} ${v.amt} บาท (${pName(pt)})`); break; }
    case 'fSale': {
      const pt = v.pt; if (!pt || !inScope(pt)) return toast('ไม่มีสิทธิ์จุดนี้');
      const [lid, g] = (v.lot || '').split('|'); if (!lid) return toast('ยังไม่มีของที่รับแล้ว');
      const lc = (lotsAt(pt).find(x => x[0] === v.lot)?.[1] || '').split(' · ')[0], kg = num(v.kg), price = num(v.price);
      run(addDoc(col('sales'), { date: today(), pt, prov: pProv(pt), lot: lid, grade: g || G0, lotCode: lc, cust: v.cust.trim(), phone: v.phone.trim(), kg, price, pay: v.pay, st: 'ok', by: uid, at: serverTimestamp() }), `บันทึกแล้ว · ${fmt(kg * price)} บาท`);
      sellPt = pt; sellDay = null; saleKeep = { lot: v.lot, price: v.price, pay: v.pay }; focusUntil = Date.now() + 1500;
      audit(`ขาย ${v.cust || 'ลูกค้าทั่วไป'} ${kg} กก. (${pName(pt)})`);
      return render();
    }
    case 'fCap': { const amt = num(v.amt) * (v.kind === 'out' ? -1 : 1); run(addDoc(col('capital'), { who: v.who, amt, date: v.date, note: v.note.trim(), by: uid, at: serverTimestamp() }), v.kind === 'out' ? 'บันทึกถอนทุนแล้ว' : 'บันทึกทุนแล้ว'); audit(`${v.kind === 'out' ? 'ถอนทุน' : 'ลงทุน'} ${mName(v.who)} ${v.amt} บาท`); break; }
    case 'fRole': {
      if (!isOwner()) return toast('เฉพาะเจ้าของระบบ');
      const id = v.id.trim();
      if (!/^[a-z][a-z0-9_]{1,20}$/.test(id)) return toast('รหัสต้องเป็นอังกฤษตัวเล็ก เช่น buyer');
      if (S.roles[id] || id === 'pending') return toast('รหัสนี้มีอยู่แล้ว');
      const perms = v.base && v.base !== 'admin' ? [...S.roles[v.base].perms] : v.base === 'admin' ? [...S.roles.admin.perms] : [];
      run(setDoc(dref('roles', id), { name: v.name.trim(), scope: v.scope, perms }), 'เพิ่มบทบาท ' + v.name + ' แล้ว');
      audit(`เพิ่มบทบาท ${v.name} (${id})`); break;
    }
    case 'fPt': run(addDoc(col('points'), { name: v.name.trim(), prov: v.prov.trim(), at: serverTimestamp() }), 'เพิ่มจุดขายแล้ว'); audit('เพิ่มจุดขาย ' + v.name + ' (' + v.prov + ')'); break;
    default: return;
  }
  render();
});

render();
