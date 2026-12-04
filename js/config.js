/* SQL Lab v3.0 — 設定（Apps Script 網址、登入網域、章節、吉祥物） */
window.SQL_LAB_CONFIG = {
  VERSION: '3.3.0',
  GAS_URL: 'https://script.google.com/macros/s/AKfycbzko5AZFJUlparhPfnVYzO6r0uZkU9vP9z4uk1X0qnUnFB-LYzeUJIf7J0IryXVhpnnHQ/exec',
  GOOGLE_CLIENT_ID: '13333491283-9l610elv8e5vqglneb26nq9risf8i11a.apps.googleusercontent.com',
  ALLOWED_DOMAIN: 'frcss.edu.hk',
  TEACHER_EMAILS: ['cot@frcss.edu.hk'],
  ALLOWED_STUDENT_WHITELIST: {
    'co.zoee@gmail.com': '周同學'
  },
  STORAGE_KEYS: {
    USER: 'sql_lab_v2_user',
    SOLVED: 'sql_lab_v2_solved',
    STATS: 'sql_lab_v2_stats',
    THEME: 'sql_lab_v2_theme',
    CACHE_PREFIX: 'sql_lab_v2_cache_',
    PENDING_GRADES: 'sql_lab_v2_pending_grades',
    SESSION: 'sql_lab_v3_session',
    DRAFTS: 'sql_lab_v2_drafts',
    LOGIN_AT: 'sql_lab_v2_login_at',
    HARD_MODE: 'sql_lab_v2_hard_mode',
    BOOT_CACHE: 'sql_lab_v3_boot'
  },
  FETCH_TIMEOUT_MS: 30000,
  SESSION_MAX_MS: 2 * 60 * 60 * 1000,
  SESSION_WARN_BEFORE_MS: 5 * 60 * 1000,
  UPDATED_AT: '2026-12-05 12:00'
};

const CHAPTERS = [
  { id: 'ch1', name: '第 1 課 · 運用 SQL 管理數據', short: '第 1 課', unlocked: true },
  { id: 'ch2', name: '第 2 課 · SQL 運算符與函數', short: '第 2 課', unlocked: true },
  { id: 'ch3', name: '第 3 課 · 數據表之間的 SQL 操作', short: '第 3 課', unlocked: true },
  { id: 'ch4', name: '第 4 課 · 關聯式數據庫', short: '第 4 課', unlocked: true },
  { id: 'ch5', name: '第 5 課 · 數據庫設計與實體關係圖', short: '第 5 課', unlocked: true }
];

const MASCOT_ASSETS = {
  hero: 'assets/mascot/hero.gif',
  welcome: 'assets/mascot/oei-welcome.webp',
  cheer: 'assets/mascot/oei-cheer.webp',
  wink: 'assets/mascot/oei-wink.webp',
  question: 'assets/mascot/oei-question.webp',
  eureka: 'assets/mascot/oei-eureka.webp',
  alert: 'assets/mascot/oei-alert.webp',
  dizzy: 'assets/mascot/oei-dizzy.webp',
  victory: 'assets/mascot/oei-victory.webp',
  coding: 'assets/mascot/oei-coding.webp',
  sleep: 'assets/mascot/oei-sleep.webp',
  love: 'assets/mascot/oei-love.webp',
  run: 'assets/mascot/oei-run.webp'
};


const MASCOT_MESSAGES = {
  hero: '歡迎來到 SQL Lab！揀一課開始今日嘅 SQL 操練啦。',
  welcome: '你好！準備好挑戰今日嘅 SQL 查詢未？',
  coding: '執行緊你嘅 SQL 語句，即時檢查結果！',
  cheer: '答啱晒！條 SQL 寫得乾淨又準確！',
  victory: '太強啦！進度又向前推進一大步！',
  eureka: '用逐步拆解睇清每張表點樣一步步連接同篩選！',
  question: '語法好似有少少問題喎，睇下邊句漏咗關鍵字？',
  dizzy: '結果同預期仲爭少少，核對下 WHERE、GROUP BY 同排序！',
  alert: '記得唔好用 SELECT *，要明確列出欄位名稱呀！',
  wink: '小貼士：NULL 必須用 IS NULL，唔可以用 = NULL。',
  love: '多謝支持，繼續衝刺下一個課題！',
  run: '極速切換題目，一鼓作氣完成今課！'
};
