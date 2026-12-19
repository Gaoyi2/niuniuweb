/* 了了 · LIAOLIAO FILM ZINE — 独立法式胶片画报站 + V2 融合精华模块 */
(function () {
  'use strict';

  var SLUG = 'liaoliao';
  var view = document.getElementById('zineView');
  var nav = document.getElementById('zineNav');
  var liveStatusEl = document.getElementById('zmLiveStatus');
  var lightboxDialog = document.getElementById('lightboxDialog');
  var lbTitle = document.getElementById('lbTitle');
  var lbBody = document.getElementById('lbBody');
  var toastEl = document.getElementById('zineToast');

  var state = { data: null, route: 'home' };
  var ui = { clipPlat: 'all', galFilter: 'all', memeQ: '', memeCat: 'all', openMemeId: 0, submitKind: 'clip' };
  var toastTimer = null;

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function fmtDur(sec) { var s = Math.max(0, Math.round(Number(sec) || 0)); if (s <= 0) return '未开播'; if (s < 60) return '1 分钟'; var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h > 0 ? (m > 0 ? h + '小时' + m + '分' : h + '小时') : (m + ' 分钟'); }
  function fmtInt(n) { return (Number(n) || 0).toLocaleString('zh-CN'); }
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.hidden = true; }, 3200);
  }
  if (document.getElementById('lbClose')) {
    document.getElementById('lbClose').onclick = function () { lightboxDialog.close(); };
  }

  function openLightbox(item) {
    if (!lightboxDialog || !item) return;
    lbTitle.textContent = item.title || '原图预览';
    lbBody.innerHTML = '<img src="' + esc(item.image_url) + '" alt="' + esc(item.title) + '">' +
      '<div style="margin-top:14px"><a class="z-btn z-btn-solid" href="' + esc(item.image_url) + '" download>下载无损原图<svg class="ni-ico ni-ico-d" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3.2v6.6"/><path d="M5 7.2l3 3 3-3"/><path d="M3.2 12.6h9.6"/></svg></a></div>';
    lightboxDialog.showModal();
  }

  function parseRoute() {
    var h = (location.hash || '#/home').replace(/^#\/?/, '').split('?')[0].toLowerCase();
    if (h === 'memes') return 'archive';
    if (h === 'stickers') return 'clips';
    return ['home', 'archive', 'clips', 'gallery', 'wall', 'submit'].indexOf(h) >= 0 ? h : 'home';
  }
  function syncNav() {
    if (!nav) return;
    nav.querySelectorAll('.mn-item').forEach(function (a) {
      a.classList.toggle('is-on', a.getAttribute('data-route') === state.route);
    });
  }

  function renderHome(d) {
    var s = d.star;
    var liveOn = s.live && s.live.live_status === 'ON';
    return '<div class="z-page">' +
      '<section class="cover-spread">' +
        '<div>' +
          '<div class="cs-kicker">LIAOLIAO · HUYA ' + esc(s.room_id) + '</div>' +
          '<h1 class="cs-h1">了了 <em>Film Zine</em></h1>' +
          '<p class="cs-bio">' + esc(s.bio) + '</p>' +
          '<div class="cs-ctas">' +
            '<a class="z-bib" href="' + esc(s.huya_url) + '" target="_blank" rel="noopener noreferrer"><span>进入虎牙直播间</span><span class="z-bib-orb" aria-hidden="true"><svg class="ni-ico ni-ico-ur" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.8 11.2L11.2 4.8"/><path d="M5.8 4.8h5.4v5.4"/></svg></span></a>' +
            '<a class="z-btn" href="#/archive">新人入坑指南</a>' +
            '<a class="z-btn" href="#/wall">写张信签</a>' +
          '</div>' +
          '<div class="cs-telemetry">' +
            '<div class="cst-cell"><div class="cst-k">今日直播时长</div><div class="cst-v">' + esc(fmtDur(s.live ? s.live.live_seconds : 0)) + '</div></div>' +
            '<div class="cst-cell"><div class="cst-k">今日实时弹幕</div><div class="cst-v">' + fmtInt(s.live ? s.live.chats : 0) + '</div></div>' +
            '<div class="cst-cell"><div class="cst-k">当前状态</div><div class="cst-v">' + (liveOn ? 'LIVE' : 'OFFLINE') + '</div></div>' +
          '</div>' +
        '</div>' +
        '<div class="film-frame-shell">' +
          '<div class="film-frame-core">' +
            '<div class="film-photo-box">' +
              '<img src="' + esc(s.cover_url || '/stars/liaoliao/cover.jpg') + '" alt="了了专属主视觉" fetchpriority="high" width="900" height="1125">' +
              '<div class="film-av-pill">' +
                '<img src="' + esc(s.avatar_proxy) + '" alt="了了头像">' +
                '<div><strong>' + esc(s.name) + '</strong><span>BADGE · ' + esc(s.badge_name || 'i了') + '</span></div>' +
              '</div>' +
            '</div>' +
            '<div class="film-strip-meta"><span>KODAK PORTRA 400 · 35MM</span><span>FRAME 01A · ' + esc(s.room_id) + '</span></div>' +
          '</div>' +
        '</div>' +
      '</section>' +
      window.NiuniuStarModules.renderHomeExtras(d) +
    '</div>';
  }

  function render() {
    if (!state.data || !window.NiuniuStarModules) return;
    syncNav();
    var d = state.data;
    if (liveStatusEl) {
      var on = d.star.live && d.star.live.live_status === 'ON';
      liveStatusEl.classList.toggle('is-on', on);
      liveStatusEl.textContent = on
        ? ('● 正在直播 · 今日 ' + fmtDur(d.star.live.live_seconds))
        : ('● 休息中 · 今日弹幕 ' + fmtInt(d.star.live ? d.star.live.chats : 0));
    }
    var M = window.NiuniuStarModules;
    var html = '';
    if (state.route === 'home') html = renderHome(d);
    else if (state.route === 'archive') html = '<div class="z-page">' + M.renderArchivePage(d, ui) + '</div>';
    else if (state.route === 'clips') html = '<div class="z-page">' + M.renderClipsPage(d, ui) + '</div>';
    else if (state.route === 'gallery') html = '<div class="z-page">' + M.renderGalleryPage(d, ui) + '</div>';
    else if (state.route === 'wall') html = '<div class="z-page">' + M.renderWallPage(d) + '</div>';
    else if (state.route === 'submit') html = '<div class="z-page">' + M.renderSubmitPage(d, ui) + '</div>';
    view.innerHTML = html;
  }

  window.NiuniuStarModules.bindInteractions({
    root: view,
    slug: SLUG,
    getData: function () { return state.data; },
    ui: ui,
    rerender: render,
    toast: toast,
    openLightbox: openLightbox,
  });

  window.addEventListener('hashchange', function () {
    state.route = parseRoute();
    render();
    window.scrollTo({ top: 0, behavior: 'instant' });
  });

  state.route = parseRoute();
  fetch('/api/cosmos/star/' + SLUG, { cache: 'no-store' })
    .then(function (r) { return r.json(); })
    .then(function (d) { state.data = d; render(); })
    .catch(function () {});
})();
