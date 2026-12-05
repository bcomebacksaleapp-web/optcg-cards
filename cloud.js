/* OP Cards: window.SnapState = { get: () => ({o:{id:qty}, f:[...favs]}), apply(o, f) }; app calls Cloud.changed() on every save.
   ซิงค์คลัง + รายการโปรด ผ่าน Firestore (Spark) — ใช้โปรเจกต์ Firebase เดียวกับแอปอื่น แต่แยกที่เก็บของตัวเอง:
   users/{uid}/{APP_ID}_data/collection  { owned:{defId: qty}, favs:[defId], updatedAt, device }
   OPTCG: คลังเป็นจำนวนใบ → รวม (union) = เอาจำนวนที่มากกว่าต่อใบ (ไม่บวกกัน)
   กันข้อมูลหาย: เครื่องที่ซิงค์ครั้งแรกจะ "รวม" (union) กับ cloud เสมอ ไม่ทับของเดิม; หลังจากนั้นใครแก้ล่าสุดชนะ (ถ้าแก้ทั้งสองฝั่งก่อนซิงค์ → รวม) */
window.Cloud = (function () {
  const APP_ID = 'optcg'; // prefix ของ localStorage และชื่อ collection
  const V = '10.12.0';
  const K = (k) => APP_ID + ':' + k;
  const LSget = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
  const LSset = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  // config: ที่วางไว้ในแอปนี้ → หรือของแอปอื่นบนโดเมนเดียวกัน (Check-in / Car Mile) ที่เคยวางไว้ในเบราว์เซอร์นี้
  // config ฝังในแอป (ไม่ใช่ความลับ ถ้า Rules ล็อกเฉพาะอีเมลเจ้าของ) → ใช้ได้ทันทีทุกเครื่อง รวมไอคอน iPhone ที่ storage แยก
  const FB_CONFIG = null; // เช่น { apiKey: '...', authDomain: '....firebaseapp.com', projectId: '...', appId: '...' }
  // ลำดับ: ที่วางในแอปนี้ → ฝังในแอป → ของแอปอื่นบนโดเมนเดียวกัน (Snap Cards / Check-in / Car Mile)
  const findCfg = () => [LSget(K('fbcfg'), null), FB_CONFIG, LSget('snap:fbcfg', null), LSget('fbcfg', null), LSget('cm_fbcfg', null)].find((c) => c && c.apiKey && c.projectId) || null;
  let cfg = findCfg();
  let auth, fs, user, unsub, timer, applying = false;
  const st = { state: cfg ? 'off' : 'disabled', msg: cfg ? 'ยังไม่ได้ล็อกอิน' : 'ยังไม่ได้ตั้งค่า Firebase', email: '', last: LSget(K('cloudLast'), 0) };
  const subs = [];
  const emit = () => subs.forEach((f) => f(st));
  const set = (state, msg) => { st.state = state; st.msg = msg; emit(); };
  const loadScript = (src) => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('โหลด ' + src + ' ไม่ได้ (ออฟไลน์?)')); document.head.appendChild(s); });
  const withTimeout = (p, ms = 60000) => Promise.race([p, new Promise((_, r) => setTimeout(() => r({ code: 'timeout', message: 'หมดเวลา' }), ms))]);
  const errText = (e) => {
    const c = (e && e.code) || '';
    const hint = c.includes('permission') ? 'Rules ไม่อนุญาต/อีเมลไม่ตรง' : c.includes('unauthorized-domain') ? 'เพิ่มโดเมนใน Authorized domains' : c === 'timeout' ? 'เน็ตช้า ลองใหม่' : c.includes('unavailable') ? 'ติดต่อ Firestore ไม่ได้' : c.includes('invalid-credential') || c.includes('wrong-password') || c.includes('user-not-found') ? 'อีเมลหรือรหัสผ่านไม่ถูกต้อง' : c.includes('operation-not-allowed') ? 'ยังไม่ได้เปิดวิธีล็อกอินนี้ใน Firebase' : 'ซิงค์ไม่สำเร็จ';
    return `${hint} [${c}] ${(e && e.message) || e || ''}`;
  };
  const docRef = () => fs.collection('users').doc(user.uid).collection(APP_ID + '_data').doc('collection');
  const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
  const toObj = (o) => (Array.isArray(o) ? Object.fromEntries(o.map((id) => [id, 1])) : o || {});
  const sameO = (a, b) => { const ka = Object.keys(a), kb = Object.keys(b); return ka.length === kb.length && ka.every((k) => a[k] === b[k]); };
  const unionO = (a, b) => { const o = { ...a }; for (const [k, q] of Object.entries(b)) o[k] = Math.max(o[k] || 0, q); return o; };
  const nO = (o) => Object.keys(o).length;

  async function init() {
    if (!cfg) return emit();
    try {
      await loadScript(`https://www.gstatic.com/firebasejs/${V}/firebase-app-compat.js`);
      await loadScript(`https://www.gstatic.com/firebasejs/${V}/firebase-auth-compat.js`);
      await loadScript(`https://www.gstatic.com/firebasejs/${V}/firebase-firestore-compat.js`);
      firebase.initializeApp(cfg); auth = firebase.auth(); fs = firebase.firestore();
      try { await auth.getRedirectResult(); } catch (e) { set('sick', errText(e)); }
      auth.onAuthStateChanged((u) => {
        user = u; st.email = u ? u.email : '';
        if (u) { set('busy', 'กำลังซิงค์…'); listen(); } else { if (unsub) unsub(); unsub = null; set('off', 'ยังไม่ได้ล็อกอิน'); }
      });
    } catch (e) { set('sick', errText(e)); }
    try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) {}
  }

  // รับจาก cloud (ครั้งแรก + ทุกครั้งที่อีกเครื่องแก้)
  function listen() {
    if (unsub) unsub();
    unsub = docRef().onSnapshot(async (s) => {
      if (s.metadata.hasPendingWrites) return;
      try {
        const loc = window.SnapState.get();
        const cloudAt = LSget(K('cloudAt'), 0), localAt = LSget(K('localAt'), 0);
        if (!s.exists) { await push(); return; } // cloud ยังว่าง → ส่งของเครื่องนี้ขึ้น
        const d = s.data(), ro = toObj(d.owned), rf = d.favs || [];
        const firstTime = !LSget(K('cloudSeen'), false);
        let o = ro, f = rf, needPush = false;
        if (firstTime || (d.updatedAt > cloudAt && localAt > cloudAt)) {
          // เครื่องนี้ยังไม่เคยซิงค์ หรือแก้ทั้งสองฝั่ง → รวม ไม่ทิ้งของใคร
          o = unionO(loc.o, ro); f = [...new Set([...loc.f, ...rf])];
          needPush = !sameO(o, ro) || !same(f, rf);
        } else if (d.updatedAt <= cloudAt) {
          if (localAt > cloudAt) await push(); else ok();
          return;
        }
        LSset(K('cloudSeen'), true); LSset(K('cloudAt'), d.updatedAt);
        if (!sameO(o, loc.o) || !same(f, loc.f)) { applying = true; window.SnapState.apply(o, f); applying = false; }
        if (needPush) await push(); else ok();
      } catch (e) { set('sick', errText(e)); }
    }, (e) => set('sick', errText(e)));
  }

  async function push() {
    if (!user) return;
    const { o, f } = window.SnapState.get();
    const t = Date.now();
    set('busy', 'กำลังส่ง…');
    await withTimeout(docRef().set({ owned: o, favs: f, updatedAt: t, device: (navigator.userAgent.match(/iPhone|iPad|Android|Windows|Mac/) || ['?'])[0] }));
    LSset(K('cloudAt'), t); LSset(K('cloudSeen'), true);
    ok();
  }
  function ok() { st.last = Date.now(); LSset(K('cloudLast'), st.last); const s = window.SnapState.get(); set('ok', `ซิงค์แล้ว · คลัง ${nO(s.o)} แบบ · โปรด ${s.f.length}`); }

  // เรียกทุกครั้งที่คลัง/โปรดในเครื่องเปลี่ยน
  function changed() {
    if (applying) return;
    LSset(K('localAt'), Date.now());
    if (!user) return;
    clearTimeout(timer);
    timer = setTimeout(() => push().catch((e) => set('sick', errText(e))), 1500);
  }

  async function signIn() {
    const p = new firebase.auth.GoogleAuthProvider();
    try { await auth.signInWithPopup(p); } catch (e) {
      if (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment') await auth.signInWithRedirect(p);
      else set('sick', errText(e));
    }
  }
  async function signInEmail(email, pass) { // รหัสผ่านส่งให้ Firebase โดยตรง ไม่เก็บในแอป
    if (!email || !pass) return set('sick', 'กรอกอีเมลและรหัสผ่านก่อน');
    try { set('busy', 'กำลังล็อกอิน…'); await auth.signInWithEmailAndPassword(email, pass); } catch (e) { set('sick', errText(e)); }
  }
  const signOut = () => auth && auth.signOut();
  function setConfig(text) {
    let c = null;
    try {
      const m = String(text).match(/\{[\s\S]*\}/);
      // แปลง object แบบ JS (key ไม่มี quote) เป็น JSON โดยไม่ eval
      c = m && JSON.parse(m[0].replace(/\/\/.*$/gm, '').replace(/'/g, '"').replace(/([{,]\s*)([A-Za-z_$][\w$]*)\s*:/g, '$1"$2":').replace(/,\s*}/g, '}'));
    } catch (e) {}
    if (!c || !c.apiKey || !c.projectId) return false;
    LSset(K('fbcfg'), { apiKey: c.apiKey, authDomain: c.authDomain, projectId: c.projectId, appId: c.appId });
    location.reload();
    return true;
  }
  // เทียบคลังบน cloud กับเครื่องนี้ (อ่านเอกสารเดียว ไม่แก้อะไร)
  async function compare() {
    const s = await withTimeout(docRef().get({ source: 'server' }));
    const loc = window.SnapState.get();
    const d = s.exists ? s.data() : { owned: {}, favs: [], updatedAt: 0 };
    const co = toObj(d.owned), cf = d.favs || [];
    const diff = (a, b) => a.filter((x) => !b.includes(x));
    const diffO = (a, b) => Object.keys(a).filter((k) => (b[k] || 0) !== a[k] && a[k] > (b[k] || 0)).length;
    st.last = Date.now(); LSset(K('cloudLast'), st.last);
    return { exists: s.exists, cloudO: nO(co), cloudF: cf.length, localO: nO(loc.o), localF: loc.f.length,
      onlyLocal: diffO(loc.o, co) + diff(loc.f, cf).length, onlyCloud: diffO(co, loc.o) + diff(cf, loc.f).length,
      at: d.updatedAt, device: d.device || '-' };
  }
  return { compare, init, signIn, signInEmail, signOut, push: () => push().catch((e) => set('sick', errText(e))), changed, setConfig, status: st, onChange: (f) => subs.push(f), isIn: () => !!user, hasCfg: () => !!cfg, project: () => (cfg ? cfg.projectId : '') };
})();
