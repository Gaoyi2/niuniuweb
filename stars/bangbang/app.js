(function () {
  'use strict';

  var SLUG = 'bangbang';
  var view = document.getElementById('bbView');

  var lightboxDialog = document.getElementById('lightboxDialog');
  var lbTitle = document.getElementById('lbTitle');
  var lbBody = document.getElementById('lbBody');
  var toastEl = document.getElementById('bbToast');

  var state = { data: null, route: 'home' };
  var ui = { clipPlat: 'all', galFilter: 'all', memeQ: '', memeCat: 'all', openMemeId: 0, submitKind: 'clip' };
  var toastTimer = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function toast(msg) {
    toastEl.textContent = msg; toastEl.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.hidden = true; }, 3200);
  }
  if (document.getElementById('lbClose')) document.getElementById('lbClose').onclick = function () { lightboxDialog.close(); };

  function openLightbox(item) {
    if (!lightboxDialog || !item) return;
    lbTitle.textContent = item.title || '画作预览';
    lbBody.innerHTML = '<img src="' + esc(item.image_url) + '" alt="' + esc(item.title) + '"><div style="margin-top:14px"><a class="button primary" href="' + esc(item.image_url) + '" download>下载原图<svg class="ni-ico ni-ico-d" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3.2v6.6"/><path d="M5 7.2l3 3 3-3"/><path d="M3.2 12.6h9.6"/></svg></a></div>';
    lightboxDialog.showModal();
  }

  document.getElementById("fullPhoto").onclick = () => {
    const photo = document.querySelector(".portrait[aria-hidden=false]");
    openLightbox({title: photo.alt, image_url: photo.dataset.full});
  };
  lightboxDialog.addEventListener("click", event => {
    if (event.target === lightboxDialog) lightboxDialog.close();
  });

  function parseRoute() {
    var h = (location.hash || '#/home').replace(/^#\/?/, '').split('?')[0].toLowerCase();
    if (h === 'memes') return 'archive';
    if (h === 'stickers') return 'clips';
    return ['home', 'archive', 'clips', 'gallery', 'wall', 'submit'].indexOf(h) >= 0 ? h : 'home';
  }
  function syncNav() {
    document.querySelectorAll('[data-route]').forEach(function (a) {
      a.classList.toggle('is-on', a.getAttribute('data-route') === state.route);
    });
  }

  const home = document.getElementById('home');

  const modules = window.NiuniuStarModules;
  const mood = window.BangbangMood;
  const pages = {
    home: mood ? mood.home : BangbangPages.home,
    archive: modules.renderArchivePage,
    clips: modules.renderClipsPage,
    gallery: modules.renderGalleryPage,
    wall: modules.renderWallPage,
    submit: modules.renderSubmitPage
  };

  function render() {
    syncNav();
    home.hidden = state.route !== 'home';
    document.body.classList.toggle('inside', home.hidden);
    if (state.data) {
      const html = pages[state.route](state.data, ui);
      // 首页每分钟刷新一次数据，内容没变就不重画，避免闪动
      if (state.route !== 'home' || view.shown !== html) {
        if (mood && state.route === 'home') mood.paint(view, html, openLightbox);
        else view.innerHTML = html;
      }
      view.shown = html;
      return;
    } else if (state.error) {
      view.innerHTML = '<p class="message">档案数据暂时无法加载。 <button class="button" id="retry">重新连接</button></p>';
      document.getElementById('retry').onclick = load;
    } else {
      view.innerHTML = '<p class="message">正在加载档案动态…</p>';
    }
    view.shown = null;
  }

  const themes = {
    summer: {
      title: '早呀，和邦邦去吹吹风', en: 'SUNNY BREEZE & BLUE SKY LOOKBOOK',
      caption: ['05:00 — 11:00', '01 / SUNNY BREEZE'], on: '晴日直播中'
    },
    sea: {
      title: '正午，去海边看白鸥', en: 'CLEAR SEA & SEAGULL JOURNAL',
      caption: ['11:00 — 17:00', '02 / CLEAR SEA'], on: '海岸直播中'
    },
    sunset: {
      title: '陪邦邦等一场日落', en: 'GOLDEN HOUR & SUNSET SALON',
      caption: ['17:00 — 22:00', '03 / GOLDEN HOUR'], on: '黄昏直播中'
    },
    night: {
      title: '夜深了，听一会儿雨', en: 'RAINY NIGHT & AMBER LOUNGE',
      caption: ['22:00 — 05:00', '04 / AMBER LOUNGE'], on: '深夜直播中'
    }
  };
  const root = document.documentElement;
  const choices = document.querySelectorAll('[data-choice]');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let liveStatus, nextLive = '睡醒就播';
  function setTheme(key) {
    const theme = themes[key];
    dayCycle.loadPhoto(key);
    dayCycle.apply(key);
    document.querySelector('.pager span').textContent = theme.caption[1].slice(0,2) + '  /  04';
    document.querySelector('.greeting').textContent = theme.title;
    document.querySelector('.subtitle').textContent = theme.en;
    document.querySelectorAll('figcaption span').forEach((el, i) => el.textContent = theme.caption[i]);
    document.querySelectorAll('.portrait').forEach(img => img.setAttribute('aria-hidden', !img.classList.contains(key)));
    renderStatus();
    if (mood && state.data && state.route === 'home') render();
    // 手机上缩略图是横滑的，把当前景滑到中间
    const reel = document.querySelector('.reel'), frame = reel.querySelector('[data-choice=' + key + ']');
    reel.scrollTo({left: frame.offsetLeft - (reel.clientWidth - frame.offsetWidth) / 2, behavior: reduced.matches ? 'auto' : 'smooth'});
  }
  const clock = document.querySelector('.chapter time');
  function syncDay() {
    const now = new Date();
    const key = dayCycle.resolve(now);
    if (root.dataset.theme !== key || !clock.textContent) setTheme(key);
    const auto = dayCycle.mode === 'auto';
    const stamp = now.toTimeString().slice(0, 5);
    clock.dateTime = stamp;
    clock.textContent = stamp;
    choices.forEach(button => {
      button.setAttribute('aria-pressed', button.dataset.choice === dayCycle.mode);
      button.classList.toggle('current', auto && button.dataset.choice === key);
    });
  }
  choices.forEach(button => button.addEventListener('click', () => {
    const turnOff = button.dataset.choice === 'auto' && dayCycle.mode === 'auto';
    dayCycle.select(turnOff ? root.dataset.theme : button.dataset.choice);
    syncDay();
  }));
  const frames = [...document.querySelectorAll('.reel button')];
  document.querySelectorAll('.pager button').forEach((button, i) => {
    button.onclick = () => {
      const index = frames.findIndex(frame => frame.dataset.choice === root.dataset.theme);
      frames[(index + (i ? 1 : -1) + frames.length) % frames.length].click();
    };
  });
  syncDay();
  setInterval(syncDay, 10000);
  window.addEventListener('pageshow', syncDay);
  document.addEventListener('visibilitychange', syncDay);
  function renderStatus() {
    const theme = themes[root.dataset.theme];
    const status = document.getElementById('status');
    const live = liveStatus === 'ON';
    status.classList.toggle('live', live);
    const text = live ? '<i></i>LIVE<small>' + theme.on + '</small>'
      : liveStatus === undefined ? '连接中…'
      : liveStatus === null ? '暂无数据'
      : '<small>下次开播</small>' + BangbangPages.esc(nextLive);
    if (status.shown !== text) status.innerHTML = status.shown = text;
  }

  const units = {
    duration(sec) {
      const min = sec > 0 ? Math.max(1, Math.floor(sec / 60)) : 0, h = Math.floor(min / 60);
      return (h ? h + '<small>小时</small>' : '') + (h && !(min % 60) ? '' : min % 60 + '<small>分钟</small>');
    },
    chats: n => Math.round(n).toLocaleString('zh-CN') + '<small>条</small>'
  };
  // 数字从旧值滚到新值
  function roll(id, value) {
    const el = document.getElementById(id);
    cancelAnimationFrame(el.frame);
    if (value == null) { el.value = null; el.textContent = '—'; return; }
    const from = el.value || 0, to = Number(value) || 0, start = performance.now();
    el.value = to;
    if (from === to || reduced.matches || document.hidden) { el.innerHTML = units[id](to); return; }
    (function step(now) {
      const t = Math.min(1, Math.max(0, now - start) / 900);
      el.innerHTML = units[id](from + (to - from) * (1 - (1 - t) ** 3));
      if (t < 1) el.frame = requestAnimationFrame(step);
    })(start);
  }

  function updateLive(star) {
    const live = star?.live;
    mood?.today(live ?? null);
    roll('duration', live?.live_seconds);
    roll('chats', live?.chats);
    liveStatus = live?.live_status ?? null;
    const plan = star?.schedule_text || '';
    nextLive = !plan || plan.includes('睡醒就播') ? '睡醒就播' : plan.replace(/(常驻|不定期)?开播$/, '');
    renderStatus();
  }

  async function load() {
    if (state.loading) return;
    state.loading = true;
    state.error = false;
    if (!state.data) render();
    try {
      const response = await fetch('/api/cosmos/star/' + SLUG, { cache: 'no-store', signal: AbortSignal.timeout(12000) });
      if (!response.ok) throw new Error(response.status);
      const data = await response.json();
      if (!data.star) throw new Error('缺少主播资料');
      data.star = BangbangPages.correct(data.star);
      updateLive(data.star);
      if (!state.data || state.route === 'home') {
        state.data = data;
        render();
      }
    } catch (error) {
      console.warn('档案数据加载失败', error);
      state.error = true;
      updateLive(null);
      if (!state.data) render();
    } finally {
      state.loading = false;
    }
  }

  modules.bindInteractions({
    root: view, slug: SLUG, getData: () => state.data, ui, rerender: render, toast, openLightbox
  });
  window.addEventListener('hashchange', () => {
    state.route = parseRoute();
    render();
    window.scrollTo(0, 0);
    if (state.route === 'home') load();
  });
  document.querySelector('.scroll-hint').onclick = () =>
    document.querySelector(mood ? '.m-today' : '.hud').scrollIntoView({block: 'start', behavior: reduced.matches ? 'auto' : 'smooth'});
  window.addEventListener('load', () => {
    const rest = () => Object.keys(themes).forEach(key => dayCycle.loadPhoto(key));
    window.requestIdleCallback ? requestIdleCallback(rest, {timeout: 4000}) : setTimeout(rest, 1500);
  });
  state.route = parseRoute();
  load();
  setInterval(() => {
    if (!document.hidden && state.route === 'home') load();
  }, 60000);
})();
