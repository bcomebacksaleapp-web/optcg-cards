// ---- shim: storage แบบ extension → localStorage (เก็บในเครื่องเท่านั้น) ----
const PFX = 'optcg:';
const ext = {
  url: (p) => p,
  storage: { local: {
    async get(keys) {
      const ks = typeof keys === 'string' ? [keys] : keys;
      const out = {};
      ks.forEach((k) => { try { const v = localStorage.getItem(PFX + k); if (v !== null) out[k] = JSON.parse(v); } catch (e) {} });
      return out;
    },
    async set(o) { for (const [k, v] of Object.entries(o)) { try { localStorage.setItem(PFX + k, JSON.stringify(v)); } catch (e) {} } },
  } },
};
// ข้อมูลการ์ด: snapshot จาก optcgapi.com (API ไม่เปิด CORS → แนบไฟล์ไว้กับแอป อัปเดตด้วยสคริปต์)
const SRC = 'cards.json';
const IMG_BASE = 'https://optcgapi.com/media/static/Card_Images/';
const $ = (id) => document.getElementById(id);
let cards = [], byId = new Map(), byBase = new Map(), SETS = {}, KW = [], dataInfo = {};
// รูปต้นฉบับ ~200KB และโฮสต์ช้า → ย่อผ่าน wsrv.nl (webp กว้าง 320px ~40KB, เปิด CORS) แล้วเก็บใน Cache API; ถ้าใช้ไม่ได้ค่อยโหลดต้นฉบับ
const IMG_ORIG = (id) => { const c = byId.get(id) || (byBase.get(id) || [])[0]; const f = (c && c.img) || id; return /^https?:/.test(f) ? f : IMG_BASE + f + '.jpg'; };
const IMG = (id) => 'https://wsrv.nl/?url=' + encodeURIComponent(IMG_ORIG(id).replace(/^https:\/\//, '')) + '&w=320&output=webp&q=80';

const MAX_COPIES = 4; // ต่อเลขการ์ด ในเด็ค
const DECK_SIZE = 50; // ไม่นับ Leader
const COLORS = { Red: 'แดง', Green: 'เขียว', Blue: 'น้ำเงิน', Purple: 'ม่วง', Black: 'ดำ', Yellow: 'เหลือง' };
const TYPES = { Leader: 'ลีดเดอร์', Character: 'ตัวละคร', Event: 'อีเวนต์', Stage: 'สเตจ' };
const nm = (c) => c.name;
const ds = (c) => c.text || '';
const stat = (c) => c.type === 'Leader'
  ? `Life ${c.life ?? '-'} · Power ${c.power ?? '-'}`
  : `Cost ${c.cost ?? '-'}` + (c.power != null ? ` · Power ${c.power}` : '') + (c.counter ? ` · Counter +${c.counter}` : '');
const toRow = (c, i) => ({
  no: i + 1, id: c.defId, base: c.base, qty: qty(c.defId), name: c.name, type: c.type, color: (c.color || []).join('/'),
  cost: c.cost ?? '', power: c.power ?? '', life: c.life ?? '', counter: c.counter ?? '', attribute: c.attr || '', traits: c.traits || '',
  rarity: c.rarity, set: c.set, set_name: (SETS[c.set] || {}).name || '', parallel: c.alt ? 'yes' : '', price_usd: c.price ?? '', text: c.text || '', image: IMG_ORIG(c.defId),
});

async function load(force) {
  $('status').textContent = 'กำลังโหลด…';
  try {
    const r = await fetch(SRC, force ? { cache: 'reload' } : {});
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    if (!j || !Array.isArray(j.cards) || j.cards.length < 1000) throw new Error('ข้อมูลผิดปกติ'); // กันข้อมูลว่าง
    setData(j);
    done();
  } catch (e) {
    $('status').textContent = 'ผิดพลาด: ' + e.message;
  }
}
function setData(j) {
  cards = j.cards; SETS = j.sets || {}; KW = j.keywords || []; dataInfo = { source: j.source, fetched: j.fetched };
  byId = new Map(cards.map((c) => [c.defId, c]));
  byBase = new Map();
  cards.forEach((c) => { if (!byBase.has(c.base)) byBase.set(c.base, []); byBase.get(c.base).push(c); });
  byBase.forEach((l) => l.sort((a, b) => (a.alt ? 1 : 0) - (b.alt ? 1 : 0) || a.rank - b.rank));
}

// แคชรูปการ์ดถาวรในเครื่อง (Cache API) → เปิดครั้งต่อไป/ออฟไลน์ไม่ต้องโหลดใหม่
const ART_CACHE = 'optcg-card-art-v2';
let imgCache;
const isImg = (r) => r && r.ok && /^image\//.test(r.headers.get('content-type') || '');
async function fetchArt(id) {
  imgCache ||= await caches.open(ART_CACHE);
  const url = IMG(id);
  let res = await imgCache.match(url);
  if (isImg(res)) return res;
  const net = await fetch(url);
  if (!isImg(net)) throw new Error('img ' + net.status);
  await imgCache.put(url, net.clone());
  return net;
}
async function cachedImg(img, id) {
  // ไม่ลบการ์ดทิ้งเมื่อรูปโหลดไม่ได้: ลองรูปย่อ → ต้นฉบับ → ซ่อนเฉพาะรูป
  const direct = () => { img.onerror = () => { img.onerror = () => { img.style.visibility = 'hidden'; }; img.src = IMG_ORIG(id); }; img.src = IMG(id); };
  try {
    const blobUrl = URL.createObjectURL(await (await fetchArt(id)).blob());
    img.onload = () => URL.revokeObjectURL(blobUrl);
    img.onerror = () => { URL.revokeObjectURL(blobUrl); direct(); };
    img.src = blobUrl;
  } catch (e) { direct(); }
}
// 🔍 ซูมดูการ์ดเต็มจอ: แสดงรูปย่อที่มีอยู่ทันที แล้วสลับเป็นรูปละเอียด (กว้าง 900px) เมื่อโหลดเสร็จ; แตะรูป = ขยาย 2 เท่า/ย่อกลับ
const IMG_HI = (id) => IMG(id).replace('&w=320', '&w=900').replace('&q=80', '&q=88');
function zoomCard(c) {
  const old = $('zoom'); if (old) old._close();
  const ov = document.createElement('div'); ov.id = 'zoom'; ov.className = 'zoomBg';
  const x = document.createElement('button'); x.className = 'zoomX'; x.textContent = '✕'; x.title = 'ปิด';
  const tip = document.createElement('div'); tip.className = 'zoomTip'; tip.textContent = `${c.name} · ${c.defId} — แตะรูปเพื่อขยาย/ย่อ`;
  const box = document.createElement('div'); box.className = 'zoomBox';
  const img = document.createElement('img'); img.alt = c.name; cachedImg(img, c.defId);
  const hi = new Image(); hi.onload = () => { img.onerror = null; img.src = hi.src; }; hi.src = IMG_HI(c.defId);
  img.onclick = (e) => { e.stopPropagation(); box.classList.toggle('big'); };
  box.append(img); ov.append(x, tip, box);
  const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); ov._close(); } };
  ov._close = () => { document.removeEventListener('keydown', esc, true); ov.remove(); if (!$('sheet')) document.body.classList.remove('noscroll'); };
  x.onclick = ov._close; ov.onclick = (e) => { if (e.target === ov || e.target === box) ov._close(); };
  document.addEventListener('keydown', esc, true);
  document.body.append(ov); document.body.classList.add('noscroll'); x.focus();
}
const zoomBtn = (c) => { const b = document.createElement('button'); b.className = 'zoomBtn'; b.textContent = '🔍'; b.title = 'ซูมดูการ์ด'; b.onclick = (e) => { e.stopPropagation(); zoomCard(c); }; return b; };
// ปุ่มเก็บรูปล่วงหน้า: การ์ดในคลัง + รายการโปรด + เด็คเมต้า (หรือทั้งหมด) ทีละ 6 รูป
let preRunning = false;
async function precacheArt(all) {
  if (preRunning) { preRunning = false; return; }
  const ids = new Set();
  if (all) cards.forEach((c) => ids.add(c.defId));
  else {
    owned.forEach((_, id) => ids.add(id)); favs.forEach((id) => ids.add(id));
    (decks || []).forEach((d) => [d.leader, ...d.ids.map((x) => x.id)].forEach((b) => byBase.has(b) && ids.add(byBase.get(b)[0].defId)));
  }
  const list = [...ids].filter((id) => byId.has(id));
  imgCache ||= await caches.open(ART_CACHE);
  const todo = [];
  for (const id of list) if (!isImg(await imgCache.match(IMG(id)))) todo.push(id);
  const btn = $('precache'), msg = $('artMsg');
  let ok = 0, bad = 0;
  preRunning = true; btn.textContent = '⏸ หยุดเก็บรูป';
  try { navigator.storage && navigator.storage.persist && await navigator.storage.persist(); } catch (e) {}
  const worker = async () => {
    while (preRunning && todo.length) {
      const id = todo.shift();
      try { await fetchArt(id); ok++; } catch (e) { bad++; }
      msg.textContent = `กำลังเก็บรูป ${ok + bad}/${ok + bad + todo.length}` + (bad ? ` (ไม่สำเร็จ ${bad})` : '');
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  const stopped = !preRunning;
  preRunning = false; btn.textContent = '📥 เก็บรูปไว้ในเครื่อง';
  msg.textContent = (stopped ? 'หยุดแล้ว: ' : 'เสร็จแล้ว: ') + `เก็บใหม่ ${ok} รูป · มีอยู่แล้ว ${list.length - ok - bad - todo.length}` + (bad ? ` · ไม่สำเร็จ ${bad} (ลองกดใหม่)` : '') + ` จาก ${list.length} รูป`;
  artInfo();
}
async function artInfo() {
  try {
    const n = (await (await caches.open(ART_CACHE)).keys()).length;
    const est = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : null;
    $('artInfo').textContent = `รูปในเครื่อง ${n}/${cards.length}` + (est ? ` · ใช้พื้นที่ ${(est.usage / 1048576).toFixed(0)} MB` : '');
  } catch (e) { $('artInfo').textContent = 'เบราว์เซอร์นี้เก็บรูปไม่ได้'; }
}
caches.delete('optcg-card-art-v1').catch(() => {});

const TH = {
  'On Play': 'เมื่อลงสนาม (On Play)', Trigger: 'ทริกเกอร์ (Trigger)', 'Activate: Main': 'ใช้ในเฟสหลัก (Activate: Main)', Blocker: 'บล็อกเกอร์ (Blocker)',
  'Once Per Turn': 'เทิร์นละครั้ง (Once Per Turn)', 'When Attacking': 'เมื่อโจมตี (When Attacking)', Main: 'อีเวนต์เฟสหลัก (Main)', 'DON!! xN': 'ติด DON!! (DON!! xN)',
  Counter: 'เคาน์เตอร์อีเวนต์ (Counter)', 'On K.O.': 'เมื่อถูก K.O. (On K.O.)', Rush: 'โจมตีได้ทันที (Rush)', 'Your Turn': 'ในเทิร์นเรา (Your Turn)',
  "Opponent's Turn": 'ในเทิร์นคู่แข่ง (Opponent\'s Turn)', 'End of Your Turn': 'จบเทิร์นเรา (End of Your Turn)', "On Your Opponent's Attack": 'เมื่อคู่แข่งโจมตี',
  'Double Attack': 'ทำดาเมจ 2 (Double Attack)', Banish: 'เนรเทศ (Banish)', 'no ability': 'ไม่มีความสามารถ',
};
const keywords = (c) => new Set(c.kw && c.kw.length ? c.kw : c.text ? [] : ['no ability']);

function fillSelects() {
  const count = {};
  cards.forEach((c) => keywords(c).forEach((k) => (count[k] = (count[k] || 0) + 1)));
  const kw = $('kw'); kw.length = 1;
  Object.keys(count).sort((a, b) => count[b] - count[a]).forEach((k) => kw.add(new Option(`${TH[k] || k} · ${count[k]}`, k)));
  const series = $('series'); series.length = 1;
  Object.entries(SETS).sort((a, b) => b[1].rank - a[1].rank).forEach(([id, s]) => series.add(new Option(`${id} ${s.name}`, id)));
  const rar = $('rarity'); rar.length = 1;
  const RO = ['L', 'SEC', 'SR', 'R', 'UC', 'C', 'SP', 'TR', 'PR', 'P'];
  [...new Set(cards.map((c) => c.rarity))].sort((a, b) => (RO.indexOf(a) + 99) % 99 - (RO.indexOf(b) + 99) % 99).forEach((r) => rar.add(new Option(r, r)));
}

// ---------- คลัง: เก็บจำนวนใบ (Map defId → qty) ----------
let owned = new Map();
let favs = new Set();
let view = 'all';
let mode = 'list';
let page = 0;
const PER_PAGE = 9; // อัลบั้ม 3x3 ต่อหน้า
const LIST_PER_PAGE = 50;
let dir = 0;
const qty = (id) => owned.get(id) || 0;
const ownedObj = () => Object.fromEntries(owned);
const ownedTotal = () => { let n = 0; owned.forEach((q) => (n += q)); return n; };
// จำนวนที่มีของ "เลขการ์ด" (รวมทุกลาย/พาราเรล) ใช้คำนวณเด็ค
const baseQty = (base) => (byBase.get(base) || []).reduce((s, c) => s + qty(c.defId), 0);
const setQty = (id, q) => { q = Math.max(0, Math.min(MAX_COPIES, q | 0)); if (q) owned.set(id, q); else owned.delete(id); };
const saveFavs = () => { ext.storage.local.set({ favs: [...favs] }); window.Cloud && Cloud.changed(); };
const updFavN = () => { $('favN').textContent = favs.size; };
const saveOwned = () => { ext.storage.local.set({ owned: ownedObj() }); window.Cloud && Cloud.changed(); };
const updOwnedN = () => ($('ownedN').textContent = owned.size + (ownedTotal() !== owned.size ? ` · ${ownedTotal()} ใบ` : ''));
// ให้ cloud.js อ่าน/เขียนคลัง (o = {id: qty}, f = [id])
window.SnapState = {
  get: () => ({ o: ownedObj(), f: [...favs] }),
  apply(o, f) { snap(); owned = new Map(Object.entries(o || {}).filter(([, q]) => q > 0)); favs = new Set(f); ext.storage.local.set({ owned: ownedObj(), favs: [...favs] }); updOwnedN(); updFavN(); render(); },
};
// ย้อนการแก้ไขคลัง: snapshot ก่อนแก้ 20 ครั้งล่าสุด
let undoStack = [];
function snap() {
  undoStack.push(ownedObj());
  if (undoStack.length > 20) undoStack.shift();
  ext.storage.local.set({ undo: undoStack });
  updUndo();
}
function updUndo() { $('undo').disabled = !undoStack.length; $('undo').textContent = '↶ ย้อน' + (undoStack.length ? ` (${undoStack.length})` : ''); }

// ---------- จัดเด็คจากคลัง ----------
// คะแนน heuristic: พลังเทียบคอสต์ + counter + โบนัสคีย์เวิร์ด
function score(c) {
  const k = keywords(c), t = c.text || '';
  let s;
  if (c.type === 'Character') s = (c.power || 0) / 1000 - (c.cost || 0) + 1 + (c.counter || 0) / 1000 * 0.8;
  else if (c.type === 'Event') s = 1.2 - (c.cost || 0) * 0.2 + (k.has('Counter') ? 0.8 : 0);
  else s = 0.6;
  if (k.has('Blocker')) s += 0.5;
  if (k.has('Rush')) s += 0.4;
  if (k.has('On Play')) s += 0.4;
  if (k.has('Trigger')) s += 0.3;
  if (/draw|add up to 1 .* to your hand/i.test(t)) s += 0.4;
  if (/K\.O\. up to/i.test(t)) s += 0.4;
  return s;
}
const shareColor = (c, leader) => (c.color || []).some((x) => (leader.color || []).includes(x));
function deckFor(leader) {
  const pool = [];
  byBase.forEach((list, base) => {
    const c = list[0];
    if (c.type === 'Leader' || !shareColor(c, leader)) return;
    const n = Math.min(baseQty(base), MAX_COPIES);
    if (n) pool.push({ c, n, s: score(c) });
  });
  pool.sort((a, b) => b.s - a.s);
  const target = { 0: 2, 1: 8, 2: 10, 3: 8, 4: 8, 5: 6, 6: 4, 7: 4 }; // กราฟคอสต์ 50 ใบ (7 = 7+)
  const take = new Map(), have = {};
  let total = 0;
  for (const p of pool) {
    const b = Math.min(p.c.cost || 0, 7);
    const room = Math.min(p.n, (target[b] || 0) - (have[b] || 0), DECK_SIZE - total);
    if (room > 0) { take.set(p.c.base, room); have[b] = (have[b] || 0) + room; total += room; }
  }
  for (const p of pool) { // เติมให้ครบ 50 ด้วยใบที่ยังเหลือ
    if (total >= DECK_SIZE) break;
    const add = Math.min(p.n - (take.get(p.c.base) || 0), DECK_SIZE - total);
    if (add > 0) { take.set(p.c.base, (take.get(p.c.base) || 0) + add); total += add; }
  }
  let sc = 0; take.forEach((n, b) => (sc += n * score(byBase.get(b)[0])));
  return { leader, take, total, sc };
}
function buildDeck() {
  const leaders = [...new Set(cards.filter((c) => c.type === 'Leader' && qty(c.defId) > 0).map((c) => c.base))].map((b) => byBase.get(b)[0]);
  if (!leaders.length) { $('deck').textContent = 'ต้องมี Leader ในคลังอย่างน้อย 1 ใบ'; return; }
  const best = leaders.map(deckFor).sort((a, b) => b.total - a.total || b.sc - a.sc)[0];
  const wrap = document.createElement('div');
  wrap.append(`เด็คแนะนำ: Leader ${best.leader.name} (${best.leader.base}, ${(best.leader.color || []).map((x) => COLORS[x]).join('/')}) · ${best.total}/${DECK_SIZE} ใบ` + (best.total < DECK_SIZE ? ` — ขาด ${DECK_SIZE - best.total} ใบ (การ์ดสีนี้ในคลังยังไม่พอ)` : '') + (leaders.length > 1 ? ` · เทียบ ${leaders.length} Leader ที่มี` : '') + ': ');
  [...best.take].map(([b, n]) => [byBase.get(b)[0], n]).sort((a, b) => (a[0].cost || 0) - (b[0].cost || 0) || a[0].name.localeCompare(b[0].name)).forEach(([c, n]) => {
    const s = document.createElement('span'); s.className = 'chip'; s.textContent = `${n}× ${c.cost ?? 0}💰 ${c.name}`; s.title = c.base; wrap.append(s);
  });
  const sh = document.createElement('div'); sh.className = 'shape'; sh.textContent = 'โครงสร้าง: ' + shapeLine(shapeOf([...best.take].map(([id, q]) => ({ id, qty: q })))) + ' · + DON!! 10 ใบ (แยก)';
  wrap.append(sh);
  $('deck').replaceChildren(wrap);
}

// ---------- เทียร์ (ต่อ Leader) + เด็คเมต้า ----------
let tiers = {}; // leaderBase -> {tier}
let cardTier = {}; // base -> tier ดีที่สุดของเด็คเมต้าที่ใช้การ์ดนี้
const TRANK = { 'Tier 1': 1, 'Tier 2': 2, 'Tier 3': 3 };
async function loadTiers() {
  try {
    const j = await (await fetch('tiers-leader.json')).json();
    tiers = {}; Object.entries(j.tiers).forEach(([id, t]) => (tiers[id] = { tier: t }));
  } catch (e) { /* ไม่มีเทียร์ก็ใช้ส่วนอื่นได้ */ }
  await loadDecks();
  try { renderDeckNote(); } catch (e) {}
  cardTier = {};
  (decks || []).filter((d) => !isOld(d)).forEach((d) => {
    const t = (tiers[d.leader] || {}).tier; if (!t) return;
    [d.leader, ...d.ids.map((x) => x.id)].forEach((b) => { if (!cardTier[b] || TRANK[t] < TRANK[cardTier[b]]) cardTier[b] = t; });
  });
}
const tierOf = (c) => cardTier[c.base] || '-';

// เด็คเมต้าจากหลายแหล่ง (onepiece.gg / optcg.one / opmetagame / Limitless) — ดู tools/scrape_meta.py
let decks = null, deckMeta = null, SRCS = {}, LEADERS = {};
let recSrc = 'cur'; // cur = ทุกแหล่งที่เป็นเมต้าปัจจุบัน, all = รวมแหล่งเก่า, หรือคีย์แหล่ง
const isOld = (d) => !!(SRCS[d.src] || {}).old;
const KIND = { list: 'ลิสต์ทัวร์', ranked: 'ลิสต์ ranked', core: 'การ์ดแกนหลัก' };
const srcLabel = (k) => (SRCS[k] || {}).label || k;
async function loadDecks() {
  if (decks) return decks;
  try {
    const j = await (await fetch(ext.url('decks-meta.json'))).json();
    SRCS = j.sources || {}; LEADERS = j.leaders || {};
    deckMeta = { fetched: j.fetched };
    decks = j.decks.map((d) => ({ ...d }));
  } catch (e) { decks = null; }
  return decks;
}
// tier ของ Leader แยกตามแหล่ง เช่น "gg A · opm S"
const leaderTiers = (b) => { const e = LEADERS[b]; if (!e) return ''; return Object.entries(e.tier || {}).map(([k, t]) => `${srcLabel(k)} ${t}`).join(' · '); };

function done() { fillSelects(); render(); artInfo(); }

const inRange = (v, f) => !f || (v != null && (f.endsWith('+') ? v >= +f.slice(0, -1) : v === +f));
const relTs = (c) => c.rank || 0;
const setLabel = (c) => `${c.set} ${(SETS[c.set] || {}).name || ''}`.trim();
const SORTS = {
  new: (a, b) => relTs(b) - relTs(a) || a.base.localeCompare(b.base) || (a.alt ? 1 : 0) - (b.alt ? 1 : 0) || a.defId.localeCompare(b.defId),
  old: (a, b) => relTs(a) - relTs(b) || a.base.localeCompare(b.base) || a.defId.localeCompare(b.defId),
  name: (a, b) => a.name.localeCompare(b.name) || a.defId.localeCompare(b.defId),
  cost: (a, b) => (a.cost ?? -1) - (b.cost ?? -1) || (a.power || 0) - (b.power || 0) || a.defId.localeCompare(b.defId),
  price: (a, b) => (b.price || 0) - (a.price || 0),
};

function filtered() {
  const q = $('q').value.trim().toLowerCase();
  const kw = $('kw').value, sr = $('series').value, col = $('color').value, ty = $('ctype').value, ra = $('rarity').value, va = $('variant').value;
  const pw = $('power').value;
  const out = cards.filter((c) => {
    if (!inRange(c.cost, $('cost').value)) return false;
    if (pw && !inRange(c.power == null ? null : c.power / 1000, pw)) return false;
    if (kw && !keywords(c).has(kw)) return false;
    if (sr && c.set !== sr) return false;
    if (col === 'multi') { if ((c.color || []).length < 2) return false; } else if (col && !(c.color || []).includes(col)) return false;
    if (ty && c.type !== ty) return false;
    if (ra && c.rarity !== ra) return false;
    if (va === 'base' && c.alt) return false;
    if (va === 'alt' && !c.alt) return false;
    if (view === 'fav' && !favs.has(c.defId)) return false;
    if (view === 'own' && !qty(c.defId)) return false;
    const tf = $('tier').value;
    if (tf && tierOf(c) !== tf) return false;
    return !q || c.name.toLowerCase().includes(q) || (c.text || '').toLowerCase().includes(q) || c.defId.toLowerCase().includes(q) || (c.traits || '').toLowerCase().includes(q);
  });
  const s = SORTS[$('sort').value];
  return s ? out.sort(s) : out;
}

// โหลดรูปเมื่อเลื่อนมาใกล้เท่านั้น
const io = new IntersectionObserver((es) => es.forEach((e) => {
  if (!e.isIntersecting) return;
  io.unobserve(e.target);
  cachedImg(e.target, e.target.dataset.id);
}), { rootMargin: '600px' });

// ---------- แนะนำการ์ดที่ควรเสริม ----------
const nameOf = (b) => { const c = (byBase.get(b) || [])[0]; return c ? c.name : 'การ์ดโปรโม ' + b + ' (ไม่มีในฐานข้อมูล)'; };
const priceOf = (b) => { const l = (byBase.get(b) || []).filter((c) => c.price != null); return l.length ? Math.min(...l.map((c) => c.price)) : null; };
const usd = (v) => '$' + v.toFixed(2);
function analyze() {
  const use = decks.filter((d) => recSrc === 'all' || (recSrc === 'cur' ? !isOld(d) : d.src === recSrc));
  const perLeader = {}; use.forEach((d) => (perLeader[d.leader] = (perLeader[d.leader] || 0) + 1));
  const rows = use.map((d) => {
    const need = [{ id: d.leader, qty: 1 }, ...d.ids];
    const miss = need.map((x) => ({ id: x.id, qty: x.qty, n: Math.max(0, Math.min(x.qty, MAX_COPIES) - baseQty(x.id)) })).filter((x) => x.n > 0);
    const total = need.reduce((s, x) => s + x.qty, 0);
    const missN = miss.reduce((s, x) => s + x.n, 0);
    const cost = miss.reduce((s, x) => s + (priceOf(x.id) || 0) * x.n, 0);
    // น้ำหนักเด็ค = คะแนน tier รวมของ Leader (S4 A3 B2 C1) หารด้วยจำนวนลิสต์ของ Leader เดียวกัน (กันนับซ้ำ)
    const L0 = LEADERS[d.leader] || {};
    const lw = Math.max(L0.score || 0, Math.sqrt(Math.max(...Object.values(L0.share || { x: d.share || 0.5 }))) / 2, 0.3);
    return { ...d, need, miss, missN, total, have: total - missN, cost, tier: (tiers[d.leader] || {}).tier, w: lw / perLeader[d.leader] };
  });
  // คะแนนการ์ด: รวมจากเด็คที่ขาดใบนี้ (ต่อจำนวนใบที่ขาด) ยิ่งเด็คนิยม/ยิ่งขาดน้อยยิ่งได้มาก
  const sc = {};
  rows.forEach((d) => d.miss.forEach((x) => {
    const e = (sc[x.id] ||= { id: x.id, score: 0, decks: [], unlock: [], copies: 0 });
    e.score += d.w * x.n / d.missN;
    e.copies = Math.max(e.copies, x.n);
    e.decks.push(d.name);
    if (d.missN <= 8) e.unlock.push(d.name);
  }));
  const picks = Object.values(sc).map((e) => { const t = cardTier[e.id]; return { ...e, tier: t, score: e.score * (t === 'Tier 1' ? 1.3 : t === 'Tier 2' ? 1.15 : 1) }; }).sort((a, b) => b.score - a.score);
  return { rows: rows.sort((a, b) => a.missN / a.total - b.missN / b.total || b.w - a.w), picks, n: use.length };
}

const deckInfo = (r) => [srcLabel(r.src) + ((SRCS[r.src] || {}).old ? ' (เมต้าเก่า)' : ''), KIND[r.kind] || '', r.wr != null ? `WR ${r.wr}%` + (r.games ? ` (${r.games} เกม)` : '') : '', r.share != null ? `ใช้ ${r.share}%` : ''].filter(Boolean).join(' · ');
// ---------- โครงสร้างเด็ค ----------
// นับประเภท / counter / คีย์เวิร์ด / กราฟคอสต์ ของลิสต์ (ไม่รวม Leader)
function shapeOf(ids) {
  const s = { n: 0, Character: 0, Event: 0, Stage: 0, c0: 0, c1k: 0, c2k: 0, cev: 0, trig: 0, block: 0, curve: {}, uniq: ids.length, four: 0 };
  ids.forEach((x) => {
    const c = (byBase.get(x.id) || [])[0]; if (!c) return;
    s.n += x.qty; s[c.type] = (s[c.type] || 0) + x.qty;
    if (x.qty >= 4) s.four++;
    if (c.type === 'Character') { if (c.counter === 2000) s.c2k += x.qty; else if (c.counter === 1000) s.c1k += x.qty; else s.c0 += x.qty; }
    if (c.type === 'Event' && (c.kw || []).includes('Counter')) s.cev += x.qty;
    if ((c.kw || []).includes('Trigger')) s.trig += x.qty;
    if ((c.kw || []).includes('Blocker')) s.block += x.qty;
    const k = Math.min(c.cost || 0, 8); s.curve[k] = (s.curve[k] || 0) + x.qty;
  });
  return s;
}
const shapeLine = (s) => `ตัวละคร ${s.Character} · อีเวนต์ ${s.Event} · สเตจ ${s.Stage} | Counter +1000 ×${s.c1k} · +2000 ×${s.c2k} · อีเวนต์เคาน์เตอร์ ${s.cev} | Blocker ${s.block} · Trigger ${s.trig}`;
function renderDeckNote() {
  const lists = (decks || []).filter((d) => !isOld(d) && d.kind !== 'core' && d.ids.reduce((a, x) => a + x.qty, 0) === DECK_SIZE);
  if (!lists.length) { $('deckShape').textContent = 'ยังไม่มีข้อมูลเด็คเมต้า'; return; }
  const all = lists.map((d) => shapeOf(d.ids));
  const avg = (k) => all.reduce((a, s) => a + s[k], 0) / all.length;
  const rng = (k) => { const v = all.map((s) => s[k]).sort((a, b) => a - b); return `${v[Math.floor(v.length * 0.1)]}–${v[Math.floor(v.length * 0.9)]}`; };
  const fmt = (k) => `≈ ${Math.round(avg(k))} ใบ <span style="color:#8b90a0">(ส่วนใหญ่ ${rng(k)})</span>`;
  const fmts = [...new Set(lists.map((d) => (SRCS[d.src] || {}).format))].join('/');
  $('shapeSrc').textContent = `(เฉลี่ยจากลิสต์ทัวร์เมต้า ${lists.length} ลิสต์ · ${fmts} · ดึงเมื่อ ${deckMeta.fetched})`;
  const cv = {}; all.forEach((s) => Object.entries(s.curve).forEach(([k, v]) => (cv[k] = (cv[k] || 0) + v / all.length)));
  const mx = Math.max(...Object.values(cv));
  const bars = Array.from({ length: 9 }, (_, k) => `<div style="height:${((cv[k] || 0) / mx) * 100}%"><span>${(cv[k] || 0).toFixed(1)}</span></div>`).join('');
  const lab = Array.from({ length: 9 }, (_, k) => `<span>${k === 8 ? '8+' : k}</span>`).join('');
  $('deckShape').innerHTML = `<table>
    <tr><td>ตัวละคร (Character)</td><td>${fmt('Character')}</td></tr>
    <tr><td>อีเวนต์ (Event)</td><td>${fmt('Event')}</td></tr>
    <tr><td>สเตจ (Stage)</td><td>${fmt('Stage')}</td></tr>
    <tr><td>ตัวละคร Counter +1000</td><td>${fmt('c1k')}</td></tr>
    <tr><td>ตัวละคร Counter +2000</td><td>${fmt('c2k')}</td></tr>
    <tr><td>อีเวนต์ [Counter]</td><td>${fmt('cev')}</td></tr>
    <tr><td>มี [Blocker]</td><td>${fmt('block')}</td></tr>
    <tr><td>มี [Trigger]</td><td>${fmt('trig')}</td></tr>
    <tr><td>จำนวนแบบการ์ดในเด็ค</td><td>≈ ${Math.round(avg('uniq'))} แบบ (ใส่ 4 ใบ ≈ ${Math.round(avg('four'))} แบบ)</td></tr></table>
    <div>กราฟคอสต์เฉลี่ย (จำนวนใบต่อคอสต์):</div><div class="curve">${bars}</div><div class="curveL">${lab}</div>
    <div style="color:#8b90a0;font-size:12px;margin-top:4px">สรุปง่ายๆ: ตัวละครราว 4 ใน 5 ของเด็ค ใบคอสต์ 1 เยอะเป็นพิเศษ (ตัวค้นการ์ด/ตั้งเกม) ตามด้วยกลุ่มคอสต์ 4–6 และตัวจบคอสต์สูง · ควรมี Counter (+1000/+2000/อีเวนต์เคาน์เตอร์) รวมราว 30 ใบไว้กันโดนตี · แต่ละ Leader ต่างกันมาก ดูลิสต์จริงในแท็บ 💡 แนะนำ</div>`;
}

// แถบการ์ดของเด็ค: มีอย่างน้อย 1 ใบสว่าง (ยังไม่ครบ = ป้ายส้ม), ไม่มีเลยมืด, แสดง มี/ต้องใช้
function deckStrip(r, hl) {
  const wrap = document.createElement('div');
  const head = document.createElement('div'); head.className = 'stripHead';
  head.textContent = `${r.name}${r.tier ? ' · ' + r.tier : ''} [${deckInfo(r)}] — มี ${r.have}/${r.total} ใบ` + (r.missN ? ` · ขาด ${r.missN} ใบ ≈ ${usd(r.cost)}` : ' · ครบแล้ว ✓') + (leaderTiers(r.leader) ? ` · tier: ${leaderTiers(r.leader)}` : '');
  const sh = document.createElement('div'); sh.className = 'shape'; sh.textContent = (r.kind === 'core' ? 'แกนหลัก (ไม่ครบ 50): ' : 'โครงสร้าง: ') + shapeLine(shapeOf(r.ids));
  const g = document.createElement('div'); g.className = 'strip';
  r.need.forEach((x) => {
    const h = Math.min(baseQty(x.id), x.qty);
    const cell = document.createElement('div');
    cell.className = 'scell' + (h ? '' : ' dim') + (h && h < x.qty ? ' part' : '') + (x.id === hl ? ' hl' : '');
    cell.title = `${nameOf(x.id)} (${x.id}) มี ${h}/${x.qty}`;
    if (!byBase.has(x.id)) { cell.textContent = nameOf(x.id); cell.classList.add('noimg'); }
    else { const img = document.createElement('img'); img.dataset.id = x.id; io.observe(img); cell.append(img); }
    const q = document.createElement('span'); q.className = 'badge'; q.textContent = `${h}/${x.qty}`; cell.append(q);
    const cap = document.createElement('div'); cap.className = 'cap'; cap.textContent = nameOf(x.id);
    cell.append(cap);
    g.append(cell);
  });
  const a = document.createElement('a'); a.href = r.list; a.target = '_blank'; a.rel = 'noopener'; a.className = 'src'; a.textContent = 'ที่มา: ' + (r.from || r.list);
  wrap.append(head, sh, g, a);
  return wrap;
}
function makeExpandable(row, getDecks, hl) {
  row.classList.add('click');
  row.onclick = () => {
    const ex = row.querySelector('.detail');
    if (ex) { ex.remove(); return; }
    const det = document.createElement('div'); det.className = 'detail';
    det.onclick = (ev) => ev.stopPropagation();
    getDecks().forEach((r) => det.append(deckStrip(r, hl)));
    row.append(det);
  };
}

async function renderRec() {
  $('pager').hidden = true;
  const box = $('list');
  box.className = 'rec';
  box.textContent = 'กำลังโหลดเด็คเมต้า…';
  if (!decks) await loadDecks();
  if (!decks) { box.textContent = 'โหลดเด็คเมต้าไม่ได้'; return; }
  const { rows, picks, n: nUsed } = analyze();
  const frag = document.createDocumentFragment();
  const h = (t) => { const e = document.createElement('h3'); e.textContent = t; return e; };
  // เลือกแหล่งเด็คเมต้า
  const bar = document.createElement('div'); bar.className = 'row';
  const sel = document.createElement('select'); sel.id = 'recSrc';
  sel.add(new Option('แหล่ง: ทุกแหล่ง (เมต้าปัจจุบัน)', 'cur'));
  Object.entries(SRCS).forEach(([k, v]) => sel.add(new Option(`แหล่ง: ${v.label} · ${v.format}${v.old ? ' (เก่า)' : ''} · ${decks.filter((d) => d.src === k).length} เด็ค`, k)));
  sel.add(new Option('แหล่ง: ทั้งหมด รวมเมต้าเก่า', 'all'));
  sel.value = recSrc;
  sel.onchange = () => { recSrc = sel.value; ext.storage.local.set({ recSrc }); renderRec(); };
  bar.append(sel); frag.append(bar);
  if (!owned.size) { const p = document.createElement('div'); p.className = 'recrow'; p.textContent = 'ยังไม่มีการ์ดในคลัง — ด้านล่างคือเด็คเมต้าทั้งหมด เพิ่มการ์ดเข้าคลังแล้วระบบจะบอกว่าขาดอะไร'; frag.append(p); }
  frag.append(h('การ์ดที่ควรเสริม (ส่งผลต่อเด็คเมต้ามากสุด)'));
  picks.slice(0, 12).forEach((e, i) => {
    const d = document.createElement('div'); d.className = 'recrow';
    const p = priceOf(e.id);
    d.textContent = `${i + 1}. ${nameOf(e.id)} (${e.id})${e.tier ? ' · ' + e.tier : ''} — ขาดสูงสุด ${e.copies} ใบ${p != null ? ` (~${usd(p)}/ใบ)` : ''} · อยู่ใน ${e.decks.length} เด็ค` + (e.unlock.length ? ` · ใกล้ครบ: ${[...new Set(e.unlock)].join(', ')}` : '');
    makeExpandable(d, () => rows.filter((r) => r.need.some((x) => x.id === e.id)).sort((a, b) => b.w - a.w).slice(0, 3), e.id);
    frag.append(d);
  });
  const favList = [...favs].filter((id) => byId.has(id) && baseQty(byId.get(id).base) < 4);
  if (favList.length) {
    frag.append(h('รายการโปรดที่ยังมีไม่ครบ 4 — ควรเสริมไหม?'));
    const ev = favList.map((id) => {
      const b = byId.get(id).base;
      const inD = rows.filter((r) => r.need.some((x) => x.id === b));
      const lack = inD.filter((r) => r.miss.some((x) => x.id === b));
      const near = lack.filter((r) => r.missN <= 8);
      const best = inD.slice().sort((a, b2) => b2.w - a.w)[0];
      const t = cardTier[b];
      let verdict;
      if (!lack.length && inD.length) verdict = '✅ มีพอสำหรับเด็คเมต้าที่ใช้แล้ว';
      else if (near.length) verdict = '✅ ควรเสริม (ทำให้เด็คใกล้ครบ: ' + near.map((r) => r.name).join(', ') + ')';
      else if (inD.length >= 3 || t === 'Tier 1') verdict = '👍 น่าเสริม (ติด ' + inD.length + ' เด็คเมต้า' + (t ? ', ' + t : '') + ')';
      else if (inD.length) verdict = '🤔 พอใช้ (ติด ' + inD.length + ' เด็ค แต่เด็คที่เกี่ยวข้องยังขาดอีกมาก)';
      else verdict = '⏸ ยังไม่จำเป็น (ไม่อยู่ในเด็คเมต้าที่ตรวจ) — ไม่ได้แปลว่าอ่อน อาจเหมาะกับเด็คนอกเมต้า';
      return { id, b, inD, best, verdict, k: near.length * 100 + inD.length };
    }).sort((a, b) => b.k - a.k);
    ev.forEach((e) => {
      const d = document.createElement('div'); d.className = 'recrow';
      d.textContent = `★ ${nameOf(e.b)} (${e.id}) มี ${baseQty(e.b)} — ${e.verdict}` + (e.best ? ` · เด็คหลัก: ${e.best.name}` : '');
      makeExpandable(d, () => e.inD.slice().sort((a, b) => a.missN - b.missN || b.w - a.w).slice(0, 3), e.b);
      frag.append(d);
    });
  }
  frag.append(h('เด็คเมต้าที่คุณใกล้ทำได้ที่สุด'));
  rows.forEach((r) => {
    const d = document.createElement('div'); d.className = 'recrow';
    d.textContent = `${r.name}${r.tier ? ' · ' + r.tier : ''} [${deckInfo(r)}] — มี ${r.have}/${r.total}` + (r.missN ? ` · ขาด ${r.missN} ใบ ≈ ${usd(r.cost)}` : ' · ครบแล้ว ✓');
    makeExpandable(d, () => [r], null);
    frag.append(d);
  });
  const n = document.createElement('div'); n.className = 'recnote';
  n.textContent = `ประเมินจากเด็คเมต้า ${nUsed} เด็ค (ดึงเมื่อ ${deckMeta.fetched}) จาก ` + Object.values(SRCS).map((v) => `${v.label} [${v.format}${v.note ? ': ' + v.note : ''}]`).join(' · ') +
    ` — Tier ของ Leader = ค่าเฉลี่ย tier จาก onepiece.gg + opmetagame (S/A ≈ Tier 1); คะแนนการ์ด = น้ำหนัก Leader ÷ จำนวนลิสต์ของ Leader นั้น × สัดส่วนใบที่ขาด + โบนัสเทียร์ · "การ์ดแกนหลัก" ของ onepiece.gg คือ 12 แบบที่ใช้บ่อยสุด ไม่ใช่ลิสต์เต็ม · ราคา = market USD (ลายถูกสุด) · นับรวมทุกลาย/พาราเรล · ไม่ใช่ผลการจำลองการเล่นจริง`;
  frag.append(n);
  box.replaceChildren(frag);
}

function stepper(c, onChange) {
  const w = document.createElement('span'); w.className = 'step';
  const minus = document.createElement('button'); minus.textContent = '−';
  const val = document.createElement('span'); val.className = 'qty';
  const plus = document.createElement('button'); plus.textContent = '+';
  const paint = () => { const q = qty(c.defId), b = baseQty(c.base); val.textContent = `${q}/${MAX_COPIES}`; w.classList.toggle('on', q > 0); minus.disabled = !q; plus.disabled = q >= MAX_COPIES; val.title = `เลขนี้มีรวม ${b} ใบ (ทุกลาย)`; };
  const ch = (d) => { snap(); setQty(c.defId, qty(c.defId) + d); saveOwned(); updOwnedN(); paint(); onChange && onChange(); };
  minus.onclick = (e) => { e.stopPropagation(); ch(-1); };
  plus.onclick = (e) => { e.stopPropagation(); ch(1); };
  paint();
  w.append(minus, val, plus);
  return w;
}

function render() {
  if (view === 'rec') return renderRec();
  const list = filtered();
  $('status').textContent = `${list.length}/${cards.length} ใบ`;
  const frag = document.createDocumentFragment();
  $('list').className = mode === 'grid' ? 'grid' : '';

  if (mode === 'grid') {
    const pages = Math.max(1, Math.ceil(list.length / PER_PAGE));
    page = Math.min(Math.max(page, 0), pages - 1);
    const start = page * PER_PAGE;
    $('pager').hidden = false;
    $('pageInfo').textContent = `หน้า ${page + 1} / ${pages}`;
    $('prev').disabled = page === 0;
    $('next').disabled = page >= pages - 1;
    $('list').classList.remove('flipL', 'flipR');
    if (dir) { void $('list').offsetWidth; $('list').classList.add(dir > 0 ? 'flipR' : 'flipL'); dir = 0; }
    const slice = list.slice(start, start + PER_PAGE);
    slice.forEach((c, k) => {
      const cell = document.createElement('div');
      const q = qty(c.defId);
      // สว่างเมื่อมีการ์ดเลขนี้อย่างน้อย 1 ใบ (แบบไหนก็ได้ รวมพาราเรล) เหมือนแถบเด็ค
      const bq = baseQty(c.base);
      cell.className = 'cell card' + (view !== 'own' && !bq ? ' dim' : '');
      cell.title = `${start + k + 1}. ${c.name} (${c.defId}) · ${stat(c)}\n${ds(c)}`;
      const img = document.createElement('img'); img.dataset.id = c.defId; io.observe(img); cell.append(img);
      const ti = cardTier[c.base];
      if (ti && c.type === 'Leader') { const b = document.createElement('span'); b.className = 'badge'; b.textContent = ti.replace('Tier ', 'T'); cell.append(b); }
      if (q) { const o = document.createElement('span'); o.className = 'badge own2'; o.textContent = q + '/' + MAX_COPIES; cell.append(o); }
      else if (bq) { const o = document.createElement('span'); o.className = 'badge own2 other'; o.textContent = 'แบบอื่น ' + bq; o.title = `มีการ์ด ${c.base} แบบอื่น ${bq} ใบ`; cell.append(o); }
      if (favs.has(c.defId)) { const f = document.createElement('span'); f.className = 'badge fav2'; f.textContent = '★'; cell.append(f); }
      // เปลี่ยนจำนวนแล้ววาดหน้าใหม่ ให้แบบอื่นของเลขเดียวกันในหน้านี้สว่าง/มืดตามด้วย
      cell.append(stepper(c, () => { if ((byBase.get(c.base) || []).length > 1) render(); else cell.classList.toggle('dim', view !== 'own' && !baseQty(c.base)); }));
      // แตะรูป หรือปุ่ม 🔗 → เปิดแผ่นรายละเอียด + คอมโบ
      const lk = document.createElement('button'); lk.className = 'cellCombo'; lk.textContent = '🔗'; lk.title = 'คอมโบของใบนี้';
      const open = (ev) => { ev.stopPropagation(); window.Combo && Combo.openSheet(c, () => { cell.classList.toggle('dim', view !== 'own' && !baseQty(c.base)); render(); }); };
      lk.onclick = open; img.onclick = open; img.style.cursor = 'pointer';
      cell.append(lk, zoomBtn(c));
      frag.append(cell);
    });
    for (let k = slice.length; k < PER_PAGE; k++) { const e = document.createElement('div'); e.className = 'cell empty'; frag.append(e); }
    $('list').replaceChildren(frag);
    return;
  }
  const lpages = Math.max(1, Math.ceil(list.length / LIST_PER_PAGE));
  page = Math.min(Math.max(page, 0), lpages - 1);
  const lstart = page * LIST_PER_PAGE;
  $('pager').hidden = false;
  $('pageInfo').textContent = `หน้า ${page + 1} / ${lpages} (${list.length ? lstart + 1 : 0}–${Math.min(lstart + LIST_PER_PAGE, list.length)} จาก ${list.length})`;
  $('prev').disabled = page === 0;
  $('next').disabled = page >= lpages - 1;
  list.slice(lstart, lstart + LIST_PER_PAGE).forEach((c, k) => {
    const d = document.createElement('div');
    d.className = 'card';
    const img = document.createElement('img'); img.dataset.id = c.defId; io.observe(img);
    img.className = 'zoomable'; img.title = 'แตะเพื่อซูม'; img.onclick = () => zoomCard(c);
    const box = document.createElement('div'); box.className = 'body';
    const n = document.createElement('div'); n.className = 'name';
    n.textContent = `${lstart + k + 1}. ${c.name}`;
    const idt = document.createElement('span'); idt.className = 'cid'; idt.textContent = ` ${c.defId}${c.alt ? ' ✦พาราเรล' : ''}`; n.append(idt);
    const meta = document.createElement('div'); meta.className = 'meta';
    (c.color || []).forEach((x) => { const s = document.createElement('span'); s.className = 'pill col-' + x; s.textContent = COLORS[x]; meta.append(s); });
    [TYPES[c.type] || c.type, c.rarity, c.attr].filter(Boolean).forEach((t) => { const s = document.createElement('span'); s.className = 'pill'; s.textContent = t; meta.append(s); });
    const ti = cardTier[c.base];
    if (ti) { const s = document.createElement('span'); s.className = 'pill tier'; s.textContent = c.type === 'Leader' ? ti : 'ใช้ในเด็ค ' + ti; meta.append(s); }
    if (c.type === 'Leader' && leaderTiers(c.base)) { const s = document.createElement('span'); s.className = 'pill'; s.textContent = leaderTiers(c.base); s.title = 'tier จากแต่ละแหล่ง'; meta.append(s); }
    const s = document.createElement('div'); s.className = 'stat';
    s.textContent = stat(c) + ` · ${setLabel(c)}` + (c.price != null ? ` · ~${usd(c.price)}` : '');
    const tr = document.createElement('div'); tr.className = 'traits'; tr.textContent = c.traits || '';
    const t = document.createElement('div'); t.className = 'desc'; t.textContent = ds(c) || '— ไม่มีความสามารถ —';
    const fb = document.createElement('button');
    const paintF = () => { const on = favs.has(c.defId); fb.className = 'fav' + (on ? ' on' : ''); fb.textContent = on ? '★' : '☆'; fb.title = on ? 'เอาออกจากรายการโปรด' : 'เพิ่มในรายการโปรด'; };
    paintF();
    fb.onclick = () => { favs.has(c.defId) ? favs.delete(c.defId) : favs.add(c.defId); saveFavs(); updFavN(); paintF(); if (view === 'fav') render(); };
    n.append(fb);
    const act = document.createElement('div'); act.className = 'act';
    const lab = document.createElement('span'); lab.textContent = 'ในคลัง:'; lab.className = 'lab';
    act.append(lab, stepper(c, () => { if (view === 'own' && !qty(c.defId)) render(); }));
    const cb = document.createElement('button'); cb.className = 'comboBtn'; cb.textContent = '🔗 คอมโบ'; cb.title = 'หาการ์ดที่เล่นคอมโบกับใบนี้ + ขั้นตอน';
    cb.onclick = () => {
      const ex = box.querySelector('.combo');
      if (ex) { ex.remove(); cb.classList.remove('on'); return; }
      if (!window.Combo) return;
      cb.classList.add('on');
      box.append(Combo.comboPanel(c));
    };
    act.append(cb);
    box.append(n, meta, s, tr, t, act);
    d.append(img, box);
    frag.append(d);
  });
  if (!list.length) { const e = document.createElement('div'); e.className = 'empty-msg'; e.textContent = view === 'own' ? 'คลังยังว่าง — ไปที่แท็บ "ทั้งหมด" แล้วกด + ที่การ์ด หรือใช้ "เพิ่มทั้ง Tier"' : 'ไม่พบการ์ดตามตัวกรอง'; frag.append(e); }
  $('list').replaceChildren(frag);
}

function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
}

$('json').onclick = () => download('optcg-cards.json', JSON.stringify(filtered().map(toRow), null, 2), 'application/json');
$('csv').onclick = () => {
  const rows = filtered().map(toRow);
  const keys = Object.keys(rows[0] || {});
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = '﻿' + [keys.join(','), ...rows.map((r) => keys.map((k) => esc(r[k])).join(','))].join('\n');
  download('optcg-cards.csv', csv, 'text/csv');
};
$('precache').onclick = () => precacheArt(false);
$('precacheAll').onclick = () => precacheArt(true);
$('reload').onclick = () => { decks = null; window.Combo && Combo.reset(); load(true).then(loadTiers).then(render); };
const render0 = () => { page = 0; render(); };
$('q').oninput = render0;
$('prev').onclick = () => { page--; dir = -1; render(); $('list').scrollIntoView({ block: 'start' }); };
$('next').onclick = () => { page++; dir = 1; render(); $('list').scrollIntoView({ block: 'start' }); };
$('mode').onclick = () => { page = 0; mode = mode === 'list' ? 'grid' : 'list'; $('mode').textContent = mode === 'grid' ? '☰ รายการ' : '▦ อัลบั้ม'; ext.storage.local.set({ mode }); render(); };
document.querySelectorAll('#tabs button').forEach((b) => (b.onclick = () => {
  view = b.dataset.view; page = 0;
  document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('active', x === b));
  render();
}));
['cost', 'power', 'kw', 'series', 'tier', 'sort', 'color', 'ctype', 'rarity', 'variant'].forEach((id) => ($(id).onchange = render0));
$('build').onclick = buildDeck;
const CLEAR_PIN = '1122';
$('clearOwned').onclick = () => { $('pinRow').hidden = false; $('pin').value = ''; $('pinMsg').textContent = ''; $('pin').focus(); };
$('pinCancel').onclick = () => { $('pinRow').hidden = true; };
const doClear = () => {
  if ($('pin').value !== CLEAR_PIN) { $('pinMsg').textContent = 'รหัสไม่ถูกต้อง'; $('pin').select(); return; }
  snap(); owned.clear(); saveOwned(); updOwnedN(); $('deck').replaceChildren(); $('pinRow').hidden = true; render();
};
$('pinOk').onclick = doClear;
$('pin').onkeydown = (e) => { if (e.key === 'Enter') doClear(); };

// แปลงคลังรุ่นเก่า (array) → object
const toObj = (o) => (Array.isArray(o) ? Object.fromEntries(o.map((id) => [id, 1])) : o || {});
ext.storage.local.get(['owned', 'favs', 'mode', 'undo', 'recSrc']).then((r) => {
  recSrc = r.recSrc || 'cur';
  undoStack = r.undo || []; updUndo();
  mode = r.mode || 'list'; $('mode').textContent = mode === 'grid' ? '☰ รายการ' : '▦ อัลบั้ม';
  owned = new Map(Object.entries(toObj(r.owned)).filter(([, q]) => q > 0)); favs = new Set(r.favs || []);
  if (owned.size) { view = 'own'; document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('active', x.dataset.view === 'own')); }
  updFavN(); updOwnedN();
  load(false).then(loadTiers).then(render);
});

// เพิ่มการ์ดทั้งเทียร์: ทุกใบในเด็คเมต้าของ Leader ที่อยู่ใน Tier ที่เลือก (ตั้งจำนวนให้พอเด็ค ไม่ลดของเดิม)
let pendingTierAdd = [];
$('tierAddBtn').onclick = () => {
  const sel = [...document.querySelectorAll('.tchk:checked')].map((x) => x.value);
  const msg = $('tierMsg');
  $('tierOk').hidden = false;
  if (!sel.length) { msg.textContent = 'เลือก Tier ก่อน'; $('tierOk').hidden = true; $('tierConfirm').hidden = false; return; }
  const need = new Map();
  (decks || []).filter((d) => !isOld(d) && d.kind !== 'core' && sel.includes((tiers[d.leader] || {}).tier)).forEach((d) => [{ id: d.leader, qty: 1 }, ...d.ids].forEach((x) => { if (byBase.has(x.id)) need.set(x.id, Math.max(need.get(x.id) || 0, Math.min(x.qty, MAX_COPIES))); }));
  pendingTierAdd = [...need].map(([b, n]) => ({ id: byBase.get(b)[0].defId, add: n - baseQty(b) })).filter((x) => x.add > 0);
  const copies = pendingTierAdd.reduce((s, x) => s + x.add, 0);
  if (!pendingTierAdd.length) { msg.textContent = `${sel.join(', ')}: มีครบแล้ว (${need.size} เลขการ์ด)`; $('tierOk').hidden = true; $('tierConfirm').hidden = false; return; }
  msg.textContent = `⚠ จะเพิ่ม ${copies} ใบ (${pendingTierAdd.length} เลขการ์ด) ให้ครบทุกเด็คเมต้า ${sel.join(', ')} — ยืนยัน?`;
  $('tierConfirm').hidden = false;
};
$('tierNo').onclick = () => { pendingTierAdd = []; $('tierConfirm').hidden = true; };
$('tierOk').onclick = () => {
  snap();
  pendingTierAdd.forEach((x) => setQty(x.id, qty(x.id) + x.add));
  saveOwned(); updOwnedN(); pendingTierAdd = []; $('tierConfirm').hidden = true; render();
};

$('undo').onclick = () => {
  if (!undoStack.length) return;
  owned = new Map(Object.entries(toObj(undoStack.pop())));
  ext.storage.local.set({ undo: undoStack });
  saveOwned(); updOwnedN(); updUndo(); render();
};

// ---------- ซิงค์คลังด้วยรหัส (ไม่ใช้เซิร์ฟเวอร์) ----------
const SYNC_URL = location.origin + location.pathname;
const b64u = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
async function pipe(u8, T) {
  const s = new Blob([u8]).stream().pipeThrough(new T('gzip'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
async function encodeSync() {
  const raw = new TextEncoder().encode(JSON.stringify({ o: ownedObj(), f: [...favs] }));
  const noCs = typeof CompressionStream === 'undefined';
  const payload = b64u(noCs ? raw : await pipe(raw, CompressionStream));
  // OPTCG2.<ข้อมูล>.<ความยาว> — ตรวจว่ารหัสถูกตัดตอนคัดลอกหรือไม่ (2 = gzip, 3 = ไม่บีบอัด)
  return `OPTCG${noCs ? 3 : 2}.${payload}.${payload.length}`;
}
async function decodeSync(code) {
  code = code.replace(/\s+/g, '').replace(/^.*#sync=/, '');
  const m = code.match(/^OPTCG([23])\.([A-Za-z0-9_-]+)(?:\.(\d+))?$/);
  if (!m) throw new Error('รหัสไม่ถูกต้อง หรือถูกตัดไม่ครบ — คัดลอกรหัสใหม่ทั้งหมด (ขึ้นต้น OPTCG)');
  if (m[3] && +m[3] !== m[2].length) throw new Error(`รหัสถูกตัด: ได้ ${m[2].length} ตัวอักษร ควรมี ${m[3]} — คัดลอกใหม่ให้ครบ`);
  let u8;
  try {
    u8 = unb64u(m[2]);
    if (m[1] === '2') {
      if (typeof DecompressionStream === 'undefined') throw new Error('เบราว์เซอร์นี้ถอดรหัสไม่ได้');
      u8 = await pipe(u8, DecompressionStream);
    }
    const j = JSON.parse(new TextDecoder().decode(u8));
    if (!j.o || typeof j.o !== 'object' || !Array.isArray(j.f)) throw new Error('bad');
    return { o: toObj(j.o), f: j.f };
  } catch (e) {
    if (e && e.message === 'เบราว์เซอร์นี้ถอดรหัสไม่ได้') throw e;
    throw new Error('รหัสไม่ครบหรือเสียหาย — ต้นทางกด "คัดลอกรหัส" ใหม่ แล้ววางให้ครบทั้งหมด');
  }
}
const syncMsg = (t, bad) => { $('syncMsg').textContent = t; $('syncMsg').style.color = bad ? '#ff7b7b' : '#7be39a'; };
$('syncBtn').onclick = async () => {
  $('syncRow').hidden = !$('syncRow').hidden;
  if (!$('syncRow').hidden) { $('syncCode').value = await encodeSync(); syncMsg(`รหัสของเครื่องนี้: คลัง ${owned.size} แบบ (${ownedTotal()} ใบ) · โปรด ${favs.size}`); }
};
$('syncCopy').onclick = async () => { try { await navigator.clipboard.writeText($('syncCode').value); syncMsg('คัดลอกรหัสแล้ว'); } catch (e) { $('syncCode').select(); syncMsg('กดคัดลอกเองได้เลย (เลือกข้อความไว้แล้ว)', true); } };
$('syncLink').onclick = async () => { try { await navigator.clipboard.writeText(SYNC_URL + '#sync=' + $('syncCode').value); syncMsg('คัดลอกลิงก์แล้ว'); } catch (e) { syncMsg('คัดลอกลิงก์ไม่ได้', true); } };
async function doImport(replace) {
  try {
    const j = await decodeSync($('syncCode').value);
    snap();
    if (replace) { owned = new Map(Object.entries(j.o).filter(([, q]) => q > 0)); favs = new Set(j.f); }
    else { Object.entries(j.o).forEach(([id, q]) => setQty(id, Math.max(qty(id), q))); j.f.forEach((x) => favs.add(x)); } // รวม = เอาจำนวนที่มากกว่า
    saveOwned(); saveFavs(); updOwnedN(); updFavN(); render();
    syncMsg(`นำเข้าแล้ว: คลัง ${owned.size} แบบ (${ownedTotal()} ใบ) · โปรด ${favs.size} (กด ↶ ย้อน ได้)`);
  } catch (e) { syncMsg(e.message || 'นำเข้าไม่ได้', true); }
}
$('syncMerge').onclick = () => doImport(false);
$('syncReplace').onclick = () => { if ($('syncReplaceOk').hidden) { $('syncReplaceOk').hidden = false; syncMsg('⚠ แทนที่จะลบของเดิมในเครื่องนี้ — กด "ยืนยันแทนที่" อีกครั้ง', true); } };
$('syncReplaceOk').onclick = () => { $('syncReplaceOk').hidden = true; doImport(true); };
if (location.hash.startsWith('#sync=')) { $('syncRow').hidden = false; $('syncCode').value = location.hash.slice(6); syncMsg('พบรหัสซิงค์จากลิงก์ — กด "รวม" หรือ "แทนที่" เพื่อนำเข้า'); }

// แสดงข้อผิดพลาดบนหน้าจอ (มือถือเปิดคอนโซลไม่ได้)
window.addEventListener('error', (e) => { const s = $('status'); if (s) s.textContent = 'ข้อผิดพลาด: ' + (e.message || e.error); });
window.addEventListener('unhandledrejection', (e) => { const s = $('status'); if (s) s.textContent = 'ข้อผิดพลาด: ' + ((e.reason && e.reason.message) || e.reason); });
