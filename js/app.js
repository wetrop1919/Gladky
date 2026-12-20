/* ============================================================
   ЛОГИКА ИНТЕРАКТИВНОЙ ДОСКИ (js/app.js)
   ------------------------------------------------------------
   Что делает:
     • строит семь кадров киноленты из js/data.js;
     • показывает выбранный раздел на экране телевизора;
     • запускает слайд-шоу с музыкой для разделов, где в data.js задан блок slideshow;
     • показывает видеоролик с бегущим текстом для разделов с блоком video;
     • показывает раздел-историю «большое фото → фотогалерея 2×2» для
       разделов с блоком photoStory;
     • переключает разделы с анимацией «переключения канала»;
     • подсвечивает активный кадр и поддерживает клавиатуру;
     • панель «Назад / Домой / F11» справа от телевизора: возврат
       по истории открытых разделов, заставка и полный экран.

   Длительности анимации согласованы с css/styles.css
   (переменные --switch-leave и --switch-enter).
   ============================================================ */

(function () {
  "use strict";

  var PLACEHOLDER_IMAGE = "assets/images/placeholder.svg";
  var COVER_IMAGE = "media/0/1.jpg"; /* заставка «главной страницы» на экране ТВ */

  /* Длительности фаз переключения, мс (синхронизированы с CSS). */
  var LEAVE_MS = 150;  /* затухание текущего раздела */
  var ENTER_MS = 340;  /* «проявление» нового раздела  */

  var data = window.PROJECT_DATA || null;
  var sections = data && Array.isArray(data.sections) ? data.sections : [];

  var screenEl = document.getElementById("tv-screen");
  var contentEl = document.getElementById("tv-content");
  var trackEl = document.getElementById("film-track");
  var brandEl = document.getElementById("tv-brand");
  var pageTitleEl = document.getElementById("page-title");
  var footerEl = document.getElementById("board-footer");
  var homeButtonEl = document.getElementById("tv-home");
  var backButtonEl = document.getElementById("tv-back");
  var fullscreenButtonEl = document.getElementById("tv-fullscreen");
  var aboutButtonEl = document.getElementById("tv-about");

  var frameButtons = [];
  var activeId = null;
  /* История открытых разделов для кнопки «Назад»: хранит id разделов,
     null означает заставку «01» (главную страницу). */
  var sectionHistory = [];
  var switchToken = 0;
  var reduceMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  var slideshow = null; /* активное слайд-шоу на экране (см. buildSlideshow) */
  var videoShow = null; /* активный видеоролик на экране (см. buildVideoShow) */

  /* ---------- Служебные функции ---------- */

  function clearElement(element) {
    while (element.firstChild) {
      element.removeChild(element.firstChild);
    }
  }

  function findSection(id) {
    for (var i = 0; i < sections.length; i += 1) {
      if (sections[i].id === id) {
        return sections[i];
      }
    }
    return null;
  }

  function motionAllowed() {
    return !reduceMotionQuery.matches;
  }

  /* Уведомление модулей (js/mail.js) о смене раздела: мини-инвентарь
     узнаёт, какие кадры посетил зритель, и показывает газеты в ящике. */
  function notifyNavigation(sectionId) {
    window.dispatchEvent(new CustomEvent("project:navigate", {
      detail: { sectionId: sectionId }
    }));
  }

  /* Если фотография не нашлась — вместо «битой» картинки показываем заглушку. */
  function attachImageFallback(image) {
    image.addEventListener("error", function () {
      if (image.getAttribute("src") === PLACEHOLDER_IMAGE) {
        return;
      }
      image.src = PLACEHOLDER_IMAGE;
    });
  }

  /* ---------- Кадры киноленты ---------- */

  function getGroupRow(groupName) {
    var group = document.querySelector('[data-nav-group="' + groupName + '"]');
    return group ? group.querySelector(".filmstrip__row") : null;
  }

  function createFrameButton(section, index) {
    var button = document.createElement("button");
    button.type = "button";
    button.className = "film-frame";
    button.dataset.sectionId = section.id;
    button.setAttribute("aria-pressed", "false");

    /* Превью «на весь кадр» (кадр «08», поле navFill в data.js). */
    if (section.navFill) {
      button.classList.add("film-frame--fill");
    }

    var indexBadge = document.createElement("span");
    indexBadge.className = "film-frame__index";
    indexBadge.setAttribute("aria-hidden", "true");
    indexBadge.textContent = String(index + 1).padStart(2, "0");

    var media = document.createElement("span");
    media.className = "film-frame__media";

    var image = document.createElement("img");
    image.src = section.image || PLACEHOLDER_IMAGE;
    image.alt = "";
    image.loading = "lazy";
    image.decoding = "async";
    attachImageFallback(image);
    media.appendChild(image);

    var caption = document.createElement("span");
    caption.className = "film-frame__caption";
    caption.textContent = section.navLabel || section.title || "Раздел";

    /* Особая композиция кадра «06» (раздел с полем navCard):
       текстовый блок — в верхней половине кадра, чёрно-белый портрет —
       в нижней. Обычная превью-картинка сохраняется для мобильного
       слайдера, а на десктопе её заменяет карточка
       (правила .film-frame--card в css/styles.css). */
    var card = null;
    if (section.navCard) {
      button.classList.add("film-frame--card");

      card = document.createElement("span");
      card.className = "film-frame__card";
      /* текст внутри навигационной кнопки скрыт от программ чтения
         с экрана: имя кнопки — короткая подпись «Факты» */
      card.setAttribute("aria-hidden", "true");

      var cardText = document.createElement("span");
      cardText.className = "film-frame__card-text";
      if (section.navCard.text) {
        cardText.textContent = section.navCard.text;
      }
      if (section.navCard.textSize) {
        cardText.style.fontSize = section.navCard.textSize;
      }

      var cardPhoto = document.createElement("span");
      cardPhoto.className = "film-frame__card-photo";

      var cardImage = document.createElement("img");
      cardImage.src = section.navCard.photo || section.image || PLACEHOLDER_IMAGE;
      cardImage.alt = "";
      cardImage.loading = "lazy";
      cardImage.decoding = "async";
      attachImageFallback(cardImage);
      cardPhoto.appendChild(cardImage);

      card.appendChild(cardText);
      card.appendChild(cardPhoto);
    }

    button.appendChild(indexBadge);
    button.appendChild(media);
    if (card) {
      button.appendChild(card);
    }
    button.appendChild(caption);

    return button;
  }

  function buildNavigation() {
    var rows = {
      top: getGroupRow("top"),
      left: getGroupRow("left"),
      right: getGroupRow("right")
    };

    var seenIds = {};

    sections.forEach(function (section, index) {
      if (!section || !section.id) {
        return;
      }
      if (seenIds[section.id]) {
        console.warn('В data.js повторяется id раздела: "' + section.id + '"');
      }
      seenIds[section.id] = true;

      /* 0 → центральная заставка (кадр «01»): кнопки на ленте нет,
         клик по фото на главной странице — см. renderCover.
         1–5 → верхняя лента («02»–«06»), 6 → левый кадр («07»),
         7 и далее → правый кадр («08»). Номер кадра — index + 1. */
      var row = index === 0
        ? null
        : (index < 6 ? rows.top : (index === 6 ? rows.left : rows.right));
      if (!row) {
        return;
      }
      row.appendChild(createFrameButton(section, index));
    });

    /* Если разделов меньше семи, пустые боковые ленты скрываются. */
    ["left", "right"].forEach(function (name) {
      var row = rows[name];
      if (row && row.children.length === 0) {
        var strip = row.closest(".filmstrip");
        if (strip) {
          strip.hidden = true;
        }
      }
    });

    frameButtons = Array.prototype.slice.call(document.querySelectorAll(".film-frame"));
  }

  function updateActiveButtons() {
    frameButtons.forEach(function (button) {
      var isActive = button.dataset.sectionId === activeId;
      button.classList.toggle("is-active", isActive);
      button.setAttribute("aria-pressed", isActive ? "true" : "false");
    });
    bringFrameIntoView();
  }

  /* На мобильном выбранный кадр плавно подтягивается к центру слайдера. */
  function bringFrameIntoView() {
    if (!trackEl || trackEl.scrollWidth <= trackEl.clientWidth + 1) {
      return;
    }
    var targetButton = null;
    for (var i = 0; i < frameButtons.length; i += 1) {
      if (frameButtons[i].dataset.sectionId === activeId) {
        targetButton = frameButtons[i];
        break;
      }
    }
    if (!targetButton) {
      return;
    }
    var target = targetButton.offsetLeft - (trackEl.clientWidth - targetButton.offsetWidth) / 2;
    target = Math.max(0, Math.min(target, trackEl.scrollWidth - trackEl.clientWidth));
    if (typeof trackEl.scrollTo === "function") {
      trackEl.scrollTo({ left: target, behavior: motionAllowed() ? "smooth" : "auto" });
    } else {
      trackEl.scrollLeft = target;
    }
  }

  /* ---------- Слайд-шоу на экране: фотографии + музыка ---------- */

  /* Значки кнопок — инлайн-SVG, внешние файлы не нужны. */
  var SLIDESHOW_ICONS = {
    play: '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" focusable="false"><path d="M4.8 2.8 13 8l-8.2 5.2z"/></svg>',
    pause: '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" focusable="false"><path d="M4.6 2.8h2.5v10.4H4.6zM8.9 2.8h2.5v10.4H8.9z"/></svg>',
    prev: '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" focusable="false"><path d="M11 2.8 5.2 8 11 13.2z"/><rect x="3.6" y="2.8" width="1.8" height="10.4"/></svg>',
    next: '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" focusable="false"><path d="M5 2.8 10.8 8 5 13.2z"/><rect x="10.6" y="2.8" width="1.8" height="10.4"/></svg>'
  };

  function setButtonIcon(button, name) {
    button.innerHTML = SLIDESHOW_ICONS[name];
  }

  /*
     Строит слайд-шоу, если у раздела в js/data.js задан блок slideshow:
       slideshow: {
         images:     ["media/1/1.jpg", …]  — фотографии по очереди;
         audio:      "файл" или ["дорожка1", "дорожка2"] — музыка (необязательно);
         audioFx:    { file: "…", withTrack: 2 } — эффект один раз с дорожкой (необязательно);
         intervalMs: 6000                  — мс на один слайд (необязательно).
     Фотографии стоят в ряд и листаются по горизонтали; у такого раздела
     текст на экране не выводится — лента занимает весь экран телевизора.
     Возвращает figure; если фотографий меньше двух — null (будет обычное фото).
     Показ стартует по щелчку на кадр киноленты; кнопка паузы останавливает
     одновременно и музыку, и смену фотографий.
  */
  function buildSlideshow(section) {
    var cfg = section.slideshow || {};
    var images = Array.isArray(cfg.images) ? cfg.images.filter(Boolean) : [];
    if (images.length < 2) {
      return null;
    }

    var intervalMs = typeof cfg.intervalMs === "number" && cfg.intervalMs >= 1500 ? cfg.intervalMs : 6000;

    var figure = document.createElement("figure");
    figure.className = "section-view__media section-view__media--slideshow";

    /* Горизонтальная лента: все фотографии в ряд, листаются по горизонтали. */
    var track = document.createElement("div");
    track.className = "slideshow__track";

    var slides = images.map(function (src, slideIndex) {
      var slide = document.createElement("div");
      slide.className = "slideshow__slide";

      var image = document.createElement("img");
      image.src = src;
      image.alt = slideIndex === 0 ? (section.imageAlt || "") : "";
      image.decoding = "async";
      attachImageFallback(image);
      slide.appendChild(image);
      track.appendChild(slide);

      return slide;
    });

    figure.appendChild(track);

    /* ----- Панель управления ----- */

    var prevButton = document.createElement("button");
    prevButton.type = "button";
    prevButton.className = "slideshow__btn";
    prevButton.title = "Предыдущее фото";
    prevButton.setAttribute("aria-label", "Предыдущее фото");
    setButtonIcon(prevButton, "prev");

    var playButton = document.createElement("button");
    playButton.type = "button";
    playButton.className = "slideshow__btn";
    setButtonIcon(playButton, "play");

    var nextButton = document.createElement("button");
    nextButton.type = "button";
    nextButton.className = "slideshow__btn";
    nextButton.title = "Следующее фото";
    nextButton.setAttribute("aria-label", "Следующее фото");
    setButtonIcon(nextButton, "next");

    var dotsWrap = document.createElement("div");
    dotsWrap.className = "slideshow__dots";
    var dots = images.map(function (src, dotIndex) {
      var dot = document.createElement("button");
      dot.type = "button";
      dot.className = "slideshow__dot";
      dot.title = "Фото " + (dotIndex + 1);
      dot.setAttribute("aria-label", "Показать фото " + (dotIndex + 1));
      dot.addEventListener("click", function () {
        showSlide(dotIndex);
        if (state.playing) {
          restartTimer();
        }
      });
      dotsWrap.appendChild(dot);
      return dot;
    });

    var counter = document.createElement("span");
    counter.className = "slideshow__counter";

    var controls = document.createElement("div");
    controls.className = "slideshow__controls";
    controls.appendChild(prevButton);
    controls.appendChild(playButton);
    controls.appendChild(nextButton);
    controls.appendChild(dotsWrap);
    controls.appendChild(counter);
    figure.appendChild(controls);

    if (section.imageCaption) {
      var mediaCaption = document.createElement("figcaption");
      mediaCaption.className = "section-view__media-caption";
      mediaCaption.textContent = section.imageCaption;
      figure.appendChild(mediaCaption);
    }


    /* ----- Состояние и логика показа ----- */

    var state = {
      images: images,
      index: 0,
      playing: false,
      timer: null,
      audio: null,
      audioBroken: false,
      gestureRetry: null,
      cancelScrollSync: cancelScrollSync,
      resume: resume
    };
    slideshow = state;

    /* Ручная прокрутка ленты мышью или пальцем:
       счётчик и активная точка следуют за ближайшим к центру кадром. */
    var scrollSyncTimer = null;

    function cancelScrollSync() {
      if (scrollSyncTimer) {
        window.clearTimeout(scrollSyncTimer);
        scrollSyncTimer = null;
      }
    }

    track.addEventListener("scroll", function () {
      cancelScrollSync();
      scrollSyncTimer = window.setTimeout(function () {
        scrollSyncTimer = null;
        var center = track.scrollLeft + track.clientWidth / 2;
        var best = 0;
        var bestDistance = Infinity;
        slides.forEach(function (slide, slideIndex) {
          var distance = Math.abs(slide.offsetLeft + slide.offsetWidth / 2 - center);
          if (distance < bestDistance) {
            bestDistance = distance;
            best = slideIndex;
          }
        });
        if (best !== state.index) {
          state.index = best;
          updateIndicator();
        }
      }, 100);
    });

    /* Плавно подводит ленту к выбранному кадру (по центру экрана). */
    function scrollToSlide(index) {
      var slide = slides[index];
      if (!slide || !track.clientWidth) {
        return;
      }
      var target = slide.offsetLeft - (track.clientWidth - slide.offsetWidth) / 2;
      target = Math.max(0, Math.min(target, track.scrollWidth - track.clientWidth));
      if (typeof track.scrollTo === "function") {
        track.scrollTo({ left: target, behavior: motionAllowed() ? "smooth" : "auto" });
      } else {
        track.scrollLeft = target;
      }
    }

    function showSlide(index) {
      var total = state.images.length;
      var target = ((index % total) + total) % total;
      if (target === state.index) {
        return;
      }
      state.index = target;
      scrollToSlide(target);
      updateIndicator();
    }

    function updateIndicator() {
      counter.textContent = (state.index + 1) + " / " + state.images.length;
      dots.forEach(function (dot, dotIndex) {
        dot.classList.toggle("is-active", dotIndex === state.index);
      });
      slides.forEach(function (slide, slideIndex) {
        slide.classList.toggle("is-current", slideIndex === state.index);
      });
    }

    function restartTimer() {
      stopTimer();
      state.timer = window.setInterval(function () {
        showSlide(state.index + 1);
      }, intervalMs);
    }

    function stopTimer() {
      if (state.timer) {
        window.clearInterval(state.timer);
        state.timer = null;
      }
    }

    function setPlayingUI() {
      setButtonIcon(playButton, state.playing ? "pause" : "play");
      var label = state.playing
        ? "Пауза — остановить звук и смену фото"
        : "Возобновить — звук и смену фото";
      playButton.setAttribute("aria-label", label);
      playButton.title = label;
      figure.classList.toggle("is-paused", !state.playing);
    }

    function tryPlayAudio() {
      if (state.audio && !state.audioBroken) {
        var attempt = state.audio.play();
        if (attempt && typeof attempt.catch === "function") {
          attempt.then(disarmGestureRetry).catch(function () {
            /* Браузер блокирует автозапуск звука до первого действия
               пользователя — попробуем ещё раз при ближайшем щелчке. */
            armGestureRetry();
          });
        }
      }
      tryPlayFx(); /* звуковой эффект запускается вместе с музыкой */
    }


    function armGestureRetry() {
      if (state.gestureRetry || slideshow !== state) {
        return;
      }
      var handler = function () {
        if (slideshow === state && state.playing) {
          tryPlayAudio();
        }
      };
      document.addEventListener("pointerdown", handler);
      document.addEventListener("keydown", handler);
      state.gestureRetry = handler;
    }

    function disarmGestureRetry() {
      if (state.gestureRetry) {
        document.removeEventListener("pointerdown", state.gestureRetry);
        document.removeEventListener("keydown", state.gestureRetry);
        state.gestureRetry = null;
      }
    }

    /* Пауза: замирают одновременно и смена фото, и музыка, и эффект. */
    function pauseSlideshow() {
      state.playing = false;
      stopTimer();
      if (state.audio && !state.audioBroken) {
        state.audio.pause();
      }
      if (fxAudio && !fxBroken) {
        fxAudio.pause();
      }
      setPlayingUI();
    }

    function resume() {
      if (slideshow !== state || state.playing) {
        return;
      }
      state.playing = true;
      restartTimer();
      tryPlayAudio();
      setPlayingUI();
    }

    prevButton.addEventListener("click", function () {
      showSlide(state.index - 1);
      if (state.playing) {
        restartTimer();
      }
    });

    nextButton.addEventListener("click", function () {
      showSlide(state.index + 1);
      if (state.playing) {
        restartTimer();
      }
    });

    playButton.addEventListener("click", function () {
      if (state.playing) {
        pauseSlideshow();
      } else {
        resume();
      }
    });

    /* Музыка раздела: без зацикливания. Поле audio может быть одной строкой
       (как в разделе 1) или массивом дорожек (как в разделе 2): дорожки
       играют по очереди — 1.m4a, затем 2.m4a; когда список заканчивается,
       показ останавливается сам, а кнопка переходит в состояние «пауза».
       После остановки звук сбрасывается на первую дорожку. */
    if (cfg.audio) {
      var playlist = Array.isArray(cfg.audio) ? cfg.audio.filter(Boolean) : [cfg.audio];

      if (playlist.length > 0) {
        var audio = new Audio(playlist[0]);
        audio.loop = false;
        audio.volume = 0.9;
        audio.preload = "auto";

        var playlistIndex = 0;

        /* Ставит дорожку с номером index и перематывает её в начало.
           Звуковой эффект (если есть) готовится к «своей» дорожке:
           перед ней сбрасывается в начало, на других — останавливается. */
        var loadPlaylistTrack = function (index) {
          playlistIndex = index;
          audio.src = playlist[index] || "";
          audio.load();
          try {
            audio.currentTime = 0;
          } catch (e) { /* дорожка ещё не готова — не критично */ }
          if (fxAudio && !fxBroken) {
            if (index === fxTrackIndex) {
              fxEnded = false;
              try {
                fxAudio.currentTime = 0;
              } catch (e) { /* эффект ещё не готов — не критично */ }
            } else {
              fxAudio.pause();
            }
          }
        };

        /* Дорожка закончилась: включаем следующую; после последней
           останавливаем показ — по кругу музыка не играет. */
        audio.addEventListener("ended", function () {
          if (slideshow !== state || !state.playing) {
            return;
          }
          if (playlistIndex < playlist.length - 1) {
            loadPlaylistTrack(playlistIndex + 1);
            tryPlayAudio();
          } else {
            pauseSlideshow();
            loadPlaylistTrack(0);
          }
        });

        audio.addEventListener("error", function () {
          state.audioBroken = true;
          disarmGestureRetry();
          playButton.title = "Аудиофайл не найден — проверьте поле audio в js/data.js";
          console.warn("Аудиофайл слайд-шоу не найден или не читается: " + (playlist[playlistIndex] || ""));
        });

        state.audio = audio;
      }
    }

    /* Звуковой эффект раздела (необязательно): в data.js задаётся как
       audioFx: { file: "media/3/stuk.mp3", withTrack: 2 } — файл играет
       один раз одновременно со своей дорожкой списка (номер с единицы),
       например стук в дверь поверх рассказа. При паузе эффект замирает
       вместе с музыкой; при новом проигрывании «своей» дорожки звучит
       заново, но в пределах одного проигрывания — только один раз. */
    var fxConfig = cfg.audioFx && cfg.audioFx.file ? cfg.audioFx : null;
    var fxAudio = null;
    var fxTrackIndex = 0;
    var fxEnded = false;
    var fxBroken = false;

    /* Запускает эффект, только если сейчас играет «его» дорожка. */
    function tryPlayFx() {
      if (!fxAudio || fxBroken || fxEnded) {
        return;
      }
      if (fxTrackIndex !== playlistIndex) {
        return;
      }
      var fxAttempt = fxAudio.play();
      if (fxAttempt && typeof fxAttempt.catch === "function") {
        fxAttempt.catch(function () {
          /* автозапуск эффекта заблокирован — повторим при ближайшем
             щелчке (tryPlayAudio вызывается и из armGestureRetry) */
          armGestureRetry();
        });
      }
    }

    if (fxConfig) {
      fxTrackIndex = (typeof fxConfig.withTrack === "number" ? fxConfig.withTrack : 1) - 1;
      if (fxTrackIndex < 0) {
        fxTrackIndex = 0;
      }
      fxAudio = new Audio(fxConfig.file);
      fxAudio.loop = false;
      fxAudio.volume = 0.9;
      fxAudio.preload = "auto";
      fxAudio.addEventListener("ended", function () {
        fxEnded = true; /* эффект звучит один раз — повторно не запускаем */
      });
      fxAudio.addEventListener("error", function () {
        fxBroken = true;
        console.warn("Звуковой эффект слайд-шоу не найден или не читается: " + fxConfig.file);
      });
      state.audioFx = fxAudio; /* чтобы stopSlideshow мог его остановить */
    }

    updateIndicator();
    setPlayingUI();
    return figure;
  }

  /* Полная остановка слайд-шоу: таймер и звук со сбросом на начало. */
  function stopSlideshow() {
    if (!slideshow) {
      return;
    }
    if (slideshow.cancelScrollSync) {
      slideshow.cancelScrollSync();
    }
    if (slideshow.timer) {
      window.clearInterval(slideshow.timer);
    }
    if (slideshow.audio) {
      slideshow.audio.pause();
      try {
        slideshow.audio.currentTime = 0;
      } catch (e) { /* сброс позиции не критичен */ }
    }
    if (slideshow.audioFx) {
      slideshow.audioFx.pause();
    }
    if (slideshow.gestureRetry) {
      document.removeEventListener("pointerdown", slideshow.gestureRetry);
      document.removeEventListener("keydown", slideshow.gestureRetry);
    }
    slideshow = null;
  }

  /* Запуск показа открытого раздела (после щелчка по кадру киноленты). */
  function startSlideshowIfAny() {
    if (slideshow && !slideshow.playing && typeof slideshow.resume === "function") {
      slideshow.resume();
    }
  }

  /* ---------- Видеоролик с бегущим текстом ---------- */

  /* Скорость прокрутки текста, пикселей в секунду. */
  var VIDEO_TEXT_SPEED = 20;

  /*
     Строит видеоролик, если у раздела в js/data.js задан блок video:
       video: {
         file:     "media/4/1.mp4"  — видео, которое играет на экране;
         textFile: "media/4/1.txt"  — текст бегущей строки (необязательно);
         text:     "…"              — копия текста из 1.txt: браузеры не дают
                                     читать локальные .txt при двойном щелчке
                                     по index.html, поэтому текст хранится
                                     и в data.js (при открытии сайта через
                                     веб-сервер приоритет у файла 1.txt).
     На экране играет видео, поверх него снизу вверх плавно плывёт текст.
     Когда видео закончилось, появляется картинка-превью (section.image),
     а текст продолжает бежать, пока не пройдёт целиком.
  */
  function buildVideoShow(section) {
    var cfg = section.video || {};
    if (!cfg.file) {
      return null;
    }

    var figure = document.createElement("figure");
    figure.className = "section-view__media section-view__media--video";

    /* Картинка-превью: появляется после окончания видео. */
    var preview = document.createElement("img");
    preview.className = "video-show__preview";
    preview.src = section.image || PLACEHOLDER_IMAGE;
    preview.alt = section.imageAlt || "";
    preview.decoding = "async";
    attachImageFallback(preview);
    figure.appendChild(preview);

    /* Видео: играет сразу при открытии раздела. */
    var video = document.createElement("video");
    video.className = "video-show__video";
    video.src = cfg.file;
    video.preload = "auto";
    video.playsInline = true;
    video.volume = 0.9;
    figure.appendChild(video);

    /* Слой бегущего текста. */
    var textLayer = document.createElement("div");
    textLayer.className = "video-show__text";
    var textInner = document.createElement("div");
    textInner.className = "video-show__text-inner";
    textLayer.appendChild(textInner);
    figure.appendChild(textLayer);

    var gestureRetry = null;

    function restartTextAnimation() {
      textInner.classList.remove("is-running");
      void textInner.offsetWidth; /* перезапуск CSS-анимации */
      textInner.classList.add("is-running");
    }

    /* Измеряет путь текста и рассчитывает длительность прокрутки:
       путь (высота экрана + высота текста) со скоростью VIDEO_TEXT_SPEED —
       текст бежит, пока не пройдёт целиком. Возвращает false, если элемент
       ещё не в документе (размеры появятся при запуске показа). */
    function measureText() {
      var screenH = textLayer.clientHeight;
      var textH = textInner.scrollHeight;
      if (!screenH || !textH) {
        return false;
      }
      var distance = screenH + textH;
      textInner.style.setProperty("--end-shift", "-" + Math.round(distance) + "px");
      textInner.style.animationDuration =
        Math.max(8000, Math.round(distance / VIDEO_TEXT_SPEED * 1000)) + "ms";
      restartTextAnimation();
      return true;
    }

    function fillText(text) {
      textInner.textContent = text || "";
      if (!text) {
        textLayer.hidden = true;
        return;
      }
      textLayer.hidden = false;
      /* Размеры известны только после вставки в документ: измеряем сразу,
         если элемент уже в DOM (ветка http), иначе — при запуске показа. */
      if (textLayer.clientHeight) {
        measureText();
      }
    }

    /* Текст берётся из файла 1.txt (через сеть), а при двойном щелчке
       по index.html — из копии в data.js. */
    function loadText() {
      var inlineText = typeof cfg.text === "string" ? cfg.text : "";
      if (!cfg.textFile || window.location.protocol === "file:") {
        fillText(inlineText);
        return;
      }
      fetch(cfg.textFile)
        .then(function (response) {
          if (!response.ok) {
            throw new Error("HTTP " + response.status);
          }
          return response.text();
        })
        .then(function (loaded) {
          fillText(loaded && loaded.trim() ? loaded : inlineText);
        })
        .catch(function () {
          fillText(inlineText);
        });
    }

    function armVideoRetry() {
      if (gestureRetry || videoShow !== state) {
        return;
      }
      var handler = function () {
        if (videoShow === state) {
          tryPlayVideo();
        }
      };
      document.addEventListener("pointerdown", handler);
      document.addEventListener("keydown", handler);
      gestureRetry = handler;
    }

    function disarmVideoRetry() {
      if (gestureRetry) {
        document.removeEventListener("pointerdown", gestureRetry);
        document.removeEventListener("keydown", gestureRetry);
        gestureRetry = null;
      }
    }

    function tryPlayVideo() {
      var attempt = video.play();
      if (attempt && typeof attempt.catch === "function") {
        attempt.then(disarmVideoRetry).catch(function () {
          armVideoRetry();
        });
      }
    }

    /* Запуск с начала: видео с нуля, текст — снизу вверх заново. */
    function playFromStart() {
      preview.classList.remove("is-shown");
      try {
        video.currentTime = 0;
      } catch (e) { /* видео ещё не готово — не критично */ }
      measureText(); /* размеры известны: элемент уже в документе */
      restartTextAnimation();
      tryPlayVideo();
    }

    /* Видео закончилось → снова появляется картинка-превью;
       бегущий текст при этом продолжается, пока не пройдёт целиком. */
    video.addEventListener("ended", function () {
      preview.classList.add("is-shown");
    });

    video.addEventListener("error", function () {
      preview.classList.add("is-shown");
      console.warn("Видеоролик не найден или не читается: " + cfg.file);
    });

    var state = {
      video: video,
      playFromStart: playFromStart
    };
    videoShow = state;

    loadText();
    return figure;
  }

  /* ---------- Мини-плеер видеоролика (video.mini в data.js) ---------- */

  /* Значки динамика для кнопки звука — инлайн-SVG, как у слайд-шоу. */
  var VIDEO_MINI_ICONS = {
    sound: '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" focusable="false"><path d="M2.6 6.1v3.8h2.7L9 13.2V2.8L5.3 6.1z"/><rect x="10.5" y="6.3" width="1.3" height="3.4" rx=".65"/><rect x="12.5" y="4.7" width="1.3" height="6.6" rx=".65"/></svg>',
    mute: '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" focusable="false"><path d="M2.6 6.1v3.8h2.7L9 13.2V2.8L5.3 6.1z"/><path d="m10.8 6.4.9-.9 1.5 1.5 1.5-1.5.9.9-1.5 1.5 1.5 1.5-.9.9-1.5-1.5-1.5 1.5-.9-.9 1.5-1.5z"/></svg>'
  };

  /* Компактный проигрыватель: включается полем mini: true в блоке video.
     Автозапуска нет — раздел открывается с большой кнопкой запуска
     по центру; панель управления: запуск/пауза, перемотка, время, звук. */
  function buildMiniVideoPlayer(section) {
    var cfg = section.video || {};
    var figure = document.createElement("figure");
    figure.className = "section-view__media section-view__media--video-mini";

    var video = document.createElement("video");
    video.className = "video-mini__screen";
    video.src = cfg.file;
    video.preload = "metadata";
    video.playsInline = true;
    video.volume = 0.9;
    figure.appendChild(video);

    /* Большая кнопка запуска поверх экрана плеера. */
    var overlay = document.createElement("button");
    overlay.type = "button";
    overlay.className = "video-mini__overlay";
    overlay.setAttribute("aria-label", "Запустить видео");
    overlay.innerHTML = SLIDESHOW_ICONS.play;
    figure.appendChild(overlay);

    /* Панель управления: запуск/пауза, перемотка, время, звук. */
    var controls = document.createElement("div");
    controls.className = "video-mini__controls";

    var playButton = document.createElement("button");
    playButton.type = "button";
    playButton.className = "video-mini__btn";
    playButton.setAttribute("aria-label", "Запустить видео");
    playButton.innerHTML = SLIDESHOW_ICONS.play;

    var bar = document.createElement("div");
    bar.className = "video-mini__bar";
    bar.setAttribute("aria-label", "Позиция воспроизведения");
    var barFill = document.createElement("span");
    barFill.className = "video-mini__bar-fill";
    bar.appendChild(barFill);

    var timeLabel = document.createElement("span");
    timeLabel.className = "video-mini__time";
    timeLabel.textContent = "0:00 / 0:00";

    var soundButton = document.createElement("button");
    soundButton.type = "button";
    soundButton.className = "video-mini__btn";
    soundButton.setAttribute("aria-label", "Выключить звук");
    soundButton.innerHTML = VIDEO_MINI_ICONS.sound;

    controls.appendChild(playButton);
    controls.appendChild(bar);
    controls.appendChild(timeLabel);
    controls.appendChild(soundButton);
    figure.appendChild(controls);

    function formatTime(totalSeconds) {
      var t = isFinite(totalSeconds) ? Math.max(0, Math.round(totalSeconds)) : 0;
      var minutes = Math.floor(t / 60);
      var seconds = t - minutes * 60;
      return minutes + ":" + (seconds < 10 ? "0" : "") + seconds;
    }

    function updateTime() {
      var current = isFinite(video.currentTime) ? video.currentTime : 0;
      var duration = isFinite(video.duration) ? video.duration : 0;
      var percent = duration ? Math.min(100, current / duration * 100) : 0;
      barFill.style.width = percent + "%";
      timeLabel.textContent = formatTime(current) + " / " + formatTime(duration);
    }

    function setPlayingUI(playing) {
      playButton.innerHTML = playing ? SLIDESHOW_ICONS.pause : SLIDESHOW_ICONS.play;
      playButton.setAttribute("aria-label", playing ? "Пауза" : "Запустить видео");
      overlay.classList.toggle("is-hidden", playing);
    }

    function togglePlay() {
      if (video.paused || video.ended) {
        if (video.ended) {
          try {
            video.currentTime = 0; /* повторный просмотр — с начала */
          } catch (e) { /* видео ещё не готово — не критично */ }
        }
        var attempt = video.play();
        if (attempt && typeof attempt.catch === "function") {
          attempt.catch(function () { /* запуск без жеста не удался — не критично */ });
        }
      } else {
        video.pause();
      }
    }

    function seekFromPointer(event) {
      var rect = bar.getBoundingClientRect();
      if (!rect.width || !isFinite(video.duration) || !video.duration) {
        return;
      }
      var ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
      video.currentTime = ratio * video.duration;
      updateTime();
    }

    var seeking = false;

    playButton.addEventListener("click", togglePlay);
    overlay.addEventListener("click", togglePlay);
    video.addEventListener("click", togglePlay);

    bar.addEventListener("pointerdown", function (event) {
      seeking = true;
      if (bar.setPointerCapture) {
        try {
          bar.setPointerCapture(event.pointerId);
        } catch (e) { /* не критично */ }
      }
      seekFromPointer(event);
    });
    bar.addEventListener("pointermove", function (event) {
      if (seeking) {
        seekFromPointer(event);
      }
    });
    bar.addEventListener("pointerup", function () { seeking = false; });
    bar.addEventListener("pointercancel", function () { seeking = false; });

    soundButton.addEventListener("click", function () {
      video.muted = !video.muted;
      soundButton.innerHTML = video.muted ? VIDEO_MINI_ICONS.mute : VIDEO_MINI_ICONS.sound;
      soundButton.setAttribute("aria-label", video.muted ? "Включить звук" : "Выключить звук");
    });

    video.addEventListener("play", function () { setPlayingUI(true); });
    video.addEventListener("pause", function () { setPlayingUI(false); });
    video.addEventListener("timeupdate", updateTime);
    video.addEventListener("loadedmetadata", updateTime);
    video.addEventListener("ended", function () {
      setPlayingUI(false);
      updateTime();
    });
    video.addEventListener("error", function () {
      console.warn("Видеоролик не найден или не читается: " + cfg.file);
    });

    /* Раздел открывается с паузы: видео отматывается к началу. */
    function playFromStart() {
      try {
        video.currentTime = 0;
      } catch (e) { /* видео ещё не готово — не критично */ }
      video.pause();
      setPlayingUI(false);
      updateTime();
    }

    videoShow = {
      video: video,
      playFromStart: playFromStart
    };

    updateTime();
    return figure;
  }

  /* Полная остановка видеоролика (уход с раздела, «домой», обложка). */
  function stopVideoShow() {
    if (!videoShow) {
      return;
    }
    if (videoShow.video) {
      try {
        videoShow.video.pause();
      } catch (e) { /* не критично */ }
    }
    if (videoShow.gestureRetry) {
      document.removeEventListener("pointerdown", videoShow.gestureRetry);
      document.removeEventListener("keydown", videoShow.gestureRetry);
    }
    videoShow = null;
  }

  /* Запуск видеоролика открытого раздела (повторный щелчок — заново). */
  function startVideoIfAny() {
    if (videoShow && typeof videoShow.playFromStart === "function") {
      videoShow.playFromStart();
    }
  }

  /* ---------- Раздел-история: большое фото → фотогалерея 2×2 → лента (кадр «08») ---------- */

  /* Строит раздел с блоком photoStory из трёх экранов: сначала одна большая
     фотография, по кнопке «Дальше» — четыре фотографии сеткой 2×2, ещё по
     кнопке «Дальше» — непрерывная кино-лента: кадрики slides бесконечно
     и плавно плывут влево по кругу. Состояние живёт в самом разделе:
     при повторном открытии кадра renderSection строит всё заново,
     и показ снова начинается с большой фотографии. */
  function buildPhotoStory(section) {
    var cfg = section.photoStory || {};
    var photos = Array.isArray(cfg.photos)
      ? cfg.photos.filter(function (photo) { return photo && photo.src; })
      : [];
    var slides = Array.isArray(cfg.slides)
      ? cfg.slides.filter(function (slide) { return slide && slide.src; })
      : [];

    /* Фоновый звук раздела: берём только звуковую дорожку видеофайла из
       photoStory.backgroundAudio — Audio читает звук из mp4, само видео
       на экран не выводится. Звук начинается сразу при входе в раздел
       (клик по кадру «08» — уже жест пользователя, автозапуск не
       блокируется) и проигрывается один раз на всех трёх экранах, пока
       пользователь не уйдёт из раздела; останавливает его
       stopStoryAudio(). */
    storyAudio = null;
    if (cfg.backgroundAudio) {
      storyAudio = new Audio(cfg.backgroundAudio);
      storyAudio.loop = false; /* один раз, без повтора по кругу */
      storyAudio.volume = 0.9;
      storyAudio.preload = "auto";
      playStoryAudio();
    }

    var view = document.createElement("article");
    view.className = "section-view section-view--story";

    /* ----- Экран 1: одна большая фотография (вместо стиха) ----- */

    var heroPanel = document.createElement("figure");
    heroPanel.className = "section-view__story-photo";

    if (cfg.image && cfg.image.src) {
      var heroImage = document.createElement("img");
      heroImage.src = cfg.image.src;
      heroImage.alt = cfg.image.alt || "";
      heroImage.decoding = "async";
      attachImageFallback(heroImage);
      heroPanel.appendChild(heroImage);

      /* Подпись под большим снимком необязательна: появляется, только
         если в data.js у image задан caption. */
      if (cfg.image.caption) {
        var heroCaption = document.createElement("figcaption");
        heroCaption.className = "section-view__story-photo-caption";
        heroCaption.textContent = cfg.image.caption;
        heroPanel.appendChild(heroCaption);
      }
    }

    /* ----- Экран 2: четыре фотографии сеткой 2×2 ----- */

    var galleryPanel = document.createElement("div");
    galleryPanel.className = "section-view__photo-grid";
    galleryPanel.setAttribute("aria-hidden", "true");
    galleryPanel.setAttribute("tabindex", "-1");

    photos.forEach(function (photo) {
      var cell = document.createElement("figure");
      cell.className = "section-view__photo";

      var image = document.createElement("img");
      image.src = photo.src;
      image.alt = photo.alt || "";
      image.decoding = "async";
      attachImageFallback(image);
      cell.appendChild(image);

      if (photo.caption) {
        var caption = document.createElement("figcaption");
        caption.className = "section-view__photo-caption";
        caption.textContent = photo.caption;
        cell.appendChild(caption);
      }

      galleryPanel.appendChild(cell);
    });

    /* ----- Экран 3: непрерывная кино-лента ----- */

    var sequencePanel = document.createElement("div");
    sequencePanel.className = "section-view__story-sequence";
    sequencePanel.setAttribute("aria-hidden", "true");
    sequencePanel.setAttribute("tabindex", "-1");

    /* Кадрики грузятся заранее: к нажатию «Дальше» лента уже собрана и
       сразу поедет, без ожидания. Файлов, которых пока нет на диске
       (например pl5–pl12), это не ломает — они просто пропускаются. */
    prepareStorySequence(sequencePanel, slides);

    /* ----- Кнопки «Дальше»: справа, по вертикальному центру экрана.

       Видна всегда только одна — та, что ведёт на следующий экран:
       первая открывает галерею, вторая появляется вместе с галереей
       и открывает ленту снимков. ----- */

    var nextButton = document.createElement("button");
    nextButton.type = "button";
    nextButton.className = "section-view__story-next";
    nextButton.setAttribute("aria-label", "Показать фотографии");
    /* Надпись и значок-стрелка — инлайн-SVG, как у остальных кнопок доски. */
    nextButton.innerHTML =
      '<span class="section-view__story-next-label">Дальше</span>' +
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M8.5 3.5 13 8l-4.5 4.5M13 8H3"/></svg>';

    var moreButton = document.createElement("button");
    moreButton.type = "button";
    moreButton.className = "section-view__story-next";
    moreButton.setAttribute("aria-label", "Показать ленту снимков");
    moreButton.innerHTML = nextButton.innerHTML;
    moreButton.hidden = true; /* появится вместе с галереей */

    function showGallery() {
      view.classList.add("is-gallery");
      heroPanel.setAttribute("aria-hidden", "true");
      galleryPanel.setAttribute("aria-hidden", "false");
      nextButton.hidden = true;
      if (slides.length) {
        moreButton.hidden = false;
      }
      /* Фокус переходит на галерею: со клавиатуры сразу видно,
         что экран сменился. */
      try {
        galleryPanel.focus({ preventScroll: true });
      } catch (e) {
        galleryPanel.focus();
      }
    }

    function showSequence() {
      view.classList.add("is-sequence");
      galleryPanel.setAttribute("aria-hidden", "true");
      sequencePanel.setAttribute("aria-hidden", "false");
      moreButton.hidden = true;
      /* Лента поедет сразу, если кадрики уже догрузились; иначе — сразу
         после загрузки (prepareStorySequence снимет флаг pending). */
      if (sequencePanel.dataset.ready === "1") {
        startStorySequence(sequencePanel);
      } else {
        sequencePanel.dataset.pending = "1";
      }
      try {
        sequencePanel.focus({ preventScroll: true });
      } catch (e) {
        sequencePanel.focus();
      }
    }

    nextButton.addEventListener("click", showGallery);
    moreButton.addEventListener("click", showSequence);

    view.appendChild(heroPanel);
    view.appendChild(galleryPanel);
    view.appendChild(sequencePanel);
    view.appendChild(nextButton);
    view.appendChild(moreButton);

    return view;
  }

  /* ---------- Непрерывная лента кадра «08» (третий экран) ---------- */

  /* Скорость ленты, пикселей в секунду: дорожка ползёт влево с постоянной
     скоростью независимо от количества и ширины кадриков. */
  var STORY_MARQUEE_SPEED = 100;

  var activeSequencePanel = null; /* панель ленты, показанная на экране */

  /* Фоновый звук ленты: звуковая дорожка видеофайла из
     photoStory.backgroundAudio (создаётся в buildPhotoStory). */
  var storyAudio = null;

  /* Фоновый звук раздела: проигрывается один раз, от начала до конца.
     Ошибки (файла пока нет в media/8, автозапуск заблокирован браузером)
     молча пропускаются — раздел открывается и без звука. */
  function playStoryAudio() {
    if (!storyAudio) {
      return;
    }
    var playback = storyAudio.play();
    if (playback && typeof playback.catch === "function") {
      playback.catch(function () { /* не критично */ });
    }
  }

  /* Стоп фонового звука: вызывается при уходе из раздела (renderSection,
     renderCover). Звук ставится на паузу и сбрасывается в начало — при
     следующем входе в раздел начнётся заново, как у звука слайд-шоу. */
  function stopStoryAudio() {
    if (!storyAudio) {
      return;
    }
    try {
      storyAudio.pause();
      storyAudio.currentTime = 0;
    } catch (e) { /* не критично */ }
  }

  /* Пауза ленты: само движение — чистый CSS, достаточно снять класс
     is-running. Вызывается при смене раздела, возврате на заставку
     и перед пуском ленты. */
  function stopStorySequence() {
    if (!activeSequencePanel) {
      return;
    }
    activeSequencePanel.classList.remove("is-running");
    activeSequencePanel = null;
  }

  /* Пуск ленты: класс is-running включает CSS-анимацию движения влево.
     Фоновый звук здесь не трогаем: он уже играет с момента входа
     в раздел. */
  function startStorySequence(panel) {
    stopStorySequence();
    activeSequencePanel = panel;
    panel.classList.add("is-running");
  }

  /* Предзагрузка кадрика: обещание исполняется элементом slides, если
     файл нашёлся, и null — если файла пока нет в media/8. Пропорции
     снимка запоминаем сразу, чтобы ширина дорожки была известна
     без ожидания отрисовки. Изображение-пробник добавляется в документ
     (скрытым) и убирается после проверки: так загрузка отслеживается
     браузером точно так же, как у обычных <img> на странице. */
  function preloadStoryImage(item) {
    return new Promise(function (resolve) {
      var probe = new Image();
      probe.style.display = "none";
      probe.alt = "";
      function settle(loaded) {
        if (probe.parentNode) {
          probe.parentNode.removeChild(probe);
        }
        if (loaded) {
          item.ratio = probe.naturalHeight
            ? probe.naturalWidth / probe.naturalHeight
            : 0;
          resolve(item);
        } else {
          resolve(null);
        }
      }
      probe.onload = function () { settle(true); };
      probe.onerror = function () { settle(false); };
      probe.src = item.src;
      document.body.appendChild(probe);
    });
  }

  /* Готовит ленту заранее: грузит кадрики, собирает дорожку и подбирает
     длительность прохода. Вызывается при построении раздела — к нажатию
     «Дальше» лента уже готова ехать. */
  function prepareStorySequence(panel, items) {
    activeSequencePanel = panel;
    if (!items.length) {
      panel.dataset.ready = "1";
      return;
    }

    var note = document.createElement("p");
    note.className = "section-view__story-loading";
    note.textContent = "Лента загружается…";
    panel.appendChild(note);

    Promise.all(items.map(preloadStoryImage)).then(function (results) {
      var frames = results.filter(function (item) {
        return item;
      });
      note.remove();

      if (!frames.length) {
        var empty = document.createElement("p");
        empty.className = "section-view__story-loading";
        empty.textContent =
          "Файлы ленты не найдены — добавьте media/8/pl1.png, pl2.png, …";
        panel.appendChild(empty);
        panel.dataset.ready = "1";
        return;
      }

      buildStoryMarquee(panel, frames);
      panel.dataset.ready = "1";
      if (panel.dataset.pending === "1") {
        delete panel.dataset.pending;
        /* Пуск только если эта лента всё ещё на экране: пользователь мог
           уже уйти в другой раздел, пока кадрики догружались. */
        if (activeSequencePanel === panel) {
          startStorySequence(panel);
        }
      }
    });
  }

  /* Дорожка ленты: набор кадриков дублируется чётным числом копий, а CSS
     сдвигает дорожку ровно на половину её ширины — движение влево
     выглядит бесшовным и длится вечно. */
  function buildStoryMarquee(panel, frames) {
    var viewportWidth = panel.clientWidth || 1;

    var set = document.createElement("div");
    set.className = "section-view__story-set";

    frames.forEach(function (item) {
      var frame = document.createElement("figure");
      frame.className = "section-view__story-frame";

      var image = document.createElement("img");
      image.src = item.src;
      image.alt = item.alt || "";
      image.decoding = "async";
      image.draggable = false;
      /* Атрибуты ширины/высоты держат пропорции до отрисовки: кадрик
         занимает всю высоту ленты, ширина — по пропорциям снимка. */
      if (item.ratio) {
        image.width = Math.round(item.ratio * 1000);
        image.height = 1000;
      }
      frame.appendChild(image);

      if (item.caption) {
        var caption = document.createElement("figcaption");
        caption.className = "section-view__story-frame-caption";
        caption.textContent = item.caption;
        frame.appendChild(caption);
      }

      set.appendChild(frame);
    });

    var track = document.createElement("div");
    track.className = "section-view__story-track";
    track.appendChild(set);
    panel.appendChild(track);

    /* Ширина одного набора кадриков (файлы уже загружены, пропорции
       известны, поэтому размер считается сразу после вёрстки). */
    var setWidth = set.getBoundingClientRect().width || 1;

    /* Копий набора — 2 × m: сдвиг на 50% дорожки приходится ровно на
       границу одинаковых наборов, поэтому стыка не видно. */
    var copies = Math.max(1, Math.ceil(viewportWidth / setWidth));
    for (var i = 1; i < copies * 2; i++) {
      track.appendChild(set.cloneNode(true));
    }

    /* Постоянная скорость: длительность прохода = путь / скорость. */
    var duration = Math.max(
      12,
      Math.round((setWidth * copies) / STORY_MARQUEE_SPEED)
    );
    track.style.setProperty("--story-marquee-duration", duration + "s");
  }

  /* ---------- Экран телевизора ---------- */

  function renderSection(section) {
    /* Смена раздела: прежний показ (слайд-шоу, видео, лента кадра «08»
       и её фоновый звук) останавливается. */
    stopSlideshow();
    stopVideoShow();
    stopStorySequence();
    stopStoryAudio();
    clearElement(contentEl);

    /* Раздел-история (кадр «08»): отдельный путь рендера — большая
       фотография и фотогалерея 2×2. У такого раздела нет ни слайд-шоу,
       ни видео, ни обычного текста, поэтому общий конструктор ниже
       не нужен. */
    if (section.photoStory) {
      contentEl.appendChild(buildPhotoStory(section));
      return;
    }

    var view = document.createElement("article");
    /* Отдельный класс у видео-разделов: css/styles.css растягивает плеер
       на весь экран телевизора и убирает внутренние отступы только у видео,
       не задевая слайд-шоу, фотографии и кадры киноленты. */
    view.className = section.video
      ? "section-view section-view--video"
      : "section-view";

    /* Шапка: период и заголовок. Если не заданы — шапки нет,
       и фотографии занимают весь экран телевизора. */
    if (section.period || section.title) {
      var header = document.createElement("header");
      header.className = "section-view__header";

      if (section.period) {
        var period = document.createElement("p");
        period.className = "section-view__period";
        period.textContent = section.period;
        header.appendChild(period);
      }

      if (section.title) {
        var title = document.createElement("h2");
        title.className = "section-view__title";
        title.textContent = section.title;
        header.appendChild(title);
      }

      view.appendChild(header);
    }

    /* Тело: у раздела со слайд-шоу или любым видео (включая мини-плеер
       video.mini) контент растягивается на всю ширину и высоту экрана
       телевизора; у обычных разделов с текстом — прежняя сетка. */
    var body = document.createElement("div");
    body.className = section.slideshow || section.video
      ? "section-view__body section-view__body--gallery"
      : "section-view__body";

    /* Видеоролик, слайд-шоу или обычная фотография — по данным раздела. */
    var figure = null;
    if (section.video) {
      figure = section.video.mini
        ? buildMiniVideoPlayer(section)
        : buildVideoShow(section);
    }
    if (!figure && section.slideshow) {
      figure = buildSlideshow(section);
    }
    if (!figure) {
      figure = document.createElement("figure");
      figure.className = "section-view__media";

      var image = document.createElement("img");
      image.src = section.image || PLACEHOLDER_IMAGE;
      image.alt = section.imageAlt || "";
      image.decoding = "async";
      attachImageFallback(image);
      figure.appendChild(image);

      if (section.imageCaption) {
        var mediaCaption = document.createElement("figcaption");
        mediaCaption.className = "section-view__media-caption";
        mediaCaption.textContent = section.imageCaption;
        figure.appendChild(mediaCaption);
      }
    }
    body.appendChild(figure);

    var content = document.createElement("div");
    content.className = "section-view__content";

    (section.paragraphs || []).forEach(function (paragraphText) {
      if (!paragraphText) {
        return;
      }
      var paragraph = document.createElement("p");
      paragraph.textContent = paragraphText;
      content.appendChild(paragraph);
    });

    if (section.quote && section.quote.text) {
      var quote = document.createElement("blockquote");
      quote.className = "section-view__quote";

      var quoteText = document.createElement("p");
      quoteText.textContent = section.quote.text;
      quote.appendChild(quoteText);

      if (section.quote.source) {
        var cite = document.createElement("cite");
        cite.textContent = "— " + section.quote.source;
        quote.appendChild(cite);
      }
      content.appendChild(quote);
    }

    if (Array.isArray(section.facts) && section.facts.length > 0) {
      var factsList = document.createElement("ul");
      factsList.className = "section-view__facts";

      section.facts.forEach(function (fact) {
        if (!fact) {
          return;
        }
        var item = document.createElement("li");
        item.textContent = fact;
        factsList.appendChild(item);
      });

      if (factsList.children.length > 0) {
        content.appendChild(factsList);
      }
    }

    /* Текстовый блок добавляем, только если есть что показать. */
    if (content.children.length > 0) {
      body.appendChild(content);
    }
    view.appendChild(body);
    contentEl.appendChild(view);
  }

  /* Заставка «главной страницы» — кадр «01»: одна картинка на весь экран
     телевизора. Фото не меняется, но щелчок по нему (или Enter/Пробел
     с клавиатуры) открывает видео в мини-плеере, как в разделе
     «Страница памяти». Кнопка «Домой» возвращает заставку. */
  function renderCover() {
    stopSlideshow();
    stopVideoShow();
    stopStorySequence();
    stopStoryAudio();
    clearElement(contentEl);
    var view = document.createElement("article");
    view.className = "section-view section-view--cover";
    var image = document.createElement("img");
    image.src = COVER_IMAGE;
    image.alt = "Заставка проекта";
    image.decoding = "async";
    attachImageFallback(image);
    view.appendChild(image);

    /* Видимый номер кадра «01» — как у кадров «02»–«08» на киноленте. */
    var indexBadge = document.createElement("span");
    indexBadge.className = "film-frame__index section-view__cover-index";
    indexBadge.setAttribute("aria-hidden", "true");
    indexBadge.textContent = "01";
    view.appendChild(indexBadge);

    contentEl.appendChild(view);

    /* Кадр «01»: если у заставки в data.js задано видео — делаем её
       кликабельной (мышь и клавиатура). */
    var coverSection = sections.length > 0 ? sections[0] : null;
    if (coverSection && coverSection.video && coverSection.video.file) {
      view.classList.add("section-view--cover-clickable");
      view.setAttribute("role", "button");
      view.setAttribute("tabindex", "0");
      view.setAttribute("aria-label", "Кадр 01. Открыть видео");

      function openCoverVideo() {
        activateSection(coverSection);
      }

      view.addEventListener("click", openCoverVideo);
      view.addEventListener("keydown", function (event) {
        if (event.key === "Enter" || event.key === " " || event.key === "Spacebar") {
          event.preventDefault();
          openCoverVideo();
        }
      });
    }
  }

  /* Сообщение, если data.js не подключился или заполнен неверно. */
  function renderErrorMessage() {
    if (!contentEl) {
      return;
    }
    clearElement(contentEl);
    var note = document.createElement("p");
    note.className = "tv__error";
    note.textContent = "Не найдены данные разделов. Откройте файл js/data.js и убедитесь, что в нём задан объект window.PROJECT_DATA с массивом sections.";
    contentEl.appendChild(note);
  }

  /* ---------- Переключение разделов ---------- */

  function activateSection(section, recordHistory) {
    notifyNavigation(section.id);
    if (activeId === section.id) {
      /* Повторный щелчок по активному кадру показывает раздел заново. */
      startSlideshowIfAny();
      startVideoIfAny();
      return;
    }
    /* Кнопка «Назад» возвращает без добавления новой записи в историю. */
    if (recordHistory !== false) {
      sectionHistory.push(activeId);
      updateBackButton();
    }
    activeId = section.id;
    updateActiveButtons();

    var token = (switchToken += 1);

    /* «Меньше анимации» — меняем содержимое сразу, без эффектов. */
    if (!motionAllowed()) {
      renderSection(section);
      startSlideshowIfAny();
      startVideoIfAny();
      screenEl.classList.remove("is-switching");
      return;
    }

    /* Фаза 1: плавное затухание текущего содержимого. */
    screenEl.classList.add("is-switching");
    contentEl.classList.add("is-leaving");

    window.setTimeout(function () {
      if (token !== switchToken) {
        return; /* пользователь уже выбрал другой раздел */
      }
      renderSection(section);
      startSlideshowIfAny();
      startVideoIfAny();

      /* Фаза 2: «проявление» нового содержимого с лёгким мерцанием. */
      contentEl.classList.remove("is-leaving");
      contentEl.classList.remove("is-entering");
      void contentEl.offsetWidth; /* перезапуск CSS-анимации */
      contentEl.classList.add("is-entering");
    }, LEAVE_MS);

    window.setTimeout(function () {
      if (token !== switchToken) {
        return;
      }
      contentEl.classList.remove("is-entering");
      screenEl.classList.remove("is-switching");
    }, LEAVE_MS + ENTER_MS);
  }

  /* ---------- Кнопки «Назад» и «Домой» ---------- */

  /* Состояние «главная страница» (кадр «01») без изменений истории. */
  function showCover() {
    switchToken += 1; /* отменяем незавершённую анимацию смены раздела */
    stopSlideshow();
    activeId = null;
    notifyNavigation(null);
    updateActiveButtons();
    contentEl.classList.remove("is-leaving", "is-entering");
    screenEl.classList.remove("is-switching");
    renderCover();
  }

  /* «Домой»: текущий раздел запоминается в истории — «Назад» сможет
     вернуться к нему с заставки. */
  function goHome() {
    stopSlideshow();
    if (activeId !== null) {
      sectionHistory.push(activeId);
      updateBackButton();
    }
    showCover();
  }

  /* «Назад»: предыдущий раздел (или заставка, если там был null).
     Записи с несуществующими id пропускаются. */
  function goBack() {
    while (sectionHistory.length > 0) {
      var previousId = sectionHistory.pop();
      updateBackButton();
      if (previousId === null) {
        showCover();
        return;
      }
      var section = findSection(previousId);
      if (section) {
        activateSection(section, false);
        return;
      }
    }
    updateBackButton();
  }

  /* «Назад» активна, только когда есть куда возвращаться. */
  function updateBackButton() {
    if (!backButtonEl) {
      return;
    }
    backButtonEl.disabled = sectionHistory.length === 0;
  }

  /* ---------- Полный экран ---------- */

  /* Разворачиваем весь сайт (document.documentElement), а не только
     телевизор. Префиксы webkit/moz/ms — для старых браузеров. */
  function isPageFullscreen() {
    return Boolean(
      document.fullscreenElement ||
      document.webkitFullscreenElement ||
      document.mozFullScreenElement ||
      document.msFullscreenElement
    );
  }

  /* Иконка, подпись и aria-состояние кнопки — по реальному режиму. */
  function updateFullscreenButton() {
    if (!fullscreenButtonEl) {
      return;
    }
    var active = isPageFullscreen();
    var label = active
      ? "Выйти из полного экрана"
      : "Развернуть весь сайт на весь экран";
    if (active) {
      fullscreenButtonEl.classList.add("is-fullscreen");
    } else {
      fullscreenButtonEl.classList.remove("is-fullscreen");
    }
    fullscreenButtonEl.title = label;
    fullscreenButtonEl.setAttribute("aria-label", label);
    fullscreenButtonEl.setAttribute("aria-pressed", active ? "true" : "false");
  }

  function togglePageFullscreen() {
    var root = document.documentElement;

    /* Уже развёрнуто — сворачиваем. */
    if (isPageFullscreen()) {
      if (document.exitFullscreen) {
        document.exitFullscreen();
      } else if (document.webkitExitFullscreen) {
        document.webkitExitFullscreen();
      } else if (document.mozCancelFullScreen) {
        document.mozCancelFullScreen();
      } else if (document.msExitFullscreen) {
        document.msExitFullscreen();
      }
      return;
    }

    /* Разворачиваем весь сайт на весь экран. */
    if (root.requestFullscreen) {
      root.requestFullscreen();
    } else if (root.webkitRequestFullscreen) {
      root.webkitRequestFullscreen();
    } else if (root.mozRequestFullScreen) {
      root.mozRequestFullScreen();
    } else if (root.msRequestFullscreen) {
      root.msRequestFullscreen();
    }
  }

  /* ---------- События ---------- */

  function bindEvents() {
    trackEl.addEventListener("click", function (event) {
      var button = event.target.closest(".film-frame");
      if (!button || !trackEl.contains(button)) {
        return;
      }
      var section = findSection(button.dataset.sectionId);
      if (section) {
        activateSection(section);
      }
    });

    /* Клавиатура: стрелки ведут выбор по всем семи кадрам. */
    trackEl.addEventListener("keydown", function (event) {
      var key = event.key;
      var isNext = key === "ArrowRight" || key === "ArrowDown";
      var isPrev = key === "ArrowLeft" || key === "ArrowUp";
      var isHome = key === "Home";
      var isEnd = key === "End";
      if (!isNext && !isPrev && !isHome && !isEnd) {
        return;
      }
      var currentIndex = frameButtons.indexOf(document.activeElement);
      if (currentIndex === -1) {
        return;
      }
      event.preventDefault();

      var nextIndex;
      if (isNext) {
        nextIndex = Math.min(frameButtons.length - 1, currentIndex + 1);
      } else if (isPrev) {
        nextIndex = Math.max(0, currentIndex - 1);
      } else if (isHome) {
        nextIndex = 0;
      } else {
        nextIndex = frameButtons.length - 1;
      }

      var button = frameButtons[nextIndex];
      button.focus();
      button.click();
    });
  }

  /* ---------- Данные проекта: футер, имя на телевизоре, заголовок ---------- */

  function fillProjectInfo(project) {
    var title = project.title || "Школьный проект";
    var personName = project.personName || "";
    var author = project.author || "";
    var year = project.year ? String(project.year) : "";

    /* Футер: название · автор · год (пустые поля не выводятся). */
    clearElement(footerEl);
    var parts = [
      { text: title, className: "board__footer-title", tag: "strong" },
      author ? { text: author, className: "board__footer-item", tag: "span" } : null,
      year ? { text: year, className: "board__footer-item", tag: "span" } : null
    ].filter(Boolean);

    parts.forEach(function (part, index) {
      if (index > 0) {
        var separator = document.createElement("span");
        separator.className = "board__footer-sep";
        separator.setAttribute("aria-hidden", "true");
        separator.textContent = "·";
        footerEl.appendChild(separator);
      }
      var element = document.createElement(part.tag);
      element.className = part.className;
      element.textContent = part.text;
      footerEl.appendChild(element);
    });

    /* Табличка на корпусе телевизора — имя героя. */
    if (brandEl) {
      brandEl.textContent = personName || title;
    }

    /* Скрытый h1 и заголовок вкладки браузера. */
    if (pageTitleEl) {
      pageTitleEl.textContent = personName
        ? "Интерактивная доска: " + personName
        : "Интерактивная доска: " + title;
    }
    document.title = personName ? personName + " — " + title : title;
  }

  /* ---------- Окно «О проекте» ---------- */

  /* Строит и открывает окно с описанием проекта: кто сделал, кто
     руководитель, какой класс, краткий текст и ссылки на источники.
     Тексты задаются в js/data.js, в project.about; пустые поля
     не показываются. Окно закрывается крестиком, клавишей Esc
     или щелчком по тёмному фону. */
  function openAbout() {
    if (document.querySelector(".about-overlay")) {
      return; /* окно уже открыто */
    }
    var project = (data && data.project) || {};
    var about = project.about || {};

    var overlay = document.createElement("div");
    overlay.className = "about-overlay";

    var card = document.createElement("div");
    card.className = "about-card";
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");
    card.setAttribute("aria-labelledby", "about-title");

    var closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.className = "about-card__close";
    closeButton.setAttribute("aria-label", "Закрыть окно");
    closeButton.innerHTML =
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M4 4l8 8M12 4l-8 8"/></svg>';

    var kicker = document.createElement("p");
    kicker.className = "about-card__kicker";
    kicker.textContent = project.title || "Интерактивный проект";

    var title = document.createElement("h2");
    title.className = "about-card__title";
    title.id = "about-title";
    title.textContent = "О проекте";

    var rule = document.createElement("span");
    rule.className = "about-card__rule";
    rule.setAttribute("aria-hidden", "true");

    card.appendChild(closeButton);
    card.appendChild(kicker);
    card.appendChild(title);
    card.appendChild(rule);

    if (about.text) {
      var aboutText = document.createElement("p");
      aboutText.className = "about-card__text";
      aboutText.textContent = about.text;
      card.appendChild(aboutText);
    }

    /* Строки «кто сделал / руководитель / класс / телефон». Телефон —
       ссылка tel:: на телефоне тап по номеру открывает набор. */
    var supervisorPhone = about.supervisorPhone || "";
    var rows = [
      { label: "Автор", value: about.author || project.author || "" },
      { label: "Класс", value: about.className || "" },
      { label: "Руководитель", value: about.supervisor || "" },
      {
        label: "Телефон",
        value: supervisorPhone,
        href: supervisorPhone
          ? "tel:" + supervisorPhone.replace(/[^+\d]/g, "")
          : ""
      }
    ].filter(function (row) { return row.value; });

    if (rows.length) {
      var rowsList = document.createElement("dl");
      rowsList.className = "about-card__rows";
      rows.forEach(function (row) {
        var item = document.createElement("div");
        item.className = "about-card__row";
        var term = document.createElement("dt");
        term.textContent = row.label;
        var detail = document.createElement("dd");
        if (row.href) {
          /* Значение-ссылка (телефон руководителя): тап открывает набор. */
          var rowLink = document.createElement("a");
          rowLink.href = row.href;
          rowLink.textContent = row.value;
          detail.appendChild(rowLink);
        } else {
          detail.textContent = row.value;
        }
        item.appendChild(term);
        item.appendChild(detail);
        rowsList.appendChild(item);
      });
      card.appendChild(rowsList);
    }

    var sources = Array.isArray(about.sources)
      ? about.sources.filter(function (source) {
          return source && (source.url || source.label);
        })
      : [];
    if (sources.length) {
      var sourcesTitle = document.createElement("h3");
      sourcesTitle.className = "about-card__subtitle";
      sourcesTitle.textContent = "Источники информации";

      var sourcesList = document.createElement("ul");
      sourcesList.className = "about-card__sources";
      sources.forEach(function (source) {
        var item = document.createElement("li");

        /* С url источник превращается в ссылку на сайт; без url это
           текстовая строка — книга, архив, воспоминания. */
        if (source.url) {
          var link = document.createElement("a");
          link.href = source.url;
          link.target = "_blank";
          link.rel = "noopener";
          link.textContent = source.label || source.url;
          item.appendChild(link);
        } else {
          var text = document.createElement("span");
          text.className = "about-card__source-text";
          text.textContent = source.label;
          item.appendChild(text);
        }

        sourcesList.appendChild(item);
      });
      card.appendChild(sourcesTitle);
      card.appendChild(sourcesList);
    }

    function closeAbout() {
      if (overlay.parentNode) {
        document.body.removeChild(overlay);
      }
      document.removeEventListener("keydown", onKeydown);
      if (aboutButtonEl) {
        aboutButtonEl.focus();
      }
    }

    function onKeydown(event) {
      if (event.key === "Escape" || event.key === "Esc") {
        event.preventDefault();
        closeAbout();
      }
    }

    overlay.addEventListener("click", function (event) {
      if (event.target === overlay) {
        closeAbout();
      }
    });
    closeButton.addEventListener("click", closeAbout);
    document.addEventListener("keydown", onKeydown);

    overlay.appendChild(card);
    document.body.appendChild(overlay);

    /* фокус сразу в окно: Esc работает, программа чтения с экрана
       объявляет диалог */
    try {
      closeButton.focus({ preventScroll: true });
    } catch (e) {
      closeButton.focus();
    }
  }

  /* ---------- Запуск ---------- */

  function init() {
    if (!contentEl || !trackEl || !footerEl) {
      return;
    }
    if (sections.length === 0) {
      fillProjectInfo((data && data.project) || {});
      renderErrorMessage();
      return;
    }

    buildNavigation();
    fillProjectInfo(data.project || {});
    bindEvents();

    if (homeButtonEl) {
      homeButtonEl.addEventListener("click", goHome);
    }

    if (backButtonEl) {
      backButtonEl.addEventListener("click", goBack);
    }

    if (fullscreenButtonEl) {
      fullscreenButtonEl.addEventListener("click", togglePageFullscreen);
    }

    if (aboutButtonEl) {
      aboutButtonEl.addEventListener("click", openAbout);
    }

    /* Иконка кнопки следует за реальным состоянием: событие приходит
       и после выхода из полного экрана клавишей Esc. */
    document.addEventListener("fullscreenchange", updateFullscreenButton);
    document.addEventListener("webkitfullscreenchange", updateFullscreenButton);
    updateFullscreenButton();
    updateBackButton(); /* старт: истории ещё нет, «Назад» неактивна */

    /* При открытии сайта на экране — заставка «главной страницы»
       (media/0/1.jpg), разделы открываются щелчком по кадру киноленты. */
    renderCover();
  }

  init();
})();
