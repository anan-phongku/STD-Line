// Visual Control (มาตรฐานการบรรจุ) ของแต่ละเมนู + พิมพ์ A4 หน้า-หลัง
// ด้านหน้า = STD Line (สายพาน + ตารางกระบวนการ)  ด้านหลัง = Visual Control
//
// ที่เก็บข้อมูล: kv_store คีย์ "vc:<itemId>" (shared) — แยกจากแถว item เดิม จะได้ไม่ทำให้
// การโหลดหน้าแรกช้าลง (โหลดเฉพาะตอนเปิดเมนูนั้น)
// ถ้ายังไม่เคยบันทึก จะใช้ข้อมูลตั้งต้นจาก public/data/vc_seed.json (แปลงมาจากไฟล์ Excel
// Visual_Control_Packing_Standard.xlsx) รูปตั้งต้นอยู่ใน public/vc/
//
// โครงข้อมูล:
// { title, ref, header:[รูปก่อนปิดฝา, รูปสินค้าสำเร็จ],
//   rows:[{ name, detail (บรรทัดละข้อ), weight, layout:'normal'|'textwide'|'imgwide', imgs:[url|dataURL] }] }

const VC_KEY = (id) => 'vc:' + id;
const cache = new Map(); // id -> vc ล่าสุดในเครื่อง (รวมที่ยังรอบันทึก)
let seedPromise = null;

function loadSeed() {
  if (!seedPromise) {
    seedPromise = fetch('/data/vc_seed.json')
      .then((r) => (r.ok ? r.json() : {}))
      .catch(() => ({}));
  }
  return seedPromise;
}

const clone = (o) => JSON.parse(JSON.stringify(o));

export async function loadVC(storage, id) {
  if (cache.has(id)) return cache.get(id);
  let vc = null;
  const res = await storage.get(VC_KEY(id), true).catch(() => null);
  if (res && res.value) {
    try { vc = JSON.parse(res.value); } catch (e) { vc = null; }
  }
  if (!vc) {
    const seed = await loadSeed();
    vc = seed[id] ? clone(seed[id]) : null;
  }
  if (vc) cache.set(id, vc);
  return vc;
}

function emptyRow() { return { name: '', detail: '', weight: '', layout: 'normal', imgs: [] }; }
function emptyVC(title) { return { title: title || '', ref: '', header: ['', ''], rows: [emptyRow()] }; }

const esc = (s) => (s === null || s === undefined ? '' : String(s)).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ------------------------------------------------------------------ */
/* ตัวแก้ไขในหน้าเมนู                                                    */
/* ------------------------------------------------------------------ */
// ขั้นตอนบนสายพานที่ไม่ใช่ "ส่วนประกอบ" — ไม่ต้องสร้างเป็นแถวใน Visual Control อัตโนมัติ
const NOT_COMPONENT = /service|ปล่อย|banding|ซุย|แกะถาด|ควัก|เตรียมงาน|ตักน้ำ/i;

// สร้าง Visual Control จากสถานีบนสายพาน: แถว = ส่วนประกอบ, รูป = รูปของสถานี
function vcFromStations(title, stations) {
  const comps = stations.filter((s) => !NOT_COMPONENT.test(s.name));
  const seen = new Set();
  const rows = [];
  comps.forEach((s) => {
    if (seen.has(s.name)) return; // งานเดียวกันหลายจุด (ชั่งข้าว 2 จุด) = แถวเดียว
    seen.add(s.name);
    rows.push({ name: s.name, detail: '', weight: '', layout: 'normal', imgs: s.img ? [s.img] : [] });
  });
  const withImg = stations.filter((s) => s.img);
  const lid = stations.findIndex((s) => /ปิดฝา/.test(s.name));
  const before = (lid > 0 ? stations.slice(0, lid) : comps).filter((s) => s.img).pop();
  const after = withImg[withImg.length - 1];
  return {
    title: title || '', ref: '', source: 'สร้างจากสายพานของเมนูนี้',
    header: [before ? before.img : '', after && after !== before ? after.img : ''],
    rows: rows.length ? rows : [emptyRow()],
  };
}

// รายชื่อเมนูที่มี Visual Control แล้ว (ข้อมูลตั้งต้น + ที่บันทึกไว้) สำหรับ "คัดลอกจากเมนูอื่น"
async function menusWithVC(storage, menus, selfId) {
  const seed = await loadSeed();
  const ids = new Set(Object.keys(seed));
  const res = await storage.list('vc:', true).catch(() => null);
  if (res && res.keys) res.keys.forEach((k) => ids.add(k.slice(3)));
  cache.forEach((v, k) => { if (v) ids.add(k); });
  return menus.filter((m) => m.id !== selfId && ids.has(m.id));
}

export async function mountVCEditor(container, { id, title, storage, toast, toDataURL, stations, menus }) {
  if (!container) return;
  container.innerHTML = '<div class="vc-loading">กำลังโหลด Visual Control...</div>';
  let vc = await loadVC(storage, id);
  if (!container.isConnected || container.dataset.vcFor !== id) return; // ผู้ใช้เปลี่ยนเมนูไปแล้ว

  let saveTimer = null;
  const fileInput = document.createElement('input');
  fileInput.type = 'file'; fileInput.accept = 'image/*'; fileInput.multiple = true; fileInput.style.display = 'none';
  let pickTarget = null; // {kind:'header', idx} | {kind:'row', idx}

  function scheduleSave() {
    cache.set(id, vc);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      vc.updatedAt = new Date().toISOString();
      const ok = await storage.set(VC_KEY(id), JSON.stringify(vc), true);
      toast(ok ? 'บันทึก Visual Control แล้ว' : 'บันทึก Visual Control ไม่สำเร็จ');
    }, 700);
  }

  function imgThumb(src, attr) {
    return `<div class="vc-thumb"><img src="${esc(src)}" alt=""><button class="vc-x" ${attr} title="ลบรูป">✕</button></div>`;
  }

  function render() {
    if (!vc) {
      const st = stations ? stations() : [];
      const nComp = st.filter((x) => !NOT_COMPONENT.test(x.name)).length;
      const nImg = st.filter((x) => x.img && !NOT_COMPONENT.test(x.name)).length;
      container.innerHTML = `<div class="vc-create">
        <div class="vc-create-h">เมนูนี้ยังไม่มี Visual Control — เลือกวิธีเริ่ม</div>
        <div class="vc-create-opts">
          <button class="vc-opt" data-vc="fromBelt" ${nComp ? '' : 'disabled'}>
            <b>⚡ สร้างจากสายพานของเมนูนี้</b>
            <span>${nComp ? `ได้ ${nComp} แถวจากสถานีบนสายพาน พร้อมรูป ${nImg} รูป — เหลือแค่กรอกน้ำหนักและวิธีบรรจุ` : 'ยังไม่มีสถานีบนสายพาน'}</span>
          </button>
          <div class="vc-opt">
            <b>⧉ คัดลอกจากเมนูอื่น</b>
            <span>เหมาะกับเมนูหน้าตาคล้ายกัน แล้วค่อยแก้ส่วนที่ต่าง</span>
            <div class="vc-copy-row"><select data-vc-copysel><option value="">กำลังโหลดรายชื่อ...</option></select>
            <button class="btn btn-outline btn-small" data-vc="copyFrom">คัดลอก</button></div>
          </div>
          <button class="vc-opt" data-vc="create"><b>＋ เริ่มจากแบบว่าง</b><span>กรอกเองทุกแถว</span></button>
        </div></div>`;
      container.appendChild(fileInput);
      if (menus) {
        menusWithVC(storage, menus(), id).then((list) => {
          const sel = container.querySelector('[data-vc-copysel]');
          if (!sel) return;
          sel.innerHTML = list.length
            ? '<option value="">— เลือกเมนูต้นแบบ —</option>' + list.map((m) => `<option value="${esc(m.id)}">${esc(m.title)}${m.category ? ' · ' + esc(m.category) : ''}</option>`).join('')
            : '<option value="">ยังไม่มีเมนูที่มี Visual Control</option>';
        });
      }
      return;
    }
    const head = [0, 1].map((i) => {
      const src = vc.header && vc.header[i];
      const label = i === 0 ? 'ก่อนปิดฝา' : 'สินค้าสำเร็จ';
      return `<div class="vc-hero-slot" data-drop="header:${i}">
        ${src ? imgThumb(src, `data-vc="delhead" data-i="${i}"`) : `<button class="vc-add-img big" data-vc="pickhead" data-i="${i}">＋ รูป${label}</button>`}
        <span>${label}</span></div>`;
    }).join('<div class="vc-arrow">➜</div>');

    const rows = vc.rows.map((r, i) => {
      const imgs = (r.imgs || []).map((src, j) => imgThumb(src, `data-vc="delimg" data-i="${i}" data-j="${j}"`)).join('');
      const imgCell = `<td class="vc-imgs" data-drop="row:${i}" ${r.layout === 'imgwide' ? 'colspan="2"' : ''}><div class="vc-imgrow">${imgs}<button class="vc-add-img" data-vc="pickimg" data-i="${i}">＋</button></div></td>`;
      const textCell = `<td ${r.layout === 'textwide' ? 'colspan="2"' : ''}>
          <input class="vc-in vc-name" data-f="name" data-i="${i}" value="${esc(r.name)}" placeholder="ชื่อขั้นตอน / ส่วนประกอบ">
          <textarea class="vc-in vc-detail" data-f="detail" data-i="${i}" rows="2" placeholder="วิธีบรรจุ / จุดควบคุม (บรรทัดละข้อ)">${esc(r.detail)}</textarea></td>`;
      const wCell = r.layout === 'normal'
        ? `<td><textarea class="vc-in vc-weight" data-f="weight" data-i="${i}" rows="2" placeholder="เช่น 152 – 154 กรัม">${esc(r.weight)}</textarea></td>`
        : '';
      return `<tr data-row="${i}">
        <td class="vc-no">${i + 1}</td>
        ${r.layout === 'imgwide' ? textCell + imgCell : textCell + wCell + imgCell}
        <td class="vc-ctl">
          <select data-vc="layout" data-i="${i}" title="รูปแบบแถว">
            <option value="normal" ${r.layout === 'normal' ? 'selected' : ''}>ปกติ</option>
            <option value="textwide" ${r.layout === 'textwide' ? 'selected' : ''}>ข้อความยาว (ไม่มีน้ำหนัก)</option>
            <option value="imgwide" ${r.layout === 'imgwide' ? 'selected' : ''}>รูปกว้าง (ไม่มีน้ำหนัก)</option>
          </select>
          <div class="vc-ctl-btns">
            <button data-vc="up" data-i="${i}" title="เลื่อนขึ้น" ${i === 0 ? 'disabled' : ''}>↑</button>
            <button data-vc="down" data-i="${i}" title="เลื่อนลง" ${i === vc.rows.length - 1 ? 'disabled' : ''}>↓</button>
            <button data-vc="delrow" data-i="${i}" title="ลบแถว">✕</button>
          </div>
        </td></tr>`;
    }).join('');

    container.innerHTML = `
      <div class="vc-meta">
        <label>ชื่อบนเอกสาร <input class="vc-in" data-top="title" value="${esc(vc.title)}" placeholder="ชื่อสินค้า"></label>
        <label>อ้างอิงเอกสาร (WI) <input class="vc-in" data-top="ref" value="${esc(vc.ref)}" placeholder="เช่น WI-RD7-09-08151"></label>
        ${vc.source ? `<span class="vc-src">ที่มา: ${esc(vc.source)}</span>` : ''}
      </div>
      <div class="vc-hero">${head}</div>
      <table class="vc-table">
        <colgroup><col style="width:48px"><col><col style="width:170px"><col style="width:28%"><col style="width:120px"></colgroup>
        <thead><tr><th>ลำดับ</th><th>ขั้นตอน / ส่วนประกอบ</th><th>น้ำหนักบรรจุ (กรัม)</th><th>ภาพตัวอย่างมาตรฐาน</th><th></th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div class="vc-foot"><button class="btn btn-outline btn-small" data-vc="addrow">+ เพิ่มแถว</button>
        <span class="vc-tip">เพิ่มรูปได้ 3 วิธี: กด ＋ · ลากไฟล์รูปมาวางที่ช่องรูป · คลิกช่องกรอกของแถวแล้วกด Ctrl+V วางรูปที่แคปไว้</span></div>`;
    container.appendChild(fileInput);
  }

  container.addEventListener('input', (e) => {
    const t = e.target;
    if (!vc) return;
    if (t.dataset.top) { vc[t.dataset.top] = t.value; scheduleSave(); return; }
    if (t.dataset.f) { vc.rows[+t.dataset.i][t.dataset.f] = t.value; scheduleSave(); }
  });
  container.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.vc === 'layout') { vc.rows[+t.dataset.i].layout = t.value; scheduleSave(); render(); }
  });
  container.addEventListener('click', (e) => {
    const thumb = e.target.closest('.vc-thumb img');
    if (thumb) { // ขยายดูรูป ใช้กล่องรูปเดียวกับแกลเลอรีของหน้าเมนู
      const mi = document.getElementById('modalImg'); const bg = document.getElementById('modalBg');
      if (mi && bg) { mi.src = thumb.src; bg.classList.add('open'); }
      return;
    }
    const b = e.target.closest('[data-vc]');
    if (!b || b.tagName === 'SELECT') return;
    const i = +b.dataset.i;
    switch (b.dataset.vc) {
      case 'create': vc = emptyVC(title); scheduleSave(); break;
      case 'fromBelt':
        vc = vcFromStations(title, stations ? stations() : []); scheduleSave();
        toast('สร้างจากสายพานแล้ว — ตรวจชื่อ/รูป แล้วกรอกน้ำหนักและวิธีบรรจุ'); break;
      case 'copyFrom': {
        const sel = container.querySelector('[data-vc-copysel]');
        const src = sel && sel.value;
        if (!src) { toast('เลือกเมนูต้นแบบก่อน'); return; }
        const label = sel.options[sel.selectedIndex].text;
        loadVC(storage, src).then((v) => {
          if (!v) { toast('โหลด Visual Control ของเมนูต้นแบบไม่สำเร็จ'); return; }
          vc = clone(v); vc.title = title || vc.title; vc.source = 'คัดลอกจาก ' + label.split(' · ')[0]; delete vc.updatedAt;
          scheduleSave(); render(); toast('คัดลอกแล้ว — แก้ชื่อ น้ำหนัก และรูปที่ต่างกัน');
        });
        return;
      }
      case 'addrow': vc.rows.push(emptyRow()); scheduleSave(); break;
      case 'delrow':
        if (!confirmRow(vc.rows[i])) return;
        vc.rows.splice(i, 1); scheduleSave(); break;
      case 'up': [vc.rows[i - 1], vc.rows[i]] = [vc.rows[i], vc.rows[i - 1]]; scheduleSave(); break;
      case 'down': [vc.rows[i + 1], vc.rows[i]] = [vc.rows[i], vc.rows[i + 1]]; scheduleSave(); break;
      case 'delimg': vc.rows[i].imgs.splice(+b.dataset.j, 1); scheduleSave(); break;
      case 'delhead': vc.header[i] = ''; scheduleSave(); break;
      case 'pickimg': pickTarget = { kind: 'row', idx: i }; fileInput.multiple = true; fileInput.click(); return;
      case 'pickhead': pickTarget = { kind: 'header', idx: i }; fileInput.multiple = false; fileInput.click(); return;
      default: return;
    }
    render();
  });
  fileInput.addEventListener('change', async () => {
    const files = [...fileInput.files];
    fileInput.value = '';
    addFiles(files, pickTarget);
  });

  // ลากไฟล์รูปมาวาง / วางรูปจากคลิปบอร์ด (Ctrl+V) ลงแถวที่เลือก — ไม่ต้องกดเลือกไฟล์ทีละรูป
  async function addFiles(files, target) {
    if (!files.length || !target || !vc) return;
    try {
      for (const f of files) {
        const url = await toDataURL(f, 900);
        if (target.kind === 'header') { vc.header = vc.header || ['', '']; vc.header[target.idx] = url; break; }
        vc.rows[target.idx].imgs.push(url);
      }
      scheduleSave(); render();
    } catch (err) { toast('อ่านไฟล์รูปไม่สำเร็จ'); }
  }
  function targetOf(el) {
    const cell = el && el.closest && el.closest('[data-drop]');
    if (!cell) return null;
    const [kind, idx] = cell.dataset.drop.split(':');
    return { kind, idx: +idx };
  }
  let lastRow = null;
  container.addEventListener('focusin', (e) => { const t = e.target.closest('tr[data-row]'); if (t) lastRow = +t.dataset.row; });
  container.addEventListener('dragover', (e) => {
    const t = targetOf(e.target);
    if (t && e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); e.target.closest('[data-drop]').classList.add('vc-drop'); }
  });
  container.addEventListener('dragleave', (e) => { const c = e.target.closest && e.target.closest('[data-drop]'); if (c) c.classList.remove('vc-drop'); });
  container.addEventListener('drop', (e) => {
    const t = targetOf(e.target);
    if (!t) return;
    e.preventDefault();
    addFiles([...e.dataTransfer.files].filter((f) => f.type.startsWith('image/')), t);
  });
  container.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData ? e.clipboardData.files : [])].filter((f) => f.type.startsWith('image/'));
    if (!files.length || lastRow === null || !vc || !vc.rows[lastRow]) return;
    e.preventDefault();
    addFiles(files, { kind: 'row', idx: lastRow });
    toast('วางรูปลงแถว ' + (lastRow + 1) + ' แล้ว');
  });

  function confirmRow(r) {
    const has = r && (r.name || r.detail || r.weight || (r.imgs && r.imgs.length));
    // eslint-disable-next-line no-alert
    return !has || window.confirm('ลบแถว "' + (r.name || 'ไม่มีชื่อ') + '" ?');
  }

  render();
}

/* ------------------------------------------------------------------ */
/* พิมพ์ A4 หน้า-หลัง                                                   */
/* ------------------------------------------------------------------ */
const PRINT_CSS = `
@font-face{font-family:Plex;font-weight:400;src:url(/fonts/ibm-plex-sans-thai-thai-400-normal.woff2)}
@font-face{font-family:Plex;font-weight:400;src:url(/fonts/ibm-plex-sans-thai-latin-400-normal.woff2);unicode-range:U+0000-00FF,U+2000-206F,U+2190-21FF}
@font-face{font-family:Plex;font-weight:600;src:url(/fonts/ibm-plex-sans-thai-thai-600-normal.woff2)}
@font-face{font-family:Plex;font-weight:600;src:url(/fonts/ibm-plex-sans-thai-latin-600-normal.woff2);unicode-range:U+0000-00FF,U+2000-206F,U+2190-21FF}
@font-face{font-family:Plex;font-weight:700;src:url(/fonts/ibm-plex-sans-thai-thai-700-normal.woff2)}
@font-face{font-family:Plex;font-weight:700;src:url(/fonts/ibm-plex-sans-thai-latin-700-normal.woff2);unicode-range:U+0000-00FF,U+2000-206F,U+2190-21FF}
@page{size:A4;margin:0}
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:Plex,sans-serif;color:#1e293b;-webkit-print-color-adjust:exact;print-color-adjust:exact;background:#fff}
.page{width:210mm;height:297mm;padding:8mm 8mm 7mm;display:flex;flex-direction:column;page-break-after:always;break-after:page;overflow:hidden;position:relative}
.page:last-child{page-break-after:auto;break-after:auto}
.navy{background:#1e293b;color:#fff}
.band{display:flex;align-items:stretch;border:1.4px solid #1e293b;height:21mm}
.band .side{writing-mode:vertical-rl;transform:rotate(180deg);font-weight:700;font-size:8.5pt;letter-spacing:1px;display:flex;align-items:center;justify-content:center;width:8mm;text-align:center}
.band .side.std{background:#1e293b;color:#fbbf24}
.band .side.vc{background:#dc2626;color:#fff;font-size:6.6pt;letter-spacing:.3px}
.band .ttl{flex:1;padding:2mm 4mm;display:flex;flex-direction:column;justify-content:center;position:relative;overflow:hidden}
.band .ttl .kicker{font-size:8pt;font-weight:600;color:#64748b}
.band .ttl h1{font-size:19pt;line-height:1.15;font-weight:700}
.band .ttl .stripe{position:absolute;left:0;right:0;bottom:0;height:2.2mm;background:linear-gradient(90deg,#fbbf24 0 72%,#dc2626 72% 100%)}
.band .meta{width:62mm;border-left:1.4px solid #1e293b;display:grid;grid-template-columns:auto 1fr;font-size:7.6pt}
.band .meta div{padding:0 2mm;display:flex;align-items:center;border-bottom:1px solid #cbd5e1}
.band .meta div:nth-child(odd){background:#f1f5f9;color:#475569;font-weight:600}
.band .meta div:nth-child(even){font-weight:700}
.band .meta div:nth-last-child(-n+2){border-bottom:none}
.front .body{flex:1;display:flex;gap:4mm;margin-top:3mm;min-height:0}
.beltbox{flex:0 0 108mm;border:1.4px solid #1e293b;display:flex;flex-direction:column;min-height:0}
.boxh{font-size:8.5pt;font-weight:700;padding:1.2mm 2.5mm;display:flex;justify-content:space-between;align-items:center}
.boxh small{font-weight:400;opacity:.8;font-size:7pt}
.beltimg{flex:1;min-height:0;display:flex;align-items:flex-start;justify-content:center;padding:2mm}
.beltimg img{max-width:100%;max-height:100%;object-fit:contain}
.flow{font-size:6.8pt;color:#64748b;text-align:center;padding:1mm;border-top:1px dashed #cbd5e1}
.right{flex:1;display:flex;flex-direction:column;gap:3mm;min-width:0}
table.steps{width:100%;border-collapse:collapse;font-size:8.6pt;border:1.4px solid #1e293b}
table.steps th{background:#1e293b;color:#fff;font-weight:600;padding:1.4mm 1mm;font-size:7.8pt}
table.steps td{border-top:1px solid #cbd5e1;padding:1.05mm 1.4mm;vertical-align:middle}
table.steps tr:nth-child(even) td{background:#f8fafc}
table.steps td.n{text-align:center;color:#64748b;width:7mm}
table.steps td.p{text-align:center;font-weight:700;width:11mm}
table.steps td.r{text-align:center;width:14mm;color:#475569}
table.steps td.proc{font-weight:600}
table.steps td.proc em{font-style:normal;font-weight:400;color:#94a3b8;font-size:7pt}
.kpis{display:grid;grid-template-columns:1fr 1fr;gap:2mm}
.kpi{border:1.4px solid #1e293b;padding:1.6mm 2.4mm;display:flex;flex-direction:column}
.kpi .l{font-size:7.4pt;font-weight:600}
.kpi .v{font-size:20pt;font-weight:700;line-height:1.05}
.kpi .v small{font-size:8pt;font-weight:600;margin-left:1mm}
.k1{background:#fde047}.k2{background:#fdba74}.k3{background:#bef264}.k4{background:#93c5fd}
.note{border:1.4px dashed #94a3b8;padding:2mm 2.4mm;font-size:7.6pt;color:#475569;flex:1;min-height:18mm}
.note b{color:#1e293b}
.sign{display:grid;grid-template-columns:repeat(3,1fr) 1.25fr;border:1.4px solid #1e293b;margin-top:3mm;font-size:7.4pt;height:17mm;flex:0 0 auto}
.sign>div{border-right:1px solid #cbd5e1;padding:1.2mm 2mm;display:flex;flex-direction:column;justify-content:space-between}
.sign>div:last-child{border-right:none;background:#f8fafc}
.sign .t{font-weight:700}
.sign .ln{border-bottom:1px dotted #64748b;height:4mm}
.sign .d{color:#64748b}
.foot{display:flex;justify-content:space-between;font-size:6.6pt;color:#94a3b8;margin-top:1.5mm;flex:0 0 auto}
.back .hero{border:1.4px solid #1e293b;border-top:none;display:flex;align-items:center;justify-content:center;gap:10mm;padding:2.5mm 0;height:40mm;flex:0 0 auto}
.back .hero figure{height:100%;display:flex;flex-direction:column;align-items:center}
.back .hero figure img{flex:1;min-height:0;max-width:70mm;object-fit:contain}
.back .hero .cap{font-size:7pt;font-weight:700;color:#475569;margin-top:.5mm}
.back .hero .arr{width:16mm;height:7mm;position:relative}
.back .hero .arr:before{content:'';position:absolute;left:0;right:5mm;top:2.3mm;height:2.4mm;background:#dc2626}
.back .hero .arr:after{content:'';position:absolute;right:0;top:0;border-left:6mm solid #dc2626;border-top:3.5mm solid transparent;border-bottom:3.5mm solid transparent}
table.vc{width:100%;border-collapse:collapse;border:1.4px solid #1e293b;border-top:none;table-layout:fixed;flex:0 0 auto}
table.vc th{background:#1e293b;color:#fff;font-weight:700;font-size:10pt;padding:1.5mm;border-left:1px solid #475569;line-height:1.2}
table.vc th small{font-weight:400;font-size:8pt}
table.vc tr.r{height:var(--rh,30mm)}
table.vc td{border-top:1.2px solid #1e293b;border-left:1.2px solid #1e293b;vertical-align:middle;padding:1mm 2mm}
table.vc td.no{text-align:center;font-size:12pt;font-weight:700;background:#f1f5f9}
table.vc td.st .nm{font-weight:700;font-size:10.5pt;line-height:1.25}
table.vc td.st ul{list-style:none;margin-top:.8mm}
table.vc td.st li{font-size:8.2pt;color:#1d4ed8;line-height:1.3;padding-left:3mm;position:relative}
table.vc td.st li:before{content:'•';position:absolute;left:0}
table.vc td.st.wide .nm{font-weight:600;font-size:8.8pt;line-height:1.3}
table.vc td.st.wide.blue .nm{color:#1d4ed8}
table.vc td.wt{text-align:center;font-weight:700;font-size:11pt;line-height:1.3}
table.vc td.wt.long{font-size:8pt;font-weight:600;color:#1d4ed8;text-align:left}
table.vc td.im{padding:.8mm;text-align:center}
table.vc td.im .ims{display:flex;gap:1mm;justify-content:center;align-items:center;height:calc(var(--rh,30mm) - 2mm)}
table.vc td.im img{max-height:100%;max-width:100%;object-fit:contain;min-width:0}
.novc{flex:1;border:1.4px dashed #94a3b8;margin-top:3mm;display:flex;align-items:center;justify-content:center;color:#64748b;font-size:12pt}
@media screen{body{background:#e2e8f0}.page{margin:6mm auto;background:#fff;box-shadow:0 2px 10px rgba(0,0,0,.2)}}
`;

function lineOf(title) {
  const m = String(title || '').match(/\((ไลน์\s*\d+)\)/);
  return m ? m[1] : '';
}
const br = (s) => String(s || '').split('\n').map((x) => x.trim()).filter(Boolean).map(esc).join('<br>');
function bullets(s) {
  const li = String(s || '').split('\n').map((x) => x.trim().replace(/^[•·]\s*/, '')).filter(Boolean).map((x) => `<li>${esc(x)}</li>`).join('');
  return li ? `<ul>${li}</ul>` : '';
}

function band(kind, title, m, page) {
  const meta = [
    ['รหัสสินค้า', m.code || '—'],
    ['หมวด / ไลน์', [m.category, lineOf(m.title)].filter(Boolean).join(' · ') || '—'],
    ['อ้างอิง WI', m.ref || '—'],
    ['หน้า', `${page}/2 · ${page === 1 ? 'ด้านหน้า' : 'ด้านหลัง'}`],
  ].map(([a, b]) => `<div>${esc(a)}</div><div>${esc(b)}</div>`).join('');
  const side = kind === 'std' ? '<div class="side std">STD LINE</div>' : '<div class="side vc">VISUAL CONTROL</div>';
  const kicker = kind === 'std' ? 'มาตรฐานตำแหน่งบรรจุ — สายพาน' : 'มาตรฐานการบรรจุ (Visual Control)';
  return `<div class="band">${side}<div class="ttl"><div class="kicker">${kicker}</div><h1>${esc(title)}</h1><div class="stripe"></div></div><div class="meta">${meta}</div></div>`;
}

function signRow(label, value) {
  const cells = ['จัดทำ', 'ตรวจสอบ', 'อนุมัติ'].map((t) => `<div><span class="t">${t}</span><span class="ln"></span><span class="d">วันที่ ____/____/____</span></div>`).join('');
  return `<div class="sign">${cells}<div><span class="t">${esc(label)}</span><span class="d">${esc(value)}</span></div></div>`;
}

function frontPage(m) {
  const rows = m.steps.filter((s) => s && (s.process || s.people)).map((s, i) => {
    const pos = s.position && s.position !== 'พนักงาน' ? ` <em>(${esc(s.position)})</em>` : '';
    return `<tr><td class="n">${i + 1}</td><td class="proc">${esc(s.process)}${pos}</td><td class="p">${esc(s.people === '' ? '—' : s.people)}</td><td class="r">${esc(s.rate || '—')}</td></tr>`;
  }).join('');
  const dash = (v) => (v === '' || v === null || v === undefined ? '—' : v);
  return `<section class="page front">
    ${band('std', m.title, m, 1)}
    <div class="body">
      <div class="beltbox"><div class="boxh navy">โครงสายพาน + ตำแหน่งพนักงาน <small>ไม้กั้น = แถบดำ · ลูกศรแดง = ทิศทาง</small></div>
        <div class="beltimg">${m.beltImg ? `<img src="${m.beltImg}">` : ''}</div>
        <div class="flow">▼ ทิศทางสายพาน: หัวไลน์ (บน) → ท้ายไลน์ (ล่าง)</div></div>
      <div class="right">
        <table class="steps"><thead><tr><th>#</th><th style="text-align:left">กระบวนการ</th><th>คน</th><th>Rate</th></tr></thead><tbody>${rows}</tbody></table>
        <div class="kpis">
          <div class="kpi k1"><span class="l">พนักงานรวม</span><span class="v">${esc(dash(m.people))}<small>คน</small></span></div>
          <div class="kpi k4"><span class="l">Rate บรรจุ</span><span class="v">${esc(dash(m.rate))}<small>pc/hr</small></span></div>
          <div class="kpi k2"><span class="l">ความเร็วสายพาน</span><span class="v">${esc(dash(m.speed))}<small>Hz</small></span></div>
          <div class="kpi k3"><span class="l">จำนวนไม้กั้น</span><span class="v">${esc(dash(m.bars))}<small>pc</small></span></div>
        </div>
        <div class="note"><b>จุดควบคุมสำคัญ / หมายเหตุ</b><br>ดูวิธีบรรจุ น้ำหนัก และภาพมาตรฐานแต่ละส่วนที่ <b>ด้านหลัง (Visual Control)</b></div>
      </div>
    </div>
    ${signRow('สถานะในระบบ STD Line', m.verifiedText || '—')}
    <div class="foot"><span>พิมพ์จากระบบ STD Line · ${esc(m.printDate)}</span><span>เอกสารควบคุม — หากข้อมูลเปลี่ยนให้พิมพ์ใหม่จากระบบ</span></div>
  </section>`;
}

function backPage(m) {
  const vc = m.vc;
  if (!vc) {
    return `<section class="page back">${band('vc', m.title, m, 2)}<div class="novc">เมนูนี้ยังไม่มีข้อมูล Visual Control</div>
      ${signRow('อ้างอิงจากเอกสาร', '—')}<div class="foot"><span>Visual Control</span><span>ด้านหน้า: STD Line — ${esc(m.title)}</span></div></section>`;
  }
  const h = vc.header || [];
  const hero = h[0] || h[1]
    ? `<div class="hero">${h[0] ? `<figure><img src="${esc(h[0])}"><div class="cap">ก่อนปิดฝา</div></figure>` : ''}${h[0] && h[1] ? '<div class="arr"></div>' : ''}${h[1] ? `<figure><img src="${esc(h[1])}"><div class="cap">สินค้าสำเร็จ</div></figure>` : ''}</div>`
    : '';
  const trs = (vc.rows || []).map((r, i) => {
    const imgs = (r.imgs || []).map((src) => `<img src="${esc(src)}">`).join('');
    const no = `<td class="no">${i + 1}</td>`;
    if (r.layout === 'imgwide') {
      return `<tr class="r">${no}<td class="st wide"><div class="nm">${br(r.name)}</div>${bullets(r.detail)}</td><td class="im" colspan="2"><div class="ims">${imgs}</div></td></tr>`;
    }
    if (r.layout === 'textwide') {
      return `<tr class="r">${no}<td class="st wide blue" colspan="2"><div class="nm">${br(r.name)}</div>${bullets(r.detail)}</td><td class="im"><div class="ims">${imgs}</div></td></tr>`;
    }
    const w = r.weight || '';
    return `<tr class="r">${no}<td class="st"><div class="nm">${esc(r.name)}</div>${bullets(r.detail)}</td><td class="wt${w.length > 40 ? ' long' : ''}">${br(w)}</td><td class="im"><div class="ims">${imgs}</div></td></tr>`;
  }).join('');
  return `<section class="page back">
    ${band('vc', vc.title || m.title, m, 2)}
    ${hero}
    <table class="vc"><colgroup><col style="width:9%"><col style="width:37%"><col style="width:22%"><col style="width:32%"></colgroup>
      <thead><tr><th>ลำดับ</th><th>ขั้นตอน / ส่วนประกอบ</th><th>น้ำหนักบรรจุ<br><small>(กรัม)</small></th><th>ภาพตัวอย่างมาตรฐาน</th></tr></thead>
      <tbody>${trs}</tbody></table>
    <div style="flex:1"></div>
    ${signRow('อ้างอิงจากเอกสาร', vc.ref || '—')}
    <div class="foot"><span>Visual Control · ${esc(vc.title || m.title)}</span><span>ด้านหน้า: STD Line — ${esc(m.title)}</span></div>
  </section>`;
}

// ย่อความสูงแถวของด้านหลังจนลงหน้าเดียว (เมนูที่มีหลายขั้นตอน เช่น บะหมี่เย็น 12 แถว)
const FIT_SCRIPT = `
document.querySelectorAll('.page.back').forEach(function(pg){
  var hero = pg.querySelector('.hero');
  for (var rh = 34; rh >= 11; rh -= 0.5) {
    pg.style.setProperty('--rh', rh + 'mm');
    if (hero) hero.style.height = Math.max(26, Math.min(40, rh * 1.3)) + 'mm';
    if (pg.scrollHeight <= pg.clientHeight + 1) break;
  }
});`;

export function buildPrintHtml(menus) {
  const pages = menus.map((m) => frontPage(m) + backPage(m)).join('');
  const title = menus.length === 1 ? menus[0].title : 'STD Line + Visual Control';
  return `<!doctype html><html lang="th"><head><meta charset="utf-8"><base href="${location.origin}/"><title>${esc(title)}</title><style>${PRINT_CSS}</style></head><body>${pages}</body></html>`;
}

// พิมพ์ผ่าน iframe ที่ซ่อนไว้ (ไม่โดน popup blocker) — รอรูปและฟอนต์โหลดครบก่อนเรียก print()
export async function printMenus(menus) {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  doc.open(); doc.write(buildPrintHtml(menus)); doc.close();
  // iframe ซ่อนอยู่ ต้องให้มีขนาดจริงตอนวัด ไม่งั้นการย่อแถวจะคำนวณผิด
  frame.style.width = '210mm'; frame.style.height = '297mm';
  const imgs = [...doc.images].map((im) => (im.complete ? null : new Promise((r) => { im.onload = im.onerror = r; }))).filter(Boolean);
  await Promise.race([Promise.all(imgs), new Promise((r) => setTimeout(r, 15000))]);
  try { await doc.fonts.ready; } catch (e) { /* ignore */ }
  const s = doc.createElement('script'); s.textContent = FIT_SCRIPT; doc.body.appendChild(s);
  await new Promise((r) => setTimeout(r, 150));
  frame.contentWindow.focus();
  frame.contentWindow.print();
  setTimeout(() => frame.remove(), 60000);
}
