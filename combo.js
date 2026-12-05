// ---------- คอมโบ: จับคู่การ์ด 1 ใบกับใบอื่น (มี/ไม่มีในคลัง) + ขั้นตอน ----------
// ใช้ข้อมูลจาก app.js: cards, byBase, baseQty, decks, SRCS, isOld, IMG, priceOf, usd, COLORS, MAX_COPIES
// หาคู่จาก 3 อย่าง: (1) ข้อความการ์ดอ้างถึงกัน (ค้นหา / ลงฟรี / ชุบจากสุสาน / ต้องใช้ Leader / บัฟสังกัด)
// (2) ใช้คู่กันบ่อยในลิสต์เด็คเมต้า (3) สีเล่นด้วยกันได้
(function () {
  const TAG_RE = /\[(On Play|When Attacking|Activate: ?Main|Main|Counter|Trigger|On K\.O\.|End of Your Turn|Your Turn|Opponent's Turn|On Block|On Your Opponent's Attack|DON!! [x×]\d+|Once Per Turn)\]/g;
  const KW_NAMES = new Set(['On Play', 'When Attacking', 'Activate: Main', 'Activate:Main', 'Main', 'Counter', 'Trigger', 'On K.O.', 'End of Your Turn', 'Your Turn', "Opponent's Turn", 'On Block', "On Your Opponent's Attack", 'Once Per Turn', 'Blocker', 'Rush', 'Double Attack', 'Banish', 'Unblockable', 'Rush: Character']);
  const normName = (s) => String(s || '').replace(/\s*\((?:\d+|[^)]*Parallel[^)]*|[^)]*Art[^)]*|[^)]*Foil[^)]*|Box Topper|[A-Z]+\d*-\d+)\)\s*/gi, ' ').replace(/\s+-\s+[A-Z]+\d*-\d+.*$/, '').replace(/\s+/g, ' ').trim().toLowerCase();

  // แยกความสามารถเป็นช่วงๆ ตามแท็ก [On Play] / [When Attacking] ...
  function chunks(text) {
    const t = String(text || '').replace(/\s*\(errata\)/g, '');
    const out = []; let m, last = 0, tags = [];
    const re = new RegExp(TAG_RE.source, 'g');
    const push = (end) => { const body = t.slice(last, end).trim(); if (body || tags.length) out.push({ tags: tags.slice(), body }); };
    while ((m = re.exec(t))) {
      const between = t.slice(last, m.index).trim();
      if (between) { push(m.index); tags = []; }
      tags.push(m[1].replace('Activate:Main', 'Activate: Main'));
      last = m.index + m[0].length;
    }
    push(t.length);
    return out.filter((c) => c.body);
  }
  // เงื่อนไขการ์ดที่ถูกอ้างถึง เช่น 'up to 1 "Straw Hat Crew" type Character card with a cost of 4 or less'
  function crit(s) {
    const c = {};
    const ex = [...s.matchAll(/other than \[([^\]]+)\]/g)].map((m) => normName(m[1]));
    if (ex.length) c.excl = ex;
    const s2 = s.replace(/other than \[[^\]]+\]/g, '');
    const tr = s2.match(/"([^"]+)" type|\{([^}]+)\}/); if (tr) c.trait = (tr[1] || tr[2]).toLowerCase();
    const nm = s2.match(/\[([^\]]+)\]/); if (nm && !KW_NAMES.has(nm[1])) c.name = normName(nm[1]);
    const ty = s2.match(/\b(Character|Event|Stage)\b/); if (ty) c.type = ty[1];
    const mc = s2.match(/cost of (\d+) or less/); if (mc) c.maxCost = +mc[1];
    const mc2 = s2.match(/cost of (\d+)(?! or)/); if (!mc && mc2) c.cost = +mc2[1];
    const mp = s2.match(/(\d+) (?:base )?power or less/); if (mp) c.maxPow = +mp[1];
    const col = s2.match(/\b(red|green|blue|purple|black|yellow)\b/i); if (col) c.color = col[1][0].toUpperCase() + col[1].slice(1).toLowerCase();
    return c;
  }
  const hasCrit = (c) => c.trait || c.name;
  function matches(B, c) {
    if (!B || B.type === 'Leader') return false;
    if (c.type && B.type !== c.type) return false;
    if (c.trait && !(B.traits || '').toLowerCase().includes(c.trait)) return false;
    if (c.name && normName(B.name) !== c.name) return false;
    if (c.excl && c.excl.includes(normName(B.name))) return false;
    if (c.maxCost != null && (B.cost ?? 99) > c.maxCost) return false;
    if (c.cost != null && B.cost !== c.cost) return false;
    if (c.maxPow != null && (B.power ?? 0) > c.maxPow) return false;
    if (c.color && !(B.color || []).includes(c.color)) return false;
    return true;
  }
  // อ่านว่าการ์ด A "ต้องการ" การ์ดแบบไหน
  function wants(A) {
    const out = [];
    chunks(A.text).forEach((ch) => {
      const b = ch.body;
      let m;
      if ((m = b.match(/Look at (\d+) cards? from the top of your deck;? reveal up to (\d+) (.+?) and add (?:it|them) to your hand/i))) {
        const c = crit(m[3]); if (hasCrit(c)) out.push({ kind: 'search', n: +m[1], c, ch });
      }
      for (const mm of b.matchAll(/[Pp]lay up to (\d+) (.+?) from your (hand|trash|deck|Life)/g)) {
        const c = crit(mm[2]); if (hasCrit(c) || c.maxCost != null) out.push({ kind: mm[3] === 'trash' ? 'revive' : 'play', from: mm[3], c, ch });
      }
      if ((m = b.match(/[Aa]dd up to (\d+) (.+?) from your trash to your hand/))) { const c = crit(m[2]); if (hasCrit(c)) out.push({ kind: 'recur', c, ch }); }
      if ((m = b.match(/If your Leader is \[([^\]]+)\]/))) out.push({ kind: 'leaderName', name: normName(m[1]), ch });
      if ((m = b.match(/If your Leader(?:'s type includes| has the) "([^"]+)"/))) out.push({ kind: 'leaderTrait', trait: m[1].toLowerCase(), ch });
      if ((m = b.match(/(?:[Gg]ive )?up to (\d+) of your (.+?) (?:gains? )?\+(\d+) power/)) || (m = b.match(/[Aa]ll of your (.+?) gain \+(\d+) power/))) {
        const c = crit(m[2] || m[1]); if (c.trait || c.name) out.push({ kind: 'buff', c, amt: +(m[3] || m[2]), ch });
      }
      if ((m = b.match(/If you have (\d+) or more (.+?) Characters?/))) { const c = crit(m[2]); if (c.trait) out.push({ kind: 'count', need: +m[1], c, ch }); }
    });
    return out;
  }

  // ---------- ภาษาไทยแบบย่อของความสามารถ ----------
  // แปลงเงื่อนไขการ์ดเป็นไทย เช่น 'ตัวละครสังกัด "Straw Hat Crew" คอสต์ ≤5 (ยกเว้น Nami)'
  const COL_TH = { Red: 'สีแดง', Green: 'สีเขียว', Blue: 'สีน้ำเงิน', Purple: 'สีม่วง', Black: 'สีดำ', Yellow: 'สีเหลือง' };
  function TT(phrase) {
    const raw = String(phrase || '');
    const c = crit(raw);
    const nm = raw.replace(/other than \[[^\]]+\]/g, '').match(/\[([^\]]+)\]/);
    const ty = { Character: 'ตัวละคร', Event: 'อีเวนต์', Stage: 'สเตจ' }[c.type] || 'การ์ด';
    const ex = [...raw.matchAll(/other than \[([^\]]+)\]/g)].map((m) => m[1]);
    const tr = raw.match(/"([^"]+)" type|\{([^}]+)\}/);
    const out = [ty + (c.color ? COL_TH[c.color] : ''), tr ? `สังกัด "${tr[1] || tr[2]}"` : '', nm && !KW_NAMES.has(nm[1]) ? `[${nm[1]}]` : '',
      c.maxCost != null ? `คอสต์ ≤${c.maxCost}` : c.cost != null ? `คอสต์ ${c.cost}` : '', c.maxPow != null ? `พลัง ≤${c.maxPow}` : '', ex.length ? `(ยกเว้น ${ex.join(', ')})` : ''];
    return out.filter(Boolean).join(' ');
  }
  const RULES = [
    [/Look at (\d+) cards? from the top of your deck;? reveal up to (\d+) (.+?) and add (?:it|them) to your hand/i, (m) => `ดูการ์ดบนสุด ${m[1]} ใบ เลือก ${TT(m[3])} ${m[2]} ใบเข้ามือ`],
    [/Look at (\d+) cards? from the top of your deck and place them at the top or bottom/i, (m) => `ดูการ์ดบนสุด ${m[1]} ใบ แล้วจัดเรียงบน/ล่างกอง`],
    [/[Pp]lay up to (\d+) (.+?) from your (hand|trash|deck)/, (m) => `ลง ${TT(m[2])} ${m[1]} ใบจาก${{ hand: 'มือ', trash: 'สุสาน', deck: 'กองการ์ด' }[m[3]]} (ไม่ต้องจ่ายคอสต์)`],
    [/[Dd]raw (\d+) cards?/, (m) => `จั่ว ${m[1]} ใบ`],
    [/K\.O\. up to (\d+) of your opponent's (.+?) with (?:a cost of (\d+) or less|(\d+) power or less)/, (m) => `K.O. ${m[2].includes('Character') ? 'ตัวละคร' : m[2]}คู่แข่ง ${m[1]} ใบ ${m[3] ? `(คอสต์ ≤${m[3]})` : `(พลัง ≤${m[4]})`}`],
    [/K\.O\. up to (\d+) of your opponent's/, (m) => `K.O. การ์ดคู่แข่ง ${m[1]} ใบ`],
    [/[Rr]eturn up to (\d+) .*?to the owner's hand/, (m) => `เด้งการ์ดคู่แข่ง ${m[1]} ใบกลับมือ`],
    [/[Rr]est up to (\d+) of your opponent's/, (m) => `ทำให้การ์ดคู่แข่ง ${m[1]} ใบเรสต์`],
    [/[Aa]dd up to (\d+) DON!! cards? from your DON!! deck(?: and (?:set|rest) (?:it|them) as active)?/, (m) => `เพิ่มด้ง ${m[1]} ใบจากเด็คด้ง`],
    [/[Ss]et up to (\d+) of your DON!! cards? as active/, (m) => `ตั้งด้ง ${m[1]} ใบกลับเป็นแอคทีฟ`],
    [/up to (\d+) of your opponent's .*?(-\d+|−\d+) power/, (m) => `ลดพลังการ์ดคู่แข่ง ${m[2].replace('−', '-')}`],
    [/(?:[Gg]ive )?up to (\d+) of your (.+?) (?:gains? )?\+(\d+) power/, (m) => `ให้ ${TT(m[2])} ${m[1]} ใบ +${m[3]} พลัง`],
    [/[Aa]dd up to (\d+) (.+?) from your trash to your hand/, (m) => `หยิบ ${TT(m[2])} ${m[1]} ใบจากสุสานเข้ามือ`],
    [/[Tt]rash (\d+) cards? from (?:the top of )?your (deck|hand)/, (m) => `ทิ้ง ${m[1]} ใบจาก${m[2] === 'hand' ? 'มือ' : 'บนกอง'}`],
    [/[Aa]dd up to (\d+) cards? from the top of your deck to the top of your Life/, (m) => `เพิ่มไลฟ์ ${m[1]} ใบ`],
    [/at the bottom of the owner's deck/i, () => 'ส่งการ์ดคู่แข่งไปไว้ใต้กอง'],
    [/trash up to (\d+) cards? from your opponent's hand|your opponent trashes (\d+) cards? from their hand/i, (m) => `คู่แข่งทิ้งการ์ดจากมือ ${m[1] || m[2]} ใบ`],
    [/cannot be K\.O\.'d/i, () => 'ไม่ถูก K.O.'],
    [/you may have any number of this card in your deck/i, () => 'ใส่ในเด็คกี่ใบก็ได้'],
    [/[Pp]lace (?:up to )?(\d+) cards? from your hand at the bottom of your deck/i, (m) => `วางการ์ดจากมือ ${m[1]} ใบไว้ใต้กอง`],
    [/your Leader .*?gains \+(\d+) power/i, (m) => `Leader +${m[1]} พลัง`],
    [/cannot attack/, () => 'ทำให้คู่แข่งโจมตีไม่ได้บางส่วน'],
    [/gains \[Rush\]/, () => 'ได้ [Rush] โจมตีได้ทันที'],
    [/gains \[Blocker\]/, () => 'ได้ [Blocker]'],
  ];
  const TAG_TH = { 'On Play': 'เมื่อลงสนาม', 'When Attacking': 'เมื่อโจมตี', 'Activate: Main': 'กดใช้ในเฟสหลัก', Main: 'ใช้ในเฟสหลัก', Counter: 'ใช้ตอนโดนโจมตี', Trigger: 'เมื่อเปิดไลฟ์เจอ', 'On K.O.': 'เมื่อถูก K.O.', 'End of Your Turn': 'จบเทิร์นเรา', 'Your Turn': 'ในเทิร์นเรา', "Opponent's Turn": 'ในเทิร์นคู่แข่ง', 'On Block': 'เมื่อบล็อก', "On Your Opponent's Attack": 'เมื่อคู่แข่งโจมตี', 'Once Per Turn': 'เทิร์นละครั้ง' };
  function gist(body) {
    const parts = [];
    body.split(/(?<=\.)\s+|;\s*then,?\s*|\.\s*Then,?\s*/i).forEach((sent) => {
      for (const [re, f] of RULES) { const m = sent.match(new RegExp(re.source, re.flags.includes('i') ? re.flags : re.flags + 'i')); if (m) { parts.push(f(m)); break; } }
    });
    return [...new Set(parts)].join(' · ');
  }
  const tagTh = (tags) => tags.map((t) => (/^DON!!/.test(t) ? `ติดด้ง ${t.replace(/\D+/g, '')} ใบ` : TAG_TH[t] || t)).join(' + ');
  function effectLine(c, prefer) {
    const cs = chunks(c.text);
    const ch = prefer || cs.find((x) => x.tags.some((t) => /On Play|Main|Counter|Activate|When Attacking/.test(t))) || cs[0];
    if (!ch) return c.type === 'Character' ? `ตัวละครพลัง ${c.power ?? '-'}` : '';
    const g = gist(ch.body);
    return (ch.tags.length ? `[${tagTh(ch.tags)}] ` : '') + (g || ch.body.slice(0, 140) + (ch.body.length > 140 ? '…' : ''));
  }
  const how = (c, ch) => {
    const tags = (ch && ch.tags) || [];
    const don = tags.find((t) => /^DON!!/.test(t));
    const pre = don ? `ติดด้ง ${don.replace(/\D+/g, '')} ใบให้ ${c.name} ก่อน แล้ว` : '';
    if (c.type === 'Event') return `${pre}ใช้อีเวนต์ ${c.name} (คอสต์ ${c.cost ?? 0})`;
    if (c.type === 'Stage') return `${pre}ลงสเตจ ${c.name} (คอสต์ ${c.cost ?? 0})`;
    if (c.type === 'Leader') return `${pre}${tags.includes('When Attacking') ? 'โจมตีด้วย' : 'ใช้ความสามารถของ'} Leader ${c.name}`;
    if (tags.includes('When Attacking')) return `${pre}โจมตีด้วย ${c.name}`;
    if (tags.includes('Activate: Main')) return `${pre}ใช้ความสามารถ ${c.name} (กดใช้ในเฟสหลัก)`;
    if (tags.includes('Trigger')) return `เมื่อเปิดไลฟ์เจอ ${c.name}`;
    if (tags.includes('On K.O.')) return `เมื่อ ${c.name} ถูก K.O.`;
    return `${pre}ลง ${c.name} (คอสต์ ${c.cost ?? 0})`;
  };
  // ด้งที่มีในแต่ละเทิร์น: เล่นก่อน 1,3,5,.. / เล่นหลัง 2,4,6,.. (สูงสุด 10)
  const turnFor = (don) => (don <= 0 ? 1 : Math.ceil(don / 2));
  const donNote = (don) => `ใช้ด้งรวม ${don} ใบ → ทำได้ในเทิร์นเดียวตั้งแต่เทิร์นที่ ~${turnFor(don)} (ถ้าเล่นหลัง) / ~${turnFor(don + 1)} (ถ้าเล่นก่อน)` + (don > 10 ? ' · เกิน 10 ด้ง ต้องแบ่ง 2 เทิร์น' : '');

  // ---------- ใช้คู่กันในเด็คเมต้า ----------
  let co = null;
  function coStats() {
    if (co) return co;
    co = { n: {}, pair: {}, lists: 0 };
    ((typeof decks !== 'undefined' && decks) || []).filter((d) => !isOld(d) && d.kind !== 'core').forEach((d) => {
      const ids = [...new Set([d.leader, ...d.ids.map((x) => x.id)])];
      co.lists++;
      ids.forEach((a) => {
        co.n[a] = (co.n[a] || 0) + 1;
        ids.forEach((b) => { if (a !== b) { const k = a + '|' + b; co.pair[k] = (co.pair[k] || 0) + 1; } });
      });
    });
    return co;
  }
  const leaders = () => [...byBase.values()].map((l) => l[0]).filter((c) => c.type === 'Leader');
  const sameColor = (a, b) => (a.color || []).some((x) => (b.color || []).includes(x));
  function colorFit(A, B) {
    if (A.type === 'Leader' || B.type === 'Leader') { const L = A.type === 'Leader' ? A : B, X = A.type === 'Leader' ? B : A; return sameColor(L, X) ? 'ok' : 'no'; }
    if (sameColor(A, B)) return 'ok';
    const need = [...new Set([...(A.color || []), ...(B.color || [])])];
    return leaders().some((L) => (A.color || []).some((x) => L.color.includes(x)) && (B.color || []).some((x) => L.color.includes(x))) ? 'two' : 'no';
  }

  // ---------- หาคู่คอมโบของการ์ด A ----------
  function findCombos(A) {
    const S = coStats();
    const res = new Map();
    const get = (B) => { let e = res.get(B.base); if (!e) { e = { B, score: 0, why: [], steps: null, don: null, pri: 0 }; res.set(B.base, e); } return e; };
    const pool = [...byBase.values()].map((l) => l[0]).filter((B) => B.base !== A.base);
    const wa = wants(A);
    // (1) A อ้างถึง B
    wa.forEach((w) => {
      if (w.kind === 'leaderName' || w.kind === 'leaderTrait') {
        pool.filter((B) => B.type === 'Leader' && (w.name ? normName(B.name) === w.name : (B.traits || '').toLowerCase().includes(w.trait))).forEach((B) => {
          const e = get(B); e.score += w.name ? 6 : 3; e.why.push(w.name ? 'ต้องใช้ Leader นี้' : `Leader สังกัด "${w.trait}"`);
          if (e.pri < 3) { e.pri = 3; e.steps = [`ใช้ ${B.name} (${B.base}) เป็น Leader`, `${how(A, w.ch)} → เงื่อนไข "ถ้า Leader คือ…" เปิดใช้: ${effectLine(A, w.ch)}`]; e.don = A.type === 'Leader' ? 0 : A.cost || 0; }
        });
        return;
      }
      pool.filter((B) => matches(B, w.c || {})).forEach((B) => {
        const e = get(B);
        const pts = { search: 5, play: 5, revive: 4, recur: 3, buff: 2, count: 1.5 }[w.kind] || 1;
        e.score += pts * (w.c.name ? 1.5 : 1);
        const lab = { search: `${A.name} ค้นหาใบนี้ได้`, play: `${A.name} ลงใบนี้ฟรีจาก${w.from === 'hand' ? 'มือ' : w.from === 'deck' ? 'กอง' : 'ไลฟ์'}`, revive: `${A.name} ชุบใบนี้จากสุสาน`, recur: `${A.name} หยิบใบนี้คืนจากสุสาน`, buff: `${A.name} บัฟใบนี้ +${w.amt}`, count: `นับเป็นเงื่อนไข "มี ${w.need}+ ใบ" ของ ${A.name}` }[w.kind];
        e.why.push(lab);
        if (pts > e.pri) {
          e.pri = pts;
          const a0 = A.type === 'Leader' ? 0 : A.cost || 0, b0 = B.cost || 0;
          if (w.kind === 'search') { e.steps = [`${how(A, w.ch)} → ${gist(w.ch.body) || 'ค้นการ์ด'} → เลือก ${B.name} เข้ามือ`, `${how(B)} → ${effectLine(B)}`]; e.don = a0 + b0; }
          else if (w.kind === 'play') { e.steps = [`เก็บ ${B.name} ไว้ใน${w.from === 'hand' ? 'มือ' : 'กอง'}`, `${how(A, w.ch)} → ลง ${B.name} ฟรี (ไม่ต้องจ่าย ${b0} ด้ง)`, `${B.name}: ${effectLine(B)}`]; e.don = a0; }
          else if (w.kind === 'revive' || w.kind === 'recur') { e.steps = [`ให้ ${B.name} ลงสุสานก่อน (ถูก K.O. / ทิ้งเป็นค่าใช้จ่าย / ทิ้งจากบนกอง)`, `${how(A, w.ch)} → ${w.kind === 'revive' ? `ชุบ ${B.name} ขึ้นสนามฟรี` : `หยิบ ${B.name} คืนมือ`}`, w.kind === 'revive' ? `${B.name}: ${effectLine(B)}` : `${how(B)} → ${effectLine(B)}`]; e.don = a0 + (w.kind === 'recur' ? b0 : 0); }
          else if (w.kind === 'buff') { e.steps = [`${how(B)}`, `${how(A, w.ch)} → ${B.name} +${w.amt} พลัง`, `โจมตีด้วย ${B.name} (พลัง ${(B.power || 0) + w.amt})`]; e.don = a0 + b0; }
          else { e.steps = [`ลง ${B.name} และการ์ดสังกัด "${w.c.trait}" ให้ครบ ${w.need} ใบ`, `${how(A, w.ch)} → ${effectLine(A, w.ch)}`]; e.don = a0 + b0; }
        }
      });
    });
    // (2) B อ้างถึง A
    pool.forEach((B) => {
      wants(B).forEach((w) => {
        let hit = false, pts = 0, lab = '';
        if (w.kind === 'leaderName' && A.type === 'Leader' && normName(A.name) === w.name) { hit = true; pts = 6; lab = `${B.name} ต้องใช้ Leader นี้`; }
        else if (w.kind === 'leaderTrait' && A.type === 'Leader' && (A.traits || '').toLowerCase().includes(w.trait)) { hit = true; pts = 2.5; lab = `${B.name} เปิดใช้เมื่อ Leader สังกัด "${w.trait}"`; }
        else if (w.c && matches(A, w.c)) { hit = true; pts = { search: 4, play: 4, revive: 3.5, recur: 2.5, buff: 2, count: 1.2 }[w.kind] || 1; lab = { search: `${B.name} ค้นหา ${A.name} ได้`, play: `${B.name} ลง ${A.name} ฟรี`, revive: `${B.name} ชุบ ${A.name} จากสุสาน`, recur: `${B.name} หยิบ ${A.name} คืนจากสุสาน`, buff: `${B.name} บัฟ ${A.name}`, count: `${A.name} นับเป็นเงื่อนไขของ ${B.name}` }[w.kind]; }
        if (!hit) return;
        const e = get(B); e.score += pts * (w.c && w.c.name ? 1.5 : 1); e.why.push(lab);
        if (pts > e.pri) {
          e.pri = pts;
          const a0 = A.type === 'Leader' ? 0 : A.cost || 0, b0 = B.cost || 0;
          if (w.kind === 'leaderName' || w.kind === 'leaderTrait') { e.steps = [`ใช้ ${A.name} เป็น Leader: ${effectLine(A)}`, `${how(B, w.ch)} → เงื่อนไข Leader เปิดใช้: ${effectLine(B, w.ch)}`]; e.don = b0; }
          else if (w.kind === 'search') { e.steps = [`${how(B, w.ch)} → ${gist(w.ch.body) || 'ค้นการ์ด'} → เลือก ${A.name} (ใบในคลังของคุณ) เข้ามือ`, `${how(A)} → ${effectLine(A)}`]; e.don = a0 + b0; }
          else if (w.kind === 'play') { e.steps = [`เก็บ ${A.name} ไว้ในมือ`, `${how(B, w.ch)} → ลง ${A.name} ฟรี (ประหยัด ${a0} ด้ง)`, `${A.name}: ${effectLine(A)}`]; e.don = b0; }
          else if (w.kind === 'revive' || w.kind === 'recur') { e.steps = [`ให้ ${A.name} ลงสุสานก่อน`, `${how(B, w.ch)} → ${w.kind === 'revive' ? 'ชุบ' : 'หยิบคืน'} ${A.name}`, `${A.name}: ${effectLine(A)}`]; e.don = b0 + (w.kind === 'recur' ? a0 : 0); }
          else { e.steps = [how(A), `${how(B, w.ch)} → ${effectLine(B, w.ch)}`]; e.don = a0 + b0; }
        }
      });
    });
    // (3) ใช้คู่กันในเด็คเมต้า
    const nA = S.n[A.base] || 0;
    if (nA) pool.forEach((B) => {
      const k = S.pair[A.base + '|' + B.base]; if (!k) return;
      const r = k / nA; if (r < 0.4 && !res.has(B.base)) return;
      const e = get(B); e.score += 3 * r + (res.get(B.base).pri ? 0.5 : 0); e.co = `ใช้คู่กันใน ${k}/${nA} ลิสต์เมต้า`;
      if (!e.steps) {
        const [x, y] = (A.cost || 0) <= (B.cost || 0) || A.type === 'Leader' ? [A, B] : [B, A];
        e.steps = x.type === 'Leader' || y.type === 'Leader'
          ? [`ใช้ ${(x.type === 'Leader' ? x : y).name} เป็น Leader: ${effectLine(x.type === 'Leader' ? x : y)}`, `${how(x.type === 'Leader' ? y : x)} → ${effectLine(x.type === 'Leader' ? y : x)}`]
          : [`${how(x)} → ${effectLine(x)}`, `${how(y)} → ${effectLine(y)}`];
        e.don = (x.type === 'Leader' ? 0 : x.cost || 0) + (y.type === 'Leader' ? 0 : y.cost || 0);
      }
    });
    return [...res.values()].map((e) => ({ ...e, fit: colorFit(A, e.B) })).filter((e) => e.fit !== 'no' && e.steps).sort((a, b) => b.score - a.score);
  }

  // ---------- แผงคอมโบใต้การ์ด ----------
  function comboPanel(A) {
    const box = document.createElement('div'); box.className = 'combo';
    const list = findCombos(A);
    const have = list.filter((e) => baseQty(e.B.base) > 0).slice(0, 6);
    const need = list.filter((e) => !baseQty(e.B.base)).slice(0, 6);
    const head = document.createElement('div'); head.className = 'comboHead';
    head.textContent = `🔗 คอมโบของ ${A.name} (${A.base}) · พบ ${list.length} คู่ที่สีเล่นด้วยกันได้`;
    box.append(head);
    if (!list.length) { const p = document.createElement('div'); p.textContent = 'ไม่พบคู่ที่ข้อความการ์ดอ้างถึงกัน หรือใช้คู่กันในเด็คเมต้า — การ์ดนี้อาจเล่นเดี่ยวได้ดีอยู่แล้ว'; box.append(p); return box; }
    const group = (title, arr) => {
      if (!arr.length) return;
      const h = document.createElement('div'); h.className = 'comboGroup'; h.textContent = title; box.append(h);
      arr.forEach((e) => {
        const row = document.createElement('div'); row.className = 'comboRow';
        const img = document.createElement('img'); img.dataset.id = e.B.base; io.observe(img);
        const body = document.createElement('div');
        const q = baseQty(e.B.base), p = priceOf(e.B.base);
        const t = document.createElement('div'); t.className = 'name';
        t.textContent = `${e.B.name} (${e.B.base})`;
        const st = document.createElement('span'); st.className = 'pill' + (q ? ' has' : ''); st.textContent = q ? `มี ${q}/${MAX_COPIES}` : `ยังไม่มี${p != null ? ' · ~' + usd(p) : ''}`; t.append(' ', st);
        if (e.fit === 'two') { const f = document.createElement('span'); f.className = 'pill'; f.textContent = 'ต้องใช้ Leader 2 สี'; t.append(' ', f); }
        const why = document.createElement('div'); why.className = 'why'; why.textContent = [...new Set(e.why), e.co].filter(Boolean).join(' · ');
        const ol = document.createElement('ol'); ol.className = 'steps';
        e.steps.forEach((s) => { const li = document.createElement('li'); li.textContent = s; ol.append(li); });
        const dn = document.createElement('div'); dn.className = 'why'; dn.textContent = e.don != null ? donNote(e.don) : '';
        const raw = document.createElement('details'); raw.className = 'raw';
        const sm = document.createElement('summary'); sm.textContent = 'ข้อความการ์ดจริง (EN)';
        const rt = document.createElement('div'); rt.textContent = `${A.name}: ${A.text || '-'}\n\n${e.B.name}: ${e.B.text || '-'}`; rt.style.whiteSpace = 'pre-wrap';
        raw.append(sm, rt);
        body.append(t, why, ol, dn, raw);
        row.append(img, body);
        box.append(row);
      });
    };
    group('✅ คู่ที่มีในคลังแล้ว — ลองเล่นได้เลย', have);
    group('🛒 คู่ที่ยังไม่มี — ถ้าหามาจะเล่นคอมโบนี้ได้', need);
    const n = document.createElement('div'); n.className = 'recnote';
    n.textContent = 'จับคู่อัตโนมัติจากข้อความการ์ด (ค้นหา/ลงฟรี/ชุบสุสาน/เงื่อนไข Leader/บัฟสังกัด) และการ์ดที่ใช้คู่กันบ่อยในลิสต์เด็คเมต้า · ขั้นตอนภาษาไทยเป็นการสรุปย่อ ตรวจข้อความจริงในหัวข้อ "ข้อความการ์ดจริง" · จำนวนด้งคิดจากคอสต์รวม ยังไม่รวมด้งที่ใช้ติดเพิ่มพลัง';
    box.append(n);
    return box;
  }
  // ---------- แผ่นป๊อปอัป (ใช้ในมุมมองอัลบั้ม) ----------
  function openSheet(c, onClose) {
    closeSheet();
    const ov = document.createElement('div'); ov.id = 'sheet'; ov.className = 'sheetBg';
    const sh = document.createElement('div'); sh.className = 'sheet'; sh.setAttribute('role', 'dialog'); sh.setAttribute('aria-label', c.name);
    const x = document.createElement('button'); x.className = 'sheetX'; x.textContent = '✕'; x.title = 'ปิด';
    const top = document.createElement('div'); top.className = 'sheetTop';
    const img = document.createElement('img'); img.dataset.id = c.defId; cachedImg(img, c.defId);
    const info = document.createElement('div');
    const n = document.createElement('div'); n.className = 'name'; n.textContent = `${c.name} `;
    const idt = document.createElement('span'); idt.className = 'cid'; idt.textContent = c.defId + (c.alt ? ' ✦พาราเรล' : ''); n.append(idt);
    const st = document.createElement('div'); st.className = 'stat'; st.textContent = stat(c) + ` · ${(c.color || []).map((k) => COLORS[k]).join('/')} · ${c.rarity || ''}` + (c.price != null ? ` · ~${usd(c.price)}` : '');
    const tr = document.createElement('div'); tr.className = 'traits'; tr.textContent = c.traits || '';
    const t = document.createElement('div'); t.className = 'desc'; t.textContent = c.text || '— ไม่มีความสามารถ —';
    const act = document.createElement('div'); act.className = 'act';
    const lab = document.createElement('span'); lab.className = 'lab'; lab.textContent = 'ในคลัง:';
    const fb = document.createElement('button'); fb.className = 'fav' + (favs.has(c.defId) ? ' on' : ''); fb.textContent = favs.has(c.defId) ? '★' : '☆';
    fb.onclick = () => { favs.has(c.defId) ? favs.delete(c.defId) : favs.add(c.defId); saveFavs(); updFavN(); fb.className = 'fav' + (favs.has(c.defId) ? ' on' : ''); fb.textContent = favs.has(c.defId) ? '★' : '☆'; };
    act.append(lab, stepper(c, () => {}), fb);
    info.append(n, st, tr, act);
    const iw = document.createElement('div'); iw.className = 'sheetImg';
    img.onclick = () => zoomCard(c); img.title = 'แตะเพื่อซูม';
    iw.append(img, zoomBtn(c));
    top.append(iw, info);
    sh.append(x, top, t, comboPanel(c));
    ov.append(sh);
    const close = () => { closeSheet(); onClose && onClose(); };
    x.onclick = close;
    ov.onclick = (e) => { if (e.target === ov) close(); };
    ov._esc = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', ov._esc);
    document.body.append(ov); document.body.classList.add('noscroll');
    x.focus();
  }
  function closeSheet() {
    const ov = document.getElementById('sheet'); if (!ov) return;
    document.removeEventListener('keydown', ov._esc); ov.remove(); document.body.classList.remove('noscroll');
  }
  window.Combo = { findCombos, comboPanel, openSheet, closeSheet, wants, gist, reset: () => { co = null; } };
})();
