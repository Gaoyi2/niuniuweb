/* 小唯 · 樱粉豆奶云朵美术馆 — 底部玻璃 Dock + V2 融合精华模块 */
(function () {
  'use strict';

  var SLUG = 'xiaowei';
  var view = document.getElementById('xwView');
  var liveEl = document.getElementById('xwLive');
  var lightboxDialog = document.getElementById('lightboxDialog');
  var lbTitle = document.getElementById('lbTitle');
  var lbBody = document.getElementById('lbBody');
  var toastEl = document.getElementById('xwToast');

  var state = { data: null, route: 'home' };
  var ui = { clipPlat: 'all', galFilter: 'all', memeQ: '', memeCat: 'all', openMemeId: 0, submitKind: 'clip' };
  var toastTimer = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function fmtDur(sec) { var s = Math.max(0, Math.round(Number(sec) || 0)); if (s <= 0) return '未开播'; if (s < 60) return '1 分钟'; var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h > 0 ? (m > 0 ? h + '小时' + m + '分' : h + '小时') : (m + ' 分钟'); }
  function fmtInt(n) { return (Number(n) || 0).toLocaleString('zh-CN'); }
  function toast(msg) {
    toastEl.textContent = msg; toastEl.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.hidden = true; }, 3200);
  }
  if (document.getElementById('lbClose')) document.getElementById('lbClose').onclick = function () { lightboxDialog.close(); };

  function openLightbox(item) {
    if (!lightboxDialog || !item) return;
    lbTitle.textContent = item.title || '展品原图';
    lbBody.innerHTML = '<img src="' + esc(item.image_url) + '" alt="' + esc(item.title) + '"><div style="margin-top:14px"><a class="xw-btn xw-btn-rose" href="' + esc(item.image_url) + '" download>下载原图<svg class="ni-ico ni-ico-d" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3.2v6.6"/><path d="M5 7.2l3 3 3-3"/><path d="M3.2 12.6h9.6"/></svg></a></div>';
    lightboxDialog.showModal();
  }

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

  function renderHome(d) {
    var s = d.star;
    var liveOn = s.live && s.live.live_status === 'ON';
    return '<div class="xw-page">' +
      '<section class="plinth-hero">' +
        '<div class="plinth-kicker"><img src="' + esc(s.avatar_proxy) + '" alt="' + esc(s.name) + '"><span>豆奶云朵馆 · 房间 ' + esc(s.room_id) + '</span></div>' +
        '<div class="arch-showcase"><img src="' + esc(s.cover_url || '/stars/xiaowei/cover.jpg') + '" alt="小唯樱粉豆奶云朵美术馆" fetchpriority="high"></div>' +
        '<h1>小唯 · 樱粉豆奶云朵馆</h1>' +
        '<p>' + esc(s.bio) + '</p>' +
        '<div class="xw-acts">' +
          '<a class="xw-btn xw-btn-rose" href="' + esc(s.huya_url) + '" target="_blank" rel="noopener noreferrer">进入虎牙直播间<svg class="ni-ico ni-ico-ur" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.8 11.2L11.2 4.8"/><path d="M5.8 4.8h5.4v5.4"/></svg></a>' +
          '<a class="xw-btn" href="#/archive">新人入坑档案</a>' +
          '<a class="xw-btn" href="#/wall">写云朵应援卡</a>' +
        '</div>' +
        '<div class="museum-metrics">' +
          '<div class="mm-card"><small>今日直播时长</small><strong>' + esc(fmtDur(s.live ? s.live.live_seconds : 0)) + '</strong></div>' +
          '<div class="mm-card"><small>今日弹幕数</small><strong>' + fmtInt(s.live ? s.live.chats : 0) + '</strong></div>' +
          '<div class="mm-card"><small>展厅状态</small><strong>' + (liveOn ? '开播中' : '闭馆休息') + '</strong></div>' +
        '</div>' +
      '</section>' +
      window.NiuniuStarModules.renderHomeExtras(d) +
    '</div>';
  }

  function render() {
    if (!state.data || !window.NiuniuStarModules) return;
    syncNav();
    var d = state.data;
    if (liveEl) {
      var on = d.star.live && d.star.live.live_status === 'ON';
      liveEl.classList.toggle('is-on', on);
      liveEl.innerHTML = '<i></i>' + (on ? ('直播中 · ' + fmtDur(d.star.live.live_seconds)) : ('休息中 · 今日弹幕 ' + fmtInt(d.star.live ? d.star.live.chats : 0)));
    }
    var M = window.NiuniuStarModules;
    var html = '';
    if (state.route === 'home') html = renderHome(d);
    else if (state.route === 'archive') html = '<div class="xw-page">' + M.renderArchivePage(d, ui) + '</div>';
    else if (state.route === 'clips') html = '<div class="xw-page">' + M.renderClipsPage(d, ui) + '</div>';
    else if (state.route === 'gallery') html = '<div class="xw-page">' + M.renderGalleryPage(d, ui) + '</div>';
    else if (state.route === 'wall') html = '<div class="xw-page">' + M.renderWallPage(d) + '</div>';
    else if (state.route === 'submit') html = '<div class="xw-page">' + M.renderSubmitPage(d, ui) + '</div>';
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

  window.addEventListener('hashchange', function () { state.route = parseRoute(); render(); window.scrollTo({ top: 0, behavior: 'instant' }); });
  state.route = parseRoute();
  fetch('/api/cosmos/star/' + SLUG, { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (d) { state.data = d; render(); }).catch(function () {});
})();
