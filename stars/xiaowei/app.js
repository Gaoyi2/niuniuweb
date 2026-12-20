(function () {
  'use strict';

  var SLUG = 'xiaowei';
  var view = document.getElementById('xwView');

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

  const asset = name => '/stars/xiaowei/assets/' + name + '.jpg';
  const slides = [['cloud','小唯与猫咪'], ['rose','粉色短发'], ['lantern','花灯下的古装写真'], ['silk','伞下春光']];
  const photos = [['silk','伞下春光'],['noir','黑色羽衣'],['morning','窗边日常'],['stage','红幕之夜']]
    .map(([name,title], i) => ({id:-1-i,title,kind:'wallpaper',aspect:'mobile',author_nick:'麻辣干锅兔',image_url:asset(name)}));
  const number = i => String(i).padStart(2,'0');
  let timer, current = 0;
  let paused = false;

  const mast = document.querySelector('.mast');
  function syncHeader() {
    mast.classList.toggle('compact', window.scrollY > 64);
  }
  window.addEventListener('scroll', syncHeader, {passive:true});
  syncHeader();

  const dances = [
    ['Tell Me','BV1HemozAEEd','02:41','无畏契约护苏宝','i2','38823a8a374f978b07edab5c2aa5b7689b019811'],
    ['猫步轻俏','BV1PRmUz2EGi','05:54','快乐吗赛事君','i2','083ff97f17f2dd0cc13456baeb5cb339d8a9ba07'],
    ['Love Options','BV1tymZzLEVf','04:05','鸭鸭蛋-','i1','30a430d1ced6e954580081b13d9c25de0213ad68']
  ].map(([title,bvid,duration,author_nick,host,key]) => ({
    title,bvid,duration,author_nick,
    cover_url:'/api/bili-cover?url='+encodeURIComponent(`https://${host}.hdslb.com/bfs/archive/${key}.jpg`)
  }));

  function timeline(items) {
    return `<div class="timeline">${items.map((v,i)=>`
      <a class="video" href="https://www.bilibili.com/video/${esc(v.bvid)}/" target="_blank" rel="noopener noreferrer">
        <div class="still"><img src="${esc(v.cover_url)}" loading="lazy" alt=""><small>${esc(v.duration)}</small></div>
        <div><small>NO. ${number(i+1)}　/　BILIBILI ↗</small>
          <h3>${esc(v.title)}</h3><span>UP　${esc(v.author_nick)}</span></div>
      </a>`).join('')}</div>`;
  }

  function renderLetters(d) {
    const notes = [...(d.notes || [])].sort((a,b)=>Number(b.likes)-Number(a.likes)).slice(0,3);
    // Estimate wrapped lines while preserving blank paragraphs in each letter.
    const lineCount = note => note.content.split('\n').reduce((sum,line) =>
      sum + Math.max(1, Math.ceil(line.length / 34)), 0);
    const longest = notes.reduce((best,n)=>!best || lineCount(n)>lineCount(best) ? n : best,null);
    return notes.map(n=>`
      <a class="${n===longest && notes.length===3 ? 'long' : ''}" href="#/wall">
        <div class="letter-head">
          <svg viewBox="0 0 32 24" aria-hidden="true"><rect x="1" y="2" width="30" height="20" rx="4"/><path d="m2 4 14 10L30 4"/><path fill="currentColor" d="M16 16c-10-5-4-10 0-6 4-4 10 1 0 6Z"/></svg>
          <strong>${esc(n.nick)}</strong>
          <span aria-label="${fmtInt(n.likes)} 个赞">♥ ${fmtInt(n.likes)}</span>
        </div>
        <p>${esc(n.content)}</p>
      </a>`).join('');
  }

  // Refresh only the letters so the slideshow and scroll position stay intact.
  let updatingLetters = false;
  async function refreshLetters() {
    if (document.hidden || state.route !== 'home' || !state.data || updatingLetters) return;
    updatingLetters = true;
    try {
      const response = await fetch('/api/cosmos/star/' + SLUG, {cache:'no-store'});
      if (!response.ok) return;
      const {notes} = await response.json();
      if (!Array.isArray(notes) || state.route !== 'home') return;
      const previous = renderLetters(state.data);
      state.data.notes = notes;
      const next = renderLetters(state.data);
      if (previous !== next) view.querySelector('.letters').innerHTML = next;
    } catch {
      // Keep the last successful result until the next refresh.
    } finally {
      updatingLetters = false;
    }
  }
  setInterval(refreshLetters, 60000);
  document.addEventListener('visibilitychange', refreshLetters);

  function highlights(d) {
    const clips = (d.clips || []).filter(v => /^BV[\da-z]{10}$/i.test(v.bvid) &&
      !dances.some(song=>song.bvid===v.bvid)).sort((a,b)=>b.play_count-a.play_count).slice(0,4);
    return `${clips.length ? `<section>
        <div class="heading"><h2>Live <em>Clips</em></h2><span>热门切片</span><a href="#/clips">全部切片 ↗</a></div>
        ${timeline(clips)}</section>` : ''}
      <section>
        <div class="heading"><h2>Dance <em>Stage</em></h2><span>舞蹈作品</span></div>
        ${timeline(dances.map(song=>({...song,cover_url:d.clips?.find(c=>c.bvid===song.bvid)?.cover_url || song.cover_url})))}
      </section>
      <section>
        <div class="heading"><h2>Fan <em>Letters</em></h2><span>高赞留言</span><a href="#/wall">全部留言 ↗</a></div>
        <div class="letters">${renderLetters(d)}</div>
      </section>`;
  }

  function setupSlides() {
    const hero = view.querySelector('.hero');
    hero.querySelector('.portraits').innerHTML = slides.map(([name,alt],i) =>
      `<img src="${asset(name)}" alt="${alt}" fetchpriority="${i===current?'high':'low'}">`).join('');
    hero.querySelector('.thumbs').innerHTML = slides.map(([name,alt])=>
      `<button aria-label="查看${alt}"><img src="${asset(name)}" alt=""></button>`).join('');
    view.querySelector('.prints').innerHTML = photos.map((p,i)=>
      `<button data-sm-lb="${p.id}"><img loading="lazy" src="${p.image_url}" alt="${p.title}"><small>${number(i+1)} &nbsp; / &nbsp; ${p.title}</small></button>`).join('');
    const [prev,next,play] = hero.querySelectorAll('.controls button');
    const thumbs = hero.querySelectorAll('.thumbs button');
    function show(i) {
      clearTimeout(timer);
      current = (i + slides.length) % slides.length;
      hero.querySelectorAll('.portraits img').forEach((img,j)=>{
        img.classList.toggle('active',current===j);
        img.setAttribute('aria-hidden',current!==j);
        thumbs[j].setAttribute('aria-pressed',current===j);
      });
      hero.querySelector('b').textContent = number(current+1);
      hero.style.setProperty('--progress', (current+1)/slides.length*100+'%');
      play.textContent = paused?'▶':'Ⅱ';
      play.setAttribute('aria-label',paused?'播放轮播':'暂停轮播');
      if (!paused) timer = setTimeout(()=>show(current+1),3000);
    }
    prev.onclick = ()=>show(current-1);
    next.onclick = ()=>show(current+1);
    play.onclick = ()=>{ paused=!paused; show(current); };
    thumbs.forEach((btn,i)=>btn.onclick=()=>show(i));
    let start;
    hero.ontouchstart = e=>{ start=e.touches[0]; };
    hero.ontouchend = e=>{
      if (!start) return;
      const dx=e.changedTouches[0].clientX-start.clientX;
      if (Math.abs(dx)>Math.max(45,Math.abs(e.changedTouches[0].clientY-start.clientY))) show(current-Math.sign(dx));
    };
    hero.querySelector('.total').textContent = number(slides.length);
    show(current);
  }

  function render() {
    clearTimeout(timer);
    syncNav();
    document.body.classList.toggle('home',state.route === 'home');
    const d = state.data;
    if (d?.offline && !['home','gallery'].includes(state.route)) {
      view.innerHTML = '<div class="xw-page">线上数据暂时无法加载。<a href="">返回首页重试</a></div>';
      return;
    }
    if (!d && state.route !== 'home') {
      view.innerHTML = '<div class="xw-page">正在读取小唯的资料…</div>';
      return;
    }
    var M = window.NiuniuStarModules;
    var html = '';
    if (state.route === 'home') html = document.getElementById('home').innerHTML;
    else if (state.route === 'archive') html = '<div class="xw-page">' + M.renderArchivePage(d, ui) + '</div>';
    else if (state.route === 'clips') html = '<div class="xw-page">' + M.renderClipsPage(d, ui) + '</div>';
    else if (state.route === 'gallery') html = '<div class="xw-page">' + M.renderGalleryPage(d, ui) + '</div>';
    else if (state.route === 'wall') html = '<div class="xw-page">' + M.renderWallPage(d) + '</div>';
    else if (state.route === 'submit') html = '<div class="xw-page">' + M.renderSubmitPage(d, ui) + '</div>';
    view.innerHTML = html;
    if (state.route === 'home') {
      setupSlides();
      if (d) view.querySelector('#extras').innerHTML = highlights(d);
      const now = new Date();
      const beforeBirthday = now.getMonth() < 5 || (now.getMonth() === 5 && now.getDate() < 9);
      view.querySelector('#age').textContent = (now.getFullYear()-2004-Number(beforeBirthday))+' 岁';
      if (d && !d.offline) {
        const live = d.star.live;
        view.querySelector('.room').classList.toggle('online',live?.live_status==='ON');
        view.querySelector('#liveSummary').textContent =
          (live?.live_status==='ON'?'直播中':'休息中')+' · 今日直播 '+fmtDur(live?.live_seconds)+' · 弹幕 '+fmtInt(live?.chats);

      }
    }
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

  window.addEventListener('hashchange', function () { state.route = parseRoute(); render(); refreshLetters(); window.scrollTo({ top: 0, behavior: 'instant' }); });
  state.route = parseRoute();
  render();
  fetch('/api/cosmos/star/' + SLUG, {cache:'no-store'})
    .then(r => { if (!r.ok) throw Error(r.status); return r.json(); })
    .then(d => {
      if (!d.star) throw Error('Missing profile');
      d.wallpapers = [...(d.wallpapers || []), ...photos];
      state.data = d;
      render();
    }).catch(() => {
      state.data = {offline:true,star:{},wallpapers:photos};
      render();
      toast('线上数据暂时无法加载，请刷新重试');
    });
})();
