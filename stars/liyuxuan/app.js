(() => {
  'use strict';

  const slug = 'liyuxuan';
  const modules = window.NiuniuStarModules;
  const home = document.getElementById('home');
  const content = document.getElementById('starContent');
  const view = document.getElementById('starView');
  const navLinks = document.querySelectorAll('[data-route]');
  const ui = { clipPlat: 'all', galFilter: 'all', memeQ: '', memeCat: 'all', openMemeId: 0, submitKind: 'clip' };
  const pages = {
    archive: modules.renderArchivePage,
    clips: modules.renderClipsPage,
    gallery: modules.renderGalleryPage,
    submit: modules.renderSubmitPage,
  };

  const lightbox = document.getElementById('lightboxDialog');
  const lightboxTitle = document.getElementById('lbTitle');
  const lightboxImage = document.getElementById('lbImage');
  const lightboxDownload = document.getElementById('lbDownload');
  const toastElement = document.getElementById('starToast');
  let data;
  let route = parseRoute();
  let loading = false;
  let refreshAfterPublish = false;
  let loadFailed = false;
  let toastTimer;

  function setupPortraits() {
    const hero = home.querySelector('.hero');
    const slides = [...hero.querySelectorAll('.portrait-slide')];
    const controls = hero.querySelector('.photo-controls');
    const steps = controls.querySelectorAll('[data-step]');
    const strip = controls.querySelector('.photo-strip');
    const auto = controls.querySelector('.auto-scene');
    const preferenceKey = 'liyuxuan.scene';
    let preference;
    try { preference = localStorage.getItem(preferenceKey); } catch {}
    let automatic = preference === 'auto';
    let pending;
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const air = hero.querySelector('.scene-air');
    // Use the same staggered positions across scenes. Keep the face and title clear.
    const positions = [[4, 35], [94, 62], [17, 18], [37, 26], [2, 72], [88, 12],
      [31, 8], [97, 31], [10, 26], [41, 16], [25, 32], [91, 74], [46, 5], [35, 69]];
    positions.forEach(([x, y], i) => {
      const fleck = document.createElement('i');
      fleck.style.setProperty('--x', x + '%');
      fleck.style.top = y + '%';
      fleck.style.setProperty('--size', .55 + (i * 7 % 11) / 14);
      fleck.style.setProperty('--period', 8 + (i * 3 % 7) + 's');
      fleck.style.animationDelay = -(i * 2.71 + 1.6) + 's';
      air.append(fleck);
    });
    const visibility = new IntersectionObserver(([entry]) => {
      hero.classList.toggle('out-of-view', !entry.isIntersecting);
    });
    visibility.observe(hero);
    let index = 0;
    let drag;

    function syncControls() {
      controls.hidden = !slides.length;
      for (const button of [...steps, auto]) button.hidden = slides.length < 2;
      auto.setAttribute('aria-pressed', String(automatic));
      const current = slides[index];
      if (!current) return;
      home.dataset.scene = current.dataset.scene;
      document.getElementById('sceneName').textContent = current.dataset.name;
      document.getElementById('sceneGreeting').textContent = current.dataset.caption;
      slides.forEach((slide, i) => {
        slide.classList.toggle('is-current', i === index);
        slide.setAttribute('aria-hidden', String(i !== index));
        strip.children[i].setAttribute('aria-pressed', String(i === index));
      });
    }

    function remember(value) {
      automatic = value === 'auto';
      auto.setAttribute('aria-pressed', String(automatic));
      try { localStorage.setItem(preferenceKey, value); } catch {}
    }

    async function select(slide, direction = 1) {
      if (!slide || slide === slides[index]) {
        pending = null;
        return;
      }
      pending = slide;
      const image = slide.querySelector('img');
      // Keep the current portrait visible until the last requested one is ready.
      try { await image.decode(); } catch {
        if (!image.naturalWidth) {
          if (pending === slide) pending = null;
          return;
        }
      }
      if (pending !== slide || !slides.includes(slide)) return;
      pending = null;
      const previous = slides[index];
      index = slides.indexOf(slide);
      if (previous === slide) return;
      slides.forEach(item => item.getAnimations().forEach(animation => animation.cancel()));
      syncControls();
      if (reducedMotion.matches) return;
      const timing = { duration: 560, easing: 'cubic-bezier(.22,.68,.23,1)' };
      previous.animate([{ opacity: 1 }, { opacity: 1 }], timing);
      slide.animate([
        { opacity: 0, transform: 'translateX(' + direction * 1.5 + '%)' },
        { opacity: 1, transform: 'none' },
      ], timing);
    }

    function choose(slide, direction) {
      if (!slide) return;
      remember(slide.dataset.scene);
      select(slide, direction);
    }

    function changePhoto(step) {
      if (slides.length < 2) return;
      const from = pending ? slides.indexOf(pending) : index;
      choose(slides[(from + step + slides.length) % slides.length], step);
    }

    function byName(name) {
      return slides.find(slide => slide.dataset.scene === name) || slides[0];
    }

    function followClock() {
      if (!automatic || document.hidden) return;
      const hour = new Date().getHours();
      const scene = hour < 5 || hour >= 20 ? 'night' : hour < 11 ? 'day' : hour < 16 ? 'railing' : 'coast';
      select(byName(scene));
    }

    for (const slide of [...slides]) {
      const photo = slide.querySelector('img');
      slide.style.setProperty('--photo', 'url("' + photo.src + '")');
      const thumb = document.createElement('button');
      thumb.type = 'button';
      thumb.dataset.scene = slide.dataset.scene;
      thumb.setAttribute('aria-label', slide.dataset.name + '，' + photo.alt);
      thumb.title = slide.dataset.name;
      const preview = new Image();
      preview.alt = '';
      preview.src = photo.src;
      preview.draggable = false;
      thumb.append(preview);
      strip.append(thumb);
      thumb.onclick = () => choose(slide, slides.indexOf(slide) < index ? -1 : 1);

      function unavailable() {
        const i = slides.indexOf(slide);
        if (i < 0) return;
        if (pending === slide) pending = null;
        slides.splice(i, 1);
        thumb.remove();
        slide.remove();
        if (i < index) index--;
        if (index >= slides.length) index = 0;
        syncControls();
      }
      photo.addEventListener('error', unavailable);
      if (photo.complete && !photo.naturalWidth) queueMicrotask(unavailable);
    }
    syncControls();
    if (automatic) followClock();
    else if (preference) select(byName(preference));
    setInterval(followClock, 60_000);
    document.addEventListener('visibilitychange', followClock);
    auto.onclick = () => {
      if (automatic) {
        pending = null;
        remember(slides[index].dataset.scene);
        toast('已关闭自动换景');
      } else {
        remember('auto');
        followClock();
        toast('已开启自动换景，按本地时间切换照片');
      }
    };
    steps.forEach(button => {
      button.onclick = () => changePhoto(Number(button.dataset.step));
    });
    controls.querySelector('.view-original').onclick = () => {
      const photo = slides[index]?.querySelector('img');
      if (photo) openLightbox({ title: photo.alt, image_url: photo.src });
    };
    window.addEventListener('keydown', event => {
      if (event.target.closest('input, textarea, [contenteditable]')) return;
      if (home.hidden || event.altKey || event.ctrlKey || event.metaKey || document.querySelector('dialog[open]')) return;
      if (event.defaultPrevented || !['ArrowLeft', 'ArrowRight'].includes(event.key) || hero.getBoundingClientRect().bottom < innerHeight / 2) return;
      event.preventDefault();
      changePhoto(event.key === 'ArrowRight' ? 1 : -1);
    });

    hero.addEventListener('pointerdown', event => {
      if (slides.length < 2 || !event.isPrimary || event.button !== 0 || event.target.closest('a, button')) return;
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
      hero.setPointerCapture(event.pointerId);
    });
    hero.addEventListener('pointermove', event => {
      if (drag?.id !== event.pointerId || !slides.length || reducedMotion.matches) return;
      const dx = event.clientX - drag.x;
      if (Math.abs(dx) < Math.abs(event.clientY - drag.y)) return;
      const shift = Math.max(-.04, Math.min(.04, dx * .25 / hero.clientWidth));
      slides[index].style.transform = 'translateX(' + shift * 100 + '%) scale(' + (1 + 2 * Math.abs(shift)) + ')';
    });
    hero.addEventListener('pointerup', event => {
      if (drag?.id !== event.pointerId) return;
      const dx = event.clientX - drag.x;
      if (Math.abs(dx) > Math.max(36, Math.abs(event.clientY - drag.y) * 1.3)) {
        changePhoto(dx < 0 ? 1 : -1);
      } else if (!reducedMotion.matches && Math.hypot(dx, event.clientY - drag.y) < 6) {
        const bounds = air.getBoundingClientRect();
        const ripple = document.createElement('span');
        ripple.className = 'water-ring';
        ripple.style.left = event.clientX - bounds.left + 'px';
        ripple.style.top = event.clientY - bounds.top + 'px';
        air.querySelector('.water-ring')?.remove();
        air.append(ripple);
        ripple.onanimationend = () => ripple.remove();
      }
    });
    hero.addEventListener('lostpointercapture', event => {
      if (drag?.id !== event.pointerId) return;
      drag = null;
      const slide = slides[index];
      if (slide?.style.transform) {
        slide.animate([{ transform: slide.style.transform }, { transform: 'none' }], { duration: 180 });
        slide.style.transform = '';
      }
    });
  }

  setupPortraits();

  function parseRoute() {
    const hash = location.hash.replace(/^#\/?/, '').split('?')[0].toLowerCase();
    if (hash === 'wall') return 'wall';
    if (hash === 'memes') return 'archive';
    if (hash === 'stickers') return 'clips';
    return Object.hasOwn(pages, hash) ? hash : 'home';
  }

  function formatDuration(value) {
    const minutes = Math.floor(Math.max(0, value) / 60);
    if (value > 0 && minutes === 0) return '不到 1 分钟';
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    if (!hours) return rest + ' 分钟';
    return rest ? hours + ' 小时 ' + rest + ' 分' : hours + ' 小时';
  }

  function renderMetric(id, value, format) {
    const element = document.getElementById(id);
    const valid = Number.isFinite(value) && value >= 0;
    element.parentElement.hidden = !valid;
    element.textContent = valid ? format(value) : '';
  }

  function renderLive() {
    const live = loadFailed ? null : data?.star.live;
    const status = { ON: '直播中', OFF: '休息中' }[live?.live_status];
    const badge = document.getElementById('liveBadge');
    badge.hidden = !status;
    badge.textContent = status ?? '';
    badge.classList.toggle('is-live', live?.live_status === 'ON');
    renderMetric('liveDuration', live?.live_seconds, formatDuration);
    renderMetric('liveChats', live?.chats, value => value.toLocaleString('zh-CN'));
  }

  const noteList = document.getElementById('noteList');
  const editor = noteList.querySelector('.note-editor');
  const noteDialog = document.getElementById('noteDialog');
  const prevNote = document.getElementById('prevNote');
  const nextNote = document.getElementById('nextNote');
  const noteDate = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric' });
  const notePages = document.querySelector('.note-pages');
  const support = document.querySelector('.support');
  const wallPreview = document.querySelector('.wall-preview');
  let notePage = 0;
  let noteLimit = 0;
  let renderedNotes;

  function changeNotePage(step) {
    if (step < 0 ? prevNote.disabled : nextNote.disabled) return;
    notePage += step;
    renderNotes();
    if (noteList.getBoundingClientRect().top < 0) noteList.scrollIntoView({ block: 'start' });
  }

  prevNote.onclick = () => changeNotePage(-1);
  nextNote.onclick = () => changeNotePage(1);
  noteList.addEventListener('keydown', event => {
    if (event.target.closest('form')) return;
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    const direction = event.key === 'ArrowRight' ? 1 : -1;
    const item = event.target.closest('li');
    let next = direction > 0 ? item.nextElementSibling : item.previousElementSibling;
    if (!next) {
      if (direction > 0 ? nextNote.disabled : prevNote.disabled) return;
      changeNotePage(direction);
      next = direction > 0 ? editor.nextElementSibling : noteList.lastElementChild;
    }
    next.querySelector('button:not([hidden]), textarea').focus();
  });

  let swipeStart;
  noteList.addEventListener('touchstart', event => {
    swipeStart = event.touches.length === 1 && !event.target.closest('form') ? event.touches[0] : null;
  }, { passive: true });
  noteList.addEventListener('touchend', event => {
    if (!swipeStart) return;
    const end = event.changedTouches[0];
    const dx = end.clientX - swipeStart.clientX;
    const dy = end.clientY - swipeStart.clientY;
    swipeStart = null;
    if (Math.abs(dx) < Math.max(44, Math.abs(dy) * 1.5)) return;
    event.preventDefault();
    changeNotePage(dx < 0 ? 1 : -1);
  });

  // Keep the first visible message in view when the grid changes columns.
  new ResizeObserver(() => {
    if (route === 'wall' && noteLimit !== notesPerPage()) renderNotes();
  }).observe(support);

  function notesPerPage() {
    // Reserve the first slot of every three-row page for the editor.
    return 3 * (Number(getComputedStyle(noteList).getPropertyValue('--columns')) || 1) - 1;
  }

  function fillNote(element, note) {
    const date = new Date(note.created_at);
    const author = element.querySelector('.note-author');
    element.querySelector('.note-text').textContent = note.content;
    author.textContent = '@' + (note.nick || '匿名');
    if (Number(note.member_verified) === 1) {
      const badge = document.createElement('span');
      badge.className = 'note-verified';
      badge.textContent = '✓ 已认证虎牙';
      author.appendChild(badge);
    }
    element.querySelector('.note-date').textContent = note.pinned ? '置顶' :
      note.created_at && Number.isFinite(date.getTime()) ? noteDate.format(date) : '';
  }

  const likesKey = 'liyuxuan.likedNotes';
  const likedNotes = new Set();
  const pendingLikes = new Map();
  const confirmedLikes = new Map();
  try {
    const saved = JSON.parse(localStorage.getItem(likesKey));
    if (Array.isArray(saved)) saved.forEach(id => likedNotes.add(id));
  } catch {}

  function updateLike(button, note) {
    const id = Number(note.id);
    const busy = pendingLikes.has(id);
    const count = Math.max(Number(note.likes) || 0, pendingLikes.get(id) || 0, confirmedLikes.get(id) || 0);
    button.setAttribute('aria-pressed', String(busy || likedNotes.has(id)));
    button.setAttribute('aria-busy', String(busy));
    button.setAttribute('aria-label', '赞同' + (note.nick || '匿名') + '的便签，' + count + ' 个赞');
    button.querySelector('span').textContent = count.toLocaleString('zh-CN');
    button.onclick = () => likeNote(id, count);
  }

  async function likeNote(id, count) {
    if (!Number.isSafeInteger(id) || pendingLikes.has(id)) return;
    if (likedNotes.has(id)) return toast('这张便签已经点过赞了');
    pendingLikes.set(id, count + 1);
    renderNotes();
    try {
      const response = await fetch('/api/cosmos/wall/' + id + '/like', {
        method: 'POST', signal: AbortSignal.timeout(12_000),
      });
      const result = await response.json();
      if (!response.ok || !result.ok || !Number.isFinite(result.likes)) throw new Error('like');
      confirmedLikes.set(id, result.likes);
      likedNotes.add(id);
      try { localStorage.setItem(likesKey, JSON.stringify([...likedNotes].slice(-500))); } catch {}
    } catch {
      toast('点赞失败，请稍后再试');
    } finally {
      pendingLikes.delete(id);
      renderNotes();
    }
  }

  function renderWallPreview(notes) {
    // Prefer a recent short message, keeping pinned notes first and skipping repeated phrases.
    const readable = notes.filter(note => !/^(.{1,4})\1{3,}$/u.test(note.content.replace(/\s/g, '')));
    const note = readable.find(note => [...note.content.trim()].length <= 40) || readable[0];
    wallPreview.querySelector('.note-signature').hidden = !note;
    if (note) {
      fillNote(wallPreview, note);
    } else {
      wallPreview.querySelector('.note-text').textContent = data ? '来给鲤鱼炫留句话吧。' :
        loadFailed ? '便签暂时无法加载' : '正在读取便签…';
    }
  }

  // Keep confirmed notes visible while the read endpoint catches up.
  let recentNotes = [];
  function renderNotes(publishedId) {
    const saved = Array.isArray(data?.notes) ? data.notes : [];
    recentNotes = recentNotes.filter(note => Date.now() - note.created_at < 120_000 &&
      !saved.some(item => item?.id === note.id));
    const notes = [...recentNotes, ...saved]
      .filter(note => typeof note?.content === 'string' && note.content.trim())
      .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.created_at - a.created_at);
    if (route !== 'wall') {
      if (route === 'home') renderWallPreview(notes);
      return;
    }
    const message = document.getElementById('noteMessage');
    message.hidden = notes.length > 0;
    if (!notes.length) {
      message.textContent = data ? '还没有便签，来写下第一张吧。' :
        loadFailed ? '便签暂时无法加载' : '正在加载便签…';
    }

    const limit = notesPerPage();
    const pageCount = Math.ceil(notes.length / limit);
    const firstIndex = notePage * noteLimit;
    notePage = Math.max(0, Math.min(pageCount - 1, Math.floor(firstIndex / limit)));
    const publishedIndex = publishedId ? notes.findIndex(note => note.id === publishedId) : -1;
    if (publishedIndex >= 0) notePage = Math.floor(publishedIndex / limit);
    noteLimit = limit;
    notePages.hidden = pageCount < 2;
    prevNote.disabled = notePage === 0;
    nextNote.disabled = notePage >= pageCount - 1;
    document.getElementById('notePage').textContent = pageCount ? (notePage + 1) + ' / ' + pageCount : '';

    // Don't rebuild the current page on a live refresh unless its notes changed.
    const start = notePage * limit;
    const visible = notes.slice(start, start + limit);
    const key = JSON.stringify(visible.map(n => [n.id, n.content, n.nick, n.pinned, n.created_at]));
    if (key === renderedNotes) {
      noteList.querySelectorAll('.note-like').forEach((button, i) => updateLike(button, visible[i]));
      return;
    }
    renderedNotes = key;
    const template = document.getElementById('noteTemplate');
    // Leave the editor mounted so refreshes and column changes preserve typing.
    while (editor.nextElementSibling) editor.nextElementSibling.remove();
    noteList.append(...visible.map(note => {
      const item = template.content.firstElementChild.cloneNode(true);
      fillNote(item, note);
      updateLike(item.querySelector('.note-like'), note);
      item.querySelector('.note-open').onclick = () => {
        fillNote(noteDialog, note);
        noteDialog.showModal();
      };
      return item;
    }));
    if (publishedIndex >= 0 && !home.hidden) {
      const card = noteList.children[publishedIndex - start + 1].querySelector('button');
      card.focus({ preventScroll: true });
      card.scrollIntoView({ block: 'nearest' });
    }
  }

  const writeNote = document.querySelector('.write-note');
  const closeNote = document.getElementById('closeNote');
  const noteForm = document.getElementById('noteForm');
  const noteNick = document.getElementById('noteNick');
  const noteContent = document.getElementById('noteContent');
  const noteError = document.getElementById('noteError');
  const publishNote = document.getElementById('publishNote');
  const previewNote = document.getElementById('previewNote');

  function setEditorOpen(open) {
    noteForm.hidden = !open;
    writeNote.hidden = open;
    writeNote.setAttribute('aria-expanded', String(open));
    writeNote.querySelector('strong').textContent = noteContent.value || noteNick.value ? '继续写便签' : '写一张便签';
  }
  writeNote.onclick = () => {
    setEditorOpen(true);
    noteContent.focus();
  };
  closeNote.onclick = () => {
    setEditorOpen(false);
    writeNote.focus({ preventScroll: true });
  };
  noteForm.onkeydown = event => {
    if (event.key === 'Escape' && !event.isComposing) closeNote.click();
  };
  function updateDraft() {
    noteError.textContent = '';
    document.getElementById('noteCount').textContent = noteContent.value.length + ' / 240';
  }
  noteForm.oninput = updateDraft;

  function readNote() {
    const nick = noteNick.value.trim();
    const content = noteContent.value.trim();
    if (!nick || content.length < 2) {
      noteError.textContent = !nick ? '请填写昵称' : '请至少写两个字';
      (!nick ? noteNick : noteContent).focus();
      return null;
    }
    return { nick, content };
  }

  previewNote.onclick = () => {
    const note = readNote();
    if (!note) return;
    fillNote(noteDialog, { ...note, created_at: Date.now() });
    noteDialog.showModal();
  };

  noteForm.onsubmit = async event => {
    event.preventDefault();
    if (publishNote.disabled) return;
    const note = readNote();
    if (!note) return;
    noteError.textContent = '';
    closeNote.disabled = publishNote.disabled = previewNote.disabled = true;
    noteNick.readOnly = noteContent.readOnly = true;
    const publishLabel = publishNote.textContent;
    publishNote.textContent = '发布中…';
    try {
      const response = await fetch('/api/cosmos/submit/wall', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ star_slug: slug, ...note }),
        signal: AbortSignal.timeout(12_000),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok) {
        noteError.textContent = result.error || '发布失败，请稍后再试。';
        return;
      }
      noteForm.reset();
      setEditorOpen(false);
      updateDraft();
      toast(result.message || '便签已发布');
      notePage = 0;
      if (result.status === 'approved' && result.id) {
        recentNotes.unshift({
          ...note,
          id: result.id,
          nick: result.member_verified ? '我' : note.nick,
          member_verified: Number(result.member_verified) === 1 ? 1 : 0,
          created_at: Date.now(),
        });
        renderNotes(result.id);
      }
      if (loading) refreshAfterPublish = true;
      else load();
    } catch {
      noteError.textContent = '未能确认发布结果，请先查看应援便签再重试。';
    } finally {
      closeNote.disabled = publishNote.disabled = previewNote.disabled = false;
      noteNick.readOnly = noteContent.readOnly = false;
      publishNote.textContent = publishLabel;
    }
  };

  function render() {
    home.hidden = route !== 'home' && route !== 'wall';
    content.hidden = !home.hidden;
    home.querySelector('.hero').hidden = wallPreview.hidden = route !== 'home';
    support.hidden = route !== 'wall';
    renderLive();
    if (content.hidden) {
      renderNotes();
      return;
    }

    navLinks.forEach((link) => {
      if (link.dataset.route === route) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    if (data) {
      view.innerHTML = pages[route](data, ui);
    } else if (loadFailed) {
      view.innerHTML = '<div class="load-message"><p role="status">暂时无法读取主播档案。</p><button type="button" class="sm-btn" id="retryStar">重新连接</button></div>';
      document.getElementById('retryStar').addEventListener('click', load);
    } else {
      view.innerHTML = '<p class="load-message" role="status">正在读取主播档案…</p>';
    }
  }

  async function load() {
    if (loading) return;
    const hadData = Boolean(data);
    loading = true;
    loadFailed = false;
    if (!hadData) render();

    try {
      const response = await fetch('/api/cosmos/star/' + slug, {
        cache: 'no-store',
        signal: AbortSignal.timeout(12_000),
      });
      if (!response.ok) throw new Error('无法读取主播档案');
      const fresh = await response.json();
      if (!fresh.star) throw new Error('缺少主播资料');
      data = fresh;
    } catch {
      loadFailed = true;
    } finally {
      loading = false;
      if (!hadData || route === 'home' || route === 'wall') render();
      else renderLive();
      if (refreshAfterPublish) {
        refreshAfterPublish = false;
        load();
      }
    }
  }

  function toast(message) {
    toastElement.textContent = message;
    toastElement.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastElement.hidden = true; }, 3200);
  }

  function openLightbox(item) {
    if (!item.image_url) return;
    let url;
    try {
      url = new URL(item.image_url, location.origin);
    } catch {
      return;
    }
    if (!['http:', 'https:'].includes(url.protocol)) return;
    lightboxTitle.textContent = item.title || '原图预览';
    lightboxImage.alt = item.alt || item.title || '';
    lightboxImage.src = url.href;
    lightboxDownload.href = url.href;
    lightbox.showModal();
  }

  modules.bindInteractions({ root: view, slug, getData: () => data, ui, rerender: render, toast, openLightbox });
  window.addEventListener('hashchange', () => {
    route = parseRoute();
    render();
    window.scrollTo(0, 0);
  });
  load();
  setInterval(() => {
    if ((route === 'home' || route === 'wall') && !document.hidden) load();
  }, 60_000);
})();
