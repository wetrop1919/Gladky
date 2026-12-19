/**
 * МИНИ-ИНВЕНТАРЬ И ПОЧТА проекта «Страницы жизни».
 *
 * Веб-приложение Apps Script: сохраняет письма посетителей сайта
 * в лист Letters этой таблицы и отдаёт их список (JSONP).
 *
 * КАК РАЗВЕРНУТЬ (подробно — в apps-script/SETUP.md):
 *   1. Расширения → Apps Script → вставить этот код.
 *   2. Сохранить, затем «Развернуть → Новое развертывание»:
 *      тип — Веб-приложение; «Выполнять от моего имени»;
 *      доступ — «Все» (Anyone).
 *   3. Скопировать URL, оканчивающийся на /exec, и вставить его
 *      в js/data.js → project.mail.endpoint.
 *
 * ВАЖНО: адрес публичный — письма видны всем посетителям сайта.
 * Не размещайте в вопросах личные и секретные данные.
 */

var SHEET_NAME = 'Letters';
var MAX_LETTERS = 150;
var HEADERS = [
  'id', 'client_id', 'slot', 'created_at',
  'title', 'question', 'author', 'status', 'answer_file'
];
var MAX_TITLE = 120;
var MAX_QUESTION = 2000;
var MAX_AUTHOR = 80;

function doGet(e) {
  return handleGet(e);
}

function doPost(e) {
  return handlePost(e);
}

/* ---------- GET: список писем (JSONP) и проверка ---------- */

function handleGet(e) {
  var action = param(e, 'action');

  if (action === 'health') {
    return json({ ok: true, capacity: MAX_LETTERS });
  }

  if (action === 'list') {
    var callback = String(param(e, 'callback') || '');
    /* имя функции-обработчика строго ограничено: защита от подсовывания
       чужого кода в JSONP */
    if (!/^[_$a-zA-Z0-9.]{1,60}$/.test(callback)) {
      return json({ ok: false, error: 'bad callback' });
    }
    var payload = {
      ok: true,
      capacity: MAX_LETTERS,
      letters: listLetters()
    };
    return ContentService
      .createTextOutput(callback + '(' + JSON.stringify(payload) + ')')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }

  return json({ ok: false, error: 'unknown action' });
}

/* ---------- POST: сохранение письма ---------- */

function handlePost(e) {
  var p = e && e.parameter ? e.parameter : {};

  if (param(e, 'action') !== 'submit') {
    return json({ ok: false, error: 'unknown action' });
  }
  /* поле-ловушка для ботов */
  if (String(p.website || '')) {
    return json({ ok: false, error: 'spam' });
  }
  /* форма должна быть заполнена недавно: защита от подсовывания
     чужих старых форм */
  var startedAt = Number(p.started_at || 0);
  if (!startedAt || Math.abs(Date.now() - startedAt) > 24 * 3600 * 1000) {
    return json({ ok: false, error: 'stale form' });
  }

  var clientId = cleanText(p.client_id, 64);
  var title = cleanText(p.title, MAX_TITLE);
  var question = cleanText(p.question, MAX_QUESTION);
  var author = cleanText(p.author, MAX_AUTHOR);

  if (!clientId) { return json({ ok: false, error: 'no client id' }); }
  if (!title || !question || !author) {
    return json({ ok: false, error: 'empty fields' });
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sheet = getSheet();
    var rows = readRows(sheet);

    /* повторная отправка с тем же client_id не создаёт дубль */
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i].client_id) === clientId) {
        return json({ ok: true, duplicate: true, letter: rows[i] });
      }
    }

    if (rows.length >= MAX_LETTERS) {
      return json({ ok: false, error: 'mailbox full' });
    }

    var slot = findFreeSlot(rows);
    var letter = {
      id: Utilities.getUuid(),
      client_id: clientId,
      slot: slot,
      created_at: new Date().toISOString(),
      title: title,
      question: question,
      author: author,
      status: 'unread',
      answer_file: ''
    };

    var rowValues = HEADERS.map(function (header) {
      return String(letter[header]);
    });
    sheet.appendRow(rowValues);

    return json({ ok: true, letter: letter });
  } finally {
    lock.releaseLock();
  }
}

/* ---------- Служебные функции ---------- */

function param(e, name) {
  return e && e.parameter ? e.parameter[name] : null;
}

function json(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/* Чистит текст: убирает служебные символы, сжимает пробелы,
   ограничивает длину и защищает лист от формул (=, +, -, @). */
function cleanText(raw, maxLen) {
  var s = String(raw == null ? '' : raw);
  s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  s = s.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  s = s.replace(/[ \t]+/g, ' ');
  s = s.replace(/\n{3,}/g, '\n\n');
  s = s.trim().slice(0, maxLen);
  if (/^[=+\-@\r]/.test(s)) { s = "'" + s; }
  return s;
}

function normalizeStatus(raw) {
  var s = String(raw || '').trim().toLowerCase();
  if (s.indexOf('ответ') !== -1 || s === 'answered') { return 'answered'; }
  if (s === 'read' || (s.indexOf('прочит') !== -1 && s.indexOf('не') !== 0)) {
    return 'read';
  }
  return 'unread';
}

/* Лист Letters создаётся сам; другие листы таблицы не читаются. */
function getSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
    sheet.appendRow(HEADERS);
    sheet.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  } else if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
    sheet.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function readRows(sheet) {
  var last = sheet.getLastRow();
  if (last < 2) { return []; }
  var values = sheet.getRange(2, 1, last - 1, HEADERS.length).getValues();
  return values.map(function (row) {
    var letter = {};
    HEADERS.forEach(function (header, index) {
      letter[header] = row[index];
    });
    letter.slot = Number(letter.slot) || 0;
    letter.status = normalizeStatus(letter.status);
    return letter;
  }).filter(function (letter) {
    return letter.slot >= 1 && letter.slot <= MAX_LETTERS;
  });
}

function listLetters() {
  var rows = readRows(getSheet());
  rows.sort(function (a, b) { return a.slot - b.slot; });
  return rows.slice(0, MAX_LETTERS);
}

function findFreeSlot(rows) {
  var used = {};
  rows.forEach(function (letter) { used[letter.slot] = true; });
  for (var slot = 1; slot <= MAX_LETTERS; slot++) {
    if (!used[slot]) { return slot; }
  }
  return MAX_LETTERS;
}