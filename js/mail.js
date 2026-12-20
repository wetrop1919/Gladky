/* ============================================================
   МИНИ-ИНВЕНТАРЬ И ПОЧТА (js/mail.js)
   ------------------------------------------------------------
   Что делает:
     • строит мини-инвентарь из пяти ячеек слева от телевизора
       (вторая ячейка — почтовый ящик, третья — лист и перо);
     • почтовый ящик имеет три состояния: закрытый, полный,
       с газетами (газеты выдают кадры из data.js, project.mail);
     • щелчок по ящику с газетой: свёрнутая газета вылетает из ящика,
       разворачивается поверх экрана (фотография) и закрывается крестиком;
     • щелчок по листу и перу: белый лист с формой «заголовок / вопрос /
       автор»; после сохранения в Google Таблице лист складывается,
       превращается в конверт и летит в почтовый ящик;
     • ящик показывает до 150 ячеек с письмами посетителей (только
       чтение) со статусами «Не прочитано / Прочитано / Есть ответ»;
       у письма с ответом — аудиоплеер (имя файла задано в таблице);
     • сохранение и чтение — через веб-приложение Google Apps Script,
       подключённое к вашей таблице (см. apps-script/SETUP.md).
   ============================================================ */

(function () {
  "use strict";

  var doc = document;

  var STORAGE_KEY = "gladky.mail.state.v1";
  var STATUS_LABELS = {
    unread: "Не прочитано",
    read: "Прочитано",
    answered: "Есть ответ"
  };

  /* ---------- Состояние модуля ---------- */
  var config = null;         // project.mail из data.js
  var endpoint = "";         // адрес веб-приложения Apps Script
  var audioBase = "media/mail/audio/";
  var capacity = 150;
  var newspapers = [];       // конфиг газет
  var transport = null;      // Google-транспорт или тестовый (ProjectMailTransport)

  var inventoryEl = null;
  var mailboxButton = null;
  var overlayStack = [];     // открытые оверлеи mail.js (последний сверху)
  var letters = [];          // письма из таблицы
  var lettersLoading = false;
  var lettersLoaded = false; // список уже получен хотя бы раз
  var lettersError = "";
  var mailDialog = null;     // { overlay, body, view, letterId }
  var activeAudio = null;
  var reduceMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  var storageWorks = null;
  var memoryState = { seen: [], opened: [] }; // если localStorage недоступен

  /* ---------- Конфиг ---------- */

  function readConfig() {
    var project = (window.PROJECT_DATA && window.PROJECT_DATA.project) || {};
    var cfg = project.mail || {};

    endpoint = (typeof cfg.endpoint === "string") ? cfg.endpoint.trim() : "";
    audioBase = (typeof cfg.audioBase === "string" && cfg.audioBase)
      ? cfg.audioBase.replace(/\/?$/, "/")
      : "media/mail/audio/";
    capacity = (typeof cfg.capacity === "number" && cfg.capacity > 0)
      ? cfg.capacity
      : 150;
    newspapers = Array.isArray(cfg.newspapers)
      ? cfg.newspapers.filter(function (paper) {
          return paper && paper.id && paper.sectionId && paper.image;
        })
      : [];

    /* Тестовый транспорт (ProjectMailTransport) используется только
       временными страницами проверки; в обычном режиме он не задаётся. */
  }

  function getTransport() {
    /* Тестовый шов проверяется при каждом вызове: временные страницы
       проверки задают ProjectMailTransport после загрузки модуля.
       В обычном режиме он не задаётся и работает Google-транспорт. */
    var seam = window.ProjectMailTransport;
    if (seam && typeof seam.list === "function" && typeof seam.submit === "function") {
      return seam;
    }
    if (transport) { return transport; }
    if (!endpoint) { return null; }
    transport = {
      list: function () { return googleList(); },
      submit: function (letter) {
        /* Подтверждаем сохранение чтением списка: ответ POST в обход
           CORS прочитать нельзя, а дубль исключается в скрипте. */
        return googleSubmit(letter).then(function () {
          return pollForLetter(letter.client_id, 4);
        });
      }
    };
    return transport;
  }

  /* ---------- Хранилище найденных газет ---------- */

  function storageOk() {
    try {
      var probe = "__mail_probe__";
      window.localStorage.setItem(probe, "1");
      window.localStorage.removeItem(probe);
      return true;
    } catch (e) {
      return false;
    }
  }

  function getState() {
    if (storageWorks === null) { storageWorks = storageOk(); }
    if (!storageWorks) { return memoryState; }
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      var parsed = raw ? JSON.parse(raw) : null;
      if (parsed && Array.isArray(parsed.seen) && Array.isArray(parsed.opened)) {
        return parsed;
      }
    } catch (e) { /* повреждённые данные — начинаем заново */ }
    return { seen: [], opened: [] };
  }

  function saveState(state) {
    if (!storageWorks) { return; }
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) { /* переполнение — игнорируем */ }
  }

  function markSeen(id) {
    var state = getState();
    if (state.seen.indexOf(id) !== -1) { return; }
    state.seen.push(id);
    saveState(state);
  }

  function markOpened(id) {
    var state = getState();
    if (state.opened.indexOf(id) === -1) {
      state.opened.push(id);
      saveState(state);
    }
  }

  function freshNewspapers() {
    var state = getState();
    return newspapers.filter(function (paper) {
      return state.seen.indexOf(paper.id) !== -1 &&
        state.opened.indexOf(paper.id) === -1;
    });
  }

  function seenNewspapers() {
    var state = getState();
    return newspapers.filter(function (paper) {
      return state.seen.indexOf(paper.id) !== -1;
    });
  }

  /* ---------- Навигация: газеты появляются в ящике ---------- */

  function onNavigate(event) {
    var sectionId = event.detail ? event.detail.sectionId : null;
    if (!sectionId) { return; }
    var appeared = false;
    newspapers.forEach(function (paper) {
      if (paper.sectionId === sectionId) {
        markSeen(paper.id);
        appeared = true;
      }
    });
    if (!appeared) { return; }
    updateMailboxVisual();
    showToast("В почтовом ящике появилась газета");
  }

  /* ---------- Состояние ящика ---------- */

  function mailboxState() {
    if (freshNewspapers().length > 0) { return "newspapers"; }
    if (letters.length > 0) { return "full"; }
    return "closed";
  }

  function updateMailboxVisual() {
    if (!mailboxButton) { return; }
    var state = mailboxState();
    mailboxButton.setAttribute("data-state", state);
    var badge = mailboxButton.querySelector(".mini-slot__badge");
    if (state === "newspapers") {
      badge.textContent = String(freshNewspapers().length);
      mailboxButton.setAttribute(
        "aria-label",
        "Почтовый ящик: новые газеты (" + freshNewspapers().length +
        "), нажмите, чтобы развернуть"
      );
    } else if (state === "full") {
      badge.textContent = String(letters.length);
      mailboxButton.setAttribute(
        "aria-label",
        "Почтовый ящик: писем " + letters.length + " из " + capacity
      );
    } else {
      badge.textContent = "";
      mailboxButton.setAttribute("aria-label", "Почтовый ящик");
    }
  }

  function onMailboxClick() {
    var fresh = freshNewspapers();
    if (fresh.length > 0) {
      openNewspaperOverlay(fresh[0], false);
      return;
    }
    openMailboxDialog();
  }

  /* ---------- Уведомление-плашка ---------- */

  var toastEl = null;
  var toastTimer = null;

  function showToast(text) {
    if (!toastEl || !toastEl.parentNode) {
      toastEl = doc.createElement("div");
      toastEl.className = "mail-toast";
      toastEl.setAttribute("role", "status");
      doc.body.appendChild(toastEl);
    }
    toastEl.textContent = text;
    toastEl.classList.add("is-visible");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () {
      toastEl.classList.remove("is-visible");
    }, 4200);
  }

  /* ---------- Служебные функции ---------- */

  function clear(element) {
    while (element.firstChild) {
      element.removeChild(element.firstChild);
    }
  }

  function stopAudio() {
    if (activeAudio) {
      try { activeAudio.pause(); } catch (e) { /* уже остановлено */ }
      activeAudio = null;
    }
  }

  function formatTime(totalSeconds) {
    var t = Math.max(0, Math.round(totalSeconds || 0));
    var minutes = Math.floor(t / 60);
    var seconds = t - minutes * 60;
    return minutes + ":" + (seconds < 10 ? "0" : "") + seconds;
  }

  function formatLetterDate(iso) {
    var date = new Date(iso);
    if (isNaN(date.getTime())) { return ""; }
    return date.toLocaleString("ru-RU", {
      day: "2-digit", month: "long", year: "numeric",
      hour: "2-digit", minute: "2-digit"
    });
  }

  function statusLabel(status) {
    return STATUS_LABELS[status] || STATUS_LABELS.unread;
  }

  function normalizeStatus(raw) {
    var s = String(raw || "").trim().toLowerCase();
    if (!s) { return "unread"; }
    if (s === "answered" || s.indexOf("ответ") !== -1) { return "answered"; }
    if (s === "read" || (s.indexOf("прочит") !== -1 && s.indexOf("не") !== 0)) {
      return "read";
    }
    return "unread";
  }

  function sanitizeAudioFile(raw) {
    var s = String(raw || "").trim();
    if (!s) { return ""; }
    if (/^https:\/\//i.test(s)) { return s; }
    s = s.replace(/\\/g, "/").split("/").pop();
    if (!/^[A-Za-z0-9._-]+\.(mp3|m4a|ogg|wav)$/i.test(s)) { return ""; }
    return s;
  }

  function audioUrl(fileName) {
    if (!fileName) { return ""; }
    if (/^https:\/\//i.test(fileName)) { return fileName; }
    return audioBase + fileName;
  }

  function normalizeLetters(list) {
    var out = [];
    (Array.isArray(list) ? list : []).forEach(function (row) {
      if (!row) { return; }
      var slot = parseInt(row.slot, 10);
      if (!isFinite(slot) || slot < 1 || slot > capacity) { return; }
      out.push({
        id: String(row.id || row.client_id || slot),
        client_id: String(row.client_id || ""),
        slot: slot,
        createdAt: String(row.created_at || ""),
        title: String(row.title || "Без названия"),
        question: String(row.question || ""),
        author: String(row.author || ""),
        status: normalizeStatus(row.status),
        answerFile: sanitizeAudioFile(row.answer_file)
      });
    });
    out.sort(function (a, b) { return a.slot - b.slot; });
    return out;
  }

  function findLetterById(id) {
    for (var i = 0; i < letters.length; i++) {
      if (letters[i].id === id) { return letters[i]; }
    }
    return null;
  }

  /* ---------- Иконки ячеек (inline SVG) ---------- */

  function mailboxSvg() {
    return '<svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">' +
      '<g class="mb-roll"><g transform="rotate(-24 26 10)">' +
      '<rect x="15" y="6" width="21" height="9" rx="4.5" fill="#efe6d2" stroke="#93805e" stroke-width="1"/>' +
      '<ellipse cx="36" cy="10.5" rx="2.6" ry="4.5" fill="#d8cbb0" stroke="#93805e" stroke-width="1"/>' +
      '</g></g>' +
      '<g class="mb-letters">' +
      '<rect x="17" y="11" width="9" height="12" rx="1" fill="#f6efdf" stroke="#8a7a5c" stroke-width="1" transform="rotate(-8 21.5 17)"/>' +
      '<rect x="25" y="10" width="9" height="13" rx="1" fill="#efe6d2" stroke="#8a7a5c" stroke-width="1" transform="rotate(7 29.5 16.5)"/>' +
      '</g>' +
      '<g class="mb-body">' +
      '<rect x="13" y="17" width="22" height="23" rx="3" fill="#4a3d2f" stroke="#c9a35f" stroke-width="1.4"/>' +
      '<rect x="13" y="17" width="22" height="6" rx="3" fill="#5c4b39" stroke="#c9a35f" stroke-width="1.2"/>' +
      '<rect x="21" y="26" width="6" height="2.4" rx="1.2" fill="#12110f"/>' +
      '<path d="M17 40v3M31 40v3" stroke="#12110f" stroke-width="2.4" stroke-linecap="round"/>' +
      '</g></svg>';
  }

  function letterSvg() {
    return '<svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">' +
      '<rect x="12" y="10" width="24" height="30" rx="2" transform="rotate(-3 24 25)" fill="#f6f2e6" stroke="#b8a888" stroke-width="1"/>' +
      '<path class="ink-line" d="M16 19h15" stroke="#7a6c52" stroke-width="1.2" stroke-linecap="round" fill="none"/>' +
      '<path class="ink-line" d="M16 23h12" stroke="#7a6c52" stroke-width="1.2" stroke-linecap="round" fill="none"/>' +
      '<path class="ink-line" d="M16 27h14" stroke="#7a6c52" stroke-width="1.2" stroke-linecap="round" fill="none"/>' +
      '<g class="quill">' +
      '<path d="M30 34c6-2 9-7 9-13 0-1.6-1.2-2.4-2.6-2-4.6 1.4-7.6 5.4-8.4 10l-1.6 6z" fill="#e8ddc4" stroke="#8a7a5c" stroke-width="1"/>' +
      '<path d="M27.5 34.5 35 22" stroke="#8a7a5c" stroke-width="1" stroke-linecap="round"/>' +
      '</g></svg>';
  }

  function lockSvg() {
    return '<svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">' +
      '<rect x="16" y="22" width="16" height="14" rx="3" fill="#3a3128" stroke="#6b5c44" stroke-width="1.2"/>' +
      '<path d="M19 22v-4a5 5 0 0 1 10 0v4" fill="none" stroke="#6b5c44" stroke-width="1.6"/>' +
      '<circle cx="24" cy="28" r="1.8" fill="#8a7a5c"/>' +
      '<path d="M24 29.5v3" stroke="#8a7a5c" stroke-width="1.4" stroke-linecap="round"/>' +
      '</svg>';
  }

  function envelopeSvg() {
    return '<svg viewBox="0 0 140 92" aria-hidden="true" focusable="false">' +
      '<rect x="1" y="1" width="138" height="90" rx="6" fill="#e9dcc0" stroke="#8a7a5c" stroke-width="2"/>' +
      '<path d="M2 4 70 52 138 4" fill="none" stroke="#a8946c" stroke-width="2"/>' +
      '<path d="M2 88 54 46M138 88 86 46" fill="none" stroke="#c9b98f" stroke-width="1.4"/>' +
      '</svg>';
  }

  function playSvg() {
    return '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" focusable="false"><path d="M4.8 2.8 13 8l-8.2 5.2z"/></svg>';
  }

  function pauseSvg() {
    return '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" focusable="false"><path d="M4.6 2.8h2.5v10.4H4.6zM8.9 2.8h2.5v10.4H8.9z"/></svg>';
  }

  function closeSvg() {
    return '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
  }

  /* ---------- Мини-инвентарь ---------- */

  function buildInventory() {
    /* Ячейки инвентаря. kind: "mailbox" — почтовый ящик, "letter" —
       лист с пером (написать письмо), "reserved" — заглушка «Скоро»
       (некликабельная). Понадобится новая ячейка — просто добавьте
       строку вида { kind: "reserved", num: "03", label: "Скоро" }. */
    var slots = [
      { kind: "mailbox", num: "01", label: "Почта" },
      { kind: "letter", num: "02", label: "Письмо" }
    ];

    slots.forEach(function (slot) {
      if (slot.kind === "mailbox") {
        mailboxButton = doc.createElement("button");
        mailboxButton.type = "button";
        mailboxButton.className = "mini-slot mini-slot--mailbox";
        mailboxButton.setAttribute("data-state", "closed");
        mailboxButton.title = "Почтовый ящик";
        mailboxButton.setAttribute("aria-label", "Почтовый ящик");
        mailboxButton.innerHTML =
          '<span class="mini-slot__num" aria-hidden="true">' + slot.num + '</span>' +
          '<span class="mini-slot__icon">' + mailboxSvg() + '</span>' +
          '<span class="mini-slot__badge" aria-hidden="true"></span>' +
          '<span class="mini-slot__label">' + slot.label + '</span>';
        mailboxButton.addEventListener("click", onMailboxClick);
        inventoryEl.appendChild(mailboxButton);
        return;
      }

      if (slot.kind === "letter") {
        var letterButton = doc.createElement("button");
        letterButton.type = "button";
        letterButton.className = "mini-slot mini-slot--letter";
        letterButton.title = "Лист и перо";
        letterButton.setAttribute("aria-label", "Лист и перо: написать письмо");
        letterButton.innerHTML =
          '<span class="mini-slot__num" aria-hidden="true">' + slot.num + '</span>' +
          '<span class="mini-slot__icon">' + letterSvg() + '</span>' +
          '<span class="mini-slot__label">' + slot.label + '</span>';
        letterButton.addEventListener("click", openWriteOverlay);
        inventoryEl.appendChild(letterButton);
        return;
      }

      var locked = doc.createElement("div");
      locked.className = "mini-slot mini-slot--locked";
      locked.innerHTML =
        '<span class="mini-slot__num" aria-hidden="true">' + slot.num + '</span>' +
        '<span class="mini-slot__icon">' + lockSvg() + '</span>' +
        '<span class="mini-slot__label">' + slot.label + '</span>';
      inventoryEl.appendChild(locked);
    });

    updateMailboxVisual();
  }

  /* ---------- Оверлеи: стек, Esc, фокус ---------- */

  var overlayStack = [];

  function createMailOverlay(className) {
    var overlay = doc.createElement("div");
    overlay.className = className;
    overlay.__trigger = doc.activeElement;
    doc.body.appendChild(overlay);
    overlayStack.push(overlay);
    if (overlayStack.length === 1) {
      doc.addEventListener("keydown", onGlobalKeydown);
    }
    return overlay;
  }

  function popOverlay(overlay) {
    for (var i = overlayStack.length - 1; i >= 0; i--) {
      if (overlayStack[i] === overlay) {
        overlayStack.splice(i, 1);
        break;
      }
    }
    if (overlayStack.length === 0) {
      doc.removeEventListener("keydown", onGlobalKeydown);
    }
  }

  function onGlobalKeydown(event) {
    if (event.key !== "Escape" && event.key !== "Esc") { return; }
    var top = overlayStack[overlayStack.length - 1];
    if (top && typeof top.__mailClose === "function") {
      event.preventDefault();
      top.__mailClose();
    }
  }

  function restoreFocus(overlay) {
    var trigger = overlay.__trigger;
    if (trigger && trigger.parentNode) {
      try { trigger.focus(); } catch (e) { /* элемент исчез */ }
    }
  }

  function createCloseButton(onClick) {
    var button = doc.createElement("button");
    button.type = "button";
    button.className = "mail-close";
    button.setAttribute("aria-label", "Закрыть окно");
    button.innerHTML = closeSvg();
    button.addEventListener("click", onClick);
    return button;
  }

  function mailButton(label, onClick) {
    var button = doc.createElement("button");
    button.type = "button";
    button.className = "mail-button";
    button.textContent = label;
    button.addEventListener("click", onClick);
    return button;
  }

  function mailInfo(text) {
    var note = doc.createElement("p");
    note.className = "mail-info";
    note.textContent = text;
    return note;
  }

  /* ---------- Почтовый ящик: диалог с вкладками ---------- */

  function openMailboxDialog() {
    if (mailDialog) { return; }
    stopAudio();

    var overlay = createMailOverlay("mail-overlay mail-dialog-overlay");
    var card = doc.createElement("div");
    card.className = "mail-card";
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");
    card.setAttribute("aria-labelledby", "mail-title");

    var closeBtn = createCloseButton(closeMailboxDialog);

    var title = doc.createElement("h2");
    title.className = "mail-card__title";
    title.id = "mail-title";
    title.textContent = "Почтовый ящик";

    var tabs = doc.createElement("div");
    tabs.className = "mail-tabs";
    tabs.setAttribute("role", "tablist");
    var tabLetters = doc.createElement("button");
    tabLetters.type = "button";
    tabLetters.className = "mail-tab";
    tabLetters.setAttribute("data-tab", "letters");
    tabLetters.textContent = "Письма";
    var tabPapers = doc.createElement("button");
    tabPapers.type = "button";
    tabPapers.className = "mail-tab";
    tabPapers.setAttribute("data-tab", "papers");
    tabPapers.textContent = "Газеты";
    tabLetters.addEventListener("click", function () { setMailView("letters"); });
    tabPapers.addEventListener("click", function () { setMailView("papers"); });
    tabs.appendChild(tabLetters);
    tabs.appendChild(tabPapers);

    var head = doc.createElement("div");
    head.className = "mail-card__head";
    head.appendChild(title);
    head.appendChild(tabs);

    var body = doc.createElement("div");
    body.className = "mail-card__body";

    card.appendChild(closeBtn);
    card.appendChild(head);
    card.appendChild(body);
    overlay.appendChild(card);
    doc.body.appendChild(overlay);

    mailDialog = { overlay: overlay, body: body, view: "letters", letterId: null };
    overlay.__mailClose = closeMailboxDialog;
    renderMailDialog();

    if (getTransport()) { fetchLetters(); }
    try { closeBtn.focus({ preventScroll: true }); } catch (e) { closeBtn.focus(); }
  }

  function closeMailboxDialog() {
    if (!mailDialog) { return; }
    stopAudio();
    var overlay = mailDialog.overlay;
    popOverlay(overlay);
    if (overlay.parentNode) { overlay.parentNode.removeChild(overlay); }
    restoreFocus(overlay);
    mailDialog = null;
  }

  function setMailView(name) {
    if (!mailDialog) { return; }
    mailDialog.view = name;
    mailDialog.letterId = null;
    renderMailDialog();
  }

  function renderMailDialog() {
    if (!mailDialog) { return; }
    clear(mailDialog.body);

    if (mailDialog.view === "papers") {
      renderPapersView(mailDialog.body);
      return;
    }

    if (mailDialog.letterId) {
      var letter = findLetterById(mailDialog.letterId);
      if (letter) {
        renderLetterView(mailDialog.body, letter);
        return;
      }
    }
    renderLettersView(mailDialog.body);
  }

  function renderLettersView(body) {
    if (lettersError) {
      body.appendChild(mailInfo(lettersError));
      body.appendChild(mailButton("Повторить", function () {
        lettersError = "";
        fetchLetters();
      }));
      return;
    }
    if (!getTransport()) {
      body.appendChild(mailInfo(
        "Почта ещё не подключена. Как настроить — см. apps-script/SETUP.md. " +
        "Пока здесь пустые ячейки."
      ));
    } else if (lettersLoading) {
      body.appendChild(mailInfo("Загружаем письма…"));
    }
    body.appendChild(buildLettersGrid());
  }

  function buildLettersGrid() {
    var grid = doc.createElement("div");
    grid.className = "mail-grid";

    var bySlot = {};
    letters.forEach(function (letter) { bySlot[letter.slot] = letter; });

    for (var slot = 1; slot <= capacity; slot++) {
      var letter = bySlot[slot];
      var cell;
      if (letter) {
        cell = doc.createElement("button");
        cell.type = "button";
        cell.className = "mail-cell mail-cell--letter is-" + letter.status;
        cell.title = letter.title;
        cell.setAttribute(
          "aria-label",
          "Письмо №" + slot + ": " + letter.title + " — " + statusLabel(letter.status)
        );

        var num = doc.createElement("span");
        num.className = "mail-cell__num";
        num.textContent = String(slot);
        cell.appendChild(num);

        var icon = doc.createElement("span");
        icon.className = "mail-cell__icon";
        icon.innerHTML = letter.status === "answered" ? noteSvg() : envelopeSmallSvg();
        cell.appendChild(icon);

        var cellTitle = doc.createElement("span");
        cellTitle.className = "mail-cell__title";
        cellTitle.textContent = letter.title;
        cell.appendChild(cellTitle);

        var chip = doc.createElement("span");
        chip.className = "mail-status is-" + letter.status;
        chip.textContent = statusLabel(letter.status);
        cell.appendChild(chip);

        (function (currentLetter) {
          cell.addEventListener("click", function () {
            if (mailDialog) {
              mailDialog.letterId = currentLetter.id;
              renderMailDialog();
            }
          });
        })(letter);
      } else {
        cell = doc.createElement("div");
        cell.className = "mail-cell mail-cell--empty";
        cell.setAttribute("aria-hidden", "true");
        var emptyNum = doc.createElement("span");
        emptyNum.className = "mail-cell__num";
        emptyNum.textContent = String(slot);
        cell.appendChild(emptyNum);
      }
      grid.appendChild(cell);
    }
    return grid;
  }

  function envelopeSmallSvg() {
    return '<svg viewBox="0 0 24 18" aria-hidden="true" focusable="false">' +
      '<rect x="1" y="1" width="22" height="16" rx="2" fill="#f6efdf" stroke="#8a7a5c"/>' +
      '<path d="M1.5 2 12 10 22.5 2" fill="none" stroke="#8a7a5c"/></svg>';
  }

  function noteSvg() {
    return '<svg viewBox="0 0 24 18" aria-hidden="true" focusable="false">' +
      '<path d="M9 13V3l9-2v10" fill="none" stroke="#c9a35f" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<circle cx="6.5" cy="13" r="2.6" fill="#c9a35f"/>' +
      '<circle cx="15.5" cy="11" r="2.6" fill="#c9a35f"/></svg>';
  }

  function renderLetterView(body, letter) {
    var back = mailButton("← Назад к ящику", function () {
      if (mailDialog) {
        mailDialog.letterId = null;
        renderMailDialog();
      }
    });
    body.appendChild(back);

    var sheet = doc.createElement("article");
    sheet.className = "mail-letter";

    var chip = doc.createElement("span");
    chip.className = "mail-status is-" + letter.status;
    chip.textContent = statusLabel(letter.status);
    sheet.appendChild(chip);

    var title = doc.createElement("h3");
    title.className = "mail-letter__title";
    title.textContent = letter.title;
    sheet.appendChild(title);

    var meta = doc.createElement("p");
    meta.className = "mail-letter__meta";
    meta.textContent = [letter.author, formatLetterDate(letter.createdAt)]
      .filter(function (part) { return part; })
      .join(" · ");
    sheet.appendChild(meta);

    var question = doc.createElement("p");
    question.className = "mail-letter__question";
    question.textContent = letter.question;
    sheet.appendChild(question);

    if (letter.status === "answered") {
      var answerTitle = doc.createElement("h4");
      answerTitle.className = "mail-letter__answer-title";
      answerTitle.textContent = "Ответ";
      sheet.appendChild(answerTitle);

      if (letter.answerFile) {
        sheet.appendChild(buildAudioPlayer(letter.answerFile));
      } else {
        var pending = doc.createElement("p");
        pending.className = "mail-letter__noaudio";
        pending.textContent = "Аудиофайл ответа пока не указан в таблице.";
        sheet.appendChild(pending);
      }
    }

    body.appendChild(sheet);
  }

  function buildAudioPlayer(fileName) {
    var player = doc.createElement("div");
    player.className = "mail-audio";

    var playBtn = doc.createElement("button");
    playBtn.type = "button";
    playBtn.className = "mail-audio__btn";
    playBtn.setAttribute("aria-label", "Воспроизвести ответ");
    playBtn.innerHTML = playSvg();

    var bar = doc.createElement("div");
    bar.className = "mail-audio__bar";
    bar.setAttribute("aria-hidden", "true");
    var fill = doc.createElement("span");
    fill.className = "mail-audio__fill";
    bar.appendChild(fill);

    var time = doc.createElement("span");
    time.className = "mail-audio__time";
    time.textContent = "0:00";

    player.appendChild(playBtn);
    player.appendChild(bar);
    player.appendChild(time);

    var audio = new Audio(audioUrl(fileName));
    audio.preload = "metadata";
    activeAudio = audio;

    function setPlaying(playing) {
      playBtn.innerHTML = playing ? pauseSvg() : playSvg();
      playBtn.setAttribute("aria-label", playing ? "Пауза" : "Воспроизвести ответ");
      player.classList.toggle("is-playing", playing);
    }

    playBtn.addEventListener("click", function () {
      if (audio.paused) {
        stopAudio();
        activeAudio = audio;
        var attempt = audio.play();
        if (attempt && typeof attempt.catch === "function") {
          attempt.catch(function () { /* запуск уже по жесту пользователя */ });
        }
      } else {
        audio.pause();
      }
    });

    audio.addEventListener("play", function () { setPlaying(true); });
    audio.addEventListener("pause", function () { setPlaying(false); });
    audio.addEventListener("ended", function () {
      setPlaying(false);
      try { audio.currentTime = 0; } catch (e) { /* не критично */ }
    });
    audio.addEventListener("timeupdate", function () {
      if (isFinite(audio.duration) && audio.duration > 0) {
        fill.style.width = (audio.currentTime / audio.duration * 100) + "%";
        time.textContent = formatTime(audio.currentTime) + " / " + formatTime(audio.duration);
      }
    });
    audio.addEventListener("error", function () {
      time.textContent = "файл не найден";
    });

    bar.addEventListener("click", function (event) {
      var rect = bar.getBoundingClientRect();
      if (isFinite(audio.duration) && audio.duration > 0) {
        audio.currentTime =
          Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)) *
          audio.duration;
      }
    });

    return player;
  }

  function renderPapersView(body) {
    var seen = seenNewspapers();
    if (seen.length === 0) {
      body.appendChild(mailInfo(
        "Газет пока нет. Откройте кадры из списка в data.js — газета появится в ящике."
      ));
      return;
    }
    var list = doc.createElement("div");
    list.className = "mail-papers";
    var state = getState();
    seen.forEach(function (paper) {
      var opened = state.opened.indexOf(paper.id) !== -1;
      var card = doc.createElement("button");
      card.type = "button";
      card.className = "mail-paper" + (opened ? " is-opened" : " is-new");
      card.title = paper.alt || "Газета";

      var img = doc.createElement("img");
      img.src = paper.image;
      img.alt = paper.alt || "";
      img.loading = "lazy";
      img.decoding = "async";
      card.appendChild(img);

      var label = doc.createElement("span");
      label.className = "mail-paper__label";
      label.textContent = paper.alt || "Газета";
      card.appendChild(label);

      card.addEventListener("click", function () {
        openNewspaperOverlay(paper, true);
      });
      list.appendChild(card);
    });
    body.appendChild(list);
  }

  /* ---------- Газета: вылет рулона и разворачивание ---------- */

  function openNewspaperOverlay(paper, fromDialog) {
    var overlay = createMailOverlay("mail-overlay mail-newspaper-overlay");
    var closeBtn = createCloseButton(closeNewspaperOverlay);

    var sheet = doc.createElement("div");
    sheet.className = "mail-newspaper__sheet";
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-modal", "true");
    sheet.setAttribute("aria-label", paper.alt || "Газета");

    var img = doc.createElement("img");
    img.src = paper.image;
    img.alt = paper.alt || "";
    img.decoding = "async";
    sheet.appendChild(img);

    var roll = doc.createElement("div");
    roll.className = "mail-roll";
    roll.setAttribute("aria-hidden", "true");

    overlay.appendChild(sheet);
    overlay.appendChild(closeBtn);
    doc.body.appendChild(overlay);

    markOpened(paper.id);
    updateMailboxVisual();

    /* Фаза 1: рулон вылетает из ящика к центру экрана. */
    var rect = mailboxButton.getBoundingClientRect();
    var startX = Math.round(rect.left + rect.width / 2 - 26);
    var startY = Math.round(rect.top + 8);
    roll.style.left = startX + "px";
    roll.style.top = startY + "px";
    overlay.appendChild(roll);

    var targetX = Math.round((window.innerWidth - 52) / 2);
    var targetY = Math.round(window.innerHeight / 2 - 170);

    function openSheet() {
      if (!overlay.parentNode) { return; }
      var existingRoll = overlay.querySelector(".mail-roll");
      if (existingRoll) { existingRoll.remove(); }
      overlay.classList.add("is-open");
      sheet.classList.add("is-open");
      closeBtn.classList.add("is-visible");

      var papersBtn = doc.createElement("button");
      papersBtn.type = "button";
      papersBtn.className = "mail-newspaper__letters";
      papersBtn.textContent = "К письмам";
      papersBtn.addEventListener("click", function () {
        closeNewspaperOverlay();
        openMailboxDialog();
      });
      overlay.appendChild(papersBtn);
      try { closeBtn.focus({ preventScroll: true }); } catch (e) { closeBtn.focus(); }
    }

    if (reduceMotionQuery.matches) {
      roll.remove();
      openSheet();
    } else {
      requestAnimationFrame(function () {
        roll.style.transform =
          "translate(" + (targetX - startX) + "px, " + (targetY - startY) + "px) " +
          "rotate(-38deg) scale(1.7)";
        roll.classList.add("is-flying");
      });
      window.setTimeout(openSheet, 720);
    }

    function closeNewspaperOverlay() {
      popOverlay(overlay);
      if (overlay.parentNode) { overlay.parentNode.removeChild(overlay); }
      restoreFocus(overlay);
      if (!fromDialog) { openMailboxDialog(); }
    }

    overlay.__mailClose = closeNewspaperOverlay;
  }

  /* ---------- Лист и перо: форма письма ---------- */

  function openWriteOverlay() {
    var overlay = createMailOverlay("mail-overlay mail-write-overlay");
    var card = doc.createElement("div");
    card.className = "mail-write";
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");
    card.setAttribute("aria-labelledby", "mail-write-title");

    var closeBtn = createCloseButton(closeWriteOverlay);
    card.appendChild(closeBtn);

    var kicker = doc.createElement("p");
    kicker.className = "mail-write__kicker";
    kicker.textContent = "Почта проекта";
    card.appendChild(kicker);

    var title = doc.createElement("h2");
    title.className = "mail-write__title";
    title.id = "mail-write-title";
    title.textContent = "Напишите письмо";
    card.appendChild(title);

    var hint = doc.createElement("p");
    hint.className = "mail-write__hint";
    hint.textContent = "Заголовок, ваш вопрос и автор — письмо улетит в почтовый ящик.";
    card.appendChild(hint);

    var form = doc.createElement("form");
    form.className = "mail-write__form";
    form.noValidate = true;

    var fieldTitle = buildField("Заголовок", "input", "Например: Спасибо за память", 120);
    var fieldAuthor = buildField("Авторы", "input", "Фамилия и имя", 80);
    var fieldQuestion = buildField("Ваш вопрос", "textarea", "О чём хотите спросить?", 2000);

    form.appendChild(fieldTitle.wrap);
    form.appendChild(fieldAuthor.wrap);
    form.appendChild(fieldQuestion.wrap);

    /* Скрытое поле-ловушка для ботов. */
    var honeypot = doc.createElement("div");
    honeypot.className = "mail-write__hp";
    honeypot.setAttribute("aria-hidden", "true");
    var hpInput = doc.createElement("input");
    hpInput.type = "text";
    hpInput.name = "website";
    hpInput.tabIndex = -1;
    hpInput.autocomplete = "off";
    honeypot.appendChild(hpInput);
    form.appendChild(honeypot);

    var statusLine = doc.createElement("p");
    statusLine.className = "mail-write__status";
    statusLine.setAttribute("role", "status");
    if (!getTransport()) {
      statusLine.textContent =
        "Почта ещё не подключена — см. apps-script/SETUP.md.";
    }
    form.appendChild(statusLine);

    var submitBtn = doc.createElement("button");
    submitBtn.type = "submit";
    submitBtn.className = "mail-write__submit";
    submitBtn.textContent = "Отправить";
    submitBtn.disabled = !getTransport();
    form.appendChild(submitBtn);

    card.appendChild(form);
    overlay.appendChild(card);
    doc.body.appendChild(overlay);

    var sending = false;

    form.addEventListener("submit", function (event) {
      event.preventDefault();
      if (sending) { return; }
      if (hpInput.value) { return; } /* поле-ловушка заполнено ботом */

      var titleText = fieldTitle.input.value.trim();
      var questionText = fieldQuestion.input.value.trim();
      var authorText = fieldAuthor.input.value.trim();

      if (!titleText) {
        statusLine.textContent = "Напишите заголовок письма.";
        fieldTitle.input.focus();
        return;
      }
      if (!questionText) {
        statusLine.textContent = "Напишите вопрос.";
        fieldQuestion.input.focus();
        return;
      }
      if (!authorText) {
        statusLine.textContent = "Укажите автора.";
        fieldAuthor.input.focus();
        return;
      }
      if (!getTransport()) {
        statusLine.textContent =
          "Почта ещё не подключена — см. apps-script/SETUP.md.";
        return;
      }

      sending = true;
      submitBtn.disabled = true;
      closeBtn.disabled = true;
      statusLine.textContent = "Отправляем письмо…";

      submitLetter({
        title: titleText,
        question: questionText,
        author: authorText
      }).then(function () {
        statusLine.textContent = "Письмо сохранено!";
        if (reduceMotionQuery.matches) {
          finish();
          return;
        }
        foldAndFly(finish);
      }).catch(function () {
        sending = false;
        submitBtn.disabled = false;
        closeBtn.disabled = false;
        statusLine.textContent =
          "Не удалось отправить. Проверьте интернет и попробуйте ещё раз.";
      });
    });

    function finish() {
      closeWriteOverlay();
      openMailboxDialog();
    }

    function foldAndFly(done) {
      card.classList.add("is-folding"); /* лист складывается */
      window.setTimeout(function () {
        if (!overlay.parentNode) { done(); return; }
        var rect = card.getBoundingClientRect();
        var envelope = doc.createElement("div");
        envelope.className = "mail-envelope";
        envelope.setAttribute("aria-hidden", "true");
        envelope.innerHTML = envelopeSvg();
        envelope.style.left =
          Math.round(rect.left + rect.width / 2 - 70) + "px";
        envelope.style.top =
          Math.round(rect.top + rect.height / 2 - 46) + "px";

        card.classList.add("is-sent"); /* лист уходит, на его месте конверт */
        overlay.appendChild(envelope);

        var mb = mailboxButton.getBoundingClientRect();
        var dx = Math.round(mb.left + mb.width / 2 - (rect.left + rect.width / 2));
        var dy = Math.round(mb.top + mb.height / 2 - (rect.top + rect.height / 2));

        window.setTimeout(function () {
          envelope.style.transform =
            "translate(" + dx + "px, " + dy + "px) rotate(14deg) scale(.4)";
          envelope.classList.add("is-flying");
        }, 60);

        window.setTimeout(function () {
          envelope.remove();
          done();
        }, 1050);
      }, 620);
    }

    function closeWriteOverlay() {
      popOverlay(overlay);
      if (overlay.parentNode) { overlay.parentNode.removeChild(overlay); }
      restoreFocus(overlay);
    }

    overlay.__mailClose = closeWriteOverlay;
    try { fieldTitle.input.focus({ preventScroll: true }); } catch (e) { fieldTitle.input.focus(); }
  }

  function buildField(labelText, kind, placeholder, maxLength) {
    var wrap = doc.createElement("label");
    wrap.className = "mail-field";
    var label = doc.createElement("span");
    label.className = "mail-field__label";
    label.textContent = labelText;
    var input;
    if (kind === "textarea") {
      input = doc.createElement("textarea");
      input.rows = 6;
    } else {
      input = doc.createElement("input");
      input.type = "text";
    }
    input.className = "mail-field__input";
    input.placeholder = placeholder;
    input.maxLength = maxLength;
    input.autocomplete = "off";
    wrap.appendChild(label);
    wrap.appendChild(input);
    return { wrap: wrap, input: input };
  }

  /* ---------- Транспорт: Google Apps Script ---------- */

  var jsonpCounter = 0;
  var iframeCounter = 0;

  function googleList() {
    return jsonp("list", {}).then(function (payload) {
      return payload;
    });
  }

  function googleSubmit(letter) {
    return formSubmit({
      action: "submit",
      client_id: letter.client_id,
      title: letter.title,
      question: letter.question,
      author: letter.author,
      started_at: String(Date.now()),
      website: ""
    }).then(function () {
      /* Факт записи подтверждаем чтением списка по client_id: ответ POST
         в обход CORS прочитать нельзя, а дубль исключается в скрипте. */
      return pollForLetter(letter.client_id, 4);
    });
  }

  function jsonp(action, params) {
    return new Promise(function (resolve, reject) {
      var name = "__projectMailJsonp" + (++jsonpCounter);
      var script = doc.createElement("script");
      var settled = false;
      var guard = window.setTimeout(function () {
        finish();
        reject(new Error("timeout"));
      }, 15000);
      function finish() {
        if (settled) { return; }
        settled = true;
        window.clearTimeout(guard);
        try { delete window[name]; } catch (e) { window[name] = undefined; }
        if (script.parentNode) { script.parentNode.removeChild(script); }
      }
      window[name] = function (payload) {
        finish();
        if (payload && payload.ok) {
          resolve(payload);
        } else {
          reject(new Error((payload && payload.error) || "server error"));
        }
      };
      script.onerror = function () {
        finish();
        reject(new Error("network"));
      };
      var qs = new URLSearchParams();
      qs.set("action", action);
      Object.keys(params || {}).forEach(function (key) {
        if (params[key]) { qs.set(key, params[key]); }
      });
      qs.set("callback", name);
      script.src = endpoint + "?" + qs.toString();
      doc.head.appendChild(script);
    });
  }

  function formSubmit(fields) {
    return new Promise(function (resolve, reject) {
      var frameName = "__projectMailFrame" + (++iframeCounter);
      var iframe = doc.createElement("iframe");
      iframe.name = frameName;
      iframe.style.display = "none";
      iframe.setAttribute("aria-hidden", "true");

      var form = doc.createElement("form");
      form.action = endpoint;
      form.method = "POST";
      form.target = frameName;
      form.acceptCharset = "utf-8";
      Object.keys(fields).forEach(function (key) {
        var input = doc.createElement("input");
        input.type = "hidden";
        input.name = key;
        input.value = fields[key];
        form.appendChild(input);
      });

      var settled = false;
      var guard = window.setTimeout(function () { finish(false); }, 20000);
      function finish(ok) {
        if (settled) { return; }
        settled = true;
        window.clearTimeout(guard);
        if (form.parentNode) { form.parentNode.removeChild(form); }
        if (iframe.parentNode) { iframe.parentNode.removeChild(iframe); }
        if (ok) { resolve(); } else { reject(new Error("submit")); }
      }
      iframe.addEventListener("load", function () {
        window.setTimeout(function () { finish(true); }, 300);
      });
      iframe.addEventListener("error", function () { finish(false); });

      doc.body.appendChild(iframe);
      doc.body.appendChild(form);
      form.submit();
    });
  }

  function pollForLetter(clientId, attempts) {
    return googleList().then(function (payload) {
      var list = normalizeLetters(payload && payload.letters);
      for (var i = 0; i < list.length; i++) {
        if (list[i].client_id === clientId) {
          return list[i];
        }
      }
      if (attempts > 1) {
        return new Promise(function (resolve) {
          window.setTimeout(resolve, 1200);
        }).then(function () {
          return pollForLetter(clientId, attempts - 1);
        });
      }
      throw new Error("confirm");
    });
  }

  function submitLetter(fields) {
    var clientId = "c" + Date.now().toString(36) +
      Math.random().toString(36).slice(2, 8);
    var letter = {
      client_id: clientId,
      title: fields.title,
      question: fields.question,
      author: fields.author
    };
    var t = getTransport();
    return t.submit(letter).then(function (saved) {
      var finalLetter = saved || letter;
      if (finalLetter.slot) {
        letters = letters.filter(function (item) {
          return item.client_id !== finalLetter.client_id;
        });
        letters.push(finalLetter);
        letters.sort(function (a, b) { return a.slot - b.slot; });
        lettersLoaded = true;
        updateMailboxVisual();
      }
      return finalLetter;
    });
  }

  function fetchLetters() {
    var t = getTransport();
    if (!t || lettersLoading) { return Promise.resolve(); }
    lettersLoading = true;
    updateMailboxVisual();
    return t.list().then(function (payload) {
      letters = normalizeLetters(payload && payload.letters);
      lettersLoaded = true;
      lettersLoading = false;
      lettersError = "";
      updateMailboxVisual();
      renderMailDialog();
    }).catch(function (err) {
      var reason = (err && err.message) ? err.message : String(err);
      if (window.console && window.console.warn) {
        window.console.warn("mail: не удалось получить список писем —", reason);
      }
      lettersLoading = false;
      lettersError = "Не удалось загрузить письма (причина: " + reason +
        "). Проверьте интернет и попробуйте ещё раз.";
      renderMailDialog();
    });
  }

  /* ---------- Запуск ---------- */

  function init() {
    inventoryEl = doc.getElementById("mini-inventory");
    if (!inventoryEl) { return; }
    readConfig();
    buildInventory();
    window.addEventListener("project:navigate", onNavigate);
    if (getTransport()) { fetchLetters(); }
  }

  /* Инициализируем по DOMContentLoaded: к этому моменту исполнены
     data.js и app.js, а страница проверки успевает подставить
     тестовый транспорт. */
  if (doc.readyState === "complete") {
    init();
  } else {
    doc.addEventListener("DOMContentLoaded", init);
  }
})();
