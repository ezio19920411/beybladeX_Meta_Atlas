/*
 * matchPairing 前端：操作者、裁判、參賽者三種畫面共用的程式（design D1）。
 * 部署時跟 index.html、app.css 一起複製到陀螺資訊網站 repo 的 match/。
 *
 * ⚠ 使用者輸入的文字（人名、賽程名稱、帳號）一律經 el() 的 text 或 textContent 放進畫面，不可以把字串當 HTML 解析。
 * ⚠ localStorage 一律經 storageGet／storageSet／storageRemove，key 才會都有 match: 前綴。
 *   run-checks.mjs 會檢查這兩條。
 */
'use strict';

// ===== 1. 設定 =====

/** GAS 部署的 /exec 網址；10.3 正式部署後填入。空字串時每次呼叫都回「還沒設定 API_URL」。 */
const API_URL = 'https://script.google.com/macros/s/AKfycbxJqEzMh4II2gIs_bB9-Y0ZDqjhKTM608KZrCP0YlOtP60hlF5tfWrNJ2dn_Rdrcqaigg/exec';

/** 每次呼叫最多等幾毫秒，超過就當成連線失敗。 */
const FETCH_TIMEOUT_MS = 30000;

/** 本站 localStorage key 的前綴，避免跟同網域的陀螺資訊網站撞名（design D12）。 */
const STORAGE_PREFIX = 'match:';

/**
 * CDN 函式庫的完整網址，用到時才載入。
 * ⚠ 要跟 index.html 的 CSP script-src 一模一樣，升級版本時兩邊一起改，LIBRARY_INTEGRITY 也要重算；run-checks.mjs 會比對。
 * ⚠ 不可用 jsDelivr 自動壓縮出來的 .min.js（套件裡沒有的檔案）：內容可能重新產生，integrity 會對不上
 */
const LIBRARY_URLS = {
  xlsx: 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js',
  qr: 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js',
};

/**
 * CDN 函式庫檔案內容的 sha384（Subresource Integrity）：CDN 上的檔案被換掉時瀏覽器拒絕執行，操作者的 token 才不會被偷。
 * 算法：curl -sS <網址> | openssl dgst -sha384 -binary | openssl base64 -A
 */
const LIBRARY_INTEGRITY = {
  xlsx: 'sha384-EnyY0/GSHQGSxSgMwaIPzSESbqoOLSexfnSMN2AP+39Ckmn92stwABZynq1JyzdT',
  qr: 'sha384-8FWZA6BGMXhsfO+BLtrJK0We6gg5o1JyO8xQm6peWDEUs17ACA5ziE/NIAkl9z2k',
};

/** 連不上 GAS（斷網、逾時、回的不是 JSON）時給使用者看的訊息。 */
const MSG_CONNECTION_FAILED = '連線失敗，請再按一次';

/** 連線失敗時結果裡的 code，跟伺服器回的 'login'、'mustChange' 分開。 */
const CODE_NETWORK = 'network';

/** 網址參數 v 認得的畫面：op 操作者、ref 裁判、p 參賽者。 */
const VIEWS = ['op', 'ref', 'p'];

/** v 沒給或不認得時顯示的畫面。 */
const DEFAULT_VIEW = 'op';

/**
 * el() 可以直接設定的元素屬性；其他名稱一律拒絕，避免繞過 textContent。
 * ⚠ href 只能放自己組出來的站內網址（opUrl、refereeUrl 的結果），不可以直接放使用者輸入的字串
 */
const EL_PROPS = new Set([
  'id', 'className', 'type', 'name', 'value', 'placeholder', 'autocomplete', 'inputMode',
  'maxLength', 'minLength', 'required', 'disabled', 'checked', 'hidden', 'htmlFor', 'title',
  'href', 'target', 'rel', 'tabIndex', 'autocapitalize', 'spellcheck', 'accept',
  'src', 'alt', 'min', 'max', 'step', 'width', 'height',
]);

/** 存不進 localStorage 時給使用者看的訊息。 */
const MSG_STORAGE_BLOCKED = '瀏覽器不讓本站存登入資料，請關閉無痕模式或允許網站資料後再試';

// ----- 跟伺服器 Code.gs 共用的值（run-checks.mjs 會比對兩邊一樣） -----

/** 伺服器回的錯誤代碼：要重新登入（Code.gs 的 ERR_LOGIN）。 */
const CODE_LOGIN = 'login';

/** 伺服器回的錯誤代碼：用臨時密碼登入，要先改密碼（Code.gs 的 ERR_MUST_CHANGE）。 */
const CODE_MUST_CHANGE = 'mustChange';

/** 伺服器回的錯誤代碼：賽程不存在（Code.gs 的 ERR_NO_EVENT）。 */
const CODE_NO_EVENT = 'noEvent';

/** 伺服器回的錯誤代碼：沒有這個賽程的權限（Code.gs 的 ERR_NO_ACCESS）。 */
const CODE_NO_ACCESS = 'noAccess';

/** 角色：admin（Code.gs 的 ROLE_ADMIN）。 */
const ROLE_ADMIN = 'admin';

/** 角色：操作者（Code.gs 的 ROLE_OPERATOR）。 */
const ROLE_OPERATOR = '操作者';

/** 帳號狀態：已啟用（Code.gs 的 STATUS_ACTIVE）。 */
const STATUS_ACTIVE = '已啟用';

/** 帳號狀態：待啟用（Code.gs 的 STATUS_PENDING）。 */
const STATUS_PENDING = '待啟用';

/** 帳號狀態：已停用（Code.gs 的 STATUS_DISABLED）。 */
const STATUS_DISABLED = '已停用';

/** 密碼最少幾個字元（Code.gs 的 PASSWORD_MIN_CHARS）；前端先擋，伺服器照樣會再檢查。 */
const PASSWORD_MIN_CHARS = 8;

/** 帳號最多幾個字（Code.gs 的 ACCOUNT_ID_MAX_CHARS）。 */
const ACCOUNT_ID_MAX_CHARS = 30;

/** 名單人數上限，也是正選人數的上限（Code.gs 的 MAX_PLAYERS）。 */
const MAX_PLAYERS = 512;

/** 號碼牌模式：手動（Code.gs 的 TAG_MODE_MANUAL）。 */
const TAG_MODE_MANUAL = '手動';

/** 號碼牌模式：系統（Code.gs 的 TAG_MODE_SYSTEM）。 */
const TAG_MODE_SYSTEM = '系統';

/** 名單來源：現場新增（Code.gs 的 SOURCE_WALKIN）；報到畫面靠它分出「現場」這一組。 */
const SOURCE_WALKIN = '現場';

/** 號碼不是正整數時的訊息（Code.gs 的 MSG_TAG_NOT_POSITIVE）；送出前先在畫面上擋。 */
const MSG_TAG_NOT_POSITIVE = '號碼要是正整數（1、2、3…）';

/** 刪除賽程時輸入的名稱不一樣的訊息（Code.gs 的 MSG_DELETE_NAME_MISMATCH）；送出前先在畫面上擋。 */
const MSG_DELETE_NAME_MISMATCH = '輸入的名稱跟賽程名稱不一樣，沒有刪除';

/** 台命名方式：數字 1, 2, 3…（Code.gs 的 TABLE_NAMING_NUMBER）。 */
const TABLE_NAMING_NUMBER = '數字';

/** 台命名方式：英文 A, B, C…（Code.gs 的 TABLE_NAMING_LETTER）。 */
const TABLE_NAMING_LETTER = '英文';

/** 數字命名最多幾台（Code.gs 的 MAX_TABLES_NUMBER）。 */
const MAX_TABLES_NUMBER = 64;

/** 英文命名最多幾台（Code.gs 的 MAX_TABLES_LETTER）。 */
const MAX_TABLES_LETTER = 26;

/** 數字命名的台數超出範圍時的訊息（Code.gs 的 MSG_TABLES_NUMBER_RANGE）；送出前先在畫面上擋。 */
const MSG_TABLES_NUMBER_RANGE = '數字命名的台數要是 1～' + MAX_TABLES_NUMBER + ' 的整數';

/** 英文命名的台數超出範圍時的訊息（Code.gs 的 MSG_TABLES_LETTER_RANGE）；送出前先在畫面上擋。 */
const MSG_TABLES_LETTER_RANGE = '英文命名只有 A～Z，台數要是 1～' + MAX_TABLES_LETTER + ' 的整數';

/** 第 1 輪最少要幾人報到（Code.gs 的 ROUND1_MIN_PLAYERS）。 */
const ROUND1_MIN_PLAYERS = 2;

/** 缺號碼名單最多列出幾個人，其餘用「…等 N 人」帶過（Code.gs 的 ROUND1_LIST_LIMIT）。 */
const ROUND1_LIST_LIMIT = 10;

/** 階段：報到（Code.gs 的 PHASE_CHECKIN）。 */
const PHASE_CHECKIN = 'checkin';

/** 階段：對戰中（Code.gs 的 PHASE_PLAYING）。 */
const PHASE_PLAYING = 'playing';

/** 階段：已結束（Code.gs 的 PHASE_DONE）。 */
const PHASE_DONE = 'done';

/** 階段代碼 → 畫面上的名稱；放進去的順序就是賽程頁上方步驟的順序。 */
const PHASE_LABELS = new Map([
  [PHASE_CHECKIN, '報到'],
  [PHASE_PLAYING, '對戰中'],
  [PHASE_DONE, '已結束'],
]);

/** 快照 ev（賽程設定）的欄位位置（Code.gs 的 SNAP_EV）；shares 是分享名單的帳號陣列，例：['amy']。 */
const SNAP_EV = { name: 0, regular: 1, tagMode: 2, tableNaming: 3, refCode: 4, creator: 5, createdAt: 6, shares: 7 };

/** 快照 pl（名單每人一列）的欄位位置（Code.gs 的 SNAP_PL）。 */
const SNAP_PL = { seq: 0, name: 1, phone: 2, source: 3, checkedIn: 4, tag: 5 };

/** 快照 rd（每輪一列）的欄位位置（Code.gs 的 SNAP_RD）。 */
const SNAP_RD = { round: 0, tables: 1, bye: 2, hasThird: 3 };

/** 快照 mt（每場一列）的欄位位置（Code.gs 的 SNAP_MT）。 */
const SNAP_MT = { round: 0, no: 1, table: 2, a: 3, b: 4, winner: 5, scoreA: 6, scoreB: 7, third: 8, updatedAt: 9 };

/** 輪詢結果：版本號沒變，不回資料。 */
const POLL_SAME = 'same';

/** 輪詢結果：有新資料。 */
const POLL_CHANGED = 'changed';

/** 輪詢結果：賽程不存在（被刪掉或網址打錯）。 */
const POLL_MISSING = 'missing';

/** 輪詢結果：裁判網址的通行碼不對或缺少。 */
const POLL_DENIED = 'denied';

// ===== 2. 畫面小工具 =====

/**
 * 建一個元素；文字一律走 textContent，使用者輸入的內容不會被當成 HTML。
 *
 * @param {string} tag 標籤名稱，例：'button'
 * @param {Object=} props 屬性，例：{ className: 'btn btn-primary', type: 'button', text: '登入', 'aria-live': 'polite' }；
 *   text 放進 textContent，role 與 aria-／data- 開頭的用 setAttribute，其他只接受 EL_PROPS 裡的名稱
 * @param {Array<Node|string>=} children 子節點；字串會變成文字節點，例：['王小明']
 * @return {HTMLElement} 建好的元素
 * ⚠ 事件不可以從這裡給，一律在外面用 addEventListener 綁（CSP 擋 inline 事件）
 */
function el(tag, props, children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    const isAttribute = key === 'role' || key.startsWith('aria-') || key.startsWith('data-');
    if (key === 'text') {
      node.textContent = value;
    } else if (isAttribute) {
      node.setAttribute(key, String(value));
    } else if (EL_PROPS.has(key)) {
      node[key] = value;
    } else {
      throw new Error('el() 不接受這個屬性：' + key);
    }
  }
  // append 收到字串時建的是文字節點，不會解析 HTML
  node.append(...(children || []));
  return node;
}

// ===== 3. localStorage =====

/**
 * 讀本站存在 localStorage 的值。
 *
 * @param {string} name 不含前綴的名稱，例：'token'（實際的 key 是 'match:token'）
 * @return {string|null} 存的值，例：'1765886400000.0.1765843200000.victor.9f86…'；沒有或瀏覽器不讓讀時回 null
 */
function storageGet(name) {
  try {
    return localStorage.getItem(STORAGE_PREFIX + name);
  } catch (err) {
    return null;
  }
}

/**
 * 寫入本站的 localStorage。
 *
 * @param {string} name 不含前綴的名稱，例：'token'
 * @param {string} value 要存的值，例：'1765886400000.0.1765843200000.victor.9f86…'
 * @return {boolean} 寫入成功回 true；空間滿或瀏覽器不讓寫時回 false
 */
function storageSet(name, value) {
  try {
    localStorage.setItem(STORAGE_PREFIX + name, String(value));
    return true;
  } catch (err) {
    return false;
  }
}

/**
 * 刪掉本站 localStorage 的一個值。
 *
 * @param {string} name 不含前綴的名稱，例：'token'
 * @return {void}
 */
function storageRemove(name) {
  try {
    localStorage.removeItem(STORAGE_PREFIX + name);
  } catch (err) {
    // 瀏覽器不讓讀寫時本來就沒存東西，不用處理
  }
}

// ===== 4. 呼叫 GAS =====

/**
 * 組出跟伺服器同形狀的失敗結果。
 *
 * @param {string} message 給使用者看的訊息，例：'連線失敗，請再按一次'
 * @return {{ok: boolean, data: null, error: string, code: string}} 例：{ok: false, data: null, error: '連線失敗，請再按一次', code: 'network'}
 */
function networkFailure(message) {
  return { ok: false, data: null, error: message, code: CODE_NETWORK };
}

/**
 * 呼叫 GAS 的 doPost；連不上也回同一種形狀，呼叫端只要看 ok。
 *
 * @param {string} action 伺服器 API_ACTIONS 的名稱，例：'login'
 * @param {Array=} args 依序傳給 api 函式的參數，例：['victor', 'abcd1234']；沒有參數時省略
 * @return {Promise<{ok: boolean, data: *, error: string, code: string}>} 伺服器的回應，例：{ok: true, data: {token: '…'}, error: '', code: ''}；
 *   連不上、逾時或回的不是 JSON 時：{ok: false, data: null, error: '連線失敗，請再按一次', code: 'network'}
 * ⚠ fetch 不可以加 headers 或 credentials：自訂 Content-Type 會觸發 GAS 不處理的預檢，帶憑證時瀏覽器不接受 GAS 回的 *（design D1）
 */
async function callApi(action, args) {
  if (API_URL === '') {
    return networkFailure('還沒設定 API_URL（web/app.js）');
  }
  const body = JSON.stringify({ action: action, args: args || [] });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(API_URL, { method: 'POST', body: body, signal: controller.signal });
    const reply = await response.json();
    const looksLikeReply = reply !== null && typeof reply === 'object' && typeof reply.ok === 'boolean';
    if (!looksLikeReply) {
      console.warn('callApi 收到看不懂的回應', action, reply);
      return networkFailure(MSG_CONNECTION_FAILED);
    }
    return reply;
  } catch (err) {
    console.warn('callApi 連線失敗', action, err);
    return networkFailure(MSG_CONNECTION_FAILED);
  } finally {
    clearTimeout(timer);
  }
}

/** 人按下去才開始的請求（第一次載入、按鈕、報到的背景送出）有幾個還沒回來；大於 0 時頁首第一排下面的讀取條在跑。 */
let loadingCount = 0;

/**
 * 人按下去才開始的讀寫期間讓頁首第一排下面的讀取條跑起來（operator-header spec）：第一次載入、所有按鈕、報到的背景送出用，背景自動更新不用。
 *
 * @param {Promise<object>} pending 請求，例：callApi('getEvent', [token, name])
 * @return {Promise<object>} 原樣回傳 pending 的結果
 * ⚠ 讀取條掛在 <html> 的 is-loading 上（app.css 畫），同時有好幾個請求時等最後一個回來才停
 */
async function withLoadingBar(pending) {
  loadingCount += 1;
  document.documentElement.classList.add('is-loading');
  try {
    return await pending;
  } finally {
    loadingCount -= 1;
    if (loadingCount === 0) {
      document.documentElement.classList.remove('is-loading');
    }
  }
}

/**
 * 按鈕觸發的呼叫：呼叫期間按鈕停用並顯示處理中、頁首讀取條在跑，失敗訊息寫進指定的錯誤區塊。
 *
 * @param {HTMLButtonElement} button 被按的按鈕，例：登入鈕
 * @param {HTMLElement} errorBox 顯示錯誤的元素，例：表單底下的 <p class="form-error">
 * @param {string} action 伺服器 API_ACTIONS 的名稱，例：'login'
 * @param {Array=} args 參數，例：['victor', 'abcd1234']
 * @return {Promise<{ok: boolean, data: *, error: string, code: string}>} callApi 的結果；開始呼叫時錯誤區塊先清空
 * ⚠ 呼叫中按鈕是停用的，連點不會重送
 */
async function callWithButton(button, errorBox, action, args) {
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  errorBox.textContent = '';
  try {
    const result = await withLoadingBar(callApi(action, args));
    if (!result.ok) {
      errorBox.textContent = result.error;
    }
    return result;
  } finally {
    button.disabled = false;
    button.removeAttribute('aria-busy');
  }
}

// ===== 5. CDN 函式庫 =====

/** 已經開始載入的函式庫：名稱 → Promise，同一個函式庫只插一次 <script>。 */
const libraryLoads = new Map();

/**
 * 用到時才從 CDN 載入函式庫；參賽者與裁判畫面用不到，不讓他們的手機多下載。
 *
 * @param {string} name LIBRARY_URLS 的名稱，例：'xlsx'
 * @return {Promise<void>} 載入完成時 resolve；斷網、被 CSP 擋下或內容跟 integrity 對不上時 reject，之後可以再呼叫一次重試
 */
function loadLibrary(name) {
  const known = Object.prototype.hasOwnProperty.call(LIBRARY_URLS, name);
  if (!known) {
    return Promise.reject(new Error('不認得的函式庫：' + name));
  }
  if (!libraryLoads.has(name)) {
    const loading = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      // integrity 要配 crossOrigin：跨網域的檔案要用 CORS 抓，瀏覽器才讀得到內容來比對，沒設會整個被擋（兩個 CDN 都回 Access-Control-Allow-Origin: *）
      script.integrity = LIBRARY_INTEGRITY[name];
      script.crossOrigin = 'anonymous';
      script.src = LIBRARY_URLS[name];
      script.addEventListener('load', () => resolve());
      script.addEventListener('error', () => {
        // 失敗的不留著，下次呼叫才會重新載入
        libraryLoads.delete(name);
        script.remove();
        reject(new Error('函式庫載入失敗：' + name));
      });
      document.head.append(script);
    });
    libraryLoads.set(name, loading);
  }
  return libraryLoads.get(name);
}

// ===== 6. 畫面切換 =====

/**
 * 從網址參數 v 決定要顯示哪個畫面。
 *
 * @param {string} search 網址的查詢字串，例：'?v=ref&e=2026%20%E6%98%A5%E5%AD%A3%E8%B3%BD&c=k7m2p9'
 * @return {string} 'op'、'ref' 或 'p'；沒給或不認得時回 'op'
 */
function viewFromSearch(search) {
  const value = new URLSearchParams(search).get('v');
  if (VIEWS.includes(value)) {
    return value;
  }
  return DEFAULT_VIEW;
}

/**
 * 只顯示一個畫面，其他的藏起來。
 *
 * @param {string} view 'op'、'ref' 或 'p'
 * @return {void}
 */
function showView(view) {
  for (const section of document.querySelectorAll('[data-view]')) {
    section.hidden = section.dataset.view !== view;
  }
}

/**
 * 頁面啟動：藏起「載入中」說明，顯示網址指定的畫面。
 *
 * @return {void}
 */
function start() {
  document.getElementById('boot-message').hidden = true;
  const view = viewFromSearch(location.search);
  showView(view);
  applyAccent(storedAccent());
  mountAccentPicker('view-' + view);
  if (view === 'op') {
    startOp();
  }
  if (view === 'ref') {
    startRef();
  }
  if (view === 'p') {
    startPlayer();
  }
}

// ===== 7. 畫面共用元件 =====

/**
 * 把毫秒時間顯示成「年-月-日 時:分」（手機的時區）。
 *
 * @param {number} ms 毫秒，例：1765843200000
 * @return {string} 例：'2026-12-16 08:00'
 */
function formatTime(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  const day = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  return day + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

/** SVG 元素的命名空間，createElementNS 用。 */
const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * 畫面用到的圖示：Lucide 1.92.0（ISC；部分源自 Feather，MIT），授權全文在 LICENSE-lucide.txt，部署時要一起複製。
 * 名稱 → 組成這個圖示的形狀，每個形狀是 [標籤, 屬性]，畫在 24×24 的格子上、2px 線條。
 * ⚠ 新增圖示時從 lucide-static 的同一版 icons/<名稱>.svg 照抄形狀；run-checks.mjs 會檢查用到的名稱都在這裡
 */
const ICONS = {
  'rotate-cw': [['path', { d: 'M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8' }], ['path', { d: 'M21 3v5h-5' }]],
  'log-in': [['path', { d: 'm10 17 5-5-5-5' }], ['path', { d: 'M15 12H3' }], ['path', { d: 'M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4' }]],
  'log-out': [['path', { d: 'm16 17 5-5-5-5' }], ['path', { d: 'M21 12H9' }], ['path', { d: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4' }]],
  'circle-check': [['circle', { cx: '12', cy: '12', r: '10' }], ['path', { d: 'm16 9-5.5 5.5L8 12' }]],
  'chevron-left': [['path', { d: 'm15 18-6-6 6-6' }]],
  'chevron-right': [['path', { d: 'm9 18 6-6-6-6' }]],
  'chevron-down': [['path', { d: 'm6 9 6 6 6-6' }]],
  'menu': [['path', { d: 'M4 5h16' }], ['path', { d: 'M4 12h16' }], ['path', { d: 'M4 19h16' }]],
  'clock': [['circle', { cx: '12', cy: '12', r: '10' }], ['path', { d: 'M12 6v6l4 2' }]],
  'circle-alert': [['circle', { cx: '12', cy: '12', r: '10' }], ['line', { x1: '12', x2: '12', y1: '8', y2: '12' }], ['line', { x1: '12', x2: '12.01', y1: '16', y2: '16' }]],
  'triangle-alert': [['path', { d: 'm21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3' }], ['path', { d: 'M12 9v4' }], ['path', { d: 'M12 17h.01' }]],
  'info': [['circle', { cx: '12', cy: '12', r: '10' }], ['path', { d: 'M12 16v-4' }], ['path', { d: 'M12 8h.01' }]],
  'calendar-plus': [['path', { d: 'M16 18h6' }], ['path', { d: 'M16 2v3' }], ['path', { d: 'M19 15v6' }], ['path', { d: 'M21 11.5V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8.3' }], ['path', { d: 'M3 9h18' }], ['path', { d: 'M8 2v3' }]],
  'swords': [['path', { d: 'm13 19 6-6' }], ['path', { d: 'M14.5 17.5 3.586 6.586A2 2 0 0 1 3 5.172V3h2.172a2 2 0 0 1 1.414.586L17.5 14.5' }], ['path', { d: 'm14.828 6.172 2.586-2.586A2 2 0 0 1 18.828 3H21v2.172a2 2 0 0 1-.586 1.414l-2.586 2.586' }], ['path', { d: 'm16 16 4 4' }], ['path', { d: 'm19 21 2-2' }], ['path', { d: 'm5 14 4 4' }], ['path', { d: 'm5 21-2-2' }], ['path', { d: 'M7.5 16.5 4 20' }]],
  'key-round': [['path', { d: 'M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z' }], ['circle', { cx: '16.5', cy: '7.5', r: '.5', fill: 'currentColor' }]],
  'circle-pause': [['circle', { cx: '12', cy: '12', r: '10' }], ['line', { x1: '10', x2: '10', y1: '15', y2: '9' }], ['line', { x1: '14', x2: '14', y1: '15', y2: '9' }]],
  'users': [['path', { d: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2' }], ['path', { d: 'M16 3.128a4 4 0 0 1 0 7.744' }], ['path', { d: 'M22 21v-2a4 4 0 0 0-3-3.87' }], ['circle', { cx: '9', cy: '7', r: '4' }]],
  'user': [['path', { d: 'M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2' }], ['circle', { cx: '12', cy: '7', r: '4' }]],
  'user-cog': [['path', { d: 'M10 15H6a4 4 0 0 0-4 4v2' }], ['path', { d: 'm14.305 16.53.923-.382' }], ['path', { d: 'm15.228 13.852-.923-.383' }], ['path', { d: 'm16.852 12.228-.383-.923' }], ['path', { d: 'm16.852 17.772-.383.924' }], ['path', { d: 'm19.148 12.228.383-.923' }], ['path', { d: 'm19.53 18.696-.382-.924' }], ['path', { d: 'm20.772 13.852.924-.383' }], ['path', { d: 'm20.772 16.148.924.383' }], ['circle', { cx: '18', cy: '15', r: '3' }], ['circle', { cx: '9', cy: '7', r: '4' }]],
  'user-plus': [['path', { d: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2' }], ['circle', { cx: '9', cy: '7', r: '4' }], ['line', { x1: '19', x2: '19', y1: '8', y2: '14' }], ['line', { x1: '22', x2: '16', y1: '11', y2: '11' }]],
  'trash-2': [['path', { d: 'M10 11v6' }], ['path', { d: 'M14 11v6' }], ['path', { d: 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6' }], ['path', { d: 'M3 6h18' }], ['path', { d: 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2' }]],
  'trophy': [['path', { d: 'M10 14.66V17a1 1 0 0 1-1 1 2 2 0 0 0-2 2v2' }], ['path', { d: 'M14 14.66V17a1 1 0 0 0 1 1 2 2 0 0 1 2 2v2' }], ['path', { d: 'M17.916 10H19.5A2.5 2.5 0 0 0 22 7.5V5a1 1 0 0 0-1-1h-3' }], ['path', { d: 'M4 22h16' }], ['path', { d: 'M6 9a6 6 0 0 0 12 0V3a1 1 0 0 0-1-1H7a1 1 0 0 0-1 1z' }], ['path', { d: 'M6.084 10H4.5A2.5 2.5 0 0 1 2 7.5V5a1 1 0 0 1 1-1h3' }]],
  'check': [['path', { d: 'M20 6 9 17l-5-5' }]],
  'image': [['rect', { width: '18', height: '18', x: '3', y: '3', rx: '2', ry: '2' }], ['circle', { cx: '9', cy: '9', r: '2' }], ['path', { d: 'm21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21' }]],
  'x': [['path', { d: 'M18 6 6 18' }], ['path', { d: 'm6 6 12 12' }]],
  'shuffle': [['path', { d: 'm18 14 4 4-4 4' }], ['path', { d: 'm18 2 4 4-4 4' }], ['path', { d: 'M2 18h1.973a4 4 0 0 0 3.3-1.7l5.454-8.6a4 4 0 0 1 3.3-1.7H22' }], ['path', { d: 'M2 6h1.972a4 4 0 0 1 3.6 2.2' }], ['path', { d: 'M22 18h-6.041a4 4 0 0 1-3.3-1.8l-.359-.45' }]],
  'list-ordered': [['path', { d: 'M11 5h10' }], ['path', { d: 'M11 12h10' }], ['path', { d: 'M11 19h10' }], ['path', { d: 'M4 4h1v5' }], ['path', { d: 'M4 9h2' }], ['path', { d: 'M6.5 20H3.4c0-1 2.6-1.925 2.6-3.5a1.5 1.5 0 0 0-2.6-1.02' }]],
  'file-spreadsheet': [['path', { d: 'M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z' }], ['path', { d: 'M14 2v5a1 1 0 0 0 1 1h5' }], ['path', { d: 'M8 13h2' }], ['path', { d: 'M14 13h2' }], ['path', { d: 'M8 17h2' }], ['path', { d: 'M14 17h2' }]],
  'undo-2': [['path', { d: 'M9 14 4 9l5-5' }], ['path', { d: 'M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11' }]],
  'presentation': [['path', { d: 'M2 3h20' }], ['path', { d: 'M21 3v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3' }], ['path', { d: 'm7 21 5-5 5 5' }]],
  'list': [['path', { d: 'M3 5h.01' }], ['path', { d: 'M3 12h.01' }], ['path', { d: 'M3 19h.01' }], ['path', { d: 'M8 5h13' }], ['path', { d: 'M8 12h13' }], ['path', { d: 'M8 19h13' }]],
  'network': [['rect', { x: '16', y: '16', width: '6', height: '6', rx: '1' }], ['rect', { x: '2', y: '16', width: '6', height: '6', rx: '1' }], ['rect', { x: '9', y: '2', width: '6', height: '6', rx: '1' }], ['path', { d: 'M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3' }], ['path', { d: 'M12 12V8' }]],
  'maximize': [['path', { d: 'M8 3H5a2 2 0 0 0-2 2v3' }], ['path', { d: 'M21 8V5a2 2 0 0 0-2-2h-3' }], ['path', { d: 'M3 16v3a2 2 0 0 0 2 2h3' }], ['path', { d: 'M16 21h3a2 2 0 0 0 2-2v-3' }]],
  'minimize': [['path', { d: 'M8 3v3a2 2 0 0 1-2 2H3' }], ['path', { d: 'M21 8h-3a2 2 0 0 1-2-2V3' }], ['path', { d: 'M3 16h3a2 2 0 0 1 2 2v3' }], ['path', { d: 'M16 21v-3a2 2 0 0 1 2-2h3' }]],
  'eye': [['path', { d: 'M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0' }], ['circle', { cx: '12', cy: '12', r: '3' }]],
  'external-link': [['path', { d: 'M15 3h6v6' }], ['path', { d: 'M10 14 21 3' }], ['path', { d: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6' }]],
  'eye-off': [['path', { d: 'M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.8 10.8 0 0 1-1.444 2.49' }], ['path', { d: 'M14.084 14.158a3 3 0 0 1-4.242-4.242' }], ['path', { d: 'M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143' }], ['path', { d: 'm2 2 20 20' }]],
  'hourglass': [['path', { d: 'M5 22h14' }], ['path', { d: 'M5 2h14' }], ['path', { d: 'M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22' }], ['path', { d: 'M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2' }]],
  'coffee': [['path', { d: 'M10 2v2' }], ['path', { d: 'M14 2v2' }], ['path', { d: 'M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1' }], ['path', { d: 'M6 2v2' }]],
  'flag': [['path', { d: 'M4 22V4a1 1 0 0 1 .4-.8A6 6 0 0 1 8 2c3 0 5 2 7.333 2q2 0 3.067-.8A1 1 0 0 1 20 4v10a1 1 0 0 1-.4.8A6 6 0 0 1 16 16c-3 0-5-2-8-2a6 6 0 0 0-4 1.528' }]],
  'pencil': [['path', { d: 'M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z' }], ['path', { d: 'm15 5 4 4' }]],
  'palette': [['path', { d: 'M12 22a1 1 0 0 1 0-20 10 9 0 0 1 10 9 5 5 0 0 1-5 5h-2.25a1.75 1.75 0 0 0-1.4 2.8l.3.4a1.75 1.75 0 0 1-1.4 2.8z' }], ['circle', { cx: '13.5', cy: '6.5', r: '.5', fill: 'currentColor' }], ['circle', { cx: '17.5', cy: '10.5', r: '.5', fill: 'currentColor' }], ['circle', { cx: '6.5', cy: '12.5', r: '.5', fill: 'currentColor' }], ['circle', { cx: '8.5', cy: '7.5', r: '.5', fill: 'currentColor' }]],
  'moon': [['path', { d: 'M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401' }]],
  'sun': [['circle', { cx: '12', cy: '12', r: '4' }], ['path', { d: 'M12 2v2' }], ['path', { d: 'M12 20v2' }], ['path', { d: 'm4.93 4.93 1.41 1.41' }], ['path', { d: 'm17.66 17.66 1.41 1.41' }], ['path', { d: 'M2 12h2' }], ['path', { d: 'M20 12h2' }], ['path', { d: 'm6.34 17.66-1.41 1.41' }], ['path', { d: 'm19.07 4.93-1.41 1.41' }]],
  'qr-code': [['rect', { width: '5', height: '5', x: '3', y: '3', rx: '1' }], ['rect', { width: '5', height: '5', x: '16', y: '3', rx: '1' }], ['rect', { width: '5', height: '5', x: '3', y: '16', rx: '1' }], ['path', { d: 'M21 16h-3a2 2 0 0 0-2 2v3' }], ['path', { d: 'M21 21v.01' }], ['path', { d: 'M12 7v3a2 2 0 0 1-2 2H7' }], ['path', { d: 'M3 12h.01' }], ['path', { d: 'M12 3h.01' }], ['path', { d: 'M12 16v.01' }], ['path', { d: 'M16 12h1' }], ['path', { d: 'M21 12v.01' }], ['path', { d: 'M12 21v-1' }]],
  'settings': [['path', { d: 'M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915' }], ['circle', { cx: '12', cy: '12', r: '3' }]],
  'share-2': [['circle', { cx: '18', cy: '5', r: '3' }], ['circle', { cx: '6', cy: '12', r: '3' }], ['circle', { cx: '18', cy: '19', r: '3' }], ['line', { x1: '8.59', x2: '15.42', y1: '13.51', y2: '17.49' }], ['line', { x1: '15.41', x2: '8.59', y1: '6.51', y2: '10.49' }]],
  'circle-question-mark': [['circle', { cx: '12', cy: '12', r: '10' }], ['path', { d: 'M9 9.5a3 2.5 0 0 1 6 0c0 2-2 2-3 3.5' }], ['path', { d: 'M12 17h.01' }]],
};

/**
 * 建一個 Lucide 圖示（SVG）；只是裝飾，讀螢幕軟體會略過。
 *
 * @param {string} name ICONS 裡的名稱，例：'key-round'
 * @return {SVGSVGElement} <svg class="icon" aria-hidden="true">，大小跟著字級（app.css 的 .icon）
 * ⚠ 名稱不在 ICONS 裡時丟例外，打錯字會在開發時就發現
 */
function icon(name) {
  const known = Object.prototype.hasOwnProperty.call(ICONS, name);
  if (!known) {
    throw new Error('ICONS 沒有這個圖示：' + name);
  }
  const svg = document.createElementNS(SVG_NS, 'svg');
  const svgAttrs = {
    class: 'icon', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2',
    'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false',
  };
  for (const [key, value] of Object.entries(svgAttrs)) {
    svg.setAttribute(key, value);
  }
  for (const [tag, attrs] of ICONS[name]) {
    const shape = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attrs)) {
      shape.setAttribute(key, value);
    }
    svg.append(shape);
  }
  return svg;
}

/**
 * 建一個 Bootstrap 樣式的按鈕，文字前面可以加圖示。
 *
 * @param {string} label 按鈕文字，例：'重設密碼'
 * @param {{look: (string|undefined), icon: (string|undefined), submit: (boolean|undefined), wide: (boolean|undefined),
 *   hidden: (boolean|undefined), disabled: (boolean|undefined)}=} options
 *   look 是 Bootstrap 按鈕樣式 btn- 後面那段，省略時是 'outline-secondary'；icon 是圖示名稱；全部可省略，
 *   例：{look: 'primary', icon: 'log-in', submit: true, wide: true}
 * @return {HTMLButtonElement} 按鈕；沒給 submit 時 type 是 'button'
 * ⚠ 圖示沒有文字，按鈕的 textContent 就是 label
 */
function button(label, options) {
  const opts = options || {};
  let look = 'outline-secondary';
  if (opts.look !== undefined) {
    look = opts.look;
  }
  let className = 'btn btn-' + look;
  if (opts.wide === true) {
    className += ' w-100';
  }
  let type = 'button';
  if (opts.submit === true) {
    type = 'submit';
  }
  const children = [];
  if (opts.icon !== undefined) {
    children.push(icon(opts.icon));
  }
  children.push(label);
  const props = { className: className, type: type, hidden: opts.hidden === true, disabled: opts.disabled === true };
  return el('button', props, children);
}

/**
 * 一個表單欄位：標籤＋輸入框，可加一行說明。
 *
 * @param {string} label 標籤文字，例：'密碼'
 * @param {HTMLInputElement} input 輸入框，要有 id，例：el('input', { id: 'login-pw', className: 'form-control', … })
 * @param {string=} hint 欄位底下的說明，例：'至少 8 個字元'；不需要時省略
 * @return {HTMLElement} <div class="field">
 */
function field(label, input, hint) {
  const parts = [el('label', { className: 'form-label', htmlFor: input.id, text: label }), input];
  if (hint !== undefined) {
    const hintId = input.id + '-hint';
    input.setAttribute('aria-describedby', hintId);
    parts.push(el('p', { id: hintId, className: 'form-text hint', text: hint }));
  }
  return el('div', { className: 'field' }, parts);
}

/**
 * 白色便條卡片，登入、註冊、改密碼的表單放在裡面。
 *
 * @param {Array<Node>} children 卡片內容，例：[form]
 * @return {HTMLElement} <div class="card note-card">
 */
function noteCard(children) {
  return el('div', { className: 'card note-card' }, [el('div', { className: 'card-body' }, children)]);
}

/**
 * 表單送出前的檢查不通過：標出欄位、寫錯誤訊息、把焦點移過去。
 *
 * @param {HTMLInputElement} input 不通過的欄位，例：密碼輸入框
 * @param {HTMLElement} errorBox 表單的錯誤區塊
 * @param {string} message 例：'密碼至少要 8 個字元'
 * @return {void}
 */
function rejectField(input, errorBox, message) {
  input.setAttribute('aria-invalid', 'true');
  errorBox.textContent = message;
  input.focus();
}

/**
 * 清掉表單裡所有欄位的錯誤標記與錯誤訊息，送出前先呼叫。
 *
 * @param {HTMLFormElement} form 表單
 * @param {HTMLElement} errorBox 表單的錯誤區塊
 * @return {void}
 */
function clearInvalid(form, errorBox) {
  for (const input of form.querySelectorAll('[aria-invalid]')) {
    input.removeAttribute('aria-invalid');
  }
  errorBox.textContent = '';
}

/**
 * 小標籤（角色、狀態、階段），顏色像便利貼。
 *
 * @param {string} text 標籤文字，例：'對戰中'
 * @param {string=} tone 'yellow'（準備中、等人處理）、'mint'（進行中、已啟用）、'sky'（admin）、'pink'（已停用）；
 *   省略時是灰色，例：'mint'
 * @return {HTMLElement} <span class="badge">
 */
function badge(text, tone) {
  const props = { className: 'badge rounded-pill', text: text };
  if (tone !== undefined) {
    props['data-tone'] = tone;
  }
  return el('span', props);
}

/**
 * 階段標籤：報到黃色、對戰中薄荷綠、已結束灰色。
 *
 * @param {string} phase 階段代碼，例：'playing'
 * @return {HTMLElement} <span class="badge">；不認得的代碼照原樣顯示
 */
function phaseBadge(phase) {
  if (!PHASE_LABELS.has(phase)) {
    return badge(phase);
  }
  if (phase === PHASE_CHECKIN) {
    return badge(PHASE_LABELS.get(phase), 'yellow');
  }
  if (phase === PHASE_PLAYING) {
    return badge(PHASE_LABELS.get(phase), 'mint');
  }
  return badge(PHASE_LABELS.get(phase));
}

/**
 * 清單載入中的灰條，外框跟真的清單項目一樣大，資料到了版面不會跳。
 *
 * @param {number} count 幾列，例：3
 * @param {string} itemClass 真的清單項目用的 class，例：'event-item'
 * @return {HTMLElement} <ul class="item-list">
 */
function skeletonList(count, itemClass) {
  const items = [];
  for (let i = 0; i < count; i++) {
    const box = el('div', { className: itemClass + ' is-skeleton', 'aria-hidden': 'true' }, [
      el('span', { className: 'skeleton skeleton-title' }),
      el('span', { className: 'skeleton skeleton-meta' }),
    ]);
    items.push(el('li', {}, [box]));
  }
  return el('ul', { className: 'item-list' }, items);
}

/** 主色的預設選項（design D15）：key 寫在 <html data-accent>，app.css 依它換色票；第一個是預設。 */
const ACCENTS = [
  { key: 'green', label: '墨綠' },
  { key: 'indigo', label: '靛藍' },
  { key: 'navy', label: '海軍藍' },
  { key: 'wine', label: '酒紅' },
  { key: 'brown', label: '橘棕' },
  { key: 'teal', label: '藍綠' },
];

/**
 * 這台瀏覽器選的主色。
 *
 * @return {string} ACCENTS 的 key，例：'navy'；沒選過、或存的值不認得時回第一個（'green'）
 */
function storedAccent() {
  const saved = storageGet('accent');
  const known = ACCENTS.some((accent) => accent.key === saved);
  if (known) {
    return saved;
  }
  return ACCENTS[0].key;
}

/**
 * 換整頁的主色：寫在 <html data-accent>，按鈕、選中的分頁、焦點框、淡色卡一起換。
 *
 * @param {string} key ACCENTS 的 key，例：'navy'
 * @return {void}
 */
function applyAccent(key) {
  document.documentElement.setAttribute('data-accent', key);
}

/** 頁首目前打開的選單（「目錄」或選色），同一時間只開一個；沒有打開的是 null。例：{toggle: 目錄鈕, panel: 目錄選單} */
let headPopOpen = null;

/** 收起頁首選單用的點擊與按鍵監聽掛上去了沒；第一次打開選單時才掛，整頁只掛一次。 */
let headPopWatching = false;

/**
 * 打開頁首按鈕的選單（「目錄」或選色，design D17）：先收起另一個，再把選單放到按鈕正下方，由 app.css 接成一塊。
 *
 * @param {HTMLButtonElement} toggle 按鈕，例：#fold-nav-toggle
 * @param {HTMLElement} panel 選單，例：#fold-menu
 * @return {void}
 * ⚠ 選單與按鈕都要在 .page-head 裡、中間沒有別的定位元素：位置用按鈕的 offsetTop 算
 */
function openHeadPop(toggle, panel) {
  if (headPopOpen !== null && headPopOpen.panel !== panel) {
    closeHeadPop();
  }
  watchHeadPop();
  // 按鈕下緣離頁首上緣多遠；app.css 再往下加一段頸部才是選單的上緣
  const toggleBottom = toggle.offsetTop + toggle.offsetHeight;
  panel.style.setProperty('--pop-top', toggleBottom + 'px');
  panel.hidden = false;
  toggle.setAttribute('aria-expanded', 'true');
  headPopOpen = { toggle: toggle, panel: panel };
}

/**
 * 收起頁首目前打開的選單；沒有打開的就什麼都不做。
 *
 * @return {void}
 */
function closeHeadPop() {
  if (headPopOpen === null) {
    return;
  }
  headPopOpen.panel.hidden = true;
  headPopOpen.toggle.setAttribute('aria-expanded', 'false');
  headPopOpen = null;
}

/**
 * 掛上收起頁首選單的監聽：點選單與按鈕以外的地方、按 Esc 都收起（Esc 收起後焦點回到按鈕）。
 *
 * @return {void}
 * ⚠ 點另一顆按鈕時，那顆按鈕自己的 click 先跑（打開它的選單），這裡看到點的是打開中的按鈕，不會又收起來
 */
function watchHeadPop() {
  if (headPopWatching) {
    return;
  }
  headPopWatching = true;
  document.addEventListener('click', (event) => {
    if (headPopOpen === null) {
      return;
    }
    const inPanel = headPopOpen.panel.contains(event.target);
    const onToggle = headPopOpen.toggle.contains(event.target);
    if (!inPanel && !onToggle) {
      closeHeadPop();
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || headPopOpen === null) {
      return;
    }
    const toggle = headPopOpen.toggle;
    closeHeadPop();
    toggle.focus();
  });
}

/**
 * 6 個主色按鈕，依目前畫面上的主色標出選中的那個；點了馬上換色、記在這台瀏覽器（design D11）。
 *
 * @return {Array<HTMLButtonElement>} 6 顆按鈕，順序同 ACCENTS；選中的那顆 aria-pressed="true"、圓點裡打勾；
 *   顏色名稱在 span.accent-name 裡，例：'酒紅'（目錄用 CSS 把它藏起來，只留給讀螢幕軟體）
 * ⚠ 點了不收起選單；頁首主色選單與「目錄」每次打開都要重建一組，兩邊才不會各留一份過期的選中狀態
 */
function accentOptions() {
  // 目前畫面上的主色：讀 <html data-accent>，localStorage 寫不進去時也跟畫面一致
  const current = document.documentElement.getAttribute('data-accent');
  const options = ACCENTS.map((accent) => {
    // 打勾畫在圓點裡面，不另外佔一格，一排三個時名稱才不會被擠到折行
    const mark = icon('check');
    mark.classList.add('accent-check');
    const swatch = el('span', { className: 'accent-swatch', 'data-accent': accent.key, 'aria-hidden': 'true' }, [mark]);
    const name = el('span', { className: 'accent-name', text: accent.label });
    const option = el('button', { className: 'btn accent-option', type: 'button', 'aria-pressed': String(accent.key === current) }, [swatch, name]);
    option.addEventListener('click', () => {
      for (const other of options) {
        other.setAttribute('aria-pressed', String(other === option));
      }
      applyAccent(accent.key);
      storageSet('accent', accent.key);
    });
    return option;
  });
  return options;
}

/**
 * 在頁首右上角放選色鈕，按了從按鈕下面長出 6 個顏色（一排三個）；選了馬上換色，記在這台瀏覽器（design D15、D17）。
 *
 * @param {string} viewId 要放進哪個畫面的頁首，例：'view-p'
 * @return {void}
 * ⚠ 顏色按鈕每次打開選單才建（accentOptions）；顏色由 app.css 的 [data-accent] 決定
 * ⚠ 操作者頁的按鈕放進頁首右格、目錄鈕的左邊（design D6），賽程頁放了目錄鈕時由 setHeadTools 藏起來；裁判頁、參賽者頁照舊放在 .page-head 最後面
 */
function mountAccentPicker(viewId) {
  const head = document.querySelector('#' + viewId + ' .page-head');
  const panelId = viewId + '-accent-panel';
  const panel = el('div', { id: panelId, className: 'accent-panel head-pop', role: 'group', 'aria-label': '主色', hidden: true });
  const toggle = el('button', {
    className: 'btn accent-toggle head-pop-btn', type: 'button', title: '換主色', 'aria-label': '換主色', 'aria-expanded': 'false', 'aria-controls': panelId,
  }, [icon('palette')]);
  toggle.addEventListener('click', () => {
    if (panel.hidden) {
      panel.replaceChildren(...accentOptions());
      openHeadPop(toggle, panel);
    } else {
      closeHeadPop();
    }
  });
  const rightSlot = head.querySelector('.op-head-right');
  if (rightSlot !== null) {
    rightSlot.prepend(toggle);
    head.append(panel);
    return;
  }
  head.append(toggle, panel);
}

/**
 * 把頁首的標題換成目前分頁的名稱（operator-header spec）：只有文字，圖示只在底部分頁鈕上。
 *
 * @param {string} headId 頁首 <h1> 的 id，例：'p-head-title'
 * @param {{label: string}} tab 目前的分頁，例：{label: '對戰表', picture: icon('trophy')}
 * @return {void}
 */
function setTabHead(headId, tab) {
  document.getElementById(headId).textContent = tab.label;
}

/**
 * 參賽者頁、裁判頁、操作者賽程頁共用的分頁列（design D14）：手機版排在底部列左邊、最右邊那一格留給「重新整理」；寬度 768px 以上是標題下面一排大按鈕。
 *
 * @param {string} idPrefix 分頁鈕與內容區 id 的開頭，例：'p-tab'（分頁鈕是 'p-tab-mine'，內容區是 'p-tab-mine-panel'）
 * @param {Array<{key: string, label: string, picture: SVGSVGElement}>} tabs 分頁，第一個是一開始選中的，
 *   例：[{key: 'mine', label: '我的', picture: icon('user')}, {key: 'bracket', label: '對戰表', picture: icon('trophy')}]
 * @param {string} headId 頁首 <h1> 的 id，換分頁時頁首的標題跟著換成這一頁，例：'p-head-title'
 * @param {function(string): void=} onPick 每次選中分頁時呼叫（含一開始選中第一頁），參數是分頁的 key，
 *   例：(key) => { currentTab = key; }，key 例：'register'；不需要時省略
 * @return {{node: HTMLElement, panels: Object<string, HTMLElement>, select: function(string): void}} node 放在畫面最前面；
 *   panels 是各分頁的內容區（key → <section role="tabpanel">），內容由呼叫端放，例：panels.mine；
 *   select(key) 讓呼叫端拿到資料後改選某一頁（不捲動、不移焦點），例：select('qr')；不認得的 key 不做事
 * ⚠ 選中哪一頁只記在這裡（記憶體），重新載入頁面回到第一頁；換分頁只切換內容區的 hidden，不重畫內容
 * ⚠ 底部列的位置與寬度在 app.css：畫面外框要加 has-tabs 與 has-tabs-<分頁數>
 * ⚠ onPick 在 tabBar 還沒回傳前就會被呼叫一次，它用到的變數要在呼叫 tabBar 之前宣告
 */
function tabBar(idPrefix, tabs, headId, onPick) {
  const panels = {};
  const buttons = [];
  // 選中第 index 頁：只有它可以用 Tab 鍵進來（其他頁用方向鍵換），內容區只顯示它
  const pick = (index) => {
    buttons.forEach((tab, i) => {
      const selected = i === index;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      panels[tabs[i].key].hidden = !selected;
    });
    setTabHead(headId, tabs[index]);
    if (onPick !== undefined) {
      onPick(tabs[index].key);
    }
  };
  // 換頁後捲回頂端：上一頁捲到很下面時，新的一頁不會停在半路
  const go = (index) => {
    pick(index);
    window.scrollTo(0, 0);
  };
  tabs.forEach((tab, i) => {
    const tabId = idPrefix + '-' + tab.key;
    const panelId = tabId + '-panel';
    const node = el('button', {
      id: tabId, className: 'btn app-tab', type: 'button', role: 'tab', 'aria-controls': panelId,
    }, [tab.picture, el('span', { text: tab.label })]);
    node.addEventListener('click', () => go(i));
    buttons.push(node);
    panels[tab.key] = el('section', { id: panelId, className: 'app-tab-panel', role: 'tabpanel', 'aria-labelledby': tabId });
  });
  // 鍵盤：左右方向鍵換到相鄰的一頁，Home／End 到第一頁與最後一頁（WAI-ARIA 分頁的慣例）
  const onKey = (event) => {
    const current = buttons.indexOf(event.target);
    const last = buttons.length - 1;
    const targets = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: last };
    if (!Object.prototype.hasOwnProperty.call(targets, event.key)) {
      return;
    }
    event.preventDefault();
    // 第一頁再往左回到最後一頁，最後一頁再往右回到第一頁
    const next = (targets[event.key] + buttons.length) % buttons.length;
    go(next);
    buttons[next].focus();
  };
  const node = el('div', { className: 'app-tabs', role: 'tablist', 'aria-label': '分頁' }, buttons);
  node.addEventListener('keydown', onKey);
  pick(0);
  // 呼叫端改選某一頁：只換選中的分頁與頁首，不捲動（第一次畫內容時用）
  const select = (key) => {
    const index = tabs.findIndex((tab) => tab.key === key);
    if (index !== -1) {
      pick(index);
    }
  };
  return { node: node, panels: panels, select: select };
}

// ===== 7-1. 畫面導覽（page-tours spec、design D1～D10） =====

/**
 * 四組導覽的步驟（design D12 的表；改字、加一步都只改這裡）。
 * 每一步：target 是要露出的元素的選擇器，tab 是同時要切到的分頁 key（不切分頁是 null），title、text 是說明框的標題與說明。
 * ⚠ 第一步的 target 同時是「畫面好了沒」的判斷：它在畫面上才會自動開始（maybeAutoStartTour）
 * ⚠ 改了文字，看過的人不會重跳；要重跳就把 id 改名，例：'op-event-2'（design D6）
 */
const TOURS = {
  'op-list': [
    { target: '#op-body .list-actions .btn', tab: null, title: '建立賽程', text: '按這裡建立新的賽程：填名稱、正選人數，選號碼牌模式。建好就會出現在下面的清單。' },
    {
      target: '#op-body .event-list-box > .item-list > li:first-child, #op-body .event-list-box > .empty', tab: null, title: '賽程清單',
      text: '你建立的、或別人分享給你的賽程都列在這裡，右邊的標籤是目前進行到哪個階段。點一下進入賽程。',
    },
    { target: '#op-avatar-toggle', tab: null, title: '帳號選單', text: '換大頭貼、改密碼、登出都在這裡；admin 另外有「帳號管理」。想再看一次說明，按這裡的「說明」。' },
  ],
  'op-event': [
    { target: '#ev-tab-roster', tab: 'roster', title: '名單', text: '報到在這裡做：開賽前匯入名單或現場新增，點名字切換報到。產生第 1 輪後名單會鎖住。' },
    { target: '#ev-tab-bracket', tab: 'bracket', title: '對戰', text: '看比賽進度與對戰表。報到完在這裡處理號碼牌、產生第 1 輪；每一輪打完再產生下一輪，結束後顯示最終排名。' },
    { target: '#ev-tab-register', tab: 'register', title: '登記', text: '跟裁判頁一樣：選台、點贏的那一位、送出結果。已經有的結果也可以在這裡修改。' },
    {
      target: '#ev-tab-qr', tab: 'qr', title: 'QR',
      text: '參賽者 QR 可以投影或貼出來，參賽者掃了就能看自己的下一場。裁判 QR 只給裁判，不要公開；外流時按「重新產生裁判 QR」，舊的就失效。',
    },
    { target: '#fold-nav-toggle', tab: null, title: '目錄', text: '不常用與危險的功能在這裡，例如賽程設定、撤銷這一輪、刪除賽程；項目會隨階段改變。最下面可以換主色。' },
    { target: '#op-avatar-toggle', tab: null, title: '帳號選單', text: '回賽程清單、改密碼、登出都在這裡。想再看一次說明，按這裡的「說明」。' },
  ],
  'ref': [
    { target: '#ref-tab-register', tab: 'register', title: '登記', text: '先選你負責的台。正在打的那一場會出現在上面：點贏的那一位，按「送出結果」。按錯了，可以在「已有結果」按「修改」。' },
    { target: '#ref-tab-bracket', tab: 'bracket', title: '對戰表', text: '看整個比賽的對戰表，可以切換列表或樹狀圖。' },
    { target: '#ref-help', tab: null, title: '說明', text: '頁面每 15 秒自動更新，不用一直重新整理。想再看一次說明，按這裡。' },
  ],
  'player': [
    {
      target: '#p-tab-mine', tab: 'mine', title: '我的',
      text: '輸入你的號碼牌號碼，這裡會顯示你的下一場在幾號台、前面還有幾場。快輪到你時會跳出提醒，但手機要停在這個頁面才收得到。',
    },
    { target: '#p-tab-tables', tab: 'tables', title: '各台', text: '每一台現在正在打哪一場。' },
    { target: '#p-tab-bracket', tab: 'bracket', title: '對戰表', text: '完整的對戰表；忘記號碼可以在這裡找自己的名字。' },
    { target: '#p-help', tab: null, title: '說明', text: '頁面會自動更新。想再看一次說明，按這裡。' },
  ],
};

/** 露出的區塊比目標四邊各外擴幾 px。 */
const TOUR_HOLE_PAD = 6;

/** 說明框離畫面邊緣至少幾 px（跟 app.css 的 .tour-box 寬度與高度上限 100% - 32px 一致）。 */
const TOUR_EDGE = 16;

/** 說明框離露出的區塊幾 px。 */
const TOUR_GAP = 12;

/**
 * 目前開著的導覽；沒有開著時是 null。
 * 例：{id: 'ref', steps: TOURS.ref, index: 0, ctx: {select: …, tabPrefix: 'ref-tab'}, opener: #ref-help, fromTab: 'register', restoreTab: true, frame: 12, placed: ''}
 */
let tourOpen = null;

/** 目前畫面的導覽（頭像選單的「說明」、提醒關掉後的自動開始用）；沒有導覽的畫面是 null。例：{id: 'op-event', ctx: {select: …, tabPrefix: 'ev-tab'}} */
let tourScreen = null;

/**
 * 提醒層關掉時要不要再叫一次自動開始的旗標：參賽者頁第一次讀到資料時提醒層開著才是 true（fix-page-tours-followups D1）。
 * ⚠ 被頁首選單擋下的導覽不設，要等下次進到這個畫面；換畫面（setTourScreen）時清掉
 */
let tourAfterAlert = false;

/** 這一頁開著期間已經開始過的導覽 id：localStorage 寫不進去時，靠它避免每次自動更新又跳一次。 */
const tourStartedHere = new Set();

/** 導覽的 <dialog> 與裡面會換內容的元素（tourParts 建）；還沒用過是 null。 */
let tourUi = null;

/**
 * 這個瀏覽器能不能開導覽：要有 <dialog> 的 showModal（iOS Safari 15.4、Chrome 37 起，design D2）。
 *
 * @return {boolean} 不支援時導覽與入口都不出現，其他功能照常
 */
function toursSupported() {
  const hasDialog = typeof HTMLDialogElement === 'function';
  return hasDialog && typeof HTMLDialogElement.prototype.showModal === 'function';
}

/**
 * 這台瀏覽器看過的導覽（design D6）。
 *
 * @return {Array<string>} 例：['op-list', 'ref']；沒有紀錄、讀不到、內容不是 JSON 陣列時回 []
 */
function toursSeen() {
  const raw = storageGet('toursSeen');
  if (raw === null) {
    return [];
  }
  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    return [];
  }
  if (!Array.isArray(parsed)) {
    return [];
  }
  return parsed;
}

/**
 * 把一組導覽記成看過：導覽一開始就記，中途結束也算（design D6）。
 *
 * @param {string} id TOURS 的 key，例：'player'
 * @return {void}
 * ⚠ localStorage 寫不進去時導覽照常顯示，這一頁靠 tourStartedHere 不再自動開始
 */
function markTourSeen(id) {
  tourStartedHere.add(id);
  const seen = toursSeen();
  if (seen.includes(id)) {
    return;
  }
  seen.push(id);
  storageSet('toursSeen', JSON.stringify(seen));
}

/**
 * 登記目前這個畫面有哪一組導覽（design D1），並清掉上一個畫面留下的 tourAfterAlert。
 *
 * @param {string|null} id TOURS 的 key，例：'op-event'；沒有導覽的畫面給 null
 * @param {{select: function(string): void, tabPrefix: string}|null} ctx 畫面的分頁，例：{select: tabs.select, tabPrefix: 'ev-tab'}；沒有分頁（賽程清單）給 null
 * @return {void}
 */
function setTourScreen(id, ctx) {
  tourAfterAlert = false;
  if (id === null) {
    tourScreen = null;
    return;
  }
  tourScreen = { id: id, ctx: ctx };
}

/**
 * 導覽用的 <dialog>：全螢幕透明，裡面是露出區塊的洞與說明框（design D2）；第一次用時才建、放進 body，之後重複使用。
 *
 * @return {{dialog: HTMLDialogElement, hole: HTMLElement, box: HTMLElement, live: HTMLElement, count: HTMLElement, title: HTMLElement,
 *   text: HTMLElement, end: HTMLButtonElement, back: HTMLButtonElement, next: HTMLButtonElement}} live 是包住步驟數、標題與說明、畫面太矮時會捲動的那一塊
 * ⚠ showModal 讓頁面其他部分點不到、Tab 進不去，Esc 送 cancel；不用跟頁首、底部列搶 z-index
 */
function tourParts() {
  if (tourUi !== null) {
    return tourUi;
  }
  const hole = el('div', { className: 'tour-hole', 'aria-hidden': 'true' });
  const count = el('p', { className: 'tour-count num' });
  const title = el('h2', { id: 'tour-title', className: 'tour-title' });
  const text = el('p', { id: 'tour-text', className: 'tour-text' });
  const end = button('結束', { look: 'link' });
  end.classList.add('tour-end');
  const back = button('上一步');
  const next = button('下一步', { look: 'primary' });
  // 換步驟時讀螢幕軟體會念出新的步驟數、標題與說明
  const live = el('div', { className: 'tour-live', 'aria-live': 'polite' }, [count, title, text]);
  const box = el('div', { className: 'tour-box' }, [
    live,
    el('div', { className: 'tour-actions' }, [end, back, next]),
  ]);
  const dialog = el('dialog', { className: 'tour', 'aria-labelledby': 'tour-title', 'aria-describedby': 'tour-text' }, [hole, box]);
  next.addEventListener('click', () => {
    const isLast = tourOpen.index === tourOpen.steps.length - 1;
    if (isLast) {
      closeTour(true);
      return;
    }
    showTourStep(tourOpen.index + 1);
  });
  back.addEventListener('click', () => {
    showTourStep(tourOpen.index - 1);
    // 回到第 1 步「上一步」就消失了，焦點改給「下一步」
    if (back.hidden) {
      next.focus();
    }
  });
  end.addEventListener('click', () => closeTour(true));
  // Esc：自己關，等同「結束」
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    closeTour(true);
  });
  // 沒經過 closeTour 就關掉的（例：瀏覽器跳過 cancel 直接關）也要清理；剛關掉又開了新的導覽時不動
  dialog.addEventListener('close', () => {
    if (!dialog.open) {
      finishTour();
    }
  });
  // 使用者捲動說明時更新底部陰影（layout-shots 裝了假時鐘時 requestAnimationFrame 不跑，不能只靠 placeTour）
  live.addEventListener('scroll', syncTourCut);
  // Tab 只在說明框裡輪流，不跑到頁面或網址列；說明被截斷時文字區也是一站（fix-page-tours-followups D2）
  dialog.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab') {
      return;
    }
    event.preventDefault();
    const stops = [end, back, next].filter((node) => !node.hidden);
    // 文字區有 tabindex（說明被截斷）時排最前面，跟畫面由上而下的順序一致
    if (live.hasAttribute('tabindex')) {
      stops.unshift(live);
    }
    const at = stops.indexOf(document.activeElement);
    const step = event.shiftKey ? -1 : 1;
    let to = (at + step + stops.length) % stops.length;
    if (at === -1) {
      to = event.shiftKey ? stops.length - 1 : 0;
    }
    stops[to].focus();
  });
  document.body.append(dialog);
  tourUi = { dialog: dialog, hole: hole, box: box, live: live, count: count, title: title, text: text, end: end, back: back, next: next };
  return tourUi;
}

/**
 * 從第 1 步開始一組導覽：記成看過、蓋上遮罩、焦點移到「下一步」，之後每一格畫面重量一次位置（design D3、D8）。
 *
 * @param {string} id TOURS 的 key，例：'op-event'
 * @param {{select: function(string): void, tabPrefix: string}|null} ctx 畫面的分頁，例：{select: tabs.select, tabPrefix: 'ev-tab'}；賽程清單給 null
 * @param {Element|null} opener 導覽關掉後焦點還給誰，例：頭像鈕、「?」鈕；自動開始時是當時的 document.activeElement
 * @return {void}
 * ⚠ 瀏覽器不支援 <dialog> 時什麼都不做
 */
function startTour(id, ctx, opener) {
  if (!toursSupported()) {
    return;
  }
  if (tourOpen !== null) {
    closeTour(false);
  }
  closeHeadPop();
  markTourSeen(id);
  // 每一步的目標都在頁面頂端附近或固定在畫面上，先捲回頂端；結束後不捲回原位（design D18 C1）
  scrollWithoutAnimation(() => window.scrollTo(0, 0));
  const ui = tourParts();
  // 導覽前選中的分頁，關掉時切回來（design D5）
  let fromTab = null;
  if (ctx !== null) {
    const selected = document.querySelector('[id^="' + ctx.tabPrefix + '-"][aria-selected="true"]');
    if (selected !== null) {
      fromTab = selected.id.slice(ctx.tabPrefix.length + 1);
    }
  }
  const tour = { id: id, steps: TOURS[id], index: 0, ctx: ctx, opener: opener, fromTab: fromTab, restoreTab: true, frame: 0, placed: '' };
  tourOpen = tour;
  ui.dialog.showModal();
  showTourStep(0);
  ui.next.focus();
  // 面板重畫、自動更新、捲動、轉向、改視窗大小都靠這裡跟上；關掉或換成別的導覽就停
  const follow = () => {
    if (tourOpen !== tour) {
      return;
    }
    placeTour();
    tour.frame = requestAnimationFrame(follow);
  };
  tour.frame = requestAnimationFrame(follow);
}

/**
 * 換到第 index 步：切分頁、換文字與按鈕，流內的目標先捲進畫面，再同步量一次位置。
 *
 * @param {number} index 從 0 算，例：1（畫面上是「2 / 6」）
 * @return {void}
 * ⚠ 一定要同步量一次：layout-shots 用 page.clock.install() 時 requestAnimationFrame 不會跑（design D3）
 */
function showTourStep(index) {
  const tour = tourOpen;
  const ui = tourParts();
  const step = tour.steps[index];
  const lastIndex = tour.steps.length - 1;
  tour.index = index;
  if (step.tab !== null && tour.ctx !== null) {
    tour.ctx.select(step.tab);
  }
  ui.count.textContent = (index + 1) + ' / ' + tour.steps.length;
  ui.title.textContent = step.title;
  ui.text.textContent = step.text;
  // 每一步都從說明的開頭顯示：dialog 重複使用，不歸零的話會停在上一步或上一次捲到的位置（design D19 R1）
  ui.live.scrollTop = 0;
  ui.back.hidden = index === 0;
  ui.next.textContent = index === lastIndex ? '完成' : '下一步';
  const target = document.querySelector(step.target);
  if (target !== null && inPageFlow(target)) {
    scrollWithoutAnimation(() => {
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      revealBelowStickyHead(target);
    });
  }
  tour.placed = '';
  placeTour();
}

/**
 * 不帶動畫地捲動頁面：捲完當下位置就到，導覽接著量的才是捲完的位置（design D3、D18 C1）。
 *
 * @param {function(): void} scroll 捲動的動作，例：() => window.scrollTo(0, 0)
 * @return {void}
 * ⚠ Bootstrap 在 :root 設了 scroll-behavior: smooth，不擋的話捲動是動畫，量到的是捲到一半的位置
 * ⚠ 改成 auto 後一定要先讀一次 computed style，否則 scrollTo(0, 0) 照樣是動畫
 */
function scrollWithoutAnimation(scroll) {
  const root = document.documentElement;
  // html 原本的 inline scroll-behavior；沒有設過是 ''
  const before = root.style.getPropertyValue('scroll-behavior');
  root.style.setProperty('scroll-behavior', 'auto');
  // 讀一次讓瀏覽器馬上套用 auto：Chromium 的 scrollTo(0, 0) 不會先更新樣式，不讀的話還是照舊的 smooth 捲
  getComputedStyle(root).scrollBehavior;
  try {
    scroll();
  } finally {
    if (before === '') {
      root.style.removeProperty('scroll-behavior');
    } else {
      root.style.setProperty('scroll-behavior', before);
    }
  }
}

/**
 * 目標被黏在頂端的頁首蓋到時，把頁面往上捲回差的距離，讓露出的區塊整塊在頁首下面（design D18 C1）。
 *
 * @param {Element} target 流內的目標，例：「建立賽程」鈕、寬螢幕的 #ev-tab-roster
 * @return {void}
 * ⚠ scrollIntoView 的 nearest 會把畫面上方外面的目標捲到視窗最上緣，剛好在操作者的黏住頁首底下
 */
function revealBelowStickyHead(target) {
  const head = document.querySelector('.view:not([hidden]) .page-head');
  if (head === null) {
    return;
  }
  if (getComputedStyle(head).position !== 'sticky') {
    return;
  }
  const headBottom = head.getBoundingClientRect().bottom;
  const holeTop = target.getBoundingClientRect().top - TOUR_HOLE_PAD;
  if (holeTop >= headBottom) {
    return;
  }
  window.scrollBy(0, holeTop - headBottom);
}

/**
 * 元素是不是跟著頁面捲動：它和它的上層都不是 fixed 或 sticky（手機底部列、黏住的頁首不用捲）。
 *
 * @param {Element} node 例：#ev-tab-bracket
 * @return {boolean} 例：寬螢幕的分頁列、「建立賽程」鈕回 true；手機底部列的分頁鈕、操作者頁首的頭像鈕回 false
 */
function inPageFlow(node) {
  for (let at = node; at !== null && at !== document.body; at = at.parentElement) {
    const position = getComputedStyle(at).position;
    if (position === 'fixed' || position === 'sticky') {
      return false;
    }
  }
  return true;
}

/**
 * 把數字夾在上下限之間；上限比下限小（畫面太小）時取下限，說明框的上緣與左緣一定看得到。
 *
 * @param {number} value 例：-20
 * @param {number} low 例：16
 * @param {number} high 例：700
 * @return {number} 例：16
 */
function clampTo(value, low, high) {
  return Math.max(low, Math.min(value, high));
}

/**
 * 依目前這一步的目標位置擺洞與說明框（design D3、D4）；位置跟上次一樣就不動。
 * 目標中心在畫面下半部時說明框放洞的上方，否則放下方；左右對齊目標中心，夾在畫面內。找不到目標時不挖洞、整片蓋暗、說明框置中。
 *
 * @return {void}
 */
function placeTour() {
  const tour = tourOpen;
  const ui = tourParts();
  // 截斷狀態每一格都量：字型晚到、轉向會改變文字高度，說明框的位置卻可能沒變、下面會提早 return
  syncTourCut();
  const step = tour.steps[tour.index];
  const target = document.querySelector(step.target);
  // 目標的位置；找不到、或藏起來（寬高都是 0）時是 null
  let rect = null;
  if (target !== null) {
    const measured = target.getBoundingClientRect();
    const shown = measured.width > 0 || measured.height > 0;
    if (shown) {
      rect = measured;
    }
  }
  const viewW = ui.dialog.clientWidth;
  const viewH = ui.dialog.clientHeight;
  const boxW = ui.box.offsetWidth;
  const boxH = ui.box.offsetHeight;
  // 這一次要畫的位置寫成一個字串，跟上一次一樣就不用動
  let placed = 'none';
  if (rect !== null) {
    placed = [rect.top, rect.left, rect.width, rect.height].join(',');
  }
  placed += '|' + [viewW, viewH, boxW, boxH].join(',');
  if (placed === tour.placed) {
    return;
  }
  tour.placed = placed;
  if (rect === null) {
    ui.dialog.setAttribute('data-hole', 'none');
    ui.hole.hidden = true;
    ui.box.style.setProperty('top', clampTo((viewH - boxH) / 2, TOUR_EDGE, viewH) + 'px');
    ui.box.style.setProperty('left', clampTo((viewW - boxW) / 2, TOUR_EDGE, viewW) + 'px');
    return;
  }
  ui.dialog.setAttribute('data-hole', 'shown');
  ui.hole.hidden = false;
  const holeTop = rect.top - TOUR_HOLE_PAD;
  const holeBottom = rect.bottom + TOUR_HOLE_PAD;
  ui.hole.style.setProperty('top', holeTop + 'px');
  ui.hole.style.setProperty('left', (rect.left - TOUR_HOLE_PAD) + 'px');
  ui.hole.style.setProperty('width', (rect.width + TOUR_HOLE_PAD * 2) + 'px');
  ui.hole.style.setProperty('height', (rect.height + TOUR_HOLE_PAD * 2) + 'px');
  const inLowerHalf = rect.top + rect.height / 2 > viewH / 2;
  let boxTop = holeBottom + TOUR_GAP;
  if (inLowerHalf) {
    boxTop = holeTop - TOUR_GAP - boxH;
  }
  const boxLeft = rect.left + rect.width / 2 - boxW / 2;
  ui.box.style.setProperty('top', clampTo(boxTop, TOUR_EDGE, viewH - TOUR_EDGE - boxH) + 'px');
  ui.box.style.setProperty('left', clampTo(boxLeft, TOUR_EDGE, viewW - TOUR_EDGE - boxW) + 'px');
}

/**
 * 依說明文字有沒有被截斷，更新文字區的 Tab 停點（tabindex）與底部陰影（class is-more），fix-page-tours-followups D2、D3。
 * 截斷是內容比看得到的高度多 1px 以上；還沒捲到底時才有陰影。
 *
 * @return {void}
 * ⚠ placeTour 每一格畫面都會叫：只在值有變化時才寫屬性
 * ⚠ 不再截斷時要先把焦點移到「下一步」再拿掉 tabindex，否則焦點掉到 body
 */
function syncTourCut() {
  const ui = tourParts();
  const live = ui.live;
  // 文字區看不到的那一段有多高（px），例：37；放得下時是 0
  const hiddenHeight = live.scrollHeight - live.clientHeight;
  const cut = hiddenHeight > 1;
  const atEnd = live.scrollTop >= hiddenHeight - 1;
  const more = cut && !atEnd;
  const focusable = live.hasAttribute('tabindex');
  if (cut && !focusable) {
    live.setAttribute('tabindex', '0');
  }
  if (!cut && focusable) {
    if (document.activeElement === live) {
      ui.next.focus();
    }
    live.removeAttribute('tabindex');
  }
  if (live.classList.contains('is-more') !== more) {
    live.classList.toggle('is-more', more);
  }
}

/**
 * 關掉開著的導覽；沒有開著時什麼都不做。
 *
 * @param {boolean} restoreTab true 時切回導覽前的分頁（看完、結束、Esc、提醒）；換畫面時給 false，例：renderOp 開頭
 * @return {void}
 * ⚠ 清理在 finishTour 同步做完：呼叫端接著要移焦點（例：提醒層）時，不會被晚到的 close 事件搶走
 */
function closeTour(restoreTab) {
  if (tourOpen === null) {
    return;
  }
  tourOpen.restoreTab = restoreTab;
  tourParts().dialog.close();
  finishTour();
}

/**
 * 這個畫面的導覽開著時，把導覽結束後要切回的分頁改成 key（design D18 C3）。
 *
 * @param {{select: function(string): void, tabPrefix: string}} ctx 畫面的分頁，例：賽程頁的 tourCtx（{select: tourSelect, tabPrefix: 'ev-tab'}）
 * @param {string} key 導覽結束後要切到的分頁，例：'register'
 * @return {boolean} 改好了是 true；沒有導覽開著、或開著的是別的畫面的導覽時 false，呼叫端要自己切分頁
 */
function setTourReturnTab(ctx, key) {
  const ownTour = tourOpen !== null && tourOpen.ctx === ctx;
  if (!ownTour) {
    return false;
  }
  tourOpen.fromTab = key;
  return true;
}

/**
 * 導覽關掉後的清理：停止量位置、切回原本的分頁、還焦點（design D5、D8）；所有關法最後都到這裡，重複呼叫沒關係。
 *
 * @return {void}
 * ⚠ 焦點還給 opener；它已經被換掉時找同一個 id 的新元素（頭像鈕會重建），都找不到才給頁首的頁名
 */
function finishTour() {
  const tour = tourOpen;
  if (tour === null) {
    return;
  }
  tourOpen = null;
  cancelAnimationFrame(tour.frame);
  const goBack = tour.restoreTab && tour.ctx !== null && tour.fromTab !== null;
  if (goBack) {
    tour.ctx.select(tour.fromTab);
  }
  let opener = tour.opener;
  const replaced = opener !== null && !opener.isConnected && opener.id !== '';
  if (replaced) {
    opener = document.getElementById(opener.id);
  }
  const openerUsable = opener !== null && opener !== document.body && opener.isConnected && typeof opener.focus === 'function';
  if (openerUsable) {
    opener.focus();
    return;
  }
  const title = document.querySelector('.view:not([hidden]) .page-title');
  if (title !== null) {
    title.focus({ preventScroll: true });
  }
}

/**
 * 符合條件時自動開始一組導覽（design D7）：沒看過、沒有導覽開著、沒有頁首選單開著、沒有提醒層、第一步的目標已經在畫面上。
 * 可以重複呼叫，條件不成立就不做事。
 *
 * @param {string} id TOURS 的 key，例：'player'
 * @param {{select: function(string): void, tabPrefix: string}|null} ctx 畫面的分頁，例：{select: tabs.select, tabPrefix: 'p-tab'}；賽程清單給 null
 * @return {void}
 * ⚠ 使用者已經打開頁首選單（例：清單載入中打開頭像選單）時不搶，等下一次進到這個畫面（operator-header spec 的選單要維持打開）
 */
function maybeAutoStartTour(id, ctx) {
  const busy = !toursSupported() || tourOpen !== null || headPopOpen !== null;
  if (busy) {
    return;
  }
  const seen = tourStartedHere.has(id) || toursSeen().includes(id);
  if (seen) {
    return;
  }
  if (document.querySelector('.p-alert') !== null) {
    return;
  }
  if (document.querySelector(TOURS[id][0].target) === null) {
    return;
  }
  startTour(id, ctx, document.activeElement);
}

/**
 * 在裁判頁或參賽者頁頁首左邊放「?」說明鈕，按了從第 1 步開始這一頁的導覽（design D10）。
 *
 * @param {string} viewId 畫面的 id，例：'view-ref'
 * @param {string} buttonId 按鈕的 id，例：'ref-help'
 * @param {string} tourId TOURS 的 key，例：'ref'
 * @param {{select: function(string): void, tabPrefix: string}} ctx 這一頁的分頁，例：{select: tabs.select, tabPrefix: 'ref-tab'}
 * @return {HTMLButtonElement|null} 放好的按鈕；瀏覽器不支援導覽時不放、回 null
 * ⚠ 頁名順便補上 tabindex="-1"：導覽關掉、「?」已經不在畫面上時焦點改給頁名（design D8）
 */
function mountTourHelp(viewId, buttonId, tourId, ctx) {
  if (!toursSupported()) {
    return null;
  }
  const head = document.querySelector('#' + viewId + ' .page-head');
  const old = document.getElementById(buttonId);
  if (old !== null) {
    old.remove();
  }
  const help = el('button', { id: buttonId, className: 'btn head-round-btn tour-help', type: 'button', title: '說明', 'aria-label': '說明' }, [icon('circle-question-mark')]);
  help.addEventListener('click', () => startTour(tourId, ctx, help));
  head.prepend(help);
  head.querySelector('.page-title').tabIndex = -1;
  return help;
}

// ===== 8. 操作者頁 =====
//
// 畫面由網址決定：e＝賽程名稱（賽程頁）、s＝register（註冊）／accounts（帳號管理）／password（改密碼）／avatar（更換大頭貼）／create（建立賽程）。
// 沒有 token 時一律是登入或註冊，網址的 e、s 照樣留著，登入後回到原本要去的畫面。
// 換畫面用 history.pushState，手機的「上一頁」才會回到上一個畫面。

/** 下一次畫面要在標題底下顯示的提示，顯示一次就清掉；例：{text: '密碼已更新', isError: false}。 */
let opNotice = null;

/** 伺服器說這個帳號要先改密碼（臨時密碼登入）；true 時不管網址一律顯示改密碼畫面。 */
let opMustChange = false;

/** 畫面的流水號，每畫一次加 1；非同步讀取回來時比對，畫面已經換掉就不寫進去。 */
let opRenderSeq = 0;

/** 這個分頁目前畫面用的 token（renderOp 從瀏覽器讀到的）；例：'1765886400000.0.1765843200000.victor.9f86…'。別的分頁改密碼換了 token 時，用來分辨失效的是不是這一張。 */
let opToken = null;

/**
 * 回賽程頁時要停在哪個分頁、要顯示什麼提示（design D4），只有一格；沒有時是 null。
 * 例：{name: '2026 春季賽', tab: 'qr', flash: null}（從「QR」開了賽程設定）、{name: '2026 春季賽', tab: 'bracket', flash: {round: '已產生第 2 輪：4 場，分到 2 台'}}；
 * tab 是 null 時用這個階段的預設分頁。賽程頁第一次畫完就清掉；離開賽程相關的畫面時 renderOp 也清掉
 */
let opEventView = null;

/**
 * 賽程頁最後一次拿到的賽程資料（design D5），只存一個賽程；沒有時是 null。
 * 例：{name: '2026 春季賽', data: {phase: 'playing', snap: {ev: […], pl: […], rd: […], mt: […]}}；開獨立畫面、回賽程頁時直接拿來畫，不讀 GAS
 * ⚠ 不會自己變新：只有賽程頁讀到資料、獨立畫面寫入成功時更新；離開賽程相關的畫面、刪除賽程成功時清掉
 */
let opEventCache = null;

/**
 * 已經拿到的是這個賽程的資料時，換成新的；是別的賽程或已經清掉就不動（design D11 的 F1、F3）。
 *
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @param {{phase: string, snap: object}} data 新的完整賽程資料，例：{phase: 'playing', snap: {ev: […], pl: […], rd: […], mt: […]}}
 * @return {void}
 * ⚠ 只換資料、不重畫：晚到的回應不可以改變目前的畫面
 */
function refreshEventCache(name, data) {
  const cacheIsHere = opEventCache !== null && opEventCache.name === name;
  if (cacheIsHere) {
    opEventCache = { name: name, data: newerEventData(name, data) };
  }
}

/**
 * 回應裡的賽程資料跟已經拿到的比，挑比較新的那一份（design D16）：同時送出的請求回來的先後不一定等於伺服器寫入的先後。
 *
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @param {{snap: {rev: number}}} data 回應裡的賽程資料，例：{phase: 'checkin', snap: {rev: 1765843200000, ev: […], pl: […], rd: [], mt: []}, manage: true}
 * @return {object} 已經拿到的是這個賽程、而且版本號比回應的大時回已經拿到的那份；其他時候回 data
 * ⚠ 伺服器每次寫入都重建快照、版本號只增不減，所以版本號大的那份一定包含版本號小的那份寫的東西
 */
function newerEventData(name, data) {
  const cacheIsHere = opEventCache !== null && opEventCache.name === name;
  if (!cacheIsHere) {
    return data;
  }
  const cachedRev = opEventCache.data.snap.rev;
  const incomingRev = data.snap.rev;
  const bothKnown = typeof cachedRev === 'number' && typeof incomingRev === 'number';
  if (bothKnown && incomingRev < cachedRev) {
    return opEventCache.data;
  }
  return data;
}

/**
 * 已經拿到的是這個賽程的資料時丟掉，下次回賽程頁、開獨立畫面時重讀 GAS（design D11 的 F1）。
 *
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @return {void}
 */
function dropEventCache(name) {
  const cacheIsHere = opEventCache !== null && opEventCache.name === name;
  if (cacheIsHere) {
    opEventCache = null;
  }
}

/**
 * 剛從賽程頁點進去刪掉的賽程名稱（design D11 的 F4）；沒有時是 null。
 * 例：'2026 春季賽'。刪除成功後退回賽程頁那一筆瀏覽紀錄，renderOp 看到這個賽程的網址就換成賽程清單，用一次就清掉
 */
let opLeftDeleted = null;

/**
 * 空的報到佇列（design D6）。
 *
 * @param {string} name 賽程名稱，例：'2026 春季賽'；還沒畫報到區塊時給 ''
 * @return {{name: string, sending: Map<number, boolean>, waiting: Map<number, boolean>, tagErrors: Map<number, string>, view: (object|null)}}
 *   例：{name: '2026 春季賽', sending: Map{}, waiting: Map{}, tagErrors: Map{}, view: null}
 */
function emptyCheckin(name) {
  return { name: name, sending: new Map(), waiting: new Map(), tagErrors: new Map(), view: null };
}

/**
 * 賽程頁還沒存好的報到（design D6），只記一個賽程。sending 是已經送出、還沒回來的那一批，waiting 是送出期間再點、等下一批送的，
 * 都是序號 → 目標狀態（true＝報到），例：{name: '2026 春季賽', sending: Map{12 → true}, waiting: Map{15 → true, 3 → false}, tagErrors: Map{…}, view: {…}}；
 * tagErrors 是號碼沒存到的人底下要一直顯示的說明（序號 → 說明，design D13），例：Map{15 → '號碼 7 已經給了「王小明」（序號 3）'}；
 * view 是畫面上的報到區塊登記的 {repaint, keep, tagFailed}（checkinSection 每次建好就換），還沒有時是 null
 * ⚠ 不跟著整頁重畫：checkinSection 重建時從這裡疊加畫面狀態；renderOp 換畫面時整份換成空的
 */
let opCheckin = emptyCheckin('');

/** renderOp 最後畫的畫面網址（路徑＋查詢字串），例：'/beybladeX_Meta_Atlas/match/?e=2026+%E6%98%A5%E5%AD%A3%E8%B3%BD'；報到還沒存好時按上一頁，用它把網址推回來（design D7）。 */
let opShownUrl = '';

/** 報到還沒存好時擋下換畫面的提示（roster-checkin spec）。 */
const MSG_CHECKIN_BUSY = '報到還在儲存，存好再離開';

/**
 * 還有沒存好的報到嗎（design D7）。
 *
 * @return {boolean} sending 或 waiting 不是空的時回 true
 */
function checkinBusy() {
  return opCheckin.sending.size > 0 || opCheckin.waiting.size > 0;
}

/**
 * 在賽程頁分頁外面的狀態區顯示一句話（design D7）：報到沒存到、報到還在儲存時擋下換畫面，不管停在哪個分頁都看得到。
 *
 * @param {string} text 要顯示的話，例：'報到還在儲存，存好再離開'；給 '' 就清空
 * @return {void}
 * ⚠ 不在賽程頁時（找不到 #ev-status）不做事
 */
function checkinStatus(text) {
  const box = document.getElementById('ev-status');
  if (box === null) {
    return;
  }
  if (text === '') {
    box.replaceChildren();
    return;
  }
  box.replaceChildren(el('div', { className: 'notice error alert alert-danger' }, [icon('circle-alert'), el('span', { text: text })]));
}

/** 賽程頁的獨立畫面（網址 ?e=賽程&s=這些值，design D3）。 */
const EVENT_SUB_KINDS = ['walkin', 'import', 'round', 'undo', 'settings', 'share', 'delete'];

/** 賽程頁獨立畫面拿到資料前的頁名；產生、撤銷拿到資料後換成「產生第 N 輪」「撤銷第 N 輪」。 */
const EVENT_SUB_TITLES = {
  walkin: '現場新增',
  import: '匯入名單',
  round: '產生下一輪',
  undo: '撤銷一輪',
  settings: '賽程設定',
  share: '分享',
  delete: '刪除賽程',
};

/**
 * 操作者頁啟動：上一頁／下一頁時重畫，然後畫出目前網址的畫面。
 *
 * @return {void}
 * ⚠ 報到還沒存好時上一頁不換畫面、關閉分頁要瀏覽器確認（design D7）
 */
function startOp() {
  window.addEventListener('popstate', () => {
    if (checkinBusy()) {
      // 網址已經被瀏覽器換成上一筆：推回賽程頁的網址、不重畫（多一筆瀏覽紀錄，見 design 的 Risks）
      history.pushState(null, '', opShownUrl);
      checkinStatus(MSG_CHECKIN_BUSY);
      return;
    }
    renderOp(true);
  });
  window.addEventListener('beforeunload', (event) => {
    if (checkinBusy()) {
      event.preventDefault();
      // 舊版瀏覽器要設 returnValue 才會跳離開確認
      event.returnValue = '';
    }
  });
  renderOp(false);
}

/**
 * 從網址參數與登入狀態決定操作者頁該顯示哪個畫面。
 *
 * @param {string} search 網址的查詢字串，例：'?e=2026%20%E6%98%A5%E5%AD%A3%E8%B3%BD'
 * @param {boolean} loggedIn 有沒有存 token，例：true
 * @return {{screen: string, eventName: string}} screen 是 'login'、'register'、'list'、'event'、'tags'（號碼對照表）、'board'（投影對戰表）、
 *   EVENT_SUB_KINDS 之一（賽程頁的獨立畫面，例：'settings'）、'accounts'、'password'、'avatar'（更換大頭貼）或 'create'，
 *   例：{screen: 'event', eventName: '2026 春季賽'}；號碼對照表、投影對戰表、獨立畫面沒有賽程名稱時是 'list'
 */
function opRoute(search, loggedIn) {
  const params = new URLSearchParams(search);
  const screenParam = params.get('s');
  let eventName = '';
  if (params.has('e')) {
    eventName = params.get('e').trim();
  }
  if (!loggedIn) {
    if (screenParam === 'register') {
      return { screen: 'register', eventName: '' };
    }
    return { screen: 'login', eventName: '' };
  }
  const isAccountScreen = screenParam === 'accounts' || screenParam === 'password' || screenParam === 'avatar';
  if (isAccountScreen) {
    return { screen: screenParam, eventName: '' };
  }
  if (screenParam === 'create') {
    return { screen: 'create', eventName: '' };
  }
  const isTagTable = screenParam === 'tags' && eventName !== '';
  if (isTagTable) {
    return { screen: 'tags', eventName: eventName };
  }
  const isBoard = screenParam === 'board' && eventName !== '';
  if (isBoard) {
    return { screen: 'board', eventName: eventName };
  }
  const isEventSub = EVENT_SUB_KINDS.includes(screenParam) && eventName !== '';
  if (isEventSub) {
    return { screen: screenParam, eventName: eventName };
  }
  if (eventName !== '') {
    return { screen: 'event', eventName: eventName };
  }
  return { screen: 'list', eventName: '' };
}

/**
 * 組出操作者頁的站內網址：同一個路徑，只換查詢字串。
 *
 * @param {Object<string, string>} params 網址參數，例：{e: '2026 春季賽'}；{} 是賽程清單
 * @return {string} 例：'/beybladeX_Meta_Atlas/match/?e=2026+%E6%98%A5%E5%AD%A3%E8%B3%BD'
 */
function opUrl(params) {
  const query = new URLSearchParams(params).toString();
  if (query === '') {
    return location.pathname;
  }
  return location.pathname + '?' + query;
}

/**
 * 換到操作者頁的另一個畫面。
 *
 * @param {Object<string, string>} params 網址參數，例：{s: 'accounts'}
 * @param {boolean=} replace true 時取代目前這筆瀏覽紀錄（登出、被導回清單這類不該按上一頁回來的情況），例：true
 * @return {void}
 * ⚠ 報到還沒存好時，replace 不是 true 的（使用者自己要換畫面）不換、在狀態區提示（design D7）；replace 是被導走，照常換
 */
function opGo(params, replace) {
  const blocked = !replace && checkinBusy();
  if (blocked) {
    checkinStatus(MSG_CHECKIN_BUSY);
    return;
  }
  const url = opUrl(params);
  if (replace) {
    history.replaceState(null, '', url);
  } else {
    history.pushState(null, '', url);
  }
  renderOp(true);
}

/**
 * 換掉頁首右格裡畫面自己的按鈕（賽程頁的目錄鈕）；換主色鈕固定在它左邊，不在這裡換。
 *
 * @param {HTMLElement|null} node 要放的按鈕，例：foldNav().node；給 null 就清空
 * @return {void}
 * ⚠ 頁首在 #op-body 外面，換畫面不會跟著重畫，所以 renderOp 每次都要先給 null 清掉
 * ⚠ 放了按鈕（賽程頁的目錄）時藏起換主色鈕、主色改在目錄裡選；給 null 時換主色鈕放回頁首最右邊（design D11）
 */
function setHeadTools(node) {
  const tools = document.getElementById('op-head-tools');
  const accentToggle = document.querySelector('#op-head .accent-toggle');
  if (node === null) {
    tools.replaceChildren();
    accentToggle.hidden = false;
    return;
  }
  // 主色選單開著就先收起，免得 headPopOpen 指著藏起來的按鈕
  const accentMenuOpen = headPopOpen !== null && headPopOpen.toggle === accentToggle;
  if (accentMenuOpen) {
    closeHeadPop();
  }
  accentToggle.hidden = true;
  tools.replaceChildren(node);
}

/**
 * 換掉標題列站名底下那一行：目前在看哪個賽程。
 *
 * @param {string|null} name 賽程名稱，例：'2026 春季賽'；給 null 就藏起來（賽程清單、帳號這類不屬於某個賽程的畫面）
 * @return {void}
 * ⚠ 跟 setHeadTools 一樣在 #op-body 外面，renderOp 每次都要重設；名稱是使用者輸入的，走 textContent
 */
function setHeadEvent(name) {
  const line = document.getElementById('op-head-event');
  if (name === null) {
    line.textContent = '';
    line.hidden = true;
    return;
  }
  line.textContent = name;
  line.hidden = false;
}

/**
 * 拿頁首賽程名稱同一行、靠右的「最後更新」位置，換成這個畫面的 class 與文字（使用者 2026-12-17 要求跟賽程名稱同一行）。
 *
 * @param {string} id 位置的 id，例：'p-head-stamp'
 * @param {string} className 這個畫面自己的 class，例：'p-updated'；清空時給 ''
 * @param {string} text 一開始的文字，例：'每 15 秒自動更新'；沒有時給 ''（空的時候整行不佔位置）
 * @return {HTMLElement} 那個 <p>，畫面之後直接改它的 textContent
 * ⚠ 位置在畫面外面（index.html 的頁首），換畫面不會跟著消失，所以操作者頁每次 renderOp 都先清空
 */
function headStamp(id, className, text) {
  const stamp = document.getElementById(id);
  stamp.className = ('page-head-stamp ' + className).trim();
  stamp.textContent = text;
  return stamp;
}

/** 最近一次載入的自己的帳號（賽程清單、更換大頭貼、loadMeForHead 會設），頭像鈕用；還沒載入過、或登出後是 null。例：{id: 'victor', role: 'admin', avatar: ''} */
let opMe = null;

/**
 * 操作者頁每個畫面的頁名、返回鈕去處與副標（design D6，operator-header spec 的 Back button targets）。
 *
 * @param {{screen: string, eventName: string}} route opRoute 的結果，例：{screen: 'tags', eventName: '2026 春季賽'}
 * @param {boolean} forced 是不是臨時密碼登入後的強制改密碼，例：false
 * @return {{title: string, back: (Object<string, string>|null), backLabel: string, sub: (string|null), avatar: boolean}}
 *   例：{title: '號碼對照表', back: {e: '2026 春季賽'}, backLabel: '回賽程頁', sub: '2026 春季賽', avatar: false}；
 *   back 是返回鈕要去的網址參數，null 是沒有返回鈕；avatar 是 true 時左格放頭像鈕（賽程清單與原本返回清單的畫面，design D14）；sub 是 null 時不顯示副標
 * ⚠ 賽程頁的 title 是 ''：頁名是目前的分頁，由 eventScreen 的 tabBar 寫
 */
function opHeadSpec(route, forced) {
  // 原本返回賽程清單的畫面：左格改放頭像鈕，回清單走頭像選單的「賽程清單」（design D14、D15）
  const toList = { title: '', back: null, backLabel: '', sub: null, avatar: true };
  if (forced) {
    return { title: '請先改密碼', back: null, backLabel: '', sub: null, avatar: false };
  }
  if (route.screen === 'login') {
    return { title: '登入', back: null, backLabel: '', sub: null, avatar: false };
  }
  if (route.screen === 'register') {
    return { title: '註冊新帳號', back: {}, backLabel: '回登入畫面', sub: null, avatar: false };
  }
  if (route.screen === 'password') {
    return Object.assign(toList, { title: '改密碼' });
  }
  if (route.screen === 'accounts') {
    return Object.assign(toList, { title: '帳號管理' });
  }
  if (route.screen === 'create') {
    return Object.assign(toList, { title: '建立賽程' });
  }
  if (route.screen === 'avatar') {
    return Object.assign(toList, { title: '更換大頭貼' });
  }
  if (route.screen === 'event') {
    return Object.assign(toList, { title: '', sub: route.eventName });
  }
  const toEvent = { back: { e: route.eventName }, backLabel: '回賽程頁', sub: route.eventName, avatar: false };
  if (route.screen === 'tags') {
    return Object.assign({ title: '號碼對照表' }, toEvent);
  }
  if (route.screen === 'board') {
    return Object.assign({ title: '對戰表' }, toEvent);
  }
  if (EVENT_SUB_KINDS.includes(route.screen)) {
    return Object.assign({ title: EVENT_SUB_TITLES[route.screen] }, toEvent);
  }
  return { title: '賽事配對', back: null, backLabel: '', sub: null, avatar: true };
}

/**
 * 頁首左格的圓形返回鈕（照參考圖：圓鈕只放「‹」，去哪裡寫在 aria-label 與滑鼠停留提示）。
 *
 * @param {Object<string, string>} params 按了要去的畫面的網址參數，例：{e: '2026 春季賽'}；{} 是賽程清單（沒登入時是登入畫面）
 * @param {string} label 去處的說明，例：'回賽程頁'
 * @return {HTMLButtonElement} 按鈕
 */
function headBackButton(params, label) {
  const back = el('button', { id: 'op-head-back', className: 'btn head-round-btn', type: 'button', title: label, 'aria-label': label }, [icon('chevron-left')]);
  back.addEventListener('click', () => opGo(params));
  return back;
}

/** 大頭貼 data URL 必須的開頭；跟 Code.gs 的 AVATAR_PREFIX 一樣（run-checks 會比對）。 */
const AVATAR_PREFIX = 'data:image/jpeg;base64,';

/** 大頭貼 data URL 的最多字元數；跟 Code.gs 的 AVATAR_MAX_CHARS 一樣（run-checks 會比對）。 */
const AVATAR_MAX_CHARS = 45000;

/**
 * 預設頭像上的字：帳號名的第一個字，英文字母轉大寫。
 *
 * @param {string} id 帳號，例：'victor'、'小明'
 * @return {string} 例：'V'、'小'；表情符號整個保留（'😀abc' 回 '😀'）；空字串回 '?'
 * ⚠ 用 Array.from 取第一個字：直接取 [0] 會把表情符號切成半個
 */
function avatarInitial(id) {
  const first = Array.from(String(id).trim())[0];
  if (first === undefined) {
    return '?';
  }
  if (/^[a-z]$/.test(first)) {
    return first.toUpperCase();
  }
  return first;
}

/**
 * 一個頭像：有大頭貼時是圖片，沒有時是主色圓底＋帳號名第一個字（account-avatar spec 的 Default avatar）。
 *
 * @param {string} id 帳號，例：'victor'
 * @param {string} avatar 大頭貼 data URL，例：'data:image/jpeg;base64,/9j/…'；沒有時是 ''
 * @param {string} sizeClass 大小的 class，例：'avatar-head'（頁首）、'avatar-row'（帳號清單）、'avatar-big'（更換大頭貼畫面）
 * @return {HTMLElement} <img class="avatar …"> 或 <span class="avatar avatar-initial …">；兩種都是裝飾，帳號名由旁邊的文字或按鈕的 aria-label 說
 * ⚠ 不是 JPEG data URL 的值（試算表被手動改過）一律當成沒有大頭貼，不放進 src
 */
function avatarNode(id, avatar, sizeClass) {
  const usable = typeof avatar === 'string' && avatar.startsWith(AVATAR_PREFIX);
  if (usable) {
    return el('img', { className: 'avatar ' + sizeClass, src: avatar, alt: '' });
  }
  return el('span', { className: 'avatar avatar-initial ' + sizeClass, 'aria-hidden': 'true', text: avatarInitial(id) });
}

/**
 * 頭像選單的一行：左邊圓形圖示、右邊文字；點了先收起選單再做事（外觀跟「目錄」一樣）。
 *
 * @param {SVGSVGElement} picture 圖示，例：icon('key-round')
 * @param {string} label 文字，例：'改密碼'
 * @param {function(): void} run 點了要做的事，例：() => opGo({ s: 'password' })
 * @return {HTMLLIElement} 一行
 */
function avatarMenuRow(picture, label, run) {
  const item = el('button', { className: 'fold-menu-item', type: 'button', 'data-danger': 'false' }, [
    el('span', { className: 'fold-menu-icon' }, [picture]),
    el('span', { className: 'fold-menu-text' }, [el('span', { className: 'fold-menu-title', text: label })]),
  ]);
  item.addEventListener('click', () => {
    closeHeadPop();
    run();
  });
  return el('li', {}, [item]);
}

/**
 * 頁首左格的頭像鈕（賽程清單與原本返回清單的畫面），按了從按鈕下面長出頭像選單（operator-header spec 的 Avatar menu）。
 * 不在賽程清單時，選單多一行「賽程清單」（design D14）。
 *
 * @param {{id: string, role: string, avatar: string}|null} me listEvents 回的自己的帳號，例：{id: 'victor', role: 'admin', avatar: ''}；
 *   還沒載入（或載入失敗）時給 null：頭像是灰色圓，選單少了第一行與「帳號管理」，但照樣登出得了
 * @return {HTMLElement} 放進 #op-head-left 的節點
 * ⚠ 選單放在左格裡、左格沒有定位，選單的位置照樣以整條頁首為準（app.css 的 .head-pop）
 */
function avatarSlot(me) {
  const panelId = 'op-avatar-menu';
  let picture = el('span', { className: 'avatar avatar-head avatar-pending', 'aria-hidden': 'true' });
  if (me !== null) {
    picture = avatarNode(me.id, me.avatar, 'avatar-head');
  }
  const toggle = el('button', {
    id: 'op-avatar-toggle', className: 'btn head-round-btn avatar-btn head-pop-btn', type: 'button',
    title: '帳號選單', 'aria-label': '帳號選單', 'aria-expanded': 'false', 'aria-controls': panelId,
  }, [picture]);
  const rows = [];
  if (me !== null) {
    rows.push(el('li', { className: 'avatar-menu-who', text: me.id + '（' + me.role + '）' }));
  }
  const onList = opRoute(location.search, true).screen === 'list';
  if (!onList) {
    rows.push(avatarMenuRow(icon('list'), '賽程清單', () => opGo({})));
  }
  rows.push(avatarMenuRow(icon('image'), '更換大頭貼', () => opGo({ s: 'avatar' })));
  rows.push(avatarMenuRow(icon('key-round'), '改密碼', () => opGo({ s: 'password' })));
  const isAdmin = me !== null && me.role === ROLE_ADMIN;
  if (isAdmin) {
    rows.push(avatarMenuRow(icon('users'), '帳號管理', () => opGo({ s: 'accounts' })));
  }
  // 有導覽的畫面（賽程清單、賽程頁）多一行「說明」，從第 1 步重看（design D10）。
  // 看網址決定：頭像鈕在 renderOp 組畫面之前就建好，那時畫面還沒 setTourScreen；點的時候畫面已經登記好了
  const onTourScreen = onList || opRoute(location.search, true).screen === 'event';
  const showHelp = onTourScreen && toursSupported();
  if (showHelp) {
    rows.push(avatarMenuRow(icon('circle-question-mark'), '說明', () => {
      if (tourScreen !== null) {
        startTour(tourScreen.id, tourScreen.ctx, toggle);
      }
    }));
  }
  // 登出是取代瀏覽紀錄換畫面，opGo 不會擋：報到還沒存好時在這裡擋（design D7、D14）
  rows.push(avatarMenuRow(icon('log-out'), '登出', () => {
    if (checkinBusy()) {
      checkinStatus(MSG_CHECKIN_BUSY);
      return;
    }
    logout();
  }));
  const panel = el('div', { id: panelId, className: 'avatar-menu head-pop head-pop-left', hidden: true }, [
    el('ul', { className: 'fold-menu-list' }, rows),
  ]);
  toggle.addEventListener('click', () => {
    if (panel.hidden) {
      openHeadPop(toggle, panel);
    } else {
      closeHeadPop();
    }
  });
  return el('div', { className: 'avatar-slot' }, [toggle, panel]);
}

/**
 * 換掉頁首左格（返回鈕、頭像鈕或空的）。
 *
 * @param {HTMLElement|null} node 要放的東西，例：headBackButton({ e: '2026 春季賽' }, '回賽程頁')、avatarSlot(opMe)；給 null 就清空
 * @return {void}
 */
function setHeadLeft(node) {
  const left = document.getElementById('op-head-left');
  if (node === null) {
    left.replaceChildren();
    return;
  }
  left.replaceChildren(node);
}

/** 正在背景補讀自己帳號時用的 token，例：'1765886400000.0.…'；沒有在讀時是 null（同一個 token 不重複送）。 */
let opMeLoading = null;

/**
 * 頁首放了頭像鈕、但還沒載入過自己的帳號時（直接打開賽程頁網址、重新載入），背景讀一次 listEvents 的 me 換上真的頭像（design D14）。
 *
 * @param {string} token 登入時拿到的 token，例：'1765886400000.0.1765843200000.victor.9f86…'
 * @return {Promise<void>}
 * ⚠ 不跑讀取條（不是人按的）；失敗就留著灰色頭像；回來時換了帳號、已經有 opMe、或頁首左格已經不是頭像鈕就不換
 */
async function loadMeForHead(token) {
  if (opMeLoading === token) {
    return;
  }
  opMeLoading = token;
  const result = await callApi('listEvents', [token]);
  opMeLoading = null;
  const sameToken = storageGet('token') === token;
  const avatarShown = document.getElementById('op-avatar-toggle') !== null;
  const canShow = result.ok && sameToken && avatarShown && opMe === null;
  if (canShow) {
    setHeadAvatar(result.data.me);
  }
}

/**
 * 賽程清單載入後記下自己的帳號，並把頁首的頭像鈕換成真的頭像。
 *
 * @param {{id: string, role: string, avatar: string}} me listEvents 回的 me，例：{id: 'victor', role: 'admin', avatar: ''}
 * @return {void}
 */
function setHeadAvatar(me) {
  opMe = me;
  const left = document.getElementById('op-head-left');
  // 重建前記下來：頭像選單是不是開著、焦點是不是在舊的頭像鈕或選單裡
  const menuWasOpen = headPopOpen !== null && headPopOpen.panel.id === 'op-avatar-menu';
  const focusWasInside = left.contains(document.activeElement);
  // 頭像選單開著才先收起來，免得 headPopOpen 指著等一下被換掉的舊選單；換主色選單不在左格、不會被換掉，開著就讓它開著（design D11 的 F6）
  if (menuWasOpen) {
    closeHeadPop();
  }
  setHeadLeft(avatarSlot(me));
  const toggle = document.getElementById('op-avatar-toggle');
  if (menuWasOpen) {
    openHeadPop(toggle, document.getElementById('op-avatar-menu'));
  }
  if (focusWasInside) {
    toggle.focus();
  }
}

/**
 * 這個畫面是不是賽程相關的：賽程頁、它的獨立畫面、號碼對照表、投影對戰表（design D4）。
 *
 * @param {string} screen opRoute 的 screen，例：'settings'
 * @return {boolean} 例：'event'、'tags'、'board'、'walkin' 回 true；'list'、'login'、'avatar' 回 false
 */
function isEventScreen(screen) {
  if (screen === 'event' || screen === 'tags' || screen === 'board') {
    return true;
  }
  return EVENT_SUB_KINDS.includes(screen);
}

/**
 * 依網址與登入狀態重畫操作者頁：頁首四個位置（左格、頁名、右格、副標）與內容一起換。
 *
 * @param {boolean} moveFocus true 時捲回頂端並把焦點移到頁首的頁名（換畫面時用；第一次載入不移），例：true
 * @return {void}
 */
function renderOp(moveFocus) {
  opRenderSeq += 1;
  // 會走到這裡的換畫面，使用者自己按的在報到存好前已經被 opGo／popstate 擋下，剩下的是被導走（登入失效、賽程不存在、沒有權限）：
  // 還沒存好的報到作廢，晚到的回應靠 opRenderSeq 丟掉
  opCheckin = emptyCheckin('');
  // 選單的按鈕等一下會被換掉，先收起來，免得 headPopOpen 指著已經不在畫面上的按鈕
  closeHeadPop();
  // 換畫面：開著的導覽關掉、不切回分頁；有導覽的畫面（賽程清單、賽程頁）在底下組畫面時再登記（design D5、D8）
  closeTour(false);
  setTourScreen(null, null);
  const token = storageGet('token');
  opToken = token;
  const loggedIn = token !== null && token !== '';
  if (!loggedIn) {
    opMustChange = false;
    opMe = null;
  }
  let route = opRoute(location.search, loggedIn);
  // 剛從賽程頁刪掉的賽程：退回它那一筆瀏覽紀錄時換成賽程清單，不讀 GAS、不顯示「找不到賽程」（design D11 的 F4）
  const backToDeleted = opLeftDeleted !== null && route.eventName === opLeftDeleted;
  opLeftDeleted = null;
  if (backToDeleted) {
    history.replaceState(null, '', opUrl({}));
    route = opRoute(location.search, loggedIn);
  }
  opShownUrl = location.pathname + location.search;
  const forced = loggedIn && opMustChange;
  // 離開賽程相關的畫面（賽程清單、登入、帳號…）：回賽程頁的分頁與已經拿到的資料都不再用（design D4、D5）
  const staysOnEvent = !forced && isEventScreen(route.screen);
  if (!staysOnEvent) {
    opEventView = null;
    opEventCache = null;
  }
  const head = opHeadSpec(route, forced);
  document.getElementById('op-head-title').textContent = head.title;
  if (head.back !== null) {
    setHeadLeft(headBackButton(head.back, head.backLabel));
  } else if (head.avatar) {
    // 先用上次載入的帳號；賽程清單與更換大頭貼自己會讀，其他畫面還沒載入過時背景補讀（design D14）
    setHeadLeft(avatarSlot(opMe));
    const readsMeItself = route.screen === 'list' || route.screen === 'avatar';
    if (opMe === null && !readsMeItself) {
      loadMeForHead(token);
    }
  } else {
    setHeadLeft(null);
  }
  setHeadEvent(head.sub);
  // 先清掉上一個畫面放在頁首右格的按鈕，要放的畫面（賽程頁）在底下組畫面時再放回去
  setHeadTools(null);
  // 最後更新時間只有投影對戰表會寫，換畫面先清空
  headStamp('op-head-stamp', '', '');
  // 深色只屬於投影對戰表：先回到全站的米白，要畫的是投影對戰表時 boardScreen 再照記住的選擇加回去
  document.documentElement.classList.remove(THEME_DARK_CLASS);
  // 投影對戰表要用整個螢幕寬度，其他畫面維持手機寬度
  let wide = false;
  let screen;
  if (forced) {
    screen = passwordScreen(token, true);
  } else if (route.screen === 'login') {
    screen = loginScreen();
  } else if (route.screen === 'register') {
    screen = registerScreen();
  } else if (route.screen === 'password') {
    screen = passwordScreen(token, false);
  } else if (route.screen === 'accounts') {
    screen = accountsScreen(token);
  } else if (route.screen === 'avatar') {
    screen = avatarScreen(token);
  } else if (route.screen === 'create') {
    screen = createEventScreen(token);
  } else if (route.screen === 'event') {
    screen = eventScreen(token, route.eventName);
  } else if (route.screen === 'tags') {
    screen = tagTableScreen(token, route.eventName);
  } else if (route.screen === 'board') {
    screen = boardScreen(token, route.eventName);
    wide = true;
  } else if (EVENT_SUB_KINDS.includes(route.screen)) {
    screen = eventSubScreen(token, route.eventName, route.screen);
  } else {
    screen = listScreen(token);
  }
  document.getElementById('view-op').closest('.page').classList.toggle('page-wide', wide);
  // 全螢幕是對戰表的功能，離開對戰表就一起離開
  const leaveFullscreen = !wide && Boolean(document.fullscreenElement);
  if (leaveFullscreen) {
    document.exitFullscreen().catch(() => {});
  }
  const body = document.getElementById('op-body');
  body.replaceChildren(screen);
  if (moveFocus) {
    window.scrollTo(0, 0);
    // tabIndex -1 的頁名：讀螢幕軟體才知道換頁了（operator-header spec）
    document.getElementById('op-head-title').focus();
  }
}

/**
 * 組一個畫面：（上方工具列）＋待顯示的提示＋內容；頁名在頁首，不在這裡。
 *
 * @param {Array<Node>} children 內容
 * @param {Array<Node>=} top 內容上方的東西；沒有時省略
 * @return {HTMLElement} <div class="screen">
 */
function screenFrame(children, top) {
  const parts = [];
  if (top !== undefined) {
    parts.push(el('div', { className: 'toolbar' }, top));
  }
  const notice = takeNotice();
  if (notice !== null) {
    parts.push(notice);
  }
  return el('div', { className: 'screen' }, parts.concat(children));
}

/**
 * 有動作鈕的畫面：電腦版動作鈕在內容底下；手機版固定在螢幕最下面（底部列），整條寬度平分給各顆按鈕（design D7）。
 *
 * @param {Array<Node>} children 內容
 * @param {Array<HTMLElement>} actions 底部列的按鈕，例：[重新整理鈕]；沒有時給 []，就沒有底部列
 * @param {HTMLElement=} actionError 動作鈕的錯誤訊息，例：<p class="form-error">；沒有時省略
 * @return {HTMLElement} <div class="screen">，有動作鈕時多加 has-app-bar
 * ⚠ 返回鈕或頭像鈕在頁首左格（renderOp 放），不在底部列；底部列的版面全在 app.css 的媒體查詢裡
 */
function backScreen(children, actions, actionError) {
  const parts = children.slice();
  if (actions.length > 0) {
    parts.push(el('div', { className: 'toolbar app-bar-actions' }, actions));
  }
  if (actionError !== undefined) {
    actionError.classList.add('app-bar-error');
    parts.push(actionError);
  }
  const frame = screenFrame(parts);
  if (actions.length > 0) {
    frame.classList.add('has-app-bar');
  }
  return frame;
}

/**
 * 取出待顯示的提示並清掉，同一則只顯示一次。
 *
 * @return {HTMLElement|null} 例：<div class="notice alert alert-success" role="status">密碼已更新</div>；沒有提示時回 null
 */
function takeNotice() {
  if (opNotice === null) {
    return null;
  }
  const notice = opNotice;
  opNotice = null;
  const text = el('span', { text: notice.text });
  if (notice.isError) {
    return el('div', { className: 'notice error alert alert-danger', role: 'alert' }, [icon('circle-alert'), text]);
  }
  return el('div', { className: 'notice alert alert-success', role: 'status' }, [icon('circle-check'), text]);
}

/**
 * 處理「要重新登入」與「要先改密碼」的回應：清 token 回登入畫面，或切到改密碼畫面。
 *
 * @param {{ok: boolean, error: string, code: string}} result callApi 的結果，例：{ok: false, error: '登入已失效，請重新登入', code: 'login'}
 * @return {boolean} 已經換掉畫面時回 true，呼叫端就不用再顯示錯誤
 * ⚠ 瀏覽器裡的 token 已經被別的分頁換掉時不刪它，改用它重畫（D15）：同一個瀏覽器的分頁共用一張 token
 */
function handleSessionCode(result) {
  if (result.code === CODE_LOGIN) {
    // 別的分頁改了密碼或重新登入：失效的是這個畫面手上的舊 token，瀏覽器裡的新 token 還能用
    const stored = storageGet('token');
    const hasStored = stored !== null && stored !== '';
    const replacedByOtherTab = hasStored && stored !== opToken;
    if (replacedByOtherTab) {
      renderOp(true);
      return true;
    }
    storageRemove('token');
    opNotice = { text: result.error, isError: true };
    renderOp(true);
    return true;
  }
  if (result.code === CODE_MUST_CHANGE) {
    opMustChange = true;
    renderOp(true);
    return true;
  }
  return false;
}

/**
 * 操作者頁的按鈕呼叫：callWithButton，再處理要重新登入／先改密碼的回應。
 *
 * @param {HTMLButtonElement} button 被按的按鈕
 * @param {HTMLElement} errorBox 顯示錯誤的元素
 * @param {string} action 例：'setAccountStatus'
 * @param {Array} args 例：[token, 'amy', '已啟用']
 * @return {Promise<{ok: boolean, data: *, error: string, code: string}>} callApi 的結果
 * ⚠ 回應回來時畫面已經換掉，就不處理要重新登入／先改密碼（D15，同 loadBlock）；呼叫端自己再比對 opRenderSeq 丟掉結果
 */
async function opCall(button, errorBox, action, args) {
  // 送出時的 opRenderSeq
  const seq = opRenderSeq;
  const result = await callWithButton(button, errorBox, action, args);
  const sameScreen = seq === opRenderSeq;
  if (!result.ok && sameScreen) {
    handleSessionCode(result);
  }
  return result;
}

/**
 * 載入畫面上的一塊資料：成功交給 render 畫內容；失敗時錯誤與重試鈕顯示在這一塊裡。
 *
 * @param {HTMLElement} box 放這塊內容的容器，例：賽程清單的 <div>
 * @param {{action: string, args: Array, what: string, skeleton: (HTMLElement|null), render: function(*): void, onFailure: (function(object): boolean|undefined)}} job
 *   例：{action: 'listEvents', args: [token], what: '賽程清單', skeleton: skeletonList(3, 'event-item'), render: (data) => …}；
 *   skeleton 是 null 時保留目前內容（重新整理用）；onFailure 回 true 代表呼叫端已處理，可省略
 * @return {Promise<void>}
 * ⚠ 讀取期間換了畫面就什麼都不做，不會把舊畫面的資料寫進新畫面
 */
async function loadBlock(box, job) {
  const seq = opRenderSeq;
  if (job.skeleton !== null) {
    box.replaceChildren(job.skeleton);
  }
  box.setAttribute('aria-busy', 'true');
  const result = await withLoadingBar(callApi(job.action, job.args));
  if (seq !== opRenderSeq) {
    return;
  }
  box.removeAttribute('aria-busy');
  if (result.ok) {
    job.render(result.data);
    return;
  }
  if (handleSessionCode(result)) {
    return;
  }
  const handled = job.onFailure !== undefined && job.onFailure(result);
  if (handled) {
    return;
  }
  const retry = button('重試', { look: 'outline-danger', icon: 'rotate-cw' });
  retry.addEventListener('click', () => loadBlock(box, Object.assign({}, job, { skeleton: null })));
  box.replaceChildren(el('div', { className: 'block-error alert alert-danger', role: 'alert' }, [
    icon('circle-alert'),
    el('span', { text: job.what + '載入失敗：' + result.error }),
    retry,
  ]));
}

/**
 * 登入或第一個帳號註冊成功後存 token，記下要不要先改密碼。
 *
 * @param {{token: string, mustChange: boolean}} session 伺服器回的登入資料，例：{token: '1765886400000.0.…', id: 'victor', role: 'admin', mustChange: false}
 * @param {HTMLElement} errorBox 存不進瀏覽器時顯示錯誤的地方
 * @return {boolean} 存好了回 true
 */
function startSession(session, errorBox) {
  if (!storageSet('token', session.token)) {
    errorBox.textContent = MSG_STORAGE_BLOCKED;
    return false;
  }
  opMustChange = session.mustChange;
  // 換了帳號登入：上一個帳號的頭像不能先拿來顯示
  opMe = null;
  return true;
}

/**
 * 登出：刪掉 token，回到登入畫面。
 *
 * @return {void}
 * ⚠ token 是無狀態的，伺服器那邊不用通知；要讓別台裝置的登入失效得改密碼，或靠 admin 停用、重設密碼
 */
function logout() {
  storageRemove('token');
  opMustChange = false;
  opMe = null;
  opNotice = { text: '已登出', isError: false };
  opGo({}, true);
}

// ----- 登入、註冊、改密碼 -----

/**
 * 登入畫面。
 *
 * @return {HTMLElement} 畫面
 */
function loginScreen() {
  const idInput = el('input', {
    id: 'login-id', className: 'form-control', type: 'text', name: 'username',
    autocomplete: 'username', autocapitalize: 'none', spellcheck: false, maxLength: ACCOUNT_ID_MAX_CHARS,
  });
  const pwInput = el('input', { id: 'login-pw', className: 'form-control', type: 'password', name: 'password', autocomplete: 'current-password' });
  const error = el('p', { className: 'form-error', 'aria-live': 'polite' });
  const submit = button('登入', { look: 'primary', icon: 'log-in', submit: true, wide: true });
  const form = el('form', { className: 'form' }, [field('帳號', idInput), field('密碼', pwInput), submit, error]);
  form.addEventListener('submit', async (event) => {
    // 一律自己處理送出，不讓瀏覽器真的送表單（CSP 的 form-action 是 'none'）
    event.preventDefault();
    clearInvalid(form, error);
    if (idInput.value.trim() === '') {
      rejectField(idInput, error, '請輸入帳號');
      return;
    }
    if (pwInput.value === '') {
      rejectField(pwInput, error, '請輸入密碼');
      return;
    }
    const result = await callWithButton(submit, error, 'login', [idInput.value, pwInput.value]);
    if (!result.ok) {
      return;
    }
    if (startSession(result.data, error)) {
      renderOp(true);
    }
  });

  const toRegister = button('註冊新帳號', { icon: 'user-plus', wide: true });
  toRegister.addEventListener('click', () => opGo({ s: 'register' }));
  const other = el('div', { className: 'form-aside' }, [el('p', { className: 'hint', text: '還沒有帳號？' }), toRegister]);
  return screenFrame([noteCard([form]), other]);
}

/**
 * 註冊畫面：第一個帳號直接登入成 admin，之後的帳號回登入畫面等啟用。
 *
 * @return {HTMLElement} 畫面
 */
function registerScreen() {
  const idInput = el('input', {
    id: 'reg-id', className: 'form-control', type: 'text', name: 'username',
    autocomplete: 'username', autocapitalize: 'none', spellcheck: false, maxLength: ACCOUNT_ID_MAX_CHARS,
  });
  const pwInput = el('input', { id: 'reg-pw', className: 'form-control', type: 'password', name: 'new-password', autocomplete: 'new-password' });
  const pw2Input = el('input', { id: 'reg-pw2', className: 'form-control', type: 'password', name: 'new-password-again', autocomplete: 'new-password' });
  const error = el('p', { className: 'form-error', 'aria-live': 'polite' });
  const submit = button('註冊', { look: 'primary', icon: 'user-plus', submit: true, wide: true });
  const form = el('form', { className: 'form' }, [
    field('帳號', idInput, '最多 ' + ACCOUNT_ID_MAX_CHARS + ' 個字，登入時要打一樣的'),
    field('密碼', pwInput, '至少 ' + PASSWORD_MIN_CHARS + ' 個字元'),
    field('再輸入一次密碼', pw2Input),
    submit,
    error,
  ]);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearInvalid(form, error);
    if (idInput.value.trim() === '') {
      rejectField(idInput, error, '請輸入帳號');
      return;
    }
    if (pwInput.value.length < PASSWORD_MIN_CHARS) {
      rejectField(pwInput, error, '密碼至少要 ' + PASSWORD_MIN_CHARS + ' 個字元');
      return;
    }
    if (pw2Input.value !== pwInput.value) {
      rejectField(pw2Input, error, '兩次輸入的密碼不一樣');
      return;
    }
    const result = await callWithButton(submit, error, 'register', [idInput.value, pwInput.value]);
    if (!result.ok) {
      return;
    }
    if (result.data.session === null) {
      opNotice = { text: '註冊完成。請等管理員啟用後再登入。', isError: false };
      opGo({}, true);
      return;
    }
    if (startSession(result.data.session, error)) {
      opNotice = { text: '註冊完成。你是第一個帳號，已設為 admin，可以到「帳號管理」啟用之後註冊的人。', isError: false };
      opGo({}, true);
    }
  });

  const toLogin = button('回登入畫面', { icon: 'chevron-left', wide: true });
  toLogin.addEventListener('click', () => opGo({}, true));
  const note = el('p', { className: 'hint screen-lead', text: '第一個註冊的帳號會成為 admin；之後註冊的帳號要等 admin 啟用才能登入。' });
  return screenFrame([note, noteCard([form]), el('div', { className: 'form-aside' }, [toLogin])]);
}

/**
 * 改密碼畫面。臨時密碼登入時是「必須先改」的版本：沒有取消，只能改或登出。
 *
 * @param {string} token 登入時拿到的 token
 * @param {boolean} forced true 是臨時密碼登入後的強制版，例：false
 * @return {HTMLElement} 畫面
 */
function passwordScreen(token, forced) {
  let currentLabel = '目前的密碼';
  if (forced) {
    currentLabel = '臨時密碼';
  }
  const currentInput = el('input', { id: 'pw-current', className: 'form-control', type: 'password', name: 'current-password', autocomplete: 'current-password' });
  const newInput = el('input', { id: 'pw-new', className: 'form-control', type: 'password', name: 'new-password', autocomplete: 'new-password' });
  const new2Input = el('input', { id: 'pw-new2', className: 'form-control', type: 'password', name: 'new-password-again', autocomplete: 'new-password' });
  const error = el('p', { className: 'form-error', 'aria-live': 'polite' });
  const submit = button('更新密碼', { look: 'primary', icon: 'key-round', submit: true, wide: true });
  const form = el('form', { className: 'form' }, [
    field(currentLabel, currentInput),
    field('新密碼', newInput, '至少 ' + PASSWORD_MIN_CHARS + ' 個字元'),
    field('再輸入一次新密碼', new2Input),
    submit,
    error,
  ]);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearInvalid(form, error);
    if (currentInput.value === '') {
      rejectField(currentInput, error, '請輸入' + currentLabel);
      return;
    }
    if (newInput.value.length < PASSWORD_MIN_CHARS) {
      rejectField(newInput, error, '密碼至少要 ' + PASSWORD_MIN_CHARS + ' 個字元');
      return;
    }
    if (new2Input.value !== newInput.value) {
      rejectField(new2Input, error, '兩次輸入的新密碼不一樣');
      return;
    }
    const result = await opCall(submit, error, 'changePassword', [token, currentInput.value, newInput.value]);
    if (!result.ok) {
      return;
    }
    // 改密碼後舊 token 失效（N2）：先存伺服器發的新 token，再換畫面
    if (!startSession(result.data, error)) {
      return;
    }
    opNotice = { text: '密碼已更新', isError: false };
    if (forced) {
      // 留在原本的網址：登入前要去哪個畫面，改完就到哪個畫面
      renderOp(true);
    } else {
      opGo({}, true);
    }
  });

  const parts = [];
  if (forced) {
    parts.push(el('p', { className: 'hint screen-lead', text: '你是用臨時密碼登入的，請先設定自己的新密碼才能繼續使用。' }));
  }
  parts.push(noteCard([form]));
  let leave;
  if (forced) {
    leave = button('登出', { icon: 'log-out', wide: true });
    leave.addEventListener('click', logout);
  } else {
    leave = button('取消，回賽程清單', { icon: 'chevron-left', wide: true });
    leave.addEventListener('click', () => opGo({}, true));
  }
  parts.push(el('div', { className: 'form-aside' }, [leave]));
  return screenFrame(parts);
}

// ----- 賽程清單與賽程頁 -----

/**
 * 賽程清單畫面（首頁）：「建立賽程」與全部賽程；帳號相關的動作在頁首左上的頭像選單（operator-header spec）。
 *
 * @param {string} token 登入時拿到的 token
 * @return {HTMLElement} 畫面
 */
function listScreen(token) {
  const toCreate = button('建立賽程', { look: 'primary', icon: 'calendar-plus' });
  toCreate.addEventListener('click', () => opGo({ s: 'create' }));

  const box = el('div', { className: 'event-list-box' });
  const frame = screenFrame([el('div', { className: 'list-actions' }, [toCreate]), box]);
  setTourScreen('op-list', null);
  loadBlock(box, {
    action: 'listEvents',
    args: [token],
    what: '賽程清單',
    skeleton: skeletonList(3, 'event-item'),
    render: (data) => {
      setHeadAvatar(data.me);
      box.replaceChildren(eventList(data.events));
      // 清單載入成功才算畫好；第一次進來自動跳導覽（design D7）
      maybeAutoStartTour('op-list', null);
    },
  });
  return frame;
}

/**
 * 賽程清單本體；沒有賽程時說明清單會出現什麼。
 *
 * @param {Array<{name: string, creator: string, createdAt: number|null, phase: string}>} events listEvents 回的賽程，
 *   例：[{name: '2026 春季賽', creator: 'amy', createdAt: 1765843200000, phase: 'playing'}]
 * @return {HTMLElement} <ul class="item-list"> 或空狀態說明
 */
function eventList(events) {
  if (events.length === 0) {
    return el('div', { className: 'empty' }, [
      el('span', { className: 'empty-icon' }, [icon('calendar-plus')]),
      el('p', { className: 'empty-title', text: '還沒有賽程。' }),
      el('p', { className: 'hint', text: '你建立的、或別人分享給你的賽程會列在這裡。要開別人的賽程，請建立者或 admin 分享給你。' }),
    ]);
  }
  const items = events.map((ev) => {
    const metaText = eventMeta(ev);
    const meta = el('span', { className: 'item-meta' });
    if (metaText !== '') {
      meta.append(icon('clock'), metaText);
    }
    // 階段標籤跟名稱放同一行，第二行的建立資訊才有整行的寬度
    const head = el('span', { className: 'event-head' }, [el('span', { className: 'item-title', text: ev.name }), phaseBadge(ev.phase)]);
    const link = el('a', { className: 'event-item', href: opUrl({ e: ev.name }) }, [
      el('span', { className: 'event-icon' }, [icon('swords')]),
      el('span', { className: 'event-main' }, [head, meta]),
      el('span', { className: 'event-go' }, [icon('chevron-right')]),
    ]);
    link.addEventListener('click', (event) => {
      // 按著 Ctrl／⌘／Shift 或用中鍵點，照瀏覽器原本的方式開新分頁
      const wantsNewTab = event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0;
      if (wantsNewTab) {
        return;
      }
      event.preventDefault();
      opGo({ e: ev.name });
    });
    return el('li', {}, [link]);
  });
  return el('ul', { className: 'item-list' }, items);
}

/**
 * 賽程清單每一項的第二行：建立時間與建立者。
 *
 * @param {{creator: string, createdAt: number|null}} ev 例：{creator: 'amy', createdAt: 1765843200000}
 * @return {string} 例：'2026-12-16 08:00 由 amy 建立'；時間或建立者空白時省略那一段
 */
function eventMeta(ev) {
  const parts = [];
  if (typeof ev.createdAt === 'number') {
    parts.push(formatTime(ev.createdAt));
  }
  if (ev.creator !== '') {
    parts.push('由 ' + ev.creator + ' 建立');
  }
  return parts.join(' ');
}

/**
 * 賽程已經不存在（被別人刪掉）時回賽程清單並說明。
 *
 * @param {{code: string}} result callApi 的結果，例：{ok: false, data: null, error: '賽程不存在', code: 'noEvent'}
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @return {boolean} 是「賽程不存在」、已經換到清單時回 true；其他錯誤回 false，由呼叫端顯示
 */
function leaveIfGone(result, name) {
  if (result.code !== CODE_NO_EVENT) {
    return false;
  }
  opNotice = { text: '找不到賽程「' + name + '」，可能已經被刪除', isError: true };
  opGo({}, true);
  return true;
}

/**
 * 這個帳號沒有賽程的權限（沒被分享、或分享被取消）時，丟掉已經拿到的資料、回賽程清單並說明（event-sharing spec、design D11）。
 *
 * @param {{code: string}} result callApi 的結果，例：{ok: false, data: null, error: '沒有這個賽程的權限，請找建立者或 admin 分享給你', code: 'noAccess'}
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @return {boolean} 是「沒有權限」、已經換到清單時回 true；其他錯誤回 false，由呼叫端顯示
 * ⚠ 不可以說成「可能已經被刪除」：賽程還在，只是這個帳號看不到
 */
function leaveNoAccess(result, name) {
  if (result.code !== CODE_NO_ACCESS) {
    return false;
  }
  dropEventCache(name);
  opNotice = { text: '沒有賽程「' + name + '」的權限，請找建立者或 admin 分享給你', isError: true };
  opGo({}, true);
  return true;
}

/**
 * 賽程頁：4 個分頁「名單｜對戰｜登記｜QR」，一次只顯示一頁；手機版分頁在底部列、最右邊一格是「重新整理」（event-page-tabs spec、design D2）。
 * 不常用與危險的功能在右上角的「目錄」，各自是一個獨立畫面（eventSubScreen）；頁首左格是頭像鈕，回賽程清單走頭像選單（design D14、D15）。
 *
 * @param {string} token 登入時拿到的 token
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @return {HTMLElement} 畫面
 * ⚠ 從獨立畫面、號碼對照表、投影對戰表回來時用 opEventCache 直接畫、不讀 GAS（design D5）；其他時候讀 getEvent
 */
function eventScreen(token, name) {
  // 目前選中的分頁 key（'roster'、'bracket'、'register'、'qr'）；tabBar 一建好就會寫進來
  let currentTab = null;
  // 第一次讀 GAS 期間是 true；這段時間點的分頁要保留（design D11 的 F5）
  let firstLoading = false;
  // 使用者在第一次讀取期間自己點過分頁：資料回來時不換成預設分頁
  let pickedWhileLoading = false;
  // 導覽正在切分頁：這次切換不算使用者點的（design D18 C3）
  let tourPicking = false;
  // 頁首右邊的「已報到 N 人」：停在「名單」分頁、而且名單不是空的時顯示，其他時候清空（design D9）；tabBar 一建好就會呼叫，要寫在它前面
  const paintHeadCount = () => {
    const cacheIsHere = opEventCache !== null && opEventCache.name === name;
    const showCount = currentTab === 'roster' && cacheIsHere && opEventCache.data.snap.pl.length > 0;
    if (showCount) {
      headStamp('op-head-stamp', 'roster-count', rosterCountText(opEventCache.data.snap, opCheckin));
    } else {
      headStamp('op-head-stamp', '', '');
    }
  };
  // 賽程頁的 4 個分頁（名單、對戰、登記、QR）；圖示直接寫 icon('名稱')，run-checks.mjs 靠這個寫法找出用到哪些圖示
  const tabs = tabBar('ev-tab', [
    { key: 'roster', label: '名單', picture: icon('users') },
    { key: 'bracket', label: '對戰', picture: icon('trophy') },
    { key: 'register', label: '登記', picture: icon('pencil') },
    { key: 'qr', label: 'QR', picture: icon('qr-code') },
  ], 'op-head-title', (key) => {
    currentTab = key;
    if (firstLoading && !tourPicking) {
      pickedWhileLoading = true;
    }
    paintHeadCount();
  });
  // 換到這個賽程的獨立畫面（含號碼對照表、投影對戰表）：先記下目前的分頁，返回時回到這一頁（design D4）
  const openSub = (s) => {
    opEventView = { name: name, tab: currentTab, flash: null };
    opGo({ e: name, s: s });
  };
  const nav = foldNav(openSub);
  const panels = tabs.panels;
  // 導覽切分頁用的分頁列（design D1、D5）；包一層，讀取中導覽切的分頁不算使用者點的（design D18 C3）
  const tourSelect = (key) => {
    tourPicking = true;
    try {
      tabs.select(key);
    } finally {
      tourPicking = false;
    }
  };
  const tourCtx = { select: tourSelect, tabPrefix: 'ev-tab' };
  setTourScreen('op-event', tourCtx);
  // 第一次讀取時的灰塊與失敗訊息，放在分頁外面：不管停在哪一頁都看得到
  const loadBox = el('div', { className: 'ev-load' });
  // 報到沒存到、報到還在儲存時擋下換畫面的提示（design D7），也在分頁外面、放在分頁內容的最上方；內容由 checkinStatus 換
  const statusBox = el('div', { id: 'ev-status', className: 'ev-status', role: 'status' });
  const refresh = button('重新整理', { icon: 'rotate-cw', disabled: true });
  const refreshError = el('p', { className: 'form-error', 'aria-live': 'polite' });
  const frame = backScreen([tabs.node, statusBox, panels.roster, panels.bracket, panels.register, panels.qr, loadBox], [refresh], refreshError);
  frame.classList.add('has-tabs', 'has-tabs-4', 'ev-screen');
  setHeadTools(nav.node);
  // 做「登記」分頁內容的函式；選過的台記在它裡面。show 寫在後面，用箭頭函式等到真的登記成功才取用
  const buildRegister = eventRegister(token, name, (data, flash) => show(data, flash));

  // 拿到賽程資料後重畫 4 個分頁的內容：分頁列不重建、選中的分頁不變；第一次載入、重新整理、分頁裡的動作共用。
  // flash 是剛做完某個動作要帶到新畫面的東西：分頁裡的動作例：{checkin: {query: '678', seq: 12, note: ''}}、{tags: '已把 30 人隨機編成 1～30 號'}、
  // {refQr: '已換成新的裁判 QR…'}、{register: '已登記第 5 場：#10 趙六 贏'}；從獨立畫面做完事回來例：{round: '已產生第 2 輪：4 場，分到 2 台'}、
  // {walkin: {seq: 41, name: '陳大文'}}、{imported: {count: 40, …}}、{settings: '設定已儲存'}、{shared: '已分享給 amy、bob'}；平常省略
  const show = (incoming, flash) => {
    const done = flash || {};
    // 晚到的回應可能比已經拿到的舊：一律畫比較新的那一份（design D16）
    const data = newerEventData(name, incoming);
    opEventCache = { name: name, data: data };
    nav.setItems(menuTargets(data));
    // 有人正在名單的搜尋框或號碼欄打字：名單原地更新，不換掉輸入框（design D16）
    const rosterInPlace = done.checkin !== undefined && done.checkin.inPlace === true && opCheckin.view !== null;
    if (rosterInPlace) {
      opCheckin.view.repaint();
      opCheckin.view.note(done.checkin.seq, done.checkin.note);
    } else {
      panels.roster.replaceChildren(rosterTab(token, name, data, show, done, openSub));
    }
    panels.bracket.replaceChildren(bracketTab(token, name, data, show, done, openSub));
    panels.register.replaceChildren(registerTab(data, done, buildRegister));
    panels.qr.replaceChildren(qrSection(token, name, data.snap, show, done.refQr));
    // 現場新增、匯入的結果放在「名單」最上面；賽程設定的提示放在回來的那一頁最上面
    if (done.walkin !== undefined) {
      panels.roster.prepend(statusNotice(walkinAddedText(done.walkin)));
    }
    if (done.imported !== undefined) {
      panels.roster.prepend(importResult(done.imported));
    }
    if (done.settings !== undefined) {
      panels[currentTab].prepend(statusNotice(done.settings));
    }
    if (done.shared !== undefined) {
      panels[currentTab].prepend(statusNotice(done.shared));
    }
    paintHeadCount();
    refresh.disabled = false;
  };
  // 從獨立畫面、號碼對照表、投影對戰表回來時記的分頁與提示（只用這一次）；從賽程清單點進來、重新載入時是 null
  let view = null;
  const viewIsHere = opEventView !== null && opEventView.name === name;
  if (viewIsHere) {
    view = opEventView;
  }
  opEventView = null;
  // 第一次畫：先選分頁（回來時是 view 記的那一頁，其他時候是這個階段的預設分頁），再畫內容
  const firstShow = (data) => {
    firstLoading = false;
    loadBox.replaceChildren();
    let tab = defaultTab(data.phase);
    let flash;
    if (view !== null && view.tab !== null) {
      tab = view.tab;
    }
    if (view !== null && view.flash !== null) {
      flash = view.flash;
    }
    if (!pickedWhileLoading) {
      // 讀取中開的導覽還開著：不在中途換分頁，改成導覽結束後切過去（design D18 C3）
      const deferred = setTourReturnTab(tourCtx, tab);
      if (!deferred) {
        tabs.select(tab);
      }
    }
    show(data, flash);
    // 第一次畫好才自動跳導覽（design D7）；用快取直接畫時畫面還沒放進頁面，等 renderOp 放好再判斷
    queueMicrotask(() => maybeAutoStartTour('op-event', tourCtx));
  };
  // 賽程被別人刪掉、或這個帳號沒有權限：回清單並說明
  const gone = (result) => leaveIfGone(result, name) || leaveNoAccess(result, name);
  // 建這個畫面時的 opRenderSeq：重新整理的回應晚到、畫面已經換掉時用來丟掉回應（N4，照抄對戰表）
  const seq = opRenderSeq;

  refresh.addEventListener('click', async () => {
    // 報到還沒存好：重讀會蓋掉畫面上還在儲存的勾記，先不讀（design D7）
    if (checkinBusy()) {
      checkinStatus(MSG_CHECKIN_BUSY);
      return;
    }
    const result = await opCall(refresh, refreshError, 'getEvent', [token, name]);
    if (seq !== opRenderSeq) {
      return;
    }
    if (result.ok) {
      show(result.data);
    } else {
      gone(result);
    }
  });
  // 回來的而且已經拿到這個賽程的資料：直接畫，不讀 GAS（design D5）
  const cacheIsHere = opEventCache !== null && opEventCache.name === name;
  const useCache = view !== null && cacheIsHere;
  if (useCache) {
    firstShow(opEventCache.data);
    return frame;
  }
  firstLoading = true;
  loadBlock(loadBox, {
    action: 'getEvent',
    args: [token, name],
    what: '賽程資料',
    skeleton: el('div', { className: 'skeleton skeleton-block', 'aria-hidden': 'true' }),
    render: firstShow,
    onFailure: gone,
  });
  return frame;
}

/**
 * 獨立畫面做完事回到賽程頁時，放在分頁最上面的成功提示（design D3）。
 *
 * @param {string} text 提示文字，例：'設定已儲存'
 * @return {HTMLElement} <div class="notice alert alert-success" role="status">
 */
function statusNotice(text) {
  return el('div', { className: 'notice alert alert-success', role: 'status' }, [icon('circle-check'), el('span', { text: text })]);
}

/**
 * 獨立畫面做完事：更新已經拿到的資料，回賽程頁看得到結果的那一頁並顯示提示（design D3、D4）。
 *
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @param {string} kind 做完的是哪個獨立畫面，EVENT_SUB_KINDS 之一，例：'round'
 * @param {{phase: string, snap: object}} data 寫入成功回的完整賽程資料，例：{phase: 'playing', snap: {ev: […], pl: […], rd: […], mt: […]}}
 * @param {object} flash 要帶回賽程頁的提示，例：{round: '已產生第 2 輪：4 場，分到 2 台'}、{walkin: {seq: 41, name: '陳大文'}}、{settings: '設定已儲存'}
 * @return {void}
 * ⚠ 從賽程頁點進來的退回賽程頁那一筆瀏覽紀錄，直接開網址的用 replace 換掉獨立畫面那一筆：兩種都不會讓手機的「上一頁」回到送出過的表單（design D11 的 F4）
 */
function finishSub(name, kind, data, flash) {
  // 是不是從這個賽程的賽程頁點進來的（openSub 記了分頁）：是的話上一筆瀏覽紀錄就是那個賽程頁
  const fromEventPage = opEventView !== null && opEventView.name === name;
  // 進來前停在哪一頁；直接開網址進來時是 null，回到這個階段的預設分頁
  let prevTab = null;
  if (fromEventPage) {
    prevTab = opEventView.tab;
  }
  opEventCache = { name: name, data: data };
  opEventView = { name: name, tab: tabAfter(kind, prevTab), flash: flash };
  if (fromEventPage) {
    // popstate 時 renderOp 用上面記的分頁、提示與資料畫賽程頁
    history.back();
    return;
  }
  opGo({ e: name }, true);
}

/**
 * 賽程頁的獨立畫面（網址 ?e=賽程&s=kind，design D3）：沿用原本的區塊，做完事由 finishSub 回賽程頁；返回鈕在頁首左格。
 *
 * @param {string} token 登入時拿到的 token，例：'1765886400000.0.1765843200000.victor.9f86…'
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @param {string} kind EVENT_SUB_KINDS 之一，例：'walkin'
 * @return {HTMLElement} 畫面
 * ⚠ 已經拿到這個賽程的資料就直接畫、不讀 GAS（design D5）；直接開網址、重新載入時才讀 getEvent
 * ⚠ 區塊自己的標題（例：「賽程設定」）跟頁名重複，由 app.css 的 .event-sub 藏起來；讀螢幕軟體照樣用它當區塊名稱
 */
function eventSubScreen(token, name, kind) {
  const box = el('div', { className: 'event-sub' });
  const frame = backScreen([box], []);
  // 做完事：寫入成功後回賽程頁
  const finish = (data, flash) => finishSub(name, kind, data, flash);
  // 刪除賽程：按「刪除賽程…」重讀之後，在這個畫面上打開確認（刪除成功時 deleteEventSection 自己回賽程清單）
  const redrawDelete = (data, flash) => {
    opEventCache = { name: name, data: data };
    box.replaceChildren(deleteEventSection(token, name, data.snap, redrawDelete, flash.deleting === true));
  };
  const draw = (data) => {
    const reason = subBlocked(kind, data);
    if (reason !== null) {
      box.replaceChildren(subBlockedNote(name, reason));
      return;
    }
    let section;
    if (kind === 'walkin') {
      section = walkinSection(token, name, finish);
    } else if (kind === 'import') {
      section = importSection(token, name, data.snap, finish);
    } else if (kind === 'round' && data.phase === PHASE_CHECKIN) {
      section = round1Section(token, name, data.snap, finish);
    } else if (kind === 'round') {
      section = nextRoundSection(token, name, data.snap, finish);
    } else if (kind === 'undo') {
      section = undoSection(token, name, data.snap, finish);
    } else if (kind === 'settings') {
      section = eventSettings(token, name, data, finish);
    } else if (kind === 'share') {
      section = shareSection(token, name, data, finish);
    } else {
      section = deleteEventSection(token, name, data.snap, redrawDelete, false);
    }
    box.replaceChildren(section);
    // 產生、撤銷要看資料才知道第幾輪：頁名換成區塊自己的標題，例：'產生第 3 輪（決賽）'、'撤銷第 2 輪'
    const namedByRound = kind === 'round' || kind === 'undo';
    if (namedByRound) {
      document.getElementById('op-head-title').textContent = section.querySelector('.section-title').textContent;
    }
  };
  const cacheIsHere = opEventCache !== null && opEventCache.name === name;
  if (cacheIsHere) {
    draw(opEventCache.data);
    return frame;
  }
  loadBlock(box, {
    action: 'getEvent',
    args: [token, name],
    what: '賽程資料',
    skeleton: el('div', { className: 'skeleton skeleton-block', 'aria-hidden': 'true' }),
    render: (data) => {
      opEventCache = { name: name, data: data };
      draw(data);
    },
    onFailure: (result) => leaveIfGone(result, name) || leaveNoAccess(result, name),
  });
  return frame;
}

/**
 * 獨立畫面在這個階段不能做時（例：本輪已經有結果還開撤銷的網址），只顯示原因與回賽程頁的按鈕。
 *
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @param {string} reason subBlocked 回的原因，例：'第 2 輪已經有結果，不能撤銷。'
 * @return {HTMLElement} <div class="sub-blocked">
 */
function subBlockedNote(name, reason) {
  const back = button('回賽程頁', { icon: 'chevron-left' });
  back.addEventListener('click', () => opGo({ e: name }));
  return el('div', { className: 'sub-blocked' }, [
    el('p', { className: 'hint phase-note', role: 'status' }, [icon('info'), reason]),
    el('div', { className: 'btn-row' }, [back]),
  ]);
}

/**
 * 賽程頁上方的階段步驟：報到 → 對戰中 → 已結束，標出目前在哪一步。
 *
 * @param {string|null} phase 目前階段，例：'playing'；還沒載入時傳 null（三步都不標）
 * @return {HTMLElement} <ol class="steps">
 * ⚠ 每次都整個換掉（replaceWith），呼叫端要拿回傳值替換舊的
 */
function phaseSteps(phase) {
  const items = [];
  // 目前這一步之前的都算走過了
  let passed = phase !== null;
  const lastCode = [...PHASE_LABELS.keys()].pop();
  for (const [code, label] of PHASE_LABELS) {
    // 圓點：走過的、或已經到最後一步（比賽結束）時打勾，其他由 CSS 顯示第幾步
    const dot = el('span', { className: 'step-dot' });
    const props = {};
    if (code === phase) {
      props['aria-current'] = 'step';
      passed = false;
      if (code === lastCode) {
        dot.append(icon('check'));
      }
    } else if (passed) {
      props.className = 'passed';
      dot.append(icon('check'));
    }
    items.push(el('li', props, [dot, label]));
  }
  return el('ol', { className: 'steps', 'aria-label': '賽程階段' }, items);
}

/**
 * 「名單」分頁（event-page-tabs spec 的 Content of each tab）：報到中是報到名單，頂端有「現場新增」鈕；
 * 名單是空的時候只有「匯入名單」「現場新增」兩顆大按鈕；對戰中與已結束是唯讀名單。
 *
 * @param {string} token 登入時拿到的 token，例：'1765886400000.0.1765843200000.victor.9f86…'
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @param {{phase: string, snap: object}} data getEvent 回的資料，例：{phase: 'checkin', snap: {ev: […], pl: […], rd: [], mt: []}}
 * @param {function(object, object): void} onChanged 報到、存號碼成功時用新資料重畫賽程頁，例：eventScreen 裡的 show
 * @param {{checkin: (object|undefined)}} flash 剛做完的動作，例：{checkin: {query: '678', seq: 12, note: ''}}；平常是 {}
 * @param {function(string): void} openSub 換到獨立畫面，參數是網址的 s，例：eventScreen 裡的 openSub
 * @return {HTMLElement} 分頁內容
 */
function rosterTab(token, name, data, onChanged, flash, openSub) {
  const inCheckin = data.phase === PHASE_CHECKIN;
  const noPlayers = data.snap.pl.length === 0;
  if (inCheckin && noPlayers) {
    const toImport = button('匯入名單', { look: 'primary', icon: 'file-spreadsheet' });
    toImport.addEventListener('click', () => openSub('import'));
    const toWalkin = button('現場新增', { icon: 'user-plus' });
    toWalkin.addEventListener('click', () => openSub('walkin'));
    return el('div', { className: 'roster-empty-actions' }, [toImport, toWalkin]);
  }
  const parts = [];
  if (inCheckin) {
    const toWalkin = button('現場新增', { icon: 'user-plus' });
    toWalkin.addEventListener('click', () => openSub('walkin'));
    parts.push(el('div', { className: 'roster-actions' }, [toWalkin]));
  }
  parts.push(checkinSection(token, name, data.snap, onChanged, flash.checkin));
  return el('div', { className: 'roster-tab' }, parts);
}

/**
 * 「對戰」分頁：最上面是階段步驟條（只有這一頁有），底下依階段換內容（checkinPhase／playingPhase／donePhase）。
 *
 * @param {string} token 登入時拿到的 token，例：'1765886400000.0.1765843200000.victor.9f86…'
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @param {{phase: string, snap: object}} data getEvent 回的資料，例：{phase: 'playing', snap: {…}}
 * @param {function(object, object): void} onChanged 系統產生號碼成功時用新資料重畫賽程頁，例：eventScreen 裡的 show
 * @param {{tags: (string|undefined), round: (string|undefined)}} flash 剛做完的動作，tags 是系統產生號碼後的提示、round 是剛產生或撤銷一輪後的提示，
 *   例：{round: '已產生第 2 輪：4 場，分到 2 台'}；平常是 {}
 * @param {function(string): void} openSub 換到獨立畫面，例：eventScreen 裡的 openSub
 * @return {HTMLElement} 分頁內容
 */
function bracketTab(token, name, data, onChanged, flash, openSub) {
  let body;
  if (data.phase === PHASE_CHECKIN) {
    body = checkinPhase(token, name, data.snap, onChanged, flash, openSub);
  } else if (data.phase === PHASE_PLAYING) {
    body = playingPhase(name, data.snap, flash, openSub);
  } else {
    body = donePhase(name, data.snap, openSub);
  }
  return el('div', { className: 'bracket-tab' }, [phaseSteps(data.phase), body]);
}

/**
 * 「登記」分頁：報到中只有一行說明；對戰中與已結束是登記結果（result-entry spec）。
 *
 * @param {{phase: string, snap: object}} data getEvent 回的資料，例：{phase: 'playing', snap: {…}}
 * @param {{register: (string|undefined)}} flash 剛登記成功的提示，例：{register: '已登記第 5 場：#10 趙六 贏'}；平常是 {}
 * @param {function(object, string): HTMLElement} buildRegister eventRegister 回的函式，例：eventRegister(token, '2026 春季賽', show) 的回傳值
 * @return {HTMLElement} 分頁內容
 */
function registerTab(data, flash, buildRegister) {
  if (data.phase === PHASE_CHECKIN) {
    return el('p', { className: 'hint phase-note' }, [icon('info'), '產生第 1 輪後才能登記。']);
  }
  let notice = '';
  if (flash.register !== undefined) {
    notice = flash.register;
  }
  return buildRegister(data.snap, notice);
}

/**
 * 一排數字摘要。
 *
 * @param {Array<[string, (number|string)]>} pairs 名稱與數字，例：[['名單', 40], ['本輪已有結果', '1／2 場']]
 * @return {HTMLElement} <dl class="stats">
 */
function stats(pairs) {
  const items = pairs.map(([label, value]) => el('div', { className: 'stat' }, [
    el('dt', { text: label }),
    el('dd', { className: 'num', text: String(value) }),
  ]));
  return el('dl', { className: 'stats' }, items);
}

/**
 * 「對戰」分頁的報到階段：號碼牌卡片與「產生第 1 輪」鈕；還沒有名單時只有一行提示先到「名單」。
 *
 * @param {string} token 登入時拿到的 token
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @param {{ev: Array, pl: Array, rd: Array, mt: Array}} snap 快照
 * @param {function(object, object): void} onChanged 系統產生號碼成功時用新資料重畫賽程頁，例：eventScreen 裡的 show（第二個參數給 {tags: 提示}）
 * @param {{tags: (string|undefined), round: (string|undefined)}} flash 同 bracketTab，
 *   例：{round: '已撤銷第 1 輪：回到報到，可以改報到、號碼牌與名單，改好再重新產生第 1 輪'}；平常是 {}
 * @param {function(string): void} openSub 換到獨立畫面，例：eventScreen 裡的 openSub
 * @return {HTMLElement} 內容
 */
function checkinPhase(token, name, snap, onChanged, flash, openSub) {
  const parts = [];
  if (snap.pl.length === 0) {
    parts.push(el('p', { className: 'hint phase-note' }, [icon('info'), '還沒有名單。先到「名單」匯入名單，或一位一位現場新增。']));
    return el('div', { className: 'phase', 'data-phase': PHASE_CHECKIN }, parts);
  }
  // 剛撤銷第 1 輪：報到中沒有對戰表，提示放在最上面
  if (flash.round !== undefined) {
    parts.push(statusNotice(flash.round));
  }
  parts.push(tagSection(token, name, snap, onChanged, flash.tags, openSub));
  const toRound1 = button('產生第 1 輪', { look: 'primary', icon: 'swords' });
  toRound1.addEventListener('click', () => openSub('round'));
  parts.push(el('div', { className: 'btn-row bracket-actions' }, [toRound1]));
  return el('div', { className: 'phase', 'data-phase': PHASE_CHECKIN }, parts);
}

/**
 * 「對戰」分頁的對戰中：本輪進度與「產生第 N 輪」「投影對戰表」兩顆鈕、本輪對戰表、之前各輪（收起）；決賽輪沒有「產生第 N 輪」。
 *
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @param {{ev: Array, pl: Array, rd: Array, mt: Array}} snap 快照
 * @param {{round: (string|undefined)}} flash 同 bracketTab，例：{round: '已產生第 2 輪：4 場，分到 2 台'}；平常是 {}
 * @param {function(string): void} openSub 換到獨立畫面，例：eventScreen 裡的 openSub
 * @return {HTMLElement} 內容
 */
function playingPhase(name, snap, flash, openSub) {
  const info = nextRoundInfo(snap);
  const latest = info.round;
  const matches = snap.mt.filter((m) => m[SNAP_MT.round] === latest);
  const done = matches.length - info.missing.length;
  const parts = [stats([['目前輪次', latest], ['本輪已有結果', done + '／' + matches.length + ' 場']])];
  if (info.isFinalRound) {
    parts.push(el('p', { className: 'hint phase-note' }, [icon('trophy'), '這是決賽輪：全部有結果後會顯示最終排名。']));
  }
  const actions = [];
  if (!info.isFinalRound) {
    const toNext = button('產生第 ' + (latest + 1) + ' 輪', { look: 'primary', icon: 'swords' });
    toNext.addEventListener('click', () => openSub('round'));
    actions.push(toNext);
  }
  actions.push(boardOpenButton(openSub));
  parts.push(el('div', { className: 'btn-row bracket-actions' }, actions));
  // 剛產生或撤銷完的提示寫在這一輪的對戰表裡
  parts.push(roundSection(name, roundView(snap, latest), flash.round));
  parts.push(...roundFolds(name, snap, latest - 1));
  return el('div', { className: 'phase', 'data-phase': PHASE_PLAYING }, parts);
}

/**
 * 「對戰」分頁的已結束：最終排名、「投影對戰表」鈕、各輪對戰表（預設收起）。
 *
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @param {{ev: Array, pl: Array, rd: Array, mt: Array}} snap 快照
 * @param {function(string): void} openSub 換到獨立畫面，例：eventScreen 裡的 openSub
 * @return {HTMLElement} 內容
 */
function donePhase(name, snap, openSub) {
  const lastRound = snap.rd[snap.rd.length - 1][SNAP_RD.round];
  return el('div', { className: 'phase', 'data-phase': PHASE_DONE }, [
    rankingSection(snap),
    el('div', { className: 'board-open' }, [boardOpenButton(openSub)]),
    ...roundFolds(name, snap, lastRound),
  ]);
}

/**
 * 第 1 輪到指定那一輪的對戰表，新的排上面，每一輪一個預設收起的區塊。
 *
 * @param {string} name 賽程名稱，記開關用，例：'2026 春季賽'
 * @param {{ev: Array, pl: Array, rd: Array, mt: Array}} snap 快照
 * @param {number} lastRound 列到第幾輪（含），例：2；0 時回 []
 * @return {HTMLElement[]} 每一輪一個 fold；不是最新一輪的摘要標「已鎖住」
 */
function roundFolds(name, snap, lastRound) {
  const latest = snap.rd[snap.rd.length - 1][SNAP_RD.round];
  const folds = [];
  for (let r = lastRound; r >= 1; r--) {
    const view = roundView(snap, r);
    if (view === null) {
      continue;
    }
    let count = 0;
    for (const t of view.tables) {
      count += t.matches.length;
    }
    let note = count + ' 場';
    if (r < latest) {
      note = '已鎖住・' + note;
    }
    folds.push(fold(name, 'round-' + r, roundSection(name, view), note, false));
  }
  return folds;
}

// ----- 可摺疊區塊與目錄 -----

/** 賽程頁各區塊（之前各輪、對戰表每一台）與裁判頁摺疊區塊的開關：'賽程名稱|區塊代號' → 是否展開。只記使用者自己點過的；整頁重畫、換畫面再回來都沿用，重新載入頁面才回到預設。 */
const foldOpen = new Map();

/**
 * 把一個區塊包成可摺疊的 <details>：區塊裡第一個標題（h3 或 h4）搬進 <summary>，後面接摘要與箭頭。
 *
 * @param {string} eventName 賽程名稱，例：'2026 春季賽'
 * @param {string} key 區塊代號，同一頁不可重複，也是 id 的後半，例：'round-1'（id 變成 'fold-round-1'）
 * @param {HTMLElement} section 區塊，裡面要有 h3 或 h4 標題，例：roundSection 的結果
 * @param {string} note 標題右邊的摘要，收起來也看得到，例：'已鎖住・4 場'；不需要時給 ''
 * @param {boolean} defaultOpen 使用者還沒點過這一塊時要不要展開，例：true
 * @return {HTMLDetailsElement} <details class="fold">
 * ⚠ 只在點標題列（滑鼠、觸控、鍵盤 Enter／空白鍵都會觸發 click）時記下開關；程式設定 open 不記，免得預設值被當成使用者的選擇
 */
function fold(eventName, key, section, note, defaultOpen) {
  const heading = section.querySelector('h3, h4');
  const stateKey = eventName + '|' + key;
  const summary = el('summary', { className: 'fold-summary' }, [
    heading,
    el('span', { className: 'fold-note', text: note }),
    icon('chevron-down'),
  ]);
  const details = el('details', { id: 'fold-' + key, className: 'fold' }, [summary, section]);
  let open = defaultOpen;
  if (foldOpen.has(stateKey)) {
    open = foldOpen.get(stateKey);
  }
  details.open = open;
  // click 在瀏覽器切換開關之前觸發，所以這時的 open 還是舊值
  summary.addEventListener('click', () => {
    foldOpen.set(stateKey, !details.open);
  });
  return details;
}

/**
 * 賽程頁各區塊摺疊標題旁的摘要，收起來也能看到重點。
 *
 * @param {{ev: Array, pl: Array}} snap 快照
 * @return {{roster: string, tags: string, round1: string, walkin: string, imported: string, settings: string}}
 *   例：{roster: '已到 30／40', tags: '有號碼 28／30', round1: '還不能產生', walkin: '2 人', imported: '40 人', settings: '正選 32・號碼牌手動'}；
 *   沒有現場新增時 walkin 是 ''，沒有名單時 imported 是 '還沒有名單'
 */
function sectionNotes(snap) {
  let checkedIn = 0;
  let walkins = 0;
  for (const player of snap.pl) {
    if (player[SNAP_PL.checkedIn] === 1) {
      checkedIn += 1;
    }
    if (player[SNAP_PL.source] === SOURCE_WALKIN) {
      walkins += 1;
    }
  }
  const tags = tagCounts(snap);
  let round1 = '還不能產生';
  if (round1Readiness(snap).ready) {
    round1 = '可以產生';
  }
  let walkin = '';
  if (walkins > 0) {
    walkin = walkins + ' 人';
  }
  let imported = '還沒有名單';
  if (snap.pl.length > 0) {
    imported = snap.pl.length + ' 人';
  }
  return {
    roster: '已到 ' + checkedIn + '／' + snap.pl.length,
    tags: '有號碼 ' + tags.tagged + '／' + tags.checkedIn,
    round1: round1,
    walkin: walkin,
    imported: imported,
    settings: '正選 ' + snap.ev[SNAP_EV.regular] + '・號碼牌' + snap.ev[SNAP_EV.tagMode],
  };
}

/**
 * 賽程頁的「目錄」鈕（頁首右格，捲動時黏在畫面最上面）：點開是從鈕下面長出來的選單，一行一項、左邊是圖示（design D6、D17）。
 * 只列這個階段可以開的獨立畫面，點一項就換到那個畫面。
 *
 * @param {function(string): void} openSub 換到獨立畫面，參數是網址的 s，例：eventScreen 裡的 openSub（會先記下目前的分頁）
 * @return {{node: HTMLElement, setItems: function(Array<object>): void}} node 用 setHeadTools 放進頁首；
 *   拿到賽程資料後呼叫 setItems(menuTargets(資料))，重畫時要重給
 */
function foldNav(openSub) {
  // 只放圖示的圓鈕（使用者 2026-12-18 要求），「目錄」兩個字改放在 aria-label 與滑鼠停留提示
  const toggle = el('button', {
    id: 'fold-nav-toggle', className: 'btn btn-outline-secondary fold-nav-btn head-pop-btn', type: 'button', title: '目錄', 'aria-label': '目錄',
    'aria-expanded': 'false', 'aria-controls': 'fold-menu',
  }, [icon('menu')]);
  const menu = el('div', { id: 'fold-menu', className: 'fold-menu head-pop', hidden: true });
  const node = el('div', { className: 'fold-nav' }, [toggle, menu]);
  // 目前階段要列的項目（menuTargets 的結果）；資料還沒載入時是空的
  let items = [];

  toggle.addEventListener('click', () => {
    if (!menu.hidden) {
      closeHeadPop();
      return;
    }
    // 只列獨立畫面；回賽程清單走左格頭像選單的「賽程清單」（design D15）
    if (items.length === 0) {
      menu.replaceChildren(el('p', { className: 'hint fold-menu-empty', text: '資料還沒載入' }));
    } else {
      const rows = items.map((entry) => foldMenuRow(entry, openSub));
      menu.replaceChildren(el('ul', { className: 'fold-menu-list' }, rows));
    }
    // 最下面一行「主色」：賽程頁頁首沒有換主色鈕，這裡是唯一換色的地方（design D11）
    menu.append(foldMenuAccent());
    openHeadPop(toggle, menu);
  });
  const setItems = (next) => {
    items = next;
  };
  return { node: node, setItems: setItems };
}

/**
 * 「目錄」最下面的「主色」：一行跟目錄項目同樣式的按鈕，右邊是箭頭；點了在下面展開或收起 6 個圓點（design D11）。
 *
 * @return {HTMLDivElement} div.fold-menu-accent（上緣分隔線），裡面是那一行與色塊；色塊一開始是收起的
 * ⚠ 點這一行與點色塊都不收起目錄；色塊回到收起靠目錄每次打開都重建這一段
 * ⚠ 色塊不可以把目錄撐寬：寬度由 app.css 的 .fold-menu-accent-grid（width: 0; min-width: 100%）負責
 */
function foldMenuAccent() {
  const gridId = 'fold-menu-accent-grid';
  const chevron = icon('chevron-down');
  chevron.classList.add('fold-menu-chevron');
  const row = el('button', {
    className: 'fold-menu-item fold-menu-accent-toggle', type: 'button', 'aria-expanded': 'false', 'aria-controls': gridId,
  }, [
    el('span', { className: 'fold-menu-icon' }, [icon('palette')]),
    el('span', { className: 'fold-menu-text' }, [el('span', { className: 'fold-menu-title', text: '主色' })]),
    chevron,
  ]);
  const options = accentOptions();
  // 目錄裡只看得到圓點，滑鼠停留時用 title 顯示顏色名稱
  for (const option of options) {
    option.title = option.querySelector('.accent-name').textContent;
  }
  const grid = el('div', { id: gridId, className: 'fold-menu-accent-grid', role: 'group', 'aria-label': '主色', hidden: true }, options);
  row.addEventListener('click', () => {
    grid.hidden = !grid.hidden;
    row.setAttribute('aria-expanded', String(!grid.hidden));
  });
  return el('div', { className: 'fold-menu-accent' }, [row, grid]);
}

/**
 * 「目錄」裡的一行：左邊圓形圖示，右邊是名稱；點了先收起目錄，再換到那個獨立畫面。
 *
 * @param {{icon: string, label: string, s: string, danger: boolean}} entry menuTargets 的一項，
 *   例：{icon: 'settings', label: '賽程設定', s: 'settings', danger: false}
 * @param {function(string): void} openSub 換到獨立畫面，例：eventScreen 裡的 openSub
 * @return {HTMLLIElement} 一行
 */
function foldMenuRow(entry, openSub) {
  const item = el('button', { className: 'fold-menu-item', type: 'button', 'data-danger': String(entry.danger) }, [
    el('span', { className: 'fold-menu-icon' }, [icon(entry.icon)]),
    el('span', { className: 'fold-menu-text' }, [el('span', { className: 'fold-menu-title', text: entry.label })]),
  ]);
  item.addEventListener('click', () => {
    closeHeadPop();
    openSub(entry.s);
  });
  return el('li', {}, [item]);
}

/**
 * 賽程頁「目錄」要列哪幾項：只列這個階段可以開的獨立畫面，不列分頁（event-page-tabs spec 的 Contents menu lists the separate screens）。
 *
 * @param {{phase: string, snap: {pl: Array, rd: Array, mt: Array}, manage: boolean}} data getEvent 回的資料，例：{phase: 'playing', snap: {…}, manage: true}
 * @return {Array<{icon: string, label: string, s: string, danger: boolean}>} 由上到下；s 是那個畫面網址的 s，
 *   例：[{icon: 'swords', label: '產生第 3 輪', s: 'round', danger: false}, {icon: 'presentation', label: '投影對戰表', s: 'board', danger: false}, …]
 * ⚠ 產生下一輪、撤銷、分享、刪除列不列跟 subBlocked 同一套條件：決賽輪沒有產生下一輪、本輪有結果之後沒有撤銷、被分享的人沒有分享與刪除
 */
function menuTargets(data) {
  const entries = [];
  if (data.phase === PHASE_CHECKIN) {
    entries.push(
      { icon: 'user-plus', label: '現場新增', s: 'walkin', danger: false },
      { icon: 'file-spreadsheet', label: '匯入名單', s: 'import', danger: false },
      { icon: 'list-ordered', label: '號碼對照表', s: 'tags', danger: false },
      { icon: 'swords', label: '產生第 1 輪', s: 'round', danger: false },
    );
  } else if (data.phase === PHASE_PLAYING) {
    const latest = nextRoundInfo(data.snap).round;
    if (subBlocked('round', data) === null) {
      entries.push({ icon: 'swords', label: '產生第 ' + (latest + 1) + ' 輪', s: 'round', danger: false });
    }
    entries.push({ icon: 'presentation', label: '投影對戰表', s: 'board', danger: false });
    if (subBlocked('undo', data) === null) {
      entries.push({ icon: 'undo-2', label: '撤銷第 ' + latest + ' 輪', s: 'undo', danger: false });
    }
  } else {
    entries.push({ icon: 'presentation', label: '投影對戰表', s: 'board', danger: false });
  }
  entries.push({ icon: 'settings', label: '賽程設定', s: 'settings', danger: false });
  if (subBlocked('share', data) === null) {
    entries.push({ icon: 'share-2', label: '分享', s: 'share', danger: false });
  }
  if (subBlocked('delete', data) === null) {
    entries.push({ icon: 'trash-2', label: '刪除賽程', s: 'delete', danger: true });
  }
  return entries;
}

/**
 * 從賽程清單點進來、重新載入時停在哪一頁（event-page-tabs spec 的 Default tab and tab changes）。
 *
 * @param {string} phase 階段，例：'playing'
 * @return {string} 分頁的 key：報到中 'roster'、對戰中 'register'、已結束 'bracket'
 */
function defaultTab(phase) {
  if (phase === PHASE_CHECKIN) {
    return 'roster';
  }
  if (phase === PHASE_PLAYING) {
    return 'register';
  }
  return 'bracket';
}

/**
 * 獨立畫面做完事後回賽程頁的哪一頁：看得到結果的那一頁（event-page-tabs spec 的 Separate screens）。
 *
 * @param {string} kind 做完的獨立畫面，例：'walkin'
 * @param {string|null} prevTab 進去前停在哪一頁，例：'qr'；直接開網址進來時是 null
 * @return {string|null} 產生、撤銷回 'bracket'；現場新增、匯入回 'roster'；賽程設定（與其他）回 prevTab，null 時賽程頁用預設分頁
 */
function tabAfter(kind, prevTab) {
  if (kind === 'round' || kind === 'undo') {
    return 'bracket';
  }
  if (kind === 'walkin' || kind === 'import') {
    return 'roster';
  }
  return prevTab;
}

/**
 * 最新一輪已經有結果的場數。
 *
 * @param {{rd: Array, mt: Array}} snap 快照，rd 至少要有一輪，例：{rd: [[1, 2, null, 0], [2, 2, null, 0]], mt: [[2, 1, 1, 3, 7, 3, 4, 2, 0, 1765843201000], [2, 2, 2, 5, 8, null, null, null, 0, null]], …}（回 1）
 * @return {number} 例：0（剛產生、還沒有人登記）、3
 */
function latestResultCount(snap) {
  const round = snap.rd[snap.rd.length - 1][SNAP_RD.round];
  const decided = snap.mt.filter((m) => m[SNAP_MT.round] === round && m[SNAP_MT.winner] !== null);
  return decided.length;
}

/**
 * 獨立畫面在這個階段、這個帳號能不能做（直接開網址時用；目錄也只列能做的）。只是畫面上的判斷，送出時伺服器會再檢查一次。
 *
 * @param {string} kind EVENT_SUB_KINDS 之一，例：'undo'
 * @param {{phase: string, snap: {rd: Array, mt: Array}, manage: boolean}} data getEvent 回的資料，例：{phase: 'playing', snap: {…}, manage: false}
 * @return {string|null} 可以做回 null；不能做回原因，例：'第 2 輪已經有結果，不能撤銷。'、'只有建立者和 admin 可以分享賽程'
 * ⚠ 分享與刪除看 data.manage（伺服器算的），不在前端比對建立者：直接開網址時還不知道自己是誰
 */
function subBlocked(kind, data) {
  const phase = data.phase;
  if (kind === 'share' && !data.manage) {
    return '只有建立者和 admin 可以分享賽程';
  }
  if (kind === 'delete' && !data.manage) {
    return '只有建立者和 admin 可以刪除賽程';
  }
  if (kind === 'walkin') {
    if (phase === PHASE_CHECKIN) {
      return null;
    }
    return '第 1 輪已經產生，名單已經鎖住，不能再現場新增。';
  }
  if (kind === 'import') {
    if (phase === PHASE_CHECKIN) {
      return null;
    }
    return '第 1 輪已經產生，名單已經鎖住，不能再匯入名單。';
  }
  if (kind === 'round') {
    if (phase === PHASE_CHECKIN) {
      return null;
    }
    if (phase === PHASE_DONE) {
      return '比賽已經結束，沒有下一輪。';
    }
    if (nextRoundInfo(data.snap).isFinalRound) {
      return '這是決賽輪，沒有下一輪。';
    }
    return null;
  }
  if (kind === 'undo') {
    if (phase === PHASE_CHECKIN) {
      return '還沒有產生第 1 輪，沒有可以撤銷的輪次。';
    }
    if (phase === PHASE_DONE) {
      return '比賽已經結束，不能撤銷。';
    }
    if (latestResultCount(data.snap) > 0) {
      const round = data.snap.rd[data.snap.rd.length - 1][SNAP_RD.round];
      return '第 ' + round + ' 輪已經有結果，不能撤銷。';
    }
    return null;
  }
  // 賽程設定、分享、刪除賽程任何階段都可以
  return null;
}

// ----- 賽程頁的登記結果（design D16） -----

/** 賽程頁「登記結果」選過的台：賽程名稱 → 台號。整頁重畫、換畫面再回來都沿用，重新載入頁面才回到沒選。 */
const opRegisterTable = new Map();

/**
 * 賽程頁「登記」分頁的內容：沿用裁判頁「登記」分頁的面板（refRegister），送出時用操作者的登入、不帶裁判通行碼（result-entry spec、design D10）。
 *
 * @param {string} token 登入時拿到的 token
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @param {function(object, object): void} onChanged 登記成功後用回應的完整資料重畫賽程頁，例：eventScreen 裡的 show（第二個參數給 {register: 提示}）
 * @return {function(object, string): HTMLElement} 每次重畫時呼叫，參數依序是快照、登記成功的提示（沒有給 ''），
 *   例：build(snap, '已登記第 5 場：#10 趙六 贏')；回 <section class="op-register">
 * ⚠ 選台記在這裡；重畫時放掉填到一半的表單（跟裁判頁按重新整理一樣）
 */
function eventRegister(token, name, onChanged) {
  // 裁判頁同一套畫面狀態（refRegister 的 ui），只是文字換成賽程頁的
  const ui = {
    tableNo: null, picking: false, editing: null, dirty: false, notice: '',
    pickHint: '先選要登記的對戰台。', endNote: '比賽結束，最終排名在「對戰」。',
  };
  if (opRegisterTable.has(name)) {
    ui.tableNo = opRegisterTable.get(name);
  }
  // 目前畫面上的快照（操作者的完整快照，有裁判通行碼）與放面板的容器；每次整頁重畫換新的
  let snap = null;
  let box = null;

  const draw = () => {
    box.replaceChildren(refRegister(snap, ui));
  };
  // 放掉表單：關掉「修改」、忘記填過東西
  const dropForm = () => {
    ui.editing = null;
    ui.dirty = false;
  };
  ui.onTable = (tableNo) => {
    ui.tableNo = tableNo;
    ui.picking = false;
    ui.notice = '';
    dropForm();
    opRegisterTable.set(name, tableNo);
    draw();
    focusById('ref-table-title');
  };
  ui.onEdit = (no) => {
    ui.notice = '';
    dropForm();
    ui.editing = no;
    draw();
    focusById('ref-' + no + '-pick-a');
  };
  ui.onDirty = () => {
    ui.dirty = true;
    ui.notice = '';
  };
  ui.onCancel = (focusId) => {
    dropForm();
    draw();
    focusById(focusId);
  };
  ui.onSubmit = async (submitButton, errorBox, args, noticeText) => {
    // 送出時的 opRenderSeq
    const screenSeq = opRenderSeq;
    // args 是 [輪, 場, 勝者, A 分, B 分, A 序號, B 序號]，跟裁判送 setResult 的一樣，只是前面換成 token
    const saved = await opCall(submitButton, errorBox, 'recordResult', [token, name].concat(args));
    // 等回應時換了畫面：畫面不動、不把使用者拉回去（N4）；登記成功的話用回應的完整資料更新已經拿到的資料（design D10）
    if (screenSeq !== opRenderSeq) {
      if (saved.ok) {
        refreshEventCache(name, saved.data);
      }
      return;
    }
    if (saved.ok) {
      onChanged(saved.data, { register: noticeText });
      focusById('ref-notice');
      return;
    }
    leaveIfGone(saved, name);
    leaveNoAccess(saved, name);
  };

  return (nextSnap, notice) => {
    snap = nextSnap;
    dropForm();
    ui.picking = false;
    ui.notice = notice;
    box = el('div', { className: 'op-register-body' });
    draw();
    // 頁名已經是「登記」，不再放自己的標題；區塊的名稱由分頁內容區的 aria-labelledby 負責
    return el('section', { className: 'op-register' }, [box]);
  };
}

// ----- 報到 -----

/** 報到畫面的分組：正選（序號在前 N 號的匯入者）。 */
const GROUP_REGULAR = '正選';

/** 報到畫面的分組：候補（序號在 N 號以後的匯入者）。 */
const GROUP_RESERVE = '候補';

/** 報到畫面的分組：現場新增的人。 */
const GROUP_WALKIN = '現場';

/** 電話搜尋至少要打幾碼（roster-checkin spec：末三碼）；比這短的數字只比序號。 */
const PHONE_TAIL_DIGITS = 3;

/**
 * 一個人屬於哪一組：現場新增的是「現場」，其他照序號，前 N 號是「正選」、其餘是「候補」（roster-checkin spec）。
 *
 * @param {Array<*>} player 快照 pl 的一列，例：[33, '王小明', '0912345678', '匯入', 0, null]
 * @param {number} regular 正選人數 N，例：32
 * @return {string} GROUP_REGULAR、GROUP_RESERVE 或 GROUP_WALKIN，例：'候補'
 */
function playerGroup(player, regular) {
  if (player[SNAP_PL.source] === SOURCE_WALKIN) {
    return GROUP_WALKIN;
  }
  if (player[SNAP_PL.seq] <= regular) {
    return GROUP_REGULAR;
  }
  return GROUP_RESERVE;
}

/**
 * 報到畫面上方的三組計數：正選已到／總數、候補已到／總數、現場人數。
 *
 * @param {{ev: Array, pl: Array}} snap 快照
 * @param {Map<number, boolean>=} state 畫面狀態（checkinScreenState 的結果），例：Map{12 → true, 15 → false}；省略時用快照裡存好的
 * @return {{regularIn: number, regular: number, reserveIn: number, reserve: number, walkin: number}}
 *   例：{regularIn: 28, regular: 32, reserveIn: 5, reserve: 8, walkin: 2}
 * ⚠ 現場只算人數、不管有沒有報到（spec 寫的是「現場 人數」）
 */
function checkinCounts(snap, state) {
  const counts = { regularIn: 0, regular: 0, reserveIn: 0, reserve: 0, walkin: 0 };
  const regular = snap.ev[SNAP_EV.regular];
  for (const player of snap.pl) {
    const group = playerGroup(player, regular);
    let isIn = player[SNAP_PL.checkedIn] === 1;
    if (state !== undefined) {
      isIn = state.get(player[SNAP_PL.seq]);
    }
    if (group === GROUP_WALKIN) {
      counts.walkin += 1;
    } else if (group === GROUP_REGULAR) {
      counts.regular += 1;
      if (isIn) {
        counts.regularIn += 1;
      }
    } else {
      counts.reserve += 1;
      if (isIn) {
        counts.reserveIn += 1;
      }
    }
  }
  return counts;
}

/**
 * 一個人畫面上是不是報到（design D6）：等著送的最新，其次是送出中的，都沒有才用已存好的。
 *
 * @param {{sending: Map<number, boolean>, waiting: Map<number, boolean>}} queue 報到佇列，例：opCheckin
 * @param {number} seq 序號，例：12
 * @param {boolean} savedIn 已存好的狀態（快照裡是不是報到），例：false
 * @return {boolean} 例：true
 */
function screenCheckedIn(queue, seq, savedIn) {
  if (queue.waiting.has(seq)) {
    return queue.waiting.get(seq);
  }
  if (queue.sending.has(seq)) {
    return queue.sending.get(seq);
  }
  return savedIn;
}

/**
 * 每個人畫面上的報到狀態（design D6）：佇列裡有就用佇列的目標狀態，沒有就用已存好的快照。名單、頁內計數、頁首人數都讀這個。
 *
 * @param {{pl: Array}} savedSnap 已存好的快照，例：{pl: [[12, '王小明', '0912345678', '匯入', 0, null], …], …}
 * @param {{sending: Map<number, boolean>, waiting: Map<number, boolean>}} queue 報到佇列，例：opCheckin
 * @return {Map<number, boolean>} 序號 → 畫面上是不是報到，例：Map{12 → true, 15 → false}
 */
function checkinScreenState(savedSnap, queue) {
  const state = new Map();
  for (const player of savedSnap.pl) {
    const seq = player[SNAP_PL.seq];
    state.set(seq, screenCheckedIn(queue, seq, player[SNAP_PL.checkedIn] === 1));
  }
  return state;
}

/**
 * 點一下某個人之後的 waiting（design D6）：目標是畫面狀態的相反；目標跟已存好的一樣、而且他不在 sending 裡時從 waiting 拿掉（點兩下等於沒改）。
 *
 * @param {{sending: Map<number, boolean>, waiting: Map<number, boolean>}} queue 報到佇列，例：opCheckin
 * @param {boolean} saved 這個人已存好的狀態（最新快照裡是不是報到），例：false
 * @param {number} seq 被點的人的序號，例：12
 * @return {Map<number, boolean>} 新的 waiting，例：Map{12 → true}
 * ⚠ 回傳新的一份，不改 queue；在 sending 裡的人，目標跟已存好一樣也要放進 waiting：送出中的那一批存好後要再改回來
 */
function queueTap(queue, saved, seq) {
  const target = !screenCheckedIn(queue, seq, saved);
  const waiting = new Map(queue.waiting);
  const backToSaved = target === saved && !queue.sending.has(seq);
  if (backToSaved) {
    waiting.delete(seq);
  } else {
    waiting.set(seq, target);
  }
  return waiting;
}

/**
 * 頁首「已報到 N 人」的文字（operator-header spec），N 是畫面上打勾的人（含還在儲存的）；手動號碼模式、第 1 輪前有人沒號碼時後面加「未輸入號碼 M 人」（design D14）。
 *
 * @param {{ev: Array, pl: Array, rd: Array}} savedSnap 已存好的快照，例：opEventCache.data.snap（{ev: […], pl: [[12, '王小明', '0912345678', '匯入', 1, 7]], rd: [], …}）
 * @param {{sending: Map<number, boolean>, waiting: Map<number, boolean>}} queue 報到佇列，例：opCheckin
 * @return {string} 例：'已報到 28 人'、'已報到 28 人．未輸入號碼 3 人'
 */
function rosterCountText(savedSnap, queue) {
  const screen = checkinScreenState(savedSnap, queue);
  let count = 0;
  // 畫面上打勾、但還沒有號碼的人數
  let untagged = 0;
  for (const row of savedSnap.pl) {
    if (!screen.get(row[SNAP_PL.seq])) {
      continue;
    }
    count += 1;
    if (row[SNAP_PL.tag] === null) {
      untagged += 1;
    }
  }
  const text = '已報到 ' + count + ' 人';
  const manualBeforeRound1 = savedSnap.ev[SNAP_EV.tagMode] === TAG_MODE_MANUAL && savedSnap.rd.length === 0;
  const showUntagged = manualBeforeRound1 && untagged > 0;
  if (showUntagged) {
    return text + '．未輸入號碼 ' + untagged + ' 人';
  }
  return text;
}

/**
 * 報到請求失敗時「沒存到」的人（design D6）：畫面狀態跟已存好的不一樣的人，照名單順序。
 *
 * @param {{pl: Array}} savedSnap 已存好的快照，例：opEventCache.data.snap（{pl: [[12, '王小明', '0912345678', '匯入', 1, 7]], …}）
 * @param {{sending: Map<number, boolean>, waiting: Map<number, boolean>}} queue 清空前的報到佇列，例：opCheckin
 * @return {Array<string>} 姓名，例：['王小明', '陳大文']；送出中又點回原狀的人不算
 */
function unsavedCheckinNames(savedSnap, queue) {
  const state = checkinScreenState(savedSnap, queue);
  const names = [];
  for (const player of savedSnap.pl) {
    const changed = state.get(player[SNAP_PL.seq]) !== (player[SNAP_PL.checkedIn] === 1);
    if (changed) {
      names.push(player[SNAP_PL.name]);
    }
  }
  return names;
}

/**
 * 判斷一個人符不符合搜尋字：姓名含這段字、序號完全相同，或電話結尾是這串數字（至少 3 碼）。
 *
 * @param {Array<*>} player 快照 pl 的一列，例：[12, '王小明', '0912-345-678', '匯入', 1, 7]
 * @param {string} query 搜尋框裡的字，例：'678'、'小明'、' 12 '
 * @return {boolean} 搜尋字是空白時一律 true
 * ⚠ 少於 3 碼的數字只比序號（打「5」不會跑出一堆電話結尾是 5 的人）；剛好 3 碼時序號與電話都比
 */
function playerMatches(player, query) {
  const text = query.trim().toLowerCase();
  if (text === '') {
    return true;
  }
  if (player[SNAP_PL.name].toLowerCase().includes(text)) {
    return true;
  }
  // 電話常被打成 0912-345-678 或 0912 345 678，比對前去掉空白與連字號
  const digits = text.replace(/[\s-]/g, '');
  if (!/^[0-9]+$/.test(digits)) {
    return false;
  }
  if (String(player[SNAP_PL.seq]) === digits) {
    return true;
  }
  const phoneDigits = player[SNAP_PL.phone].replace(/[^0-9]/g, '');
  const longEnough = digits.length >= PHONE_TAIL_DIGITS;
  return longEnough && phoneDigits.endsWith(digits);
}

/**
 * 報到鎖住時的說明：第 1 輪還沒有結果時提醒先撤銷第 1 輪，有結果之後就不能再改（bracket-pairing spec）。
 *
 * @param {{mt: Array}} snap 快照，例：{mt: [[1, 1, 1, 1, 2, null, null, null, 0, null]], …}
 * @return {string} 例：'第 1 輪已產生，報到已鎖住；要改請先撤銷第 1 輪。'
 */
function checkinLockedText(snap) {
  const round1HasResult = snap.mt.some((m) => m[SNAP_MT.round] === 1 && m[SNAP_MT.winner] !== null);
  if (round1HasResult) {
    return '第 1 輪已經有結果，名單與報到不能再改。';
  }
  return '第 1 輪已產生，報到已鎖住；要改請先撤銷第 1 輪。';
}

/**
 * 組別標籤：正選藍、候補灰、現場綠。
 *
 * @param {string} group GROUP_REGULAR、GROUP_RESERVE 或 GROUP_WALKIN，例：'正選'
 * @return {HTMLElement} <span class="badge">
 */
function groupBadge(group) {
  if (group === GROUP_REGULAR) {
    return badge(group, 'sky');
  }
  if (group === GROUP_WALKIN) {
    return badge(group, 'mint');
  }
  return badge(group);
}

/**
 * 報到名單的一項：勾記、姓名＋組別、序號／電話／號碼、報到狀態。第 1 輪產生前整塊是一顆切換鈕，之後只是一塊卡片。
 * 勾記、狀態文字、號碼與號碼列藏不藏由 paintCheckinItem 畫，建好後要先畫一次。
 *
 * @param {Array<*>} player 快照 pl 的一列，例：[12, '王小明', '0912345678', '匯入', 1, 7]
 * @param {number} regular 正選人數 N，例：32
 * @param {boolean} locked 第 1 輪已產生時傳 true，例：false
 * @param {string} note 顯示在這一項底下的說明，例：'號碼 #7 已存好'；沒有時傳 ''
 * @param {boolean} withTagRow 底下要不要放號碼輸入列（手動模式、第 1 輪前；沒報到的人也先建好、先藏起來），例：true
 * @return {{seq: number, player: Array<*>, li: HTMLElement, box: HTMLElement, button: (HTMLButtonElement|null), mark: HTMLElement,
 *   state: HTMLElement, tag: HTMLElement, error: HTMLElement, tagForm: (HTMLFormElement|null), tagInput: (HTMLInputElement|null),
 *   tagSave: (HTMLButtonElement|null), startTag: string, look: string}}
 *   鎖住時 button 是 null；withTagRow 是 false 時 tagForm、tagInput、tagSave 都是 null；
 *   startTag 是號碼欄一開始的字（例：'7'，沒有號碼是 ''）；look 是 paintCheckinItem 上次畫的樣子，還沒畫是 ''
 * ⚠ 姓名與電話來自報名表單，一律走 textContent；號碼輸入列放在切換鈕外面（按鈕裡不能放輸入框）
 */
function checkinItem(player, regular, locked, note, withTagRow) {
  const seq = player[SNAP_PL.seq];
  const mark = el('span', { className: 'checkin-mark' });
  // 號碼：寫什麼、藏不藏由 paintCheckinItem 決定（取消報到還沒存好時先藏起來）
  const tag = el('span', { className: 'num checkin-tag', hidden: true });
  const meta = [el('span', { className: 'num', text: '序號 ' + seq })];
  if (player[SNAP_PL.phone] !== '') {
    meta.push(el('span', { className: 'num', text: player[SNAP_PL.phone] }));
  }
  meta.push(tag);
  const head = el('span', { className: 'checkin-head' }, [
    el('span', { className: 'item-title', text: player[SNAP_PL.name] }),
    groupBadge(playerGroup(player, regular)),
  ]);
  const main = el('span', { className: 'checkin-main' }, [head, el('span', { className: 'item-meta checkin-meta' }, meta)]);
  const state = el('span', { className: 'checkin-state' });

  let box;
  let toggle = null;
  if (locked) {
    box = el('div', { className: 'checkin-item' }, [mark, main, state]);
  } else {
    // 狀態由 aria-pressed 告訴讀螢幕軟體，狀態文字只給眼睛看，按鈕名稱才不會跟著變；id 讓整頁重畫後找得回焦點
    state.setAttribute('aria-hidden', 'true');
    toggle = el('button', { id: 'checkin-' + seq, className: 'checkin-item', type: 'button', 'data-seq': seq }, [mark, main, state]);
    box = toggle;
  }
  const error = el('p', { className: 'form-error', 'aria-live': 'polite' });
  const parts = [box];
  let startTag = '';
  if (player[SNAP_PL.tag] !== null) {
    startTag = String(player[SNAP_PL.tag]);
  }
  let tagForm = null;
  let tagInput = null;
  let tagSave = null;
  if (withTagRow) {
    tagInput = el('input', {
      id: 'tag-' + seq, className: 'form-control', type: 'text', inputMode: 'numeric', autocomplete: 'off', value: startTag,
    });
    tagSave = button('儲存', { submit: true });
    // 標籤畫面上只顯示「號碼」，讀螢幕軟體另外讀出是誰的號碼（每一列的標籤才分得出來）
    const label = el('label', { className: 'form-label', htmlFor: tagInput.id }, [
      '號碼',
      el('span', { className: 'visually-hidden', text: '（' + player[SNAP_PL.name] + '）' }),
    ]);
    tagForm = el('form', { className: 'checkin-tag-form', hidden: true }, [label, tagInput, tagSave]);
    parts.push(tagForm);
  }
  parts.push(error);
  if (note !== '') {
    parts.push(el('p', { className: 'checkin-note', role: 'status', text: note }));
  }
  return {
    seq: seq, player: player, li: el('li', {}, parts), box: box, button: toggle, mark: mark, state: state, tag: tag, error: error,
    tagForm: tagForm, tagInput: tagInput, tagSave: tagSave, startTag: startTag, look: '',
  };
}

/**
 * 依畫面狀態畫一項報到（design D6）：勾記、aria-pressed、狀態文字（還沒存好是「儲存中」）、號碼、號碼列；跟上次畫的一樣就不動 DOM。
 *
 * @param {object} item checkinItem 回的物件，例：{seq: 12, li: <li>, button: <button id="checkin-12">, tagInput: <input id="tag-12">, …}
 * @param {Array<*>} savedRow 這個人已存好的最新那一列，例：[12, '王小明', '0912345678', '匯入', 1, 7]
 * @param {{sending: Map<number, boolean>, waiting: Map<number, boolean>}} queue 報到佇列，例：opCheckin
 * @return {void}
 */
function paintCheckinItem(item, savedRow, queue) {
  const seq = savedRow[SNAP_PL.seq];
  const isIn = screenCheckedIn(queue, seq, savedRow[SNAP_PL.checkedIn] === 1);
  const saving = queue.sending.has(seq) || queue.waiting.has(seq);
  // 送出中或等著送的是取消報到：伺服器會一起清掉號碼，畫面上先藏起來
  const cancelling = queue.sending.get(seq) === false || queue.waiting.get(seq) === false;
  const tag = savedRow[SNAP_PL.tag];
  const tagShown = tag !== null && !cancelling;
  // 這一項要畫成的樣子，例：'true|true|false|7'（報到｜儲存中｜號碼看得到｜號碼）
  const look = [isIn, saving, tagShown, tag].join('|');
  if (item.look === look) {
    return;
  }
  item.look = look;
  item.mark.replaceChildren();
  if (isIn) {
    item.mark.append(icon('check'));
  }
  if (item.button === null) {
    item.box.setAttribute('data-checked', String(isIn));
  } else {
    item.button.setAttribute('aria-pressed', String(isIn));
  }
  let stateText = '未報到';
  if (saving) {
    stateText = '儲存中';
  } else if (isIn) {
    stateText = '已報到';
  }
  item.state.textContent = stateText;
  item.tag.hidden = !tagShown;
  item.tag.textContent = '';
  if (tagShown) {
    item.tag.textContent = '#' + tag;
  }
  // 手動號碼：報到的人才看得到號碼列；報到還沒存好時「儲存」不能按（roster-checkin spec）
  if (item.tagForm !== null) {
    item.tagForm.hidden = !isIn;
    item.tagSave.disabled = saving;
  }
}

/**
 * 報到區塊：上方三組計數、搜尋框、名單。第 1 輪產生前點一下切換報到：畫面先變、背景送出（design D6）；產生後名單只能看（roster-checkin spec）。
 *
 * @param {string} token 登入時拿到的 token
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @param {{ev: Array, pl: Array, rd: Array, mt: Array}} snap 快照；rd 有資料就代表第 1 輪已產生、報到鎖住
 * @param {function(object, object): void} onChanged 存好時用新資料重畫賽程頁，例：eventScreen 裡的 show
 * @param {{query: string, seq: (number|null), note: string, drafts: (Map<number, string>|undefined)}=} kept 上一次重畫前留下來的搜尋字、
 *   要放說明的人的序號與說明、號碼欄打了還沒存的字，例：{query: '678', seq: 12, note: '號碼 #7 已存好', drafts: Map{15 → '9'}}；平常省略
 * @return {HTMLElement} <section class="checkin">
 * ⚠ 建好時把 {repaint, keep, tagFailed} 登記到 opCheckin.view：背景送出回來時用它原地更新、整頁重畫前用它留住輸入、號碼沒存到時用它寫到目前的畫面
 */
function checkinSection(token, name, snap, onChanged, kept) {
  const locked = snap.rd.length > 0;
  const regular = snap.ev[SNAP_EV.regular];
  // 這個賽程第一次畫報到區塊：佇列換成這個賽程的（renderOp 換畫面時已經清成空的）
  if (opCheckin.name !== name) {
    opCheckin = emptyCheckin(name);
  }
  // 手動模式、第 1 輪前：每個人底下都有號碼輸入列，報到的人才看得到（roster-checkin spec）
  const manualTags = !locked && snap.ev[SNAP_EV.tagMode] === TAG_MODE_MANUAL;
  let keptSeq = null;
  let keptNote = '';
  // 上一次重畫前號碼欄打了還沒存的字：序號 → 欄位裡的字，例：Map{15 → '9'}
  let drafts = new Map();
  if (kept !== undefined) {
    keptSeq = kept.seq;
    keptNote = kept.note;
    if (kept.drafts !== undefined) {
      drafts = kept.drafts;
    }
  }
  const items = snap.pl.map((player) => {
    let note = '';
    if (player[SNAP_PL.seq] === keptSeq) {
      note = keptNote;
    }
    const item = checkinItem(player, regular, locked, note, manualTags);
    const hasDraft = item.tagInput !== null && drafts.has(item.seq);
    if (hasDraft) {
      item.tagInput.value = drafts.get(item.seq);
    }
    // 號碼沒存到的說明：整頁重畫也留著，直到這個人再按一次「儲存」或取消報到（design D13）
    const hasTagError = item.tagInput !== null && opCheckin.tagErrors.has(item.seq);
    if (hasTagError) {
      item.error.textContent = opCheckin.tagErrors.get(item.seq);
      item.tagInput.setAttribute('aria-invalid', 'true');
    }
    paintCheckinItem(item, player, opCheckin);
    return item;
  });

  const search = el('input', {
    id: 'checkin-search', className: 'form-control', type: 'search', placeholder: '姓名、序號或電話末三碼',
    autocomplete: 'off', spellcheck: false, autocapitalize: 'off',
  });
  if (kept !== undefined) {
    search.value = kept.query;
  }
  const shownCount = el('p', { className: 'form-text hint checkin-count', 'aria-live': 'polite' });
  const empty = el('p', { className: 'checkin-empty', hidden: true });
  const list = el('ul', { className: 'item-list checkin-list' }, items.map((item) => item.li));

  // 依搜尋字藏起不符合的人，更新「符合幾人」；全部不符合時顯示怎麼搜
  const applyFilter = () => {
    let shown = 0;
    for (const item of items) {
      const match = playerMatches(item.player, search.value);
      item.li.hidden = !match;
      if (match) {
        shown += 1;
      }
    }
    const query = search.value.trim();
    if (query === '') {
      shownCount.textContent = '共 ' + items.length + ' 人';
    } else {
      shownCount.textContent = '符合 ' + shown + ' 人（共 ' + items.length + ' 人）';
    }
    empty.textContent = '找不到「' + query + '」。可以搜姓名的一部分、序號，或電話末三碼。';
    empty.hidden = shown > 0;
  };
  search.addEventListener('input', applyFilter);
  applyFilter();

  // 已存好的最新快照：背景送出成功一批就換新（refreshEventCache），會比建這個區塊時的 snap 新
  const savedSnap = () => {
    const cacheIsHere = opEventCache !== null && opEventCache.name === name;
    if (cacheIsHere) {
      return opEventCache.data.snap;
    }
    return snap;
  };
  // 上方三組計數，照畫面狀態算（還在儲存的也算進去）
  const countStatsFor = (latest) => {
    const counts = checkinCounts(latest, checkinScreenState(latest, opCheckin));
    return stats([
      ['正選已到', counts.regularIn + '／' + counts.regular],
      ['候補已到', counts.reserveIn + '／' + counts.reserve],
      ['現場新增', counts.walkin],
    ]);
  };
  let countStats = countStatsFor(snap);
  // 依畫面狀態原地更新每一項、上方計數與頁首人數，不整頁重畫（design D6）
  const repaint = () => {
    const latest = savedSnap();
    // 序號 → 最新快照裡的那一列
    const rows = new Map(latest.pl.map((row) => [row[SNAP_PL.seq], row]));
    for (const item of items) {
      const row = rows.get(item.seq);
      if (row !== undefined) {
        paintCheckinItem(item, row, opCheckin);
      }
    }
    const fresh = countStatsFor(latest);
    countStats.replaceWith(fresh);
    countStats = fresh;
    updateRosterCount(latest);
  };
  // 整頁重畫前要留住的東西：搜尋字、號碼欄打了還沒存的字
  const keep = () => {
    const typed = new Map();
    for (const item of items) {
      const changed = item.tagInput !== null && item.tagInput.value !== item.startTag;
      if (changed) {
        typed.set(item.seq, item.tagInput.value);
      }
    }
    return { query: search.value, drafts: typed };
  };
  /**
   * 號碼沒存到（design D13）：說明寫在目前畫面上那個人底下，欄位改回已存好的號碼（還沒有號碼就是空白）。
   *
   * @param {number} seq 序號，例：15
   * @param {string} message 說明，例：'號碼 7 已經給了「王小明」（序號 3）'
   * @param {string} sentText 送出時欄位裡的字，例：'7'
   * @return {void}
   * ⚠ 送出後欄位又被改過（跟 sentText 不同）就不動欄位，只寫說明
   */
  const tagFailed = (seq, message, sentText) => {
    const item = items.find((candidate) => candidate.seq === seq);
    if (item === undefined || item.tagInput === null) {
      return;
    }
    item.error.textContent = message;
    item.tagInput.setAttribute('aria-invalid', 'true');
    if (item.tagInput.value !== sentText) {
      return;
    }
    const row = savedSnap().pl.find((candidate) => candidate[SNAP_PL.seq] === seq);
    // 已存好的號碼，例：'5'；還沒有號碼是 ''
    let savedText = '';
    if (row !== undefined && row[SNAP_PL.tag] !== null) {
      savedText = String(row[SNAP_PL.tag]);
    }
    item.tagInput.value = savedText;
  };
  // 焦點是不是在這個區塊的搜尋框或號碼欄（正在打字）：是的話存好時不整頁重畫（design D16）
  const typing = () => {
    const active = document.activeElement;
    if (active === search) {
      return true;
    }
    return items.some((item) => item.tagInput !== null && item.tagInput === active);
  };
  /**
   * 原地換掉名單裡的說明（design D16）：先拿掉每個人底下的舊說明，再寫到指定的人底下（同整頁重畫時 kept 的效果）。
   *
   * @param {number|null} seq 要放說明的人的序號，例：12；null 是只清掉舊說明
   * @param {string} text 說明，例：'號碼 #7 已存好'；'' 是只清掉舊說明
   * @return {void}
   */
  const note = (seq, text) => {
    for (const old of list.querySelectorAll('.checkin-note')) {
      old.remove();
    }
    const item = items.find((candidate) => candidate.seq === seq);
    if (item === undefined || text === '') {
      return;
    }
    item.li.append(el('p', { className: 'checkin-note', role: 'status', text: text }));
  };
  opCheckin.view = { repaint: repaint, keep: keep, tagFailed: tagFailed, typing: typing, note: note };

  for (const item of items) {
    if (item.tagForm === null) {
      continue;
    }
    item.tagForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      clearInvalid(item.tagForm, item.error);
      opCheckin.tagErrors.delete(item.seq);
      // 送出時欄位裡的字，例：'7'
      const sentText = item.tagInput.value;
      const parsed = parseTag(sentText);
      if (!parsed.ok) {
        opCheckin.tagErrors.set(item.seq, MSG_TAG_NOT_POSITIVE);
        opCheckin.view.tagFailed(item.seq, MSG_TAG_NOT_POSITIVE, sentText);
        item.tagInput.focus();
        return;
      }
      // 送出時的 opRenderSeq：回應回來前換了畫面就不重畫、不記說明
      const renderSeq = opRenderSeq;
      // 只停用自己的「儲存」（callWithButton 負責）：別人的報到與號碼照常可以按（design D6）
      const result = await opCall(item.tagSave, item.error, 'setTag', [token, name, item.seq, parsed.tag]);
      if (!result.ok) {
        // callWithButton 已經把「儲存」打開；這個人的報到還沒存好時要再停用
        item.tagSave.disabled = opCheckin.sending.has(item.seq) || opCheckin.waiting.has(item.seq);
        // 等回應期間整頁重畫過時 item 已經不在畫面上，說明要經 opCheckin 寫到目前的畫面（design D13）
        const stillHere = renderSeq === opRenderSeq && opCheckin.view !== null;
        if (stillHere) {
          opCheckin.tagErrors.set(item.seq, result.error);
          opCheckin.view.tagFailed(item.seq, result.error, sentText);
        }
        return;
      }
      // 等回應時換了畫面：畫面與頁首不動、不把使用者拉回去（N4）；只更新已經拿到的資料（design D17）
      if (renderSeq !== opRenderSeq) {
        refreshEventCache(name, result.data);
        return;
      }
      let note = '號碼已清掉';
      if (parsed.tag !== null) {
        note = '號碼 #' + parsed.tag + ' 已存好';
      }
      // 整頁重畫，焦點放回同一個人的號碼欄
      redrawKeepingCheckin(onChanged, result.data, { seq: item.seq, note: note, focusId: 'tag-' + item.seq });
    });
  }
  for (const item of items) {
    if (item.button === null) {
      continue;
    }
    item.button.addEventListener('click', () => {
      // Safari（含 iPhone）點按鈕不會把焦點給按鈕：補給這顆，號碼存好時 redrawKeepingCheckin 才不會把焦點搶回號碼欄（design D15）。
      // 搜尋框例外：「搜尋、點報到、再打下一個名字」時焦點留在搜尋框
      const searching = document.activeElement === search;
      if (!searching) {
        item.button.focus({ preventScroll: true });
      }
      // 已存好的狀態要用最新快照的（成功一批後沒有整頁重畫，item.player 可能是舊的）
      let row = savedSnap().pl.find((candidate) => candidate[SNAP_PL.seq] === item.seq);
      if (row === undefined) {
        row = item.player;
      }
      opCheckin.waiting = queueTap(opCheckin, row[SNAP_PL.checkedIn] === 1, item.seq);
      // 變成沒報到：號碼列會藏起來，號碼沒存到的說明也一起拿掉（design D13）
      const nowIn = screenCheckedIn(opCheckin, item.seq, row[SNAP_PL.checkedIn] === 1);
      const dropTagError = !nowIn && item.tagForm !== null;
      if (dropTagError) {
        opCheckin.tagErrors.delete(item.seq);
        clearInvalid(item.tagForm, item.error);
      }
      repaint();
      // 沒有請求在路上就馬上送；有的話等它回來再一起送（design D6）
      const canSend = opCheckin.sending.size === 0 && opCheckin.waiting.size > 0;
      if (canSend) {
        sendCheckins(token, name, onChanged);
      }
    });
  }

  let leadText = '點一下切換報到；取消報到會一起清掉號碼牌。';
  if (manualTags) {
    leadText += '已報到的人底下可以輸入現場抽到的號碼。';
  }
  let lead = el('p', { className: 'form-text hint', text: leadText });
  if (locked) {
    lead = el('p', { className: 'hint phase-note' }, [icon('info'), checkinLockedText(snap)]);
  }
  // 頁名已經是「名單」，不再放自己的標題；區塊的名稱由分頁內容區的 aria-labelledby 負責
  return el('section', { className: 'checkin' }, [
    lead,
    countStats,
    el('div', { className: 'checkin-search' }, [field('搜尋名單', search)]),
    shownCount,
    list,
    empty,
  ]);
}

/**
 * 頁首正在顯示「已報到 N 人」時，換成畫面狀態的人數（design D9）；沒在顯示（不在「名單」分頁）時不動。
 *
 * @param {{pl: Array}} savedSnap 已存好的最新快照，例：opEventCache.data.snap（{pl: [[12, '王小明', '0912345678', '匯入', 1, 7]], …}）
 * @return {void}
 * ⚠ 顯示或清空由 eventScreen 換分頁、整頁重畫時決定（paintHeadCount），這裡只換數字
 */
function updateRosterCount(savedSnap) {
  const stamp = document.getElementById('op-head-stamp');
  if (stamp.classList.contains('roster-count')) {
    stamp.textContent = rosterCountText(savedSnap, opCheckin);
  }
}

/**
 * 整頁重畫賽程頁，報到名單的搜尋字、號碼欄打了還沒存的字與焦點照舊（design D6）。
 *
 * @param {function(object, object): void} onChanged 整頁重畫，例：eventScreen 裡的 show
 * @param {{phase: string, snap: object}} data 要畫的資料，例：setCheckIns 回的 data
 * @param {{seq: number, note: string, focusId: string}=} mark 要在某個人底下放的說明、重畫後焦點放哪個 id，
 *   例：{seq: 12, note: '號碼 #7 已存好', focusId: 'tag-12'}；省略時焦點放回重畫前的元素
 * @return {void}
 * ⚠ 正在名單的搜尋框或號碼欄打字時不整頁重畫：名單原地更新、焦點不動，其他分頁照常重畫（design D16）
 * ⚠ 整頁重畫時焦點靠 id 找回來（報到鈕 checkin-12、號碼欄 tag-12、搜尋框都有 id）；mark.focusId 只在焦點不在有 id 的元素上時才用
 */
function redrawKeepingCheckin(onChanged, data, mark) {
  const kept = { query: '', seq: null, note: '', drafts: new Map() };
  if (mark !== undefined) {
    kept.seq = mark.seq;
    kept.note = mark.note;
  }
  const typing = opCheckin.view !== null && opCheckin.view.typing();
  if (typing) {
    kept.inPlace = true;
    onChanged(data, { checkin: kept });
    return;
  }
  // 重畫後要把焦點放回去的元素 id，例：'checkin-12'；焦點不在有 id 的元素上時是 ''
  let focusId = '';
  if (document.activeElement !== null) {
    focusId = document.activeElement.id;
  }
  if (opCheckin.view !== null) {
    Object.assign(kept, opCheckin.view.keep());
  }
  // 焦點已經移到別人的報到鈕等有 id 的地方時不搶回來（design D16）；按「儲存」（沒有 id）時放回那個人的號碼欄
  const focusLost = focusId === '';
  if (mark !== undefined && focusLost) {
    focusId = mark.focusId;
  }
  onChanged(data, { checkin: kept });
  if (focusId === '') {
    return;
  }
  const again = document.getElementById(focusId);
  if (again !== null) {
    again.focus({ preventScroll: true });
  }
}

/**
 * 把 waiting 整包搬進 sending 送出（design D6）：成功後 waiting 還有就原地更新、接著送下一批；沒有了才整頁重畫一次。
 *
 * @param {string} token 登入時拿到的 token，例：'1765886400000.0.1765843200000.victor.9f86…'
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @param {function(object, object): void} onChanged 整頁重畫，例：eventScreen 裡的 show
 * @return {Promise<void>}
 * ⚠ 只能在 sending 是空的時呼叫：同一時間只有一個報到請求在路上，回應才不會蓋掉比較新的狀態
 */
async function sendCheckins(token, name, onChanged) {
  // 送出時的 opRenderSeq：等回應期間被導走（renderOp 已經清空佇列）就丟掉回應
  const seq = opRenderSeq;
  opCheckin.sending = opCheckin.waiting;
  opCheckin.waiting = new Map();
  // 這一批的 [序號, 目標狀態]，例：[[12, true], [3, false]]
  const changes = Array.from(opCheckin.sending);
  const result = await withLoadingBar(callApi('setCheckIns', [token, name, changes]));
  if (seq !== opRenderSeq) {
    return;
  }
  if (!result.ok) {
    checkinFailed(name, onChanged, result);
    return;
  }
  refreshEventCache(name, result.data);
  opCheckin.sending = new Map();
  if (opCheckin.waiting.size > 0) {
    // 送出期間又點了別人：剛存好的這批原地換成存好的樣子，接著送下一批；不整頁重畫，正在點的那一下才不會落空
    opCheckin.view.repaint();
    sendCheckins(token, name, onChanged);
    return;
  }
  checkinStatus('');
  redrawKeepingCheckin(onChanged, result.data);
}

/**
 * 報到請求失敗（design D6）：這一批與還在等的人全部退回已存好的狀態，在狀態區列出沒存到的人；登入失效、賽程不存在、沒有權限照全站的處理。
 *
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @param {function(object, object): void} onChanged 整頁重畫，例：eventScreen 裡的 show
 * @param {{ok: boolean, error: string, code: string}} result setCheckIns 的回應，例：{ok: false, data: null, error: '連線失敗，請再按一次', code: 'network'}
 * @return {void}
 */
function checkinFailed(name, onChanged, result) {
  // 已存好的資料：失敗的請求一格都沒寫，畫面退回這一份
  const saved = opEventCache.data;
  const lost = unsavedCheckinNames(saved.snap, opCheckin);
  opCheckin.sending = new Map();
  opCheckin.waiting = new Map();
  const left = handleSessionCode(result) || leaveIfGone(result, name) || leaveNoAccess(result, name);
  if (left) {
    return;
  }
  redrawKeepingCheckin(onChanged, saved);
  if (lost.length === 0) {
    checkinStatus('');
    return;
  }
  checkinStatus(lost.length + ' 人沒存到：' + lost.join('、') + '（' + result.error + '），請再點一次');
}

// ----- 號碼牌 -----

/**
 * 把號碼欄的文字轉成要送給伺服器的號碼。
 *
 * @param {string} text 輸入框的文字，例：' 7 '
 * @return {{ok: boolean, tag: (number|null)}} 例：{ok: true, tag: 7}；空白回 {ok: true, tag: null}（清掉號碼）；
 *   0、負數、小數、不是半形數字、大到失去精度時 ok 是 false
 */
function parseTag(text) {
  const trimmed = text.trim();
  if (trimmed === '') {
    return { ok: true, tag: null };
  }
  if (!/^[0-9]+$/.test(trimmed)) {
    return { ok: false, tag: null };
  }
  const value = Number(trimmed);
  const positive = Number.isSafeInteger(value) && value >= 1;
  if (!positive) {
    return { ok: false, tag: null };
  }
  return { ok: true, tag: value };
}

/**
 * 已報到的人數，以及其中已經有號碼的人數。
 *
 * @param {{pl: Array}} snap 快照
 * @return {{checkedIn: number, tagged: number}} 例：{checkedIn: 30, tagged: 28}
 */
function tagCounts(snap) {
  const counts = { checkedIn: 0, tagged: 0 };
  for (const player of snap.pl) {
    if (player[SNAP_PL.checkedIn] !== 1) {
      continue;
    }
    counts.checkedIn += 1;
    if (player[SNAP_PL.tag] !== null) {
      counts.tagged += 1;
    }
  }
  return counts;
}

/**
 * 系統產生號碼成功後的一行提示。
 *
 * @param {number} m 已報到人數，例：30
 * @return {string} 例：'已把 30 人隨機編成 1～30 號'
 */
function tagsGeneratedText(m) {
  return '已把 ' + m + ' 人隨機編成 1～' + m + ' 號';
}

/**
 * 報到階段的號碼牌區塊：手動模式說明怎麼輸入；系統模式有「系統產生號碼」（已有號碼時先確認）；兩種模式都能開號碼對照表（roster-checkin spec）。
 *
 * @param {string} token 登入時拿到的 token
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @param {{ev: Array, pl: Array}} snap 快照
 * @param {function(object, object): void} onChanged 系統產生成功時用新資料重畫賽程頁
 * @param {string|undefined} doneText 剛產生完要顯示的提示，例：'已把 30 人隨機編成 1～30 號'；平常是 undefined
 * @param {function(string): void} openSub 換到獨立畫面（先記下目前的分頁），例：eventScreen 裡的 openSub；「號碼對照表」用 openSub('tags')
 * @return {HTMLElement} <section class="tags">
 */
function tagSection(token, name, snap, onChanged, doneText, openSub) {
  const counts = tagCounts(snap);
  const error = el('p', { className: 'form-error', 'aria-live': 'polite' });
  // 產生成功的提示；整頁重畫後才顯示，所以由 doneText 帶進來
  const status = el('p', { className: 'form-status', role: 'status' });
  if (doneText !== undefined) {
    status.textContent = doneText;
  }
  const table = el('button', { id: 'tags-table', className: 'btn btn-outline-secondary', type: 'button' }, [icon('list-ordered'), '號碼對照表']);
  table.addEventListener('click', () => openSub('tags'));
  const summary = el('p', { className: 'form-text hint', text: '已報到 ' + counts.checkedIn + ' 人，其中 ' + counts.tagged + ' 人有號碼。' });
  const parts = [el('h3', { id: 'tags-title', className: 'section-title', text: '號碼牌' })];

  if (snap.ev[SNAP_EV.tagMode] === TAG_MODE_MANUAL) {
    const how = '手動模式：在「名單」分頁裡，已報到的人底下輸入現場抽到的號碼；清空再儲存就是拿掉號碼。';
    parts.push(el('p', { className: 'form-text hint', text: how }), summary, el('div', { className: 'btn-row tag-actions' }, [table]));
  } else {
    const how = '系統模式：把所有已報到的人隨機編成 1～已報到人數。之後才報到的人沒有號碼，要再產生一次（全部重新隨機）。';
    const generate = button('系統產生號碼', { look: 'primary', icon: 'shuffle' });
    const actions = el('div', { className: 'btn-row tag-actions' }, [generate, table]);
    parts.push(el('p', { className: 'form-text hint', text: how }), summary, actions);
    // 送出；成功就用新資料重畫整個賽程頁，焦點移到對照表按鈕（下一步通常是打開它）
    const send = async (trigger, replace) => {
      // 送出時的 opRenderSeq
      const screenSeq = opRenderSeq;
      const result = await opCall(trigger, error, 'generateTags', [token, name, replace]);
      // 等回應時換了畫面：畫面與頁首不動、不把使用者拉回去（N4）；成功的話只更新已經拿到的資料（design D17）
      if (screenSeq !== opRenderSeq) {
        if (result.ok) {
          refreshEventCache(name, result.data);
        }
        return;
      }
      if (!result.ok) {
        return;
      }
      onChanged(result.data, { tags: tagsGeneratedText(tagCounts(result.data.snap).checkedIn) });
      const next = document.getElementById('tags-table');
      if (next !== null) {
        next.focus();
      }
    };
    generate.addEventListener('click', () => {
      error.textContent = '';
      status.textContent = '';
      if (counts.checkedIn === 0) {
        error.textContent = '還沒有人報到，不能產生號碼';
        return;
      }
      if (counts.tagged > 0) {
        actions.replaceWith(tagsConfirm(counts.checkedIn, actions, error, (yes) => send(yes, true)));
        return;
      }
      send(generate, false);
    });
  }
  parts.push(error, status);
  return el('section', { className: 'tags', 'aria-labelledby': 'tags-title' }, parts);
}

/**
 * 已經有號碼又按「系統產生號碼」時的確認列：講清楚會全部重新隨機（roster-checkin spec）。
 *
 * @param {number} checkedIn 已報到人數，例：30
 * @param {HTMLElement} actions 原本的按鈕列，取消時換回來
 * @param {HTMLElement} error 號碼牌區塊的錯誤訊息
 * @param {function(HTMLButtonElement): Promise<void>} onConfirm 按下確認後送出，參數是確認鈕
 * @return {HTMLElement} <div class="item-actions confirm">
 */
function tagsConfirm(checkedIn, actions, error, onConfirm) {
  const message = '確定要重新產生？已報到的 ' + checkedIn + ' 人會全部重新隨機編成 1～' + checkedIn + ' 號，現在的號碼全部作廢。';
  const yes = button('全部重新產生', { look: 'danger', icon: 'shuffle' });
  const no = button('取消');
  const box = el('div', { className: 'item-actions confirm' }, [
    el('p', { className: 'confirm-text' }, [icon('triangle-alert'), message]),
    yes,
    no,
  ]);
  yes.addEventListener('click', () => onConfirm(yes));
  no.addEventListener('click', () => {
    error.textContent = '';
    box.replaceWith(actions);
  });
  return box;
}

/**
 * 號碼對照表的內容：有號碼的人照號碼由小到大排好，另外列出已報到但還沒有號碼的人。
 *
 * @param {{pl: Array}} snap 快照
 * @return {{rows: Array<{tag: number, name: string}>, missing: string[]}}
 *   例：{rows: [{tag: 1, name: '陳大文'}, {tag: 2, name: '王小明'}], missing: ['李大華']}
 */
function tagTable(snap) {
  const tagged = snap.pl.filter((p) => p[SNAP_PL.tag] !== null);
  const rows = tagged.map((p) => ({ tag: p[SNAP_PL.tag], name: p[SNAP_PL.name] }));
  rows.sort((x, y) => x.tag - y.tag);
  const missing = [];
  for (const player of snap.pl) {
    const noTagYet = player[SNAP_PL.checkedIn] === 1 && player[SNAP_PL.tag] === null;
    if (noTagYet) {
      missing.push(player[SNAP_PL.name]);
    }
  }
  return { rows: rows, missing: missing };
}

/**
 * 號碼對照表畫面的內容：大字「#號碼 姓名」，底下列出還沒有號碼的已報到者。
 *
 * @param {{pl: Array}} snap 快照
 * @return {HTMLElement} 內容
 * ⚠ 姓名來自報名表單，一律走 textContent
 */
function tagTableBody(snap) {
  const table = tagTable(snap);
  const parts = [];
  if (table.rows.length === 0) {
    parts.push(el('p', { className: 'hint phase-note' }, [icon('info'), '還沒有人有號碼。']));
  } else {
    const items = table.rows.map((row) => el('li', { className: 'tag-row' }, [
      el('span', { className: 'num tag-row-tag', text: '#' + row.tag }),
      el('span', { className: 'tag-row-name', text: row.name }),
    ]));
    parts.push(el('ol', { className: 'tag-rows' }, items));
  }
  if (table.missing.length > 0) {
    parts.push(el('p', { className: 'hint tag-missing', text: '已報到但還沒有號碼（' + table.missing.length + ' 人）：' + table.missing.join('、') }));
  }
  return el('div', { className: 'tag-table' }, parts);
}

/**
 * 號碼對照表畫面（網址 ?e=賽程&s=tags）：給現場公布或投到大螢幕；返回鈕回賽程頁（roster-checkin spec）。
 *
 * @param {string} token 登入時拿到的 token
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @return {HTMLElement} 畫面
 */
function tagTableScreen(token, name) {
  const box = el('div', { className: 'tag-table-box' });
  const refresh = button('重新整理', { icon: 'rotate-cw', disabled: true });
  const refreshError = el('p', { className: 'form-error', 'aria-live': 'polite' });
  const frame = backScreen([box], [refresh], refreshError);
  const show = (data) => {
    // 讀到的是最新的：回賽程頁時拿它畫（design D11 的 F3）
    refreshEventCache(name, data);
    box.replaceChildren(tagTableBody(data.snap));
    refresh.disabled = false;
  };
  // 賽程被別人刪掉、或這個帳號沒有權限：回清單並說明
  const gone = (result) => leaveIfGone(result, name) || leaveNoAccess(result, name);
  // 建這個畫面時的 opRenderSeq：重新整理的回應晚到、畫面已經換掉時用來丟掉回應（N4，照抄對戰表）
  const seq = opRenderSeq;
  refresh.addEventListener('click', async () => {
    const result = await opCall(refresh, refreshError, 'getEvent', [token, name]);
    if (seq !== opRenderSeq) {
      return;
    }
    if (result.ok) {
      show(result.data);
    } else {
      gone(result);
    }
  });
  loadBlock(box, {
    action: 'getEvent',
    args: [token, name],
    what: '號碼對照表',
    skeleton: skeletonList(6, 'tag-row'),
    render: show,
    onFailure: gone,
  });
  return frame;
}

// ----- 現場新增 -----

/**
 * 現場新增成功後的一行提示。
 *
 * @param {{seq: number, name: string}} added addWalkIn 回的新增結果，例：{seq: 41, name: '陳大文'}
 * @return {string} 例：'已新增「陳大文」：序號 41、現場、已報到'
 */
function walkinAddedText(added) {
  return '已新增「' + added.name + '」：序號 ' + added.seq + '、' + GROUP_WALKIN + '、已報到';
}

/**
 * 報到階段的「現場新增」：姓名必填、電話可空白；新增的人排在名單最後、身分「現場」、直接算已報到（roster-checkin spec）。
 *
 * @param {string} token 登入時拿到的 token
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @param {function(object, object): void} onChanged 新增成功時呼叫，參數是新的賽程資料與 {walkin: 新增的人}，例：eventSubScreen 裡的 finish
 * @return {HTMLElement} <section class="walkin">
 * ⚠ 姓名一律走 textContent
 */
function walkinSection(token, name, onChanged) {
  const nameInput = el('input', { id: 'walkin-name', className: 'form-control', type: 'text', autocomplete: 'off', spellcheck: false });
  const phoneInput = el('input', { id: 'walkin-phone', className: 'form-control', type: 'tel', inputMode: 'tel', autocomplete: 'off' });
  const error = el('p', { className: 'form-error', 'aria-live': 'polite' });
  const submit = button('新增並報到', { look: 'primary', icon: 'user-plus', submit: true });
  const form = el('form', { className: 'form' }, [
    field('姓名', nameInput, '必填'),
    field('電話', phoneInput, '可以空白；有同名的人時靠電話分辨'),
    submit,
    error,
  ]);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearInvalid(form, error);
    if (nameInput.value.trim() === '') {
      rejectField(nameInput, error, '請輸入姓名');
      return;
    }
    // 送出時的 opRenderSeq
    const screenSeq = opRenderSeq;
    const result = await opCall(submit, error, 'addWalkIn', [token, name, nameInput.value, phoneInput.value]);
    // 等回應時換了畫面：畫面不動、不把使用者拉回去（N4）；成功的話只更新已經拿到的資料（design D11 的 F1）
    if (screenSeq !== opRenderSeq) {
      if (result.ok) {
        refreshEventCache(name, result.data.event);
      }
      return;
    }
    if (!result.ok) {
      return;
    }
    onChanged(result.data.event, { walkin: result.data.added });
  });
  return el('section', { className: 'walkin', 'aria-labelledby': 'walkin-title' }, [
    el('h3', { id: 'walkin-title', className: 'section-title', text: '現場新增' }),
    el('p', { className: 'form-text hint', text: '不在名單上的人：排在名單最後、身分標「現場」、直接算已報到。' }),
    noteCard([form]),
  ]);
}

// ----- 產生第 1 輪、對戰表 -----

/**
 * 把台數欄的文字轉成數字。
 *
 * @param {string} text 輸入框的文字，例：' 2 '
 * @param {string} naming 選的台命名方式，例：'英文'
 * @return {number|null} 例：2；空白、0、小數、不是半形數字、超過那種命名的上限（數字 64、英文 26）都回 null
 */
function parseTableCount(text, naming) {
  const trimmed = text.trim();
  if (!/^[0-9]+$/.test(trimmed)) {
    return null;
  }
  const value = Number(trimmed);
  let max = MAX_TABLES_NUMBER;
  if (naming === TABLE_NAMING_LETTER) {
    max = MAX_TABLES_LETTER;
  }
  const inRange = value >= 1 && value <= max;
  if (!inRange) {
    return null;
  }
  return value;
}

/**
 * 台號轉成台名，跟 Code.gs 的 tableLabel 一樣（run-checks.mjs 會比對兩邊）。
 *
 * @param {number} tableNo 台號（從 1 起算），例：2
 * @param {string} naming 台命名方式，例：'英文'
 * @return {string} 例：'B'；數字命名時回 '2'
 */
function tableLabel(tableNo, naming) {
  if (naming === TABLE_NAMING_LETTER) {
    return String.fromCharCode(64 + tableNo);
  }
  return String(tableNo);
}

/**
 * 台在畫面上的稱呼。
 *
 * @param {number} tableNo 台號（從 1 起算），例：2
 * @param {string} naming 台命名方式，例：'數字'
 * @return {string} 數字命名回 '2 號台'，英文命名回 'B 台'
 */
function tableName(tableNo, naming) {
  if (naming === TABLE_NAMING_LETTER) {
    return tableLabel(tableNo, naming) + ' 台';
  }
  return tableLabel(tableNo, naming) + ' 號台';
}

/**
 * 一個人在對戰表上的寫法「#號碼 姓名」（participant-view spec）。
 *
 * @param {{tag: (number|null), name: string}} person 例：{seq: 3, tag: 7, name: '王小明'}
 * @return {string} 例：'#7 王小明'；沒有號碼時只有姓名
 */
function playerLabel(person) {
  if (person.tag === null) {
    return person.name;
  }
  return '#' + person.tag + ' ' + person.name;
}

/**
 * 一串姓名接成一行，最多列 ROUND1_LIST_LIMIT 個。
 *
 * @param {string[]} names 例：['王小明', '李大華']
 * @return {string} 例：'王小明、李大華'；超過上限時結尾接「…等 25 人」
 */
function namesText(names) {
  let text = names.slice(0, ROUND1_LIST_LIMIT).join('、');
  if (names.length > ROUND1_LIST_LIMIT) {
    text += '…等 ' + names.length + ' 人';
  }
  return text;
}

/**
 * 做一個「序號 → 對戰表上的人」的查詢函式。
 *
 * @param {{pl: Array}} snap 快照
 * @return {function(number): {seq: number, tag: (number|null), name: string}} 例：person(3) 回 {seq: 3, tag: 7, name: '王小明'}
 * ⚠ 名單裡找不到的序號（只有手動改過試算表才會出現）回 {seq, tag: null, name: '序號 9'}，不讓那一場或那個名次消失
 */
function personFinder(snap) {
  // 序號 → 對戰表上的人
  const people = new Map();
  for (const p of snap.pl) {
    people.set(p[SNAP_PL.seq], { seq: p[SNAP_PL.seq], tag: p[SNAP_PL.tag], name: p[SNAP_PL.name] });
  }
  return (seq) => {
    if (people.has(seq)) {
      return people.get(seq);
    }
    return { seq: seq, tag: null, name: '序號 ' + seq };
  };
}

/**
 * 把快照裡的一輪整理成對戰表：輪空者，以及每台照場次排好的對戰。
 *
 * @param {{ev: Array, pl: Array, rd: Array, mt: Array}} snap 快照
 * @param {number} round 輪次，例：1
 * @return {{round: number, tableCount: number, bye: (object|null), tables: Array<{no: number, name: string, matches: Array<object>}>}|null}
 *   人一律是 {seq, tag, name}；一場是 {no, third, a, b, winner, scoreA, scoreB}，winner 是勝者序號或 null，
 *   例：{round: 1, tableCount: 2, bye: {seq: 5, tag: 5, name: '陳小美'}, tables: [{no: 1, name: '1 號台', matches: [{no: 1, third: false, a: {seq: 1, tag: 1, name: '王小明'}, b: {…}, winner: null, scoreA: null, scoreB: null}]}]}；
 *   快照裡沒有這一輪時回 null
 * ⚠ 台數比場數多時，多出來的台 matches 是 []；台號不對的場次（手動改過試算表）放在最後一組「台號不對」，不會消失
 */
function roundView(snap, round) {
  const rd = snap.rd.find((r) => r[SNAP_RD.round] === round);
  if (rd === undefined) {
    return null;
  }
  const person = personFinder(snap);

  const naming = snap.ev[SNAP_EV.tableNaming];
  const tableCount = rd[SNAP_RD.tables];
  const tables = [];
  for (let t = 1; t <= tableCount; t++) {
    tables.push({ no: t, name: tableName(t, naming), matches: [] });
  }
  // 台號不在 1～台數之間的場次
  const strays = [];
  for (const m of snap.mt) {
    if (m[SNAP_MT.round] !== round) {
      continue;
    }
    const match = {
      no: m[SNAP_MT.no],
      third: m[SNAP_MT.third] === 1,
      a: person(m[SNAP_MT.a]),
      b: person(m[SNAP_MT.b]),
      winner: m[SNAP_MT.winner],
      scoreA: m[SNAP_MT.scoreA],
      scoreB: m[SNAP_MT.scoreB],
    };
    const tableNo = m[SNAP_MT.table];
    const validTable = Number.isInteger(tableNo) && tableNo >= 1 && tableNo <= tables.length;
    if (validTable) {
      tables[tableNo - 1].matches.push(match);
    } else {
      strays.push(match);
    }
  }
  if (strays.length > 0) {
    tables.push({ no: 0, name: '台號不對', matches: strays });
  }

  let bye = null;
  if (rd[SNAP_RD.bye] !== null) {
    bye = person(rd[SNAP_RD.bye]);
  }
  return { round: round, tableCount: tableCount, bye: bye, tables: tables };
}

/**
 * 剛產生一輪後的一行提示。
 *
 * @param {{round: number, tableCount: number, bye: (object|null), tables: Array}} view roundView 的結果
 * @return {string} 例：'已產生第 1 輪：15 場，分到 2 台；#31 陳小美輪空'；有季軍戰時例：'已產生第 3 輪：2 場（第 1 場是季軍戰），分到 1 台'
 */
function roundDoneText(view) {
  let count = 0;
  // 這一輪有沒有季軍戰
  let hasThird = false;
  for (const t of view.tables) {
    count += t.matches.length;
    if (t.matches.some((m) => m.third)) {
      hasThird = true;
    }
  }
  let text = '已產生第 ' + view.round + ' 輪：' + count + ' 場';
  if (hasThird) {
    text += '（第 1 場是季軍戰）';
  }
  text += '，分到 ' + view.tableCount + ' 台';
  if (view.bye !== null) {
    text += '；' + playerLabel(view.bye) + ' 輪空';
  }
  return text;
}

/**
 * 對戰表的一場，佔兩行：左邊窄欄是場次，右邊上下兩行是兩邊的人；有結果時勝者那一行加綠框並標「WIN」，有比分時接在各自姓名後面。
 *
 * @param {object} match roundView 裡的一場，例：{no: 1, third: false, a: {seq: 1, tag: 1, name: '王小明'}, b: {…}, winner: 1, scoreA: 4, scoreB: 2}
 * @param {boolean=} now 這一場是不是這一台「正在打」的那一場（投影對戰表用），例：true；省略是 false
 * @return {HTMLElement} <li class="round-match">，正在打的那一場多一個 is-now
 * ⚠ 姓名來自報名表單，一律走 textContent
 */
function matchItem(match, now) {
  // 左邊窄欄：第一行是場次，季軍戰、正在打依序接在底下
  const noLines = [el('span', { text: '第 ' + match.no + ' 場' })];
  if (match.third) {
    noLines.push(el('span', { className: 'round-match-third', text: '季軍戰' }));
  }
  if (now === true) {
    noLines.push(el('span', { className: 'round-match-now', text: '正在打' }));
  }
  const side = (person, score) => {
    const won = match.winner === person.seq;
    const children = [el('span', { className: 'round-side-name', text: playerLabel(person) })];
    if (score !== null) {
      children.push(el('span', { className: 'num round-side-score', text: String(score) }));
    }
    let className = 'round-side';
    if (won) {
      children.push(badge('WIN', 'mint'));
      className = 'round-side is-winner';
    }
    // data-seq：參賽者頁用來標出「你」
    return el('div', { className: className, 'data-seq': person.seq }, children);
  };
  let itemClass = 'round-match';
  if (now === true) {
    itemClass = 'round-match is-now';
  }
  return el('li', { className: itemClass }, [
    el('div', { className: 'round-match-no' }, noLines),
    el('div', { className: 'round-match-sides' }, [side(match.a, match.scoreA), side(match.b, match.scoreB)]),
  ]);
}

/**
 * 對戰中的對戰表區塊：輪空者與各台場次，台內照場次排隊；每一台都可以各自收起。
 *
 * @param {string} eventName 賽程名稱，記各台開關用，例：'2026 春季賽'
 * @param {{round: number, bye: (object|null), tables: Array}} view roundView 的結果，不可以是 null
 * @param {string=} doneText 剛產生完要顯示的提示，例：'已產生第 1 輪：15 場，分到 2 台'；平常省略
 * @return {HTMLElement} <section class="round">，呼叫端再用 fold 包起來
 */
function roundSection(eventName, view, doneText) {
  // 已結束的輪次也會列在同一頁，標題 id 要帶輪次才不會重複
  const titleId = 'round-' + view.round + '-title';
  const title = el('h3', { id: titleId, className: 'section-title', text: '第 ' + view.round + ' 輪對戰表' });
  // 剛產生完的提示；整頁重畫後才顯示，所以由 doneText 帶進來
  const status = el('p', { className: 'form-status', role: 'status' });
  if (doneText !== undefined) {
    status.textContent = doneText;
  }
  const parts = [title, status];
  if (view.bye !== null) {
    parts.push(el('p', { className: 'hint round-bye' }, [icon('info'), '輪空：' + playerLabel(view.bye) + '（這一輪不用打，直接進下一輪）']));
  }
  const tables = view.tables.map((t) => {
    const tableTitleId = 'round-' + view.round + '-table-' + t.no + '-title';
    let body;
    if (t.matches.length === 0) {
      body = el('p', { className: 'hint round-empty', text: '這一輪沒有場次' });
    } else {
      body = el('ol', { className: 'round-matches' }, t.matches.map((m) => matchItem(m)));
    }
    const table = el('section', { className: 'round-table', 'aria-labelledby': tableTitleId }, [
      el('h4', { id: tableTitleId, className: 'round-table-title', text: t.name }),
      body,
    ]);
    const tableFold = fold(eventName, 'round-' + view.round + '-table-' + t.no, table, t.matches.length + ' 場', true);
    tableFold.classList.add('round-table-fold');
    return tableFold;
  });
  parts.push(el('div', { className: 'round-tables' }, tables));
  return el('section', { className: 'round', 'aria-labelledby': titleId }, parts);
}

/**
 * 「產生第 1 輪」區塊最上面的一行：報到人數夠不夠、誰還沒有號碼。只是提示，伺服器會再檢查一次（含號碼重複）。
 *
 * @param {{pl: Array}} snap 快照
 * @return {{ready: boolean, text: string}} 例：{ready: false, text: '已報到 30 人，其中 2 人還沒有號碼：王小明、李大華'}；
 *   都沒問題時例：{ready: true, text: '已報到 30 人，都有號碼'}
 */
function round1Readiness(snap) {
  const counts = tagCounts(snap);
  if (counts.checkedIn < ROUND1_MIN_PLAYERS) {
    return { ready: false, text: '至少要 ' + ROUND1_MIN_PLAYERS + ' 人報到才能產生第 1 輪，現在 ' + counts.checkedIn + ' 人' };
  }
  const missing = tagTable(snap).missing;
  if (missing.length > 0) {
    return { ready: false, text: '已報到 ' + counts.checkedIn + ' 人，其中 ' + missing.length + ' 人還沒有號碼：' + namesText(missing) };
  }
  return { ready: true, text: '已報到 ' + counts.checkedIn + ' 人，都有號碼' };
}

/**
 * 報到階段的「產生第 1 輪」區塊：人數與缺號碼提示、選台的命名、輸入台數（bracket-pairing spec、roster-checkin spec）。
 *
 * @param {string} token 登入時拿到的 token
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @param {{ev: Array, pl: Array}} snap 快照
 * @param {function(object, object): void} onChanged 產生成功時呼叫，參數是新的賽程資料與 {round: 提示}，例：eventSubScreen 裡的 finish
 * @return {HTMLElement} <section class="round1">
 * ⚠ 人數不夠或有人沒號碼時照樣可以按：畫面可能是舊的，由伺服器做最後判斷並列出缺號碼的人
 */
function round1Section(token, name, snap, onChanged) {
  const readiness = round1Readiness(snap);
  let readinessNode;
  if (readiness.ready) {
    readinessNode = el('p', { className: 'hint round1-ready' }, [icon('circle-check'), readiness.text]);
  } else {
    readinessNode = el('p', { className: 'round1-warn' }, [icon('triangle-alert'), readiness.text]);
  }
  // 台命名預設數字；撤銷第 1 輪後再產生時，沿用上次選的
  let currentNaming = snap.ev[SNAP_EV.tableNaming];
  if (currentNaming === '') {
    currentNaming = TABLE_NAMING_NUMBER;
  }
  const namingOptions = [
    [TABLE_NAMING_NUMBER, '數字 1、2、3…', '最多 ' + MAX_TABLES_NUMBER + ' 台'],
    [TABLE_NAMING_LETTER, '英文 A、B、C…', '最多 ' + MAX_TABLES_LETTER + ' 台'],
  ];
  const naming = choiceGroup('round1-naming', '台的命名', namingOptions, currentNaming, false, '整場固定，之後每一輪都用同一種');
  const countInput = el('input', { id: 'round1-tables', className: 'form-control', type: 'text', inputMode: 'numeric', autocomplete: 'off' });
  const submit = button('產生第 1 輪', { look: 'primary', icon: 'swords', submit: true });
  const error = el('p', { className: 'form-error', 'aria-live': 'polite' });
  const lockNote = '產生後報到、號碼牌與名單都會鎖住；第 1 輪還沒有任何結果前，可以撤銷第 1 輪回到報到。';
  const form = el('form', { className: 'form' }, [
    readinessNode,
    naming.node,
    field('台數', countInput, '這一輪開幾台；之後每產生一輪都可以改。台數比場數多時，多的台沒有場次。'),
    el('p', { className: 'hint round1-lock' }, [icon('info'), lockNote]),
    submit,
    error,
  ]);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearInvalid(form, error);
    const picked = naming.value();
    if (picked === '') {
      rejectField(naming.first, error, '請選台的命名');
      return;
    }
    const tables = parseTableCount(countInput.value, picked);
    if (tables === null) {
      let message = MSG_TABLES_NUMBER_RANGE;
      if (picked === TABLE_NAMING_LETTER) {
        message = MSG_TABLES_LETTER_RANGE;
      }
      rejectField(countInput, error, message);
      return;
    }
    // 送出時的 opRenderSeq
    const screenSeq = opRenderSeq;
    const result = await opCall(submit, error, 'makeRound1', [token, name, tables, picked]);
    // 等回應時換了畫面：畫面不動、不把使用者拉回去（N4）；成功的話只更新已經拿到的資料（design D11 的 F1）
    if (screenSeq !== opRenderSeq) {
      if (result.ok) {
        refreshEventCache(name, result.data);
      }
      return;
    }
    if (!result.ok) {
      leaveIfGone(result, name);
      leaveNoAccess(result, name);
      return;
    }
    onChanged(result.data, { round: roundDoneText(roundView(result.data.snap, 1)) });
  });
  return el('section', { className: 'round1', 'aria-labelledby': 'round1-title' }, [
    el('h3', { id: 'round1-title', className: 'section-title', text: '產生第 1 輪' }),
    noteCard([form]),
  ]);
}

// ----- 產生下一輪、最終排名 -----

/**
 * 產生下一輪要用的資訊：最新一輪哪幾場還沒結果、它是不是決賽輪、下一輪是不是決賽、要不要出現「加打季軍戰」、預設台數。
 *
 * @param {{rd: Array, mt: Array}} snap 快照，rd 至少要有一輪
 * @return {{round: number, missing: Array<{no: number, table: number}>, isFinalRound: boolean, nextIsFinal: boolean, thirdOffered: boolean, tables: number}}
 *   例：{round: 2, missing: [{no: 3, table: 1}], isFinalRound: false, nextIsFinal: true, thirdOffered: true, tables: 2}
 * ⚠ isFinalRound 是 true 時最新一輪就是決賽輪、沒有下一輪；thirdOffered 跟 Code.gs 的 thirdPlaceOffered 一樣（run-checks.mjs 會比對），但不用等結果就算得出來
 */
function nextRoundInfo(snap) {
  const rd = snap.rd[snap.rd.length - 1];
  const round = rd[SNAP_RD.round];
  const missing = [];
  // 季軍戰以外的場數；每一場淘汰一人
  let mainCount = 0;
  for (const m of snap.mt) {
    if (m[SNAP_MT.round] !== round) {
      continue;
    }
    if (m[SNAP_MT.winner] === null) {
      missing.push({ no: m[SNAP_MT.no], table: m[SNAP_MT.table] });
    }
    if (m[SNAP_MT.third] !== 1) {
      mainCount += 1;
    }
  }
  // 下一輪的人數：各場的勝者加上輪空者
  let nextPlayers = mainCount;
  if (rd[SNAP_RD.bye] !== null) {
    nextPlayers += 1;
  }
  return {
    round: round,
    missing: missing,
    isFinalRound: nextPlayers === 1,
    nextIsFinal: nextPlayers === 2,
    thirdOffered: nextPlayers === 2 && mainCount === 2,
    tables: rd[SNAP_RD.tables],
  };
}

/**
 * 決賽那一輪全部有結果後的最終排名；算法跟 Code.gs 的 finalRanking 一樣（run-checks.mjs 會比對），差在這裡吃的是快照。
 *
 * @param {{rd: Array, mt: Array}} snap 快照
 * @return {Array<{label: string, seqs: number[]}>|null} 例：[{label: '冠軍', seqs: [1]}, {label: '亞軍', seqs: [5]}, {label: '第三', seqs: [3, 7]}]；
 *   有季軍戰時第 3、4 項是「季軍」「殿軍」；只有 2 人報到時只有冠亞軍；還沒打完回 null
 */
function finalRankingOf(snap) {
  if (snap.rd.length === 0) {
    return null;
  }
  const info = nextRoundInfo(snap);
  if (!info.isFinalRound || info.missing.length > 0) {
    return null;
  }
  const matchesOf = (round) => snap.mt.filter((m) => m[SNAP_MT.round] === round);
  const loserOf = (m) => {
    if (m[SNAP_MT.winner] === m[SNAP_MT.a]) {
      return m[SNAP_MT.b];
    }
    return m[SNAP_MT.a];
  };
  const last = matchesOf(info.round);
  const final = last.find((m) => m[SNAP_MT.third] !== 1);
  const third = last.find((m) => m[SNAP_MT.third] === 1);
  const ranking = [
    { label: '冠軍', seqs: [final[SNAP_MT.winner]] },
    { label: '亞軍', seqs: [loserOf(final)] },
  ];
  if (third !== undefined) {
    ranking.push({ label: '季軍', seqs: [third[SNAP_MT.winner]] });
    ranking.push({ label: '殿軍', seqs: [loserOf(third)] });
  } else if (snap.rd.length >= 2) {
    const semiRound = snap.rd[snap.rd.length - 2][SNAP_RD.round];
    ranking.push({ label: '第三', seqs: matchesOf(semiRound).map((m) => loserOf(m)) });
  }
  return ranking;
}

/**
 * 一顆開關按鈕：整塊都能點，打開時整塊變成實心靛藍（design D1：開或關的選項用一顆開關按鈕）。
 *
 * @param {string} id 開關的 id，同一頁不可重複，例：'next-third'
 * @param {string} title 按鈕上的標題，例：'加打季軍戰'
 * @param {string} offText 關著時的說明，例：'關：只打決賽'
 * @param {string} onText 打開時的說明，例：'開：第 1 場季軍戰、第 2 場決賽'
 * @param {boolean=} startOn 一開始是不是打開，例：true（「分享」畫面裡已分享的人）；省略是關著
 * @return {{node: HTMLElement, checked: function(): boolean}} node 放進表單；checked() 回現在是不是打開
 * ⚠ 底下是原生 checkbox（btn-check 只是藏起來），空白鍵與讀螢幕軟體照常可用；checkbox 後面一定要緊接它的 label
 */
function toggleChoice(id, title, offText, onText, startOn) {
  const box = el('input', { id: id, className: 'btn-check', type: 'checkbox', autocomplete: 'off' });
  const detail = el('span', { className: 'choice-detail', text: offText });
  if (startOn === true) {
    box.checked = true;
    detail.textContent = onText;
  }
  const label = el('label', { className: 'btn choice-btn', htmlFor: id }, [el('span', { className: 'choice-title', text: title }), detail]);
  box.addEventListener('change', () => {
    if (box.checked) {
      detail.textContent = onText;
    } else {
      detail.textContent = offText;
    }
  });
  return { node: el('div', { className: 'field choice-toggle' }, [box, label]), checked: () => box.checked };
}

/**
 * 最新一輪還沒有結果的場次寫成一行，給「產生下一輪」區塊最上面的提示用。
 *
 * @param {{round: number, missing: Array<{no: number, table: number}>}} info nextRoundInfo 的結果
 * @param {string} naming 台命名方式，例：'數字'
 * @return {string} 例：'第 2 輪還有 2 場沒有結果：第 3 場（1 號台）、第 7 場（2 號台）'；超過 ROUND1_LIST_LIMIT 場時結尾接「…等 12 場」
 */
function missingText(info, naming) {
  const shown = info.missing.slice(0, ROUND1_LIST_LIMIT).map((m) => '第 ' + m.no + ' 場（' + tableName(m.table, naming) + '）');
  let list = shown.join('、');
  if (info.missing.length > ROUND1_LIST_LIMIT) {
    list += '…等 ' + info.missing.length + ' 場';
  }
  return '第 ' + info.round + ' 輪還有 ' + info.missing.length + ' 場沒有結果：' + list;
}

/**
 * 對戰中的「產生下一輪」區塊：本輪結果齊不齊、台數（預設沿用上一輪）、決賽輪的「加打季軍戰」開關（bracket-pairing spec）。
 *
 * @param {string} token 登入時拿到的 token
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @param {{ev: Array, rd: Array, mt: Array}} snap 快照，最新一輪不可以是決賽輪
 * @param {function(object, object): void} onChanged 產生成功時呼叫，參數是新的賽程資料與 {round: 提示}，例：eventSubScreen 裡的 finish
 * @return {HTMLElement} <section class="round-next">
 * ⚠ 還有場次沒結果時照樣可以按：裁判可能剛登記完、畫面還沒更新，由伺服器做最後判斷並列出沒結果的場次
 */
function nextRoundSection(token, name, snap, onChanged) {
  const info = nextRoundInfo(snap);
  const naming = snap.ev[SNAP_EV.tableNaming];
  const next = info.round + 1;
  let readinessNode;
  if (info.missing.length === 0) {
    readinessNode = el('p', { className: 'hint round1-ready' }, [icon('circle-check'), '第 ' + info.round + ' 輪全部有結果，可以產生下一輪']);
  } else {
    readinessNode = el('p', { className: 'round1-warn' }, [icon('triangle-alert'), missingText(info, naming)]);
  }
  const countInput = el('input', { id: 'next-tables', className: 'form-control', type: 'text', inputMode: 'numeric', autocomplete: 'off', value: String(info.tables) });
  const parts = [readinessNode, field('台數', countInput, '預設跟第 ' + info.round + ' 輪一樣；某台不能用時可以改少。台數比場數多時，多的台沒有場次。')];
  // 「加打季軍戰」只在下一輪是決賽、準決賽有 2 場時出現；其他時候一律不打
  let third = null;
  if (info.thirdOffered) {
    third = toggleChoice('next-third', '加打季軍戰', '關：只打決賽，兩位準決賽敗者並列第三', '開：第 1 場季軍戰（兩位準決賽敗者），第 2 場決賽');
    parts.push(third.node);
  }
  const lockNote = '產生後第 ' + info.round + ' 輪的結果就不能再改；第 ' + next + ' 輪還沒有任何結果前，可以撤銷第 ' + next + ' 輪來解鎖。';
  parts.push(el('p', { className: 'hint round1-lock' }, [icon('info'), lockNote]));
  const submit = button('產生第 ' + next + ' 輪', { look: 'primary', icon: 'swords', submit: true });
  const error = el('p', { className: 'form-error', 'aria-live': 'polite' });
  parts.push(submit, error);
  const form = el('form', { className: 'form' }, parts);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearInvalid(form, error);
    const tables = parseTableCount(countInput.value, naming);
    if (tables === null) {
      let message = MSG_TABLES_NUMBER_RANGE;
      if (naming === TABLE_NAMING_LETTER) {
        message = MSG_TABLES_LETTER_RANGE;
      }
      rejectField(countInput, error, message);
      return;
    }
    let withThird = false;
    if (third !== null) {
      withThird = third.checked();
    }
    // 送出時的 opRenderSeq
    const screenSeq = opRenderSeq;
    const result = await opCall(submit, error, 'makeNextRound', [token, name, info.round, tables, withThird]);
    // 等回應時換了畫面：畫面不動、不把使用者拉回去（N4）；成功的話只更新已經拿到的資料（design D11 的 F1）
    if (screenSeq !== opRenderSeq) {
      if (result.ok) {
        refreshEventCache(name, result.data);
      }
      return;
    }
    if (!result.ok) {
      leaveIfGone(result, name);
      leaveNoAccess(result, name);
      return;
    }
    onChanged(result.data, { round: roundDoneText(roundView(result.data.snap, next)) });
  });
  let heading = '產生第 ' + next + ' 輪';
  if (info.nextIsFinal) {
    heading += '（決賽）';
  }
  return el('section', { className: 'round-next', 'aria-labelledby': 'next-title' }, [
    el('h3', { id: 'next-title', className: 'section-title', text: heading }),
    noteCard([form]),
  ]);
}

/**
 * 已結束的最終排名區塊：冠軍、亞軍，接著季軍與殿軍或並列第三。
 *
 * @param {{pl: Array, rd: Array, mt: Array}} snap 快照，決賽輪要全部有結果
 * @return {HTMLElement} <section class="ranking">
 * ⚠ 姓名來自報名表單，一律走 textContent
 */
function rankingSection(snap) {
  const person = personFinder(snap);
  let ranking = finalRankingOf(snap);
  if (ranking === null) {
    // 伺服器說已結束、這裡卻算不出來（只有手動改過試算表才會發生）：不讓畫面壞掉
    ranking = [];
  }
  const items = ranking.map((r) => el('li', { className: 'ranking-item' }, [
    el('span', { className: 'ranking-label', text: r.label }),
    el('span', { className: 'ranking-people', text: r.seqs.map((seq) => playerLabel(person(seq))).join('、') }),
  ]));
  return el('section', { className: 'ranking', 'aria-labelledby': 'ranking-title' }, [
    el('h3', { id: 'ranking-title', className: 'section-title', text: '最終排名' }),
    el('ol', { className: 'ranking-list' }, items),
  ]);
}

// ----- 撤銷一輪 -----

/**
 * 「撤銷第 N 輪」區塊的說明：撤銷會刪掉什麼、之後可以做什麼（bracket-pairing spec）。
 *
 * @param {{rd: Array, mt: Array}} snap 快照，最新一輪還沒有任何結果
 * @return {string} 第 1 輪例：'第 1 輪還沒有任何結果，可以撤銷：刪掉第 1 輪的 15 場，回到報到階段，可以改報到、現場新增、改號碼牌、台數與命名，再重新產生第 1 輪。'；
 *   第 2 輪以後例：'第 3 輪還沒有任何結果，可以撤銷：刪掉第 3 輪的 2 場，第 2 輪解鎖、裁判可以改結果，改好再重新產生第 3 輪。'，
 *   產生那一輪時有「加打季軍戰」可選的話，結尾再接一句要重新選
 */
function undoText(snap) {
  const round = snap.rd[snap.rd.length - 1][SNAP_RD.round];
  const count = snap.mt.filter((m) => m[SNAP_MT.round] === round).length;
  const head = '第 ' + round + ' 輪還沒有任何結果，可以撤銷：刪掉第 ' + round + ' 輪的 ' + count + ' 場，';
  if (round === 1) {
    return head + '回到報到階段，可以改報到、現場新增、改號碼牌、台數與命名，再重新產生第 1 輪。';
  }
  let text = head + '第 ' + (round - 1) + ' 輪解鎖、裁判可以改結果，改好再重新產生第 ' + round + ' 輪。';
  // 拿掉最新一輪，就是當初產生它時的畫面；那時有季軍戰選項，重新產生時就要再選一次
  const before = { rd: snap.rd.slice(0, -1), mt: snap.mt };
  if (nextRoundInfo(before).thirdOffered) {
    text += '「加打季軍戰」的選擇也會清掉，重新產生時再選一次。';
  }
  return text;
}

/**
 * 撤銷成功後顯示在新畫面上的提示。
 *
 * @param {number} round 剛撤銷的輪次，例：3
 * @return {string} 例：'已撤銷第 3 輪：第 2 輪已解鎖，裁判可以改結果，改好再重新產生第 3 輪'；
 *   第 1 輪回 '已撤銷第 1 輪：回到報到，可以改報到、號碼牌與名單，改好再重新產生第 1 輪'
 */
function undoneText(round) {
  if (round === 1) {
    return '已撤銷第 1 輪：回到報到，可以改報到、號碼牌與名單，改好再重新產生第 1 輪';
  }
  return '已撤銷第 ' + round + ' 輪：第 ' + (round - 1) + ' 輪已解鎖，裁判可以改結果，改好再重新產生第 ' + round + ' 輪';
}

/**
 * 對戰中的「撤銷第 N 輪」區塊：說明、撤銷按鈕，按下後先確認再送出（bracket-pairing spec）。
 *
 * @param {string} token 登入時拿到的 token
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @param {{rd: Array, mt: Array}} snap 快照，最新一輪還沒有任何結果
 * @param {function(object, object): void} onChanged 撤銷成功時呼叫，參數是新的賽程資料與 {round: 提示}，例：eventSubScreen 裡的 finish
 * @return {HTMLElement} <section class="round-undo">
 * ⚠ 畫面可能是舊的（裁判剛登記了結果），由伺服器做最後判斷，有結果就拒絕並說明
 */
function undoSection(token, name, snap, onChanged) {
  const round = snap.rd[snap.rd.length - 1][SNAP_RD.round];
  // spec 的按鈕名稱：第 1 輪叫「撤銷第 1 輪」，之後叫「撤銷這一輪」
  let label = '撤銷這一輪';
  if (round === 1) {
    label = '撤銷第 1 輪';
  }
  const start = button(label, { look: 'outline-danger', icon: 'undo-2' });
  const actions = el('div', { className: 'btn-row undo-actions' }, [start]);
  const error = el('p', { className: 'form-error', 'aria-live': 'polite' });
  // 送出；成功就交給 onChanged 回賽程頁的「對戰」（焦點照換畫面的規則移到頁名）
  const send = async (trigger) => {
    // 送出時的 opRenderSeq
    const screenSeq = opRenderSeq;
    const result = await opCall(trigger, error, 'undoRound', [token, name, round]);
    // 等回應時換了畫面：畫面不動、不把使用者拉回去（N4）；成功的話只更新已經拿到的資料（design D11 的 F1）
    if (screenSeq !== opRenderSeq) {
      if (result.ok) {
        refreshEventCache(name, result.data);
      }
      return;
    }
    if (!result.ok) {
      leaveIfGone(result, name);
      leaveNoAccess(result, name);
      return;
    }
    onChanged(result.data, { round: undoneText(round) });
  };
  start.addEventListener('click', () => {
    error.textContent = '';
    actions.replaceWith(undoConfirm(round, actions, error, send));
  });
  return el('section', { className: 'round-undo', 'aria-labelledby': 'undo-title' }, [
    el('h3', { id: 'undo-title', className: 'section-title', text: '撤銷第 ' + round + ' 輪' }),
    noteCard([el('p', { className: 'form-text hint', text: undoText(snap) }), actions, error]),
  ]);
}

/**
 * 按了撤銷後的確認列：講清楚哪一輪會刪掉、別人的畫面也會跟著變。
 *
 * @param {number} round 要撤銷的輪次，例：3
 * @param {HTMLElement} actions 原本的按鈕列，取消時換回來
 * @param {HTMLElement} error 撤銷區塊的錯誤訊息
 * @param {function(HTMLButtonElement): Promise<void>} onConfirm 按下確認後送出，參數是確認鈕
 * @return {HTMLElement} <div class="item-actions confirm">
 */
function undoConfirm(round, actions, error, onConfirm) {
  const message = '確定撤銷第 ' + round + ' 輪？這一輪的場次會刪掉，裁判與參賽者畫面上的第 ' + round + ' 輪也會消失。';
  const yes = button('確定撤銷', { look: 'danger', icon: 'undo-2' });
  const no = button('取消');
  const box = el('div', { className: 'item-actions confirm' }, [
    el('p', { className: 'confirm-text' }, [icon('triangle-alert'), message]),
    yes,
    no,
  ]);
  yes.addEventListener('click', () => onConfirm(yes));
  no.addEventListener('click', () => {
    error.textContent = '';
    box.replaceWith(actions);
  });
  return box;
}

// ----- QR code -----

/** QR 的糾錯等級：M 約可補回 15% 的損壞，印出來有摺痕或反光也掃得到。 */
const QR_LEVEL = 'M';

/** QR 每一格畫成幾個 canvas 像素；畫大一點再由 CSS 縮小，高密度螢幕與列印都不會糊。 */
const QR_MODULE_PX = 12;

/** QR 四周留白的格數：規格要求至少 4 格，少了手機會掃不到。 */
const QR_QUIET_MODULES = 4;

/** 這個分頁裡已經按了「顯示裁判 QR」的賽程名稱；重新整理、換碼後重畫時照舊顯示，重新載入頁面就收起來。 */
const refQrShown = new Set();

/**
 * 本站網址的基底：頁面自己的網址拿掉查詢字串（design D11），QR 指向這裡，GAS 換網址也不受影響。
 *
 * @return {string} 例：'https://ezio19920411.github.io/beybladeX_Meta_Atlas/match/'
 */
function siteBaseUrl() {
  return location.origin + location.pathname;
}

/**
 * 參賽者網址：不用登入就能看對戰表（participant-view spec）。
 *
 * @param {string} base siteBaseUrl() 的結果，例：'https://ezio19920411.github.io/beybladeX_Meta_Atlas/match/'
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @return {string} 只有 ASCII 的網址，例：'https://…/match/?v=p&e=2026%20%E6%98%A5%E5%AD%A3%E8%B3%BD'
 * ⚠ 名稱一定要先 encodeURIComponent：QR 函式庫預設把每個字元截成 1 個位元組，中文會被截壞
 */
function playerUrl(base, name) {
  return base + '?v=p&e=' + encodeURIComponent(name);
}

/**
 * 裁判網址：帶通行碼，掃到的人不用登入就能登記結果（result-entry spec）。
 *
 * @param {string} base siteBaseUrl() 的結果，例：'https://ezio19920411.github.io/beybladeX_Meta_Atlas/match/'
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @param {string} code 裁判通行碼，例：'9f86d081884c4d659a2feaa0c55ad015'
 * @return {string} 只有 ASCII 的網址，例：'https://…/match/?v=ref&e=2026%20%E6%98%A5%E5%AD%A3%E8%B3%BD&c=9f86d081884c4d659a2feaa0c55ad015'
 */
function refereeUrl(base, name, code) {
  return base + '?v=ref&e=' + encodeURIComponent(name) + '&c=' + encodeURIComponent(code);
}

/**
 * 用 QR 函式庫的 isDark 逐格畫在 canvas 上（design D11），白底黑格、四周留白。
 *
 * @param {string} text 要編進 QR 的網址，只能是 ASCII，例：playerUrl 的結果
 * @param {string} label 給讀螢幕軟體的說明，例：'參賽者 QR code'
 * @return {HTMLCanvasElement} <canvas class="qr-canvas" role="img">
 * ⚠ 呼叫前要先 loadLibrary('qr')；網址太長、超過 QR 的容量時函式庫會丟例外
 */
function qrCanvas(text, label) {
  const qr = qrcode(0, QR_LEVEL);
  qr.addData(text);
  qr.make();
  const count = qr.getModuleCount();
  const size = (count + QR_QUIET_MODULES * 2) * QR_MODULE_PX;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  canvas.className = 'qr-canvas';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', label);
  const ctx = canvas.getContext('2d');
  // QR 一律白底黑格，不跟著畫面配色：淡色格子有些手機掃不到
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#000000';
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (qr.isDark(row, col)) {
        const x = (col + QR_QUIET_MODULES) * QR_MODULE_PX;
        const y = (row + QR_QUIET_MODULES) * QR_MODULE_PX;
        ctx.fillRect(x, y, QR_MODULE_PX, QR_MODULE_PX);
      }
    }
  }
  return canvas;
}

/**
 * 一張 QR 的位置：先放同尺寸的灰塊，函式庫載入後換成 QR；載入失敗就在這一格說明並給「重試」。
 *
 * @param {string} text 要編進 QR 的網址，例：playerUrl 的結果
 * @param {string} label 給讀螢幕軟體的說明，例：'參賽者 QR code'
 * @return {HTMLElement} <div class="qr-frame">
 */
function qrFrame(text, label) {
  const frame = el('div', { className: 'qr-frame' });
  const draw = () => {
    frame.replaceChildren(el('div', { className: 'skeleton qr-skeleton', 'aria-hidden': 'true' }));
    loadLibrary('qr').then(() => {
      try {
        frame.replaceChildren(qrCanvas(text, label));
      } catch (err) {
        frame.replaceChildren(el('p', { className: 'form-error', role: 'alert', text: '賽程名稱太長，網址放不進 QR code' }));
      }
    }, () => {
      const retry = button('重試', { icon: 'rotate-cw' });
      retry.addEventListener('click', draw);
      frame.replaceChildren(el('div', { className: 'qr-failed' }, [
        el('p', { className: 'form-error', role: 'alert', text: 'QR 函式庫載入失敗，確認網路連線後按「重試」' }),
        retry,
      ]));
    });
  };
  draw();
  return frame;
}

/**
 * 賽程頁的 QR code 區塊：參賽者 QR 直接顯示；裁判 QR 要按「顯示裁判 QR」才出現，底下是「重新產生裁判 QR」（result-entry spec、design D6、D11）。
 *
 * @param {string} token 登入時拿到的 token
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @param {{ev: Array}} snap 操作者拿到的完整快照，ev 裡有裁判通行碼
 * @param {function(object, object): void} onChanged 換碼成功時用新資料重畫賽程頁（第二個參數給 {refQr: 提示}）
 * @param {string=} doneText 剛換完碼要顯示的提示，例：'已換成新的裁判 QR，舊的已經失效'；平常省略
 * @return {HTMLElement} <section class="qr-codes">
 * ⚠ 裁判 QR 掃到的人都能登記結果，預設收起，免得操作者把畫面拿給參賽者掃時被一起掃走
 */
function qrSection(token, name, snap, onChanged, doneText) {
  const base = siteBaseUrl();
  const playerCard = el('section', { className: 'qr-card', 'aria-labelledby': 'qr-player-title' }, [
    el('h4', { id: 'qr-player-title', className: 'qr-card-title', text: '參賽者 QR' }),
    el('p', { className: 'form-text hint', text: '給參賽者掃：不用登入，可以看對戰表、查自己的下一場。可以印出來貼在會場。' }),
    qrFrame(playerUrl(base, name), '參賽者 QR code'),
  ]);

  const refBody = el('div', { id: 'qr-ref-body', className: 'qr-ref-body' });
  const toggle = el('button', {
    id: 'qr-ref-toggle', className: 'btn btn-outline-secondary', type: 'button', 'aria-controls': 'qr-ref-body',
  });
  const error = el('p', { className: 'form-error', 'aria-live': 'polite' });
  const resetStart = button('重新產生裁判 QR', { look: 'outline-danger', icon: 'rotate-cw' });
  // 主辦單位自己要登記或改結果時，從這裡直接開裁判頁（賽程頁不另做輸入）
  const openRef = el('a', {
    className: 'btn btn-outline-secondary', href: refereeUrl(base, name, snap.ev[SNAP_EV.refCode]), target: '_blank', rel: 'noopener',
  }, [icon('external-link'), '開啟裁判頁']);
  const actions = el('div', { className: 'btn-row qr-ref-actions' }, [openRef, resetStart]);
  // 依「顯示／收起」重畫裁判那一塊；收起時連 QR 都不畫，畫面上就沒有通行碼
  const render = () => {
    const shown = refQrShown.has(name);
    toggle.setAttribute('aria-expanded', String(shown));
    if (shown) {
      toggle.replaceChildren(icon('eye-off'), '收起裁判 QR');
      refBody.replaceChildren(
        qrFrame(refereeUrl(base, name, snap.ev[SNAP_EV.refCode]), '裁判 QR code'),
        actions,
        error,
      );
    } else {
      toggle.replaceChildren(icon('eye'), '顯示裁判 QR');
      refBody.replaceChildren();
    }
  };
  toggle.addEventListener('click', () => {
    if (refQrShown.has(name)) {
      refQrShown.delete(name);
    } else {
      refQrShown.add(name);
    }
    render();
  });
  // 送出換碼；成功就用新資料重畫整個賽程頁，焦點移到換好的提示
  const send = async (trigger) => {
    // 送出時的 opRenderSeq
    const screenSeq = opRenderSeq;
    const result = await opCall(trigger, error, 'resetRefCode', [token, name]);
    // 等回應時換了畫面：畫面不動、不把使用者拉回去（N4）；成功的話只更新已經拿到的資料（design D11 的 F1）
    if (screenSeq !== opRenderSeq) {
      if (result.ok) {
        refreshEventCache(name, result.data);
      }
      return;
    }
    if (!result.ok) {
      leaveIfGone(result, name);
      leaveNoAccess(result, name);
      return;
    }
    onChanged(result.data, { refQr: '已換成新的裁判 QR，舊的已經失效：已經打開舊網址的裁判要重新掃這一張' });
    const notice = document.getElementById('qr-ref-done');
    if (notice !== null) {
      notice.focus();
    }
  };
  resetStart.addEventListener('click', () => {
    error.textContent = '';
    actions.replaceWith(refResetConfirm(actions, error, send));
  });
  render();

  const refParts = [
    el('h4', { id: 'qr-ref-title', className: 'qr-card-title', text: '裁判 QR' }),
    el('p', { className: 'form-text hint', text: '只給裁判掃：掃到的人都能登記結果，不要投影或貼出來。外流時按「重新產生裁判 QR」，舊的立刻失效。' }),
  ];
  if (doneText !== undefined) {
    refParts.push(el('div', { id: 'qr-ref-done', className: 'notice alert alert-success', role: 'status', tabIndex: -1 }, [
      icon('circle-check'),
      el('span', { text: doneText }),
    ]));
  }
  refParts.push(toggle, refBody);
  const refCard = el('section', { className: 'qr-card', 'aria-labelledby': 'qr-ref-title' }, refParts);

  // 頁名已經是「QR」，不再放自己的標題；區塊的名稱由分頁內容區的 aria-labelledby 負責
  return el('section', { className: 'qr-codes' }, [
    el('div', { className: 'qr-cards' }, [playerCard, refCard]),
  ]);
}

/**
 * 按了「重新產生裁判 QR」後的確認列：講清楚舊的 QR 會失效、已經在用的裁判要重新掃。
 *
 * @param {HTMLElement} actions 原本的按鈕列，取消時換回來
 * @param {HTMLElement} error 裁判 QR 那一塊的錯誤訊息
 * @param {function(HTMLButtonElement): Promise<void>} onConfirm 按下確認後送出，參數是確認鈕
 * @return {HTMLElement} <div class="item-actions confirm">
 */
function refResetConfirm(actions, error, onConfirm) {
  const message = '確定換一組新的裁判 QR？舊的 QR 立刻失效，已經在用的裁判要重新掃新的這一張。';
  const yes = button('確定換新', { look: 'danger', icon: 'rotate-cw' });
  const no = button('取消');
  const box = el('div', { className: 'item-actions confirm' }, [
    el('p', { className: 'confirm-text' }, [icon('triangle-alert'), message]),
    yes,
    no,
  ]);
  yes.addEventListener('click', () => onConfirm(yes));
  no.addEventListener('click', () => {
    error.textContent = '';
    box.replaceWith(actions);
  });
  return box;
}

// ----- 投影對戰表 -----

/** 投影對戰表自動更新的間隔（毫秒）：跟裁判頁一樣 15 秒（result-entry spec）。 */
const BOARD_POLL_MS = 15000;

/** 投影對戰表的看法：依輪次列表。選過的看法記在 localStorage 的 match:boardView。 */
const BOARD_VIEW_LIST = 'list';

/** 投影對戰表的看法：樹狀圖。 */
const BOARD_VIEW_TREE = 'tree';

/**
 * 賽程頁「對戰」分頁的「投影對戰表」鈕：按了換到投影對戰表畫面（網址 ?e=賽程&s=board）。
 *
 * @param {function(string): void} openSub 換到獨立畫面（先記下目前的分頁），例：eventScreen 裡的 openSub
 * @return {HTMLButtonElement} <button id="board-open">
 */
function boardOpenButton(openSub) {
  const open = el('button', { id: 'board-open', className: 'btn btn-outline-secondary', type: 'button' }, [icon('presentation'), '投影對戰表']);
  open.addEventListener('click', () => openSub('board'));
  return open;
}

/**
 * 把毫秒時間顯示成「時:分:秒」（這台電腦的時區），自動更新的時間用。
 *
 * @param {number} ms 毫秒，例：1765843265000
 * @return {string} 例：'08:01:05'
 */
function clockText(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}

/**
 * 一輪的所有場次（含季軍戰），照場次排好，每場帶上台名。
 *
 * @param {{tables: Array<{name: string, matches: Array<object>}>}} view roundView 的結果，不可以是 null
 * @return {Array<object>} roundView 的一場再加 table，例：[{no: 1, table: '1 號台', third: false, a: {…}, b: {…}, winner: null, scoreA: null, scoreB: null}]
 */
function viewMatches(view) {
  const all = [];
  for (const t of view.tables) {
    for (const m of t.matches) {
      all.push(Object.assign({ table: t.name }, m));
    }
  }
  all.sort((x, y) => x.no - y.no);
  return all;
}

/**
 * 一輪是不是決賽輪：季軍戰以外只剩 1 場、而且沒有人輪空。
 *
 * @param {{bye: (object|null), tables: Array}} view roundView 的結果，不可以是 null
 * @return {boolean} 例：4 人的第 2 輪回 true；5 人的第 2 輪（1 場＋輪空）回 false
 */
function isFinalView(view) {
  const main = viewMatches(view).filter((m) => !m.third);
  return main.length === 1 && view.bye === null;
}

/**
 * 每一台「正在打」的那一場：台內照場次排隊，第一場還沒有結果的（result-entry spec）。
 *
 * @param {{tables: Array<{matches: Array<object>}>}} view roundView 的結果，不可以是 null
 * @return {number[]} 場次，照台排，例：[3, 9]；整台都有結果或沒有場次的台不列
 */
function nowPlayingNos(view) {
  const nos = [];
  for (const t of view.tables) {
    const queue = t.matches.slice().sort((x, y) => x.no - y.no);
    const next = queue.find((m) => m.winner === null);
    if (next !== undefined) {
      nos.push(next.no);
    }
  }
  return nos;
}

/**
 * 從快照推出樹狀圖：每一場（或輪空）往回接上一輪「這個人是打贏哪一場、或是輪空」上來的。
 *
 * @param {{ev: Array, pl: Array, rd: Array, mt: Array}} snap 快照，rd 至少要有一輪
 * @return {{roots: Array<object>, third: (object|null), champion: (object|null)}}
 *   節點是 {round, match, bye, kids}：一場時 match 是 viewMatches 的一場、bye 是 null；輪空時 match 是 null、bye 是那個人 {seq, tag, name}；
 *   kids 是上一輪接上來的節點，第 1 輪是 []。roots 是最新一輪的節點（照場次，輪空排最後）；third 是季軍戰那一場、沒有時 null；
 *   champion 是冠軍、還沒打完時 null，例：4 人打完回 {roots: [{round: 2, match: {no: 2, …}, bye: null, kids: [第 1 輪第 1 場, 第 1 輪第 2 場]}], third: {no: 1, …}, champion: {seq: 1, tag: 1, name: '王小明'}}
 * ⚠ 季軍戰不接進樹裡；找不到從哪裡上來的人（只有手動改過試算表才會發生）那一邊就少一條線，不丟例外
 */
function bracketOf(snap) {
  // 上一輪：序號 → 這個人在上一輪的節點（打的那場或輪空）
  let prev = new Map();
  let roots = [];
  let third = null;
  const kidsOf = (seqs) => seqs.filter((seq) => prev.has(seq)).map((seq) => prev.get(seq));
  for (const rd of snap.rd) {
    const round = rd[SNAP_RD.round];
    const view = roundView(snap, round);
    // 這一輪：序號 → 這個人在這一輪的節點
    const here = new Map();
    const nodes = [];
    for (const m of viewMatches(view)) {
      if (m.third) {
        third = m;
        continue;
      }
      const node = { round: round, match: m, bye: null, kids: kidsOf([m.a.seq, m.b.seq]) };
      here.set(m.a.seq, node);
      here.set(m.b.seq, node);
      nodes.push(node);
    }
    if (view.bye !== null) {
      const node = { round: round, match: null, bye: view.bye, kids: kidsOf([view.bye.seq]) };
      here.set(view.bye.seq, node);
      nodes.push(node);
    }
    prev = here;
    roots = nodes;
  }
  let champion = null;
  const ranking = finalRankingOf(snap);
  if (ranking !== null) {
    champion = personFinder(snap)(ranking[0].seqs[0]);
  }
  return { roots: roots, third: third, champion: champion };
}

/**
 * 列表的一輪：標題與有結果幾場、輪空者、各台並排；最新一輪字最大，並標出各台正在打的那一場。
 *
 * @param {{round: number, bye: (object|null), tables: Array}} view roundView 的結果，不可以是 null
 * @param {boolean} isLatest 是不是最新一輪，例：true
 * @return {HTMLElement} <section class="board-round">
 */
function boardRound(view, isLatest) {
  const titleId = 'board-round-' + view.round + '-title';
  let title = '第 ' + view.round + ' 輪';
  if (isFinalView(view)) {
    title += '（決賽）';
  }
  const all = viewMatches(view);
  const done = all.filter((m) => m.winner !== null).length;
  const parts = [el('div', { className: 'board-round-head' }, [
    el('h3', { id: titleId, className: 'board-round-title', text: title }),
    el('span', { className: 'num board-round-note', text: '有結果 ' + done + '／' + all.length + ' 場' }),
  ])];
  if (view.bye !== null) {
    parts.push(el('p', { className: 'hint board-bye' }, [icon('info'), '輪空：' + playerLabel(view.bye) + '（這一輪不用打，直接進下一輪）']));
  }
  // 正在打的場次只標最新一輪；之前各輪都打完了
  let now = [];
  if (isLatest) {
    now = nowPlayingNos(view);
  }
  const tables = view.tables.map((t) => {
    const tableTitleId = 'board-round-' + view.round + '-table-' + t.no + '-title';
    let body;
    if (t.matches.length === 0) {
      body = el('p', { className: 'hint round-empty', text: '這一輪沒有場次' });
    } else {
      const queue = t.matches.slice().sort((x, y) => x.no - y.no);
      body = el('ol', { className: 'round-matches' }, queue.map((m) => matchItem(m, now.includes(m.no))));
    }
    return el('section', { className: 'board-table', 'aria-labelledby': tableTitleId }, [
      el('h4', { id: tableTitleId, className: 'board-table-title', text: t.name }),
      body,
    ]);
  });
  parts.push(el('div', { className: 'board-tables' }, tables));
  let className = 'board-round';
  if (isLatest) {
    className = 'board-round is-latest';
  }
  return el('section', { className: className, 'aria-labelledby': titleId }, parts);
}

/**
 * 投影對戰表的列表看法：比賽結束時最上面是最終排名，接著最新一輪，底下依序是之前各輪。
 *
 * @param {{ev: Array, pl: Array, rd: Array, mt: Array}} snap 快照，rd 至少要有一輪
 * @param {boolean=} skipRanking 結束時也不放最終排名（參賽者頁已經放在最上面），例：true；省略是 false
 * @return {HTMLElement} <div class="board-list">
 */
function boardList(snap, skipRanking) {
  const parts = [];
  const showRanking = skipRanking !== true && finalRankingOf(snap) !== null;
  if (showRanking) {
    parts.push(rankingSection(snap));
  }
  const latest = snap.rd[snap.rd.length - 1][SNAP_RD.round];
  for (let r = latest; r >= 1; r--) {
    const view = roundView(snap, r);
    if (view !== null) {
      parts.push(boardRound(view, r === latest));
    }
  }
  return el('div', { className: 'board-list' }, parts);
}

/**
 * 樹狀圖的一格：一場是場次、台名與兩邊的人（勝者綠框打勾、敗者變淡、有比分接在後面）；輪空是那個人與「輪空」。
 *
 * @param {{match: (object|null), bye: (object|null)}} node bracketOf 的節點
 * @return {HTMLElement} <div class="bk-box">
 * ⚠ 姓名來自報名表單，一律走 textContent
 */
function bracketBox(node) {
  if (node.match === null) {
    return el('div', { className: 'bk-box is-bye' }, [
      el('div', { className: 'bk-meta' }, [el('span', { text: '輪空' })]),
      el('div', { className: 'bk-side', 'data-seq': node.bye.seq }, [el('span', { className: 'bk-side-name', text: playerLabel(node.bye) })]),
    ]);
  }
  const match = node.match;
  const side = (person, score) => {
    const children = [el('span', { className: 'bk-side-name', text: playerLabel(person) })];
    if (score !== null) {
      children.push(el('span', { className: 'num bk-side-score', text: String(score) }));
    }
    let className = 'bk-side';
    if (match.winner === person.seq) {
      children.push(icon('check'));
      className = 'bk-side is-winner';
    } else if (match.winner !== null) {
      className = 'bk-side is-loser';
    }
    // data-seq：參賽者頁用來標出「你」
    return el('div', { className: className, 'data-seq': person.seq }, children);
  };
  return el('div', { className: 'bk-box' }, [
    el('div', { className: 'bk-meta' }, [el('span', { text: '第 ' + match.no + ' 場' }), el('span', { text: match.table })]),
    side(match.a, match.scoreA),
    side(match.b, match.scoreB),
  ]);
}

/**
 * 樹狀圖的一個節點連同它往回接的上一輪：左邊是上一輪的節點，右邊是這一格，連線由 app.css 畫。
 *
 * @param {{kids: Array<object>}} node bracketOf 的節點
 * @param {HTMLElement=} box 這一格要放的東西，例：冠軍那一格；省略時用 bracketBox(node)
 * @return {HTMLElement} <div class="bk-node">
 */
function bracketNode(node, box) {
  let content = box;
  if (content === undefined) {
    content = bracketBox(node);
  }
  const item = el('div', { className: 'bk-item' }, [content]);
  if (node.kids.length === 0) {
    return el('div', { className: 'bk-node' }, [item]);
  }
  const kids = el('div', { className: 'bk-kids' }, node.kids.map((k) => bracketNode(k)));
  return el('div', { className: 'bk-node has-kids' }, [kids, item]);
}

/**
 * 投影對戰表的樹狀圖看法：每一輪一欄、由左往右，比賽結束時最右邊多一欄冠軍；季軍戰另外放在樹底下。
 *
 * @param {{ev: Array, pl: Array, rd: Array, mt: Array}} snap 快照，rd 至少要有一輪
 * @return {HTMLElement} <div class="board-tree">
 * ⚠ 寬度超過螢幕時只有樹自己的框橫向捲動，頁面本身不捲
 */
function bracketView(snap) {
  const tree = bracketOf(snap);
  // 欄名：第 1 輪…，決賽輪寫「決賽」
  const labels = [];
  for (const rd of snap.rd) {
    const view = roundView(snap, rd[SNAP_RD.round]);
    let label = '第 ' + view.round + ' 輪';
    if (isFinalView(view)) {
      label = '決賽';
    }
    labels.push(el('li', { className: 'bk-label', text: label }));
  }
  let roots = tree.roots.map((n) => bracketNode(n));
  if (tree.champion !== null) {
    labels.push(el('li', { className: 'bk-label', text: '冠軍' }));
    const championBox = el('div', { className: 'bk-box is-champion' }, [
      el('div', { className: 'bk-meta' }, [el('span', {}, [icon('trophy'), '冠軍'])]),
      el('div', { className: 'bk-side is-winner', 'data-seq': tree.champion.seq }, [el('span', { className: 'bk-side-name', text: playerLabel(tree.champion) })]),
    ]);
    roots = [bracketNode({ kids: tree.roots }, championBox)];
  }
  const parts = [el('div', { className: 'bracket', role: 'region', 'aria-label': '樹狀圖', tabIndex: 0 }, [
    el('ol', { className: 'bk-labels', 'aria-hidden': 'true' }, labels),
    el('div', { className: 'bk-forest' }, roots),
  ])];
  if (tree.third !== null) {
    parts.push(el('section', { className: 'bk-third', 'aria-labelledby': 'bk-third-title' }, [
      el('h3', { id: 'bk-third-title', className: 'board-round-title', text: '季軍戰' }),
      bracketBox({ match: tree.third, bye: null }),
    ]));
  }
  return el('div', { className: 'board-tree' }, parts);
}

/**
 * 投影對戰表的內容：還沒有第 1 輪時說明怎麼開始，否則依看法畫列表或樹狀圖。
 *
 * @param {{ev: Array, pl: Array, rd: Array, mt: Array}} snap 快照
 * @param {string} view BOARD_VIEW_LIST 或 BOARD_VIEW_TREE，例：'tree'
 * @param {boolean=} skipRanking 列表結束時也不放最終排名（見 boardList），例：true；省略是 false
 * @return {HTMLElement} 內容
 */
function boardBody(snap, view, skipRanking) {
  if (snap.rd.length === 0) {
    return el('p', { className: 'hint phase-note' }, [icon('info'), '還沒有產生第 1 輪。回賽程頁完成報到與號碼牌，按「產生第 1 輪」之後，這裡會自動出現對戰表。']);
  }
  if (view === BOARD_VIEW_TREE) {
    return bracketView(snap);
  }
  return boardList(snap, skipRanking);
}

/**
 * 「全螢幕」鈕：按了整頁全螢幕、再按離開；瀏覽器不支援（例如 iPhone）時藏起來。
 *
 * @param {number} seq 建這顆鈕時的 opRenderSeq，換畫面後就不再跟著全螢幕狀態更新
 * @param {HTMLElement} errorBox 瀏覽器拒絕全螢幕時顯示原因的地方，例：底部列的錯誤訊息
 * @return {HTMLButtonElement} 按鈕
 * ⚠ 用 Esc 離開全螢幕時瀏覽器會送 fullscreenchange，按鈕文字靠它換回來
 */
function fullscreenButton(seq, errorBox) {
  const full = button('全螢幕', { icon: 'maximize' });
  if (!document.fullscreenEnabled) {
    full.hidden = true;
    return full;
  }
  const mark = () => {
    if (document.fullscreenElement) {
      full.replaceChildren(icon('minimize'), '離開全螢幕');
    } else {
      full.replaceChildren(icon('maximize'), '全螢幕');
    }
  };
  full.addEventListener('click', () => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
      return;
    }
    document.documentElement.requestFullscreen().catch(() => {
      errorBox.textContent = '瀏覽器不讓這一頁全螢幕，可以改用瀏覽器選單的全螢幕（Windows 按 F11、Mac 按 Control＋Command＋F）';
    });
  });
  const onChange = () => {
    if (seq !== opRenderSeq) {
      document.removeEventListener('fullscreenchange', onChange);
      return;
    }
    mark();
  };
  document.addEventListener('fullscreenchange', onChange);
  mark();
  return full;
}

/**
 * 投影對戰表的「列表／樹狀圖」切換鈕：兩顆並排的大按鈕，選中的那顆變實心。
 *
 * @param {string} current 一開始選中的看法，例：'list'
 * @param {function(string): void} onPick 點了另一顆時呼叫，帶 BOARD_VIEW_LIST 或 BOARD_VIEW_TREE
 * @return {HTMLElement} <div class="board-switch" role="group">
 */
function boardSwitch(current, onPick) {
  // 圖示直接寫 icon('名稱')：run-checks.mjs 靠這個寫法找出用到哪些圖示
  const choices = [[BOARD_VIEW_LIST, icon('list'), '列表'], [BOARD_VIEW_TREE, icon('network'), '樹狀圖']];
  const buttons = choices.map(([value, picture, label]) => {
    const pick = el('button', { className: 'btn', type: 'button', 'aria-pressed': String(value === current) }, [picture, label]);
    pick.addEventListener('click', () => {
      for (const other of buttons) {
        other.setAttribute('aria-pressed', String(other === pick));
      }
      onPick(value);
    });
    return pick;
  });
  return el('div', { className: 'board-switch', role: 'group', 'aria-label': '對戰表的看法' }, buttons);
}

/** 投影對戰表的配色：淺色（預設，跟全站一樣的米白）。 */
const BOARD_THEME_LIGHT = 'light';

/** 投影對戰表的配色：深色（給暗的場地用）。 */
const BOARD_THEME_DARK = 'dark';

/** 投影對戰表選「深色」時加在 <html> 上的 class；app.css 的 html.theme-dark 換成深色色票。 */
const THEME_DARK_CLASS = 'theme-dark';

/**
 * 投影對戰表的「深色／淺色」切換鈕：兩顆並排的大按鈕，選中的那顆變實心（design D15）。
 *
 * @param {string} current 一開始選中的配色，例：'light'
 * @param {function(string): void} onPick 點了另一顆時呼叫，帶 BOARD_THEME_LIGHT 或 BOARD_THEME_DARK
 * @return {HTMLElement} <div class="board-switch" role="group">
 */
function boardThemeSwitch(current, onPick) {
  // 圖示直接寫 icon('名稱')：run-checks.mjs 靠這個寫法找出用到哪些圖示
  const choices = [[BOARD_THEME_LIGHT, icon('sun'), '淺色'], [BOARD_THEME_DARK, icon('moon'), '深色']];
  const buttons = choices.map(([value, picture, label]) => {
    const pick = el('button', { className: 'btn', type: 'button', 'aria-pressed': String(value === current) }, [picture, label]);
    pick.addEventListener('click', () => {
      for (const other of buttons) {
        other.setAttribute('aria-pressed', String(other === pick));
      }
      onPick(value);
    });
    return pick;
  });
  return el('div', { className: 'board-switch', role: 'group', 'aria-label': '對戰表的配色' }, buttons);
}

/**
 * 投影對戰表畫面（網址 ?e=賽程&s=board）：給投影到大螢幕，可切換列表與樹狀圖、深色與淺色、全螢幕，每 15 秒自動更新；返回鈕回賽程頁。
 *
 * @param {string} token 登入時拿到的 token
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @return {HTMLElement} 畫面
 * ⚠ 自動更新與事件監聽都靠 opRenderSeq 判斷畫面還在不在，換畫面後下一次觸發時自己停掉；分頁藏起來時暫停、回到前景立刻更新
 */
function boardScreen(token, name) {
  const seq = opRenderSeq;
  const box = el('div', { className: 'board' });
  const refresh = button('重新整理', { icon: 'rotate-cw', disabled: true });
  const refreshError = el('p', { className: 'form-error', 'aria-live': 'polite' });
  const stamp = headStamp('op-head-stamp', 'board-updated', '每 15 秒自動更新');
  let view = storageGet('boardView');
  if (view !== BOARD_VIEW_TREE) {
    view = BOARD_VIEW_LIST;
  }
  // 最後一次拿到的賽程資料；切換看法時直接重畫，不用再讀一次
  let data = null;
  const switcher = boardSwitch(view, (picked) => {
    view = picked;
    storageSet('boardView', picked);
    if (data !== null) {
      box.replaceChildren(boardBody(data.snap, view));
    }
  });
  // 配色記在這台瀏覽器，下次打開沿用；深色只套用在這個畫面，換畫面時 renderOp 會拿掉
  let theme = storageGet('boardTheme');
  if (theme !== BOARD_THEME_DARK) {
    theme = BOARD_THEME_LIGHT;
  }
  document.documentElement.classList.toggle(THEME_DARK_CLASS, theme === BOARD_THEME_DARK);
  const themeSwitch = boardThemeSwitch(theme, (picked) => {
    storageSet('boardTheme', picked);
    document.documentElement.classList.toggle(THEME_DARK_CLASS, picked === BOARD_THEME_DARK);
  });
  const tools = el('div', { className: 'board-tools' }, [switcher, themeSwitch, fullscreenButton(seq, refreshError)]);
  const frame = backScreen([tools, box], [refresh], refreshError);

  // 下一次自動更新的計時器；按重新整理或讀到資料時重新計時
  let timer = null;
  // 自動更新的請求還沒回來
  let polling = false;
  // 畫面上的資料是幾點讀到的（毫秒）
  let updatedAt = 0;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(poll, BOARD_POLL_MS);
  };
  const show = (next) => {
    data = next;
    // 讀到的是最新的：回賽程頁時拿它畫（design D11 的 F3）
    refreshEventCache(name, next);
    updatedAt = Date.now();
    box.replaceChildren(boardBody(data.snap, view));
    refresh.disabled = false;
    refreshError.textContent = '';
    stamp.textContent = '每 15 秒自動更新，最後更新 ' + clockText(updatedAt);
    schedule();
  };
  // 賽程被別人刪掉、或這個帳號沒有權限：回清單並說明
  const gone = (result) => leaveIfGone(result, name) || leaveNoAccess(result, name);
  const poll = async () => {
    timer = null;
    const skip = seq !== opRenderSeq || polling || document.hidden;
    if (skip) {
      return;
    }
    polling = true;
    const result = await callApi('getEvent', [token, name]);
    polling = false;
    if (seq !== opRenderSeq) {
      return;
    }
    if (result.ok) {
      show(result.data);
      return;
    }
    if (handleSessionCode(result)) {
      return;
    }
    if (gone(result)) {
      return;
    }
    refreshError.textContent = '自動更新失敗，畫面停在 ' + clockText(updatedAt) + ' 的資料，15 秒後再試：' + result.error;
    schedule();
  };
  const onVisibility = () => {
    if (seq !== opRenderSeq) {
      document.removeEventListener('visibilitychange', onVisibility);
      return;
    }
    const resume = !document.hidden && data !== null;
    if (resume) {
      clearTimeout(timer);
      poll();
    }
  };
  document.addEventListener('visibilitychange', onVisibility);

  refresh.addEventListener('click', async () => {
    const result = await opCall(refresh, refreshError, 'getEvent', [token, name]);
    if (seq !== opRenderSeq) {
      return;
    }
    if (result.ok) {
      show(result.data);
    } else {
      gone(result);
    }
  });
  loadBlock(box, {
    action: 'getEvent',
    args: [token, name],
    what: '對戰表',
    skeleton: el('div', { className: 'skeleton skeleton-block', 'aria-hidden': 'true' }),
    render: show,
    onFailure: gone,
  });
  return frame;
}

// ----- 匯入名單 -----

/** 選檔視窗接受的副檔名（roster-checkin spec：.xlsx、.xls、.csv）。 */
const IMPORT_ACCEPT = '.xlsx,.xls,.csv';

/** 科學記號的顯示文字，例：'8.86912E+11'。 */
const SCIENTIFIC_TEXT = /^-?\d+(\.\d+)?E[+-]?\d+$/i;

/**
 * 看副檔名判斷是不是 CSV。
 *
 * @param {string} fileName 檔名，例：'報名.CSV'
 * @return {boolean} 例：'報名.CSV' 回 true、'報名.xlsx' 回 false
 */
function isCsvName(fileName) {
  return /\.csv$/i.test(fileName);
}

/**
 * CSV 檔的位元組轉成文字：先當 UTF-8，不合法再當 Big5。
 *
 * @param {Uint8Array} bytes 檔案內容，例：Google 試算表下載的 CSV（UTF-8、沒有 BOM）
 * @return {string} 例：'姓名,電話\n王小明,0912345678\n'；UTF-8 開頭的 BOM 會被拿掉
 * ⚠ SheetJS 直接讀沒有 BOM 的 UTF-8 或 Big5 CSV 時中文會變亂碼，CSV 一律先經過這裡
 */
function decodeCsvBytes(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (err) {
    // 不是合法的 UTF-8：台灣版 Excel 直接另存的 CSV 是 Big5
    return new TextDecoder('big5').decode(bytes);
  }
}

/**
 * 工作表轉成字串的二維陣列：每格照畫面顯示的文字；整數被顯示成科學記號時改用完整數字。
 *
 * @param {Object} sheet SheetJS 的工作表（XLSX.read 結果裡 Sheets 的其中一個）
 * @return {Array<Array<string>>} 例：[['姓名', '電話'], ['王小明', '0912345678']]；整列空白的不放
 * ⚠ 電話存成 12 位以上的數字時顯示文字是 '8.86912E+11'，不換掉的話末三碼就不見了
 */
function sheetRows(sheet) {
  for (const [address, cell] of Object.entries(sheet)) {
    // 驚嘆號開頭的是工作表設定（範圍、合併儲存格），不是格子
    if (address.startsWith('!')) {
      continue;
    }
    const isWholeNumber = cell.t === 'n' && Number.isInteger(cell.v);
    if (isWholeNumber && SCIENTIFIC_TEXT.test(XLSX.utils.format_cell(cell))) {
      cell.w = String(cell.v);
    }
  }
  return XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '', blankrows: false });
}

/**
 * 讀使用者選的檔案的第一個工作表；需要時先從 CDN 載入 SheetJS（design D10）。
 *
 * @param {File} file 使用者選的檔案，例：報名.xlsx
 * @return {Promise<Array<Array<string>>>} sheetRows 的結果；檔案裡沒有工作表時回 []
 * ⚠ 函式庫載不到或檔案讀不懂時 reject，訊息可以直接給使用者看
 */
async function readFirstSheet(file) {
  try {
    await loadLibrary('xlsx');
  } catch (err) {
    throw new Error('讀檔工具載入失敗，請確認網路後再選一次檔案');
  }
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let book;
    if (isCsvName(file.name)) {
      book = XLSX.read(decodeCsvBytes(bytes), { type: 'string' });
    } else {
      book = XLSX.read(bytes, { type: 'array' });
    }
    if (book.SheetNames.length === 0) {
      return [];
    }
    return sheetRows(book.Sheets[book.SheetNames[0]]);
  } catch (err) {
    console.warn('readFirstSheet 讀檔失敗', file.name, err);
    throw new Error('讀不懂這個檔案，請選 .xlsx、.xls 或 .csv');
  }
}

/**
 * 報到階段的「匯入名單」：選檔 →（已經有名單時先確認）→ 送伺服器 → 交給 onChanged 回賽程頁顯示匯入結果（roster-checkin spec、design D10）。
 *
 * @param {string} token 登入時拿到的 token
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @param {{pl: Array}} snap 快照
 * @param {function(object, object): void} onChanged 匯入成功時呼叫，參數是新的賽程資料與 {imported: 匯入結果}，例：eventSubScreen 裡的 finish
 * @return {HTMLElement} <section class="roster-import">
 * ⚠ 選檔鈕是 <label>：點它由瀏覽器自己開選檔視窗，不靠 JS 去 click 藏起來的檔案欄位
 */
function importSection(token, name, snap, onChanged) {
  const hasRoster = snap.pl.length > 0;
  let pickLabel = '選擇檔案匯入名單';
  if (hasRoster) {
    pickLabel = '重新匯入名單';
  }
  // 檔案欄位用 btn-check 藏起來（鍵盤仍可聚焦），外觀由緊接在後面的 label 負責
  const fileInput = el('input', { id: 'import-file', className: 'btn-check', type: 'file', accept: IMPORT_ACCEPT, autocomplete: 'off' });
  const pick = el('label', { className: 'btn btn-primary', htmlFor: 'import-file' }, [icon('file-spreadsheet'), pickLabel]);
  const actions = el('div', { className: 'import-actions' }, [fileInput, pick]);
  const error = el('p', { className: 'form-error', 'aria-live': 'polite' });
  const parts = [el('h3', { id: 'import-title', className: 'section-title', text: '匯入名單' })];
  parts.push(
    el('p', { className: 'form-text hint', text: '支援 .xlsx、.xls、.csv，只讀第一個工作表；欄名含「名」的是姓名，含「電話」或「手機」的是電話。' }),
    actions,
    error,
  );

  // 讀檔與送出期間：檔案欄位停用（label 跟著變淡、點不動），選檔鈕顯示處理中
  const setBusy = (busy) => {
    fileInput.disabled = busy;
    if (busy) {
      pick.setAttribute('aria-busy', 'true');
    } else {
      pick.removeAttribute('aria-busy');
    }
  };
  // 送出檔案內容；成功就交給 onChanged 回賽程頁的「名單」顯示匯入結果
  const send = async (trigger, rows, replace) => {
    // 送出時的 opRenderSeq
    const screenSeq = opRenderSeq;
    const result = await opCall(trigger, error, 'importRoster', [token, name, rows, replace]);
    // 等回應時換了畫面：畫面不動、不把使用者拉回去（N4）；成功的話只更新已經拿到的資料（design D11 的 F1）
    if (screenSeq !== opRenderSeq) {
      if (result.ok) {
        refreshEventCache(name, result.data.event);
      }
      return;
    }
    if (!result.ok) {
      return;
    }
    onChanged(result.data.event, { imported: result.data.imported });
  };

  pick.addEventListener('click', () => {
    // 先開始載入 SheetJS，跟使用者選檔同時進行；載不到留給讀檔時再報錯
    loadLibrary('xlsx').catch(() => {});
  });
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    // 清掉選取：同一個檔案改完再選一次也會觸發 change
    fileInput.value = '';
    if (file === undefined) {
      return;
    }
    error.textContent = '';
    setBusy(true);
    // 選檔時的 opRenderSeq：讀檔（含第一次下載 SheetJS）期間換了畫面就不送出（design D11 的 F2）
    const pickSeq = opRenderSeq;
    try {
      const rows = await readFirstSheet(file);
      if (pickSeq !== opRenderSeq) {
        return;
      }
      if (hasRoster) {
        actions.replaceWith(importConfirm(snap, file.name, actions, error, (yes) => send(yes, rows, true)));
        return;
      }
      await send(fileInput, rows, false);
    } catch (err) {
      error.textContent = err.message;
    } finally {
      setBusy(false);
    }
  });
  return el('section', { className: 'roster-import', 'aria-labelledby': 'import-title' }, parts);
}

/**
 * 重新匯入前的確認列：講清楚會清掉什麼，按「取代整份名單」才送出（roster-checkin spec）。
 *
 * @param {{pl: Array}} snap 目前的快照
 * @param {string} fileName 選的檔名，例：'報名-1216.xlsx'
 * @param {HTMLElement} actions 原本的選檔按鈕列，取消時換回來
 * @param {HTMLElement} error 匯入區塊的錯誤訊息
 * @param {function(HTMLButtonElement): Promise<void>} onConfirm 按下確認後送出，參數是確認鈕
 * @return {HTMLElement} <div class="item-actions confirm">
 */
function importConfirm(snap, fileName, actions, error, onConfirm) {
  const checkedIn = snap.pl.filter((p) => p[SNAP_PL.checkedIn] === 1).length;
  const message = '確定要用「' + fileName + '」取代整份名單？目前的 ' + snap.pl.length + ' 人（含現場新增的人）會全部換成新檔案的名單，'
    + '已報到的 ' + checkedIn + ' 人會變回未報到，所有號碼牌都會清掉。';
  const yes = button('取代整份名單', { look: 'danger', icon: 'file-spreadsheet' });
  const no = button('取消');
  const box = el('div', { className: 'item-actions confirm' }, [
    el('p', { className: 'confirm-text' }, [icon('triangle-alert'), message]),
    yes,
    no,
  ]);
  yes.addEventListener('click', () => onConfirm(yes));
  no.addEventListener('click', () => {
    error.textContent = '';
    box.replaceWith(actions);
  });
  return box;
}

/**
 * 匯入完成的結果：筆數、正選／候補數、前 3 筆姓名（roster-checkin spec）。
 *
 * @param {{count: number, regular: number, reserve: number, firstNames: string[]}} imported
 *   例：{count: 40, regular: 32, reserve: 8, firstNames: ['王小明', '李大華', '陳小美']}
 * @return {HTMLElement} <div id="import-result" class="notice alert alert-success">
 * ⚠ 姓名來自報名表單，一律走 textContent
 */
function importResult(imported) {
  const lines = el('div', { className: 'import-result-lines' }, [
    el('p', { text: '已匯入 ' + imported.count + ' 人：正選 ' + imported.regular + ' 人、候補 ' + imported.reserve + ' 人。' }),
    el('p', { text: '前 ' + imported.firstNames.length + ' 位：' + imported.firstNames.join('、') }),
    el('p', { text: '姓名不對（抓錯欄位）的話，第 1 輪產生前可以重新匯入。' }),
  ]);
  // tabIndex -1：匯入後焦點移到這裡，讀螢幕軟體會讀出結果
  return el('div', { id: 'import-result', className: 'notice alert alert-success', role: 'status', tabIndex: -1 }, [
    icon('circle-check'),
    lines,
  ]);
}

// ----- 建立賽程、賽程設定 -----

/** 正選人數不合規則時的訊息。 */
const MSG_REGULAR_RANGE = '正選人數要是 1～' + MAX_PLAYERS + ' 的整數';

/**
 * 把正選人數欄的文字轉成數字。
 *
 * @param {string} text 輸入框的文字，例：' 32 '
 * @return {number|null} 1～MAX_PLAYERS 的整數，例：32；空白、小數、負數、超過上限回 null
 */
function parseRegular(text) {
  const trimmed = text.trim();
  if (!/^[0-9]+$/.test(trimmed)) {
    return null;
  }
  const value = Number(trimmed);
  const inRange = value >= 1 && value <= MAX_PLAYERS;
  if (!inRange) {
    return null;
  }
  return value;
}

/**
 * 正選人數的輸入框：用文字框配數字鍵盤，不用 type=number（滾輪會偷改數字）。
 *
 * @param {string} id 輸入框 id，例：'create-regular'
 * @param {number|null} value 目前的人數，例：32；沒有時給 null
 * @return {HTMLInputElement} 輸入框
 */
function regularInput(id, value) {
  let text = '';
  if (typeof value === 'number') {
    text = String(value);
  }
  return el('input', { id: id, className: 'form-control', type: 'text', inputMode: 'numeric', autocomplete: 'off', value: text });
}

/**
 * 一組單選項，畫成整塊都能點的大按鈕，包在有標題的 fieldset 裡（design D1：選項不用小勾選框／小圓點）。
 *
 * @param {string} idPrefix 選項 id 與 name 的開頭，同一頁不可重複，例：'create-mode'
 * @param {string} legend 這組選項的標題，例：'號碼牌模式'
 * @param {Array<[string, string, string]>} options 每個選項的 [值, 標題, 說明]，例：[['手動', '手動', '現場抽號碼牌，在報到畫面替每個人輸入']]
 * @param {string} current 目前選的值，例：'手動'；還沒選時給 ''
 * @param {boolean} locked true 時全部停用，例：false
 * @param {string=} hint 底下的說明，例：'第 1 輪已經產生，不能再改'；不需要時省略
 * @return {{node: HTMLElement, value: function(): string, first: HTMLInputElement}} node 放進表單；
 *   value() 回選中的值，沒選回 ''；first 是第一個選項的 input，沒選時把焦點移過去
 * ⚠ 底下仍是原生 radio（btn-check 只是藏起來），鍵盤方向鍵與讀螢幕軟體照常可用；radio 後面一定要緊接它的 label
 */
function choiceGroup(idPrefix, legend, options, current, locked, hint) {
  const radios = [];
  // radio 與 label 交錯排：Bootstrap 靠「radio 的下一個元素」畫出選中的樣子
  const nodes = [];
  options.forEach(([optionValue, title, detail], i) => {
    const id = idPrefix + '-' + i;
    const radio = el('input', {
      id: id, className: 'btn-check', type: 'radio', name: idPrefix, value: optionValue,
      checked: optionValue === current, disabled: locked, autocomplete: 'off',
    });
    const label = el('label', { className: 'btn choice-btn', htmlFor: id }, [
      el('span', { className: 'choice-title', text: title }),
      el('span', { className: 'choice-detail', text: detail }),
    ]);
    radios.push(radio);
    nodes.push(radio, label);
  });
  const parts = [el('legend', { className: 'form-label', text: legend }), el('div', { className: 'choice-group' }, nodes)];
  if (hint !== undefined) {
    parts.push(el('p', { className: 'form-text hint', text: hint }));
  }
  const value = () => {
    const picked = radios.find((r) => r.checked);
    if (picked === undefined) {
      return '';
    }
    return picked.value;
  };
  return { node: el('fieldset', { className: 'field' }, parts), value: value, first: radios[0] };
}

/**
 * 號碼牌模式的兩個選項（大按鈕，見 choiceGroup）。
 *
 * @param {string} idPrefix 選項 id 與 name 的開頭，同一頁不可重複，例：'create-mode'
 * @param {string} current 目前的模式，例：'手動'；還沒選時給 ''
 * @param {boolean} locked true 時兩個都停用（第 1 輪產生後），例：false
 * @param {string=} hint 底下的說明，例：'第 1 輪已經產生，不能再改'；不需要時省略
 * @return {{node: HTMLElement, value: function(): string, first: HTMLInputElement}} 同 choiceGroup
 */
function tagModeChoice(idPrefix, current, locked, hint) {
  const options = [
    [TAG_MODE_MANUAL, '手動', '現場抽號碼牌，在報到畫面替每個人輸入'],
    [TAG_MODE_SYSTEM, '系統', '報到完由系統把已報到的人隨機編號'],
  ];
  return choiceGroup(idPrefix, '號碼牌模式', options, current, locked, hint);
}

/**
 * 建立賽程畫面：名稱、正選人數、號碼牌模式；建好直接進賽程頁（event-management spec）。
 *
 * @param {string} token 登入時拿到的 token
 * @return {HTMLElement} 畫面
 */
function createEventScreen(token) {
  const nameInput = el('input', { id: 'create-name', className: 'form-control', type: 'text', autocomplete: 'off' });
  const countInput = regularInput('create-regular', null);
  const mode = tagModeChoice('create-mode', '', false);
  const error = el('p', { className: 'form-error', 'aria-live': 'polite' });
  const submit = button('建立賽程', { look: 'primary', icon: 'calendar-plus', submit: true, wide: true });
  const form = el('form', { className: 'form' }, [
    field('名稱', nameInput, '建立後不能改名，也不可以跟其他賽程同名'),
    field('正選人數', countInput, '名單的前 N 位是正選、其餘是候補；之後可以改'),
    mode.node,
    submit,
    error,
  ]);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearInvalid(form, error);
    if (nameInput.value.trim() === '') {
      rejectField(nameInput, error, '請輸入賽程名稱');
      return;
    }
    const regular = parseRegular(countInput.value);
    if (regular === null) {
      rejectField(countInput, error, MSG_REGULAR_RANGE);
      return;
    }
    if (mode.value() === '') {
      rejectField(mode.first, error, '請選號碼牌模式');
      return;
    }
    const result = await opCall(submit, error, 'createEvent', [token, nameInput.value, regular, mode.value()]);
    if (!result.ok) {
      return;
    }
    opNotice = { text: '賽程「' + result.data.name + '」已建立', isError: false };
    // 取代建立畫面這筆紀錄，按上一頁直接回清單，不會回到填好的表單
    opGo({ e: result.data.name }, true);
  });
  return backScreen([noteCard([form])], []);
}

/**
 * 賽程設定：名稱只顯示不能改；正選人數隨時可改；號碼牌模式第 1 輪產生後鎖住（roster-checkin spec）。
 *
 * @param {string} token 登入時拿到的 token
 * @param {string} name 賽程名稱，例：'2026-12-11熱身賽'
 * @param {{phase: string, snap: object}} data getEvent 回的資料，例：{phase: 'checkin', snap: {ev: […], …}}
 * @param {function(object, object): void} onSaved 儲存成功時呼叫，參數是新的賽程資料與 {settings: '設定已儲存'}，例：eventSubScreen 裡的 finish
 * @return {HTMLElement} <section class="event-settings">
 */
function eventSettings(token, name, data, onSaved) {
  const ev = data.snap.ev;
  const locked = data.phase !== PHASE_CHECKIN;
  let modeHint;
  if (locked) {
    modeHint = '第 1 輪已經產生，不能再改';
  }
  const countInput = regularInput('set-regular', ev[SNAP_EV.regular]);
  const mode = tagModeChoice('set-mode', ev[SNAP_EV.tagMode], locked, modeHint);
  const error = el('p', { className: 'form-error', 'aria-live': 'polite' });
  const save = button('儲存設定', { look: 'primary', icon: 'check', submit: true });
  const nameRow = el('div', { className: 'field' }, [
    el('p', { className: 'form-label', text: '名稱' }),
    el('p', { className: 'form-control-plaintext', text: name }),
    el('p', { className: 'form-text hint', text: '建立後不能改名' }),
  ]);
  const form = el('form', { className: 'form' }, [
    nameRow,
    field('正選人數', countInput, '名單的前 N 位是正選、其餘是候補'),
    mode.node,
    save,
    error,
  ]);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearInvalid(form, error);
    const regular = parseRegular(countInput.value);
    if (regular === null) {
      rejectField(countInput, error, MSG_REGULAR_RANGE);
      return;
    }
    // 送出時的 opRenderSeq
    const screenSeq = opRenderSeq;
    const result = await opCall(save, error, 'updateEvent', [token, name, regular, mode.value()]);
    // 等回應時換了畫面：畫面不動、不把使用者拉回去（N4）；成功的話只更新已經拿到的資料（design D11 的 F1）
    if (screenSeq !== opRenderSeq) {
      if (result.ok) {
        refreshEventCache(name, result.data);
      }
      return;
    }
    if (result.ok) {
      onSaved(result.data, { settings: '設定已儲存' });
    }
  });
  return el('section', { className: 'event-settings', 'aria-labelledby': 'set-title' }, [
    el('h3', { id: 'set-title', className: 'section-title', text: '賽程設定' }),
    noteCard([form]),
  ]);
}

/**
 * 「分享」存好後帶回賽程頁的提示（event-sharing spec）。
 *
 * @param {string[]} ids 存好的分享名單，例：['amy', 'bob']
 * @return {string} 例：'已分享給 amy、bob'；空的時候是 '已取消分享，只剩建立者和 admin 能開'
 */
function sharedText(ids) {
  if (ids.length === 0) {
    return '已取消分享，只剩建立者和 admin 能開';
  }
  return '已分享給 ' + ids.join('、');
}

/**
 * 「分享」的表單：每個可以分享的操作者一顆開關，按「儲存」一次送出整份名單。
 *
 * @param {string} token 建立者或 admin 的 token，例：'1765886400000.0.1765843200000.bob.9f86…'
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @param {string[]} current 目前分享給誰，預先打開這些人的開關，例：['amy']
 * @param {string[]} ids 可以分享的操作者（listShareTargets 回的），例：['amy', 'dan']
 * @param {function(object, object): void} onSaved 儲存成功時呼叫，參數是新的賽程資料與 {shared: 提示}，例：eventSubScreen 裡的 finish
 * @return {HTMLElement} 沒有人可以分享時只有一行說明；其他時候是表單外框
 * ⚠ 送出的是畫面上打開的人：已經被停用、不在 ids 裡的舊名單成員，存一次就會被拿掉
 */
function shareForm(token, name, current, ids, onSaved) {
  if (ids.length === 0) {
    return el('p', { className: 'hint phase-note', role: 'status' }, [icon('info'), '目前沒有其他已啟用的操作者可以分享']);
  }
  // 每個操作者的帳號與他的開關，順序照 ids
  const choices = ids.map((id, i) => ({ id: id, toggle: toggleChoice('share-' + i, id, '未分享', '已分享', current.includes(id)) }));
  const error = el('p', { className: 'form-error', 'aria-live': 'polite' });
  const save = button('儲存', { look: 'primary', icon: 'check', submit: true });
  const hint = el('p', { className: 'form-text hint', text: '點選要分享的操作者，再按「儲存」。被分享的人可以操作這個賽程，但不能刪除與分享。' });
  const form = el('form', { className: 'form' }, [hint].concat(choices.map((c) => c.toggle.node), [save, error]));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const chosen = choices.filter((c) => c.toggle.checked()).map((c) => c.id);
    // 送出時的 opRenderSeq
    const screenSeq = opRenderSeq;
    const result = await opCall(save, error, 'setShares', [token, name, chosen]);
    // 等回應時換了畫面：畫面不動；成功的話只更新已經拿到的資料（同賽程設定）
    if (screenSeq !== opRenderSeq) {
      if (result.ok) {
        refreshEventCache(name, result.data);
      }
      return;
    }
    if (!result.ok) {
      leaveIfGone(result, name);
      leaveNoAccess(result, name);
      return;
    }
    onSaved(result.data, { shared: sharedText(chosen) });
  });
  return noteCard([form]);
}

/**
 * 「分享」畫面預先打開的人（design D16）：用這次向 GAS 讀到的分享名單；舊版 GAS 沒回時退回已經拿到的資料。
 *
 * @param {{ids: string[], shares: (string[]|undefined)}} reply listShareTargets 的回應，例：{ids: ['amy', 'dan'], shares: ['amy']}
 * @param {{snap: {ev: Array}}} data 已經拿到的賽程資料，例：{phase: 'checkin', snap: {ev: […]}, manage: true}
 * @return {string[]} 例：['amy']
 * ⚠ setShares 是整份取代：用舊的名單預先勾選，會蓋掉別的管理者剛加的人
 */
function currentShares(reply, data) {
  if (Array.isArray(reply.shares)) {
    return reply.shares;
  }
  return data.snap.ev[SNAP_EV.shares];
}

/**
 * 「分享」獨立畫面：向 GAS 讀可以分享的操作者與目前的分享名單（event-sharing spec、design D4、D16）。
 *
 * @param {string} token 建立者或 admin 的 token，例：'1765886400000.0.1765843200000.bob.9f86…'
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @param {{snap: {ev: Array}}} data 已經拿到的賽程資料，例：{phase: 'checkin', snap: {ev: […]}, manage: true}
 * @param {function(object, object): void} onSaved 儲存成功時呼叫，例：eventSubScreen 裡的 finish
 * @return {HTMLElement} <section class="event-share">
 * ⚠ 只有建立者與 admin 會走到這裡（subBlocked 先擋）；沒按「儲存」就離開等於沒改
 */
function shareSection(token, name, data, onSaved) {
  const body = el('div', { className: 'share-body' });
  loadBlock(body, {
    action: 'listShareTargets',
    args: [token, name],
    what: '可以分享的操作者',
    skeleton: el('div', { className: 'skeleton skeleton-block', 'aria-hidden': 'true' }),
    render: (reply) => body.replaceChildren(shareForm(token, name, currentShares(reply, data), reply.ids, onSaved)),
    onFailure: (result) => leaveIfGone(result, name) || leaveNoAccess(result, name),
  });
  return el('section', { className: 'event-share', 'aria-labelledby': 'share-title' }, [
    el('h3', { id: 'share-title', className: 'section-title', text: '分享' }),
    body,
  ]);
}

/**
 * 刪除賽程前要讓使用者看到的筆數：名單人數、對戰場數、已有結果的場數（event-management spec）。
 *
 * @param {{pl: Array, mt: Array}} snap 快照，例：{pl: [[1, '王小明', '0912345678', '匯入', 1, null]], mt: [[1, 1, 1, 1, 2, 1, 4, 2, 0, 1765843201000]], …}
 * @return {{players: number, matches: number, results: number}} 例：{players: 40, matches: 20, results: 12}
 */
function deleteCounts(snap) {
  const results = snap.mt.filter((m) => m[SNAP_MT.winner] !== null).length;
  return { players: snap.pl.length, matches: snap.mt.length, results: results };
}

/**
 * 「刪除賽程」：平常只有說明和按鈕；打開後列出會一起刪掉的筆數，輸入完整名稱才刪（event-management spec）。
 *
 * @param {string} token 登入時拿到的 token
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @param {{pl: Array, mt: Array}} snap 快照；open 是 true 時是剛重新讀的
 * @param {function(object, object): void} onChanged 按「刪除賽程…」重讀後用新資料重畫（第二個參數給 {deleting: true}），例：eventSubScreen 裡的 redrawDelete
 * @param {boolean} open 要不要顯示刪除確認，例：false
 * @return {HTMLElement} <section class="event-delete">
 * ⚠ 按「刪除賽程…」會先重新讀一次賽程才打開確認，筆數才不會是頁面剛打開時的舊數字
 */
function deleteEventSection(token, name, snap, onChanged, open) {
  const error = el('p', { className: 'form-error', 'aria-live': 'polite' });
  const warning = '刪除後名單、報到、號碼牌、對戰與結果全部消失，參賽者與裁判的網址會顯示找不到賽程。刪了不能復原。';
  const parts = [
    el('h3', { id: 'delete-title', className: 'section-title', text: '刪除賽程' }),
    el('p', { className: 'form-text hint', text: warning }),
  ];

  if (!open) {
    const start = el('button', { id: 'delete-start', className: 'btn btn-outline-danger', type: 'button' }, [icon('trash-2'), '刪除賽程…']);
    start.addEventListener('click', async () => {
      // 送出時的 opRenderSeq
      const screenSeq = opRenderSeq;
      const result = await opCall(start, error, 'getEvent', [token, name]);
      // 等回應時換了畫面：丟掉這個回應，不把使用者拉回清單、也不重畫已經離開的畫面（N4）
      if (screenSeq !== opRenderSeq) {
        return;
      }
      if (!result.ok) {
        leaveIfGone(result, name);
        leaveNoAccess(result, name);
        return;
      }
      onChanged(result.data, { deleting: true });
      const typed = document.getElementById('delete-name');
      if (typed !== null) {
        typed.focus();
      }
    });
    parts.push(el('div', { className: 'delete-actions' }, [start]), error);
    return el('section', { className: 'event-delete', 'aria-labelledby': 'delete-title' }, parts);
  }

  const counts = deleteCounts(snap);
  const input = el('input', {
    id: 'delete-name', className: 'form-control', type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: false,
  });
  const yes = button('刪除賽程', { look: 'danger', icon: 'trash-2', submit: true });
  const no = button('取消');
  const form = el('form', { className: 'form' }, [
    el('p', { className: 'confirm-text' }, [icon('triangle-alert'), '下面這些會一起刪掉：']),
    stats([['名單', counts.players + ' 人'], ['對戰', counts.matches + ' 場'], ['已有結果', counts.results + ' 場']]),
    field('輸入完整的賽程名稱「' + name + '」才會刪除', input),
    el('div', { className: 'btn-row' }, [yes, no]),
    error,
  ]);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearInvalid(form, error);
    if (input.value.trim() !== name) {
      rejectField(input, error, MSG_DELETE_NAME_MISMATCH);
      return;
    }
    // 送出時的 opRenderSeq
    const screenSeq = opRenderSeq;
    const result = await opCall(yes, error, 'deleteEvent', [token, name, input.value]);
    // 等回應時換了畫面：畫面不動、不把使用者拉回清單（N4）；刪除成功的話丟掉已經拿到的資料，賽程已經不在（design D11 的 F1）
    if (screenSeq !== opRenderSeq) {
      if (result.ok) {
        dropEventCache(name);
      }
      return;
    }
    if (!result.ok) {
      leaveIfGone(result, name);
      leaveNoAccess(result, name);
      return;
    }
    // 是不是從這個賽程的賽程頁點進來的：是的話上一筆瀏覽紀錄就是那個賽程頁
    const fromEventPage = opEventView !== null && opEventView.name === name;
    // 刪掉的賽程不能再拿已經拿到的資料畫（design D5）
    opEventCache = null;
    opEventView = null;
    opNotice = { text: '已刪除賽程「' + name + '」', isError: false };
    if (fromEventPage) {
      // 退回賽程頁那一筆，renderOp 看到 opLeftDeleted 換成賽程清單：上一頁不會回到已刪除的賽程（design D11 的 F4）
      opLeftDeleted = name;
      history.back();
      return;
    }
    opGo({}, true);
  });
  parts.push(noteCard([form]));
  const section = el('section', { className: 'event-delete', 'aria-labelledby': 'delete-title' }, parts);
  // 取消：收回成平常的樣子，焦點放回「刪除賽程…」
  no.addEventListener('click', () => {
    section.replaceWith(deleteEventSection(token, name, snap, onChanged, false));
    document.getElementById('delete-start').focus();
  });
  return section;
}

// ----- 帳號管理（只有 admin） -----

/**
 * 帳號管理畫面：每個帳號一列（附頭像），可以啟用／停用、改角色、重設密碼、移除大頭貼、刪除。
 *
 * @param {string} token admin 的 token
 * @return {HTMLElement} 畫面；操作者打開時伺服器會拒絕，錯誤顯示在清單那一塊
 */
function accountsScreen(token) {
  const box = el('div', { className: 'account-list-box' });
  const frame = backScreen([box], []);
  // 重讀帳號清單；第一次放灰條，之後保留舊內容直到新資料回來
  const reload = (skeleton) => loadBlock(box, {
    action: 'listAccounts',
    args: [token],
    what: '帳號清單',
    skeleton: skeleton,
    render: (accounts) => box.replaceChildren(accountList(token, accounts, () => reload(null))),
  });
  reload(skeletonList(3, 'account-item'));
  return frame;
}

/**
 * 帳號清單本體。
 *
 * @param {string} token admin 的 token
 * @param {Array<{id: string, role: string, status: string, mustChange: boolean, avatar: string}>} accounts listAccounts 的結果，
 *   例：[{id: 'victor', role: 'admin', status: '已啟用', mustChange: false, createdAt: 1765843200000, avatar: ''}]
 * @param {function(): void} reload 改完之後重讀清單
 * @return {HTMLElement} <ul class="item-list">
 */
function accountList(token, accounts, reload) {
  const items = accounts.map((account) => el('li', {}, [accountItem(token, account, reload)]));
  return el('ul', { className: 'item-list' }, items);
}

/**
 * 帳號清單的一列：頭像、帳號、角色、狀態，加上操作按鈕；有大頭貼的多一顆「移除大頭貼」。
 *
 * @param {string} token admin 的 token
 * @param {{id: string, role: string, status: string, mustChange: boolean, avatar: string}} account
 *   例：{id: 'amy', role: '操作者', status: '待啟用', mustChange: false, avatar: ''}
 * @param {function(): void} reload 改完之後重讀清單
 * @return {HTMLElement} <div class="account-item">
 */
function accountItem(token, account, reload) {
  let roleTone;
  if (account.role === ROLE_ADMIN) {
    roleTone = 'sky';
  }
  const head = el('div', { className: 'item-head' }, [
    avatarNode(account.id, account.avatar, 'avatar-row'),
    el('span', { className: 'item-title', text: account.id }),
    badge(account.role, roleTone),
  ]);
  if (account.status === STATUS_PENDING) {
    head.append(badge(account.status, 'yellow'));
  } else if (account.status === STATUS_DISABLED) {
    head.append(badge(account.status, 'pink'));
  } else {
    head.append(badge(account.status, 'mint'));
  }
  if (account.mustChange) {
    head.append(badge('待改密碼', 'yellow'));
  }

  const error = el('p', { className: 'form-error', 'aria-live': 'polite' });
  const result = el('div', { className: 'temp-password', hidden: true });
  const actions = el('div', { className: 'item-actions' });

  // 按下後呼叫，成功就重讀清單
  const actionButton = (label, action, extraArgs, options) => {
    const target = button(label, options);
    target.addEventListener('click', async () => {
      const reply = await opCall(target, error, action, [token, account.id].concat(extraArgs));
      if (reply.ok) {
        reload();
      }
    });
    return target;
  };

  if (account.status === STATUS_ACTIVE) {
    actions.append(actionButton('停用', 'setAccountStatus', [STATUS_DISABLED], { icon: 'circle-pause' }));
  } else {
    actions.append(actionButton('啟用', 'setAccountStatus', [STATUS_ACTIVE], { look: 'primary', icon: 'circle-check' }));
  }
  if (account.role === ROLE_ADMIN) {
    actions.append(actionButton('改成操作者', 'setAccountRole', [ROLE_OPERATOR], { icon: 'user-cog' }));
  } else {
    actions.append(actionButton('改成 admin', 'setAccountRole', [ROLE_ADMIN], { icon: 'user-cog' }));
  }

  const reset = button('重設密碼', { icon: 'key-round' });
  reset.addEventListener('click', async () => {
    const reply = await opCall(reset, error, 'resetPassword', [token, account.id]);
    if (!reply.ok) {
      return;
    }
    result.replaceChildren(
      el('p', {}, [icon('key-round'), '「' + account.id + '」的臨時密碼（只顯示這一次，請轉交給對方；對方登入後要先改密碼）：']),
      el('p', { className: 'secret', text: reply.data.tempPassword }),
    );
    result.hidden = false;
  });
  actions.append(reset);

  if (account.avatar !== '') {
    actions.append(actionButton('移除大頭貼', 'removeAvatar', [], { icon: 'x' }));
  }

  const remove = button('刪除', { look: 'outline-danger', icon: 'trash-2' });
  remove.addEventListener('click', () => actions.replaceWith(deleteConfirm(token, account.id, actions, error, reload)));
  actions.append(remove);

  return el('div', { className: 'account-item' }, [head, actions, error, result]);
}

/**
 * 刪除帳號的確認列：點名要刪的帳號，按「刪除」才真的刪。
 *
 * @param {string} token admin 的 token
 * @param {string} id 要刪的帳號，例：'amy'
 * @param {HTMLElement} actions 原本的操作按鈕列，取消時換回來
 * @param {HTMLElement} error 這一列的錯誤區塊
 * @param {function(): void} reload 刪除後重讀清單
 * @return {HTMLElement} <div class="item-actions confirm">
 */
function deleteConfirm(token, id, actions, error, reload) {
  const yes = button('刪除「' + id + '」', { look: 'danger', icon: 'trash-2' });
  const no = button('取消');
  const box = el('div', { className: 'item-actions confirm' }, [
    el('p', { className: 'confirm-text' }, [icon('triangle-alert'), '確定要刪除帳號「' + id + '」？刪除後對方無法再登入。']),
    yes,
    no,
  ]);
  yes.addEventListener('click', async () => {
    const reply = await opCall(yes, error, 'deleteAccount', [token, id]);
    if (reply.ok) {
      reload();
    }
  });
  no.addEventListener('click', () => {
    error.textContent = '';
    box.replaceWith(actions);
  });
  return box;
}


// ----- 更換大頭貼（account-avatar spec、design D3、D4、D8） -----

/** 原檔大小上限（bytes）：20MB，超過就不解碼（design D3）。 */
const AVATAR_FILE_MAX_BYTES = 20 * 1024 * 1024;

/** 存下來的大頭貼邊長（像素）。 */
const AVATAR_SIZE = 256;

/** 輸出 JPEG 依序試的品質，直到 data URL 不超過 AVATAR_MAX_CHARS（design D3）。 */
const AVATAR_QUALITIES = [0.85, 0.75, 0.65, 0.5];

/** 逐次縮一半的門檻（像素）：中間 canvas 縮到比這個小，才做最後一次縮成 256×256。 */
const AVATAR_HALVE_FROM = 512;

/** 第一張中間 canvas 的邊長上限（像素）：iPhone 的 canvas 面積上限約 1,670 萬像素，原圖裁切範圍再大也先畫成這麼大。 */
const AVATAR_WORK_MAX = 2048;

/** 裁切區（正方形 canvas）的邊長，CSS 像素。 */
const CROP_SIDE = 288;

/** 最多放大到「剛好蓋滿」的幾倍。 */
const CROP_ZOOM_MAX = 4;

/** 縮放滑桿的刻度數：0 是剛好蓋滿，CROP_SLIDER_STEPS 是最大。 */
const CROP_SLIDER_STEPS = 1000;

/**
 * 裁切的縮放範圍：下限是圖片短邊剛好蓋滿參考框，上限是下限的 CROP_ZOOM_MAX 倍。
 *
 * @param {number} width 圖片寬（原圖像素），例：4000
 * @param {number} height 圖片高（原圖像素），例：3000
 * @param {number} side 參考框邊長（CSS 像素），例：288
 * @return {{min: number, max: number}} 每個原圖像素在畫面上佔幾個 CSS 像素，例：{min: 0.096, max: 0.384}
 */
function cropZoomRange(width, height, side) {
  const min = side / Math.min(width, height);
  return { min: min, max: min * CROP_ZOOM_MAX };
}

/**
 * 把縮放值與位置限制在「圖片一定蓋滿參考框」的範圍內（design D4）；拖曳、雙指、滾輪、滑桿都經過這裡。
 *
 * @param {number} width 圖片寬（原圖像素），例：4000
 * @param {number} height 圖片高（原圖像素），例：3000
 * @param {number} side 參考框邊長（CSS 像素），例：288
 * @param {number} scale 想要的縮放值（每個原圖像素佔幾個 CSS 像素），例：0.05
 * @param {number} x 圖片左上角相對參考框左上角的水平位置（CSS 像素），例：1000
 * @param {number} y 圖片左上角的垂直位置，例：-20
 * @return {{scale: number, x: number, y: number}} 限制後的值，例：4000×3000、框 288、x 1000 → {scale: 0.096, x: 0, y: 0}
 * ⚠ 位置只能是 0 或負的（往右拖到底時圖片左緣貼著框的左緣），也不能讓右緣、下緣退進框裡
 */
function clampCrop(width, height, side, scale, x, y) {
  const range = cropZoomRange(width, height, side);
  const limited = Math.min(range.max, Math.max(range.min, scale));
  const shownWidth = width * limited;
  const shownHeight = height * limited;
  const clampedX = Math.min(0, Math.max(side - shownWidth, x));
  const clampedY = Math.min(0, Math.max(side - shownHeight, y));
  return { scale: limited, x: clampedX, y: clampedY };
}

/**
 * 讀圖片檔：FileReader 讀成 data URL 再交給 <img> 解碼（CSP 擋 blob:，不用 createObjectURL，design D3）。
 *
 * @param {File} file 使用者選的檔案，例：IMG_0001.HEIC
 * @return {Promise<HTMLImageElement|null>} 解碼好的圖片；不是圖片或瀏覽器讀不出來時回 null
 */
function decodeImageFile(file) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.addEventListener('error', () => resolve(null));
    reader.addEventListener('load', () => {
      const image = new Image();
      image.addEventListener('load', () => {
        const hasSize = image.naturalWidth > 0 && image.naturalHeight > 0;
        resolve(hasSize ? image : null);
      });
      image.addEventListener('error', () => resolve(null));
      image.src = String(reader.result);
    });
    reader.readAsDataURL(file);
  });
}

/**
 * 建一張正方形 canvas。
 *
 * @param {number} size 邊長（像素），例：256
 * @return {HTMLCanvasElement} canvas
 */
function squareCanvas(size) {
  return el('canvas', { width: size, height: size });
}

/**
 * 把 canvas 縮成一半大小（高品質縮放）。
 *
 * @param {HTMLCanvasElement} source 要縮的 canvas，例：1024×1024
 * @return {HTMLCanvasElement} 新的 canvas，例：512×512
 */
function halveCanvas(source) {
  const half = squareCanvas(Math.round(source.width / 2));
  const ctx = half.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, half.width, half.height);
  return half;
}

/**
 * 把裁切範圍輸出成 256×256 JPEG data URL：先畫到中間 canvas，每次縮一半到小於 512，最後縮成 256（design D3）。
 *
 * @param {HTMLImageElement} image 解碼好的原圖
 * @param {{scale: number, x: number, y: number}} crop clampCrop 的結果，例：{scale: 0.096, x: -48, y: 0}
 * @param {number} side 參考框邊長（CSS 像素），例：288
 * @return {string|null} 'data:image/jpeg;base64,…'，不超過 AVATAR_MAX_CHARS；品質降到 0.5 還太長時回 null
 * ⚠ 先填白底：PNG 的透明部分轉成 JPEG 會變黑
 */
function avatarDataUrl(image, crop, side) {
  // 原圖上的裁切範圍（原圖像素）
  const srcX = -crop.x / crop.scale;
  const srcY = -crop.y / crop.scale;
  const srcSide = side / crop.scale;
  // 第一張中間 canvas：比 256 小的圖照樣放大到 256；很大的圖先畫成 AVATAR_WORK_MAX
  const firstSize = Math.max(AVATAR_SIZE, Math.min(AVATAR_WORK_MAX, Math.round(srcSide)));
  let work = squareCanvas(firstSize);
  const workCtx = work.getContext('2d');
  workCtx.fillStyle = '#ffffff';
  workCtx.fillRect(0, 0, firstSize, firstSize);
  workCtx.imageSmoothingQuality = 'high';
  workCtx.drawImage(image, srcX, srcY, srcSide, srcSide, 0, 0, firstSize, firstSize);
  while (work.width >= AVATAR_HALVE_FROM) {
    work = halveCanvas(work);
  }
  const out = squareCanvas(AVATAR_SIZE);
  const outCtx = out.getContext('2d');
  outCtx.imageSmoothingQuality = 'high';
  outCtx.drawImage(work, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
  for (const quality of AVATAR_QUALITIES) {
    const url = out.toDataURL('image/jpeg', quality);
    if (url.length <= AVATAR_MAX_CHARS) {
      return url;
    }
  }
  return null;
}

/**
 * 大頭貼存好或移除好、但回應晚到時，把載入過的帳號資料換成新的大頭貼（design D11 的 F7）；不重畫。
 *
 * @param {string} id 送出時的帳號，例：'victor'
 * @param {string} avatar 新的大頭貼 data URL，例：'data:image/jpeg;base64,/9j/4AAQ…'；移除時是 ''
 * @return {void}
 * ⚠ opMe 已經清掉或換成別的帳號（例如登出再登入）時不動
 */
function refreshMeAvatar(id, avatar) {
  const sameAccount = opMe !== null && opMe.id === id;
  if (sameAccount) {
    opMe = Object.assign({}, opMe, { avatar: avatar });
  }
}

/**
 * 更換大頭貼畫面（design D8）：先顯示目前的頭像與「選擇圖片」「移除大頭貼」，選好圖片後同一個畫面換成裁切區。
 *
 * @param {string} token 登入時拿到的 token
 * @return {HTMLElement} 畫面
 * ⚠ 自己的帳號用賽程清單載入過的 opMe；直接打開網址（還沒載入過）時才另外讀一次
 */
function avatarScreen(token) {
  const box = el('div', { className: 'avatar-box' });
  const frame = backScreen([box], []);
  if (opMe !== null) {
    box.replaceChildren(avatarPickStage(token, box, opMe));
    return frame;
  }
  loadBlock(box, {
    action: 'listEvents',
    args: [token],
    what: '大頭貼',
    skeleton: el('div', { className: 'avatar-current' }, [el('span', { className: 'avatar avatar-big avatar-pending', 'aria-hidden': 'true' })]),
    render: (data) => {
      // 頁首左格也是頭像鈕（design D14）：一起換成真的頭像
      setHeadAvatar(data.me);
      box.replaceChildren(avatarPickStage(token, box, data.me));
    },
  });
  return frame;
}

/**
 * 更換大頭貼的第一段：大尺寸的目前頭像、「選擇圖片」、有大頭貼時的「移除大頭貼」。
 *
 * @param {string} token 登入時拿到的 token
 * @param {HTMLElement} box 畫面內容的容器，換到裁切區時整個換掉
 * @param {{id: string, role: string, avatar: string}} me 自己的帳號，例：{id: 'victor', role: 'admin', avatar: ''}
 * @return {HTMLElement} 這一段的內容
 * ⚠ 超過 20MB 或讀不出來的檔案在這一段就擋下、不開裁切區（account-avatar spec 的 File limits）
 */
function avatarPickStage(token, box, me) {
  const error = el('p', { id: 'avatar-error', className: 'form-error', 'aria-live': 'polite' });
  const input = el('input', { id: 'avatar-file', type: 'file', accept: 'image/*', hidden: true });
  const pick = button('選擇圖片', { look: 'primary', icon: 'image', wide: true });
  pick.addEventListener('click', () => input.click());
  input.addEventListener('change', async () => {
    const file = input.files[0];
    // 清掉選過的檔案：同一個檔案再選一次也要觸發 change
    input.value = '';
    if (file === undefined) {
      return;
    }
    error.textContent = '';
    if (file.size > AVATAR_FILE_MAX_BYTES) {
      error.textContent = '檔案超過 20MB，請選 20MB 以內的圖片';
      return;
    }
    const seq = opRenderSeq;
    pick.disabled = true;
    const image = await decodeImageFile(file);
    if (seq !== opRenderSeq) {
      return;
    }
    pick.disabled = false;
    if (image === null) {
      error.textContent = '讀不出這個檔案，請改選 JPEG 或 PNG';
      return;
    }
    box.replaceChildren(avatarCropStage(token, box, me, image));
  });
  const parts = [
    el('div', { className: 'avatar-current' }, [avatarNode(me.id, me.avatar, 'avatar-big')]),
    pick,
    input,
  ];
  if (me.avatar !== '') {
    const remove = button('移除大頭貼', { icon: 'x', wide: true });
    remove.addEventListener('click', async () => {
      // 送出時的 opRenderSeq
      const screenSeq = opRenderSeq;
      const result = await opCall(remove, error, 'removeAvatar', [token, me.id]);
      // 等回應時換了畫面：畫面不動、不顯示提示（N4）；移除成功的話記下現在沒有大頭貼（design D11 的 F7）
      if (screenSeq !== opRenderSeq) {
        if (result.ok) {
          refreshMeAvatar(me.id, '');
        }
        return;
      }
      if (!result.ok) {
        return;
      }
      opNotice = { text: '大頭貼已移除', isError: false };
      opGo({}, true);
    });
    parts.push(remove);
  }
  parts.push(el('p', { className: 'hint', text: '圖片上限 20MB；存檔時裁成 256×256，只有你的頁首和 admin 的帳號管理看得到。' }));
  parts.push(error);
  return noteCard(parts);
}

/**
 * 更換大頭貼的第二段：裁切區（拖曳移動，雙指、滾輪、滑桿縮放）＋「取消」「儲存」（design D4）。
 *
 * @param {string} token 登入時拿到的 token
 * @param {HTMLElement} box 畫面內容的容器，按「取消」時換回第一段
 * @param {{id: string, role: string, avatar: string}} me 自己的帳號
 * @param {HTMLImageElement} image 解碼好的原圖
 * @return {HTMLElement} 這一段的內容
 * ⚠ 三種縮放都改同一個 crop，而且一律經過 clampCrop；按「儲存」才上傳，「取消」什麼都不改
 */
function avatarCropStage(token, box, me, image) {
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  const range = cropZoomRange(width, height, CROP_SIDE);
  // 一開始：剛好蓋滿、置中
  let crop = clampCrop(width, height, CROP_SIDE, range.min, (CROP_SIDE - width * range.min) / 2, (CROP_SIDE - height * range.min) / 2);
  const ratio = window.devicePixelRatio || 1;
  const canvas = el('canvas', {
    id: 'avatar-crop-canvas', className: 'crop-canvas', width: Math.round(CROP_SIDE * ratio), height: Math.round(CROP_SIDE * ratio),
    'aria-label': '裁切範圍：拖曳移動，雙指或滾輪縮放', role: 'img',
  });
  const ctx = canvas.getContext('2d');
  const slider = el('input', {
    id: 'avatar-zoom', className: 'form-range', type: 'range', min: 0, max: CROP_SLIDER_STEPS, step: 1, value: 0,
  });

  // 畫出目前的裁切結果，滑桿跟著同步
  const draw = () => {
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, CROP_SIDE, CROP_SIDE);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, crop.x, crop.y, width * crop.scale, height * crop.scale);
    const position = (crop.scale - range.min) / (range.max - range.min);
    slider.value = String(Math.round(position * CROP_SLIDER_STEPS));
  };
  // 改位置或縮放：一律經過 clampCrop
  const apply = (scale, x, y) => {
    crop = clampCrop(width, height, CROP_SIDE, scale, x, y);
    draw();
  };
  // 以裁切區上的 (cx, cy) 為中心縮放：那一點底下的圖片位置不動
  const zoomAt = (scale, cx, cy) => {
    const limited = Math.min(range.max, Math.max(range.min, scale));
    const imageX = (cx - crop.x) / crop.scale;
    const imageY = (cy - crop.y) / crop.scale;
    apply(limited, cx - imageX * limited, cy - imageY * limited);
  };
  // 螢幕座標換成裁切區的 CSS 像素（canvas 被縮小顯示時要換算）
  const toLocal = (clientX, clientY) => {
    const rect = canvas.getBoundingClientRect();
    const k = CROP_SIDE / rect.width;
    return { x: (clientX - rect.left) * k, y: (clientY - rect.top) * k, k: k };
  };

  // 按在裁切區上的手指或滑鼠：pointerId → 最後的螢幕座標
  const pointers = new Map();
  // 雙指縮放開始時的兩指距離與縮放值；不是雙指時是 null
  let pinch = null;
  const startPinch = () => {
    const [a, b] = Array.from(pointers.values());
    pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), scale: crop.scale };
  };
  canvas.addEventListener('pointerdown', (event) => {
    canvas.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 2) {
      startPinch();
    }
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!pointers.has(event.pointerId)) {
      return;
    }
    const prev = pointers.get(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 1) {
      const k = toLocal(event.clientX, event.clientY).k;
      apply(crop.scale, crop.x + (event.clientX - prev.x) * k, crop.y + (event.clientY - prev.y) * k);
      return;
    }
    const isPinch = pointers.size === 2 && pinch !== null && pinch.dist > 0;
    if (isPinch) {
      const [a, b] = Array.from(pointers.values());
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = toLocal((a.x + b.x) / 2, (a.y + b.y) / 2);
      zoomAt(pinch.scale * dist / pinch.dist, mid.x, mid.y);
    }
  });
  // 放開一指：剩兩指以上時重新記雙指的起點，剩一指時接著拖曳
  const release = (event) => {
    pointers.delete(event.pointerId);
    pinch = null;
    if (pointers.size === 2) {
      startPinch();
    }
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  // passive: false 才擋得住滾輪捲動整頁
  canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    const at = toLocal(event.clientX, event.clientY);
    zoomAt(crop.scale * Math.exp(-event.deltaY * 0.002), at.x, at.y);
  }, { passive: false });
  slider.addEventListener('input', () => {
    const position = Number(slider.value) / CROP_SLIDER_STEPS;
    zoomAt(range.min + (range.max - range.min) * position, CROP_SIDE / 2, CROP_SIDE / 2);
  });

  const error = el('p', { id: 'avatar-error', className: 'form-error', 'aria-live': 'polite' });
  const cancel = button('取消', { icon: 'x' });
  cancel.addEventListener('click', () => box.replaceChildren(avatarPickStage(token, box, me)));
  const save = button('儲存', { look: 'primary', icon: 'check' });
  save.addEventListener('click', async () => {
    error.textContent = '';
    const dataUrl = avatarDataUrl(image, crop, CROP_SIDE);
    if (dataUrl === null) {
      error.textContent = '這張圖壓縮後還是太大，請換一張圖片';
      return;
    }
    // 送出時的 opRenderSeq
    const screenSeq = opRenderSeq;
    const result = await opCall(save, error, 'setAvatar', [token, dataUrl]);
    // 等回應時換了畫面：畫面不動、不顯示提示（N4）；儲存成功的話記下新的大頭貼（design D11 的 F7）
    if (screenSeq !== opRenderSeq) {
      if (result.ok) {
        refreshMeAvatar(me.id, dataUrl);
      }
      return;
    }
    if (!result.ok) {
      return;
    }
    opNotice = { text: '大頭貼已更新', isError: false };
    opGo({}, true);
  });
  draw();
  return noteCard([
    el('div', { className: 'crop-stage' }, [canvas, el('span', { className: 'crop-ring', 'aria-hidden': 'true' })]),
    el('p', { className: 'hint crop-hint', text: '拖曳移動圖片，用雙指、滑鼠滾輪或下面的滑桿縮放；圓圈裡就是存下來的範圍。' }),
    field('縮放', slider),
    el('div', { className: 'btn-row' }, [cancel, save]),
    error,
  ]);
}

// ===== 9. 裁判頁 =====

/** 裁判頁自動更新的間隔（毫秒）：15 秒（result-entry spec）。 */
const REF_POLL_MS = 15000;

/** 裁判頁失效的原因：網址少了賽程名稱或通行碼（另外兩種是 POLL_DENIED、POLL_MISSING）。 */
const REF_GONE_INCOMPLETE = 'incomplete';

/**
 * 頁面啟動時畫裁判頁：標題列底下放賽程名稱；網址不完整時直接顯示失效，不呼叫伺服器。
 *
 * @return {void}
 */
function startRef() {
  const params = refParams(location.search);
  const line = document.getElementById('ref-head-event');
  if (params.name !== '') {
    line.textContent = params.name;
    line.hidden = false;
  }
  const body = document.getElementById('ref-body');
  const incomplete = params.name === '' || params.code === '';
  if (incomplete) {
    body.replaceChildren(refGone(REF_GONE_INCOMPLETE, params.name));
    return;
  }
  body.replaceChildren(refScreen(params.name, params.code));
}

/**
 * 從網址取出裁判頁要的賽程名稱與通行碼。
 *
 * @param {string} search 網址的查詢字串，例：'?v=ref&e=2026%20%E6%98%A5%E5%AD%A3%E8%B3%BD&c=9f86d081884c4d659a2feaa0c55ad015'
 * @return {{name: string, code: string}} 前後空白去掉，例：{name: '2026 春季賽', code: '9f86d081884c4d659a2feaa0c55ad015'}；缺少的參數是 ''
 */
function refParams(search) {
  const params = new URLSearchParams(search);
  const text = (key) => {
    const value = params.get(key);
    if (value === null) {
      return '';
    }
    return value.trim();
  };
  return { name: text('e'), code: text('c') };
}

/**
 * 裁判連結失效時的整個畫面：說明為什麼、要找誰（result-entry spec 的「裁判連結已失效」）。
 *
 * @param {string} reason POLL_DENIED、POLL_MISSING 或 REF_GONE_INCOMPLETE，例：'denied'
 * @param {string} name 網址裡的賽程名稱，例：'2026 春季賽'；沒有時是 ''
 * @return {HTMLElement} <section class="empty ref-gone" role="alert">
 * ⚠ 名稱來自網址，一律走 textContent
 */
function refGone(reason, name) {
  let detail = '主辦單位可能換了新的裁判 QR，這個網址已經不能登記結果。請向主辦單位要新的裁判 QR，重新掃一次。';
  if (reason === POLL_MISSING) {
    detail = '找不到賽程「' + name + '」，可能已經刪除。請向主辦單位確認。';
  }
  if (reason === REF_GONE_INCOMPLETE) {
    detail = '網址少了賽程名稱或通行碼，可能沒有掃完整。請重新掃一次裁判 QR。';
  }
  return el('section', { className: 'empty ref-gone', role: 'alert', 'aria-labelledby': 'ref-gone-title' }, [
    el('div', { className: 'empty-icon' }, [icon('circle-alert')]),
    el('h2', { id: 'ref-gone-title', className: 'empty-title', text: '裁判連結已失效' }),
    el('p', { className: 'hint', text: detail }),
  ]);
}

/**
 * 一台在這一輪的狀況：正在打的那一場、後面排隊的、已經有結果的（result-entry spec）。
 *
 * @param {{matches: Array<object>}} table roundView 的一台，例：{no: 1, name: '1 號台', matches: [{no: 1, winner: 1, …}, {no: 3, winner: null, …}, {no: 5, winner: null, …}]}
 * @return {{now: (object|null), queue: Array<object>, done: Array<object>}} 都照場次排，例：{now: 第 3 場, queue: [第 5 場], done: [第 1 場]}；
 *   整台都有結果時 now 是 null
 */
function tableQueue(table) {
  const sorted = table.matches.slice().sort((x, y) => x.no - y.no);
  const pending = sorted.filter((m) => m.winner === null);
  const done = sorted.filter((m) => m.winner !== null);
  let now = null;
  if (pending.length > 0) {
    now = pending[0];
  }
  return { now: now, queue: pending.slice(1), done: done };
}

/**
 * 讀出這支手機上次在這個賽程選的台。
 *
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @return {number|null} 台號，例：2；沒選過、選的是別的賽程、或存的值壞掉時回 null
 */
function storedRefTable(name) {
  const raw = storageGet('refTable');
  if (raw === null) {
    return null;
  }
  let saved = null;
  try {
    saved = JSON.parse(raw);
  } catch (err) {
    return null;
  }
  const isObject = saved !== null && typeof saved === 'object';
  if (!isObject) {
    return null;
  }
  const sameEvent = saved.e === name && Number.isInteger(saved.t);
  if (!sameEvent) {
    return null;
  }
  return saved.t;
}

/**
 * 裁判頁（網址 ?v=ref&e=賽程&c=通行碼）：選對戰台、看這一台正在打與排隊的場次、完整對戰表，每 15 秒自動更新。
 *
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @param {string} code 裁判通行碼，例：'9f86d081884c4d659a2feaa0c55ad015'
 * @return {HTMLElement} 畫面
 * ⚠ 通行碼不對或賽程不見時整個畫面換成 refGone 並停止自動更新；分頁藏起來時暫停、回到前景立刻更新
 */
function refScreen(name, code) {
  // 圖示直接寫 icon('名稱')：run-checks.mjs 靠這個寫法找出用到哪些圖示
  const tabs = tabBar('ref-tab', [
    { key: 'register', label: '登記', picture: icon('pencil') },
    { key: 'bracket', label: '對戰表', picture: icon('trophy') },
  ], 'ref-head-title');
  // 導覽切分頁用的分頁列與頁首的「?」說明鈕（design D10）；瀏覽器不支援導覽時 help 是 null
  const tourCtx = { select: tabs.select, tabPrefix: 'ref-tab' };
  const help = mountTourHelp('view-ref', 'ref-help', 'ref', tourCtx);
  setTourScreen('ref', tourCtx);
  // 「登記」分頁的內容（表單在這裡，表單正在用時自動更新不重畫它）
  const box = el('div', { className: 'ref-content' });
  // 「對戰表」分頁的內容（拿到新資料就重畫）
  const bracketBox = el('div', { className: 'ref-bracket-content' });
  // 第一次讀取時的灰塊與失敗訊息，放在分頁外面：不管停在哪一頁都看得到
  const loadBox = el('div', { className: 'ref-load' });
  tabs.panels.register.append(box);
  tabs.panels.bracket.append(bracketBox);
  const refresh = button('重新整理', { icon: 'rotate-cw', disabled: true });
  const refreshError = el('p', { className: 'form-error app-bar-error', 'aria-live': 'polite' });
  const stamp = headStamp('ref-head-stamp', 'ref-updated', '每 15 秒自動更新');
  const frame = el('div', { className: 'screen has-app-bar has-tabs has-tabs-2 ref-screen' }, [
    tabs.node,
    tabs.panels.register,
    tabs.panels.bracket,
    loadBox,
    el('div', { className: 'toolbar app-bar-actions' }, [refresh]),
    refreshError,
  ]);

  // 畫面上資料的版本號，輪詢時帶給伺服器比對；第一次讀之前是 null
  let rev = null;
  // 最後一次拿到的快照（伺服器已拿掉電話與通行碼）
  let snap = null;
  // 畫面的選擇與表單狀態：選中的台號（還沒選是 null）、選台按鈕是不是按「換台」展開了、完整對戰表的看法、
  // 正在修改哪一場（場次，沒有是 null）、表單有沒有填過東西、登記成功的提示（沒有是 ''）、還沒選台與比賽結束時的說明
  const ui = {
    tableNo: storedRefTable(name), picking: false, view: storageGet('boardView'), editing: null, dirty: false, notice: '',
    pickHint: '先選你負責的對戰台，這支手機會記住。', endNote: '比賽結束，最終排名在「對戰表」。',
  };
  if (ui.view !== BOARD_VIEW_TREE) {
    ui.view = BOARD_VIEW_LIST;
  }
  // 下一次自動更新的計時器
  let timer = null;
  // 自動更新的請求還沒回來
  let polling = false;
  // 連結失效後就不再更新
  let stopped = false;
  // 畫面上的資料是幾點確認過的（毫秒）
  let updatedAt = 0;
  // 收到新資料，但表單正在用，還沒畫上去
  let held = false;
  // 第一次讀到資料、已經判斷過要不要自動跳導覽（design D18 C2）
  let tourChecked = false;

  const showStamp = () => {
    let text = '每 15 秒自動更新，最後更新 ' + clockText(updatedAt);
    if (held) {
      text = '有新資料，送出或取消之後才會更新畫面（最後確認 ' + clockText(updatedAt) + '）';
    }
    stamp.textContent = text;
  };
  // 重畫「登記」分頁
  const draw = () => {
    held = false;
    box.replaceChildren(refRegister(snap, ui));
    showStamp();
  };
  // 重畫「對戰表」分頁；它沒有表單，拿到新資料就畫
  const drawBracket = () => {
    bracketBox.replaceChildren(refBracketPanel(snap, ui));
  };
  // 表單正在用：填過東西、開著「修改」、或游標停在表單裡；這時先不重畫，免得清掉裁判填到一半的內容
  const formBusy = () => {
    const active = document.activeElement;
    const focused = active !== null && active.closest('.ref-form') !== null;
    return ui.dirty || ui.editing !== null || focused;
  };
  // 放掉表單：關掉「修改」、忘記填過東西
  const dropForm = () => {
    ui.editing = null;
    ui.dirty = false;
  };
  ui.onTable = (tableNo) => {
    ui.tableNo = tableNo;
    ui.picking = false;
    ui.notice = '';
    dropForm();
    storageSet('refTable', JSON.stringify({ e: name, t: tableNo }));
    draw();
    // 換台後整塊重畫，焦點移到這一台的標題，讀螢幕軟體才知道內容換了
    focusById('ref-table-title');
  };
  ui.onEdit = (no) => {
    ui.notice = '';
    dropForm();
    ui.editing = no;
    draw();
    focusById('ref-' + no + '-pick-a');
  };
  ui.onDirty = () => {
    ui.dirty = true;
    ui.notice = '';
  };
  ui.onCancel = (focusId) => {
    dropForm();
    draw();
    focusById(focusId);
  };
  ui.onSubmit = async (submitButton, errorBox, args, noticeText) => {
    const result = await callWithButton(submitButton, errorBox, 'setResult', [name, code].concat(args));
    const failed = stopped || !result.ok;
    if (failed) {
      return;
    }
    dropForm();
    ui.notice = noticeText;
    apply(result.data);
    if (stopped) {
      return;
    }
    // 焦點還在送出鈕上時 apply 不會重畫，這裡一定要畫，表單才會換成下一場
    draw();
    focusById('ref-notice');
  };
  ui.onView = (picked) => {
    ui.view = picked;
    storageSet('boardView', picked);
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(poll, REF_POLL_MS);
  };
  // 處理伺服器的一次回應：失效就整頁換掉並停止；否則收下新資料、表單沒在用才重畫，再排下一次
  const apply = (reply) => {
    const gone = reply.status === POLL_DENIED || reply.status === POLL_MISSING;
    if (gone) {
      stopped = true;
      clearTimeout(timer);
      // 失效畫面沒有導覽：先拿掉「?」再關導覽，焦點才會改給頁名（design D8）
      if (help !== null) {
        help.remove();
      }
      setTourScreen(null, null);
      closeTour(false);
      frame.replaceWith(refGone(reply.status, name));
      return;
    }
    // 比畫面上的還新才收：自動更新與送出同時在跑時，晚回來的舊資料不可以蓋掉新的
    const newer = rev === null || reply.rev > rev;
    if (reply.status === POLL_CHANGED && newer) {
      rev = reply.rev;
      snap = reply.data;
      held = true;
      drawBracket();
    }
    // 第一次讀到了：拿掉灰塊（之後的自動更新不會再放東西進來）
    loadBox.replaceChildren();
    updatedAt = Date.now();
    refresh.disabled = false;
    refreshError.textContent = '';
    if (held && !formBusy()) {
      draw();
    }
    showStamp();
    schedule();
    // 只在第一次讀到資料時判斷；這次沒開始（例：主色選單開著）就等下次進到這一頁，自動更新與重新整理都不跳（design D7、D18 C2）
    if (!tourChecked) {
      tourChecked = true;
      maybeAutoStartTour('ref', tourCtx);
    }
  };
  const poll = async () => {
    timer = null;
    const skip = stopped || polling || document.hidden;
    if (skip) {
      return;
    }
    polling = true;
    const result = await callApi('pollReferee', [name, code, rev]);
    polling = false;
    if (stopped) {
      return;
    }
    if (result.ok) {
      apply(result.data);
      return;
    }
    refreshError.textContent = '自動更新失敗，畫面停在 ' + clockText(updatedAt) + ' 的資料，15 秒後再試：' + result.error;
    schedule();
  };
  const onVisibility = () => {
    if (stopped) {
      document.removeEventListener('visibilitychange', onVisibility);
      return;
    }
    const resume = !document.hidden && snap !== null;
    if (resume) {
      clearTimeout(timer);
      poll();
    }
  };
  document.addEventListener('visibilitychange', onVisibility);

  refresh.addEventListener('click', async () => {
    const result = await callWithButton(refresh, refreshError, 'pollReferee', [name, code, rev]);
    if (stopped) {
      return;
    }
    if (result.ok) {
      // 按重新整理就是要看最新的：放掉填到一半的表單，一定重畫
      dropForm();
      apply(result.data);
      if (!stopped) {
        draw();
      }
    }
  });
  loadBlock(loadBox, {
    action: 'pollReferee',
    args: [name, code, null],
    what: '對戰表',
    skeleton: el('div', { className: 'skeleton skeleton-block', 'aria-hidden': 'true' }),
    render: apply,
  });
  return frame;
}

/**
 * 裁判頁還沒有第 1 輪時的說明；「登記」與「對戰表」兩個分頁都用這一塊。
 *
 * @return {HTMLElement} <div class="empty">
 */
function refNoRound() {
  return el('div', { className: 'empty' }, [
    el('div', { className: 'empty-icon' }, [icon('clock')]),
    el('h2', { className: 'empty-title', text: '還沒有對戰表' }),
    el('p', { className: 'hint', text: '主辦單位產生第 1 輪之後，各台的場次會自動出現在這裡，不用重新掃 QR。' }),
  ]);
}

/**
 * 裁判頁「登記」分頁：最新一輪的選台與這一台的場次；比賽結束後是結束提示與決賽輪的「已有結果」（還能修改）。
 *
 * @param {{ev: Array, pl: Array, rd: Array, mt: Array}} snap 快照
 * @param {object} ui 畫面狀態（refScreen 或賽程頁 eventRegister 的）：tableNo、picking、view、editing、notice、pickHint、endNote 與 onTable、onView、onEdit、onDirty、onSubmit、onCancel
 * @return {HTMLElement} 內容
 */
function refRegister(snap, ui) {
  if (snap.rd.length === 0) {
    return refNoRound();
  }
  // 結束後也留著最新一輪：決賽的結果有錯，主辦單位與裁判都還要能在「已有結果」修改
  return refRound(snap, ui, finalRankingOf(snap) !== null);
}

/**
 * 裁判頁「對戰表」分頁：比賽結束後最上面是最終排名，接著是完整對戰表（列表／樹狀圖）。
 *
 * @param {{ev: Array, pl: Array, rd: Array, mt: Array}} snap 快照
 * @param {{view: string, onView: function(string): void}} ui refScreen 的畫面選擇
 * @return {HTMLElement} 內容
 */
function refBracketPanel(snap, ui) {
  if (snap.rd.length === 0) {
    return refNoRound();
  }
  const parts = [];
  if (finalRankingOf(snap) !== null) {
    parts.push(rankingSection(snap));
  }
  parts.push(refBracket(snap, ui));
  return el('div', {}, parts);
}

/**
 * 最新一輪：標題與有結果幾場、輪空者、選對戰台的大按鈕、選中那一台的場次；比賽結束後換成結束提示與這一輪的「已有結果」。
 *
 * @param {{ev: Array, pl: Array, rd: Array, mt: Array}} snap 快照，rd 至少要有一輪
 * @param {object} ui refScreen 的畫面狀態（refRegister 的 ui）
 * @param {boolean} finished 比賽是不是已經結束（有最終排名），例：false
 * @return {HTMLElement} <section class="ref-round">
 * ⚠ 只有一台時不出現選台按鈕、直接顯示那一台；選過的台在這一輪不存在（台數變少）時要重新選
 * ⚠ 選過台之後選台按鈕收起來，按台名旁的「換台」只切換 hidden、不重畫，填到一半的表單才不會被清掉
 */
function refRound(snap, ui, finished) {
  const latest = snap.rd[snap.rd.length - 1][SNAP_RD.round];
  const view = roundView(snap, latest);
  let title = '第 ' + view.round + ' 輪';
  if (isFinalView(view)) {
    title += '（決賽）';
  }
  const all = viewMatches(view);
  const doneCount = all.filter((m) => m.winner !== null).length;
  // 最上面一塊：輪次與有結果的場數、輪空、選台；登記表的卡片接在它後面
  const summary = el('div', { className: 'block ref-round-summary' }, [el('div', { className: 'ref-round-head' }, [
    el('h2', { id: 'ref-round-title', className: 'screen-title', text: title }),
    el('span', { className: 'num ref-round-note', text: '有結果 ' + doneCount + '／' + all.length + ' 場' }),
  ])]);
  const parts = [summary];
  if (finished) {
    parts.push(...refFinished(view, ui));
    return el('section', { className: 'ref-round', 'aria-labelledby': 'ref-round-title' }, parts);
  }
  if (view.bye !== null) {
    summary.append(el('p', { className: 'hint ref-bye' }, [icon('info'), '輪空：' + playerLabel(view.bye) + '（這一輪不用打，直接進下一輪）']));
  }
  // 每一台與它在這一輪的狀況（tableQueue 的結果）
  const tables = view.tables.map((t) => ({ table: t, lineup: tableQueue(t) }));
  let picked = tables.find((x) => x.table.no === ui.tableNo);
  if (tables.length === 1) {
    picked = tables[0];
  }
  // 台名旁的「換台」；只有一台、或還沒選台時沒有
  let switchButton = null;
  if (tables.length > 1) {
    const picker = refTablePicker(tables, picked, ui.onTable);
    picker.id = 'ref-tables';
    summary.append(picker);
    if (picked !== undefined) {
      picker.hidden = !ui.picking;
      switchButton = button('換台');
      switchButton.id = 'ref-switch';
      switchButton.classList.add('btn-sm', 'ref-switch');
      switchButton.setAttribute('aria-controls', 'ref-tables');
      switchButton.setAttribute('aria-expanded', String(ui.picking));
      switchButton.addEventListener('click', () => {
        ui.picking = !ui.picking;
        picker.hidden = !ui.picking;
        switchButton.setAttribute('aria-expanded', String(ui.picking));
      });
    }
  }
  if (picked === undefined) {
    summary.append(el('p', { className: 'phase-note ref-pick-hint' }, [icon('info'), ui.pickHint]));
  } else {
    const ctx = { round: view.round, roundDone: doneCount === all.length };
    parts.push(refTable(picked.table, picked.lineup, ctx, ui, switchButton));
  }
  return el('section', { className: 'ref-round', 'aria-labelledby': 'ref-round-title' }, parts);
}

/**
 * 比賽結束後「登記」分頁的內容：一行結束提示、登記成功的提示，以及這一輪所有場次的「已有結果」（不分台，每場都能修改）。
 *
 * @param {{round: number, tables: Array}} view 最新一輪（決賽輪）的 roundView 結果
 * @param {object} ui refScreen 的畫面狀態（refRegister 的 ui）
 * @return {Array<HTMLElement>} 依序放進 refRound 的元素
 * ⚠ 不顯示選台：決賽輪只有一兩場，裁判不用先選台也能找到要改的那一場
 */
function refFinished(view, ui) {
  const parts = [el('p', { className: 'notice alert alert-success' }, [icon('trophy'), el('span', { text: ui.endNote })])];
  if (ui.notice !== '') {
    parts.push(refNotice(ui.notice));
  }
  const all = viewMatches(view).slice().sort((x, y) => x.no - y.no);
  const done = el('section', { className: 'ref-done' }, [
    el('h4', { className: 'ref-sub-title', text: '已有結果' }),
    el('p', { className: 'form-text hint ref-done-hint', text: '結果有錯可以按「修改」。' }),
    el('ol', { className: 'round-matches ref-done-list' }, all.map((m) => refDoneItem(m, view.round, ui))),
  ]);
  parts.push(fold('', 'ref-done-final', done, all.length + ' 場', false));
  return parts;
}

/**
 * 登記成功的提示：送出後焦點移到這裡（id 固定是 ref-notice）。
 *
 * @param {string} text 提示文字，例：'已登記第 5 場：#10 趙六 贏，比分 4:2'
 * @return {HTMLElement} <p class="notice" role="status">
 */
function refNotice(text) {
  return el('p', { id: 'ref-notice', className: 'notice alert alert-success', role: 'status', tabIndex: -1 }, [
    icon('circle-check'),
    el('span', { text: text }),
  ]);
}

/**
 * 選對戰台：每台一顆大按鈕，底下一行是還剩幾場；選中的那顆變實心（不用小圓點單選鈕）。
 *
 * @param {Array<{table: object, lineup: object}>} tables 各台與它的 tableQueue 結果，例：[{table: {no: 1, name: '1 號台', matches: […]}, lineup: {now: …, queue: [], done: []}}]
 * @param {({table: object}|undefined)} picked 選中的那一台；還沒選時是 undefined
 * @param {function(number): void} onPick 點了某一台時呼叫，帶台號，例：2
 * @return {HTMLElement} <div class="ref-tables" role="group">
 */
function refTablePicker(tables, picked, onPick) {
  const buttons = tables.map((x) => {
    // 還沒有結果的場數：正在打的那一場加上排隊的
    let left = x.lineup.queue.length;
    if (x.lineup.now !== null) {
      left += 1;
    }
    let leftText = '剩 ' + left + ' 場';
    if (x.table.matches.length === 0) {
      leftText = '沒有場次';
    } else if (left === 0) {
      leftText = '打完了';
    }
    const isPicked = picked !== undefined && picked.table.no === x.table.no;
    const pick = el('button', { className: 'btn ref-table-btn', type: 'button', 'aria-pressed': String(isPicked) }, [
      el('span', { className: 'ref-table-name', text: x.table.name }),
      el('span', { className: 'ref-table-left', text: leftText }),
    ]);
    pick.addEventListener('click', () => onPick(x.table.no));
    return pick;
  });
  return el('div', { className: 'ref-tables', role: 'group', 'aria-label': '選對戰台' }, buttons);
}

/**
 * 選中那一台：台名（旁邊是「換台」）、登記成功的提示、正在打的那一場（直接是登記表單）、下一場，
 * 更後面的收成「還有 N 場排隊」，已有結果的收在最後，每場都能修改。
 *
 * @param {{no: number, name: string, matches: Array<object>}} table roundView 的一台，例：{no: 1, name: '1 號台', matches: […]}
 * @param {{now: (object|null), queue: Array<object>, done: Array<object>}} lineup 這一台的 tableQueue 結果
 * @param {{round: number, roundDone: boolean}} ctx 這一輪的狀況，例：{round: 2, roundDone: false}
 * @param {object} ui refScreen 的畫面狀態（refRegister 的 ui）
 * @param {HTMLButtonElement|null} switchButton 放在台名旁邊的「換台」，例：refRound 建的按鈕；只有一台時 null
 * @return {HTMLElement} <section class="ref-table">
 */
function refTable(table, lineup, ctx, ui, switchButton) {
  const head = [el('h3', { id: 'ref-table-title', className: 'ref-table-title', text: table.name, tabIndex: -1 })];
  if (switchButton !== null) {
    head.push(switchButton);
  }
  const parts = [el('div', { className: 'ref-table-head' }, head)];
  if (ui.notice !== '') {
    parts.push(refNotice(ui.notice));
  }
  if (lineup.now !== null) {
    parts.push(el('section', { className: 'ref-now', 'aria-labelledby': 'ref-now-title' }, [
      el('h4', { id: 'ref-now-title', className: 'ref-sub-title', text: '正在打' }),
      refResultForm(lineup.now, ctx.round, false, ui),
    ]));
  } else {
    let text = '這一台這一輪都打完了，其他台還在打。';
    if (table.matches.length === 0) {
      text = '這一台這一輪沒有場次。';
    } else if (ctx.roundDone) {
      text = '這一輪全部打完了，等主辦單位產生下一輪。';
    }
    parts.push(el('p', { className: 'hint phase-note ref-idle' }, [icon('circle-check'), text]));
  }
  if (lineup.queue.length > 0) {
    parts.push(el('section', { className: 'ref-next', 'aria-labelledby': 'ref-next-title' }, [
      el('h4', { id: 'ref-next-title', className: 'ref-sub-title', text: '下一場' }),
      el('ol', { className: 'round-matches' }, [matchItem(lineup.queue[0])]),
    ]));
  }
  // 下一場之後的場次收起來，點了才展開；開關記在 fold 的狀態表，key 帶台號
  const later = lineup.queue.slice(1);
  if (later.length > 0) {
    const queue = el('section', { className: 'ref-queue' }, [
      el('h4', { className: 'ref-sub-title', text: '還有 ' + later.length + ' 場排隊' }),
      el('ol', { className: 'round-matches' }, later.map((m) => matchItem(m))),
    ]);
    parts.push(fold('', 'ref-queue-' + table.no, queue, '', false));
  }
  if (lineup.done.length > 0) {
    const done = el('section', { className: 'ref-done' }, [
      el('h4', { className: 'ref-sub-title', text: '已有結果' }),
      el('p', { className: 'form-text hint ref-done-hint', text: '下一輪產生之前，結果有錯都可以按「修改」。' }),
      el('ol', { className: 'round-matches ref-done-list' }, lineup.done.map((m) => refDoneItem(m, ctx.round, ui))),
    ]);
    // 開關記在 fold 的狀態表，key 帶台號：換台或自動更新重畫後照舊
    parts.push(fold('', 'ref-done-' + table.no, done, lineup.done.length + ' 場', false));
  }
  return el('section', { className: 'ref-table', 'aria-labelledby': 'ref-table-title' }, parts);
}

/**
 * 「已有結果」的一場：一張小卡片，上面一行是場次與「修改」、下面兩位左右並排；正在修改時卡片裡換成登記表單。
 *
 * @param {object} match roundView 的一場，例：{no: 3, third: false, a: {seq: 5, tag: 5, name: '陳小美'}, b: {…}, winner: 5, scoreA: 4, scoreB: 2}
 * @param {number} round 這一場的輪次，例：2
 * @param {object} ui refScreen 的畫面狀態（refRegister 的 ui）
 * @return {HTMLElement} <li>
 */
function refDoneItem(match, round, ui) {
  if (ui.editing === match.no) {
    return el('li', { className: 'ref-edit-item' }, [refResultForm(match, round, true, ui)]);
  }
  const item = matchItem(match);
  const edit = button('修改');
  edit.id = 'ref-edit-' + match.no;
  edit.classList.add('btn-sm', 'ref-edit-btn');
  edit.setAttribute('aria-label', '修改第 ' + match.no + ' 場的結果');
  edit.addEventListener('click', () => ui.onEdit(match.no));
  // ref-done-card 把對戰表的一場排成小卡片：「修改」放在場次那一行的右邊
  item.classList.add('ref-done-card');
  item.append(edit);
  return item;
}

/**
 * 登記一場結果的表單：兩位各一顆大按鈕點勝者，旁邊是選填的比分框，底下送出（result-entry spec）。
 *
 * @param {object} match roundView 的一場，例：{no: 5, third: false, a: {seq: 9, tag: 9, name: '王五'}, b: {seq: 10, tag: 10, name: '趙六'}, winner: null, scoreA: null, scoreB: null}
 * @param {number} round 這一場的輪次，例：2
 * @param {boolean} editing 是不是修改已登記的結果：帶入原本的勝者與比分、按鈕是「儲存修改」與「取消」，例：false
 * @param {object} ui refScreen 的畫面狀態（refRegister 的 ui）
 * @return {HTMLFormElement} <form class="ref-form">
 * ⚠ 填的內容只在畫面上：表單填過之後自動更新不會重畫（refScreen 的 formBusy），所以不用另外存
 */
function refResultForm(match, round, editing, ui) {
  const prefix = 'ref-' + match.no;
  // 目前點選的勝者序號；還沒點是 null
  let winner = match.winner;
  const error = el('p', { className: 'form-error', 'aria-live': 'polite' });
  let clearLabel = '清除';
  let submitLabel = '送出結果';
  if (editing) {
    clearLabel = '取消';
    submitLabel = '儲存修改';
  }
  // 新的一場一開始沒東西可清，填了才出現「清除」；修改時「取消」一直都在
  const clear = button(clearLabel, { hidden: !editing });
  const submit = button(submitLabel, { look: 'primary', icon: 'check', submit: true });
  const touched = () => {
    error.textContent = '';
    clear.hidden = false;
    ui.onDirty();
  };
  const picks = [];
  const pickButton = (side, person) => {
    const pick = el('button', {
      id: prefix + '-pick-' + side, className: 'btn ref-pick', type: 'button', 'aria-pressed': String(winner === person.seq),
    }, [el('span', { className: 'ref-pick-name', text: playerLabel(person) }), badge('WIN', 'mint')]);
    pick.addEventListener('click', () => {
      winner = person.seq;
      for (const other of picks) {
        other.setAttribute('aria-pressed', String(other === pick));
      }
      touched();
    });
    picks.push(pick);
    return pick;
  };
  const scoreInput = (side, person, score) => {
    let value = '';
    if (score !== null) {
      value = String(score);
    }
    const input = el('input', {
      id: prefix + '-score-' + side, className: 'form-control ref-score', type: 'text', inputMode: 'numeric', autocomplete: 'off', value: value,
    });
    input.setAttribute('aria-label', playerLabel(person) + ' 的比分（選填）');
    input.addEventListener('input', touched);
    return input;
  };
  const scoreA = scoreInput('a', match.a, match.scoreA);
  const scoreB = scoreInput('b', match.b, match.scoreB);

  const meta = [el('span', { text: '第 ' + match.no + ' 場' })];
  if (match.third) {
    meta.push(el('span', { className: 'round-match-third', text: '季軍戰' }));
  }
  const form = el('form', { className: 'ref-form', 'aria-label': '登記第 ' + match.no + ' 場的結果' }, [
    el('p', { className: 'ref-form-meta' }, meta),
    el('p', { className: 'form-text hint ref-form-hint', text: '點贏的那一位。比分可以不填，要填就兩邊都填。' }),
    el('div', { className: 'ref-pick-rows' }, [
      el('div', { className: 'ref-pick-row' }, [pickButton('a', match.a), scoreA]),
      el('div', { className: 'ref-pick-row' }, [pickButton('b', match.b), scoreB]),
    ]),
    el('div', { className: 'btn-row ref-form-actions' }, [submit, clear]),
    error,
  ]);
  form.noValidate = true;
  clear.addEventListener('click', () => {
    let focusId = prefix + '-pick-a';
    if (editing) {
      focusId = 'ref-edit-' + match.no;
    }
    ui.onCancel(focusId);
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (winner === null) {
      error.textContent = '先點贏的那一位';
      return;
    }
    const notice = resultNotice(match, winner, scoreA.value, scoreB.value, editing);
    // 最後兩個是畫面上這一場的 A、B 序號：撤銷重排後同一場換了人，伺服器會拒收（N1）
    const args = [round, match.no, winner, scoreA.value, scoreB.value, match.a.seq, match.b.seq];
    ui.onSubmit(submit, error, args, notice);
  });
  return form;
}

/**
 * 登記成功後給裁判看的一句話：哪一場、誰贏、比分（贏的那邊寫前面）。
 *
 * @param {object} match roundView 的一場，例：{no: 5, a: {seq: 9, tag: 9, name: '王五'}, b: {seq: 10, tag: 10, name: '趙六'}}
 * @param {number} winner 勝者序號，例：10
 * @param {string} rawA A 方比分框的值，例：'2'；沒填是 ''
 * @param {string} rawB B 方比分框的值，例：'4'
 * @param {boolean} editing 是不是修改已登記的結果，例：false
 * @return {string} 例：'已登記第 5 場：#10 趙六 贏，比分 4:2'；沒填比分時沒有後半句
 */
function resultNotice(match, winner, rawA, rawB, editing) {
  let person = match.a;
  let winnerScore = rawA.trim();
  let loserScore = rawB.trim();
  if (winner === match.b.seq) {
    person = match.b;
    winnerScore = rawB.trim();
    loserScore = rawA.trim();
  }
  let verb = '已登記';
  if (editing) {
    verb = '已修改';
  }
  let text = verb + '第 ' + match.no + ' 場：' + playerLabel(person) + ' 贏';
  if (winnerScore !== '') {
    text += '，比分 ' + winnerScore + ':' + loserScore;
  }
  return text;
}

/**
 * 把焦點移到指定 id 的元素；找不到就不動。
 *
 * @param {string} id 元素的 id，例：'ref-table-title'
 * @return {void}
 */
function focusById(id) {
  const target = document.getElementById(id);
  if (target !== null) {
    target.focus();
  }
}

/**
 * 完整對戰表：列表／樹狀圖切換鈕＋內容，跟投影對戰表同一套畫法；切換時只換內容，按鈕不重畫。
 *
 * @param {{ev: Array, pl: Array, rd: Array, mt: Array}} snap 快照，rd 至少要有一輪
 * @param {{view: string, onView: function(string): void}} ui refScreen 的畫面選擇
 * @return {HTMLElement} <section class="ref-bracket">
 * ⚠ 最終排名由 refBracketPanel 放在它上面，列表裡不再放一次
 */
function refBracket(snap, ui) {
  const body = el('div', { className: 'board' }, [boardBody(snap, ui.view, true)]);
  const switcher = boardSwitch(ui.view, (picked) => {
    ui.onView(picked);
    body.replaceChildren(boardBody(snap, picked, true));
  });
  return el('section', { className: 'ref-bracket', 'aria-labelledby': 'ref-bracket-title' }, [
    el('h2', { id: 'ref-bracket-title', className: 'screen-title', text: '完整對戰表' }),
    el('div', { className: 'board-tools' }, [switcher]),
    body,
  ]);
}

// ===== 10. 參賽者頁 =====

/** 參賽者頁自動更新的間隔（毫秒）：正在看的號碼在同一台前面 PLAYER_NEAR_AHEAD 場以內時（participant-view spec）。 */
const PLAYER_POLL_NEAR_MS = 15000;

/** 參賽者頁自動更新的間隔（毫秒）：沒輸號碼、前面場數較多、輪空、等待下一輪等其他狀態（participant-view spec）。 */
const PLAYER_POLL_FAR_MS = 60000;

/** 同一台前面剩幾場以內（含正在打的那場）改用 PLAYER_POLL_NEAR_MS；participant-view spec 的固定值。 */
const PLAYER_NEAR_AHEAD = 5;

/** 參賽者頁找不到賽程的原因：網址少了賽程名稱（另一種是 POLL_MISSING）。 */
const PLAYER_GONE_INCOMPLETE = 'incomplete';

/**
 * 頁面啟動時畫參賽者頁：標題列底下放賽程名稱；網址沒有賽程名稱時直接顯示找不到，不呼叫伺服器。
 *
 * @return {void}
 */
function startPlayer() {
  const params = playerParams(location.search);
  const line = document.getElementById('p-head-event');
  if (params.name !== '') {
    line.textContent = params.name;
    line.hidden = false;
  }
  const body = document.getElementById('p-body');
  if (params.name === '') {
    body.replaceChildren(playerGone(PLAYER_GONE_INCOMPLETE, params.name));
    return;
  }
  body.replaceChildren(playerScreen(params.name, params.tag));
}

/**
 * 從網址取出參賽者頁要的賽程名稱與號碼牌號碼。
 *
 * @param {string} search 網址的查詢字串，例：'?v=p&e=2026%20%E6%98%A5%E5%AD%A3%E8%B3%BD&n=7'
 * @return {{name: string, tag: (number|null)}} 名稱前後空白去掉，例：{name: '2026 春季賽', tag: 7}；沒有 e 時 name 是 ''；
 *   沒有 n、或 n 不是正整數時 tag 是 null
 */
function playerParams(search) {
  const params = new URLSearchParams(search);
  let name = '';
  const rawName = params.get('e');
  if (rawName !== null) {
    name = rawName.trim();
  }
  let tag = null;
  const rawTag = params.get('n');
  if (rawTag !== null) {
    // 空字串時 parseTag 回 {ok: true, tag: null}，一樣當成沒有號碼
    const parsed = parseTag(rawTag);
    if (parsed.ok) {
      tag = parsed.tag;
    }
  }
  return { name: name, tag: tag };
}

/**
 * 找不到賽程時的整個畫面：說明為什麼、該怎麼做。
 *
 * @param {string} reason POLL_MISSING 或 PLAYER_GONE_INCOMPLETE，例：'missing'
 * @param {string} name 網址裡的賽程名稱，例：'2026 春季賽'；沒有時是 ''
 * @return {HTMLElement} <section class="empty" role="alert">
 * ⚠ 名稱來自網址，一律走 textContent
 */
function playerGone(reason, name) {
  let detail = '找不到賽程「' + name + '」，可能已經刪除。請向主辦單位確認，或重新掃一次參賽者 QR。';
  if (reason === PLAYER_GONE_INCOMPLETE) {
    detail = '網址少了賽程名稱，可能沒有掃完整。請重新掃一次參賽者 QR。';
  }
  return el('section', { className: 'empty', role: 'alert', 'aria-labelledby': 'p-gone-title' }, [
    el('div', { className: 'empty-icon' }, [icon('circle-alert')]),
    el('h2', { id: 'p-gone-title', className: 'empty-title', text: '找不到這個賽程' }),
    el('p', { className: 'hint', text: detail }),
  ]);
}

/**
 * 參賽者頁下一次自動更新要等多久（participant-view spec 的分級輪詢）。
 *
 * @param {{ev: Array, pl: Array, rd: Array, mt: Array}} snap 快照，不可以是 null
 * @param {number|null} tag 正在看的號碼牌號碼，例：7；還沒輸入時 null
 * @return {number|null} 毫秒，例：15000（前面 0～5 場）、60000（其他）；比賽結束或這個號碼已淘汰時回 null，表示停止自動更新
 * ⚠ 四強輸了但可能加打季軍戰、沒有季軍戰時決賽前一輪輸的人（決賽打完列第三）、決賽輪自己那場有結果但比賽還沒結束，都還是 60 秒，不算停止
 */
function playerPollDelay(snap, tag) {
  if (finalRankingOf(snap) !== null) {
    return null;
  }
  if (tag === null) {
    return PLAYER_POLL_FAR_MS;
  }
  const mine = myStatus(snap, tag);
  if (mine.kind === MINE_OUT) {
    // 決賽打完排名會列他「第三」：繼續慢速更新，名次出來才看得到（code-review 2026-12-18）
    if (waitsForThirdPlace(snap, mine)) {
      return PLAYER_POLL_FAR_MS;
    }
    return null;
  }
  const near = mine.kind === MINE_NEXT && mine.ahead <= PLAYER_NEAR_AHEAD;
  if (near) {
    return PLAYER_POLL_NEAR_MS;
  }
  return PLAYER_POLL_FAR_MS;
}

/**
 * 已淘汰的號碼是不是在等「第三」：沒有季軍戰，而且他是在決賽前一輪輸的（四強；3 人賽是第 1 輪）。
 * 跟 finalRankingOf 列「第三」的條件一樣，決賽打完他就會出現在排名裡。
 *
 * @param {{ev: Array, pl: Array, rd: Array, mt: Array}} snap 快照，不可以是 null
 * @param {{kind: string, round: number}} mine myStatus 的結果，kind 是 MINE_OUT，例：{kind: 'out', round: 2, …}
 * @return {boolean} 是的話要繼續自動更新；有季軍戰或更早就輸了時回 false
 * ⚠ 決賽前一輪可加打季軍戰時，輸的人是 MINE_MAYBE_THIRD，不會走到這裡
 */
function waitsForThirdPlace(snap, mine) {
  const info = nextRoundInfo(snap);
  // 最新一輪就是決賽前一輪（決賽還沒產生）：在這一輪輸的就是
  if (info.nextIsFinal) {
    return mine.round === info.round;
  }
  if (!info.isFinalRound || snap.rd.length < 2) {
    return false;
  }
  const hasThirdMatch = snap.mt.some((m) => m[SNAP_MT.round] === info.round && m[SNAP_MT.third] === 1);
  if (hasThirdMatch) {
    return false;
  }
  const semiRound = snap.rd[snap.rd.length - 2][SNAP_RD.round];
  return mine.round === semiRound;
}

/**
 * 參賽者頁（網址 ?v=p&e=賽程&n=號碼）：不用登入，看我的下一場、各台正在打的場次、完整對戰表、結束後的最終排名；依號碼分級自動更新。
 *
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @param {number|null} urlTag 網址參數 n 的號碼牌號碼，例：7；沒有時 null，改用這支手機上次在這個賽程輸入的號碼
 * @return {HTMLElement} 畫面
 * ⚠ 賽程不見時整個畫面換成 playerGone 並停止；比賽結束或號碼已淘汰時停止自動更新，但「重新整理」照樣能按
 * ⚠ 分頁藏起來時暫停、回到前景立刻更新；間隔見 playerPollDelay
 */
function playerScreen(name, urlTag) {
  // 圖示直接寫 icon('名稱')：run-checks.mjs 靠這個寫法找出用到哪些圖示
  const tabs = tabBar('p-tab', [
    { key: 'mine', label: '我的', picture: icon('user') },
    { key: 'tables', label: '各台', picture: icon('swords') },
    { key: 'bracket', label: '對戰表', picture: icon('trophy') },
  ], 'p-head-title');
  // 導覽切分頁用的分頁列與頁首的「?」說明鈕（design D10）；瀏覽器不支援導覽時 help 是 null。
  // 第一次讀到資料時提醒開著的話，提醒層關掉後用 tourScreen 再叫一次自動開始（design D9；fix-page-tours-followups D1）
  const tourCtx = { select: tabs.select, tabPrefix: 'p-tab' };
  const help = mountTourHelp('view-p', 'p-help', 'player', tourCtx);
  setTourScreen('player', tourCtx);
  // 「我的」分頁卡片底下：我那一台正在打哪一場與本輪進度
  const mineRound = el('div', { className: 'p-mine-round' });
  // 「各台」與「對戰表」分頁的內容
  const tablesBox = el('div', { className: 'p-content' });
  const bracketBox = el('div', { className: 'p-content' });
  // 第一次讀取時的灰塊與失敗訊息，放在分頁外面：不管停在哪一頁都看得到
  const loadBox = el('div', { className: 'p-load' });
  const refresh = button('重新整理', { icon: 'rotate-cw', disabled: true });
  const refreshError = el('p', { className: 'form-error app-bar-error', 'aria-live': 'polite' });
  const stamp = headStamp('p-head-stamp', 'p-updated', '');
  // 網址的號碼優先（別人分享的連結、或剛輸入過）；兩處都沒有時是 null
  let startTag = urlTag;
  if (startTag === null) {
    startTag = storedPlayerTag(name);
  }
  // 換號碼時對戰表上的「你」與自動更新的間隔也要跟著換
  const mine = playerMine(name, startTag, () => {
    if (snap !== null) {
      drawContent();
      reschedule();
    }
  });
  tabs.panels.mine.append(mine.node, mineRound);
  tabs.panels.tables.append(tablesBox);
  tabs.panels.bracket.append(bracketBox);
  const frame = el('div', { className: 'screen has-app-bar has-tabs has-tabs-3 p-screen' }, [
    tabs.node,
    tabs.panels.mine,
    tabs.panels.tables,
    tabs.panels.bracket,
    loadBox,
    el('div', { className: 'toolbar app-bar-actions' }, [refresh]),
    refreshError,
  ]);

  // 畫面上資料的版本號，輪詢時帶給伺服器比對；第一次讀之前是 null
  let rev = null;
  // 最後一次拿到的快照（伺服器已拿掉電話、裁判通行碼與建立者）
  let snap = null;
  // 完整對戰表的看法：跟投影對戰表、裁判頁共用同一個 localStorage 值
  const ui = { view: storageGet('boardView'), me: null };
  if (ui.view !== BOARD_VIEW_TREE) {
    ui.view = BOARD_VIEW_LIST;
  }
  ui.onView = (picked) => {
    ui.view = picked;
    storageSet('boardView', picked);
  };
  // 下一次自動更新的計時器
  let timer = null;
  // 自動更新的請求還沒回來
  let polling = false;
  // 賽程不見之後就不再更新
  let gone = false;
  // 第一次讀到資料、已經判斷過要不要自動跳導覽（design D18 C2）
  let tourChecked = false;
  // 畫面上的資料是幾點確認過的（毫秒）
  let updatedAt = 0;
  // 目前這次等待是從幾點開始算的（毫秒）；換號碼改間隔時從這裡重算剩多久
  let waitFrom = 0;

  // 比賽已經結束（有最終排名）
  const ended = () => snap !== null && finalRankingOf(snap) !== null;
  // 下一次自動更新要等幾毫秒；null 是停止（比賽結束、或正在看的號碼已淘汰）。⚠ 只在 snap 不是 null 時呼叫
  const pollDelay = () => playerPollDelay(snap, mine.tag());
  const showStamp = () => {
    let text = '最後更新 ' + clockText(updatedAt);
    if (ended()) {
      text = '比賽已結束・最後更新 ' + clockText(updatedAt);
    } else if (pollDelay() === null) {
      text = '已停止自動更新・最後更新 ' + clockText(updatedAt);
    }
    stamp.textContent = text;
  };
  // 重畫三個分頁跟快照有關的部分（「我的」卡片由 mine.show 畫），「你」標在目前號碼的那個人
  const drawContent = () => {
    ui.me = seqOfTag(snap, mine.tag());
    mineRound.replaceChildren(...playerMineRound(snap, mine.tag()));
    tablesBox.replaceChildren(playerTablesPanel(snap, ui));
    bracketBox.replaceChildren(playerBracketPanel(snap, ui));
  };
  // 從現在起算下一次自動更新；停止的狀態不排
  const schedule = () => {
    clearTimeout(timer);
    timer = null;
    waitFrom = Date.now();
    const wait = pollDelay();
    if (wait === null) {
      return;
    }
    timer = setTimeout(poll, wait);
  };
  // 換號碼後照新的間隔重排，從這次等待開始的時間算起；已經超過就立刻更新（例：從已淘汰的號碼換成還在排隊的）
  const reschedule = () => {
    // 請求還在路上時不用排：回來後 apply 會照新號碼排
    const busy = gone || polling;
    if (busy) {
      return;
    }
    clearTimeout(timer);
    timer = null;
    showStamp();
    const wait = pollDelay();
    if (wait === null) {
      return;
    }
    const left = Math.max(0, waitFrom + wait - Date.now());
    timer = setTimeout(poll, left);
  };
  // 處理伺服器的一次回應：賽程不見就整頁換掉並停止；否則收下比畫面上新的資料、重畫，再排下一次
  const apply = (reply) => {
    if (reply.status === POLL_MISSING) {
      gone = true;
      clearTimeout(timer);
      // 失效畫面沒有導覽：先拿掉「?」再關導覽，焦點才會改給頁名（design D8）
      if (help !== null) {
        help.remove();
      }
      setTourScreen(null, null);
      closeTour(false);
      frame.replaceWith(playerGone(POLL_MISSING, name));
      return;
    }
    // 比畫面上的還新才收：自動更新與「重新整理」同時在跑時，晚回來的舊資料不可以蓋掉新的
    const newer = rev === null || reply.rev > rev;
    if (reply.status === POLL_CHANGED && newer) {
      rev = reply.rev;
      snap = reply.data;
      mine.show(snap);
      drawContent();
    }
    // 第一次讀到了：拿掉灰塊（之後的自動更新不會再放東西進來）
    loadBox.replaceChildren();
    updatedAt = Date.now();
    refresh.disabled = false;
    refreshError.textContent = '';
    showStamp();
    schedule();
    // 只在第一次讀到資料時判斷；這次要跳提醒時（mine.show 已經蓋上提醒層）先不開始，記下來等提醒關掉那一次（design D7、D9、D18 C2；fix-page-tours-followups D1）
    if (!tourChecked) {
      tourChecked = true;
      tourAfterAlert = alertOpen !== null;
      maybeAutoStartTour('player', tourCtx);
    }
  };
  const poll = async () => {
    timer = null;
    const skip = gone || polling || document.hidden;
    if (skip) {
      return;
    }
    polling = true;
    const result = await callApi('pollPlayer', [name, rev]);
    polling = false;
    if (gone) {
      return;
    }
    if (result.ok) {
      apply(result.data);
      return;
    }
    // 請求途中換成已淘汰的號碼時不會再排，改請他自己按
    let retry = '，請按「重新整理」再試：';
    const wait = pollDelay();
    if (wait !== null) {
      retry = '，' + wait / 1000 + ' 秒後再試：';
    }
    refreshError.textContent = '自動更新失敗，畫面停在 ' + clockText(updatedAt) + ' 的資料' + retry + result.error;
    schedule();
  };
  const onVisibility = () => {
    if (gone) {
      document.removeEventListener('visibilitychange', onVisibility);
      return;
    }
    if (!document.hidden) {
      // 先喚醒提示音，接著這次更新要跳提醒時才嗶得出聲
      resumeAlertAudio();
    }
    // 已經停止自動更新（比賽結束、號碼已淘汰）的頁面回到前景也不更新
    const resume = !document.hidden && snap !== null && pollDelay() !== null;
    if (resume) {
      clearTimeout(timer);
      poll();
    }
  };
  document.addEventListener('visibilitychange', onVisibility);
  // 頁面上任何一次點擊或按鍵都解鎖提示音：號碼從網址或 localStorage 讀到的人不會再點「查看我的下一場」
  document.addEventListener('click', unlockAlertAudio);
  document.addEventListener('touchend', unlockAlertAudio);
  document.addEventListener('keydown', unlockAlertAudio);

  // 按了立刻更新一次，apply 會從這次重新計時下一次自動更新
  refresh.addEventListener('click', async () => {
    const result = await callWithButton(refresh, refreshError, 'pollPlayer', [name, rev]);
    if (gone) {
      return;
    }
    if (result.ok) {
      apply(result.data);
    }
  });
  loadBlock(loadBox, {
    action: 'pollPlayer',
    args: [name, null],
    what: '對戰表',
    skeleton: el('div', { className: 'skeleton skeleton-block', 'aria-hidden': 'true' }),
    render: apply,
  });
  return frame;
}

/**
 * 參賽者頁還沒有第 1 輪時的說明；「各台」與「對戰表」兩個分頁都用這一塊。
 *
 * @return {HTMLElement} <div class="empty">
 */
function playerNoRound() {
  return el('div', { className: 'empty' }, [
    el('div', { className: 'empty-icon' }, [icon('clock')]),
    el('h2', { className: 'empty-title', text: '還沒有對戰表' }),
    el('p', { className: 'hint', text: '產生後會自動出現，不用重新掃 QR' }),
  ]);
}

/**
 * 參賽者頁「各台」分頁：每一台正在打的場次；比賽結束後只留一行說明，指去「對戰表」看最終排名。
 *
 * @param {{ev: Array, pl: Array, rd: Array, mt: Array}} snap 快照
 * @param {{me: (number|null)}} ui playerScreen 的畫面選擇；me 是正在看的那個人的序號，例：3；沒輸號碼或查無此號碼時 null
 * @return {HTMLElement} 內容；me 那個人的名字後面標「你」
 */
function playerTablesPanel(snap, ui) {
  if (snap.rd.length === 0) {
    return playerNoRound();
  }
  if (finalRankingOf(snap) !== null) {
    return el('p', { className: 'hint phase-note' }, [icon('trophy'), '比賽結束了，各台都沒有在打。最終排名在「對戰表」。']);
  }
  const root = el('div', {}, [playerNow(snap)]);
  markMe(root, ui.me);
  return root;
}

/**
 * 參賽者頁「對戰表」分頁：比賽結束後最上面是最終排名，接著是完整對戰表（列表／樹狀圖）。
 *
 * @param {{ev: Array, pl: Array, rd: Array, mt: Array}} snap 快照
 * @param {{view: string, onView: function(string): void, me: (number|null)}} ui playerScreen 的畫面選擇
 * @return {HTMLElement} 內容；me 那個人的名字後面標「你」
 */
function playerBracketPanel(snap, ui) {
  if (snap.rd.length === 0) {
    return playerNoRound();
  }
  const parts = [];
  if (finalRankingOf(snap) !== null) {
    parts.push(rankingSection(snap));
  }
  parts.push(playerBracket(snap, ui));
  const root = el('div', {}, parts);
  markMe(root, ui.me);
  return root;
}

/**
 * 「我的」分頁卡片底下的資訊（design D14）：有下一場時是我那一台正在打哪一場＋本輪進度；
 * 輪空、等待下一輪、已淘汰（含可能加打季軍戰、決賽輪已有名次）只有本輪進度；其他狀態沒有東西。
 *
 * @param {{ev: Array, pl: Array, rd: Array, mt: Array}} snap 快照
 * @param {number|null} tag 正在看的號碼，例：7；還沒輸入時 null
 * @return {Array<HTMLElement>} 要放進卡片底下的元素，可能是 []
 * ⚠ 輪到自己時不寫「正在打哪一場」：正在打的就是自己這場，卡片已經寫了
 */
function playerMineRound(snap, tag) {
  const ended = finalRankingOf(snap) !== null;
  const skip = tag === null || snap.rd.length === 0 || ended;
  if (skip) {
    return [];
  }
  const mine = myStatus(snap, tag);
  const withProgress = [MINE_NEXT, MINE_BYE, MINE_WAIT, MINE_MAYBE_THIRD, MINE_OUT, MINE_RANKED];
  if (!withProgress.includes(mine.kind)) {
    return [];
  }
  const latest = snap.rd[snap.rd.length - 1][SNAP_RD.round];
  const view = roundView(snap, latest);
  const parts = [];
  const waiting = mine.kind === MINE_NEXT && mine.ahead > 0;
  if (waiting) {
    const table = view.tables.find((t) => t.name === mine.table);
    const now = tableQueue(table).now;
    parts.push(el('p', { className: 'p-mine-now' }, [
      icon('swords'),
      el('span', { className: 'p-mine-now-table', text: mine.table + '正在打' }),
      el('span', { text: '第 ' + now.no + ' 場　' + playerLabel(now.a) + ' vs ' + playerLabel(now.b) }),
    ]));
  }
  parts.push(roundProgress(view, roundTitle(view) + ' '));
  return parts;
}

/**
 * 一輪的標題：第幾輪，決賽輪後面加「（決賽）」。
 *
 * @param {{round: number}} view roundView 的結果
 * @return {string} 例：'第 2 輪'、'第 5 輪（決賽）'
 */
function roundTitle(view) {
  let text = '第 ' + view.round + ' 輪';
  if (isFinalView(view)) {
    text += '（決賽）';
  }
  return text;
}

/**
 * 一輪的進度條：有結果的場數／全部場數。
 *
 * @param {{round: number, tables: Array}} view roundView 的結果
 * @param {string} prefix 進度文字前面接的字，例：'第 2 輪 '（文字變成「第 2 輪 3/8 場完成」）；不需要時給 ''
 * @return {HTMLElement} <div class="p-progress">
 */
function roundProgress(view, prefix) {
  const all = viewMatches(view);
  const doneCount = all.filter((m) => m.winner !== null).length;
  // 進度條的最大值與目前值不在 el() 的白名單裡，建好再設
  const bar = el('progress', { className: 'p-progress-bar', 'aria-label': roundTitle(view) + '有結果的場數' });
  bar.max = all.length;
  bar.value = doneCount;
  return el('div', { className: 'p-progress' }, [
    bar,
    el('span', { className: 'num p-progress-text', text: prefix + doneCount + '/' + all.length + ' 場完成' }),
  ]);
}

/**
 * 「正在打」：最新一輪的進度條與每一台正在打的那一場（participant-view spec）；整輪都有結果時改說在等下一輪。
 *
 * @param {{ev: Array, pl: Array, rd: Array, mt: Array}} snap 快照，rd 至少要有一輪
 * @return {HTMLElement} <section class="p-now">
 * ⚠ 沒有場次的台（台數比場數多）不列
 */
function playerNow(snap) {
  const latest = snap.rd[snap.rd.length - 1][SNAP_RD.round];
  const view = roundView(snap, latest);
  const roundText = roundTitle(view);
  const all = viewMatches(view);
  const doneCount = all.filter((m) => m.winner !== null).length;
  // 最上面一塊：輪次、進度條、輪空、整輪打完的說明；各台的卡片接在它後面
  const summary = el('div', { className: 'block p-now-summary' }, [
    el('div', { className: 'p-now-head' }, [
      el('h2', { id: 'p-now-title', className: 'screen-title', text: '正在打' }),
      el('span', { className: 'p-now-note', text: roundText }),
    ]),
    roundProgress(view, ''),
  ]);
  const parts = [summary];
  if (view.bye !== null) {
    const byeName = el('span', { 'data-seq': view.bye.seq, text: playerLabel(view.bye) });
    summary.append(el('p', { className: 'p-now-line' }, [icon('coffee'), el('span', { text: '輪空' }), byeName]));
  }
  if (doneCount === all.length) {
    summary.append(el('p', { className: 'p-now-line' }, [icon('circle-check'), el('span', { text: roundText + '打完了，等下一輪' })]));
  } else {
    const used = view.tables.filter((t) => t.matches.length > 0);
    parts.push(el('div', { className: 'board-tables' }, used.map((t) => playerNowTable(t))));
  }
  return el('section', { className: 'p-now', 'aria-labelledby': 'p-now-title' }, parts);
}

/**
 * 「正在打」裡的一台：台名旁邊一個小標籤寫後面還排幾場，底下是正在打的那一場；整台打完時只有台名與「打完了」。
 *
 * @param {{no: number, name: string, matches: Array<object>}} table roundView 的一台，例：{no: 2, name: '2 號台', matches: [{no: 11, winner: null, …}, …]}
 * @return {HTMLElement} <section class="board-table">
 */
function playerNowTable(table) {
  const lineup = tableQueue(table);
  const titleId = 'p-now-table-' + table.no + '-title';
  const head = [el('h3', { id: titleId, className: 'board-table-title', text: table.name })];
  if (lineup.now === null) {
    head.push(badge('打完了'));
  } else if (lineup.queue.length > 0) {
    head.push(badge('後面還有 ' + lineup.queue.length + ' 場'));
  }
  const parts = [el('div', { className: 'p-now-table-head' }, head)];
  if (lineup.now !== null) {
    parts.push(el('ol', { className: 'round-matches' }, [matchItem(lineup.now, true)]));
  }
  return el('section', { className: 'board-table p-now-table', 'aria-labelledby': titleId }, parts);
}

/**
 * 參賽者頁的完整對戰表：列表／樹狀圖切換鈕＋內容，跟投影對戰表同一套畫法；最終排名已經在最上面，列表裡不再放一次。
 *
 * @param {{ev: Array, pl: Array, rd: Array, mt: Array}} snap 快照，rd 至少要有一輪
 * @param {{view: string, onView: function(string): void, me: (number|null)}} ui playerScreen 的畫面選擇
 * @return {HTMLElement} <section class="p-bracket">
 */
function playerBracket(snap, ui) {
  const body = el('div', { className: 'board' }, [boardBody(snap, ui.view, true)]);
  const switcher = boardSwitch(ui.view, (picked) => {
    ui.onView(picked);
    body.replaceChildren(boardBody(snap, picked, true));
    markMe(body, ui.me);
  });
  return el('section', { className: 'p-bracket', 'aria-labelledby': 'p-bracket-title' }, [
    el('h2', { id: 'p-bracket-title', className: 'screen-title', text: '完整對戰表' }),
    el('div', { className: 'board-tools' }, [switcher]),
    body,
  ]);
}

/**
 * 號碼牌號碼對到的序號。
 *
 * @param {{pl: Array}} snap 快照
 * @param {number|null} tag 號碼，例：7；null 時直接回 null
 * @return {number|null} 序號，例：3；沒有這個號碼時回 null
 */
function seqOfTag(snap, tag) {
  if (tag === null) {
    return null;
  }
  const row = snap.pl.find((p) => p[SNAP_PL.tag] === tag);
  if (row === undefined) {
    return null;
  }
  return row[SNAP_PL.seq];
}

/**
 * 在對戰表、樹狀圖裡把某個人標成「你」：那一邊加 is-me，名字後面接一個「你」標籤。
 *
 * @param {HTMLElement} root 要找的範圍，例：參賽者頁的內容
 * @param {number|null} seq 序號，例：3；null 時什麼都不做
 * @return {void}
 * ⚠ 靠 matchItem、bracketBox 畫上的 data-seq 找人；同一份內容只能標一次，標兩次會出現兩個「你」
 */
function markMe(root, seq) {
  if (seq === null) {
    return;
  }
  for (const node of root.querySelectorAll('[data-seq="' + seq + '"]')) {
    node.classList.add('is-me');
    const label = el('span', { className: 'me-badge', text: '你' });
    const name = node.querySelector('.round-side-name, .bk-side-name');
    if (name === null) {
      node.append(label);
    } else {
      name.after(label);
    }
  }
}

// ----- 我的下一場 -----

/** 「我的下一場」的狀態：沒有這個號碼的參賽者。 */
const MINE_UNKNOWN = 'unknown';

/** 「我的下一場」的狀態：有這個人，但還沒有第 1 輪。 */
const MINE_NO_ROUND = 'noRound';

/** 「我的下一場」的狀態：有這個人，但對戰表裡沒有他（沒報到，或手動改過試算表）。 */
const MINE_NOT_IN = 'notIn';

/** 「我的下一場」的狀態：最新一輪有一場還沒有結果（含正在打的那場）。 */
const MINE_NEXT = 'next';

/** 「我的下一場」的狀態：最新一輪輪空。 */
const MINE_BYE = 'bye';

/** 「我的下一場」的狀態：最新一輪贏了，等下一輪產生。 */
const MINE_WAIT = 'wait';

/** 「我的下一場」的狀態：四強輸了，主辦單位還沒決定要不要加打季軍戰。 */
const MINE_MAYBE_THIRD = 'maybeThird';

/** 「我的下一場」的狀態：已淘汰。 */
const MINE_OUT = 'out';

/** 「我的下一場」的狀態：名次已經確定（比賽結束，或自己在決賽輪的那一場有結果了）。 */
const MINE_RANKED = 'ranked';

/** 號碼欄沒填就按「查看我的下一場」時的訊息。 */
const MSG_TAG_EMPTY = '請輸入號碼牌上的號碼';

/**
 * 讀出這支手機上次在這個賽程輸入的號碼牌號碼。
 *
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @return {number|null} 號碼，例：7；沒輸過、輸的是別的賽程、或存的值壞掉時回 null
 */
function storedPlayerTag(name) {
  const raw = storageGet('playerTag');
  if (raw === null) {
    return null;
  }
  let saved = null;
  try {
    saved = JSON.parse(raw);
  } catch (err) {
    return null;
  }
  const isObject = saved !== null && typeof saved === 'object';
  if (!isObject) {
    return null;
  }
  const sameEvent = saved.e === name && Number.isSafeInteger(saved.n) && saved.n >= 1;
  if (!sameEvent) {
    return null;
  }
  return saved.n;
}

/**
 * 把號碼牌號碼記在兩個地方：localStorage，以及網址參數 n（design D12）；任一處讀得到，重新整理就不用再輸。
 *
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @param {number} tag 號碼牌號碼，例：7
 * @return {void}
 * ⚠ 網址用 history.replaceState 改，不新增瀏覽紀錄，按上一頁不會一個號碼一個號碼退回去
 */
function rememberPlayerTag(name, tag) {
  storageSet('playerTag', JSON.stringify({ e: name, n: tag }));
  const url = new URL(location.href);
  url.searchParams.set('n', String(tag));
  history.replaceState(null, '', url);
}

/**
 * 在一輪裡找某個人打的那一場，以及同一台排在前面、還沒有結果的場數。
 *
 * @param {{tables: Array<{name: string, matches: Array<object>}>}} view roundView 的結果，不可以是 null
 * @param {number} seq 序號，例：3
 * @return {{table: string, match: object, ahead: number}|null} 例：{table: '2 號台', match: {no: 11, …}, ahead: 3}；
 *   ahead 不含自己這場、含正在打的那場；這一輪沒有這個人時回 null
 */
function findMyMatch(view, seq) {
  for (const t of view.tables) {
    const queue = t.matches.slice().sort((x, y) => x.no - y.no);
    // 排在這一場前面、還沒有結果的場數
    let ahead = 0;
    for (const m of queue) {
      const isMine = m.a.seq === seq || m.b.seq === seq;
      if (isMine) {
        return { table: t.name, match: m, ahead: ahead };
      }
      if (m.winner === null) {
        ahead += 1;
      }
    }
  }
  return null;
}

/**
 * 算出某個號碼的「我的下一場」（participant-view spec）。
 *
 * @param {{ev: Array, pl: Array, rd: Array, mt: Array}} snap 快照
 * @param {number} tag 號碼牌號碼，例：7
 * @return {{kind: string, tag: number, person: (object|null), round: (number|null), table: (string|null), match: (object|null),
 *   opponent: (object|null), ahead: (number|null), stage: string, label: (string|null)}}
 *   kind 是 MINE_* 其中一個，用不到的欄位是 null。例：{kind: 'next', tag: 7, person: {seq: 3, tag: 7, name: '王小明'}, round: 2,
 *   table: '2 號台', match: {no: 11, third: false, …}, opponent: {seq: 9, tag: 12, name: '李大華'}, ahead: 3, stage: '', label: null}；
 *   round 是那一場（或輪空）的輪次；stage 是 '季軍戰'、'決賽' 或 ''；label 是 MINE_RANKED 的名次，例：'冠軍'
 * ⚠ 決賽輪（含季軍戰）有結果的人，名次在自己那一場有結果時就確定，不等其他場次；四強輸了而且可能加打季軍戰時不算淘汰
 */
function myStatus(snap, tag) {
  const status = {
    kind: MINE_UNKNOWN, tag: tag, person: null, round: null, table: null, match: null, opponent: null, ahead: null, stage: '', label: null,
  };
  const seq = seqOfTag(snap, tag);
  if (seq === null) {
    return status;
  }
  status.person = personFinder(snap)(seq);
  if (snap.rd.length === 0) {
    status.kind = MINE_NO_ROUND;
    return status;
  }
  const ranking = finalRankingOf(snap);
  if (ranking !== null) {
    const rank = ranking.find((r) => r.seqs.includes(seq));
    if (rank !== undefined) {
      status.kind = MINE_RANKED;
      status.label = rank.label;
      return status;
    }
  }

  const info = nextRoundInfo(snap);
  const latest = roundView(snap, info.round);
  const found = findMyMatch(latest, seq);
  if (found !== null) {
    return Object.assign(status, myMatchStatus(found, seq, info));
  }
  if (latest.bye !== null && latest.bye.seq === seq) {
    status.kind = MINE_BYE;
    status.round = info.round;
    return status;
  }
  // 最新一輪沒有這個人：從前一輪往回找輸掉的那一場
  for (let i = snap.rd.length - 2; i >= 0; i--) {
    const round = snap.rd[i][SNAP_RD.round];
    const earlier = findMyMatch(roundView(snap, round), seq);
    const lost = earlier !== null && earlier.match.winner !== null && earlier.match.winner !== seq;
    if (lost) {
      return Object.assign(status, myMatchStatus(earlier, seq, null), { kind: MINE_OUT, round: round });
    }
  }
  status.kind = MINE_NOT_IN;
  return status;
}

/**
 * myStatus 的一部分：這個人在最新一輪有一場時，依那一場的結果決定狀態。
 *
 * @param {{table: string, match: object, ahead: number}} found findMyMatch 的結果
 * @param {number} seq 序號，例：3
 * @param {{round: number, isFinalRound: boolean, thirdOffered: boolean}|null} info nextRoundInfo 的結果；
 *   傳 null 表示那一場不是最新一輪的（只用來填場次、台與對手）
 * @return {object} 要蓋到 myStatus 結果上的欄位，例：{kind: 'next', round: 2, table: '2 號台', match: {…}, opponent: {…}, ahead: 3, stage: ''}
 */
function myMatchStatus(found, seq, info) {
  const m = found.match;
  let opponent = m.a;
  if (m.a.seq === seq) {
    opponent = m.b;
  }
  let stage = '';
  if (m.third) {
    stage = '季軍戰';
  } else if (info !== null && info.isFinalRound) {
    stage = '決賽';
  }
  const part = { table: found.table, match: m, opponent: opponent, stage: stage };
  if (info === null) {
    return part;
  }
  part.round = info.round;
  if (m.winner === null) {
    part.kind = MINE_NEXT;
    part.ahead = found.ahead;
    return part;
  }
  const won = m.winner === seq;
  if (info.isFinalRound) {
    part.kind = MINE_RANKED;
    part.label = finalRoundLabel(m.third, won);
    return part;
  }
  if (won) {
    part.kind = MINE_WAIT;
  } else if (info.thirdOffered) {
    part.kind = MINE_MAYBE_THIRD;
  } else {
    part.kind = MINE_OUT;
  }
  return part;
}

/**
 * 決賽輪一場有結果時，這個人的名次；跟 finalRankingOf 的叫法一樣。
 *
 * @param {boolean} third 是不是季軍戰，例：false
 * @param {boolean} won 這個人是不是贏了，例：true
 * @return {string} 例：'冠軍'；決賽是冠軍／亞軍，季軍戰是季軍／殿軍
 */
function finalRoundLabel(third, won) {
  if (third) {
    if (won) {
      return '季軍';
    }
    return '殿軍';
  }
  if (won) {
    return '冠軍';
  }
  return '亞軍';
}

/** 排隊圓點最多畫幾個；前面的場數更多時，後面接「+N」。 */
const MINE_PIPS_MAX = 8;

/**
 * 「我的下一場」卡片的內容：一個圖示配一行大字（現在要做什麼），需要時再加台號、排隊圓點、幾行資料、打完的那一場或一行小字。
 *
 * @param {object} mine myStatus 的結果
 * @param {boolean} ended 比賽是不是已經結束（有最終排名），例：false
 * @return {{tone: string, icon: string, who: string, title: string, go: string, pips: (number|null), facts: Array<Array<string>>, played: (object|null), note: string}}
 *   tone 決定卡片顏色：'turn'、'next'、'ranked'、'unknown' 或 ''；go 是輪到你時的「請到 X 號台」，其他時候 ''；
 *   pips 是排隊時前面的場數，其他時候 null；facts 是 [標籤, 值] 的清單；
 *   played 是等待下一輪、已淘汰時打完的那一場 {round, match, seq}（seq 是自己的序號），其他時候 null；note 沒有時是 ''。
 *   例：{tone: 'next', icon: 'hourglass', who: '#7 王小明', title: '前面還有 3 場', go: '', pips: 3,
 *   facts: [['台', '2 號台'], ['對手', '#12 李大華'], ['場次', '第 2 輪第 11 場']], note: ''}
 */
function mineText(mine, ended) {
  const text = { tone: '', icon: '', who: '', title: '', go: '', pips: null, facts: [], played: null, note: '' };
  const kind = mine.kind;
  if (kind === MINE_UNKNOWN) {
    return Object.assign(text, { tone: 'unknown', icon: 'circle-alert', who: '#' + mine.tag, title: '查無此號碼', note: '請確認號碼牌上的號碼' });
  }
  text.who = playerLabel(mine.person);
  if (kind === MINE_NO_ROUND) {
    return Object.assign(text, { icon: 'clock', title: '等待第 1 輪', note: '產生後會顯示在這裡' });
  }
  if (kind === MINE_NOT_IN) {
    return Object.assign(text, { icon: 'circle-alert', title: '不在對戰表裡', note: '請向主辦單位確認' });
  }
  if (kind === MINE_BYE) {
    return Object.assign(text, { icon: 'coffee', title: '本輪輪空，直接晉級', note: '等第 ' + (mine.round + 1) + ' 輪' });
  }
  if (kind === MINE_RANKED) {
    let note = '完整排名稍後公布';
    if (ended) {
      note = '';
    }
    return Object.assign(text, { tone: 'ranked', icon: 'trophy', title: mine.label, note: note });
  }
  if (kind === MINE_NEXT) {
    let matchText = '第 ' + mine.round + ' 輪第 ' + mine.match.no + ' 場';
    if (mine.stage !== '') {
      matchText += '（' + mine.stage + '）';
    }
    const opponent = ['對手', playerLabel(mine.opponent)];
    if (mine.ahead === 0) {
      return Object.assign(text, { tone: 'turn', icon: 'swords', title: '輪到你了！', go: '請到 ' + mine.table, facts: [opponent, ['場次', matchText]] });
    }
    const facts = [['台', mine.table], opponent, ['場次', matchText]];
    return Object.assign(text, { tone: 'next', icon: 'hourglass', title: '前面還有 ' + mine.ahead + ' 場', pips: mine.ahead, facts: facts });
  }
  // 剩下的三種都是那一場已經有結果；等待下一輪與已淘汰把那一場照對戰表的樣子畫出來，誰贏一眼看得出來（使用者 2026-12-18 要求）
  const played = { round: mine.round, match: mine.match, seq: mine.person.seq };
  if (kind === MINE_WAIT) {
    return Object.assign(text, { icon: 'coffee', title: '等待下一輪', played: played });
  }
  if (kind === MINE_MAYBE_THIRD) {
    return Object.assign(text, { icon: 'hourglass', title: '等待下一輪', note: '可能加打季軍戰，先別離開' });
  }
  return Object.assign(text, { icon: 'flag', title: '已淘汰', played: played });
}

/**
 * 排隊圓點：前面每一場一個灰點，最後是「你」；超過 MINE_PIPS_MAX 場時灰點後面接「+N」。
 *
 * @param {number} ahead 前面的場數，例：3；不可以是 0
 * @return {HTMLElement} <div class="p-pips" aria-hidden="true">（場數已經寫在大字裡，讀螢幕軟體不用再念）
 */
function minePips(ahead) {
  const shown = Math.min(ahead, MINE_PIPS_MAX);
  const dots = [];
  for (let i = 0; i < shown; i++) {
    dots.push(el('span', { className: 'p-pip' }));
  }
  if (ahead > shown) {
    dots.push(el('span', { className: 'num p-pips-more', text: '+' + (ahead - shown) }));
  }
  dots.push(el('span', { className: 'p-pip is-me', text: '你' }));
  return el('div', { className: 'p-pips', 'aria-hidden': 'true' }, dots);
}

/**
 * 「我的」卡片裡已經打完的那一場：跟對戰表同一個樣子（勝者綠框加 WIN、有比分就顯示），自己那邊標「你」。
 *
 * @param {{round: number, match: object, seq: number}} played mineText 的 played，例：{round: 1, match: {no: 3, third: false, a: {…}, b: {…}, winner: 7, scoreA: 4, scoreB: 2}, seq: 7}
 * @return {HTMLElement} <div class="p-mine-played">：上面一行「第 N 輪」，底下是那一場
 */
function minePlayed(played) {
  const list = el('ol', { className: 'round-matches' }, [matchItem(played.match)]);
  markMe(list, played.seq);
  return el('div', { className: 'p-mine-played' }, [el('p', { className: 'p-mine-played-round', text: '第 ' + played.round + ' 輪' }), list]);
}

/**
 * 「我的下一場」卡片：圖示配大字，底下依狀態接台號、排隊圓點、資料、打完的那一場、小字。
 *
 * @param {object} text mineText 的結果
 * @return {HTMLElement} <div class="p-mine-card">
 * ⚠ 姓名來自報名表單，一律走 textContent
 */
function mineCard(text) {
  let className = 'p-mine-card';
  if (text.tone !== '') {
    className += ' is-' + text.tone;
  }
  const parts = [el('div', { className: 'p-mine-head' }, [icon(text.icon), el('p', { className: 'p-mine-title', text: text.title })])];
  if (text.go !== '') {
    parts.push(el('p', { className: 'p-mine-go', text: text.go }));
  }
  if (text.pips !== null) {
    parts.push(minePips(text.pips));
  }
  if (text.facts.length > 0) {
    const rows = text.facts.map((pair) => el('div', {}, [el('dt', { text: pair[0] }), el('dd', { text: pair[1] })]));
    parts.push(el('dl', { className: 'p-mine-facts' }, rows));
  }
  if (text.played !== null) {
    parts.push(minePlayed(text.played));
  }
  if (text.note !== '') {
    parts.push(el('p', { className: 'p-mine-note', text: text.note }));
  }
  return el('div', { className: className }, parts);
}

/**
 * 參賽者頁的「我的下一場」區塊：還沒輸號碼時是號碼欄；輸了之後號碼欄收起來，換成一行「#號碼 姓名［換號碼］」與狀態卡片。
 *
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @param {number|null} startTag 一開始要看的號碼，例：7；沒有時 null，只顯示號碼欄
 * @param {function(): void} onTag 送出新號碼之後呼叫，讓對戰表上的「你」跟著換
 * @return {{node: HTMLElement, show: function(object): void, tag: function(): (number|null)}}
 *   node 放進畫面；show(snap) 在拿到新快照時呼叫，重畫卡片、需要時跳提醒；tag() 回正在看的號碼
 * ⚠ 號碼送出後只用手上的快照重畫，不另外呼叫伺服器
 */
function playerMine(name, startTag, onTag) {
  // 正在看的號碼；還沒輸入時 null
  let tag = startTag;
  // 最後一次拿到的快照；第一次讀回來之前是 null
  let snap = null;
  // 號碼欄是不是因為按了「換號碼」而打開
  let editing = false;
  let startValue = '';
  if (tag !== null) {
    startValue = String(tag);
    // 只從其中一處讀到時，把另一處也補上
    rememberPlayerTag(name, tag);
  }
  const input = el('input', {
    id: 'p-tag', className: 'form-control', type: 'text', inputMode: 'numeric', autocomplete: 'off', placeholder: '例：7', value: startValue,
  });
  const submit = button('查看我的下一場', { look: 'primary', submit: true });
  const cancel = button('取消');
  const error = el('p', { className: 'form-error', 'aria-live': 'polite' });
  const form = el('form', { className: 'p-mine-form' }, [
    el('label', { className: 'form-label', htmlFor: 'p-tag', text: '號碼牌號碼' }),
    el('div', { className: 'p-mine-row' }, [input, submit, cancel]),
    error,
    el('p', { className: 'form-text hint p-mine-forgot', text: '忘記號碼可以到「對戰表」找自己的名字' }),
  ]);
  const whoName = el('span', { className: 'p-mine-who-name' });
  const change = button('換號碼', { icon: 'pencil', look: 'link' });
  const whoRow = el('div', { className: 'p-mine-who' }, [whoName, change]);
  // 卡片換內容時讀螢幕軟體會念出來（輪到你、淘汰這類變化）
  const box = el('div', { className: 'p-mine-box', 'aria-live': 'polite' });

  const draw = () => {
    const hasTag = tag !== null;
    form.hidden = hasTag && !editing;
    cancel.hidden = !hasTag;
    whoRow.hidden = !hasTag || editing;
    if (!hasTag) {
      box.replaceChildren();
      return;
    }
    if (snap === null) {
      whoName.textContent = '#' + tag;
      box.replaceChildren();
      return;
    }
    const text = mineText(myStatus(snap, tag), finalRankingOf(snap) !== null);
    whoName.textContent = text.who;
    box.replaceChildren(mineCard(text));
  };
  // 快輪到或輪到時跳全螢幕提醒；同一場的同一種只跳一次（9.3）
  const alertIfDue = () => {
    const ready = tag !== null && snap !== null;
    if (!ready) {
      return;
    }
    showTurnAlertOnce(name, myStatus(snap, tag));
  };
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    clearInvalid(form, error);
    const parsed = parseTag(input.value);
    if (!parsed.ok) {
      rejectField(input, error, MSG_TAG_NOT_POSITIVE);
      return;
    }
    if (parsed.tag === null) {
      rejectField(input, error, MSG_TAG_EMPTY);
      return;
    }
    tag = parsed.tag;
    editing = false;
    input.value = String(tag);
    rememberPlayerTag(name, tag);
    draw();
    onTag();
    // 號碼欄收起來了，焦點移到「換號碼」，不讓焦點掉到頁首
    change.focus();
    // 放在移焦點之後：提醒層要拿到焦點，關掉後再回到「換號碼」
    alertIfDue();
  });
  change.addEventListener('click', () => {
    editing = true;
    draw();
    input.focus();
    input.select();
  });
  cancel.addEventListener('click', () => {
    editing = false;
    clearInvalid(form, error);
    input.value = String(tag);
    draw();
    change.focus();
  });
  draw();

  const node = el('section', { className: 'p-mine', 'aria-labelledby': 'p-mine-title' }, [
    el('h2', { id: 'p-mine-title', className: 'screen-title', text: '我的下一場' }),
    form,
    whoRow,
    box,
  ]);
  return {
    node: node,
    show: (latest) => {
      snap = latest;
      draw();
      alertIfDue();
    },
    tag: () => tag,
  };
}

// ----- 輪到你的提醒 -----

/** 提醒種類：同一台前面剩 1～2 場（含正在打的那場）。 */
const ALERT_SOON = 'soon';

/** 提醒種類：自己這場正在打。 */
const ALERT_TURN = 'turn';

/** 前面剩幾場以內跳「快輪到你了」；participant-view spec 的固定值，沒有設定欄位。 */
const ALERT_SOON_AHEAD = 2;

/** localStorage 最多記幾筆跳過的提醒；超過時丟掉最舊的。 */
const ALERT_SHOWN_MAX = 50;

/** 一聲嗶的長度（秒）。 */
const ALERT_BEEP_S = 0.18;

/** 兩聲嗶開頭的間隔（秒）。 */
const ALERT_BEEP_GAP_S = 0.3;

// 這一頁跳過的提醒 id；localStorage 不能寫時靠它，至少同一頁不會每次更新都再跳
const alertShownInPage = new Set();

// 播提示音的 AudioContext；使用者第一次點頁面之前是 null（瀏覽器只讓使用者操作開始出聲）
let alertAudio = null;

// 畫面上的提醒層 {node, returnFocus}；沒有提醒時 null。returnFocus 是關掉後焦點要回去的元素
let alertOpen = null;

/**
 * 依「我的下一場」決定現在該跳哪一種提醒（participant-view spec）。
 *
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @param {object} mine myStatus 的結果
 * @return {{kind: string, id: string, icon: string, title: string, go: string, note: string}|null}
 *   例：{kind: 'turn', id: '["2026 春季賽",7,2,11,"2 號台",9,"turn"]', icon: 'swords', title: '輪到你了', go: '請到 2 號台', note: '對手 #12 李大華'}；
 *   kind 是 ALERT_SOON 或 ALERT_TURN；id 含賽程、號碼、輪、場、台號、對手序號、種類，用來記「跳過了」；不用提醒時回 null
 * ⚠ id 要含台號與對手序號：撤銷重排後同一場換了台或換了對手，要再跳一次（N3）
 */
function turnAlertOf(name, mine) {
  if (mine.kind !== MINE_NEXT) {
    return null;
  }
  const isTurn = mine.ahead === 0;
  const isSoon = mine.ahead >= 1 && mine.ahead <= ALERT_SOON_AHEAD;
  if (!isTurn && !isSoon) {
    return null;
  }
  let kind = ALERT_SOON;
  if (isTurn) {
    kind = ALERT_TURN;
  }
  const id = JSON.stringify([name, mine.tag, mine.round, mine.match.no, mine.table, mine.opponent.seq, kind]);
  const go = '請到 ' + mine.table;
  if (isTurn) {
    return { kind: kind, id: id, icon: 'swords', title: '輪到你了', go: go, note: '對手 ' + playerLabel(mine.opponent) };
  }
  return { kind: kind, id: id, icon: 'hourglass', title: '快輪到你了', go: go, note: '前面還有 ' + mine.ahead + ' 場，先過去準備' };
}

/**
 * 讀出 localStorage 記的、跳過的提醒 id。
 *
 * @return {string[]} 舊的在前，例：['["2026 春季賽",7,2,11,"soon"]']；沒有或存的值壞掉時回 []
 */
function storedAlertIds() {
  const raw = storageGet('alertsShown');
  if (raw === null) {
    return [];
  }
  let ids = null;
  try {
    ids = JSON.parse(raw);
  } catch (err) {
    return [];
  }
  const valid = Array.isArray(ids) && ids.every((id) => typeof id === 'string');
  if (!valid) {
    return [];
  }
  return ids;
}

/**
 * 這個提醒跳過了沒有（這一頁跳過的，或重新整理前跳過、記在 localStorage 的）。
 *
 * @param {string} id turnAlertOf 結果的 id，例：'["2026 春季賽",7,2,11,"turn"]'
 * @return {boolean} 跳過了回 true
 */
function alertWasShown(id) {
  if (alertShownInPage.has(id)) {
    return true;
  }
  return storedAlertIds().includes(id);
}

/**
 * 把提醒記成跳過了：這一頁記一份，localStorage 也記一份，重新整理也不會再跳（design D12）。
 *
 * @param {string} id turnAlertOf 結果的 id，例：'["2026 春季賽",7,2,11,"turn"]'
 * @return {void}
 * ⚠ localStorage 只留最新 ALERT_SHOWN_MAX 筆，丟掉的都是早就打完的場次
 */
function rememberAlertShown(id) {
  alertShownInPage.add(id);
  const ids = storedAlertIds().filter((old) => old !== id);
  ids.push(id);
  storageSet('alertsShown', JSON.stringify(ids.slice(-ALERT_SHOWN_MAX)));
}

/**
 * 在使用者點頁面（或按鍵）的當下開始或喚醒 AudioContext，之後的提醒才嗶得出聲（design D12）。
 *
 * @return {void}
 * ⚠ 要直接從 click／touchend／keydown 的處理函式呼叫，放進 setTimeout 或 await 之後瀏覽器會擋
 */
function unlockAlertAudio() {
  let AudioCtor = globalThis.AudioContext;
  if (AudioCtor === undefined) {
    AudioCtor = globalThis.webkitAudioContext;
  }
  if (AudioCtor === undefined) {
    return;
  }
  if (alertAudio === null) {
    try {
      alertAudio = new AudioCtor();
    } catch (err) {
      return;
    }
    // iOS Safari 要在點擊裡真的播過聲音才算解鎖：播一個取樣長的靜音
    const silence = alertAudio.createBufferSource();
    silence.buffer = alertAudio.createBuffer(1, 1, 22050);
    silence.connect(alertAudio.destination);
    silence.start(0);
  }
  resumeAlertAudio();
}

/**
 * 喚醒被暫停的提示音：iPhone 切到背景再回來時，AudioContext 會停在暫停狀態。
 *
 * @return {void}
 * ⚠ 不是從點擊裡呼叫時瀏覽器可能不理，下一次點擊的 unlockAlertAudio 會再試
 */
function resumeAlertAudio() {
  const paused = alertAudio !== null && alertAudio.state !== 'running';
  if (paused) {
    Promise.resolve(alertAudio.resume()).catch(() => {});
  }
}

/**
 * 播幾聲短嗶（Web Audio 現場合成，不用音檔）。
 *
 * @param {number} times 嗶幾聲，例：3
 * @return {boolean} 有播回 true；使用者還沒點過頁面（音訊沒解鎖）時不出聲、回 false
 */
function playAlertBeep(times) {
  const ready = alertAudio !== null && alertAudio.state === 'running';
  if (!ready) {
    return false;
  }
  const first = alertAudio.currentTime + 0.05;
  for (let i = 0; i < times; i++) {
    const at = first + i * ALERT_BEEP_GAP_S;
    const tone = alertAudio.createOscillator();
    const volume = alertAudio.createGain();
    tone.type = 'sine';
    tone.frequency.value = 880;
    // 音量快速升上去再降下來，開頭結尾才不會有「啪」一聲
    volume.gain.setValueAtTime(0.0001, at);
    volume.gain.exponentialRampToValueAtTime(0.5, at + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.0001, at + ALERT_BEEP_S);
    tone.connect(volume);
    volume.connect(alertAudio.destination);
    tone.start(at);
    tone.stop(at + ALERT_BEEP_S);
  }
  return true;
}

/**
 * 蓋上全螢幕提醒層（連手機的底部列一起蓋住），點任何地方或按 Esc 關掉，焦點回到原本的地方。
 *
 * @param {{kind: string, icon: string, title: string, go: string, note: string}} due turnAlertOf 的結果，不可以是 null
 * @return {void}
 * ⚠ 上一個提醒還沒關（例如「快輪到你了」沒點掉就輪到了）時直接換成新的
 */
function showAlertLayer(due) {
  // 提醒優先：導覽開著就先關掉並切回原本的分頁，提醒關掉後焦點回到導覽前的地方（design D9）
  closeTour(true);
  let returnFocus = document.activeElement;
  if (alertOpen !== null) {
    returnFocus = alertOpen.returnFocus;
    alertOpen.node.remove();
  }
  const close = button('知道了', { look: 'primary' });
  close.classList.add('p-alert-close');
  const node = el('div', {
    className: 'p-alert is-' + due.kind, role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'p-alert-title', 'aria-describedby': 'p-alert-go p-alert-note',
  }, [
    icon(due.icon),
    el('p', { id: 'p-alert-title', className: 'p-alert-title', text: due.title }),
    el('p', { id: 'p-alert-go', className: 'p-alert-go', text: due.go }),
    el('p', { id: 'p-alert-note', className: 'p-alert-note', text: due.note }),
    close,
  ]);
  const dismiss = () => {
    node.remove();
    const isCurrent = alertOpen !== null && alertOpen.node === node;
    if (!isCurrent) {
      return;
    }
    const back = alertOpen.returnFocus;
    alertOpen = null;
    const canFocus = back !== null && back.isConnected && typeof back.focus === 'function';
    if (canFocus) {
      back.focus();
    }
    // 只有第一次讀到資料時被提醒擋下的導覽，等提醒關掉才開始；看過的不會再跳（design D9）。
    // 被頁首選單擋下的旗標是 false，等下次進到畫面（fix-page-tours-followups D1）
    if (tourAfterAlert && tourScreen !== null) {
      tourAfterAlert = false;
      maybeAutoStartTour(tourScreen.id, tourScreen.ctx);
    }
  };
  // 點按鈕、點空白處都會到這裡
  node.addEventListener('click', dismiss);
  node.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      // 擋掉瀏覽器預設的關閉要求：dismiss 會馬上開導覽，不擋的話同一下 Esc 會把剛開的導覽關掉（design D18 C4）
      event.preventDefault();
      dismiss();
      return;
    }
    // 提醒層只有一顆按鈕：Tab 不讓焦點跑到底下被蓋住的頁面
    if (event.key === 'Tab') {
      event.preventDefault();
    }
  });
  document.body.append(node);
  alertOpen = { node: node, returnFocus: returnFocus };
  close.focus();
}

/**
 * 該跳提醒而且還沒跳過時：蓋上提醒層、嗶幾聲（輪到你 3 聲、快輪到 2 聲），並記成跳過了。
 *
 * @param {string} name 賽程名稱，例：'2026 春季賽'
 * @param {object} mine myStatus 的結果
 * @return {void}
 * ⚠ 一跳出來就記，還沒點掉就重新整理也不會再跳（design D12）
 */
function showTurnAlertOnce(name, mine) {
  const due = turnAlertOf(name, mine);
  if (due === null) {
    return;
  }
  if (alertWasShown(due.id)) {
    return;
  }
  rememberAlertShown(due.id);
  showAlertLayer(due);
  let beeps = 2;
  if (due.kind === ALERT_TURN) {
    beeps = 3;
  }
  playAlertBeep(beeps);
}

start();
