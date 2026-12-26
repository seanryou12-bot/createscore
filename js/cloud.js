// 계정 로그인과 클라우드 악보 저장 (Firebase Authentication + Firestore)
(function (root) {
  'use strict';
  const SDK = 'https://www.gstatic.com/firebasejs/13.5.1/';
  const KEEP_VERSIONS = 20;
  const SYNCED = 'createscore.synced'; // 곡별로 이 기기가 마지막으로 본 저장 시각

  let auth = null;
  let db = null;
  let user = null;

  const configured = () => !!root.FIREBASE_CONFIG?.apiKey;

  const loadScript = (src) => new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.onload = resolve;
    script.onerror = () => reject(new Error('로그인 기능을 불러오지 못했습니다. 인터넷 연결을 확인하세요.'));
    document.head.appendChild(script);
  });

  let starting = null;
  /** 설정이 있을 때만 SDK를 불러온다. onChange(user)는 로그인 상태가 바뀔 때마다 호출된다 */
  function start(onChange) {
    starting = starting || (async () => {
      if (!root.firebase) {
        for (const name of ['app', 'auth', 'firestore']) await loadScript(`${SDK}firebase-${name}-compat.js`);
      }
      root.firebase.initializeApp(root.FIREBASE_CONFIG);
      auth = root.firebase.auth();
      db = root.firebase.firestore();
      auth.useDeviceLanguage?.();
      await new Promise((resolve) => {
        auth.onAuthStateChanged((next) => { user = next; onChange(next); resolve(); });
      });
    })().catch((e) => { starting = null; throw e; });
    return starting;
  }

  const MESSAGES = {
    'auth/invalid-credential': '이메일 또는 비밀번호가 맞지 않습니다.',
    'auth/wrong-password': '이메일 또는 비밀번호가 맞지 않습니다.',
    'auth/user-not-found': '이메일 또는 비밀번호가 맞지 않습니다.',
    'auth/invalid-email': '이메일 형식이 올바르지 않습니다.',
    'auth/email-already-in-use': '이미 가입된 이메일입니다. 로그인해 주세요.',
    'auth/weak-password': '비밀번호는 6자 이상이어야 합니다.',
    'auth/popup-closed-by-user': '로그인 창이 닫혔습니다.',
    'auth/popup-blocked': '브라우저가 로그인 창을 막았습니다. 팝업을 허용해 주세요.',
    'auth/unauthorized-domain': '이 주소가 Firebase의 “승인된 도메인”에 없습니다.',
    'auth/operation-not-allowed': 'Firebase 콘솔에서 이 로그인 방법을 켜 주세요.',
    'auth/too-many-requests': '시도가 너무 많습니다. 잠시 뒤 다시 하세요.',
    'permission-denied': '저장 권한이 없습니다. Firestore 규칙을 확인해 주세요.',
  };
  const explain = (e) => MESSAGES[e.code] || e.message;

  const signInGoogle = () => auth.signInWithPopup(new root.firebase.auth.GoogleAuthProvider());
  const signIn = (email, password) => auth.signInWithEmailAndPassword(email, password);
  const signUp = (email, password) => auth.createUserWithEmailAndPassword(email, password);
  const resetPassword = (email) => auth.sendPasswordResetEmail(email);
  const signOut = () => auth.signOut();

  // ───── 악보 ─────
  const scores = () => db.collection('users').doc(user.uid).collection('scores');

  const synced = () => {
    try { return JSON.parse(localStorage.getItem(SYNCED)) || {}; } catch (e) { return {}; }
  };
  function remember(id, time) {
    try { localStorage.setItem(SYNCED, JSON.stringify({ ...synced(), [`${user.uid}/${id}`]: time })); } catch (e) { /* 다음에 다시 묻는다 */ }
  }

  /** 오프라인에서는 쓰기 응답이 오지 않으므로 시간 제한을 둔다 */
  const within = (promise) => Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('서버 응답이 없습니다. 인터넷 연결을 확인하세요.')), 15000)),
  ]);

  /**
   * 같은 곡(id)이면 업데이트한다. 다른 기기에서 고친 내용이 있으면 confirmOverwrite로 묻는다.
   * 반환: 'created' | 'updated' | 'same' | 'cancelled'
   */
  async function save(score, confirmOverwrite) {
    const doc = scores().doc(score.id);
    const snapshot = await within(doc.get({ source: 'server' }));
    const old = snapshot.exists ? snapshot.data() : null;
    const data = JSON.stringify(score);
    if (old && old.data === data) { remember(score.id, old.updatedAt); return 'same'; }
    if (old && old.updatedAt > (synced()[`${user.uid}/${score.id}`] || 0) && !confirmOverwrite(new Date(old.updatedAt))) return 'cancelled';
    // 덮어쓰기 전 내용은 이전 버전으로 남긴다
    if (old) await within(doc.collection('versions').doc(String(old.updatedAt)).set(old));
    const updatedAt = Date.now();
    await within(doc.set({ title: score.title, composer: score.composer, data, updatedAt }));
    remember(score.id, updatedAt);
    if (old) {
      const versions = await within(doc.collection('versions').orderBy('updatedAt', 'desc').get());
      await Promise.all(versions.docs.slice(KEEP_VERSIONS).map((v) => v.ref.delete()));
    }
    return old ? 'updated' : 'created';
  }

  const rows = (snapshot) => snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
  const list = async () => rows(await within(scores().orderBy('updatedAt', 'desc').get()));
  const versions = async (id) => rows(await within(scores().doc(id).collection('versions').orderBy('updatedAt', 'desc').get()));
  const opened = (entry) => remember(entry.id, entry.updatedAt);

  async function remove(id) {
    const doc = scores().doc(id);
    const old = await within(doc.collection('versions').get());
    await Promise.all(old.docs.map((v) => v.ref.delete()));
    await within(doc.delete());
  }

  root.Cloud = {
    configured, start, explain, signInGoogle, signIn, signUp, resetPassword, signOut,
    save, list, versions, opened, remove, get user() { return user; },
  };
})(this);
