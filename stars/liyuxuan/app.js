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
    wall: modules.renderWallPage,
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
  let loadFailed = false;
  let toastTimer;

  function setupPortraits() {
    const hero = home.querySelector('.hero');
    const backdrop = document.getElementById('portraits');
    const slides = [...backdrop.querySelectorAll('.portrait-slide')];
    const controls = hero.querySelector('.photo-controls');
    const number = document.getElementById('photoNumber');
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    let index = 0;
    let drag;
    let framePending = false;
    let lastProgress;

    function updateBackdrop() {
      framePending = false;
      if (home.hidden) return;
      const progress = Math.max(0, Math.min(1, scrollY / backdrop.clientHeight));
      if (lastProgress === progress) return;
      lastProgress = progress;
      backdrop.style.setProperty('--scroll', progress);
      hero.style.setProperty('--scroll', progress);
      hero.classList.toggle('past-intro', progress >= .4);
    }

    function requestUpdate() {
      if (framePending || home.hidden) return;
      framePending = true;
      requestAnimationFrame(updateBackdrop);
    }

    window.addEventListener('scroll', requestUpdate, { passive: true });
    window.addEventListener('resize', requestUpdate);
    window.addEventListener('pageshow', requestUpdate);
    updateBackdrop();

    function updateCounter() {
      controls.hidden = slides.length < 2;
      if (!slides.length) return;
      document.getElementById('photoTotal').textContent = String(slides.length).padStart(2, '0');
      controls.style.setProperty('--part', 100 / slides.length + '%');
      number.textContent = String(index + 1).padStart(2, '0');
      number.parentElement.setAttribute('aria-label', '第 ' + (index + 1) + ' 张，共 ' + slides.length + ' 张。' + slides[index].querySelector('img').alt);
      controls.style.setProperty('--position', index * 100 + '%');
    }

    updateCounter();

    function changePhoto(step) {
      if (!slides.length) return;
      const previous = slides[index];
      const offset = previous.style.transform || 'translateX(0)';
      previous.style.transform = '';
      const next = (index + step + slides.length) % slides.length;
      const slide = slides[next];
      if (slide === previous) return;
      index = next;
      for (const item of slides) {
        item.getAnimations().forEach(animation => animation.cancel());
        item.classList.toggle('is-current', item === slide);
        item.setAttribute('aria-hidden', String(item !== slide));
      }
      updateCounter();
      if (reducedMotion.matches) return;
      const timing = { duration: 620, easing: 'cubic-bezier(.22,.68,.23,1)' };
      // A single fade over an opaque slide keeps the photo and its edges in sync.
      previous.animate([
        { opacity: 1, transform: offset },
        { opacity: 1, transform: 'none' },
      ], timing);
      slide.animate([
        { opacity: 0, transform: 'translateX(' + step * 3 + '%) scale(1.06)' },
        { opacity: 1, transform: 'none' },
      ], timing);
    }

    controls.querySelectorAll('button').forEach(button => {
      button.onclick = () => changePhoto(Number(button.dataset.step));
    });
    // A missing file must not block swiping to the rest of the gallery.
    for (const slide of [...slides]) {
      function unavailable() {
        const i = slides.indexOf(slide);
        if (i < 0) return;
        slides.splice(i, 1);
        slide.hidden = true;
        slide.classList.remove('is-current');
        if (i < index) index--;
        if (index >= slides.length) index = 0;
        if (slides.length) {
          slides[index].classList.add('is-current');
          slides[index].setAttribute('aria-hidden', 'false');
        }
        updateCounter();
      }
      const photo = slide.querySelector('img');
      photo.addEventListener('error', unavailable);
      if (photo.complete && !photo.naturalWidth) unavailable();
    }
    window.addEventListener('keydown', event => {
      if (home.hidden || event.altKey || event.ctrlKey || event.metaKey || document.querySelector('dialog[open]')) return;
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key) || hero.getBoundingClientRect().bottom < innerHeight / 2) return;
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

  const player = document.getElementById('player');
  const frame = document.getElementById('videoFrame');
  const partSelect = document.getElementById('videoPart');
  const source = document.getElementById('videoSource');

  function playVideo(video) {
    const { bvid, title, parts = [] } = video;
    document.getElementById('videoTitle').textContent = video.date ? video.date + ' · ' + title : title;
    partSelect.hidden = parts.length < 2;
    partSelect.replaceChildren(...parts.map((_, i) => new Option('第 ' + (i + 1) + ' / ' + parts.length + ' 集', i)));
    const iframe = document.createElement('iframe');
    iframe.title = title;
    iframe.allow = 'autoplay; fullscreen; picture-in-picture';
    iframe.referrerPolicy = 'strict-origin-when-cross-origin';

    function selectPart() {
      const index = Number(partSelect.value);
      const params = new URLSearchParams({ bvid, page: index + 1, autoplay: 1, danmaku: 0 });
      if (parts[index]) params.set('cid', parts[index]);
      iframe.src = 'https://player.bilibili.com/player.html?' + params;
      source.href = 'https://www.bilibili.com/video/' + bvid + '/?p=' + (index + 1);
    }

    partSelect.onchange = selectPart;
    selectPart();
    frame.replaceChildren(iframe);
    player.showModal();
  }

  player.addEventListener('close', () => {
    frame.replaceChildren();
    source.removeAttribute('href');
    partSelect.onchange = null;
  });

  const clipList = document.getElementById('clipList');
  const clipSort = document.querySelector('.clip-sort');
  const moreClips = document.getElementById('moreClips');
  const lessClips = document.getElementById('lessClips');
  const retryClips = document.getElementById('retryClips');
  const pageSize = 6;
  let clipLimit = pageSize;
  let popular = false;
  let renderedClips = [];

  function makeClip(video) {
    const item = document.getElementById('clipTemplate').content.firstElementChild.cloneNode(true);
    const img = item.querySelector('img');
    if (video.cover_url) {
      img.onerror = () => img.remove();
      img.src = video.cover_url;
    } else img.remove();
    const plays = video.play_count;
    const count = plays >= 10000 ? (plays / 10000).toFixed(1) + '万' : plays?.toLocaleString('zh-CN');
    item.querySelector('.clip-length').textContent = video.duration || '';
    item.querySelector('.video-title').textContent = video.title;
    item.querySelector('.video-meta').textContent = [video.author_nick, count && count + ' 播放'].filter(Boolean).join('  ·  ');
    item.querySelector('button').onclick = () => playVideo(video);
    return item;
  }

  function renderClips() {
    const clips = [];
    const seen = new Set();
    for (const video of Array.isArray(data?.clips) ? data.clips : []) {
      if (video?.platform !== 'bilibili') continue;
      const bvid = video.bvid || video.url?.match(/\/video\/(BV[\da-zA-Z]{10})/)?.[1];
      if (!/^BV[\da-zA-Z]{10}$/.test(bvid) || seen.has(bvid)) continue;
      seen.add(bvid);
      clips.push({ ...video, bvid });
    }

    const message = document.querySelector('.clip-message');
    message.hidden = clips.length > 0;
    retryClips.hidden = Boolean(data) || !loadFailed;
    if (!clips.length) {
      message.textContent = data ? '暂无切片' : loadFailed ? '切片暂时无法加载' : '正在加载切片…';
    }
    clipSort.hidden = clips.length < 2;
    moreClips.hidden = clips.length <= clipLimit;
    lessClips.hidden = clipLimit <= pageSize || clips.length <= pageSize;
    clips.sort((a, b) => popular
      ? (b.play_count || 0) - (a.play_count || 0)
      : (b.pub_ts || b.created_at) - (a.pub_ts || a.created_at));

    // Preserve existing thumbnails when expanding the list or refreshing live data.
    if (player.open) return;
    const visible = clips.slice(0, clipLimit);
    const keys = visible.map(({ bvid, title, cover_url, duration, author_nick, play_count }) =>
      JSON.stringify([bvid, title, cover_url, duration, author_nick, play_count]));
    let keep = 0;
    while (keep < keys.length && keys[keep] === renderedClips[keep]) keep++;
    while (clipList.childElementCount > keep) clipList.lastElementChild.remove();
    clipList.append(...visible.slice(keep).map(makeClip));
    renderedClips = keys;
  }

  retryClips.onclick = load;
  clipSort.querySelectorAll('button').forEach(button => {
    button.onclick = () => {
      popular = button.dataset.sort === 'popular';
      clipSort.querySelectorAll('button').forEach(option => option.setAttribute('aria-pressed', option === button));
      clipLimit = pageSize;
      renderClips();
    };
  });
  moreClips.onclick = () => {
    const next = clipList.childElementCount;
    clipLimit += pageSize;
    renderClips();
    clipList.children[next]?.querySelector('button').focus({ preventScroll: true });
  };
  lessClips.onclick = () => {
    clipLimit = pageSize;
    renderClips();
    clipSort.querySelector('[aria-pressed="true"]').focus();
    clipSort.parentElement.scrollIntoView({ block: 'start' });
  };

  const replayList = document.getElementById('replayList');
  const replayMessage = document.querySelector('.replay-message');
  const moreReplays = document.getElementById('moreReplays');
  const replayPreviewCount = 5;
  let replayLoading = false;
  let replaySignature = '';

  function expandReplays(open) {
    Array.from(replayList.children).slice(replayPreviewCount).forEach(item => { item.hidden = !open; });
    moreReplays.setAttribute('aria-expanded', open);
    moreReplays.textContent = open ? '收起回放' : '更多回放';
  }

  function renderReplays(videos) {
    const signature = JSON.stringify(videos);
    if (signature === replaySignature || player.open) return;
    const items = videos.map(video => {
      const item = document.getElementById('replayTemplate').content.firstElementChild.cloneNode(true);
      const time = item.querySelector('time');
      time.dateTime = video.date;
      time.textContent = video.date.replaceAll('-', '.');
      item.querySelector('.video-title').textContent = video.title;
      item.querySelector('.video-meta').textContent = video.author + '  ·  ' + video.parts.length + ' 集';
      item.querySelector('.replay-length').textContent = video.duration;
      item.querySelector('button').onclick = () => playVideo(video);
      return item;
    });
    replayList.replaceChildren(...items);
    replaySignature = signature;
    replayMessage.hidden = items.length > 0;
    replayMessage.textContent = '暂无直播回放';
    moreReplays.hidden = items.length <= replayPreviewCount;
    expandReplays(moreReplays.getAttribute('aria-expanded') === 'true');
    moreReplays.onclick = () => {
      const open = moreReplays.getAttribute('aria-expanded') !== 'true';
      expandReplays(open);
      if (open) items[replayPreviewCount].querySelector('button').focus({ preventScroll: true });
      else moreReplays.scrollIntoView({ block: 'nearest' });
    };
  }

  async function loadReplays() {
    if (replayLoading || route !== 'home' || player.open) return;
    replayLoading = true;
    try {
      const response = await fetch('/api/cosmos/star/' + slug + '/replays', {
        cache: 'no-store', signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error('无法获取回放');
      const { items, syncedAt } = await response.json();
      if (!Array.isArray(items)) throw new Error('回放格式错误');
      if (!syncedAt && !replaySignature) setTimeout(loadReplays, 10000);
      renderReplays(items);
    } catch {
      if (replaySignature) return;
      // A static copy still works during a backend restart or a staged deployment.
      try {
        const backup = await fetch('/stars/liyuxuan/replays.json', { signal: AbortSignal.timeout(8000) });
        if (!backup.ok) throw new Error('无法获取备用回放');
        renderReplays(await backup.json());
      } catch {
        replayMessage.textContent = '回放暂时无法加载';
        moreReplays.hidden = false;
        moreReplays.textContent = '重新加载';
        moreReplays.onclick = loadReplays;
      }
    } finally {
      replayLoading = false;
    }
  }

  function render() {
    home.hidden = route !== 'home';
    content.hidden = !home.hidden;
    renderLive();
    if (content.hidden) {
      renderClips();
      return;
    }
    if (player.open) player.close();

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
      if (!hadData || route === 'home') render();
      else renderLive();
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
    loadReplays();
    render();
    window.scrollTo(0, 0);
  });
  loadReplays();
  load();
  setInterval(() => {
    if (route === 'home' && !document.hidden) {
      load();
      loadReplays();
    }
  }, 60_000);
})();
