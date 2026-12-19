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
  const pages = {
    home: BangbangHome.home,
    archive: BangbangArchive.archive,
    clips: modules.renderClipsPage,
    gallery: modules.renderGalleryPage,
    wall: BangbangWall.wall,
    submit: (data, ui) => BangbangPages.tidy(modules.renderSubmitPage(data, ui))
  };

  function render() {
    syncNav();
    home.hidden = state.route !== 'home';
    document.body.classList.toggle('inside', home.hidden);
    if (state.data) {
      const html = pages[state.route](state.data, ui);
      // 首页每分钟刷新一次数据，内容没变就不重画，避免闪动
      if (state.route === 'home') {
        if (view.shown !== html) BangbangHome.paint(view, html, openLightbox);
      } else if (state.route === 'archive') BangbangArchive.paint(view, html);
      else if (state.route === 'wall') BangbangWall.paint(view, html, state.data, toast);
      else view.innerHTML = html;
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

  const greetings = {
    summer: '早呀，和邦邦去吹吹风',
    sea: '正午，去海边看白鸥',
    sunset: '陪邦邦等一场日落',
    night: '夜深了，听一会儿雨'
  };
  const root = document.documentElement;
  const choices = document.querySelectorAll('[data-choice]');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  function setTheme(key) {
    dayCycle.loadPhoto(key);
    dayCycle.apply(key);
    document.querySelector('.greeting').textContent = greetings[key];
    document.querySelectorAll('.portrait').forEach(img => img.setAttribute('aria-hidden', !img.classList.contains(key)));
    if (state.data && state.route === 'home') render();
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
      BangbangHome.today(data.star.live ?? null);
      if (!state.data || state.route === 'home') {
        state.data = data;
        render();
      }
    } catch (error) {
      console.warn('档案数据加载失败', error);
      state.error = true;
      BangbangHome.today(null);
      if (!state.data) render();
    } finally {
      state.loading = false;
    }
  }

  modules.bindInteractions({
    root: view, slug: SLUG, getData: () => state.data, ui, rerender: render, openLightbox,
    toast: message => { toast(message); BangbangWall.settle(); }
  });
  window.addEventListener('hashchange', () => {
    state.route = parseRoute();
    render();
    window.scrollTo(0, 0);
    if (state.route === 'home') load();
  });
  document.querySelector('.scroll-hint').onclick = () =>
    document.querySelector('.m-today').scrollIntoView({block: 'start', behavior: reduced.matches ? 'auto' : 'smooth'});
  window.addEventListener('load', () => {
    const rest = () => Object.keys(greetings).forEach(key => dayCycle.loadPhoto(key));
    window.requestIdleCallback ? requestIdleCallback(rest, {timeout: 4000}) : setTimeout(rest, 1500);
  });
  state.route = parseRoute();
  load();
  setInterval(() => {
    if (!document.hidden && state.route === 'home') load();
  }, 60000);
})();
