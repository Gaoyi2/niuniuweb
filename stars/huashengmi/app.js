/* 花生米 · 日系毛绒手账活页站 — 实体活页标签 + V2 融合精华模块 */
(function () {
  'use strict';

  var SLUG = 'huashengmi';
  var view = document.getElementById('hmView');
  var liveEl = document.getElementById('hmLive');
  var lightboxDialog = document.getElementById('lightboxDialog');
  var lbTitle = document.getElementById('lbTitle');
  var lbBody = document.getElementById('lbBody');
  var toastEl = document.getElementById('hmToast');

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
    lbTitle.textContent = item.title || '相片预览';
    lbBody.innerHTML = '<img src="' + esc(item.image_url) + '" alt="' + esc(item.title) + '"><div style="margin-top:14px"><a class="hm-btn hm-btn-honey" href="' + esc(item.image_url) + '" download>下载原图<svg class="ni-ico ni-ico-d" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3.2v6.6"/><path d="M5 7.2l3 3 3-3"/><path d="M3.2 12.6h9.6"/></svg></a></div>';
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
    return '<div class="hm-page">' +
      '<div class="spread">' +
        '<div class="polaroid-frame">' +
          '<div class="washi"></div>' +
          '<img src="' + esc(s.cover_url || '/stars/huashengmi/cover.jpg') + '" alt="花生米日系毛绒手账封面" fetchpriority="high">' +
          '<div class="polaroid-note"><span>Peanut Plush Journal</span><span>HUYA ' + esc(s.room_id) + '</span></div>' +
        '</div>' +
        '<div class="spread-right">' +
          '<div class="sr-badge"><img src="' + esc(s.avatar_proxy) + '" alt="' + esc(s.name) + '"><span>' + esc(s.name) + ' · 米崽手账本</span></div>' +
          '<h1>软萌治愈系 · 花生米的活页手账</h1>' +
          '<p>' + esc(s.bio) + '</p>' +
          '<div class="stamp-row">' +
            '<div class="stamp"><small>今日直播时长</small><strong>' + esc(fmtDur(s.live ? s.live.live_seconds : 0)) + '</strong></div>' +
            '<div class="stamp"><small>今日弹幕</small><strong>' + fmtInt(s.live ? s.live.chats : 0) + '</strong></div>' +
            '<div class="stamp"><small>手账状态</small><strong>' + (liveOn ? '开播中' : '休息中') + '</strong></div>' +
          '</div>' +
          '<div class="hm-acts">' +
            '<a class="hm-btn hm-btn-honey" href="' + esc(s.huya_url) + '" target="_blank" rel="noopener noreferrer">进入虎牙直播间<svg class="ni-ico ni-ico-ur" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.8 11.2L11.2 4.8"/><path d="M5.8 4.8h5.4v5.4"/></svg></a>' +
            '<a class="hm-btn" href="#/archive">新人入坑档案</a>' +
            '<a class="hm-btn" href="#/wall">贴一张应援便签</a>' +
          '</div>' +
        '</div>' +
      '</div>' +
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
    else if (state.route === 'archive') html = '<div class="hm-page">' + M.renderArchivePage(d, ui) + '</div>';
    else if (state.route === 'clips') html = '<div class="hm-page">' + M.renderClipsPage(d, ui) + '</div>';
    else if (state.route === 'gallery') html = '<div class="hm-page">' + M.renderGalleryPage(d, ui) + '</div>';
    else if (state.route === 'wall') html = '<div class="hm-page">' + M.renderWallPage(d) + '</div>';
    else if (state.route === 'submit') html = '<div class="hm-page">' + M.renderSubmitPage(d, ui) + '</div>';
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
