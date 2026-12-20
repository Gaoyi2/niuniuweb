(function () {
  'use strict';

  var SLUG = 'liyuxuan';
  var view = document.getElementById('kzView');
  var liveEl = document.getElementById('lyLive');
  var lightboxDialog = document.getElementById('lightboxDialog');
  var lbTitle = document.getElementById('lbTitle');
  var lbBody = document.getElementById('lbBody');
  var toastEl = document.getElementById('kzToast');
  var playerEl = document.getElementById('lyGlobalPlayer');
  var audioEl = document.getElementById('lyGlobalAudio');
  var playerTitle = document.getElementById('lyPlayerTitle');
  var playerArtist = document.getElementById('lyPlayerArtist');
  var playerQueue = document.getElementById('lySongQueue');
  var toastTimer = null;
  var refreshTimer = null;
  var reflectionTimer = null;
  var reflectionIndex = 0;
  var songState = { songs: [], activeId: '', ready: false, error: '', serverActiveId: '' };
  var ui = { clipPlat: 'all', galFilter: 'all', memeQ: '', memeCat: 'all', openMemeId: 0, submitKind: 'clip', selectedNoteId: 0, wallPage: 0 };
  var state = { data: null, route: 'home', realLoaded: false };
  var avatarUrl = '/stars/liyuxuan/assets/liyuxuan-avatar.jpg';

  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
  function fmtDur(sec) { var s = Math.max(0, Math.round(Number(sec) || 0)); if (s <= 0) return '未开播'; if (s < 60) return '1 分钟'; var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h > 0 ? (m > 0 ? h + '小时' + m + '分' : h + '小时') : (m + ' 分钟'); }
  function fmtInt(n) { return (Number(n) || 0).toLocaleString('zh-CN'); }
  function toast(msg) { if (!toastEl) return; toastEl.textContent = msg; toastEl.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(function () { toastEl.hidden = true; }, 3200); }
  function fallbackData() { return { star: { slug: SLUG, name: '鲤鱼炫', role: '牛牛传媒主播', badge_name: '电饭煲', room_id: '25294100', huya_url: 'https://www.huya.com/25294100', cover_url: '/stars/liyuxuan/cover.jpg', avatar_proxy: '/stars/liyuxuan/assets/liyuxuan-mascot.png', bio: '把直播间的高光、鱼塘里的水纹和水友写下的信，放进一座会呼吸的蓝色鱼塘。', live: { live_status: 'OFF', live_seconds: 0, chats: 0 } }, wallpapers: [], fanart: [], clips: [], stickers: [], memes: [], notes: [], notices: [], milestones: [], persona: [] }; }
  function normalizeData(d) { var base = fallbackData(); d = d && typeof d === 'object' ? d : {}; d.star = Object.assign(base.star, d.star || {}); d.star.avatar_proxy = avatarUrl; ['wallpapers', 'fanart', 'clips', 'stickers', 'memes', 'notes', 'notices', 'milestones', 'persona'].forEach(function (key) { d[key] = Array.isArray(d[key]) ? d[key] : []; }); return d; }
  function parseRoute() { var h = (location.hash || '#/home').replace(/^#\/?/, '').split('?')[0].toLowerCase(); if (h === 'memes') return 'archive'; if (h === 'stickers') return 'clips'; return ['home', 'archive', 'clips', 'gallery', 'wall', 'submit', 'song-admin'].indexOf(h) >= 0 ? h : 'home'; }
  function syncNav() { document.querySelectorAll('[data-route]').forEach(function (a) { a.classList.toggle('is-on', a.getAttribute('data-route') === state.route); }); }
  function syncTopbar() { var topbar = document.getElementById('lyTopbar'); if (topbar) topbar.classList.toggle('is-scrolled', window.scrollY > 22); }
  function updateLive(d) { if (!liveEl) return; var live = d.star && d.star.live ? d.star.live : {}; var on = live.live_status === 'ON'; liveEl.classList.toggle('is-on', on); liveEl.innerHTML = '<i></i><span>' + (on ? ('LIVE · ' + fmtDur(live.live_seconds)) : ('OFF AIR · 今日弹幕 ' + fmtInt(live.chats))) + '</span>'; }
  function itemCount(d) { return (d.clips || []).length + (d.wallpapers || []).length + (d.fanart || []).length + (d.stickers || []).length + (d.memes || []).length; }

  function activeSong() { return songState.songs.find(function (s) { return String(s.id) === String(songState.activeId); }) || songState.songs[0] || null; }
  function songSrc(song) { return song && (song.audio_url || song.url) ? (song.audio_url || song.url) : ''; }
  function songApi() { return '/api/cosmos/star/' + encodeURIComponent(SLUG) + '/songs'; }
  function adminSongApi(id, action) { return '/api/admin/star/' + encodeURIComponent(SLUG) + '/songs' + (id ? '/' + encodeURIComponent(id) : '') + (action ? '/' + action : ''); }

  function renderSongQueue() {
    if (!playerQueue) return;
    if (!songState.songs.length) {
      playerQueue.innerHTML = '<p class="ly-player-empty">曲库还没有歌曲</p>';
      return;
    }
    playerQueue.innerHTML = songState.songs.map(function (song) {
      return '<button type="button" class="ly-player-song' + (String(song.id) === String(songState.activeId) ? ' is-active' : '') + '" data-song-select="' + esc(song.id) + '"><b>' + esc(song.title || '未命名歌曲') + '</b><span>' + esc(song.artist || '鲤鱼炫鱼塘曲单') + '</span></button>';
    }).join('');
  }

  function syncPlayer(forceSource) {
    if (!playerEl) return;
    playerEl.hidden = false;
    var song = activeSong();
    if (!song) {
      playerTitle.textContent = songState.error ? '歌曲库暂时不可用' : '鱼塘还没有放歌';
      playerArtist.textContent = songState.error || '前往每日一曲管理上传 MP3';
      if (audioEl && audioEl.getAttribute('src')) { audioEl.pause(); audioEl.removeAttribute('src'); audioEl.load(); }
      renderSongQueue();
      return;
    }
    playerTitle.textContent = song.title || '未命名歌曲';
    playerArtist.textContent = song.artist || '鲤鱼炫鱼塘曲单';
    var src = songSrc(song);
    if (audioEl && src && (forceSource || audioEl.dataset.songId !== String(song.id))) {
      var wasPlaying = !audioEl.paused;
      audioEl.dataset.songId = String(song.id);
      audioEl.src = src;
      audioEl.load();
      if (wasPlaying) audioEl.play().catch(function () {});
    }
    renderSongQueue();
  }

  function syncHomeLiveCard(d) {
    var card = document.querySelector('.ly-live-card');
    if (!card || !d || !d.star) return;
    var live = d.star.live || {}, on = live.live_status === 'ON';
    var stateEl = card.querySelector('.ly-live-state');
    if (stateEl) { stateEl.classList.toggle('is-on', on); stateEl.innerHTML = '<i></i>' + (on ? '开播中' : '休息中'); }
    var values = { duration: on ? fmtDur(live.live_seconds) : '未开播', chats: fmtInt(live.chats), items: itemCount(d) + ' 项', room: d.star.room_id || '25294100', badge: d.star.badge_name || '电饭煲' };
    card.querySelectorAll('[data-live-value]').forEach(function (el) { var key = el.getAttribute('data-live-value'); if (values[key] != null) el.textContent = values[key]; });
  }

  function syncPlayerCollapse() {
    if (!playerEl) return;
    var collapsed = playerEl.classList.contains('is-collapsed');
    var toggle = playerEl.querySelector('[data-player-collapse]');
    var expand = playerEl.querySelector('[data-player-expand]');
    if (toggle) { toggle.setAttribute('aria-expanded', String(!collapsed)); toggle.setAttribute('aria-label', collapsed ? '展开每日一曲' : '收起每日一曲'); toggle.textContent = collapsed ? '展开' : '收起'; }
    if (expand) expand.hidden = !collapsed;
  }

  function reflectionImages(d) {
    var remote = [].concat(Array.isArray(d.wallpapers) ? d.wallpapers : [], Array.isArray(d.fanart) ? d.fanart : []).map(function (x) { return x && x.image_url; }).filter(Boolean);
    var local = [
      '/stars/liyuxuan/assets/xuan/13442150756345319.webp',
      '/stars/liyuxuan/assets/xuan/13442150799361294.webp',
      '/stars/liyuxuan/assets/xuan/13442150816587100.webp',
      '/stars/liyuxuan/assets/xuan/13442150825096785.webp',
      '/stars/liyuxuan/assets/xuan/13442150831490544.webp'
    ];
    return remote.length ? remote.concat(local) : local;
  }

  function stopReflectionCarousel() { if (reflectionTimer) { clearInterval(reflectionTimer); reflectionTimer = null; } }
  function startReflectionCarousel(d) {
    stopReflectionCarousel();
    if (state.route !== 'home') return;
    var images = reflectionImages(d), frame = document.querySelector('.ly-reflection-frame'), img = document.getElementById('lyReflectionImage');
    if (!img || !images.length) return;
    var count = frame && frame.querySelector('[data-reflection-count]');
    var setImage = function (nextIndex, animate) {
      reflectionIndex = (nextIndex + images.length) % images.length;
      img.classList.remove('is-changing');
      if (animate) {
        void img.offsetWidth;
        var reveal = function () { img.classList.remove('is-changing'); };
        img.addEventListener('load', reveal, { once: true });
        setTimeout(reveal, 1200);
      }
      img.src = images[reflectionIndex];
      if (animate) img.classList.add('is-changing');
      if (count) count.textContent = String(reflectionIndex + 1).padStart(2, '0') + ' / ' + String(images.length).padStart(2, '0');
    };
    var step = function (delta) { setImage(reflectionIndex + delta, true); };
    setImage(reflectionIndex, false);
    if (frame) {
      var previous = frame.querySelector('[data-reflection-prev]');
      var next = frame.querySelector('[data-reflection-next]');
      if (previous) previous.addEventListener('click', function (event) { event.stopPropagation(); step(-1); });
      if (next) next.addEventListener('click', function (event) { event.stopPropagation(); step(1); });
      var dragStart = null;
      frame.addEventListener('pointerdown', function (event) {
        if (event.target.closest('button') || (event.pointerType === 'mouse' && event.button !== 0)) return;
        event.preventDefault();
        dragStart = { x: event.clientX, id: event.pointerId };
        frame.classList.add('is-dragging');
        if (frame.setPointerCapture) frame.setPointerCapture(event.pointerId);
      });
      frame.addEventListener('pointerup', function (event) {
        if (!dragStart) return;
        var distance = event.clientX - dragStart.x;
        dragStart = null;
        frame.classList.remove('is-dragging');
        if (Math.abs(distance) >= 42) step(distance < 0 ? 1 : -1);
      });
      frame.addEventListener('pointercancel', function () { dragStart = null; frame.classList.remove('is-dragging'); });
    }
    reflectionTimer = setInterval(function () {
      if (document.hidden || state.route !== 'home') return;
      step(1);
    }, 6000);
  }

  function loadSongs() {
    return fetch(songApi(), { cache: 'no-store' }).then(function (r) {
      return r.json().then(function (body) { if (!r.ok) throw new Error(body.error || '歌曲库读取失败'); return body; });
    }).then(function (body) {
      songState.songs = Array.isArray(body.songs) ? body.songs : [];
      songState.serverActiveId = body.active_id || (songState.songs[0] && songState.songs[0].id) || '';
      songState.activeId = songState.serverActiveId;
      songState.ready = true;
      songState.error = '';
      syncPlayer(true);
      return songState.songs;
    }).catch(function (err) {
      songState.ready = true;
      songState.error = err.message || '歌曲库不可用';
      syncPlayer(false);
      return [];
    });
  }

  function setPlayerSong(id, autoplay) {
    var song = songState.songs.find(function (s) { return String(s.id) === String(id); });
    if (!song) return;
    songState.activeId = song.id;
    syncPlayer(true);
    if (autoplay && audioEl) audioEl.play().catch(function () {});
  }

  function stepPlayer(delta) {
    if (!songState.songs.length) return;
    var index = songState.songs.findIndex(function (s) { return String(s.id) === String(songState.activeId); });
    if (index < 0) index = 0;
    index = (index + delta + songState.songs.length) % songState.songs.length;
    setPlayerSong(songState.songs[index].id, true);
  }

  function readFileDataUrl(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || '')); };
      reader.onerror = function () { reject(new Error('MP3 文件读取失败')); };
      reader.readAsDataURL(file);
    });
  }

  function renderHome(d) {
    var s = d.star || {}, live = s.live || {}, liveOn = live.live_status === 'ON';
    return '<section class="ly-page ly-home-page" data-route-page="home">' +
      '<div class="ly-home-left"><div class="ly-home-copy ly-enter-card"><h1><span class="ly-title-line">烟火落进水面，</span><span class="ly-title-line is-accent">鲤鱼炫正在池心发光</span></h1><p>' + esc(s.bio || '把直播间的高光、鱼塘里的水纹和水友写下的信，放进一座会呼吸的蓝色鱼塘。') + '</p></div>' +
      '<div class="ly-home-bottom"><div class="ly-bottle-cta"><span class="ly-bottle-emoji" aria-hidden="true">◌</span><div><b>池心有漂流瓶</b><small>点击进入水友留言湾</small></div><a href="#/wall" aria-label="进入漂流瓶留言湾">→</a></div></div>' +
      '<div class="ly-home-extras ly-enter-card">' + window.NiuniuStarModules.renderHomeExtras(d) + '</div></div>' +
      '<div class="ly-home-right"><aside class="ly-live-card ly-enter-card"><div class="ly-card-kicker">LIVE POND · 直播现场</div><div class="ly-live-state ' + (liveOn ? 'is-on' : '') + '"><i></i>' + (liveOn ? '开播中' : '休息中') + '</div><div class="ly-live-row"><span>直播时长</span><b data-live-value="duration">' + esc(liveOn ? fmtDur(live.live_seconds) : '未开播') + '</b></div><div class="ly-live-row"><span>今日弹幕</span><b data-live-value="chats">' + fmtInt(live.chats) + '</b></div><div class="ly-live-row"><span>已收录内容</span><b data-live-value="items">' + itemCount(d) + ' 项</b></div><div class="ly-live-row"><span>房间号</span><b data-live-value="room">' + esc(s.room_id || '25294100') + '</b></div><div class="ly-live-row"><span>粉丝牌</span><b data-live-value="badge">' + esc(s.badge_name || '电饭煲') + '</b></div><div class="ly-live-row"><span>当前水温</span><b>晴日 · 蓝</b></div></aside>' +
      '<div class="ly-home-reflection ly-enter-card"><div class="ly-reflection-label">REFLECTIONS · 倒影图库</div><div class="ly-reflection-frame" tabindex="0" aria-label="倒影图库，可左右拖动切换图片"><img id="lyReflectionImage" alt="倒影图库轮播图片" loading="eager" draggable="false"><button type="button" class="ly-reflection-control is-prev" data-reflection-prev aria-label="上一张倒影">‹</button><button type="button" class="ly-reflection-control is-next" data-reflection-next aria-label="下一张倒影">›</button><span class="ly-reflection-count" data-reflection-count>01 / 01</span></div></div></div></section>';
  }

  var BOTTLES_PER_PAGE = 12;
  function bottlePosition(index) { var positions = [[11, 18], [30, 11], [50, 19], [70, 12], [86, 26], [17, 47], [38, 43], [60, 42], [82, 52], [12, 73], [36, 72], [65, 71]]; return positions[index % positions.length]; }
  function noteDetail(note) { if (!note) return '<div class="ly-wall-detail-empty"><span class="ly-bottle-big">◌</span><h3>点一只漂流瓶</h3><p>每一只瓶子里，都有水友写给鲤鱼炫的一句话。</p></div>'; var vBadge = Number(note.member_verified) === 1 ? ' <span class="ly-verified-badge">✓ 已认证虎牙</span>' : ''; return '<div class="ly-wall-detail-note"><div class="ly-detail-kicker">BOTTLE #' + String(note.id).padStart(2, '0') + '</div><h3>@' + esc(note.nick || '水友') + vBadge + '</h3><p>' + esc(note.content || '') + '</p><div class="ly-detail-foot"><span>' + esc(note.created_at ? new Date(note.created_at).toLocaleDateString('zh-CN') : '刚刚') + '</span><button type="button" class="ly-like-btn" data-sm-like="' + esc(note.id) + '">♥ ' + fmtInt(note.likes) + '</button></div></div>'; }
  function renderWall(d) {
    var notes = Array.isArray(d.notes) ? d.notes : [];
    var totalPages = Math.max(1, Math.ceil(notes.length / BOTTLES_PER_PAGE));
    ui.wallPage = Math.max(0, Math.min(totalPages - 1, Number(ui.wallPage) || 0));
    var start = ui.wallPage * BOTTLES_PER_PAGE;
    var pageNotes = notes.slice(start, start + BOTTLES_PER_PAGE);
    var selected = notes.find(function (n) { return Number(n.id) === Number(ui.selectedNoteId); }) || null;
    var bottles = pageNotes.map(function (n, i) {
      var pos = bottlePosition(i);
      var nick = n.nick || '水友', content = n.content || '', mark = Number(n.member_verified) === 1 ? ' ✓' : '';
      var edge = (pos[0] <= 14 ? ' is-edge-left' : (pos[0] >= 80 ? ' is-edge-right' : '')) + (pos[1] <= 19 ? ' is-edge-top' : '');
      return '<button type="button" class="ly-drift-bottle' + edge + (selected && Number(selected.id) === Number(n.id) ? ' is-selected' : '') + '" data-ly-bottle="' + esc(n.id) + '" style="left:' + pos[0] + '%;top:' + pos[1] + '%" aria-label="查看 @' + esc(nick) + ' 的漂流瓶"><span class="ly-bottle-cap"></span><span class="ly-bottle-glass"><span class="ly-bottle-paper"></span><span class="ly-bottle-shine"></span></span><span class="ly-bottle-nick">@' + esc(nick + mark) + '</span><span class="ly-bottle-tooltip">' + esc('@' + nick + mark + '：' + content) + '</span></button>';
    }).join('');
    if (!bottles) bottles = '<button type="button" class="ly-drift-bottle is-empty" data-ly-empty-bottle aria-label="写下第一只漂流瓶"><span class="ly-bottle-cap"></span><span class="ly-bottle-glass"><span class="ly-bottle-paper"></span><span class="ly-bottle-shine"></span></span><span class="ly-bottle-nick">第一只漂流瓶</span></button>';
    var pager = totalPages > 1
      ? '<div class="ly-wall-pager" role="navigation" aria-label="漂流瓶翻页">' +
          '<button type="button" class="ly-pager-btn" data-wall-prev' + (ui.wallPage <= 0 ? ' disabled' : '') + '>‹ 上一批</button>' +
          '<span class="ly-pager-info">' + (ui.wallPage + 1) + ' / ' + totalPages + ' 池</span>' +
          '<button type="button" class="ly-pager-btn" data-wall-next' + (ui.wallPage >= totalPages - 1 ? ' disabled' : '') + '>下一批 ›</button>' +
          '<button type="button" class="ly-pager-btn is-rand" data-wall-rand>换一批</button>' +
        '</div>'
      : '';
    var cleanName = String((d.star && d.star.name) || '鲤鱼炫').replace(/【牛牛】/g, '');
    return '<section class="ly-page ly-wall-page" data-route-page="wall"><div class="ly-page-head"><div><div class="ly-kicker">DRIFT BOTTLE BAY · 漂流瓶湾</div><h1>把一句话，放进池心</h1><p>每池展示 12 只漂流瓶，点击瓶子查看完整留言，翻页可看全部。</p></div><span class="ly-count-badge">' + String(notes.length).padStart(2, '0') + ' 瓶</span></div><div class="ly-wall-grid"><div class="ly-wall-pond"><div class="ly-wall-water-label">' + esc(cleanName) + ' 的水友留言湾</div>' + bottles + (pager || '<div class="ly-wall-pond-hint">点一只瓶子查看留言</div>') + '</div><aside class="ly-wall-side"><div class="ly-wall-detail" id="lyWallDetail">' + noteDetail(selected) + '</div><form class="ly-wall-form" id="smWallForm"><div class="ly-card-kicker">THROW A BOTTLE · 投放一只新瓶</div><input class="ly-input sm-inp" name="nick" required maxlength="24" placeholder="你的昵称"><textarea class="ly-textarea sm-ta" name="content" required maxlength="240" placeholder="写下一句给 ' + esc(cleanName) + ' 的话"></textarea><button type="submit" class="ly-btn ly-btn-primary">放入漂流瓶 <span>↗</span></button></form></aside></div></section>';
  }
  function renderInner(route, content) { var names = { archive: '鱼塘档案', clips: '水下切片', gallery: '倒影图库', submit: '投放投稿' }, english = { archive: 'ARCHIVE', clips: 'CLIPS', gallery: 'GALLERY', submit: 'SUBMIT' }; return '<section class="ly-page ly-inner-page" data-route-page="' + route + '"><div class="ly-page-head"><div><div class="ly-kicker">' + english[route] + ' · 鲤鱼炫鱼塘</div><h1>' + names[route] + '</h1><p>从池面往下看，直播档案、切片、写真和水友投稿都在这里沉着光。</p></div><span class="ly-watermark">LIYUXUAN / POND</span></div><div class="ly-inner-content">' + content + '</div></section>'; }

  function renderSongAdmin() {
    var list = songState.songs.map(function (s) { return '<article class="ly-song-admin-item"><div><b>' + esc(s.title) + '</b><span>' + esc(s.artist || '鲤鱼炫鱼塘曲单') + ' · ' + esc(s.date || '未标日期') + '</span></div><div class="ly-song-admin-actions"><button type="button" class="ly-mini-btn" data-song-set="' + esc(s.id) + '">' + (String(songState.serverActiveId) === String(s.id) ? '今日播放中' : '设为今日') + '</button><button type="button" class="ly-mini-btn is-danger" data-song-delete="' + esc(s.id) + '">删除</button></div></article>'; }).join('');
    var authHint = songState.error && /401|登录|管理员/.test(songState.error) ? '<p class="ly-error">请先登录 <a href="/admin">后台管理员账号</a>，再上传或管理歌曲。</p>' : '';
    return '<section class="ly-page ly-song-admin-page" data-route-page="song-admin"><div class="ly-page-head"><div><div class="ly-kicker">SONG ROOM · 每日一曲</div><h1>管理鱼塘里的歌</h1><p>上传 MP3（≤ 8MB）到服务器，选择今天播放的声音。</p></div><a class="ly-btn ly-btn-ghost" href="#/home">返回池面 <span>→</span></a></div><div class="ly-song-admin-grid"><form class="ly-song-form" id="lySongForm"><div class="ly-card-kicker">UPLOAD A TRACK</div><label>歌曲标题<input class="ly-input" name="title" required maxlength="80" placeholder="例如：晴天的鱼鳞"></label><label>演唱者 / 来源<input class="ly-input" name="artist" maxlength="60" placeholder="可填写歌手或曲目来源"></label><label>展示日期<input class="ly-input" name="date" type="date"></label><label>MP3 音源（≤ 8MB）<input class="ly-file" name="file" type="file" accept="audio/mpeg,.mp3" required></label><button type="submit" class="ly-btn ly-btn-primary">上传到服务器 <span>↗</span></button><p class="ly-form-note">仅总站长可上传 MP3（二进制流直写磁盘，上限 8MB）。为保护音乐版权，请仅上传原创、无版权或已获授权音频，勿上传翻唱或商用歌曲。上传前请先登录 <a href="/admin">后台管理员</a>。</p>' + authHint + '</form><div class="ly-song-list"><div class="ly-card-kicker">SERVER PLAYLIST · 服务器曲库</div>' + (songState.error && !authHint ? '<p class="ly-error">' + esc(songState.error) + '</p>' : '') + (list || '<p class="ly-muted">还没有歌曲，先上传一首 MP3。</p>') + '</div></div></section>';
  }

  function render() {
    if (!state.data || !window.NiuniuStarModules || !view) return;
    stopReflectionCarousel();
    syncNav(); updateLive(state.data); syncTopbar();
    var d = state.data, M = window.NiuniuStarModules, html = '';
    if (state.route === 'home') html = renderHome(d);
    else if (state.route === 'wall') html = renderWall(d);
    else if (state.route === 'song-admin') html = renderSongAdmin();
    else if (state.route === 'archive') html = renderInner('archive', M.renderArchivePage(d, ui));
    else if (state.route === 'clips') html = renderInner('clips', M.renderClipsPage(d, ui));
    else if (state.route === 'gallery') html = renderInner('gallery', M.renderGalleryPage(d, ui));
    else if (state.route === 'submit') html = renderInner('submit', M.renderSubmitPage(d, ui));
    view.innerHTML = html;
    if (state.route === 'wall') bindWallBottles();
    if (state.route === 'home') startReflectionCarousel(state.data);
    if (state.route === 'home' && window.LyPondScene) window.LyPondScene.setMode('home');
    if (state.route !== 'home' && state.route !== 'wall' && window.LyPondScene) window.LyPondScene.setMode('ambient');
    if (state.route === 'wall' && window.LyPondScene) window.LyPondScene.setMode('wall');
    syncPlayer(false);
    if (playerEl) playerEl.classList.toggle('is-collapsed', state.route !== 'home');
    syncPlayerCollapse();
  }

  function bindWallBottles() {
    var notes = (state.data && Array.isArray(state.data.notes)) ? state.data.notes : [];
    var bottleBtns = view.querySelectorAll('[data-ly-bottle]');
    bottleBtns.forEach(function (button) {
      button.addEventListener('click', function () {
        var nextId = Number(button.getAttribute('data-ly-bottle')) || 0;
        ui.selectedNoteId = nextId;
        bottleBtns.forEach(function (btn) {
          btn.classList.toggle('is-selected', Number(btn.getAttribute('data-ly-bottle')) === nextId);
        });
        var detail = document.getElementById('lyWallDetail');
        if (detail) {
          var selected = notes.find(function (n) { return Number(n.id) === nextId; }) || null;
          detail.innerHTML = noteDetail(selected);
          if (window.innerWidth < 900) {
            detail.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
        }
      });
    });
    var empty = view.querySelector('[data-ly-empty-bottle]');
    if (empty) empty.addEventListener('click', function () { var input = view.querySelector('[name="nick"]'); if (input) input.focus(); });
    var notesLen = (state.data && Array.isArray(state.data.notes) ? state.data.notes.length : 0);
    var totalPages = Math.max(1, Math.ceil(notesLen / BOTTLES_PER_PAGE));
    var prevBtn = view.querySelector('[data-wall-prev]');
    var nextBtn = view.querySelector('[data-wall-next]');
    var randBtn = view.querySelector('[data-wall-rand]');
    if (prevBtn) prevBtn.addEventListener('click', function () { if (ui.wallPage > 0) { ui.wallPage--; render(); } });
    if (nextBtn) nextBtn.addEventListener('click', function () { if (ui.wallPage < totalPages - 1) { ui.wallPage++; render(); } });
    if (randBtn) randBtn.addEventListener('click', function () {
      if (totalPages <= 1) return;
      var next = ui.wallPage;
      while (next === ui.wallPage) next = Math.floor(Math.random() * totalPages);
      ui.wallPage = next;
      render();
    });
  }
  function refreshStarData() { return fetch('/api/cosmos/star/' + encodeURIComponent(SLUG), { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (fresh) { if (fresh && fresh.star) { var firstLoad = !state.realLoaded; state.realLoaded = true; state.data = normalizeData(fresh); updateLive(state.data); syncHomeLiveCard(state.data); if (firstLoad) render(); else if (state.route === 'home' && !reflectionTimer) startReflectionCarousel(state.data); } return state.data; }).catch(function () { return state.data; }); }
  function openLightbox(item) { if (!lightboxDialog || !item) return; lbTitle.textContent = item.title || '倒影原图'; lbBody.innerHTML = '<img src="' + esc(item.image_url) + '" alt="' + esc(item.title) + '"><div style="margin-top:14px"><a class="ly-btn ly-btn-primary" href="' + esc(item.image_url) + '" download>下载原图</a></div>'; lightboxDialog.showModal(); }

  function bindSongEvents() {
    if (document._lySongBound) return;
    document._lySongBound = true;
    document.addEventListener('submit', function (e) {
      if (!e.target || e.target.id !== 'lySongForm') return;
      e.preventDefault();
      var form = e.target, fd = new FormData(form), file = fd.get('file');
      if (!file || !file.name || !/\.mp3$/i.test(file.name)) { toast('请选择 MP3 文件'); return; }
      if (file.size > 8 * 1024 * 1024) { toast('MP3 文件不能超过 8MB'); return; }
      var qs = new URLSearchParams({
        title: String(fd.get('title') || '').trim(),
        artist: String(fd.get('artist') || '').trim(),
        date: String(fd.get('date') || '').trim(),
      });
      toast('正在流式上传 MP3 到服务器…');
      fetch(adminSongApi() + '?' + qs.toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'audio/mpeg' },
        body: file,
      }).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || '歌曲上传失败'); return j; }); }).then(function () { form.reset(); toast('歌曲已上传'); return loadSongs(); }).then(render).catch(function (err) { toast(err.message || '歌曲上传失败'); });
    });
    document.addEventListener('click', function (e) {
      var toggle = e.target.closest('[data-song-toggle]');
      if (toggle && audioEl) { if (audioEl.paused) audioEl.play().catch(function () {}); else audioEl.pause(); return; }
      var prev = e.target.closest('[data-song-prev]'); if (prev) { stepPlayer(-1); return; }
      var next = e.target.closest('[data-song-next]'); if (next) { stepPlayer(1); return; }
      var queue = e.target.closest('[data-song-queue]'); if (queue && playerQueue) { playerQueue.hidden = !playerQueue.hidden; return; }
      var collapse = e.target.closest('[data-player-collapse]'); if (collapse && playerEl) { playerEl.classList.toggle('is-collapsed'); syncPlayerCollapse(); return; }
      var expand = e.target.closest('[data-player-expand]'); if (expand && playerEl) { playerEl.classList.remove('is-collapsed'); syncPlayerCollapse(); return; }
      var select = e.target.closest('[data-song-select]'); if (select) { setPlayerSong(select.getAttribute('data-song-select'), true); if (playerQueue) playerQueue.hidden = true; return; }
      var set = e.target.closest('[data-song-set]');
      if (set) {
        fetch(adminSongApi(set.getAttribute('data-song-set'), 'active'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || '切换失败'); return j; }); }).then(function () { toast('已切换今日歌曲'); return loadSongs(); }).then(render).catch(function (err) { toast(err.message || '切换失败'); });
        return;
      }
      var del = e.target.closest('[data-song-delete]');
      if (del) {
        fetch(adminSongApi(del.getAttribute('data-song-delete')), { method: 'DELETE' }).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || '删除失败'); return j; }); }).then(function () { toast('歌曲已删除'); return loadSongs(); }).then(render).catch(function (err) { toast(err.message || '删除失败'); });
      }
    });
    if (audioEl) {
      audioEl.addEventListener('play', function () { document.body.classList.add('ly-song-playing'); });
      audioEl.addEventListener('pause', function () { document.body.classList.remove('ly-song-playing'); });
      audioEl.addEventListener('ended', function () { stepPlayer(1); });
    }
  }

  if (document.getElementById('lbClose')) document.getElementById('lbClose').onclick = function () { lightboxDialog.close(); };
  window.NiuniuStarModules.bindInteractions({ root: view, slug: SLUG, getData: function () { return state.data; }, ui: ui, rerender: render, toast: toast, openLightbox: openLightbox });
  bindSongEvents();
  window.addEventListener('hashchange', function () { state.route = parseRoute(); render(); window.scrollTo({ top: 0, behavior: 'instant' }); });
  window.addEventListener('scroll', syncTopbar, { passive: true });
  state.route = parseRoute(); state.data = normalizeData(fallbackData()); render();
  loadSongs().then(function () { if (state.route === 'song-admin') render(); else syncPlayer(false); });
  refreshStarData();
  refreshTimer = setInterval(function () { if (!document.hidden) refreshStarData(); }, 60000);
  document.fonts && document.fonts.ready ? document.fonts.ready.then(function () { document.body.classList.remove('ly-font-pending'); document.body.classList.add('ly-font-ready'); }) : document.body.classList.add('ly-font-ready');
  window.addEventListener('beforeunload', function () { clearInterval(refreshTimer); stopReflectionCarousel(); });
})();
