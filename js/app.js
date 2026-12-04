/* SQL Lab v3.0 — app.js（由 sqlcore / sql-engine / api / radar / dryrun / ui-app 合併；請勿單獨上載舊檔） */

/* ===== sqlcore.js ===== */
/* SQL Lab — SQLCORE v3.0
 * 前端（瀏覽器 sql.js）與後端（Apps Script sql-asm）共用的 SQL 工具：
 *   - 建立資料表、執行查詢（只准單一 SELECT / WITH）
 *   - 拆解子句（逐步拆解用）
 *   - 比對學生結果與標準答案結果（批改用）
 * 注意：此檔案會原封不動貼入 Apps Script（SqlCore.gs），請保持 ES2017 語法，不要用 ?. 或 ??。
 */
var SQLCORE = (function () {
  'use strict';

  /* ---------- 基本文字處理 ---------- */
  function stripComments(sql) {
    var s = String(sql || '');
    var out = '';
    var i = 0, n = s.length;
    while (i < n) {
      var c = s[i];
      if (c === "'" || c === '"' || c === '`') {
        var q = c, j = i + 1;
        while (j < n) {
          if (s[j] === q) { if (s[j + 1] === q) { j += 2; continue; } break; }
          j++;
        }
        out += s.slice(i, j + 1);
        i = j + 1;
        continue;
      }
      if (c === '-' && s[i + 1] === '-') {
        while (i < n && s[i] !== '\n') i++;
        out += ' ';
        continue;
      }
      if (c === '/' && s[i + 1] === '*') {
        var e = s.indexOf('*/', i + 2);
        i = e === -1 ? n : e + 2;
        out += ' ';
        continue;
      }
      out += c;
      i++;
    }
    return out;
  }

  function rep(ch, n) { var s = ''; for (var i = 0; i < n; i++) s += ch; return s; }

  // 把字串內容及括號內容換成 "_"（長度不變），方便用正則尋找最外層關鍵字
  function maskSql(sql) {
    var s = String(sql || '');
    var out = '';
    var depth = 0;
    var i = 0, n = s.length;
    while (i < n) {
      var c = s[i];
      if (c === "'" || c === '"' || c === '`') {
        var q = c, j = i + 1;
        while (j < n) {
          if (s[j] === q) { if (s[j + 1] === q) { j += 2; continue; } break; }
          j++;
        }
        var len = Math.min(n, j + 1) - i;
        var closed = j < n;
        if (depth > 0) out += rep('_', len);
        else out += q + rep('_', Math.max(0, len - (closed ? 2 : 1))) + (closed ? q : '');
        i += len;
        continue;
      }
      if (c === '(') { out += depth > 0 ? '_' : '('; depth++; i++; continue; }
      if (c === ')') { depth = Math.max(0, depth - 1); out += depth > 0 ? '_' : ')'; i++; continue; }
      out += depth > 0 ? '_' : c;
      i++;
    }
    return out;
  }

  function cleanSql(sql) {
    return stripComments(sql).replace(/　/g, ' ').replace(/[；]/g, ';').trim();
  }

  // 只准一條 SELECT / WITH 語句；回傳 { sql, error }
  function checkSingleSelect(sql) {
    var s = cleanSql(sql);
    if (!s) return { sql: '', error: 'EMPTY' };
    var m = maskSql(s);
    // 去掉尾部分號
    var end = m.length;
    while (end > 0 && /[\s;]/.test(m[end - 1])) end--;
    var body = s.slice(0, end);
    var mBody = m.slice(0, end);
    if (mBody.indexOf(';') !== -1) return { sql: body, error: 'MULTI' };
    if (/^\s*(INSERT|UPDATE|DELETE|DROP|CREATE|ALTER|REPLACE|PRAGMA|ATTACH|DETACH|VACUUM|BEGIN|COMMIT|ROLLBACK|END|REINDEX|ANALYZE|SAVEPOINT|RELEASE|TRUNCATE|GRANT|REVOKE)\b/i.test(mBody)) return { sql: body, error: 'NOT_SELECT' };
    return { sql: body, error: '' };
  }

  /* ---------- 子句拆解 ---------- */
  var CLAUSE_RE = /\b(SELECT|FROM|WHERE|GROUP\s+BY|HAVING|ORDER\s+BY|LIMIT|UNION|INTERSECT|EXCEPT|WITH|WINDOW)\b/gi;

  function splitClauses(sql) {
    var s = checkSingleSelect(sql).sql;
    var m = maskSql(s);
    var hits = [];
    var r;
    CLAUSE_RE.lastIndex = 0;
    while ((r = CLAUSE_RE.exec(m))) hits.push({ kw: r[1].toUpperCase().replace(/\s+/g, ' '), at: r.index, len: r[0].length });
    var out = { ok: true, sql: s, select: '', distinct: false, from: '', where: '', groupBy: '', having: '', orderBy: '', limit: '' };
    if (!hits.length || hits[0].kw !== 'SELECT' || hits[0].at > 0 && s.slice(0, hits[0].at).trim()) { out.ok = false; return out; }
    var seen = {};
    for (var i = 0; i < hits.length; i++) {
      var h = hits[i];
      if (h.kw === 'UNION' || h.kw === 'INTERSECT' || h.kw === 'EXCEPT' || h.kw === 'WITH' || h.kw === 'WINDOW') { out.ok = false; out.setOp = true; return out; }
      if (seen[h.kw]) { out.ok = false; return out; }
      seen[h.kw] = true;
      var start = h.at + h.len;
      var stop = i + 1 < hits.length ? hits[i + 1].at : s.length;
      var text = s.slice(start, stop).trim();
      if (h.kw === 'SELECT') {
        var dm = text.match(/^(DISTINCT|ALL)\b\s*/i);
        if (dm) { out.distinct = /DISTINCT/i.test(dm[1]); text = text.slice(dm[0].length); }
        out.select = text;
      } else if (h.kw === 'FROM') out.from = text;
      else if (h.kw === 'WHERE') out.where = text;
      else if (h.kw === 'GROUP BY') out.groupBy = text;
      else if (h.kw === 'HAVING') out.having = text;
      else if (h.kw === 'ORDER BY') out.orderBy = text;
      else if (h.kw === 'LIMIT') out.limit = text;
    }
    // 子句次序必須正確（否則交由資料庫報錯）
    var order = ['SELECT', 'FROM', 'WHERE', 'GROUP BY', 'HAVING', 'ORDER BY', 'LIMIT'];
    var last = -1;
    for (var k = 0; k < hits.length; k++) {
      var p = order.indexOf(hits[k].kw);
      if (p < last) { out.ok = false; out.badOrder = true; return out; }
      last = p;
    }
    return out;
  }

  function splitTopLevel(text, sep) {
    var m = maskSql(text);
    var parts = [];
    var last = 0;
    for (var i = 0; i < m.length; i++) {
      if (m[i] === sep) { parts.push(text.slice(last, i).trim()); last = i + 1; }
    }
    parts.push(text.slice(last).trim());
    return parts.filter(function (x) { return x !== ''; });
  }

  // SELECT 欄位清單 → [{ expr, alias }]
  function parseSelectItems(selectText) {
    return splitTopLevel(selectText, ',').map(function (item) {
      var m = maskSql(item);
      var am = m.match(/\s+AS\s+([A-Za-z_一-鿿][\w一-鿿]*|"[^"]*"|`[^`]*`|'[^']*')\s*$/i);
      if (am) {
        var aliasRaw = item.slice(am.index).replace(/^\s+AS\s+/i, '').trim();
        return { expr: item.slice(0, am.index).trim(), alias: aliasRaw.replace(/^["'`]|["'`]$/g, ''), explicit: true };
      }
      // 隱含別名：AVG(x) avg_x  /  t.col alias
      var im = m.match(/^(.*[\w)\]"'])\s+([A-Za-z_][\w]*)\s*$/);
      if (im && !/\b(DESC|ASC|END|NULL|AND|OR|NOT)$/i.test(im[2]) && !/[+\-*/%<>=|]\s*$/.test(im[1])) {
        return { expr: item.slice(0, im[1].length).trim(), alias: im[2], explicit: true };
      }
      return { expr: item.trim(), alias: '', explicit: false };
    });
  }

  // ORDER BY 清單 → [{ expr, desc }]
  function parseOrderItems(orderText) {
    return splitTopLevel(orderText, ',').map(function (item) {
      var t = item.replace(/\s+NULLS\s+(FIRST|LAST)\s*$/i, '').replace(/\s+COLLATE\s+\w+\s*$/i, '');
      var desc = false;
      var dm = t.match(/\s+(ASC|DESC)\s*$/i);
      if (dm) { desc = dm[1].toUpperCase() === 'DESC'; t = t.slice(0, dm.index); }
      return { expr: t.trim(), desc: desc };
    });
  }

  // FROM 子句 → { base:{name,alias,raw}, joins:[{type, table:{...}, on}] , comma:[...] }
  var JOIN_RE = /\b((?:NATURAL\s+)?(?:LEFT|RIGHT|FULL|INNER|CROSS)?\s*(?:OUTER\s+)?JOIN)\b/gi;
  function parseTableRef(raw) {
    var t = raw.trim();
    if (/^\(/.test(t)) return { raw: t, sub: true, name: '', alias: (t.match(/\)\s*(?:AS\s+)?(\w+)\s*$/i) || [])[1] || '' };
    var m = t.match(/^([\w.]+)(?:\s+(?:AS\s+)?(\w+))?$/i);
    if (!m) return { raw: t, sub: true, name: '', alias: '' };
    return { raw: t, name: m[1].split('.').pop(), alias: m[2] || '' };
  }
  function parseFrom(fromText) {
    var m = maskSql(fromText);
    var hits = [];
    var r;
    JOIN_RE.lastIndex = 0;
    while ((r = JOIN_RE.exec(m))) hits.push({ type: r[1].toUpperCase().replace(/\s+/g, ' ').replace(' OUTER', '').trim(), at: r.index, len: r[0].length });
    var baseText = fromText.slice(0, hits.length ? hits[0].at : fromText.length);
    var baseParts = splitTopLevel(baseText, ',').map(parseTableRef);
    var res = { base: baseParts[0] || null, comma: baseParts.slice(1), joins: [] };
    for (var i = 0; i < hits.length; i++) {
      var seg = fromText.slice(hits[i].at + hits[i].len, i + 1 < hits.length ? hits[i + 1].at : fromText.length).trim();
      var sm = maskSql(seg);
      var onIdx = sm.search(/\bON\b/i);
      var usingIdx = sm.search(/\bUSING\b/i);
      var refText = seg, on = '', using = '';
      if (onIdx !== -1) { refText = seg.slice(0, onIdx); on = seg.slice(onIdx + 2).trim(); }
      else if (usingIdx !== -1) { refText = seg.slice(0, usingIdx); using = seg.slice(usingIdx + 5).trim().replace(/^\(|\)$/g, ''); }
      var type = hits[i].type === 'JOIN' ? 'INNER JOIN' : hits[i].type;
      res.joins.push({ type: type, table: parseTableRef(refText), on: on, using: using });
    }
    return res;
  }

  function hasAggregate(text) {
    return /\b(COUNT|SUM|AVG|MIN|MAX|GROUP_CONCAT|TOTAL)\s*\(/i.test(maskSqlKeepCalls(text));
  }
  // 遮掉字串但保留函數名稱
  function maskSqlKeepCalls(text) {
    return String(text || '').replace(/'(?:[^']|'')*'/g, "''");
  }

  /* ---------- 建立資料表 ---------- */
  function sqlLiteral(v) {
    if (v === null || v === undefined || v === '') return v === '' ? "''" : 'NULL';
    if (typeof v === 'number' && isFinite(v)) return String(v);
    if (typeof v === 'boolean') return v ? '1' : '0';
    return "'" + String(v).replace(/'/g, "''") + "'";
  }
  function quoteIdent(name) { return '"' + String(name).replace(/"/g, '""') + '"'; }

  // table: { columns:[{name,type}], rows:[{col:val}] }
  function buildCreateSql(tableName, table) {
    var cols = table.columns.map(function (c) { return quoteIdent(c.name) + ' ' + (c.type || 'TEXT'); });
    var sql = 'CREATE TABLE ' + quoteIdent(tableName) + ' (' + cols.join(', ') + ');';
    if (table.rows && table.rows.length) {
      sql += 'INSERT INTO ' + quoteIdent(tableName) + ' VALUES ' + table.rows.map(function (r) {
        return '(' + table.columns.map(function (c) { return sqlLiteral(Array.isArray(r) ? r[table.columns.indexOf(c)] : r[c.name]); }).join(',') + ')';
      }).join(',') + ';';
    }
    return sql;
  }

  /* ---------- 執行查詢 ---------- */
  // db: sql.js Database；回傳 { columns, rows(陣列), error }
  function runQuery(db, sql, opts) {
    opts = opts || {};
    var chk = checkSingleSelect(sql);
    if (chk.error === 'EMPTY') return { error: '請先輸入 SQL 語句。', code: 'EMPTY', columns: [], rows: [] };
    if (chk.error === 'MULTI') return { error: '每次只可執行一條 SQL 語句（請刪除多餘的分號後面內容）。', code: 'MULTI', columns: [], rows: [] };
    if (chk.error === 'NOT_SELECT' && !opts.allowAny) return { error: '本練習只接受 SELECT 查詢語句。', code: 'NOT_SELECT', columns: [], rows: [] };
    var maxRows = opts.maxRows || 2000;
    var stmt = null;
    try {
      stmt = db.prepare(chk.sql);
      var columns = stmt.getColumnNames();
      var rows = [];
      while (stmt.step()) {
        rows.push(stmt.get());
        if (rows.length > maxRows) { return { error: '結果超過 ' + maxRows + ' 筆，請檢查 JOIN 條件是否遺漏（可能出現笛卡兒積）。', code: 'TOO_MANY', columns: columns, rows: rows.slice(0, 50) }; }
      }
      return { columns: columns, rows: rows, error: '' };
    } catch (e) {
      return { error: String(e && e.message || e), code: 'SQL', columns: [], rows: [] };
    } finally {
      try { if (stmt) stmt.free(); } catch (_) {}
    }
  }

  /* ---------- 值比較 ---------- */
  function isNumLike(v) {
    if (typeof v === 'number') return isFinite(v);
    if (typeof v !== 'string') return false;
    var t = v.trim();
    return t !== '' && /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(t);
  }
  function valEq(a, b) {
    if (a === null || a === undefined || b === null || b === undefined) return (a === null || a === undefined) && (b === null || b === undefined);
    if (isNumLike(a) && isNumLike(b) && (typeof a === 'number' || typeof b === 'number')) {
      var x = Number(a), y = Number(b);
      return Math.abs(x - y) <= 1e-6 * Math.max(1, Math.abs(x), Math.abs(y));
    }
    return String(a) === String(b);
  }
  function valKey(v) {
    if (v === null || v === undefined) return '∅';
    if (typeof v === 'number' || isNumLike(v)) {
      var n = Number(v);
      if (Math.abs(n) < 1e15) return 'n' + Number(n.toPrecision(9));
      return 'n' + n;
    }
    return 's' + String(v);
  }
  function rowKey(row) { return row.map(valKey).join('\u0001'); }
  // SQLite 排序規則：NULL < 數字 < 文字
  function sqliteCmp(a, b) {
    var ra = (a === null || a === undefined) ? 0 : (typeof a === 'number' ? 1 : 2);
    var rb = (b === null || b === undefined) ? 0 : (typeof b === 'number' ? 1 : 2);
    if (ra !== rb) return ra - rb;
    if (ra === 0) return 0;
    if (ra === 1) return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)) ? 0 : (a < b ? -1 : 1);
    return a === b ? 0 : (a < b ? -1 : 1);
  }

  function sameMultiset(rowsA, rowsB) {
    if (rowsA.length !== rowsB.length) return false;
    var cnt = {};
    rowsA.forEach(function (r) { var k = rowKey(r); cnt[k] = (cnt[k] || 0) + 1; });
    for (var i = 0; i < rowsB.length; i++) {
      var k = rowKey(rowsB[i]);
      if (!cnt[k]) return false;
      cnt[k]--;
    }
    return true;
  }
  function sameSequence(rowsA, rowsB) {
    if (rowsA.length !== rowsB.length) return false;
    for (var i = 0; i < rowsA.length; i++) {
      var a = rowsA[i], b = rowsB[i];
      if (a.length !== b.length) return false;
      for (var j = 0; j < a.length; j++) if (!valEq(a[j], b[j])) return false;
    }
    return true;
  }

  function normIdent(s) { return String(s || '').replace(/["`\[\]]/g, '').replace(/\s+/g, '').toUpperCase(); }

  // 把 ORDER BY 項目對應到輸出欄位位置；任何一項對應不到即回傳 null
  function mapOrderToColumns(modelSql, expColumns) {
    var cl = splitClauses(modelSql);
    if (!cl.ok || !cl.orderBy) return null;
    var items = parseOrderItems(cl.orderBy);
    var sel = parseSelectItems(cl.select);
    var colsU = expColumns.map(normIdent);
    var keys = [];
    for (var i = 0; i < items.length; i++) {
      var e = items[i].expr;
      var eU = normIdent(e);
      var idx = -1;
      if (/^\d+$/.test(e.trim())) idx = Number(e.trim()) - 1;
      if (idx < 0) idx = colsU.indexOf(eU);
      if (idx < 0) idx = colsU.indexOf(normIdent(e.split('.').pop()));
      if (idx < 0 && sel.length === expColumns.length) {
        for (var j = 0; j < sel.length; j++) {
          if (normIdent(sel[j].expr) === eU || normIdent(sel[j].expr.split('.').pop()) === normIdent(e.split('.').pop())) { idx = j; break; }
        }
      }
      if (idx < 0 || idx >= expColumns.length) return null;
      keys.push({ idx: idx, desc: items[i].desc });
    }
    return keys;
  }

  function isSortedBy(rows, keys) {
    for (var i = 1; i < rows.length; i++) {
      for (var k = 0; k < keys.length; k++) {
        var c = sqliteCmp(rows[i - 1][keys[k].idx], rows[i][keys[k].idx]);
        if (keys[k].desc) c = -c;
        if (c < 0) break;
        if (c > 0) return false;
      }
    }
    return true;
  }

  function wordIn(sql, word) {
    var re = new RegExp('(^|[^\\w])' + String(word).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^\\w]|$)', 'i');
    return re.test(String(sql || ''));
  }
  function normForRule(sql) {
    return cleanSql(sql).replace(/\s+/g, ' ').replace(/\s*([(),=<>])\s*/g, '$1').toUpperCase();
  }

  function parseRules(ruleStr) {
    var out = { require: [], forbid: [], exactOption: false, orderStrict: false };
    String(ruleStr || '').split(';').forEach(function (part) {
      var p = part.trim();
      if (!p) return;
      if (p.toLowerCase() === 'exact_option') { out.exactOption = true; return; }
      var i = p.indexOf(':');
      if (i < 0) return;
      var k = p.slice(0, i).trim().toLowerCase();
      var v = p.slice(i + 1).split(',').map(function (s) { return s.trim(); }).filter(Boolean);
      if (k === 'require') out.require = v;
      if (k === 'forbid') out.forbid = v;
      if (k === 'order_strict') out.orderStrict = /true/i.test(v.join(''));
    });
    return out;
  }

  /* ---------- 批改：比對學生結果與標準答案 ----------
   * stu / exp: { columns, rows }；ctx: { studentSql, modelSql, tables:[...], rules }
   * 回傳 { pass, code, msg, note }
   */
  function compareResults(stu, exp, ctx) {
    ctx = ctx || {};
    var studentSql = cleanSql(ctx.studentSql || '');
    var modelSql = cleanSql(ctx.modelSql || '');
    var rules = ctx.rules || { require: [], forbid: [] };

    // 規則：禁止 / 必須
    var nStu = normForRule(studentSql);
    for (var f = 0; f < (rules.forbid || []).length; f++) {
      var bad = rules.forbid[f];
      var badN = normForRule(bad);
      var hit = /^SELECT\s*\*$/i.test(bad.trim()) ? /\bSELECT\s+(DISTINCT\s+)?\*/i.test(studentSql) : nStu.indexOf(badN) !== -1;
      if (hit) return { pass: false, code: 'FORBID', msg: '此題不可使用「' + bad + '」，請明確列出所需欄位。' };
    }
    for (var q = 0; q < (rules.require || []).length; q++) {
      if (nStu.indexOf(normForRule(rules.require[q])) === -1) return { pass: false, code: 'REQUIRE', msg: '此題必須使用「' + rules.require[q] + '」。' };
    }

    // 欄位數目
    if (stu.columns.length !== exp.columns.length) {
      return { pass: false, code: 'COLS', msg: '輸出欄位數目不同：你輸出 ' + stu.columns.length + ' 欄，題目要求 ' + exp.columns.length + ' 欄。' };
    }

    // 欄位次序：若名稱可一一對應而次序不同，先重新排列
    var perm = null;
    var stuU = stu.columns.map(normIdent), expU = exp.columns.map(normIdent);
    var permNeeded = false;
    var tryPerm = expU.map(function (c) { return stuU.indexOf(c); });
    if (tryPerm.every(function (x, i) { return x >= 0 && tryPerm.indexOf(x) === i; })) {
      perm = tryPerm;
      permNeeded = perm.some(function (x, i) { return x !== i; });
    }
    var stuRows = stu.rows;
    if (permNeeded) stuRows = stu.rows.map(function (r) { return perm.map(function (p) { return r[p]; }); });

    // 別名：題目指定 AS 名稱的欄位必須同名
    var cl = splitClauses(modelSql);
    if (cl.ok) {
      var items = parseSelectItems(cl.select);
      if (items.length === exp.columns.length) {
        for (var a = 0; a < items.length; a++) {
          if (items[a].explicit) {
            var sIdx = permNeeded ? perm[a] : a;
            if (normIdent(stu.columns[sIdx]) !== normIdent(exp.columns[a])) {
              return { pass: false, code: 'ALIAS', msg: '第 ' + (a + 1) + ' 個輸出欄位要命名為 ' + exp.columns[a] + '（使用 AS ' + exp.columns[a] + '）。' };
            }
          }
        }
      }
    }

    // 筆數
    if (stuRows.length !== exp.rows.length) {
      return { pass: false, code: 'ROWS', msg: '資料筆數不同：你得出 ' + stuRows.length + ' 筆，題目要求 ' + exp.rows.length + ' 筆。' };
    }
    if (!sameMultiset(stuRows, exp.rows)) {
      return { pass: false, code: 'VALUES', msg: '筆數正確，但部分資料數值不同，請檢查條件、計算或 JOIN。' };
    }

    // 排序
    var modelOrdered = cl.ok ? Boolean(cl.orderBy) : /\bORDER\s+BY\b/i.test(maskSql(modelSql));
    if (modelOrdered && exp.rows.length > 1) {
      var stuCl = splitClauses(studentSql);
      var stuOrdered = stuCl.ok ? Boolean(stuCl.orderBy) : /\bORDER\s+BY\b/i.test(maskSql(studentSql));
      if (!stuOrdered) return { pass: false, code: 'ORDER_MISSING', msg: '資料正確，但題目要求排序，請加上 ORDER BY。' };
      var keys = rules.orderStrict ? null : mapOrderToColumns(modelSql, exp.columns);
      var okOrder = keys ? isSortedBy(stuRows, keys) : sameSequence(stuRows, exp.rows);
      if (!okOrder) return { pass: false, code: 'ORDER', msg: '資料正確，但排列次序不對（留意 ASC／DESC 及排序欄位）。' };
    }
    // 防硬編碼：必須查詢標準答案用到的資料表
    var needTables = (ctx.tables || []).filter(function (t) { return wordIn(modelSql, t); });
    for (var t = 0; t < needTables.length; t++) {
      if (!wordIn(studentSql, needTables[t])) return { pass: false, code: 'TABLE', msg: '查詢未有使用資料表 ' + needTables[t] + '。' };
    }
    if (/\b(UNION|INTERSECT|EXCEPT)\b/i.test(maskSql(studentSql)) && !/\b(UNION|INTERSECT|EXCEPT)\b/i.test(maskSql(modelSql))) {
      return { pass: false, code: 'SETOP', msg: '此題毋須使用 UNION／INTERSECT／EXCEPT。' };
    }

    return { pass: true, code: 'OK', msg: '結果完全正確。', note: permNeeded ? '欄位次序與題目不同，已接受；建議按題目次序列出欄位。' : '' };
  }

  /* ---------- 顯示 ---------- */
  function fmtVal(v) {
    if (v === null || v === undefined) return null;
    if (typeof v === 'number') {
      if (Number.isInteger(v)) return String(v);
      return String(Number(v.toPrecision(12)));
    }
    return String(v);
  }

  return {
    stripComments: stripComments,
    maskSql: maskSql,
    cleanSql: cleanSql,
    checkSingleSelect: checkSingleSelect,
    splitClauses: splitClauses,
    splitTopLevel: splitTopLevel,
    parseSelectItems: parseSelectItems,
    parseOrderItems: parseOrderItems,
    parseFrom: parseFrom,
    hasAggregate: hasAggregate,
    buildCreateSql: buildCreateSql,
    quoteIdent: quoteIdent,
    runQuery: runQuery,
    valEq: valEq,
    rowKey: rowKey,
    sqliteCmp: sqliteCmp,
    sameMultiset: sameMultiset,
    compareResults: compareResults,
    parseRules: parseRules,
    wordIn: wordIn,
    fmtVal: fmtVal
  };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = SQLCORE;
if (typeof window !== 'undefined') window.SQLCORE = SQLCORE;

/* ===== sql-engine.js ===== */
/* SQL Lab v3.0 — 瀏覽器 SQL 引擎（真正 SQLite：sql.js WebAssembly）＋ 逐步拆解資料
 * 只用作「執行預覽」及「逐步拆解」；正式批改一律由 Apps Script 伺服器執行。
 */
(function () {
  'use strict';
  var C = window.SQLCORE;
  var DB = window.SQL_LAB_DB || {};
  var state = { SQL: null, db: null, ready: null, error: '' };
  var TABLE_INDEX = {};
  Object.keys(DB).forEach(function (t) { TABLE_INDEX[t.toUpperCase()] = t; });

  function init() {
    if (state.ready) return state.ready;
    state.ready = new Promise(function (resolve) {
      if (typeof window.initSqlJs !== 'function') { state.error = 'SQL 引擎檔案未能載入'; resolve(false); return; }
      window.initSqlJs({ locateFile: function (f) { return 'vendor/' + f; } }).then(function (SQL) {
        state.SQL = SQL;
        var d = new SQL.Database();
        d.run(Object.keys(DB).map(function (t) { return C.buildCreateSql(t, DB[t]); }).join(''));
        d.run('PRAGMA query_only = 1;');
        state.db = d;
        resolve(true);
      }).catch(function (e) {
        state.error = 'SQL 引擎載入失敗：' + (e && e.message || e);
        resolve(false);
      });
    });
    return state.ready;
  }

  function isReady() { return Boolean(state.db); }

  function run(sql) {
    if (!state.db) return { error: state.error || 'SQL 引擎載入中，請稍候一秒再試。', code: 'LOADING', columns: [], rows: [] };
    return C.runQuery(state.db, sql, { maxRows: 1500 });
  }

  function q(name) { return C.quoteIdent(name); }
  function tableOf(name) { return TABLE_INDEX[String(name || '').toUpperCase()] || ''; }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function cellHtml(v) {
    var t = C.fmtVal(v);
    if (t === null) return '<td class="is-null">NULL</td>';
    return '<td' + (typeof v === 'number' ? ' class="is-num"' : '') + '>' + escapeHtml(t) + '</td>';
  }

  // columns: [name]；rows: [[...]] 或 [{col:val}]
  function renderTableHtml(columns, rows, opts) {
    opts = opts || {};
    var body = (rows || []).map(function (r) {
      var arr = Array.isArray(r) ? r : columns.map(function (c) { return r[c]; });
      return '<tr>' + arr.map(cellHtml).join('') + '</tr>';
    }).join('');
    if (!rows || !rows.length) body = '<tr class="empty-row"><td colspan="' + Math.max(1, columns.length) + '">（0 筆紀錄）</td></tr>';
    return '<div class="tbl-wrap' + (opts.compact ? ' is-compact' : '') + '"><table class="data-table"><thead><tr>' +
      columns.map(function (c) { return '<th>' + escapeHtml(c) + '</th>'; }).join('') +
      '</tr></thead><tbody>' + body + '</tbody></table></div>';
  }

  /* ==================== 中文錯誤提示 ==================== */
  function explainError(msg) {
    var e = String(msg || '');
    var low = e.toLowerCase();
    var m;
    if ((m = e.match(/no such column:\s*([\w.]+)/i))) return '找不到欄位「' + m[1] + '」：檢查拼寫、表別名（如 e.Salary），或是否漏了 JOIN 另一張表。';
    if ((m = e.match(/no such table:\s*([\w.]+)/i))) return '找不到資料表「' + m[1] + '」：請核對上方資料表名稱。';
    if ((m = e.match(/ambiguous column name:\s*([\w.]+)/i))) return '欄位「' + m[1] + '」同時存在於多張表，請加上表名或別名前綴（例如 a.' + m[1] + '）。';
    if (low.indexOf('misuse of aggregate') !== -1) return '聚合函數（COUNT／SUM／AVG…）不可放在 WHERE，應放在 HAVING（並配合 GROUP BY）。';
    if (low.indexOf('no such function') !== -1) return '函數名稱不存在，請檢查拼寫（例如 COUNT、SUM、AVG、ROUND、UPPER）。';
    if (low.indexOf('incomplete input') !== -1 || low.indexOf('unrecognized token') !== -1) return '語句未完成：檢查單引號 \'...\' 及括號 ( ) 是否成對。';
    if ((m = e.match(/near "([^"]*)": syntax error/i))) return '在「' + m[1] + '」附近有語法錯誤：檢查子句次序 SELECT → FROM → JOIN → WHERE → GROUP BY → HAVING → ORDER BY → LIMIT，以及逗號是否多了或少了。';
    if (low.indexOf('group by') !== -1 || low.indexOf('having') !== -1) return 'HAVING 必須配合 GROUP BY 使用，並放在 GROUP BY 之後。';
    if (low.indexOf('only one sql') !== -1 || low.indexOf('每次只可') !== -1) return '請只保留一條 SQL 語句。';
    return '請核對資料表名、欄位拼寫、單引號配對及子句次序。';
  }

  /* ==================== 逐步拆解（Dry-run）資料 ==================== */
  var SQL_ORDER = ['FROM', 'JOIN', 'WHERE', 'GROUP BY', 'HAVING', 'SELECT', 'DISTINCT', 'ORDER BY', 'LIMIT'];

  function refLabel(ref) { return ref.alias || ref.name; }

  function refCols(ref) {
    var t = tableOf(ref.name);
    if (!t) return null;
    return DB[t].columns.map(function (c) { return c.name; });
  }

  function projFor(refs, prefix) {
    var parts = [];
    var labels = [];
    for (var i = 0; i < refs.length; i++) {
      var cols = refCols(refs[i]);
      if (!cols || refs[i].sub) return null;
      var a = refLabel(refs[i]);
      cols.forEach(function (c) {
        var lab = prefix ? a + '.' + c : c;
        parts.push(q(a) + '.' + q(c) + ' AS ' + q(lab));
        labels.push(lab);
      });
    }
    return { sql: parts.join(', '), labels: labels };
  }

  function normKey(row, idxs) { return C.rowKey(idxs.map(function (i) { return row[i]; })); }

  function findColIdx(labels, expr) {
    var e = String(expr || '').replace(/["`\[\]\s]/g, '').toUpperCase();
    var tail = e.split('.').pop();
    var i;
    for (i = 0; i < labels.length; i++) if (labels[i].toUpperCase() === e) return i;
    var hits = [];
    for (i = 0; i < labels.length; i++) if (labels[i].toUpperCase().split('.').pop() === tail) hits.push(i);
    return hits.length === 1 ? hits[0] : (hits.length ? hits[0] : -1);
  }

  function parseEqOn(on) {
    var m = String(on || '').trim().match(/^\(?\s*([\w.]+)\s*=\s*([\w.]+)\s*\)?$/);
    return m ? [m[1], m[2]] : null;
  }

  function buildTrace(rawSql) {
    var chk = C.checkSingleSelect(rawSql);
    if (chk.error === 'EMPTY') return { ok: false, error: '請先輸入 SQL 語句。' };
    var full = run(rawSql);
    if (full.error) return { ok: false, error: full.error };
    var cl = C.splitClauses(chk.sql);
    var trace = { ok: true, sql: chk.sql, final: full, steps: [], written: [], simple: false };

    // 書寫次序（每個子句一行）
    function pushWritten(key, code) { trace.written.push({ key: key, code: code }); }

    if (!cl.ok) {
      // WITH / UNION 等：只顯示最終結果
      trace.simple = true;
      pushWritten('SELECT', chk.sql);
      trace.steps.push({ key: 'SELECT', kind: 'result', caption: '此語句結構較複雜（子查詢組合／UNION／WITH），直接顯示最終結果。', cols: full.columns, rows: full.rows });
      return trace;
    }

    var fromInfo = C.parseFrom(cl.from);
    var refs = [fromInfo.base].concat(fromInfo.comma).concat(fromInfo.joins.map(function (j) { return j.table; })).filter(Boolean);
    var multi = refs.length > 1;

    pushWritten('SELECT', 'SELECT ' + (cl.distinct ? 'DISTINCT ' : '') + cl.select);
    pushWritten('FROM', 'FROM ' + (fromInfo.base ? fromInfo.base.raw : '') + (fromInfo.comma.length ? ', ' + fromInfo.comma.map(function (r) { return r.raw; }).join(', ') : ''));
    fromInfo.joins.forEach(function (j) { pushWritten('JOIN', j.type + ' ' + j.table.raw + (j.on ? ' ON ' + j.on : (j.using ? ' USING (' + j.using + ')' : ''))); });
    if (cl.where) pushWritten('WHERE', 'WHERE ' + cl.where);
    if (cl.groupBy) pushWritten('GROUP BY', 'GROUP BY ' + cl.groupBy);
    if (cl.having) pushWritten('HAVING', 'HAVING ' + cl.having);
    if (cl.orderBy) pushWritten('ORDER BY', 'ORDER BY ' + cl.orderBy);
    if (cl.limit) pushWritten('LIMIT', 'LIMIT ' + cl.limit);

    var allProj = projFor(refs, multi);
    var fromSql = ' FROM ' + cl.from;
    var whereSql = cl.where ? ' WHERE ' + cl.where : '';

    /* ---- FROM ---- */
    var baseProj = fromInfo.base ? projFor([fromInfo.base], multi) : null;
    var curCols, curRows;
    if (baseProj) {
      var r0 = run('SELECT ' + baseProj.sql + ' FROM ' + fromInfo.base.raw);
      curCols = r0.columns; curRows = r0.rows;
      trace.steps.push({ key: 'FROM', kind: 'table', writtenIdx: 1, caption: '先讀入資料表 ' + fromInfo.base.name + '，共 ' + r0.rows.length + ' 筆紀錄。', tableName: fromInfo.base.name, cols: r0.columns, rows: r0.rows });
    } else {
      trace.steps.push({ key: 'FROM', kind: 'result', writtenIdx: 1, caption: '讀入 FROM 指定的資料來源。', cols: full.columns, rows: full.rows });
    }

    /* ---- 逗號連接（隱含 CROSS JOIN） ---- */
    var joinedRefs = fromInfo.base ? [fromInfo.base] : [];
    var fromSoFar = fromInfo.base ? fromInfo.base.raw : '';
    fromInfo.comma.forEach(function (ref) {
      joinedRefs.push(ref);
      fromSoFar += ', ' + ref.raw;
      var p = projFor(joinedRefs, true);
      if (!p) return;
      var rr = run('SELECT ' + p.sql + ' FROM ' + fromSoFar);
      var rightP = projFor([ref], true);
      var rightRows = rightP ? run('SELECT ' + rightP.sql + ' FROM ' + ref.raw) : { columns: [], rows: [] };
      trace.steps.push({
        key: 'JOIN', kind: 'join', writtenIdx: 1, joinType: 'CROSS JOIN',
        caption: '逗號 , 會把兩表每一列互相配對（交叉組合），共 ' + rr.rows.length + ' 筆；真正的配對條件要靠之後的 WHERE。',
        left: { cols: curCols, rows: curRows }, right: { name: ref.name, cols: rightRows.columns, rows: rightRows.rows },
        pairs: null, cols: rr.columns, rows: rr.rows
      });
      curCols = rr.columns; curRows = rr.rows;
    });

    /* ---- JOIN ---- */
    fromInfo.joins.forEach(function (j, ji) {
      var leftCols = curCols, leftRows = curRows;
      joinedRefs.push(j.table);
      fromSoFar += ' ' + j.type + ' ' + j.table.raw + (j.on ? ' ON ' + j.on : (j.using ? ' USING (' + j.using + ')' : ''));
      var p = projFor(joinedRefs, true);
      var rightP = projFor([j.table], true);
      var rr = p ? run('SELECT ' + p.sql + ' FROM ' + fromSoFar) : { columns: [], rows: [], error: 'x' };
      var rightRows = rightP ? run('SELECT ' + rightP.sql + ' FROM ' + j.table.raw) : { columns: [], rows: [] };
      var pairs = null, lk = -1, rk = -1;
      var eq = parseEqOn(j.on);
      if (!eq && j.using) { var u = j.using.split(',')[0].trim(); eq = [u, refLabel(j.table) + '.' + u]; }
      if (eq && leftCols && rightRows.columns.length) {
        var rLabel = refLabel(j.table).toUpperCase();
        var a = eq[0], b = eq[1];
        if (a.toUpperCase().indexOf(rLabel + '.') === 0) { var tmp = a; a = b; b = tmp; }
        lk = findColIdx(leftCols, a);
        rk = findColIdx(rightRows.columns, b.indexOf('.') === -1 ? refLabel(j.table) + '.' + b : b);
        if (lk >= 0 && rk >= 0) {
          pairs = [];
          leftRows.forEach(function (lr, li) {
            rightRows.rows.forEach(function (rrow, ri) {
              if (lr[lk] !== null && rrow[rk] !== null && C.valEq(lr[lk], rrow[rk])) pairs.push([li, ri]);
            });
          });
        }
      }
      var typeZh = { 'INNER JOIN': '內連接：只保留兩邊鍵值配對成功的紀錄', 'LEFT JOIN': '左連接：保留左表全部紀錄，配對不到的右表欄位補 NULL', 'RIGHT JOIN': '右連接：保留右表全部紀錄，配對不到的左表欄位補 NULL', 'FULL JOIN': '全外連接：兩表全部保留，配對不到的一方補 NULL', 'CROSS JOIN': '交叉連接：每列互相配對' }[j.type] || j.type;
      trace.steps.push({
        key: 'JOIN', kind: 'join', joinType: j.type, writtenIdx: 2 + ji,
        caption: typeZh + '。配對條件 ' + (j.on || j.using || '（無）') + '，結果 ' + rr.rows.length + ' 筆。',
        left: { cols: leftCols, rows: leftRows, keyIdx: lk },
        right: { name: j.table.name, cols: rightRows.columns, rows: rightRows.rows, keyIdx: rk },
        pairs: pairs, cols: rr.columns, rows: rr.rows, error: rr.error || ''
      });
      if (!rr.error) { curCols = rr.columns; curRows = rr.rows; }
    });

    var writtenIdxOf = function (key) {
      for (var i = 0; i < trace.written.length; i++) if (trace.written[i].key === key) return i;
      return -1;
    };

    /* ---- WHERE ---- */
    if (cl.where && allProj) {
      var rw = run('SELECT ' + allProj.sql + ', CASE WHEN (' + cl.where + ') THEN 1 ELSE 0 END AS "__keep"' + fromSql);
      if (!rw.error) {
        var keep = rw.rows.map(function (r) { return r[r.length - 1] === 1; });
        var rowsW = rw.rows.map(function (r) { return r.slice(0, -1); });
        var kept = keep.filter(Boolean).length;
        trace.steps.push({
          key: 'WHERE', kind: 'filter', writtenIdx: writtenIdxOf('WHERE'),
          caption: '逐列檢查條件 ' + cl.where + '：保留 ' + kept + ' 筆，篩走 ' + (keep.length - kept) + ' 筆。',
          cols: rw.columns.slice(0, -1), rows: rowsW, keep: keep
        });
        curCols = rw.columns.slice(0, -1);
        curRows = rowsW.filter(function (_, i) { return keep[i]; });
      } else {
        trace.steps.push({ key: 'WHERE', kind: 'note', writtenIdx: writtenIdxOf('WHERE'), caption: '篩選條件 ' + cl.where + '（此條件未能獨立顯示，請直接看最終結果）。', cols: [], rows: [] });
      }
    }

    /* ---- GROUP BY / 聚合 ---- */
    var grouped = Boolean(cl.groupBy);
    var aggOnly = !grouped && C.hasAggregate(cl.select);
    var groupInfo = null;
    if ((grouped || aggOnly) && allProj) {
      var gExprs = grouped ? C.splitTopLevel(cl.groupBy, ',') : [];
      var gSel = gExprs.map(function (g, i) { return '(' + g + ') AS "__g' + i + '"'; }).join(', ');
      var rg = run('SELECT ' + allProj.sql + (gSel ? ', ' + gSel : '') + fromSql + whereSql);
      var sumSql = 'SELECT ' + cl.select + (gSel ? ', ' + gSel : '') + ', COUNT(*) AS "__n"' +
        (cl.having ? ', CASE WHEN (' + cl.having + ') THEN 1 ELSE 0 END AS "__pass"' : '') + fromSql + whereSql + (grouped ? ' GROUP BY ' + cl.groupBy : '');
      var rs = run(sumSql);
      if (!rg.error && !rs.error) {
        var nCols = allProj.labels.length;
        var groups = [];
        var gIndex = {};
        var groupOf = rg.rows.map(function (r) {
          var keyVals = r.slice(nCols);
          var k = C.rowKey(keyVals);
          if (!(k in gIndex)) { gIndex[k] = groups.length; groups.push({ key: keyVals, count: 0, members: [] }); }
          var gi = gIndex[k];
          groups[gi].count++;
          groups[gi].members.push(r.slice(0, nCols));
          return gi;
        });
        if (aggOnly && !groups.length) groups.push({ key: [], count: 0, members: [] });
        // 合併每組的 SELECT 值及 HAVING 判定
        var selCount = rs.columns.length - gExprs.length - 1 - (cl.having ? 1 : 0);
        rs.rows.forEach(function (r) {
          var keyVals = r.slice(selCount, selCount + gExprs.length);
          var gi = aggOnly ? 0 : gIndex[C.rowKey(keyVals)];
          if (gi === undefined) return;
          groups[gi].sel = r.slice(0, selCount);
          groups[gi].pass = cl.having ? r[r.length - 1] === 1 : true;
        });
        groups.forEach(function (g) {
          g.label = aggOnly ? '全部紀錄' : g.key.map(function (v) { var t = C.fmtVal(v); return t === null ? 'NULL' : t; }).join(' · ');
        });
        // 依鍵值排序（SQLite 分組輸出次序）
        var order = groups.map(function (_, i) { return i; });
        if (grouped) order.sort(function (x, y) {
          for (var k = 0; k < gExprs.length; k++) { var c = C.sqliteCmp(groups[x].key[k], groups[y].key[k]); if (c) return c; }
          return 0;
        });
        var remap = {};
        order.forEach(function (old, ni) { remap[old] = ni; });
        groups = order.map(function (i) { return groups[i]; });
        groupOf = groupOf.map(function (g) { return remap[g]; });
        groupInfo = { exprs: gExprs, groups: groups, selCols: rs.columns.slice(0, selCount) };
        trace.steps.push({
          key: 'GROUP BY', kind: 'group', writtenIdx: grouped ? writtenIdxOf('GROUP BY') : 0,
          caption: grouped
            ? '按 ' + cl.groupBy + ' 把相同值的紀錄歸入同一組：共 ' + groups.length + ' 組。之後每組只會輸出一列。'
            : 'SELECT 內有聚合函數但沒有 GROUP BY：全部紀錄視為同一組，只輸出一列。',
          cols: rg.columns.slice(0, nCols), rows: rg.rows.map(function (r) { return r.slice(0, nCols); }),
          groupOf: groupOf, groups: groups, aggOnly: aggOnly, selCols: groupInfo.selCols
        });
        if (cl.having) {
          var passN = groups.filter(function (g) { return g.pass; }).length;
          trace.steps.push({
            key: 'HAVING', kind: 'having', writtenIdx: writtenIdxOf('HAVING'),
            caption: '以 HAVING ' + cl.having + ' 檢查每一組（不是每一列）：保留 ' + passN + ' 組，篩走 ' + (groups.length - passN) + ' 組。',
            groups: groups, selCols: groupInfo.selCols
          });
        }
      }
    }

    /* ---- SELECT ---- */
    var noOrder = 'SELECT ' + cl.select + fromSql + whereSql + (cl.groupBy ? ' GROUP BY ' + cl.groupBy : '') + (cl.having ? ' HAVING ' + cl.having : '');
    var selRes = run(noOrder);
    if (selRes.error) selRes = { columns: full.columns, rows: full.rows };
    var items = C.parseSelectItems(cl.select);
    if (groupInfo) {
      var passG = groupInfo.groups.filter(function (g) { return g.pass; });
      var inCols = (groupInfo.exprs.length ? groupInfo.exprs.map(function (e) { return e; }) : []).concat(['組內筆數']);
      trace.steps.push({
        key: 'SELECT', kind: 'project', writtenIdx: 0,
        caption: '每一組計算 SELECT 清單：' + cl.select + '，得出 ' + selRes.rows.length + ' 列。',
        inCols: inCols, inRows: passG.map(function (g) { return g.key.concat([g.count]); }), picked: [],
        cols: selRes.columns, rows: selRes.rows, grouped: true
      });
    } else {
      var picked = [];
      if (/^\s*\*\s*$/.test(cl.select)) picked = curCols.map(function (_, i) { return i; });
      else items.forEach(function (it) {
        if (/^\w+\.\*$/.test(it.expr)) {
          var pre = it.expr.split('.')[0].toUpperCase() + '.';
          curCols.forEach(function (c, i) { if (c.toUpperCase().indexOf(pre) === 0) picked.push(i); });
          return;
        }
        var idx = findColIdx(curCols, it.expr);
        if (idx >= 0) picked.push(idx);
        else curCols.forEach(function (c, i) { if (C.wordIn(it.expr, c.split('.').pop())) picked.push(i); });
      });
      trace.steps.push({
        key: 'SELECT', kind: 'project', writtenIdx: 0,
        caption: '只取出 SELECT 指定的欄位' + (items.some(function (i) { return i.explicit; }) ? '（AS 為欄位改名）' : '') + '：' + cl.select + '。',
        inCols: curCols, inRows: curRows, picked: picked, cols: selRes.columns, rows: selRes.rows
      });
    }
    var lastRows = selRes.rows, lastCols = selRes.columns;

    /* ---- DISTINCT ---- */
    if (cl.distinct) {
      var dRes = run('SELECT DISTINCT ' + noOrder.replace(/^SELECT\s+/i, ''));
      if (!dRes.error) {
        var seen = {};
        var dup = lastRows.map(function (r) { var k = C.rowKey(r); if (seen[k]) return true; seen[k] = true; return false; });
        trace.steps.push({
          key: 'DISTINCT', kind: 'distinct', writtenIdx: 0,
          caption: 'DISTINCT 移除完全相同的重複列：' + lastRows.length + ' → ' + dRes.rows.length + ' 列。',
          cols: lastCols, rows: lastRows, dup: dup
        });
        lastRows = dRes.rows;
      }
    }

    /* ---- ORDER BY ---- */
    if (cl.orderBy) {
      var oRes = run('SELECT ' + (cl.distinct ? 'DISTINCT ' : '') + noOrder.replace(/^SELECT\s+/i, '') + ' ORDER BY ' + cl.orderBy);
      if (!oRes.error) {
        var ords = C.parseOrderItems(cl.orderBy);
        trace.steps.push({
          key: 'ORDER BY', kind: 'order', writtenIdx: writtenIdxOf('ORDER BY'),
          caption: '按 ' + ords.map(function (o) { return o.expr + (o.desc ? '（由大至小 DESC）' : '（由小至大 ASC）'); }).join('，再按 ') + ' 重新排列。',
          cols: oRes.columns, before: lastRows, rows: oRes.rows,
          keyCols: ords.map(function (o) { return findColIdx(oRes.columns, o.expr); })
        });
        lastRows = oRes.rows;
      }
    }

    /* ---- LIMIT ---- */
    if (cl.limit) {
      trace.steps.push({
        key: 'LIMIT', kind: 'limit', writtenIdx: writtenIdxOf('LIMIT'),
        caption: 'LIMIT ' + cl.limit + '：只保留排在最前的紀錄，最終輸出 ' + full.rows.length + ' 列。',
        cols: full.columns, before: lastRows, rows: full.rows
      });
    }

    trace.steps.forEach(function (s) { s.order = SQL_ORDER.indexOf(s.key); });
    return trace;
  }

  /* ==================== 語法上色（只包裝字元，不改動內容，可用於編輯器疊層） ==================== */
  var KW_CLAUSE = {
    SELECT: 'k-select', DISTINCT: 'k-select', FROM: 'k-from',
    JOIN: 'k-join', INNER: 'k-join', LEFT: 'k-join', RIGHT: 'k-join', FULL: 'k-join', OUTER: 'k-join', CROSS: 'k-join', NATURAL: 'k-join', ON: 'k-join', USING: 'k-join',
    WHERE: 'k-where', GROUP: 'k-group', HAVING: 'k-having', ORDER: 'k-order', ASC: 'k-order', DESC: 'k-order', LIMIT: 'k-limit', OFFSET: 'k-limit'
  };
  var KW_OTHER = /^(AS|AND|OR|NOT|IN|IS|NULL|LIKE|BETWEEN|CASE|WHEN|THEN|ELSE|END|EXISTS|ALL|ANY|UNION|INTERSECT|EXCEPT|WITH|COUNT|SUM|AVG|MIN|MAX|ROUND|UPPER|LOWER|LENGTH|SUBSTR|ABS|COALESCE|IFNULL|CAST|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|TABLE|VIEW|DROP|ALTER|PRIMARY|KEY|FOREIGN|REFERENCES|CHECK|DEFAULT|UNIQUE|INDEX|TRUE|FALSE)$/;
  function highlight(sql) {
    var s = String(sql == null ? '' : sql);
    var re = /(--[^\n]*)|('(?:[^']|'')*'?)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_][A-Za-z0-9_]*)|([\s\S])/g;
    var out = '';
    var prev = '';
    var m;
    while ((m = re.exec(s))) {
      if (m[1]) out += '<span class="k-cm">' + escapeHtml(m[1]) + '</span>';
      else if (m[2]) out += '<span class="k-str">' + escapeHtml(m[2]) + '</span>';
      else if (m[3]) out += '<span class="k-num">' + m[3] + '</span>';
      else if (m[4]) {
        var u = m[4].toUpperCase();
        var cls = KW_CLAUSE[u];
        if (u === 'BY') cls = prev === 'GROUP' ? 'k-group' : (prev === 'ORDER' ? 'k-order' : 'k-kw');
        if (!cls && KW_OTHER.test(u)) cls = 'k-kw';
        out += cls ? '<span class="' + cls + '">' + escapeHtml(m[4]) + '</span>' : escapeHtml(m[4]);
        prev = u;
      } else out += escapeHtml(m[5]);
    }
    return out;
  }

  window.SQL_LAB_ENGINE = {
    init: init,
    isReady: isReady,
    run: run,
    buildTrace: buildTrace,
    renderTableHtml: renderTableHtml,
    explainError: explainError,
    escapeHtml: escapeHtml,
    fmt: C.fmtVal,
    tableOf: tableOf,
    highlight: highlight
  };
})();

/* ===== api.js ===== */
/* SQL Lab v3.0 — 與 Apps Script 溝通
 * 登入：Google 一鍵登入取得 ID token → 伺服器驗證 → 發出 2 小時平台登入憑證（token）
 * 批改：一律由伺服器執行 SQL 比對；離線時暫存，連線後自動補交。
 */
(function () {
  'use strict';
  var CFG = window.SQL_LAB_CONFIG;
  var KEYS = CFG.STORAGE_KEYS;
  var listeners = { authExpired: null, flushed: null };

  function lsGet(key, fallback) {
    try { var raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch (_) { return fallback; }
  }
  function lsSet(key, val) {
    try { if (val === null || val === undefined) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(val)); } catch (_) {}
  }

  /* ---------- 登入狀態 ---------- */
  function getSession() {
    var s = lsGet(KEYS.SESSION, null);
    if (!s || !s.token || !s.user) return null;
    if (s.expiresAt && Date.now() > s.expiresAt) { lsSet(KEYS.SESSION, null); return null; }
    return s;
  }
  function setSession(s) { lsSet(KEYS.SESSION, s); }
  function clearSession() { lsSet(KEYS.SESSION, null); }

  function setSyncPill(status, label, tip) {
    var pill = document.getElementById('syncPill');
    if (!pill) return;
    pill.className = 'sync ' + (status || '');
    var t = pill.querySelector('.sync-text');
    if (t) t.textContent = label || '';
    pill.title = tip || label || '';
  }

  /* ---------- 傳送 ---------- */
  async function post(action, params, opts) {
    opts = opts || {};
    if (!CFG.GAS_URL) return { ok: false, offline: true, error: '未設定伺服器網址' };
    var s = getSession();
    var body = Object.assign({ action: action }, params || {});
    if (s && !body.token && !opts.noToken) body.token = s.token;
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, opts.timeout || CFG.FETCH_TIMEOUT_MS);
    try {
      var res = await fetch(CFG.GAS_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(body),
        redirect: 'follow',
        signal: ctrl.signal
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      var data = await res.json();
      if (data && data.authExpired && s) {
        clearSession();
        if (listeners.authExpired) listeners.authExpired();
      }
      return data;
    } catch (err) {
      return { ok: false, offline: true, error: err && err.name === 'AbortError' ? '連線逾時' : String(err && err.message || err) };
    } finally {
      clearTimeout(timer);
    }
  }

  /* ---------- 登入 ---------- */
  async function login(idToken) {
    setSyncPill('syncing', '登入中');
    var res = await post('login', { idToken: idToken }, { noToken: true });
    if (res && res.ok && res.token) {
      setSession({ token: res.token, expiresAt: res.expiresAt, user: res.user, loginAt: Date.now() });
      lsSet(KEYS.BOOT_CACHE, { email: res.user.email, data: res, ts: Date.now() });
      setSyncPill('ok', '已同步');
    } else {
      setSyncPill('local', '本機');
    }
    return res;
  }

  function cachedBoot() {
    var s = getSession();
    var c = lsGet(KEYS.BOOT_CACHE, null);
    if (!c) return null;
    if ((s ? s.user.email : '') !== (c.email || '')) return null;
    return c.data;
  }

  async function bootstrap() {
    setSyncPill('syncing', '同步中');
    var res = await post('bootstrap', {});
    if (res && res.ok) {
      var s = getSession();
      lsSet(KEYS.BOOT_CACHE, { email: s ? s.user.email : '', data: res, ts: Date.now() });
      setSyncPill('ok', s ? '已同步' : '訪客', s ? '進度已與 Google Sheet 同步' : '未登入：可以練習，但不會記錄分數');
      flushPending();
    } else {
      setSyncPill('local', '本機', '未能連接伺服器：' + ((res && res.error) || ''));
    }
    return res;
  }

  /* ---------- 批改 ---------- */
  function pendingList() { return lsGet(KEYS.PENDING_GRADES, []).filter(function (x) { return x && x.qid && x.v === 3; }); }

  function queuePending(email, qid, answer) {
    var list = pendingList().filter(function (x) { return !(x.qid === qid && x.email === email); });
    list.push({ v: 3, email: email, qid: qid, answer: answer, at: Date.now() });
    lsSet(KEYS.PENDING_GRADES, list.slice(-30));
  }

  async function grade(qid, answer) {
    var res = await post('grade', { qid: qid, answer: answer });
    var s = getSession();
    if (res && res.offline && s) {
      queuePending(s.user.email, qid, answer);
      setSyncPill('local', '待補交', '已暫存 ' + pendingList().length + ' 份提交，連線後自動批改');
    } else if (res && res.ok && s) {
      if (res.recorded === false) {
        queuePending(s.user.email, qid, answer);
        setSyncPill('local', '待補交', res.recordError || '稍後補交');
      } else {
        setSyncPill('ok', '已同步', '最新提交已寫入 Google Sheet');
      }
    }
    return res;
  }

  var flushing = false;
  async function flushPending() {
    var s = getSession();
    if (!s || flushing) return;
    var list = pendingList().filter(function (x) { return x.email === s.user.email; });
    if (!list.length) return;
    flushing = true;
    var keep = pendingList().filter(function (x) { return x.email !== s.user.email; });
    var results = [];
    for (var i = 0; i < list.length; i++) {
      var r = await post('grade', { qid: list[i].qid, answer: list[i].answer });
      if (r && r.ok && r.recorded !== false) results.push(r);
      else keep.push(list[i]);
    }
    lsSet(KEYS.PENDING_GRADES, keep);
    flushing = false;
    if (keep.length) setSyncPill('local', '待補交', '尚有 ' + keep.length + ' 份提交未同步');
    else setSyncPill('ok', '已同步');
    if (results.length && listeners.flushed) listeners.flushed(results);
  }

  function teacherAnswer(qid) { return post('teacher_answer', { qid: qid }); }
  function batchGrade(qid, items) { return post('batch_grade', { qid: qid, items: items }, { timeout: 60000 }); }
  function studentProfile(email) { return post('student_profile', { email: email }); }

  var lastSec = 0;
  function logSecurityEvent(eventType, qid, detail) {
    var s = getSession();
    if (!s || s.user.isTeacher) return;
    if (Date.now() - lastSec < 5000) return;
    lastSec = Date.now();
    post('log_security_event', { eventType: String(eventType || ''), qid: String(qid || ''), detail: String(detail || '').slice(0, 120) });
  }

  /* ---------- Google 一鍵登入按鈕 ---------- */
  var gsiInited = false;
  var onCredential = null;
  function renderGoogleSignInBtn(theme, cb) {
    onCredential = cb;
    var wrap = document.getElementById('googleBtnWrap');
    if (!wrap) return;
    if (location.protocol === 'file:') {
      wrap.innerHTML = '<p class="gsi-note">以本機檔案開啟時 Google 不會顯示登入按鈕。上載到 GitHub Pages 後即可登入。</p>';
      return;
    }
    if (!(window.google && google.accounts && google.accounts.id)) {
      wrap.innerHTML = '<p class="gsi-note"><span class="spinner"></span>載入 Google 登入…</p>';
      clearTimeout(renderGoogleSignInBtn._t);
      renderGoogleSignInBtn._t = setTimeout(function () {
        var m = document.getElementById('loginModal');
        if (m && m.classList.contains('open')) renderGoogleSignInBtn(theme, cb);
      }, 500);
      return;
    }
    if (!gsiInited) {
      google.accounts.id.initialize({
        client_id: CFG.GOOGLE_CLIENT_ID,
        callback: function (resp) { if (onCredential && resp && resp.credential) onCredential(resp.credential); },
        hd: CFG.ALLOWED_DOMAIN,
        auto_select: false,
        cancel_on_tap_outside: true
      });
      gsiInited = true;
    }
    wrap.innerHTML = '';
    google.accounts.id.renderButton(wrap, { theme: theme === 'dark' ? 'filled_black' : 'outline', size: 'large', width: 300, shape: 'rectangular', text: 'signin_with', locale: 'zh_HK' });
  }

  function signOutGoogle() {
    clearSession();
    try { if (window.google && google.accounts && google.accounts.id) google.accounts.id.disableAutoSelect(); } catch (_) {}
  }

  function showLoginError(msg) {
    var el = document.getElementById('loginErrorMsg');
    if (!el) return;
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  window.SQL_LAB_API = {
    getSession: getSession,
    clearSession: clearSession,
    login: login,
    bootstrap: bootstrap,
    cachedBoot: cachedBoot,
    grade: grade,
    flushPending: flushPending,
    teacherAnswer: teacherAnswer,
    batchGrade: batchGrade,
    studentProfile: studentProfile,
    logSecurityEvent: logSecurityEvent,
    renderGoogleSignInBtn: renderGoogleSignInBtn,
    signOutGoogle: signOutGoogle,
    showLoginError: showLoginError,
    setSyncPill: setSyncPill,
    on: function (evt, fn) { listeners[evt] = fn; }
  };
})();

/* ===== radar.js ===== */
/* SQL Lab v3.0 — 能力雷達圖（SVG） */
(function () {
  'use strict';
  var CORE = [
    { label: 'SELECT 基本', tag: 'sel', view: 'graded', ch: 'ch1' },
    { label: 'WHERE 條件', tag: 'where', view: 'graded', ch: 'ch2' },
    { label: '排序／去重', tag: 'order', view: 'graded', ch: 'ch1' },
    { label: '分組聚合', tag: 'group', view: 'graded', ch: 'ch2' },
    { label: 'JOIN 連接', tag: 'join', view: 'graded', ch: 'ch3' }
  ];
  var ADV = [
    { label: 'HAVING', tag: 'having', view: 'dse', cat: 'syntax' },
    { label: '子查詢', tag: 'sub', view: 'dse', cat: 'join' },
    { label: '反連接', tag: 'left', view: 'dse', cat: 'join' },
    { label: '設計／完整性', tag: 'design', view: 'graded', ch: 'ch4' },
    { label: '綜合挑戰', tag: '*chal', view: 'challenge' }
  ];

  function compute(questions, isSolved, activeSet) {
    var pool = questions.filter(function (q) {
      return ((q.scope === 'graded' || q.scope === 'dse') && q.setGroup === activeSet) || q.scope === 'challenge';
    });
    function calc(defs) {
      return defs.map(function (d) {
        var m = pool.filter(function (q) {
          if (d.tag === '*chal') return q.scope === 'challenge';
          return (' ' + (q.tags || '') + ' ').indexOf(' ' + d.tag + ' ') !== -1;
        });
        var done = m.filter(isSolved).length;
        return { label: d.label, pct: m.length ? Math.round(done / m.length * 100) : 0, done: done, total: m.length, view: d.view, ch: d.ch || '', cat: d.cat || '' };
      });
    }
    return { core: calc(CORE), adv: calc(ADV) };
  }

  function draw(svgId, items, onPick) {
    var svg = document.getElementById(svgId);
    if (!svg) return;
    var W = 330, H = 240, cx = 165, cy = 122, R = 74, n = items.length;
    function pt(i, r) {
      var a = -Math.PI / 2 + 2 * Math.PI * i / n;
      return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
    }
    var h = '';
    [0.25, 0.5, 0.75, 1].forEach(function (f) {
      h += '<polygon points="' + items.map(function (_, i) { return pt(i, R * f).join(','); }).join(' ') + '" fill="none" stroke="var(--line)" stroke-width="1"/>';
    });
    items.forEach(function (_, i) {
      var p = pt(i, R);
      h += '<line x1="' + cx + '" y1="' + cy + '" x2="' + p[0] + '" y2="' + p[1] + '" stroke="var(--line)" stroke-width="1"/>';
    });
    var poly = items.map(function (it, i) { return pt(i, R * Math.max(0.04, it.pct / 100)).join(','); }).join(' ');
    h += '<polygon class="radar-shape" points="' + poly + '" fill="var(--blue)" fill-opacity=".28" stroke="var(--blue-ink)" stroke-width="1.6" stroke-linejoin="round"/>';
    items.forEach(function (it, i) {
      var p = pt(i, R * Math.max(0.04, it.pct / 100));
      h += '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="2.6" fill="var(--blue-ink)"/>';
    });
    items.forEach(function (it, i) {
      var p = pt(i, R + 20);
      var anchor = Math.abs(p[0] - cx) < 6 ? 'middle' : (p[0] > cx ? 'start' : 'end');
      h += '<g class="radar-axis" data-i="' + i + '" tabindex="0" role="button" aria-label="' + it.label + ' ' + it.pct + '%">' +
        '<text x="' + p[0] + '" y="' + (p[1] - 2) + '" text-anchor="' + anchor + '">' + it.label + '</text>' +
        '<text x="' + p[0] + '" y="' + (p[1] + 11) + '" text-anchor="' + anchor + '" style="font-family:var(--f-code);font-size:10px;fill:var(--muted)">' + it.done + '/' + it.total + '</text></g>';
    });
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.innerHTML = h;
    if (onPick) {
      svg.querySelectorAll('.radar-axis').forEach(function (g) {
        var fire = function () { onPick(items[Number(g.dataset.i)]); };
        g.addEventListener('click', fire);
        g.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fire(); } });
      });
    }
  }

  window.SQL_LAB_RADAR = { compute: compute, draw: draw };
})();

/* ===== dryrun.js ===== */
/* SQL Lab v3.0 — 逐步拆解播放器
 * 每一步都係「由上一步嘅資料出發，再做一個動作」：
 *   FROM 讀表 → JOIN 拉線配對 → WHERE 逐列掃描、篩走 → GROUP BY 同色歸組 → HAVING 逐組判定
 *   → SELECT 揀欄 → DISTINCT 去重 → ORDER BY 行列重新排位 → LIMIT 截取
 * 所有資料都來自瀏覽器內真正 SQLite 的部分查詢（見 sql-engine.js buildTrace）。
 */
(function () {
  'use strict';
  var E = window.SQL_LAB_ENGINE;
  var C = window.SQLCORE;
  var esc = E.escapeHtml;
  var GROUP_COLORS = ['#FF72B8', '#3FD8F5', '#FFA35C', '#45DFA0', '#B696FF', '#F0CF4A', '#7D97FF', '#FF8A80', '#9BE15D', '#E879F9'];
  var EXEC_ORDER = ['FROM', 'JOIN', 'WHERE', 'GROUP BY', 'HAVING', 'SELECT', 'DISTINCT', 'ORDER BY', 'LIMIT'];
  var MAX_ROWS = 60;

  var st = { trace: null, idx: 0, playing: false, speed: 1, timers: [], autoTimer: null, onError: null };
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function $(id) { return document.getElementById(id); }
  function cls(key) { return 'dr-c-' + String(key).replace(/\s+/g, '-'); }

  /* ---------- 計時（按播放速度縮放；換步時全部取消） ---------- */
  function later(ms, fn) {
    var t = setTimeout(fn, reduce ? 0 : ms / st.speed);
    st.timers.push(t);
    return t;
  }
  function clearTimers() {
    st.timers.forEach(clearTimeout);
    st.timers = [];
    clearTimeout(st.autoTimer);
  }
  function nextFrame(fn) { requestAnimationFrame(function () { requestAnimationFrame(fn); }); }

  /* ---------- 表格 ---------- */
  function td(v, extra) {
    var t = E.fmt(v);
    if (t === null) return '<td class="nul' + (extra ? ' ' + extra : '') + '">NULL</td>';
    return '<td class="' + (typeof v === 'number' ? 'num' : '') + (extra ? ' ' + extra : '') + '">' + esc(t) + '</td>';
  }
  // opts: { mark, swatch:[color], colClass(i), rowAttr(i), keyIdx, enter, rowKeys }
  function table(cols, rows, opts) {
    opts = opts || {};
    var shown = rows.slice(0, MAX_ROWS);
    var h = '<div class="dr-tbl-wrap"><table class="dr-tbl' + (opts.tinted ? ' tinted' : '') + '"><thead><tr>';
    if (opts.swatch) h += '<th class="gsw"></th>';
    if (opts.mark) h += '<th class="dr-mark"></th>';
    h += cols.map(function (c, i) { return '<th class="' + (opts.colClass ? opts.colClass(i) : '') + '">' + esc(c) + '</th>'; }).join('');
    h += '</tr></thead><tbody>';
    shown.forEach(function (r, i) {
      h += '<tr data-i="' + i + '"' + (opts.enter !== false ? ' class="enter" style="--i:' + Math.min(i, 16) + '"' : '') + '>';
      if (opts.swatch) h += '<td class="gsw"><i style="background:' + opts.swatch[i] + '"></i></td>';
      if (opts.mark) h += '<td class="dr-mark"><i></i></td>';
      r.forEach(function (v, j) {
        var c = opts.colClass ? opts.colClass(j) : '';
        if (opts.keyIdx === j) c += ' key';
        h += td(v, c.trim());
      });
      h += '</tr>';
    });
    if (!rows.length) h += '<tr><td colspan="' + (cols.length + (opts.mark ? 1 : 0) + (opts.swatch ? 1 : 0)) + '" class="dr-empty">（0 列）</td></tr>';
    h += '</tbody></table></div>';
    if (rows.length > MAX_ROWS) h += '<p class="dr-h">另有 ' + (rows.length - MAX_ROWS) + ' 列未顯示</p>';
    return h;
  }
  function rowsOf(scope) { return Array.prototype.slice.call(scope.querySelectorAll('tbody tr[data-i]')); }
  function settleRows(scope) { rowsOf(scope).forEach(function (tr) { tr.classList.remove('enter'); tr.style.removeProperty('--i'); }); }

  // FLIP：把 <tr> 搬到新位置，再用 transform 由舊位置滑過去
  function flip(tbody, orderedRows, dur) {
    var first = orderedRows.map(function (tr) { return tr.getBoundingClientRect().top; });
    orderedRows.forEach(function (tr) { tbody.appendChild(tr); });
    orderedRows.forEach(function (tr, i) {
      var d = first[i] - tr.getBoundingClientRect().top;
      tr.style.transition = 'none';
      tr.style.transform = d ? 'translateY(' + d + 'px)' : '';
    });
    tbody.getBoundingClientRect();
    orderedRows.forEach(function (tr, i) {
      tr.style.transition = 'transform ' + (dur / st.speed / 1000) + 's cubic-bezier(.65,0,.35,1) ' + (i * 18 / st.speed) + 'ms';
      tr.style.transform = '';
    });
  }

  function head(html) { return '<div class="dr-h">' + html + '</div>'; }

  /* ==================== 各步場景 ====================
   * 每個場景負責：畫出初始畫面 → 用 later() 排動作 → 回傳整個動畫需時（毫秒）
   */
  var SCENES = {};

  // Step 0：書寫次序 vs 執行次序
  SCENES.order = function (stage, trace) {
    var keys = [];
    trace.written.forEach(function (w) { if (keys.indexOf(w.key) === -1) keys.push(w.key); });
    var exec = keys.slice().sort(function (a, b) { return EXEC_ORDER.indexOf(a) - EXEC_ORDER.indexOf(b); });
    var item = function (k, n) {
      return '<div class="dr-order-item ' + cls(k) + (k === 'SELECT' ? ' is-select' : '') + '" data-k="' + k + '"><span class="n">' + n + '</span>' + k + '</div>';
    };
    stage.innerHTML = '<div class="dr-scene"><div class="dr-order">' +
      '<div class="dr-order-col"><h5>你寫的次序</h5><div class="dr-order-list">' + keys.map(function (k, i) { return item(k, i + 1); }).join('') + '</div></div>' +
      '<div class="dr-order-col"><h5>資料庫實際執行的次序</h5><div class="dr-order-list" id="drExecList">' + keys.map(function (k, i) { return item(k, i + 1); }).join('') + '</div></div>' +
      '</div><p class="dr-order-note">SELECT 雖然寫在第一行，但資料庫要先知道「由邊張表攞資料、篩走邊啲列、點樣分組」，所以 <b style="color:var(--kd-select)">SELECT 其實排喺 HAVING 之後</b>先執行。按「播放」逐步睇每個子句點樣改變資料。</p></div>';
    var list = stage.querySelector('#drExecList');
    var items = Array.prototype.slice.call(list.children);
    later(700, function () {
      var step = items[0].getBoundingClientRect().height + 6;
      items.forEach(function (el) {
        var from = keys.indexOf(el.dataset.k), to = exec.indexOf(el.dataset.k);
        el.style.transform = 'translateY(' + ((to - from) * step) + 'px)';
        el.querySelector('.n').textContent = to + 1;
      });
    });
    return 1700;
  };

  // FROM：讀入表
  SCENES.table = function (stage, s) {
    stage.innerHTML = '<div class="dr-scene">' + head('讀入 <b>' + esc(s.tableName) + '</b> <span class="dr-stat">' + s.rows.length + ' 列</span>') + table(s.cols, s.rows) + '</div>';
    return 400 + Math.min(s.rows.length, 16) * 45;
  };

  // JOIN：兩表之間拉線配對，再合併
  function pickCols(cols, keyIdx) {
    var out = [];
    if (keyIdx >= 0) out.push(keyIdx);
    for (var i = 0; i < cols.length && out.length < 3; i++) if (out.indexOf(i) === -1) out.push(i);
    return out;
  }
  SCENES.join = function (stage, s) {
    var L = s.left || { cols: [], rows: [] }, R = s.right || { cols: [], rows: [] };
    var lc = pickCols(L.cols, s.pairs ? L.keyIdx : -1), rc = pickCols(R.cols, s.pairs ? R.keyIdx : -1);
    var proj = function (rows, idxs) { return rows.map(function (r) { return idxs.map(function (i) { return r[i]; }); }); };
    var lMatched = {}, rMatched = {};
    (s.pairs || []).forEach(function (p) { lMatched[p[0]] = 1; rMatched[p[1]] = 1; });
    var mini = function (cols, rows, idxs, keyPos, name) {
      return '<div><p class="dr-tag">' + esc(name) + '</p>' + table(idxs.map(function (i) { return cols[i]; }), proj(rows, idxs), { keyIdx: keyPos, enter: true }) + '</div>';
    };
    var onText = s.joinType === 'CROSS JOIN' ? '每列 × 每列' : (s.caption.match(/配對條件 (.+?)，/) || [])[1] || '';
    stage.innerHTML = '<div class="dr-scene">' +
      head('<b>' + esc(s.joinType) + '</b> <span class="dr-stat" id="drPairStat">配對中…</span>') +
      '<div class="dr-join" id="drJoin">' +
      mini(L.cols, L.rows, lc, s.pairs ? 0 : -1, '左邊（目前結果）') +
      '<div class="dr-join-mid"><div class="dr-join-on">' + esc(onText) + '</div></div>' +
      mini(R.cols, R.rows, rc, s.pairs ? 0 : -1, '右邊 ' + (R.name || '')) +
      '<svg class="dr-join-svg" id="drJoinSvg"></svg></div>' +
      '<div id="drJoinOut"></div></div>';
    var wrap = stage.querySelector('#drJoin');
    var tables = wrap.querySelectorAll('.dr-tbl');
    var lRows = rowsOf(tables[0]), rRows = rowsOf(tables[1]);
    var t = 350 + Math.min(Math.max(L.rows.length, R.rows.length), 16) * 45;
    var pairs = (s.pairs || []).filter(function (p) { return p[0] < MAX_ROWS && p[1] < MAX_ROWS; });
    later(t, function () {
      settleRows(wrap);
      if (!s.pairs) return;
      var svg = stage.querySelector('#drJoinSvg');
      var box = wrap.getBoundingClientRect();
      var h = '';
      pairs.forEach(function (p, k) {
        var ra = lRows[p[0]].getBoundingClientRect(), rb = rRows[p[1]].getBoundingClientRect();
        var x1 = ra.right - box.left, y1 = ra.top + ra.height / 2 - box.top;
        var x2 = rb.left - box.left, y2 = rb.top + rb.height / 2 - box.top;
        var mx = (x1 + x2) / 2;
        var len = Math.ceil(Math.hypot(x2 - x1, y2 - y1) * 1.25);
        h += '<path class="dr-wire" data-k="' + k + '" style="--len:' + len + '" d="M' + x1 + ' ' + y1 + ' C' + mx + ' ' + y1 + ',' + mx + ' ' + y2 + ',' + x2 + ' ' + y2 + '"/>' +
          '<circle class="dr-wire-dot" data-k="' + k + '" cx="' + x1 + '" cy="' + y1 + '" r="3"/><circle class="dr-wire-dot" data-k="' + k + '" cx="' + x2 + '" cy="' + y2 + '" r="3"/>';
      });
      svg.innerHTML = h;
      lRows.forEach(function (tr, i) { if (!lMatched[i]) tr.classList.add('no-hit'); });
      rRows.forEach(function (tr, i) { if (!rMatched[i]) tr.classList.add('no-hit'); });
    });
    var per = Math.max(90, Math.min(220, 1400 / Math.max(1, pairs.length)));
    pairs.forEach(function (p, k) {
      later(t + 120 + k * per, function () {
        lRows[p[0]].classList.add('key-hit');
        rRows[p[1]].classList.add('key-hit');
        stage.querySelectorAll('[data-k="' + k + '"]').forEach(function (el) { el.classList.add('on'); });
        var stat = $('drPairStat');
        if (stat) stat.textContent = '配對 ' + (k + 1) + ' 對';
      });
    });
    var t2 = t + 200 + pairs.length * per + 350;
    later(t2, function () {
      var stat = $('drPairStat');
      if (stat) { stat.textContent = (s.pairs ? '配對 ' + s.pairs.length + ' 對 → ' : '') + '結果 ' + s.rows.length + ' 列'; stat.classList.add('ok'); }
      var out = stage.querySelector('#drJoinOut');
      var note = '';
      if (s.joinType === 'LEFT JOIN') note = '（左邊冇配對到的列都保留，右邊欄位補 NULL）';
      else if (s.joinType === 'RIGHT JOIN') note = '（右邊冇配對到的列都保留，左邊欄位補 NULL）';
      else if (s.joinType === 'FULL JOIN') note = '（兩邊冇配對到的列都保留，另一邊補 NULL）';
      else if (s.joinType === 'INNER JOIN') note = '（冇配對到的列會消失）';
      out.innerHTML = '<div class="dr-arrow">合併成一張表 ' + note + '</div>' + table(s.cols, s.rows);
    });
    return t2 + 300 + Math.min(s.rows.length, 16) * 45;
  };

  // WHERE：逐列掃描，標記 ✓／✗，再收起被篩走的列
  SCENES.filter = function (stage, s) {
    var kept = 0, dropped = 0;
    stage.innerHTML = '<div class="dr-scene">' + head('逐列檢查 <span class="dr-stat ok" id="drKeep">保留 0</span> <span class="dr-stat bad" id="drDrop">篩走 0</span>') +
      table(s.cols, s.rows, { mark: true }) + '</div>';
    var rows = rowsOf(stage);
    var t0 = 350 + Math.min(rows.length, 16) * 40;
    var per = Math.max(70, Math.min(260, 1800 / Math.max(1, rows.length)));
    later(t0, function () { settleRows(stage); });
    rows.forEach(function (tr, i) {
      later(t0 + i * per, function () {
        if (i > 0) rows[i - 1].classList.remove('scan');
        tr.classList.add('scan');
        var pass = s.keep[i];
        tr.classList.add(pass ? 'chk-pass' : 'chk-fail');
        tr.querySelector('.dr-mark i').textContent = pass ? '✓' : '✕';
        if (pass) kept++; else dropped++;
        $('drKeep').textContent = '保留 ' + kept;
        $('drDrop').textContent = '篩走 ' + dropped;
      });
    });
    var t1 = t0 + rows.length * per + 250;
    later(t1, function () { if (rows.length) rows[rows.length - 1].classList.remove('scan'); });
    later(t1 + 450, function () { rows.forEach(function (tr, i) { if (!s.keep[i]) tr.classList.add('gone'); }); });
    return t1 + 900;
  };

  // GROUP BY：同組同色 → 行列聚埋一齊 → 變成一組一張卡
  function groupCards(groups, selCols, opts) {
    opts = opts || {};
    return '<div class="dr-groups">' + groups.map(function (g, i) {
      var agg = (g.sel || []).map(function (v, j) {
        return '<div><span>' + esc(selCols[j]) + ' = </span>' + esc(E.fmt(v) === null ? 'NULL' : E.fmt(v)) + '</div>';
      }).join('');
      var members = (g.members || []).slice(0, 6).map(function (m) {
        return '<div class="dr-group-row">' + esc(m.slice(0, 3).map(function (v) { var t = E.fmt(v); return t === null ? 'NULL' : t; }).join(' · ')) + '</div>';
      }).join('');
      return '<div class="dr-group" data-g="' + i + '" style="--i:' + i + '">' +
        '<div class="dr-group-h"><span style="display:flex;align-items:center;gap:6px"><i class="sw" style="background:' + GROUP_COLORS[i % GROUP_COLORS.length] + '"></i>' + esc(g.label) + '</span>' +
        '<span class="dr-group-n">' + g.count + ' 列</span>' + (opts.verdict ? '<span class="dr-group-verdict">' + (g.pass ? '保留' : '篩走') + '</span>' : '') + '</div>' +
        (opts.members === false ? '' : '<div class="dr-group-rows">' + members + ((g.members || []).length > 6 ? '<div class="dr-group-row">…</div>' : '') + '</div>') +
        (agg ? '<div class="dr-group-agg">' + agg + '</div>' : '') + '</div>';
    }).join('') + '</div>';
  }

  SCENES.group = function (stage, s) {
    var colors = s.groupOf.map(function (g) { return GROUP_COLORS[g % GROUP_COLORS.length]; });
    stage.innerHTML = '<div class="dr-scene">' + head(s.aggOnly ? '全部列當作 <b>1 組</b>' : '按鍵值分組 <span class="dr-stat">' + s.groups.length + ' 組</span>') +
      '<div id="drGroupTbl">' + table(s.cols, s.rows, { swatch: colors }) + '</div><div id="drGroupCards"></div></div>';
    var tblBox = stage.querySelector('#drGroupTbl');
    var rows = rowsOf(tblBox);
    var t0 = 350 + Math.min(rows.length, 16) * 40;
    later(t0, function () { settleRows(tblBox); tblBox.querySelector('.dr-tbl').classList.add('tinted'); });
    later(t0 + 700, function () {
      var order = rows.slice().sort(function (a, b) {
        return (s.groupOf[Number(a.dataset.i)] - s.groupOf[Number(b.dataset.i)]) || (Number(a.dataset.i) - Number(b.dataset.i));
      });
      flip(tblBox.querySelector('tbody'), order, 650);
    });
    later(t0 + 1700, function () {
      tblBox.style.transition = 'opacity .3s';
      tblBox.style.opacity = '0';
    });
    later(t0 + 2000, function () {
      tblBox.remove();
      stage.querySelector('#drGroupCards').innerHTML = groupCards(s.groups, s.selCols || []);
    });
    return t0 + 2000 + s.groups.length * 80 + 450;
  };

  // HAVING：逐組判定
  SCENES.having = function (stage, s) {
    var passN = 0;
    stage.innerHTML = '<div class="dr-scene">' + head('逐組檢查 <span class="dr-stat ok" id="drKeep">保留 0 組</span> <span class="dr-stat bad" id="drDrop">篩走 0 組</span>') +
      groupCards(s.groups, s.selCols, { verdict: true, members: false }) + '</div>';
    var cards = stage.querySelectorAll('.dr-group');
    var t0 = 400 + s.groups.length * 80;
    var per = Math.max(180, Math.min(420, 1800 / Math.max(1, s.groups.length)));
    s.groups.forEach(function (g, i) {
      later(t0 + i * per, function () {
        cards[i].classList.add(g.pass ? 'pass' : 'fail');
        if (g.pass) passN++;
        $('drKeep').textContent = '保留 ' + passN + ' 組';
        $('drDrop').textContent = '篩走 ' + (i + 1 - passN) + ' 組';
      });
    });
    return t0 + s.groups.length * per + 500;
  };

  // SELECT：揀欄位 → 輸出
  SCENES.project = function (stage, s) {
    var picked = {};
    (s.picked || []).forEach(function (i) { picked[i] = 1; });
    stage.innerHTML = '<div class="dr-scene">' + head(s.grouped ? '每組計算一列' : '揀出 SELECT 需要的欄位') +
      '<div id="drProjIn">' + table(s.inCols, s.inRows) + '</div><div id="drProjOut"></div></div>';
    var inBox = stage.querySelector('#drProjIn');
    var n = s.inRows.length;
    var t0 = 300 + Math.min(n, 16) * 40;
    later(t0, function () {
      settleRows(inBox);
      if (s.grouped) return;
      var tbl = inBox.querySelector('.dr-tbl');
      tbl.querySelectorAll('tr').forEach(function (tr) {
        Array.prototype.forEach.call(tr.children, function (cell, j) {
          cell.classList.add(picked[j] ? 'col-pick' : 'col-drop');
        });
      });
    });
    var t1 = t0 + (s.grouped ? 300 : 1100);
    later(t1, function () {
      inBox.style.transition = 'opacity .3s';
      inBox.style.opacity = '0';
    });
    later(t1 + 300, function () {
      inBox.remove();
      stage.querySelector('#drProjOut').innerHTML = '<div class="dr-arrow">輸出 ' + s.rows.length + ' 列 × ' + s.cols.length + ' 欄</div>' + table(s.cols, s.rows);
    });
    return t1 + 300 + Math.min(s.rows.length, 16) * 45 + 400;
  };

  // DISTINCT：重複列變紅再收起
  SCENES.distinct = function (stage, s) {
    stage.innerHTML = '<div class="dr-scene">' + head('移除完全相同的列 <span class="dr-stat bad">重複 ' + s.dup.filter(Boolean).length + ' 列</span>') + table(s.cols, s.rows, { mark: true }) + '</div>';
    var rows = rowsOf(stage);
    var t0 = 300 + Math.min(rows.length, 16) * 40;
    later(t0, function () {
      settleRows(stage);
      rows.forEach(function (tr, i) {
        tr.classList.add(s.dup[i] ? 'chk-fail' : 'chk-pass');
        tr.querySelector('.dr-mark i').textContent = s.dup[i] ? '✕' : '✓';
      });
    });
    later(t0 + 900, function () { rows.forEach(function (tr, i) { if (s.dup[i]) tr.classList.add('gone'); }); });
    return t0 + 1500;
  };

  // ORDER BY：排序欄發光 → 每列滑到新位置
  SCENES.sort = function (stage, s) {
    var keyCols = (s.keyCols || []).filter(function (k) { return k >= 0; });
    stage.innerHTML = '<div class="dr-scene">' + head('按排序欄重新排列 <span class="dr-stat" id="drSortStat">排序前</span>') +
      table(s.cols, s.before, { colClass: function (j) { return keyCols.indexOf(j) !== -1 ? 'sort-key' : ''; } }) + '</div>';
    var tbody = stage.querySelector('tbody');
    var rows = rowsOf(stage);
    var t0 = 300 + Math.min(rows.length, 16) * 40;
    later(t0, function () {
      settleRows(stage);
      stage.querySelectorAll('.sort-key').forEach(function (c) { c.classList.add('col-pick'); });
    });
    later(t0 + 600, function () {
      var used = {};
      var keyOf = rows.map(function (tr) { return C.rowKey(s.before[Number(tr.dataset.i)]); });
      var ordered = [];
      s.rows.slice(0, MAX_ROWS).forEach(function (r) {
        var k = C.rowKey(r);
        for (var i = 0; i < rows.length; i++) {
          if (!used[i] && keyOf[i] === k) { used[i] = 1; ordered.push(rows[i]); break; }
        }
      });
      rows.forEach(function (tr, i) { if (!used[i]) ordered.push(tr); });
      flip(tbody, ordered, 800);
      var stat = $('drSortStat');
      if (stat) { stat.textContent = '已排序'; stat.classList.add('ok'); }
    });
    return t0 + 600 + 900 + rows.length * 18;
  };

  // LIMIT：截取頭幾列
  SCENES.limit = function (stage, s) {
    var n = s.rows.length;
    stage.innerHTML = '<div class="dr-scene">' + head('只保留最前 <b>' + n + '</b> 列') + table(s.cols, s.before, { mark: true }) + '</div>';
    var rows = rowsOf(stage);
    var t0 = 300 + Math.min(rows.length, 16) * 40;
    later(t0, function () {
      settleRows(stage);
      rows.forEach(function (tr, i) {
        tr.classList.add(i < n ? 'chk-pass' : 'chk-fail');
        tr.querySelector('.dr-mark i').textContent = i < n ? String(i + 1) : '✕';
      });
    });
    later(t0 + 900, function () { rows.forEach(function (tr, i) { if (i >= n) tr.classList.add('gone'); }); });
    return t0 + 1500;
  };

  SCENES.result = function (stage, s) {
    stage.innerHTML = '<div class="dr-scene">' + head('最終結果 <span class="dr-stat ok">' + s.rows.length + ' 列</span>') + table(s.cols, s.rows) + '</div>';
    return 500 + Math.min(s.rows.length, 16) * 45;
  };
  SCENES.note = function (stage) {
    stage.innerHTML = '<div class="dr-scene"><div class="dr-empty">此步驟未能獨立顯示。</div></div>';
    return 600;
  };

  var KIND_SCENE = { table: 'table', join: 'join', filter: 'filter', group: 'group', having: 'having', project: 'project', distinct: 'distinct', order: 'sort', limit: 'limit', result: 'result', note: 'note' };

  /* ==================== 外框：時間線、程式碼、旁白 ==================== */
  function renderTimeline() {
    var tr = st.trace;
    var nodes = [{ key: 'ORDER0', name: '次序' }].concat(tr.steps.map(function (s) { return { key: s.key, name: s.key }; }));
    var h = '<div class="dr-track"><div class="dr-track-fill" id="drTrackFill"></div></div>';
    nodes.forEach(function (n, i) {
      h += '<button class="dr-node ' + cls(n.key) + '" data-i="' + i + '"><span class="dr-node-dot">' + i + '</span><span class="dr-node-name">' + esc(n.name) + '</span></button>';
    });
    $('drTimeline').innerHTML = h;
    $('drTimeline').querySelectorAll('.dr-node').forEach(function (b) {
      b.addEventListener('click', function () { pause(); go(Number(b.dataset.i)); });
    });
  }

  function execNumberOfLine(li) {
    var tr = st.trace;
    for (var i = 0; i < tr.steps.length; i++) if (tr.steps[i].writtenIdx === li) return i + 1;
    return 0;
  }

  function renderCode() {
    var tr = st.trace;
    var h = '<div class="dr-hl" id="drHl"></div>';
    tr.written.forEach(function (w, i) {
      h += '<div class="dr-line ' + cls(w.key) + '" data-l="' + i + '"><span class="dr-badge">?</span><span class="dr-code-text">' + E.highlight(w.code) + '</span></div>';
    });
    $('drCodeLines').innerHTML = h;
  }

  function updateChrome() {
    var tr = st.trace, idx = st.idx, total = tr.steps.length;
    $('drTimeline').querySelectorAll('.dr-node').forEach(function (n, i) {
      n.classList.toggle('is-past', i < idx);
      n.classList.toggle('is-now', i === idx);
    });
    var fill = $('drTrackFill');
    if (fill) fill.style.width = (total ? idx / total * 100 : 0) + '%';

    var cur = idx > 0 ? tr.steps[idx - 1] : null;
    var activeLine = cur ? cur.writtenIdx : -1;
    var lines = $('drCodeLines').querySelectorAll('.dr-line');
    lines.forEach(function (ln, i) {
      var num = execNumberOfLine(i);
      var reached = num && num <= idx;
      ln.classList.toggle('is-done', Boolean(reached) && i !== activeLine);
      ln.classList.toggle('is-now', i === activeLine);
      ln.querySelector('.dr-badge').textContent = reached ? String(num) : (idx === 0 && num ? String(num) : '?');
    });
    var hl = $('drHl');
    if (hl) {
      var target = activeLine >= 0 ? lines[activeLine] : null;
      if (target) {
        hl.style.opacity = '1';
        hl.style.top = target.offsetTop + 'px';
        hl.style.height = target.offsetHeight + 'px';
      } else hl.style.opacity = '0';
    }
    var cap = $('drStepCaption');
    if (idx === 0) cap.innerHTML = '<span class="dr-caption-key dr-c-ORDER0">STEP 0</span>左邊係你寫嘅次序；數字係資料庫真正執行每一句嘅次序。';
    else cap.innerHTML = '<span class="dr-caption-key ' + cls(cur.key) + '">' + esc(cur.key) + '</span>' + esc(cur.caption);
    var btn = $('drPlayBtn');
    if (btn) btn.textContent = st.playing ? '暫停' : (idx >= total ? '重播' : '播放');
  }

  function go(i) {
    var tr = st.trace;
    if (!tr) return;
    clearTimers();
    st.idx = Math.max(0, Math.min(tr.steps.length, i));
    updateChrome();
    var stage = $('drVisualStage');
    stage.scrollTop = 0;
    var dur;
    if (st.idx === 0) dur = SCENES.order(stage, tr);
    else {
      var s = tr.steps[st.idx - 1];
      dur = (SCENES[KIND_SCENE[s.kind]] || SCENES.result)(stage, s);
    }
    if (st.playing) {
      if (st.idx >= tr.steps.length) {
        st.autoTimer = setTimeout(function () { st.playing = false; updateChrome(); }, (reduce ? 0 : dur / st.speed));
      } else {
        st.autoTimer = setTimeout(function () { go(st.idx + 1); }, (reduce ? 800 : dur / st.speed) + 1200 / st.speed);
      }
    }
  }

  function play() {
    if (!st.trace) return;
    st.playing = true;
    if (st.idx >= st.trace.steps.length) go(0);
    else go(st.idx + 1);
  }
  function pause() { st.playing = false; clearTimeout(st.autoTimer); updateChrome(); }

  function open(sql, opts) {
    opts = opts || {};
    if (!E.isReady()) {
      E.init().then(function (ok) { if (ok) open(sql, opts); else if (opts.onError) opts.onError('SQL 引擎未能載入'); });
      return false;
    }
    var tr = E.buildTrace(sql);
    if (!tr.ok) { if (opts.onError) opts.onError(tr.error); return false; }
    st.trace = tr;
    st.playing = false;
    $('drTitle').textContent = opts.title || '逐步拆解';
    renderTimeline();
    renderCode();
    $('dryRunModal').classList.add('open');
    document.body.style.overflow = 'hidden';
    nextFrame(function () {
      go(0);
      if (opts.autoplay !== false) later(1900, function () { if (st.idx === 0 && !st.playing) { st.playing = true; go(1); } });
    });
    return true;
  }

  function close() {
    clearTimers();
    st.playing = false;
    $('dryRunModal').classList.remove('open');
    document.body.style.overflow = '';
  }

  function isOpen() { return $('dryRunModal').classList.contains('open'); }

  function bind() {
    $('closeDryRunBtn').addEventListener('click', close);
    $('dryRunModal').addEventListener('click', function (e) { if (e.target.id === 'dryRunModal') close(); });
    $('drPrevBtn').addEventListener('click', function () { pause(); go(st.idx - 1); });
    $('drNextBtn').addEventListener('click', function () { pause(); go(st.idx + 1); });
    $('drReplayBtn').addEventListener('click', function () { st.playing = true; go(0); });
    $('drPlayBtn').addEventListener('click', function () { if (st.playing) pause(); else play(); });
    $('drSpeed').querySelectorAll('[data-speed]').forEach(function (b) {
      b.addEventListener('click', function () {
        st.speed = Number(b.dataset.speed) || 1;
        $('drSpeed').querySelectorAll('[data-speed]').forEach(function (x) { x.classList.toggle('is-active', x === b); });
      });
    });
    document.addEventListener('keydown', function (e) {
      if (!isOpen()) return;
      if (e.key === 'Escape') { close(); e.preventDefault(); }
      else if (e.key === 'ArrowRight') { pause(); go(st.idx + 1); e.preventDefault(); }
      else if (e.key === 'ArrowLeft') { pause(); go(st.idx - 1); e.preventDefault(); }
      else if (e.key === ' ') { if (st.playing) pause(); else play(); e.preventDefault(); }
    });
    window.addEventListener('resize', function () { if (isOpen()) updateChrome(); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind); else bind();

  window.SQL_LAB_DRYRUN = { open: open, close: close, isOpen: isOpen };
})();

/* ===== ui-app.js ===== */
/* SQL Lab v3.0 — 介面控制
 * 執行預覽：瀏覽器內 SQLite（sql-engine.js）
 * 提交批改：Apps Script 伺服器（api.js）— 前端完全沒有標準答案
 */
(function () {
  'use strict';
  var CFG = window.SQL_LAB_CONFIG;
  var KEYS = CFG.STORAGE_KEYS;
  var API = window.SQL_LAB_API;
  var E = window.SQL_LAB_ENGINE;
  var RADAR = window.SQL_LAB_RADAR;
  var DRY = window.SQL_LAB_DRYRUN;
  var DB = window.SQL_LAB_DB;
  var QUESTIONS = window.SQL_LAB_QUESTIONS;
  var Q_BY_ID = {};
  QUESTIONS.forEach(function (q) { Q_BY_ID[q.id] = q; });
  var esc = E.escapeHtml;

  function $(id) { return document.getElementById(id); }
  function showFatal(msg) {
    var bar = document.getElementById('fatalBar');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'fatalBar';
      bar.className = 'fatal-bar';
      document.body.appendChild(bar);
    }
    bar.textContent = msg;
  }
  function lsGet(k, d) { try { var r = localStorage.getItem(k); return r ? JSON.parse(r) : d; } catch (_) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} }

  var OVERLAY_BP = 1180;
  var session = API.getSession();

  var state = {
    view: 'home',
    theme: document.documentElement.getAttribute('data-theme') || 'light',
    user: session ? session.user : null,
    solved: {},
    stats: lsGet(KEYS.STATS, { attempts: 0, passed: 0 }),
    profile: null,
    inspect: null,
    boot: null,
    config: { activeSet: 'Set A', unlockedChapters: ['ch1', 'ch2', 'ch3', 'ch4', 'ch5'], gradedWeight: 0.6, extraWeight: 0.4 },
    activeSet: localStorage.getItem('sql_lab_v3_set') || 'Set A',
    activeChapter: 'ch1',
    extraCat: 'all',
    chalGrp: 'all',
    currentQId: 'G001A',
    sidebarOpen: window.innerWidth >= OVERLAY_BP && localStorage.getItem('sql_lab_v3_sidebar') !== '0',
    inspectorMode: 'combined',
    activeDataTab: '',
    mcqChoice: null,
    reorderPicked: [],
    lbMode: 'score',
    normStage: 'raw',
    joinIdx: 0,
    joinStep: 0,
    teacherShowAns: false,
    ansCache: {},
    drafts: lsGet(KEYS.DRAFTS, {}),
    undo: {},
    hardMode: localStorage.getItem(KEYS.HARD_MODE) === '1',
    grading: false
  };
  window.SQL_LAB_STATE = state;

  /* ==================== 已完成題目（按帳戶分開） ==================== */
  function solvedKey() { return KEYS.SOLVED + ':' + (state.user ? state.user.email : 'guest'); }
  function loadSolved() {
    var m = lsGet(solvedKey(), null);
    if (!m && !state.user) m = lsGet(KEYS.SOLVED, {}); // 舊版本機紀錄
    state.solved = m || {};
  }
  function saveSolved() { lsSet(solvedKey(), state.solved); }
  function pairOf(q) { return q.scope === 'challenge' ? q.id : q.id.replace(/[AB]$/, ''); }
  function solvedMap() { return state.inspect ? state.inspect.map : state.solved; }
  function isSolved(q) {
    var m = solvedMap();
    if (m[q.id]) return true;
    if (q.scope === 'challenge') return false;
    var other = q.id.replace(/A$/, '#').replace(/B$/, 'A').replace('#', 'B');
    return Boolean(m[other]);
  }
  function isDoneExact(id) { return Boolean(state.solved[id]); }

  /* ==================== 小工具 ==================== */
  var toastTimer = null;
  function toast(mood, msg) {
    var el = $('oeiToast');
    if (!el) return;
    $('oeiToastImg').src = MASCOT_ASSETS[mood] || MASCOT_ASSETS.welcome;
    $('oeiToastMsg').textContent = msg || MASCOT_MESSAGES[mood] || '';
    el.hidden = false;
    requestAnimationFrame(function () { el.classList.add('show'); });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); setTimeout(function () { el.hidden = true; }, 220); }, 2600);
  }

  function isNarrow() { return window.innerWidth < OVERLAY_BP; }
  function isPracticeView(v) { return v === 'graded' || v === 'dse' || v === 'challenge'; }
  function chapterUnlocked(ch) { return (state.user && state.user.isTeacher) || state.config.unlockedChapters.indexOf(ch) !== -1; }

  function openModal(id) { $(id).classList.add('open'); }
  function closeModal(id) { $(id).classList.remove('open'); }

  /* ==================== 主題 ==================== */
  function applyTheme() {
    document.documentElement.setAttribute('data-theme', state.theme);
    try { localStorage.setItem(KEYS.THEME, state.theme); } catch (_) {}
    $('themeIcon').innerHTML = state.theme === 'dark'
      ? '<circle cx="12" cy="12" r="4.5"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'
      : '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>';
  }

  /* ==================== 導覽 ==================== */
  function moveNavInk() {
    var active = document.querySelector('.topbar .nav-link.is-active');
    var ink = $('navInk');
    if (!active || !ink) return;
    ink.style.left = active.offsetLeft + 10 + 'px';
    ink.style.width = Math.max(0, active.offsetWidth - 20) + 'px';
  }

  function syncSidebar() {
    var cat = $('catalog');
    var bd = $('sidebarBackdrop');
    var narrow = isNarrow();
    cat.classList.toggle('collapsed', !narrow && !state.sidebarOpen);
    cat.classList.toggle('is-open', narrow && state.sidebarOpen);
    bd.classList.toggle('show', narrow && state.sidebarOpen && isPracticeView(state.view));
    $('catalogDrawerBtn').classList.toggle('is-on', state.sidebarOpen);
  }
  function toggleSidebar(force) {
    state.sidebarOpen = typeof force === 'boolean' ? force : !state.sidebarOpen;
    if (!isNarrow()) try { localStorage.setItem('sql_lab_v3_sidebar', state.sidebarOpen ? '1' : '0'); } catch (_) {}
    syncSidebar();
  }

  function switchView(v) {
    if (DRY && DRY.isOpen()) DRY.close();
    state.view = v;
    document.querySelectorAll('.view').forEach(function (el) { el.classList.remove('is-active'); });
    $(isPracticeView(v) ? 'view-practice' : 'view-' + v).classList.add('is-active');
    document.querySelectorAll('.nav-link').forEach(function (b) { b.classList.toggle('is-active', b.dataset.view === v); });
    $('sidebarToggle').classList.toggle('is-visible', isPracticeView(v));
    moveNavInk();
    if (isNarrow()) state.sidebarOpen = false;
    syncSidebar();
    window.scrollTo(0, 0);
    stopJoinPlay();
    try {
      if (v === 'home') renderHome();
      else if (isPracticeView(v)) {
        var pool = getPool();
        if (pool.length && !pool.some(function (q) { return q.id === state.currentQId; })) state.currentQId = pool[0].id;
        renderPractice();
      } else if (v === 'learn') renderLearn();
    } catch (err) {
      showFatal('顯示頁面時出錯：' + (err && err.message || err));
      console.error(err);
    }
  }

  /* ==================== 首頁 ==================== */
  function countPairs(scope) {
    var pairs = {};
    var done = {};
    QUESTIONS.forEach(function (q) {
      if (q.scope !== scope) return;
      var p = pairOf(q);
      pairs[p] = 1;
      if (solvedMap()[q.id]) done[p] = 1;
    });
    return { done: Object.keys(done).length, total: Object.keys(pairs).length };
  }

  function setRing(id, r, ratio) {
    var el = $(id);
    var c = 2 * Math.PI * r;
    el.style.strokeDasharray = c.toFixed(2);
    el.style.strokeDashoffset = (c * (1 - Math.max(0, Math.min(1, ratio)))).toFixed(2);
  }

  function renderHome() {
    var isTeacher = Boolean(state.user && state.user.isTeacher);
    $('homeTeacherBar').hidden = !isTeacher;
    if (isTeacher && state.boot && state.boot.students) {
      var sel = $('teacherStudentSelect');
      var cur = state.inspect ? state.inspect.email : '';
      sel.innerHTML = '<option value="">（我自己）</option>' + state.boot.students.map(function (s) {
        return '<option value="' + esc(s.email) + '">' + esc((s.cls ? s.cls + ' ' : '') + s.name) + ' · ' + s.points + ' XP</option>';
      }).join('');
      sel.value = cur;
    }
    var who = state.inspect ? state.inspect.profile : null;
    $('homeGreeting').textContent = who ? (who.name || who.email) + ' 的進度' : (state.user ? '你好，' + state.user.name : '今日練邊課？');
    $('homeEyebrow').textContent = who ? '老師檢視模式' : 'HKDSE ICT · 數據庫';

    var g = countPairs('graded'), d = countPairs('dse'), c = countPairs('challenge');
    var totalAll = g.total + d.total + c.total, doneAll = g.done + d.done + c.done;
    var snap = {
      all: { label: '總完成度', pct: totalAll ? Math.round(doneAll / totalAll * 100) : 0 },
      graded: { label: '計分練習', pct: g.total ? Math.round(g.done / g.total * 100) : 0 },
      dse: { label: '額外操練', pct: d.total ? Math.round(d.done / d.total * 100) : 0 },
      challenge: { label: '綜合挑戰', pct: c.total ? Math.round(c.done / c.total * 100) : 0 }
    };
    state.ringSnap = snap;
    setRing('ringOuter', 58, g.total ? g.done / g.total : 0);
    setRing('ringMid', 46, d.total ? d.done / d.total : 0);
    setRing('ringInner', 34, c.total ? c.done / c.total : 0);
    $('legGraded').textContent = g.done + ' / ' + g.total;
    $('legDse').textContent = d.done + ' / ' + d.total;
    $('legChal').textContent = c.done + ' / ' + c.total;
    $('barGraded').style.width = snap.graded.pct + '%';
    $('barDse').style.width = snap.dse.pct + '%';
    $('barChal').style.width = snap.challenge.pct + '%';
    focusRing(null);

    var gw = state.config.gradedWeight, ew = state.config.extraWeight;
    var gPct = g.total ? g.done / g.total * 100 : 0;
    var ePct = (d.total + c.total) ? (d.done + c.done) / (d.total + c.total) * 100 : 0;
    var prof = who || state.profile;
    var idx = prof && !state.inspect && prof.sqlIndex != null ? prof.sqlIndex : gPct * gw + ePct * ew;
    if (who) idx = who.sqlIndex;
    $('kpiIndex').textContent = Number(idx || 0).toFixed(1);
    $('kpiIndexHint').textContent = '計分 ' + Math.round(gw * 100) + '% ＋ 額外及挑戰 ' + Math.round(ew * 100) + '%';
    var acc = prof && prof.accuracy != null ? prof.accuracy : (!state.user && state.stats.attempts ? state.stats.passed / state.stats.attempts * 100 : null);
    $('kpiAcc').textContent = acc == null ? '--' : Math.round(acc) + '%';
    $('kpiAccHint').textContent = state.user || who ? '通過次數 ÷ 提交次數' : '本機紀錄（登入後同步）';
    $('kpiHw').textContent = prof && prof.homeworkAvg != null ? Number(prof.homeworkAvg).toFixed(1) : '--';
    $('kpiQuiz').textContent = prof && prof.quizAvg != null ? Number(prof.quizAvg).toFixed(1) : '--';

    var data = RADAR.compute(QUESTIONS, isSolved, state.activeSet);
    var avg = function (a) { return Math.round(a.reduce(function (s, x) { return s + x.pct; }, 0) / (a.length || 1)); };
    $('radarCoreAvg').textContent = avg(data.core) + '%';
    $('radarAdvAvg').textContent = avg(data.adv) + '%';
    var pick = function (it) {
      if (it.ch) state.activeChapter = it.ch;
      if (it.cat) state.extraCat = it.cat;
      switchView(it.view);
    };
    RADAR.draw('radarCore', data.core, pick);
    RADAR.draw('radarAdv', data.adv, pick);
    renderLeaderboard();
  }

  function focusRing(key) {
    var snap = state.ringSnap;
    if (!snap) return;
    var stage = $('ringStage');
    stage.classList.toggle('has-hover', Boolean(key));
    stage.querySelectorAll('.ring-arc').forEach(function (a) { a.classList.toggle('is-lit', a.dataset.ring === key); });
    document.querySelectorAll('.prog-row[data-ring]').forEach(function (r) { r.classList.toggle('is-lit', r.dataset.ring === key); });
    var info = snap[key || 'all'];
    $('ringPct').textContent = info.pct + '%';
    $('ringTag').textContent = info.label;
  }

  function renderLeaderboard() {
    var box = $('homeLeaderboardList');
    var lb = state.boot && state.boot.leaderboard;
    var list = lb ? (state.lbMode === 'score' ? lb.byScore : lb.bySolved) : [];
    if (!list || !list.length) {
      box.innerHTML = '<div class="lb-empty">' + (state.boot ? '暫時未有排名。登入並完成練習後就會出現。' : '連接伺服器後顯示排名。') + '</div>';
      return;
    }
    box.innerHTML = list.map(function (u, i) {
      var me = u.me || (state.user && u.email === state.user.email);
      return '<div class="lb-row' + (me ? ' is-me' : '') + '"><span class="lb-rank">' + (i + 1) + '</span>' +
        '<span class="lb-name">' + esc(u.name || '同學') + (u.cls ? '<span class="lb-cls">' + esc(u.cls) + '</span>' : '') + '</span>' +
        '<span class="lb-val">' + (state.lbMode === 'score' ? u.points + ' XP' : u.solved + ' 題') + '</span></div>';
    }).join('');
  }

  /* ==================== 雲端資料 ==================== */
  function applyBoot(boot) {
    if (!boot || !boot.ok) return;
    state.boot = boot;
    if (boot.config) {
      state.config = Object.assign(state.config, boot.config);
      if (!localStorage.getItem('sql_lab_v3_set') && boot.config.activeSet) setActiveSet(boot.config.activeSet, true);
    }
    if (boot.profile && state.user) {
      state.profile = boot.profile;
      var map = {};
      (boot.profile.solvedIds || []).forEach(function (id) { map[id] = Q_BY_ID[id] ? Q_BY_ID[id].xp : 1; });
      // 保留尚未補交成功的本機通過紀錄
      Object.keys(state.solved).forEach(function (id) { if (state.solved[id] === 'pending') map[id] = 'pending'; });
      state.solved = map;
      saveSolved();
    }
    refreshCurrentView();
  }

  function refreshCurrentView() {
    if (state.view === 'home') renderHome();
    else if (isPracticeView(state.view)) { renderCatalog(); renderStrip(); updateProgText(); }
  }

  async function syncCloud() {
    var cached = API.cachedBoot();
    if (cached) applyBoot(cached);
    var res = await API.bootstrap();
    if (res && res.ok) applyBoot(res);
  }

  /* ==================== 練習：題目池與目錄 ==================== */
  function getPool() {
    if (state.view === 'graded') return QUESTIONS.filter(function (q) { return q.scope === 'graded' && q.ch === state.activeChapter && q.setGroup === state.activeSet; });
    if (state.view === 'dse') return QUESTIONS.filter(function (q) { return q.scope === 'dse' && q.setGroup === state.activeSet && (state.extraCat === 'all' || q.ecat === state.extraCat); });
    if (state.view === 'challenge') return QUESTIONS.filter(function (q) { return q.scope === 'challenge' && (state.chalGrp === 'all' || q.cgrp === state.chalGrp); });
    return [];
  }
  function currentQ() { return Q_BY_ID[state.currentQId]; }

  var REPETITIVE = ['篩選高於門檻項目', '列出不重複分類', '分組統計筆數與總和', '篩選狀態並計平均值', '兩表連接與數值排序', '除錯：找出零關聯記錄', '高於整體平均水準篩選', '規範化雙表零記錄統計', '隱藏敏感數值欄位查詢', '指定分類熱門清單', '最高數值前 2 名', '各主體累計總值排行', '高頻活躍主體篩選', '指定狀態累計分析', '單筆最高紀錄追蹤'];
  // full=false：目錄用（重複的樣板字尾省略，只留情境名稱）
  function shortTitle(q, full) {
    var raw = String(q.title || '').trim();
    var m = raw.match(/^【([^】]+)】\s*(.+)$/);
    if (full) return m ? (m[1].trim() + ' · ' + m[2].trim()) : raw;
    var dom = m ? m[1].trim() : '';
    var sub = m ? m[2].trim() : raw;
    // 目錄精簡化：去除括號補充與冗長前綴
    sub = sub.replace(/[（(][^）)]*[）)]/g, '')
      .replace(/^(重組|填空|除錯|標量子查詢|相關子查詢|條件聚合|公開檢視|脫敏檢視|參照檢查|自連接|集合差集|集合交集|左連接|跨表|子表|父表)[:：]\s*/, '')
      .trim();
    if (sub.length > 9) sub = sub.slice(0, 9);
    if (!dom) return sub;
    if (dom.length > 6) dom = dom.slice(0, 6);
    if (REPETITIVE.indexOf(sub) !== -1) return dom;
    return dom + ' · ' + sub;
  }

  var CAT_FILTERS = {
    dse: { key: 'extraCat', items: [['all', '全部'], ['syntax', '語法'], ['join', '多表'], ['design', '綜合']] },
    challenge: { key: 'chalGrp', items: [['all', '全部'], ['concept', '概念'], ['sql', 'SQL'], ['erdnorm', 'ERD'], ['debug', '除錯']] }
  };

  function renderCatalogFilters() {
    var box = $('catalogFilters');
    var f = CAT_FILTERS[state.view];
    if (!f) { box.innerHTML = ''; return; }
    box.innerHTML = '<div class="seg seg-sm">' + f.items.map(function (it) {
      return '<button class="seg-btn' + (state[f.key] === it[0] ? ' is-active' : '') + '" data-f="' + it[0] + '">' + it[1] + '</button>';
    }).join('') + '</div>';
    box.querySelectorAll('[data-f]').forEach(function (b) {
      b.addEventListener('click', function () {
        state[f.key] = b.dataset.f;
        var pool = getPool();
        if (pool.length) state.currentQId = pool[0].id;
        renderPractice();
      });
    });
  }

  function itemHtml(q, n) {
    var done = isDoneExact(q.id);
    return '<button type="button" class="cat-item' + (q.id === state.currentQId ? ' active' : '') + '" data-qid="' + q.id + '" title="' + esc(shortTitle(q)) + '">' +
      '<span class="cat-num">' + n + '</span><span class="cat-text">' + esc(shortTitle(q)) + '</span><span class="cat-done">' + (done ? '✓' : '') + '</span></button>';
  }

  function renderCatalog() {
    var box = $('catalogList');
    var kw = ($('catalogSearch').value || '').trim().toLowerCase();
    var match = function (q) { return !kw || (q.title + ' ' + q.domain + ' ' + q.tables.join(' ') + ' ' + q.prompt).toLowerCase().indexOf(kw) !== -1; };
    var html = '';
    var titles = { graded: '計分練習 · ' + state.activeSet, dse: '額外操練 · ' + state.activeSet, challenge: '綜合挑戰' };
    $('catalogTitle').textContent = titles[state.view] || '題目目錄';
    if (state.view === 'graded') {
      var all = 0, allDone = 0;
      CHAPTERS.forEach(function (ch) {
        var qs = QUESTIONS.filter(function (q) { return q.scope === 'graded' && q.ch === ch.id && q.setGroup === state.activeSet; });
        var shown = qs.filter(match);
        if (kw && !shown.length) return;
        var done = qs.filter(function (q) { return isDoneExact(q.id); }).length;
        all += qs.length; allDone += done;
        var open = ch.id === state.activeChapter || Boolean(kw);
        var locked = !chapterUnlocked(ch.id);
        html += '<div class="cat-ch' + (open && !locked ? ' is-open' : '') + '" data-ch="' + ch.id + '">' +
          '<button type="button" class="cat-ch-head" data-opench="' + ch.id + '"' + (locked ? ' disabled title="老師未開放此課"' : '') + '>' +
          '<svg class="chev" viewBox="0 0 12 12" width="12" height="12"><path d="M4 2.5L7.5 6 4 9.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>' +
          '<span class="cat-ch-name">' + esc(ch.name) + '</span>' +
          (locked ? '<svg class="cat-ch-lock" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>'
            : '<span class="cat-ch-count' + (qs.length && done === qs.length ? ' is-done' : '') + '">' + done + '/' + qs.length + '</span>') +
          '</button><div class="cat-items"><div class="cat-items-in">' + shown.map(function (q) { return itemHtml(q, qs.indexOf(q) + 1); }).join('') + '</div></div></div>';
      });
      $('catalogCount').textContent = allDone + '/' + all;
    } else {
      var pool = getPool();
      var shownP = pool.filter(match);
      html = shownP.map(function (q) { return itemHtml(q, pool.indexOf(q) + 1); }).join('');
      $('catalogCount').textContent = pool.filter(function (q) { return isDoneExact(q.id); }).length + '/' + pool.length;
    }
    box.innerHTML = html || '<div class="cat-empty">找不到相符的題目</div>';
    box.querySelectorAll('[data-opench]').forEach(function (b) {
      b.addEventListener('click', function () {
        var ch = b.dataset.opench;
        var wrap = b.parentElement;
        if (ch === state.activeChapter && wrap.classList.contains('is-open') && !kw) { wrap.classList.remove('is-open'); return; }
        state.activeChapter = ch;
        document.querySelectorAll('.cat-ch').forEach(function (el) { el.classList.toggle('is-open', el.dataset.ch === ch); });
        var pool2 = getPool();
        if (pool2.length) selectQuestion(pool2[0].id, { keepCatalog: true });
      });
    });
    box.querySelectorAll('[data-qid]').forEach(function (b) {
      b.addEventListener('click', function () {
        var q = Q_BY_ID[b.dataset.qid];
        if (q.scope === 'graded' && q.ch !== state.activeChapter) state.activeChapter = q.ch;
        selectQuestion(q.id, { keepCatalog: true });
        if (isNarrow()) toggleSidebar(false);
      });
    });
  }

  function markCatalogActive() {
    document.querySelectorAll('#catalogList .cat-item').forEach(function (el) { el.classList.toggle('active', el.dataset.qid === state.currentQId); });
    var act = document.querySelector('#catalogList .cat-item.active');
    if (act) {
      var list = $('catalogList');
      var r = act.getBoundingClientRect(), lr = list.getBoundingClientRect();
      if (r.top < lr.top || r.bottom > lr.bottom) list.scrollTop += r.top - lr.top - lr.height / 2;
    }
  }

  function renderStrip() {
    var pool = getPool();
    var strip = $('qNumStrip');
    strip.innerHTML = pool.map(function (q, i) {
      return '<button type="button" class="q-chip' + (q.id === state.currentQId ? ' active' : '') + (isDoneExact(q.id) ? ' done' : '') + '" data-qid="' + q.id + '" title="' + esc(shortTitle(q)) + '">' + (i + 1) + '</button>';
    }).join('');
    strip.querySelectorAll('.q-chip').forEach(function (b) { b.addEventListener('click', function () { selectQuestion(b.dataset.qid, { keepCatalog: true }); }); });
    scrollStripToActive();
  }
  function syncStripRoll() {
    var strip = $('qNumStrip');
    var wrap = $('qStripWrap');
    var btnL = $('stripLeftBtn');
    var btnR = $('stripRightBtn');
    if (!strip || !wrap || !btnL || !btnR) return;
    var overflow = strip.scrollWidth > strip.clientWidth + 4;
    // 額外及綜合頁（或任何題號超出寬度時）啟用左右捲動按鈕
    var showRoll = overflow || state.view === 'dse' || state.view === 'challenge';
    wrap.classList.toggle('is-scrollable', showRoll);
    btnL.disabled = strip.scrollLeft <= 2;
    btnR.disabled = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 2;
  }
  function bindStripRollOnce() {
    var strip = $('qNumStrip');
    var btnL = $('stripLeftBtn');
    var btnR = $('stripRightBtn');
    if (!strip || strip.dataset.rollBound) return;
    strip.dataset.rollBound = '1';
    var step = function () { return Math.max(160, Math.round(strip.clientWidth * 0.72)); };
    if (btnL) btnL.addEventListener('click', function () { strip.scrollBy({ left: -step(), behavior: 'smooth' }); });
    if (btnR) btnR.addEventListener('click', function () { strip.scrollBy({ left: step(), behavior: 'smooth' }); });
    strip.addEventListener('scroll', syncStripRoll, { passive: true });
    strip.addEventListener('wheel', function (e) {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        strip.scrollLeft += e.deltaY;
      }
    }, { passive: false });
    window.addEventListener('resize', syncStripRoll, { passive: true });
  }
  function scrollStripToActive() {
    bindStripRollOnce();
    var strip = $('qNumStrip');
    var a = strip.querySelector('.q-chip.active');
    if (a) {
      var target = a.offsetLeft - strip.clientWidth / 2 + a.offsetWidth / 2;
      strip.scrollTo({ left: Math.max(0, target), behavior: 'smooth' });
    }
    requestAnimationFrame(syncStripRoll);
    setTimeout(syncStripRoll, 260);
  }
  function updateProgText() {
    var pool = getPool();
    var done = pool.filter(function (q) { return isDoneExact(q.id); }).length;
    var ch = CHAPTERS.find(function (c) { return c.id === state.activeChapter; });
    $('modeProgText').textContent = (state.view === 'graded' && ch ? ch.short + ' · ' : '') + done + '/' + pool.length + ' 完成';
  }

  function selectQuestion(id, opts) {
    opts = opts || {};
    state.currentQId = id;
    state.mcqChoice = null;
    state.reorderPicked = [];
    if (opts.keepCatalog) {
      markCatalogActive();
      renderStrip();
      updateProgText();
      renderQuestion();
    } else renderPractice();
  }

  function setActiveSet(set, silent) {
    if (state.activeSet === set) return;
    var oldPool = getPool();
    var oldIdx = oldPool.findIndex(function (q) { return q.id === state.currentQId; });
    var paired = String(state.currentQId).replace(/[AB]$/, set.slice(-1));
    state.activeSet = set;
    try { localStorage.setItem('sql_lab_v3_set', set); } catch (_) {}
    $('setBtnA').classList.toggle('is-active', set === 'Set A');
    $('setBtnB').classList.toggle('is-active', set === 'Set B');
    var pool = getPool();
    if (pool.length) {
      var p = pool.findIndex(function (q) { return q.id === paired; });
      state.currentQId = pool[p >= 0 ? p : Math.max(0, Math.min(oldIdx, pool.length - 1))].id;
    }
    if (!silent) {
      if (state.view === 'home') renderHome();
      else if (isPracticeView(state.view)) renderPractice();
    }
  }

  /* ==================== 練習：題目內容 ==================== */
  function inlineTokens(text) {
    var h = esc(String(text || ''));
    h = h.replace(/&#39;([^&<>]{1,40}?)&#39;/g, '<span class="p-code">\'$1\'</span>');
    h = h.replace(/\b([A-Z][A-Z0-9_]{2,}|[A-Z][a-z]+[A-Z][A-Za-z0-9_]*)\b/g, function (m) {
      if (/^(SQL|ERD|HKD|MB|KB|GB|VIP|IMAX|PK|FK|OK|NULL|NOT|AND|OR|IN|IS|AS|BY|ON|TO|ALL|ANY|ASC|DESC|1NF|2NF|3NF|DBMS|IELTS|NGO|HKID|URL|CSV|EVA|JJK|LIMIT|SELECT|WHERE|FROM|JOIN|HAVING|GROUP|ORDER|COUNT|SUM|AVG|MAX|MIN|DISTINCT|LEFT|RIGHT|INNER|FULL|UNION|EXCEPT|MINUS|VIEW|CHECK|DELETE|DROP|UPDATE|INSERT|ROLLBACK|COMMIT|INDEX|CREATE|BETWEEN|LIKE)$/.test(m)) return m;
      return '<span class="p-code">' + m + '</span>';
    });
    return h;
  }
  function splitOutsideParens(str, delims) {
    var out = [], buf = '', depth = 0;
    for (var i = 0; i < str.length; i++) {
      var ch = str[i];
      if (ch === '(' || ch === '（') depth++;
      else if ((ch === ')' || ch === '）') && depth > 0) depth--;
      if (depth === 0 && delims.indexOf(ch) !== -1) { if (buf.trim()) out.push(buf.trim()); buf = ''; }
      else buf += ch;
    }
    if (buf.trim()) out.push(buf.trim());
    return out;
  }
  function inlineTable(raw) {
    var bytes = Array.from(raw.matchAll(/([A-Za-z_][A-Za-z0-9_]*)\s*[（(]\s*(\d+\s*字節)\s*[）)]/g));
    if (bytes.length >= 2) {
      return { html: '<table class="prompt-mini"><thead><tr><th>欄位</th><th>大小</th></tr></thead><tbody>' + bytes.map(function (m) { return '<tr><td class="mono">' + esc(m[1]) + '</td><td>' + esc(m[2]) + '</td></tr>'; }).join('') + '</tbody></table>', text: raw };
    }
    var rec = raw.match(/表(?:數據)?[（(]([^）)]+[：:][^）)]+)[）)]/);
    if (rec) {
      var ents = rec[1].split(/[；;]/).map(function (s) { return s.trim(); }).filter(Boolean);
      if (ents.length >= 2) {
        return {
          html: '<table class="prompt-mini"><thead><tr><th>編號</th><th>紀錄</th></tr></thead><tbody>' + ents.map(function (e) {
            var p = e.split(/[：:]/);
            return '<tr><td class="mono">' + esc(p[0].trim()) + '</td><td>' + esc(p.slice(1).join(':').trim()) + '</td></tr>';
          }).join('') + '</tbody></table>',
          text: raw.replace(rec[0], '表（見下表）')
        };
      }
    }
    var pairs = raw.match(/表[（(]([^）)]+、[^）)]+)[）)]/);
    if (pairs) {
      var parsed = pairs[1].split('、').map(function (s) { return s.trim().match(/^([A-Za-z0-9_一-鿿]+)\s+(\d+(?:\.\d+)?)$/); }).filter(Boolean);
      if (parsed.length >= 2) {
        return { html: '<table class="prompt-mini"><thead><tr><th>項目</th><th>數值</th></tr></thead><tbody>' + parsed.map(function (m) { return '<tr><td>' + esc(m[1]) + '</td><td class="mono">' + esc(m[2]) + '</td></tr>'; }).join('') + '</tbody></table>', text: raw.replace(pairs[0], '表（見下表）') };
      }
    }
    var schemas = Array.from(raw.matchAll(/([A-Z][A-Z0-9_]{2,})\s*\(([^()]{6,})\)/g));
    if (schemas.length) {
      return { html: '<table class="prompt-mini"><thead><tr><th>資料表</th><th>欄位</th></tr></thead><tbody>' + schemas.map(function (m) { return '<tr><td class="mono">' + esc(m[1]) + '</td><td class="mono">' + esc(m[2]) + '</td></tr>'; }).join('') + '</tbody></table>', text: raw };
    }
    return { html: '', text: raw };
  }
  function promptHtml(q) {
    var t = inlineTable(String(q.prompt || '').trim());
    var raw = t.text;
    var sqlM = raw.match(/(SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM|CREATE\s+TABLE|ALTER\s+TABLE)\b[^。？\n]*?;/i);
    var sql = '';
    if (sqlM) { sql = sqlM[0].trim(); raw = raw.replace(sqlM[0], '【下方 SQL】').replace(/執行\s*【下方 SQL】\s*/g, '執行下方 SQL。'); }
    var sentences = raw.replace(/([。？！?])/g, '$1\n').split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
    var callout = '';
    if (sentences.length > 1) {
      var last = sentences[sentences.length - 1];
      if (/[？?]$/.test(last) || /^(以下哪項|請修正|請問|應如何|會回傳|會輸出|此查詢|此組合|該表|這屬於)/.test(last)) callout = sentences.pop();
    }
    var lead = '', bullets = [];
    if (sentences.length === 1) {
      var cl = splitOutsideParens(sentences[0], '；，');
      if (cl.length >= 3) {
        if (/^(在|連接|根據|參考|假設|若|如果|系統|以下|某|為)/.test(cl[0])) { lead = cl[0].replace(/[：:]+$/, '') + '：'; bullets = cl.slice(1); }
        else { lead = ''; bullets = cl; }
      } else lead = sentences[0];
    } else if (sentences.length > 1) {
      lead = sentences[0];
      sentences.slice(1).forEach(function (s) { splitOutsideParens(s, '；').forEach(function (x) { bullets.push(x); }); });
    }
    bullets = bullets.map(function (b) { return b.replace(/[。]+$/, ''); }).filter(Boolean);
    var h = '';
    if (lead) h += '<p class="prompt-lead">' + inlineTokens(lead) + '</p>';
    if (bullets.length) h += '<ul class="prompt-bullets">' + bullets.map(function (b) { return '<li>' + inlineTokens(b) + '</li>'; }).join('') + '</ul>';
    if (sql) h += '<pre class="code-block">' + E.highlight(sql) + '</pre>';
    h += t.html;
    if (callout) h += '<p class="prompt-callout">' + inlineTokens(callout) + '</p>';
    return h;
  }

  function qNumber(q) {
    var pool = getPool();
    var i = pool.findIndex(function (x) { return x.id === q.id; });
    return i >= 0 ? i + 1 : 1;
  }

  function renderPrompt(q) {
    var ch = CHAPTERS.find(function (c) { return c.id === q.ch; });
    var ecat = { syntax: '語法與函數', join: '多表與子查詢', design: '設計與綜合' };
    var head = state.view === 'graded' && ch ? ch.name : (state.view === 'dse' ? '額外操練 · ' + (ecat[q.ecat] || '') : '綜合挑戰 · ' + (q.typeLabel || ''));
    $('qTitleDisplay').textContent = head;
    $('wbPointsPill').textContent = '+' + q.xp + ' XP';
    var h = '<div class="q-head"><span class="q-no">Q' + qNumber(q) + '</span><span class="q-sub">' + esc(shortTitle(q)) + '</span><span class="q-type">' + esc(q.typeLabel || '') + '</span></div>' + promptHtml(q);
    if (state.teacherShowAns) h += '<div class="teacher-ans" id="teacherAnsBox"><div class="teacher-ans-label">標準答案（只限老師）</div><div class="muted"><span class="spinner"></span>讀取中…</div></div>';
    var area = $('wbPromptArea');
    area.innerHTML = h;
    area.parentElement.scrollTop = 0;
    if (state.teacherShowAns) loadTeacherAnswer(q);
  }

  async function loadTeacherAnswer(q) {
    var res = state.ansCache[q.id] || await API.teacherAnswer(q.id);
    if (res && res.ok) state.ansCache[q.id] = res;
    var box = $('teacherAnsBox');
    if (!box || state.currentQId !== q.id) return;
    if (!res || !res.ok) { box.innerHTML = '<div class="teacher-ans-label">標準答案</div><div class="muted">' + esc((res && res.error) || '未能讀取') + '</div>'; return; }
    var isMcq = q.type === 'mcq';
    var body = isMcq ? '<b>答案：' + esc(res.modelAnswer) + '</b>' : '<pre class="code-block">' + E.highlight(res.modelAnswer) + '</pre>';
    box.innerHTML = '<div class="teacher-ans-label">標準答案（只限老師）</div>' + body +
      (res.explanation ? '<div class="muted" style="margin:6px 0 0">' + esc(res.explanation) + '</div>' : '') +
      (res.checkRules ? '<div class="muted" style="margin:4px 0 0">批改規則：' + esc(res.checkRules) + '</div>' : '') +
      (!isMcq && (q.type === 'code' || q.type === 'debug') ? '<button class="btn btn-ghost btn-sm" id="useAnsBtn" style="margin-top:6px">放入編輯區</button>' : '');
    var use = $('useAnsBtn');
    if (use) use.addEventListener('click', function () { if (editor) editor.set(res.modelAnswer); });
  }

  function renderDataPane(q) {
    var tabs = q.tables && q.tables.length ? q.tables : [];
    if (tabs.indexOf(state.activeDataTab) === -1) state.activeDataTab = tabs[0] || '';
    var wrap = $('wbDataTabs');
    wrap.innerHTML = tabs.map(function (t) {
      return '<button class="tab' + (t === state.activeDataTab ? ' is-active' : '') + '" data-dtab="' + t + '" title="點擊切換；雙擊插入表名">' + esc(t) + '</button>';
    }).join('');
    wrap.querySelectorAll('[data-dtab]').forEach(function (b) {
      b.addEventListener('click', function () { state.activeDataTab = b.dataset.dtab; renderDataPane(q); });
      b.addEventListener('dblclick', function () { insertText(b.dataset.dtab); });
    });
    document.querySelectorAll('#inspectorModeTabs [data-imode]').forEach(function (b) { b.classList.toggle('is-active', b.dataset.imode === state.inspectorMode); });
    var t = DB[E.tableOf(state.activeDataTab)];
    var box = $('wbTablePreview');
    if (!t) { box.innerHTML = '<p class="muted">此題沒有資料表。</p>'; return; }
    var canInsert = q.type === 'code' || q.type === 'debug';
    var colBtn = function (c) { return canInsert ? '<button class="col-btn" data-ins="' + esc(c.name) + '" title="插入 ' + esc(c.name) + '">' + esc(c.name) + '</button>' : esc(c.name); };
    var keyTag = function (c) { return c.key ? ' <span class="key-tag' + (c.key === 'FK' ? ' fk' : '') + '">' + esc(c.key) + '</span>' : ''; };
    var h;
    if (state.inspectorMode === 'struct') {
      h = '<div class="tbl-wrap"><table class="data-table"><thead><tr><th>欄位</th><th>類型</th><th>鍵</th><th>備註</th></tr></thead><tbody>' +
        t.columns.map(function (c) { return '<tr><td>' + colBtn(c) + '</td><td class="mono">' + esc(c.type) + '</td><td>' + (c.key ? keyTag(c) : '—') + '</td><td>' + esc(c.note || '') + '</td></tr>'; }).join('') + '</tbody></table></div>';
    } else {
      h = '<div class="tbl-wrap"><table class="data-table"><thead><tr>' + t.columns.map(function (c) { return '<th>' + colBtn(c) + keyTag(c) + '<span class="col-type">' + esc(c.type) + '</span></th>'; }).join('') + '</tr></thead><tbody>' +
        t.rows.map(function (r) {
          return '<tr>' + t.columns.map(function (c) {
            var v = r[c.name];
            if (v === null || v === undefined) return '<td class="is-null">NULL</td>';
            return '<td' + (typeof v === 'number' ? ' class="is-num"' : '') + '>' + esc(String(v)) + '</td>';
          }).join('') + '</tr>';
        }).join('') + '</tbody></table></div>';
    }
    if (canInsert) h = '<p class="data-hint">點欄位名稱可插入到游標位置；雙擊上面的表名可插入表名。</p>' + h;
    box.innerHTML = h;
    box.querySelectorAll('[data-ins]').forEach(function (b) { b.addEventListener('click', function () { insertText(b.dataset.ins); }); });
  }

  /* ==================== 編輯器（行號＋語法上色疊層） ==================== */
  var editor = null;
  function buildEditor(container, initial, opts) {
    container.innerHTML = '<div class="editor"><div class="ed-gutter"></div><div class="ed-area"><pre class="ed-hl" aria-hidden="true"></pre>' +
      '<textarea class="ed-input" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" placeholder="' + esc(opts.placeholder || '') + '"></textarea></div></div>';
    var ta = container.querySelector('.ed-input');
    var hl = container.querySelector('.ed-hl');
    var gut = container.querySelector('.ed-gutter');
    var composing = false;
    function paint() {
      hl.innerHTML = E.highlight(ta.value) + '\n ';
      var n = ta.value.split('\n').length;
      if (gut.childElementCount !== n) {
        var g = '';
        for (var i = 1; i <= n; i++) g += '<span>' + i + '</span>';
        gut.innerHTML = g;
      }
      syncScroll();
    }
    function syncScroll() {
      hl.style.transform = 'translate(' + (-ta.scrollLeft) + 'px,' + (-ta.scrollTop) + 'px)';
      gut.scrollTop = ta.scrollTop;
    }
    ta.value = initial || '';
    paint();
    ta.addEventListener('scroll', syncScroll);
    ta.addEventListener('compositionstart', function () { composing = true; });
    ta.addEventListener('compositionend', function () { composing = false; paint(); if (opts.onChange) opts.onChange(ta.value); });
    ta.addEventListener('input', function () { paint(); if (!composing && opts.onChange) opts.onChange(ta.value); });
    ta.addEventListener('keydown', function (e) {
      if (composing) return;
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); if (opts.onSubmit) opts.onSubmit(); return; }
      if (e.shiftKey && e.key === 'Enter' && opts.onRun) { e.preventDefault(); opts.onRun(); return; }
      if (e.key === 'Tab' && !e.shiftKey) {
        e.preventDefault();
        var s = ta.selectionStart, en = ta.selectionEnd;
        ta.setRangeText('  ', s, en, 'end');
        paint();
        if (opts.onChange) opts.onChange(ta.value);
      }
    });
    return {
      el: ta,
      get: function () { return ta.value; },
      set: function (v) { ta.value = v; paint(); if (opts.onChange) opts.onChange(v); },
      insert: function (text) {
        var s = ta.selectionStart || 0, en = ta.selectionEnd || 0;
        var before = ta.value.slice(0, s);
        var pad = before && !/\s$/.test(before) ? ' ' : '';
        ta.setRangeText(pad + text + ' ', s, en, 'end');
        ta.focus();
        paint();
        if (opts.onChange) opts.onChange(ta.value);
      }
    };
  }

  function insertText(t) { if (editor) editor.insert(t); }

  function draftKey(q) { return q.id; }
  function saveDraft(q, val) {
    state.drafts[draftKey(q)] = val;
    lsSet(KEYS.DRAFTS, state.drafts);
    $('draftStatusPill').textContent = '已自動儲存';
  }
  function pushUndo(q, val) {
    var k = draftKey(q);
    var s = state.undo[k] || (state.undo[k] = []);
    if (s[s.length - 1] !== val) { s.push(val); if (s.length > 50) s.shift(); }
  }
  var undoTimer = null;

  var KW = [['SELECT', 'c-select'], ['FROM', 'c-base'], ['WHERE', 'c-where'], ['INNER JOIN', 'c-join'], ['LEFT JOIN', 'c-join'], ['ON', 'c-join'], ['GROUP BY', 'c-group'], ['HAVING', 'c-having'], ['ORDER BY', 'c-order'], ['DESC', 'c-order'], ['LIMIT', 'c-limit'], ['IS NULL', 'c-where'], ['COUNT(*)', 'c-group'], ['AS', 'c-base']];

  function renderInput(q) {
    var box = $('wbInputContainer');
    editor = null;
    $('draftStatusPill').textContent = '';
    var foot = function (left, submitLabel) {
      return '<div class="ed-foot"><div class="ed-foot-l">' + left + '</div><button type="button" id="submitBtn" class="btn btn-primary">' + (submitLabel || '提交批改') + '</button></div>';
    };

    if (q.type === 'mcq') {
      $('wbInputTitle').textContent = '選擇答案';
      box.innerHTML = '<div class="mcq-list">' + (q.options || []).map(function (o, i) {
        return '<button type="button" class="mcq-opt' + (state.mcqChoice === i ? ' selected' : '') + '" data-i="' + i + '"><span class="mcq-l">' + 'ABCD'[i] + '</span><span>' + esc(o) + '</span></button>';
      }).join('') + '</div>' + foot(q.demoSql ? '<button type="button" id="dryRunBtn" class="btn btn-ghost btn-sm">逐步拆解示例</button>' : '');
      box.querySelectorAll('.mcq-opt').forEach(function (b) {
        b.addEventListener('click', function () {
          state.mcqChoice = Number(b.dataset.i);
          box.querySelectorAll('.mcq-opt').forEach(function (x) { x.classList.toggle('selected', x === b); x.classList.remove('is-right'); });
        });
      });
      if (q.demoSql) $('dryRunBtn').addEventListener('click', function () { openDry(q.demoSql, '示例：' + q.tables[0]); });
      $('submitBtn').addEventListener('click', function () { submit(q, state.mcqChoice); });
      return;
    }

    if (q.type === 'fill' && Array.isArray(q.template)) {
      $('wbInputTitle').textContent = '填充關鍵字';
      var saved = state.drafts[q.id];
      var vals = Array.isArray(saved) ? saved : [];
      var h = '<div class="fill-box">';
      q.template.forEach(function (seg, i) {
        h += E.highlight(seg);
        if (i < q.blankCount) h += '<input class="blank-inp" data-bi="' + i + '" value="' + esc(vals[i] || '') + '" placeholder="____" autocomplete="off" autocapitalize="characters" spellcheck="false"/>';
      });
      h += '</div>' + foot('<button type="button" id="runBtn" class="btn btn-ghost btn-sm">執行</button><button type="button" id="dryRunBtn" class="btn btn-ghost btn-sm">逐步拆解</button>');
      box.innerHTML = h;
      var getSql = function () {
        var v = Array.from(box.querySelectorAll('.blank-inp')).map(function (x) { return x.value.trim(); });
        return q.template.map(function (seg, i) { return seg + (i < v.length ? v[i] : ''); }).join('');
      };
      box.querySelectorAll('.blank-inp').forEach(function (inp) {
        inp.addEventListener('input', function () { saveDraft(q, Array.from(box.querySelectorAll('.blank-inp')).map(function (x) { return x.value; })); });
        inp.addEventListener('keydown', function (e) { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); submit(q, getSql()); } });
      });
      $('runBtn').addEventListener('click', function () { runPreview(getSql()); });
      $('dryRunBtn').addEventListener('click', function () { openDry(getSql()); });
      $('submitBtn').addEventListener('click', function () { submit(q, getSql()); });
      return;
    }

    if (q.type === 'reorder' && Array.isArray(q.tokens)) {
      $('wbInputTitle').textContent = '重組 SQL（逐句點選）';
      if (!state.reorderPicked.length && Array.isArray(state.drafts[q.id])) state.reorderPicked = state.drafts[q.id].filter(function (i) { return i < q.tokens.length; });
      var renderRe = function () {
        var picked = state.reorderPicked;
        var rest = q.tokens.map(function (_, i) { return i; }).filter(function (i) { return picked.indexOf(i) === -1; });
        box.innerHTML = '<div class="reorder">' +
          '<div class="reorder-col"><div class="reorder-label">可用子句</div>' + (rest.length ? rest.map(function (i) { return '<button type="button" class="tok" data-add="' + i + '">' + E.highlight(q.tokens[i]) + '</button>'; }).join('') : '<span class="muted">全部已放入</span>') + '</div>' +
          '<div class="reorder-col is-target"><div class="reorder-label">你的語句（點擊可移走）</div>' + picked.map(function (i, n) { return '<button type="button" class="tok" data-rm="' + n + '"><span class="tok-n">' + (n + 1) + '</span>' + E.highlight(q.tokens[i]) + '</button>'; }).join('') + '</div>' +
          '</div>' + foot('<button type="button" id="resetBtn" class="btn btn-ghost btn-sm">清空</button><button type="button" id="runBtn" class="btn btn-ghost btn-sm">執行</button><button type="button" id="dryRunBtn" class="btn btn-ghost btn-sm">逐步拆解</button>');
        var getSql = function () { return state.reorderPicked.map(function (i) { return q.tokens[i]; }).join('\n'); };
        box.querySelectorAll('[data-add]').forEach(function (b) { b.addEventListener('click', function () { state.reorderPicked.push(Number(b.dataset.add)); saveDraft(q, state.reorderPicked); renderRe(); }); });
        box.querySelectorAll('[data-rm]').forEach(function (b) { b.addEventListener('click', function () { state.reorderPicked.splice(Number(b.dataset.rm), 1); saveDraft(q, state.reorderPicked); renderRe(); }); });
        $('resetBtn').addEventListener('click', function () { state.reorderPicked = []; saveDraft(q, []); renderRe(); });
        $('runBtn').addEventListener('click', function () { runPreview(getSql()); });
        $('dryRunBtn').addEventListener('click', function () { openDry(getSql()); });
        $('submitBtn').addEventListener('click', function () { submit(q, getSql()); });
      };
      renderRe();
      return;
    }

    // code / debug
    var isDebug = q.type === 'debug';
    $('wbInputTitle').textContent = isDebug ? '除錯：修正下面的 SQL' : 'SQL 編輯區';
    var starter = isDebug ? (q.starterSql || '') : (state.hardMode ? '' : (q.skeleton || ''));
    var has = Object.prototype.hasOwnProperty.call(state.drafts, q.id) && typeof state.drafts[q.id] === 'string';
    var initial = has ? state.drafts[q.id] : starter;
    var tools = '<div class="editor-tools"><div class="kw-row">' + KW.map(function (k) { return '<button type="button" class="kw-chip ' + k[1] + '" data-kw="' + k[0] + '">' + k[0] + '</button>'; }).join('') + '</div>' +
      (isDebug ? '' : '<label class="mode-toggle" title="骨架：預先列出需要的子句；空白：自己由零開始寫">空白挑戰<span class="switch-mini' + (state.hardMode ? ' on' : '') + '" id="hardModeSwitch" role="switch" aria-checked="' + state.hardMode + '" tabindex="0"></span></label>') + '</div>';
    box.innerHTML = tools + '<div id="edMount" style="flex:1;display:flex;flex-direction:column;min-height:0"></div>' +
      foot('<button type="button" id="runBtn" class="btn btn-ghost btn-sm" title="Shift+Enter">執行</button><button type="button" id="dryRunBtn" class="btn btn-ghost btn-sm">逐步拆解</button><button type="button" id="undoBtn" class="btn btn-ghost btn-sm">復原</button><button type="button" id="resetBtn" class="btn btn-ghost btn-sm">重設</button>', '提交批改 <span class="mono" style="opacity:.7;font-weight:500">Ctrl+↵</span>');
    $('draftStatusPill').textContent = has ? '已載入草稿' : '';
    editor = buildEditor($('edMount'), initial, {
      placeholder: isDebug ? '' : '在此輸入 SQL…',
      onChange: function (v) {
        saveDraft(q, v);
        clearTimeout(undoTimer);
        undoTimer = setTimeout(function () { pushUndo(q, v); }, 400);
      },
      onSubmit: function () { submit(q, editor.get()); },
      onRun: function () { runPreview(editor.get()); }
    });
    pushUndo(q, initial);
    box.querySelectorAll('[data-kw]').forEach(function (b) { b.addEventListener('click', function () { editor.insert(b.dataset.kw); }); });
    var hm = $('hardModeSwitch');
    if (hm) {
      var flipMode = function () {
        state.hardMode = !state.hardMode;
        try { localStorage.setItem(KEYS.HARD_MODE, state.hardMode ? '1' : '0'); } catch (_) {}
        var cur = editor.get().trim();
        if (!cur || cur === (q.skeleton || '').trim()) {
          delete state.drafts[q.id];
          lsSet(KEYS.DRAFTS, state.drafts);
        }
        renderInput(q);
      };
      hm.addEventListener('click', flipMode);
      hm.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flipMode(); } });
    }
    $('runBtn').addEventListener('click', function () { runPreview(editor.get()); });
    $('dryRunBtn').addEventListener('click', function () { openDry(editor.get()); });
    $('undoBtn').addEventListener('click', function () {
      var s = state.undo[q.id] || [];
      if (s.length > 1) { s.pop(); editor.set(s[s.length - 1]); }
      else toast('wink', '已經係最早的版本。');
    });
    $('resetBtn').addEventListener('click', function () {
      if (editor.get().trim() === starter.trim()) return;
      pendingReset = function () { pushUndo(q, editor.get()); editor.set(starter); pushUndo(q, starter); };
      openModal('resetConfirmModal');
    });
    $('submitBtn').addEventListener('click', function () { submit(q, editor.get()); });
  }
  var pendingReset = null;

  function renderPractice() {
    renderCatalogFilters();
    renderCatalog();
    syncSidebar();
    $('setSwitchWrap').hidden = state.view === 'challenge';
    var pool = getPool();
    if (!pool.length) {
      $('qNumStrip').innerHTML = '';
      $('wbPromptArea').innerHTML = '<p class="muted">此分類暫時沒有題目。</p>';
      return;
    }
    if (!pool.some(function (q) { return q.id === state.currentQId; })) state.currentQId = pool[0].id;
    var q = currentQ();
    if (q.scope === 'graded' && !chapterUnlocked(q.ch)) {
      var firstOpen = CHAPTERS.find(function (c) { return chapterUnlocked(c.id); });
      if (firstOpen && firstOpen.id !== state.activeChapter) { state.activeChapter = firstOpen.id; renderPractice(); return; }
    }
    renderStrip();
    updateProgText();
    renderQuestion();
  }

  function renderQuestion() {
    var q = currentQ();
    if (!q) return;
    renderPrompt(q);
    renderDataPane(q);
    renderInput(q);
    setOutput(isDoneExact(q.id) ? ['已完成', 'is-ok'] : ['未執行', ''],
      '<p class="out-empty">「執行」只會喺你部電腦預覽結果；「提交批改」先會交由伺服器評分' + (state.user ? '並記錄進度' : '（未登入：不記錄分數）') + '。</p>');
  }

  /* ==================== 執行與批改 ==================== */
  function setOutput(pill, html) {
    var p = $('wbOutPill');
    p.textContent = pill[0];
    p.className = 'chip mono ' + (pill[1] || '');
    $('wbOutputBody').innerHTML = html;
    $('wbOutputBody').scrollTop = 0;
  }

  function sqlErrorHtml(msg) {
    return '<div class="fb err"><b>SQL 錯誤：</b><span class="mono">' + esc(msg) + '</span><div class="fb-tip">' + esc(E.explainError(msg)) + '</div></div>';
  }

  function runPreview(sql) {
    if (!E.isReady()) {
      setOutput(['載入中', 'is-busy'], '<div class="fb busy"><span class="spinner"></span>SQL 引擎載入中…</div>');
      E.init().then(function (ok) {
        if (ok) runPreview(sql);
        else setOutput(['錯誤', 'is-err'], '<div class="fb err">SQL 引擎未能載入（請確認 vendor 資料夾已上載）。提交批改仍然可以使用。</div>');
      });
      return;
    }
    var r = E.run(sql);
    if (r.error) { setOutput(['錯誤', 'is-err'], sqlErrorHtml(r.error)); return; }
    setOutput([r.rows.length + ' 列', ''], '<div class="fb info">預覽結果（未批改）：' + r.rows.length + ' 列 × ' + r.columns.length + ' 欄</div>' + E.renderTableHtml(r.columns, r.rows));
  }

  function openDry(sql, title) {
    DRY.open(sql, { title: title, onError: function (msg) { setOutput(['錯誤', 'is-err'], sqlErrorHtml(msg)); toast('question', '先修正語法錯誤，再逐步拆解。'); } });
  }

  async function submit(q, answer) {
    if (state.grading) return;
    if (q.type === 'mcq' && (answer === null || answer === undefined)) { setOutput(['未作答', 'is-err'], '<div class="fb err">請先選擇一個答案。</div>'); return; }
    if (q.type !== 'mcq' && !String(answer || '').trim()) { setOutput(['未作答', 'is-err'], '<div class="fb err">請先輸入 SQL。</div>'); return; }
    var local = null;
    if (q.type !== 'mcq' && E.isReady()) {
      local = E.run(answer);
      if (local.error) {
        // 語法錯誤毋須等伺服器
        state.stats.attempts++; lsSet(KEYS.STATS, state.stats);
        setOutput(['錯誤', 'is-err'], sqlErrorHtml(local.error));
        toast('question');
        return;
      }
    }
    state.grading = true;
    var btn = $('submitBtn');
    if (btn) btn.disabled = true;
    setOutput(['批改中', 'is-busy'], '<div class="fb busy"><span class="spinner"></span>伺服器批改中…</div>' + (local ? E.renderTableHtml(local.columns, local.rows) : ''));
    var res = await API.grade(q.id, answer);
    state.grading = false;
    if (btn) btn.disabled = false;
    if (state.currentQId !== q.id) return;
    var tableHtml = local ? '<p class="data-hint" style="margin-top:8px">你的輸出：</p>' + E.renderTableHtml(local.columns, local.rows) : '';

    if (!res || !res.ok) {
      if (res && res.offline) {
        setOutput(['未連線', ''], '<div class="fb info">未能連接批改伺服器（' + esc(res.error || '') + '）。' + (state.user ? '已暫存，連線後會自動補交及批改。' : '請檢查網絡後再提交。') + '</div>' + tableHtml);
      } else {
        setOutput(['錯誤', 'is-err'], '<div class="fb err">' + esc((res && res.error) || '批改失敗') + '</div>' + tableHtml);
        if (res && res.authExpired) toast('alert', '登入已過期，請重新登入。');
      }
      return;
    }
    if (!state.user) { state.stats.attempts++; if (res.passed) state.stats.passed++; lsSet(KEYS.STATS, state.stats); }
    if (res.progress && state.profile) Object.assign(state.profile, res.progress);

    if (res.passed) {
      var wasNew = !isDoneExact(q.id);
      state.solved[q.id] = q.xp;
      saveSolved();
      setOutput(['通過', 'is-ok'],
        '<div class="fb ok"><b>' + (q.type === 'mcq' ? '答對！' : '通過！') + '</b> ' + (wasNew ? '+' + q.xp + ' XP' : '（已完成過）') +
        (state.user ? (res.recorded === false ? '<div class="fb-note">進度稍後自動同步。</div>' : '') : '<div class="fb-note">未登入：今次結果不會記錄到老師的 Google Sheet。</div>') +
        (res.note ? '<div class="fb-note">' + esc(res.note) + '</div>' : '') +
        (res.explanation ? '<div class="fb-tip">' + esc(res.explanation) + '</div>' : '') + '</div>' + tableHtml);
      if (q.type === 'mcq') document.querySelectorAll('.mcq-opt').forEach(function (b) { b.classList.toggle('is-right', Number(b.dataset.i) === answer); });
      markDoneUi(q);
      toast(wasNew ? 'cheer' : 'wink', wasNew ? '過關！+' + q.xp + ' XP' : '再次通過！');
    } else {
      var diff = '';
      if (res.got && res.want) {
        var rowsBad = res.got.rows !== res.want.rows, colsBad = res.got.cols.length !== res.want.cols;
        diff = '<div class="diff"><div class="dh"></div><div class="dh">你的輸出</div><div class="dh">題目要求</div>' +
          '<div>列數</div><div class="mono' + (rowsBad ? ' bad' : '') + '">' + res.got.rows + '</div><div class="mono">' + res.want.rows + '</div>' +
          '<div>欄數</div><div class="mono' + (colsBad ? ' bad' : '') + '">' + res.got.cols.length + '</div><div class="mono">' + res.want.cols + '</div></div>';
      }
      if (res.sqlError) setOutput(['錯誤', 'is-err'], sqlErrorHtml(res.msg) + tableHtml);
      else setOutput(['未通過', 'is-err'], '<div class="fb err"><b>未通過：</b>' + esc(res.msg) +
        (q.type !== 'mcq' ? '<div class="fb-tip">可以按「逐步拆解」睇下邊一步出錯。</div>' : '') + '</div>' + diff + tableHtml);
      toast('dizzy', q.type === 'mcq' ? '未答中，再諗多一次。' : '仲差少少！');
    }
  }

  function markDoneUi(q) {
    document.querySelectorAll('[data-qid="' + q.id + '"]').forEach(function (el) {
      if (el.classList.contains('q-chip')) el.classList.add('done');
      var d = el.querySelector('.cat-done');
      if (d) d.textContent = '✓';
    });
    updateProgText();
    var pool = getPool();
    $('catalogCount').textContent = pool.filter(function (x) { return isDoneExact(x.id); }).length + '/' + pool.length;
    if (state.view === 'graded') {
      var chEl = document.querySelector('.cat-ch[data-ch="' + q.ch + '"] .cat-ch-count');
      if (chEl) {
        var qs = QUESTIONS.filter(function (x) { return x.scope === 'graded' && x.ch === q.ch && x.setGroup === state.activeSet; });
        var dn = qs.filter(function (x) { return isDoneExact(x.id); }).length;
        chEl.textContent = dn + '/' + qs.length;
        chEl.classList.toggle('is-done', dn === qs.length);
      }
    }
  }

  /* ==================== 執行次序與 JOIN ==================== */
  var DEMO_SQL = "SELECT d.DeptName, COUNT(*) AS Staff, AVG(e.Salary) AS AvgSal\nFROM EMPLOYEES e\nINNER JOIN DEPARTMENTS d ON e.DeptID = d.DeptID\nWHERE e.FullTime = 'Yes'\nGROUP BY d.DeptName\nHAVING AVG(e.Salary) > 40000\nORDER BY AvgSal DESC\nLIMIT 5;";
  var ORDER_INFO = [
    ['FROM', 'k-from', '讀入資料表'], ['JOIN', 'k-join', '按 ON 條件配對另一張表'], ['WHERE', 'k-where', '逐列篩選'],
    ['GROUP BY', 'k-group', '同值歸為一組'], ['HAVING', 'k-having', '逐組篩選'], ['SELECT', 'k-select', '揀欄位／計算'],
    ['DISTINCT', 'k-select', '去除重複列'], ['ORDER BY', 'k-order', '排序'], ['LIMIT', 'k-limit', '只取頭幾列']
  ];

  var JOINS = [
    { v: 'inner', en: 'INNER JOIN', zh: '內連接', lines: ['SELECT *', 'FROM A', 'INNER JOIN B ON A.key = B.key;'], desc: '只保留兩邊 key 都配對到的列（交集）。', m: 1, l: 0, r: 0, where: false },
    { v: 'left', en: 'LEFT JOIN', zh: '左連接', lines: ['SELECT *', 'FROM A', 'LEFT JOIN B ON A.key = B.key;'], desc: 'A 全部保留；B 配對不到就補 NULL。', m: 1, l: 1, r: 0, where: false },
    { v: 'right', en: 'RIGHT JOIN', zh: '右連接', lines: ['SELECT *', 'FROM A', 'RIGHT JOIN B ON A.key = B.key;'], desc: 'B 全部保留；A 配對不到就補 NULL。', m: 1, l: 0, r: 1, where: false },
    { v: 'full', en: 'FULL JOIN', zh: '全外連接', lines: ['SELECT *', 'FROM A', 'FULL JOIN B ON A.key = B.key;'], desc: '兩邊全部保留，配對不到的一方補 NULL（聯集）。', m: 1, l: 1, r: 1, where: false },
    { v: 'la', en: 'LEFT ANTI', zh: '左反連接', lines: ['SELECT *', 'FROM A', 'LEFT JOIN B ON A.key = B.key', 'WHERE B.key IS NULL;'], desc: '只要 A 入面完全冇配對的列。', m: 0, l: 1, r: 0, where: true },
    { v: 'ra', en: 'RIGHT ANTI', zh: '右反連接', lines: ['SELECT *', 'FROM A', 'RIGHT JOIN B ON A.key = B.key', 'WHERE A.key IS NULL;'], desc: '只要 B 入面完全冇配對的列。', m: 0, l: 0, r: 1, where: true },
    { v: 'fa', en: 'FULL ANTI', zh: '全反連接', lines: ['SELECT *', 'FROM A', 'FULL JOIN B ON A.key = B.key', 'WHERE A.key IS NULL OR B.key IS NULL;'], desc: '剔走交集，只要兩邊各自冇配對的列。', m: 0, l: 1, r: 1, where: true }
  ];
  var JA = [{ key: 1, t: '陳大文' }, { key: 2, t: '李小晴' }, { key: 3, t: '張志明' }, { key: 4, t: '何美玲' }];
  var JB = [{ key: 2, t: '數學' }, { key: 3, t: '資訊' }, { key: 5, t: '物理' }];
  var JOIN_STEPS = ['讀入 A、B', '用 ON 配對', '按規則保留', '輸出結果'];
  var joinTimer = null;

  function vennSvg(j, uid) {
    var a = 'vA' + uid, b = 'vB' + uid;
    return '<svg viewBox="0 0 120 68" aria-hidden="true"><defs><clipPath id="' + a + '"><circle cx="46" cy="34" r="25"/></clipPath><clipPath id="' + b + '"><circle cx="74" cy="34" r="25"/></clipPath></defs>' +
      '<circle class="venn-base" cx="46" cy="34" r="25"/><circle class="venn-base" cx="74" cy="34" r="25"/>' +
      '<circle class="venn-hit" data-part="l" cx="46" cy="34" r="25" style="fill-opacity:' + (j.l ? '.85' : '0') + '"/>' +
      '<circle class="venn-hit" data-part="r" cx="74" cy="34" r="25" style="fill-opacity:' + (j.r ? '.85' : '0') + '"/>' +
      '<circle class="venn-base" cx="74" cy="34" r="25" clip-path="url(#' + a + ')" style="stroke:none"/>' +
      '<circle class="venn-hit" data-part="m" cx="74" cy="34" r="25" clip-path="url(#' + a + ')" style="fill-opacity:' + (j.m ? '.85' : '0') + '"/>' +
      '<circle class="venn-out" cx="46" cy="34" r="25"/><circle class="venn-out" cx="74" cy="34" r="25"/>' +
      '<text class="venn-label" x="33" y="38" text-anchor="middle">A</text><text class="venn-label" x="87" y="38" text-anchor="middle">B</text></svg>';
  }

  function joinRows(j) {
    var out = [];
    var ak = JA.map(function (x) { return x.key; });
    JA.forEach(function (a) {
      var b = JB.filter(function (x) { return x.key === a.key; })[0];
      if (b && j.m) out.push([a.key, a.t, b.key, b.t]);
      else if (!b && j.l) out.push([a.key, a.t, null, null]);
    });
    JB.forEach(function (b) { if (ak.indexOf(b.key) === -1 && j.r) out.push([null, null, b.key, b.t]); });
    return out;
  }

  function renderLearn() {
    $('orderList').innerHTML = ORDER_INFO.map(function (o, i) { return '<li><span class="on">' + (i + 1) + '</span><span class="ok-kw" style="color:var(--' + o[1] + ')">' + o[0] + '</span><span>' + o[2] + '</span></li>'; }).join('');
    $('learnDemoSql').innerHTML = E.highlight(DEMO_SQL);
    renderJoinCards();
    buildJoinStudio();
    renderNorm();
  }

  function renderJoinCards() {
    var g = $('joinVennGrid');
    g.innerHTML = JOINS.map(function (j, i) {
      return '<button type="button" class="venn-card' + (i === state.joinIdx ? ' active' : '') + '" data-ji="' + i + '">' + vennSvg(j, 'c' + i) + '<span class="venn-name">' + j.en + '</span></button>';
    }).join('');
    g.querySelectorAll('[data-ji]').forEach(function (b) {
      b.addEventListener('click', function () {
        state.joinIdx = Number(b.dataset.ji);
        g.querySelectorAll('.venn-card').forEach(function (x) { x.classList.toggle('active', x === b); });
        buildJoinStudio();
        startJoinPlay();
      });
    });
  }

  function buildJoinStudio() {
    var j = JOINS[state.joinIdx];
    $('joinHeroVenn').innerHTML = vennSvg(j, 'hero');
    $('joinSqlPreview').innerHTML = j.lines.map(function (ln, i) { return '<span class="ln" data-ln="' + i + '">' + E.highlight(ln) + '</span>'; }).join('');
    $('joinStepPills').innerHTML = JOIN_STEPS.map(function (_, i) { return '<span class="js-step" data-s="' + i + '"></span>'; }).join('');
    var tbl = function (rows, name) {
      return '<div class="js-tbl"><div class="js-tbl-h"><span>' + name + '</span><span>' + rows.length + ' 列</span></div>' +
        rows.map(function (r) { return '<div class="js-row" data-key="' + r.key + '"><span class="js-key">key=' + r.key + '</span><span>' + esc(r.t) + '</span></div>'; }).join('') + '</div>';
    };
    $('joinVisualFlow').innerHTML = tbl(JA, '左表 A') + '<svg class="js-wires" id="jsWires"></svg>' + tbl(JB, '右表 B');
    $('joinResultPreview').innerHTML = '';
    requestAnimationFrame(function () {
      var flow = $('joinVisualFlow');
      var svg = $('jsWires');
      if (!flow || !svg) return;
      var sb = svg.getBoundingClientRect();
      var h = '';
      JA.forEach(function (a) {
        var bEl = flow.querySelectorAll('.js-tbl')[1].querySelector('[data-key="' + a.key + '"]');
        if (!bEl) return;
        var aEl = flow.querySelectorAll('.js-tbl')[0].querySelector('[data-key="' + a.key + '"]');
        var ra = aEl.getBoundingClientRect(), rb = bEl.getBoundingClientRect();
        var y1 = ra.top + ra.height / 2 - sb.top, y2 = rb.top + rb.height / 2 - sb.top;
        h += '<path class="js-wire" d="M0 ' + y1 + ' C35 ' + y1 + ',35 ' + y2 + ',70 ' + y2 + '"/>';
      });
      svg.setAttribute('viewBox', '0 0 70 ' + Math.max(1, sb.height));
      svg.innerHTML = h;
      setJoinStep(state.joinStep);
    });
  }

  function setJoinStep(step) {
    var j = JOINS[state.joinIdx];
    state.joinStep = step;
    document.querySelectorAll('#joinStepPills .js-step').forEach(function (el, i) { el.classList.toggle('done', i <= step); });
    var activeLines = [[1], [2], j.where ? [3, 4] : [2], [0]][step];
    document.querySelectorAll('#joinSqlPreview .ln').forEach(function (el) { el.classList.toggle('on', activeLines.indexOf(Number(el.dataset.ln)) !== -1); });
    document.querySelectorAll('#joinHeroVenn .venn-hit').forEach(function (el) {
      var part = el.dataset.part;
      el.style.fillOpacity = step >= 2 && j[part] ? '.85' : '0';
    });
    var bKeys = JB.map(function (x) { return x.key; }), aKeys = JA.map(function (x) { return x.key; });
    var tbls = document.querySelectorAll('#joinVisualFlow .js-tbl');
    if (tbls.length < 2) return;
    [[tbls[0], bKeys, 'l'], [tbls[1], aKeys, 'r']].forEach(function (pack) {
      pack[0].querySelectorAll('.js-row').forEach(function (row) {
        var matched = pack[1].indexOf(Number(row.dataset.key)) !== -1;
        row.classList.remove('is-match', 'is-keep', 'is-drop');
        if (step >= 1 && matched) row.classList.add(step >= 2 && !j.m ? 'is-drop' : 'is-match');
        if (step >= 2 && !matched) row.classList.add(j[pack[2]] ? 'is-keep' : 'is-drop');
      });
    });
    document.querySelectorAll('#jsWires .js-wire').forEach(function (w, i) {
      w.classList.toggle('on', step >= 1);
      w.classList.toggle('off', step >= 2 && !j.m);
      w.style.transitionDelay = step === 1 ? i * 160 + 'ms' : '0ms';
    });
    var caps = [
      '先讀入左表 A（key 1–4）同右表 B（key 2、3、5）。',
      '用 ON A.key = B.key 逐列配對：key 2 同 key 3 配對成功。',
      j.zh + '：' + j.desc + (j.where ? '（WHERE … IS NULL 揀出配對唔到的列）' : ''),
      '輸出 ' + joinRows(j).length + ' 列；配對唔到的一邊顯示 NULL。'
    ];
    $('joinStepCaption').textContent = caps[step];
    var res = $('joinResultPreview');
    if (step === 3) res.innerHTML = '<div class="js-result-h">輸出結果</div>' + E.renderTableHtml(['A.key', 'A.name', 'B.key', 'B.subject'], joinRows(j));
    else if (step < 2) res.innerHTML = '';
  }

  function startJoinPlay() {
    stopJoinPlay();
    setJoinStep(0);
    $('joinPlayBtn').textContent = '暫停';
    joinTimer = setInterval(function () {
      if (state.joinStep >= 3) { stopJoinPlay(); return; }
      setJoinStep(state.joinStep + 1);
    }, 1900);
  }
  function stopJoinPlay() {
    clearInterval(joinTimer);
    joinTimer = null;
    var b = $('joinPlayBtn');
    if (b) b.textContent = '播放';
  }

  function renderNorm() {
    document.querySelectorAll('#normBtns [data-norm]').forEach(function (b) { b.classList.toggle('is-active', b.dataset.norm === state.normStage); });
    var box = $('normStageBody');
    var T = function (head, rows) {
      return '<div class="tbl-wrap"><table class="data-table"><thead><tr>' + head.map(function (h) { return '<th>' + h + '</th>'; }).join('') + '</tr></thead><tbody>' +
        rows.map(function (r) { return '<tr>' + r.map(function (c) { return typeof c === 'object' ? '<td class="' + c.c + '">' + esc(c.t) + '</td>' : '<td>' + esc(c) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>';
    };
    if (state.normStage === 'raw') {
      box.innerHTML = '<div class="fb err">同一位顧客嘅地址重複儲存咗 3 次。改地址時漏改兩行，就出現 DENVER 同 AUSTIN 兩個版本（更新異常）。</div>' +
        T(['OrderID', 'Name', 'Address', 'Phone', 'Item'], [['1001', 'DANA', { t: 'DENVER 80202', c: 'cell-bad' }, '555-0142', 'LAMP'], ['1003', 'DANA', { t: 'AUSTIN 78701', c: 'cell-bad' }, '555-0142', 'DESK'], ['1005', 'DANA', { t: 'AUSTIN 78701', c: 'cell-bad' }, '555-0142', 'MUG']]);
    } else if (state.normStage === '1nf') {
      box.innerHTML = '<div class="fb info">1NF：每一格只可以放一個值。同一格塞兩個電話號碼就違反 1NF。</div>' +
        T(['CustID', 'Name', 'Phone', '判斷'], [['C1', 'DANA', { t: '555-0142, 555-0199', c: 'cell-bad' }, '違反 1NF'], ['C2', 'LEO', { t: '555-0175', c: 'cell-good' }, '符合 1NF']]);
    } else if (state.normStage === 'split') {
      box.innerHTML = '<div class="fb ok">拆成 CUSTOMERS 同 ORDERS，用 CustID（主鍵 ↔ 外鍵）連接：地址只存一次，唔會再有更新異常。</div><div class="norm-split">' +
        T(['CustID (PK)', 'Name', 'Address', 'Phone'], [['C1', 'DANA', 'DENVER 80202', '555-0142'], ['C2', 'LEO', 'SEATTLE 98101', '555-0175']]) +
        T(['OrderID (PK)', 'Item', 'CustID (FK)', 'Amount'], [['1001', 'LAMP', 'C1', '240'], ['1003', 'DESK', 'C1', '1280'], ['1005', 'MUG', 'C1', '68']]) + '</div>';
    } else {
      box.innerHTML = '<div class="norm-cards">' +
        '<div class="norm-card"><b>1NF</b>每格只有一個原子值，冇重複欄位組。</div>' +
        '<div class="norm-card"><b>2NF</b>符合 1NF，而且非鍵欄位完全相依於整個（複合）主鍵，冇部分相依。</div>' +
        '<div class="norm-card"><b>3NF</b>符合 2NF，而且非鍵欄位之間冇遞移相依（A → B → C）。</div></div>';
    }
  }

  /* ==================== 帳戶 ==================== */
  function syncAccountUI() {
    var u = state.user;
    document.body.classList.toggle('is-teacher', Boolean(u && u.isTeacher));
    $('accountBtn').textContent = u ? (u.isTeacher ? '老師' : u.name) : '學校帳戶登入';
    $('accountBtn').className = u ? 'btn btn-ghost' : 'btn btn-primary';
    $('teacherMenuWrap').hidden = !(u && u.isTeacher);
    $('loggedInSummary').hidden = !u;
    $('googleLoginPanel').hidden = Boolean(u);
    if (u) {
      $('loggedInName').textContent = (u.cls ? u.cls + ' · ' : '') + u.name;
      $('loggedInEmail').textContent = u.email;
    }
  }

  function openLogin() {
    API.showLoginError('');
    syncAccountUI();
    openModal('loginModal');
    if (!state.user) {
      var onCred = async function (idToken) {
        $('googleBtnWrap').innerHTML = '<p class="gsi-note"><span class="spinner"></span>驗證中…</p>';
        var res = await API.login(idToken);
        if (!res || !res.ok) {
          API.showLoginError((res && res.error) || '登入失敗，請再試。');
          API.renderGoogleSignInBtn(state.theme, onCred);
          return;
        }
        onLoggedIn(res);
      };
      API.renderGoogleSignInBtn(state.theme, onCred);
    }
  }

  function onLoggedIn(res) {
    session = API.getSession();
    state.user = session.user;
    state.inspect = null;
    loadSolved();
    syncAccountUI();
    closeModal('loginModal');
    toast('welcome', '歡迎，' + state.user.name + '！');
    applyBoot(res);
    API.flushPending();
  }

  function logout(reason) {
    API.signOutGoogle();
    state.user = null;
    state.profile = null;
    state.inspect = null;
    state.teacherShowAns = false;
    $('tdShowAnsState').classList.remove('on');
    loadSolved();
    syncAccountUI();
    closeModal('loginModal');
    if (reason) toast('sleep', reason);
    syncCloud();
    refreshCurrentView();
    if (isPracticeView(state.view)) renderQuestion();
  }

  /* ==================== 防抄襲（學生） ==================== */
  var lastWarn = 0;
  function warnCopy(evt) {
    if (Date.now() - lastWarn > 2500) { lastWarn = Date.now(); toast('alert', '額外操練及綜合挑戰不可複製貼上，請自己輸入。'); }
    API.logSecurityEvent(evt, state.currentQId, state.view);
  }
  function copyAllowed(target) {
    if (state.user && state.user.isTeacher) return true;
    var inField = target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT');
    if (!isPracticeView(state.view)) return true;
    return state.view === 'graded' && inField;
  }
  function initProtection() {
    document.addEventListener('contextmenu', function (e) { if (!copyAllowed(e.target) && isPracticeView(state.view)) { e.preventDefault(); warnCopy('contextmenu'); } });
    ['copy', 'cut', 'paste', 'drop'].forEach(function (ev) {
      document.addEventListener(ev, function (e) {
        if (copyAllowed(e.target)) return;
        e.preventDefault();
        warnCopy(ev);
      }, true);
    });
  }

  /* ==================== 事件 ==================== */
  function bind() {
    document.querySelectorAll('.nav-link').forEach(function (b) { b.addEventListener('click', function () { switchView(b.dataset.view); }); });
    document.querySelectorAll('[data-jump]').forEach(function (b) { b.addEventListener('click', function () { switchView(b.dataset.jump); }); });
    $('brandHomeBtn').addEventListener('click', function () { switchView('home'); });
    $('sidebarToggle').addEventListener('click', function () { toggleSidebar(); });
    $('catalogDrawerBtn').addEventListener('click', function () { toggleSidebar(); });
    $('sidebarBackdrop').addEventListener('click', function () { toggleSidebar(false); });
    $('catalogSearch').addEventListener('input', renderCatalog);
    $('setBtnA').addEventListener('click', function () { setActiveSet('Set A'); });
    $('setBtnB').addEventListener('click', function () { setActiveSet('Set B'); });
    document.querySelectorAll('#inspectorModeTabs [data-imode]').forEach(function (b) {
      b.addEventListener('click', function () { state.inspectorMode = b.dataset.imode; renderDataPane(currentQ()); });
    });
    var step = function (d) {
      var pool = getPool();
      if (!pool.length) return;
      var i = pool.findIndex(function (q) { return q.id === state.currentQId; });
      selectQuestion(pool[(i + d + pool.length) % pool.length].id, { keepCatalog: true });
    };
    $('prevQBtn').addEventListener('click', function () { step(-1); });
    $('nextQBtn').addEventListener('click', function () { step(1); });

    $('themeToggleBtn').addEventListener('click', function () {
      state.theme = state.theme === 'dark' ? 'light' : 'dark';
      applyTheme();
      if ($('loginModal').classList.contains('open') && !state.user) openLogin();
    });

    document.querySelectorAll('.ring-arc[data-ring], .prog-row[data-ring]').forEach(function (el) {
      el.addEventListener('mouseenter', function () { focusRing(el.dataset.ring); });
      el.addEventListener('mouseleave', function () { focusRing(null); });
      el.addEventListener('focus', function () { focusRing(el.dataset.ring); });
      el.addEventListener('blur', function () { focusRing(null); });
    });
    document.querySelectorAll('.ring-arc[data-ring]').forEach(function (el) { el.addEventListener('click', function () { switchView(el.dataset.ring); }); });
    document.querySelectorAll('[data-lbmode]').forEach(function (b) {
      b.addEventListener('click', function () {
        state.lbMode = b.dataset.lbmode;
        document.querySelectorAll('[data-lbmode]').forEach(function (x) { x.classList.toggle('is-active', x === b); });
        renderLeaderboard();
      });
    });
    $('teacherStudentSelect').addEventListener('change', async function (e) {
      var email = e.target.value;
      if (!email) { state.inspect = null; renderHome(); return; }
      $('homeGreeting').textContent = '讀取中…';
      var res = await API.studentProfile(email);
      if (res && res.ok) {
        var map = {};
        res.profile.solvedIds.forEach(function (id) { map[id] = 1; });
        state.inspect = { email: email, profile: res.profile, map: map };
      } else { state.inspect = null; toast('alert', (res && res.error) || '讀取失敗'); }
      renderHome();
    });

    document.querySelectorAll('#normBtns [data-norm]').forEach(function (b) { b.addEventListener('click', function () { state.normStage = b.dataset.norm; renderNorm(); }); });
    $('launchDemoDryRunBtn').addEventListener('click', function () { openDry(DEMO_SQL, '示例：執行次序'); });
    $('joinPrevBtn').addEventListener('click', function () { stopJoinPlay(); setJoinStep(Math.max(0, state.joinStep - 1)); });
    $('joinNextBtn').addEventListener('click', function () { stopJoinPlay(); setJoinStep(Math.min(3, state.joinStep + 1)); });
    $('joinPlayBtn').addEventListener('click', function () { if (joinTimer) stopJoinPlay(); else { state.joinStep = 0; startJoinPlay(); } });

    $('openNotesBtn').addEventListener('click', function () { $('notesDrawer').classList.add('open'); });
    $('closeNotesBtn').addEventListener('click', function () { $('notesDrawer').classList.remove('open'); });
    $('notesDrawer').addEventListener('click', function (e) { if (e.target.id === 'notesDrawer') e.target.classList.remove('open'); });

    $('accountBtn').addEventListener('click', openLogin);
    $('closeLoginBtn').addEventListener('click', function () { closeModal('loginModal'); });
    $('loginModal').addEventListener('click', function (e) { if (e.target.id === 'loginModal') closeModal('loginModal'); });
    $('logoutBtn').addEventListener('click', function () { logout('已登出。'); });

    var menu = $('teacherDropdown');
    $('teacherMenuBtn').addEventListener('click', function (e) { e.stopPropagation(); menu.classList.toggle('open'); });
    document.addEventListener('click', function (e) { if (!e.target.closest('#teacherMenuWrap')) menu.classList.remove('open'); });
    $('tdShowAns').addEventListener('click', function () {
      state.teacherShowAns = !state.teacherShowAns;
      $('tdShowAnsState').classList.toggle('on', state.teacherShowAns);
      if (isPracticeView(state.view)) renderPrompt(currentQ());
    });
    $('tdBatchModal').addEventListener('click', function () {
      menu.classList.remove('open');
      var sel = $('batchQSel');
      if (!sel.options.length) {
        sel.innerHTML = QUESTIONS.filter(function (q) { return q.type !== 'mcq'; }).map(function (q) { return '<option value="' + q.id + '">' + q.id + ' · ' + esc(shortTitle(q, true)) + '</option>'; }).join('');
      }
      if (Q_BY_ID[state.currentQId] && Q_BY_ID[state.currentQId].type !== 'mcq') sel.value = state.currentQId;
      openModal('batchModal');
    });
    $('closeBatchBtn').addEventListener('click', function () { closeModal('batchModal'); });
    $('batchSampleBtn').addEventListener('click', function () {
      $('batchQSel').value = 'G001A';
      $('batchTextarea').value = ['4A01 陳小明 | SELECT RestName, Rating FROM RESTAURANTS WHERE Rating >= 4.2 ORDER BY Rating DESC;', '4A02 李佩儀 | SELECT * FROM RESTAURANTS;', '4A03 張浩文 | SELECT RestName, Rating FROM RESTAURANTS WHERE Rating > 4.2 ORDER BY Rating DESC;'].join('\n');
    });
    $('batchRunBtn').addEventListener('click', async function () {
      var qid = $('batchQSel').value;
      var items = $('batchTextarea').value.split('\n').map(function (l) { return l.trim(); }).filter(Boolean).map(function (l) {
        var p = l.split('|');
        return { who: p.length > 1 ? p[0].trim() : '', sql: (p.length > 1 ? p.slice(1).join('|') : p[0]).trim() };
      });
      if (!items.length) return;
      $('batchReport').innerHTML = '<div class="fb busy"><span class="spinner"></span>批改中…</div>';
      var res = await API.batchGrade(qid, items);
      if (!res || !res.ok) { $('batchReport').innerHTML = '<div class="fb err">' + esc((res && res.error) || '失敗') + '</div>'; return; }
      var ok = res.results.filter(function (r) { return r.passed; }).length;
      $('batchReport').innerHTML = '<div class="fb info">通過 ' + ok + ' / ' + res.results.length + '</div>' +
        E.renderTableHtml(['學生', '結果', '說明'], res.results.map(function (r) { return [r.who || '—', r.passed ? '通過' : '未通過', r.msg]; }));
    });

    $('resetCancelBtn').addEventListener('click', function () { pendingReset = null; closeModal('resetConfirmModal'); });
    $('resetOkBtn').addEventListener('click', function () { var f = pendingReset; pendingReset = null; closeModal('resetConfirmModal'); if (f) f(); });
    $('sessionWarnCloseBtn').addEventListener('click', function () { closeModal('sessionWarnModal'); });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') ['loginModal', 'batchModal', 'resetConfirmModal', 'sessionWarnModal'].forEach(closeModal);
      if (e.key === 'Escape') $('notesDrawer').classList.remove('open');
    });

    var lastNarrow = isNarrow();
    window.addEventListener('resize', function () {
      moveNavInk();
      var n = isNarrow();
      if (n !== lastNarrow) {
        lastNarrow = n;
        state.sidebarOpen = !n && localStorage.getItem('sql_lab_v3_sidebar') !== '0';
        syncSidebar();
      }
    });
  }

  /* ==================== 登入時限 ==================== */
  var warned = false;
  setInterval(function () {
    var s = API.getSession();
    if (!state.user) return;
    if (!s) { logout('登入已滿 2 小時，已自動登出。草稿仍然保存喺呢部電腦。'); return; }
    var remain = (s.expiresAt || 0) - Date.now();
    if (remain <= CFG.SESSION_WARN_BEFORE_MS && remain > 0) {
      var m = Math.floor(remain / 60000), sec = Math.floor(remain % 60000 / 1000);
      $('sessionCountdownText').textContent = String(m).padStart(2, '0') + ':' + String(sec).padStart(2, '0');
      if (!warned) { warned = true; openModal('sessionWarnModal'); }
    }
  }, 1000);

  /* ==================== 啟動 ==================== */
  API.on('authExpired', function () { if (state.user) logout('登入已失效，請重新登入。'); });
  API.on('flushed', function (results) {
    var changed = false;
    results.forEach(function (r) { if (r.passed && Q_BY_ID[r.qid]) { state.solved[r.qid] = Q_BY_ID[r.qid].xp; changed = true; } if (r.progress) state.profile = Object.assign(state.profile || {}, r.progress); });
    if (changed) { saveSolved(); refreshCurrentView(); toast('cheer', '暫存的提交已補交完成。'); }
  });

  applyTheme();
  loadSolved();
  $('setBtnA').classList.toggle('is-active', state.activeSet === 'Set A');
  $('setBtnB').classList.toggle('is-active', state.activeSet === 'Set B');
  bind();
  initProtection();
  syncAccountUI();
  syncSidebar();
  renderHome();
  moveNavInk();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(moveNavInk);
  $('homeUpdatedStamp').textContent = 'v' + CFG.VERSION + ' · 更新 ' + CFG.UPDATED_AT;
  E.init();
  syncCloud();
})();
