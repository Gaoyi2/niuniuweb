(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const page = $('#page'), menu = $('#menu'), toggle = $('#toggle'), viewer = $('#viewer');
  const library = window.XiaoweiContent, modules = window.NiuniuStarModules;
  const asset = name => '/stars/xiaowei/assets/' + name;
  const pad = n => String(n).padStart(2,'0');
  const esc = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const safe = url => /^(https:\/\/|\/(?![\/\\]))/.test(url) ? esc(url) : '';
  const ext = 'target="_blank" rel="noopener noreferrer"';
  const pages = {
    home:['首页','Home',home], archive:['简介','Profile',profile], clips:['切片','Video',video],
    gallery:['图集','Gallery',gallery], dance:['舞蹈','Dance',dance], cards:['抽小卡','Photo Cards',cards],
    ruan:['软软日记','Diary',diary], wall:['应援墙','Fan Letters',wall], submit:['投稿','Submit',submit]
  };
  const data = {star:{name:'小唯'},notes:library.original_notes,clips:library.original_clips};
  const ui = {submitKind:'clip'};
  // First image is the portrait crop. Extra panels load only on landscape screens.
  const spreads = [
    ['frame-5.webp','frame-1.webp'],
    ['look-35.webp','look-37.webp','look-36.webp'],
    ['frame-6.webp','silk.jpg'],
    ['look-12.webp','look-15.webp','look-13.webp']
  ];
  const landscape = matchMedia('(min-aspect-ratio: 6/5)');
  const frames = [5,1,3,6,8].map(id=>asset('frame-'+id+'.webp'));
  let revision=0;
  function paintSpread(){
    const holder=$('#photos');
    if(!holder)return;
    const id=++revision;
    const layer=document.createElement('div');
    layer.className='frame f'+slide;
    const images=spreads[slide].slice(0,landscape.matches?3:1).map((file,i)=>{
      const img=new Image();
      img.alt=i===0?'小唯写真':'';
      img.src=asset(file);
      return img;
    });
    Promise.allSettled(images.map(img=>img.decode())).then(()=>{
      if(id!==revision || !holder.isConnected)return;
      const ready=images.filter(img=>img.naturalWidth);
      if(!ready.length)return;
      layer.append(...ready);
      holder.append(layer);
      while(holder.children.length>2)holder.firstChild.remove();
    });
  }
  landscape.addEventListener('change',paintSpread);
  const series = (key,n) => Array.from({length:n},(_,i)=>asset(key+'-'+pad(i+1)+'.webp'));
  const looks = series('look',49), cats = series('cat',10);
  const classic = [8,2,1,3,5,9,13,10,4,6].map(id=>asset('wei-'+pad(id)+'.webp'));
  const deck = [...classic,...looks,...cats];
  let route, timer, toastTimer, slide=0, paused=false, album=0, sheet=0, track=0, featured=0, order='newest';
  let pictures=[], photo=0, loaded=false;
  function toast(text){
    const out=$('output');
    out.textContent=text;
    out.hidden=false;
    clearTimeout(toastTimer);
    toastTimer=setTimeout(()=>out.hidden=true,3200);
  }
  const items=$('#items'), sound=$('#sound');
  const icons={
    home:'M3 10 12 3l9 7v10H15v-7H9v7H3Z',
    archive:'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21a8 7 0 0 1 16 0',
    clips:'M3 5h18v14H3ZM10 9l5 3-5 3Z',
    gallery:'M3 4h18v16H3ZM3 17l6-6 5 5 3-3 4 4M16 8a1 1 0 1 0 0 .1',
    dance:'M9 17V5l11-2v12M9 9l11-2M9 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0M20 15a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
    cards:'M8 5h13v16H8ZM5 17 2 4l12-2M12 12h5m-2.5-2.5v5',
    ruan:'M4 10V3l5 4a10 10 0 0 1 6 0l5-4v7c5 15-21 15-16 0ZM9 12v1m6-1v1m-4 3h2',
    wall:'M12 21 4 13C-3 5 7 0 12 7 17 0 27 5 20 13Z',
    submit:'M2 10 22 2l-8 20-3-9ZM11 13 22 2'
  };
  const icon=path=>`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
  items.innerHTML=Object.entries(pages).map(([id,[label]])=>
    `<a href="#/${id}">${icon(icons[id])}<span>${label}</span></a>`).join('');
  const links=[...items.children];
  let audio, enabled=true, selected=-1, lastPop=-Infinity;
  try{enabled=localStorage.getItem('xw.menuSound')!=='off'}catch{}
  function updateSound(){
    sound.setAttribute('aria-pressed',enabled);
    sound.title=enabled?'关闭气泡音':'打开气泡音';
    sound.innerHTML=icon('M3 9h4l5-5v16l-5-5H3Z'+(enabled?'M16 8q4 4 0 8M19 5q7 7 0 14':'M16 9l6 6m0-6-6 6'));
  }
  function unlockSound(){
    if(!enabled || !window.AudioContext)return;
    try{
      audio??=new AudioContext();
      if(audio.state==='suspended')audio.resume().catch(()=>{});
    }catch{sound.hidden=true}
  }
  function bubble(){
    if(!enabled || audio?.state!=='running'||audio.currentTime-lastPop<.085)return;
    const t=lastPop=audio.currentTime;
    const wave=audio.createOscillator(), gain=audio.createGain();
    wave.frequency.setValueAtTime(435+selected*15,t);
    wave.frequency.exponentialRampToValueAtTime(870+selected*25,t+.075);
    gain.gain.setValueAtTime(0,t);
    gain.gain.linearRampToValueAtTime(.035,t+.008);
    gain.gain.exponentialRampToValueAtTime(.0001,t+.115);
    wave.connect(gain).connect(audio.destination);
    wave.start(t);wave.stop(t+.12);
  }
  updateSound();
  sound.onclick=()=>{
    enabled=!enabled;
    try{localStorage.setItem('xw.menuSound',enabled?'on':'off')}catch{}
    updateSound();unlockSound();bubble();
  };
  function select(i,play=true){
    if(selected===i)return;
    selected=i;
    items.style.setProperty('--item',i);
    links.forEach((link,n)=>link.classList.toggle('selected',n===i));
    if(play)bubble();
  }
  links.forEach((link,i)=>{
    link.onpointerenter=link.onfocus=()=>select(i);
  });
  function move(dir){
    links[(selected+dir+links.length)%links.length].focus({preventScroll:true});
  }
  let lastWheel=-Infinity;
  window.addEventListener('wheel',e=>{
    if(menu.hidden||menu.scrollHeight>menu.clientHeight||Math.abs(e.deltaY)<2||e.ctrlKey)return;
    e.preventDefault();
    if(performance.now()-lastWheel<150)return;
    lastWheel=performance.now();
    move(Math.sign(e.deltaY));
  },{passive:false});
  menu.onkeydown=e=>{
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault();move(e.key==='ArrowDown'?1:-1);
    }
  };
  function openMenu(on){
    menu.hidden=!on;
    document.body.classList.toggle('opened',on);
    page.inert=on;
    $('aside').inert=on;
    toggle.setAttribute('aria-expanded',on);
    toggle.setAttribute('aria-label',on?'关闭菜单':'打开菜单');
    if(on){
      unlockSound();
      select(Object.keys(pages).indexOf(route),false);
      links[selected].focus({preventScroll:true});
      menu.scrollTop=0;
    }
    else toggle.focus({preventScroll:true});
    schedule();
  }
  toggle.onclick=()=>openMenu(menu.hidden);
  document.querySelector('header a').onclick=()=>{if(!menu.hidden)openMenu(false)};
  menu.onclick=e=>{if(e.target===menu || e.target.closest('a'))openMenu(false)};
  function schedule(){
    clearTimeout(timer);
    if(route==='home' && menu.hidden && !paused && !document.hidden)
      timer=setTimeout(()=>change(1),3000);
  }
  document.addEventListener('visibilitychange',schedule);
  function home(){
    return `<div class="scene">
      <div id="photos"></div>
      <div class="identity"><h1>Xiao Wei</h1><a href="#/archive">小唯</a>
        <a class="live" href="https://www.huya.com/31461014" ${ext}><strong>直播状态</strong><span></span></a>
      </div>
      <div class="switch"><button data-step="-1" aria-label="上一张">←</button><b></b><span></span>04<button data-step="1" aria-label="下一张">→</button><button id="pause"></button></div>
    </div>`;
  }
  function showLive(){
    if(!$('.live span'))return;
    const status=data.star.live?.live_status;
    $('.live span').textContent=(status==='ON'?'直播中':status==='OFF'?'休息中':'查看直播')+'　·　虎牙 31461014 ↗';
    $('.live').classList.toggle('on',status==='ON');
  }
  function change(step){
    if(route==='dance'){
      track=(track+step+library.dances.length)%library.dances.length;
      paintDance(step);
      return;
    }
    if(route!=='home')return;
    slide=(slide+step+spreads.length)%spreads.length;
    paintSpread();
    $('.switch b').textContent=pad(slide+1);
    $('.switch span').style.setProperty('--at',slide*25+'%');
    const pause=$('#pause');
    pause.textContent=paused?'▶':'Ⅱ';
    pause.setAttribute('aria-label',paused?'继续轮播':'暂停轮播');
    pause.onclick=()=>{paused=!paused;pause.textContent=paused?'▶':'Ⅱ';pause.setAttribute('aria-label',paused?'继续轮播':'暂停轮播');schedule()};
    showLive();
    schedule();
  }
  function profile(){
    const now=new Date(), age=now.getFullYear()-2004-Number(now.getMonth()*100+now.getDate()<509);
    return `<div class="profile"><div class="profile-index">XIAO WEI<br>06.09</div>
      <figure><img alt="小唯" src="${asset('profile.webp')}"></figure>
      <article><h1>XIAO WEI</h1><h2>小唯</h2>
        <p>2004. 06. 09　/　${age} 岁</p>
      </article></div>`;
  }
  function pager(count,per){
    const last=Math.ceil(count/per);
    if(last<=1)return '';
    return `<div class="pager"><button data-sheet="${sheet-1}" ${sheet===0?'disabled':''}>←</button>${pad(sheet+1)}　/　${pad(last)}<button data-sheet="${sheet+1}" ${sheet===last-1?'disabled':''}>→</button></div>`;
  }
  function gallery(){
    const groups = [
      ['写真',[...frames,asset('profile.webp'),...library.photos.map(x=>x.image_url),...classic,asset('wei-07.jpg'),asset('cover.jpg')]],
      ['造型',looks],['软软',[...cats,...['birthday','cake','curl','hug','idle','letter','mirror','nap','sleep','yawn'].map(n=>asset('ruanruan-'+n+'.webp'))]],
      ['粉丝投稿',[...(data.wallpapers||[]),...(data.fanart||[]),...(data.stickers||[])].map(i=>i.image_url)]
    ];
    pictures=[...new Set(groups[album][1].filter(safe))];
    return `<div class="tabs">${groups.map(([name],i)=>`<button data-album="${i}" aria-pressed="${album===i}">${name}</button>`).join('')}</div>
      <div class="gallery">${pictures.slice(sheet*12,sheet*12+12).map((url,i)=>`<button data-photo="${sheet*12+i}"><img loading="lazy" decoding="async" alt="查看照片 ${sheet*12+i+1}" src="${safe(url)}"></button>`).join('')}</div>
      ${pictures.length?pager(pictures.length,12):'<p>暂无图片</p>'}`;
  }
  function lightbox(i){
    photo=(i+pictures.length)%pictures.length;
    $('#viewer img').src=pictures[photo];
    $('#viewer img').alt='照片 '+(photo+1);
    $('#viewer a').href=pictures[photo];
    if(!viewer.open)viewer.showModal();
  }
  $('.dismiss').onclick=()=>viewer.close();
  $('.back').onclick=()=>lightbox(photo-1);
  $('.next').onclick=()=>lightbox(photo+1);
  viewer.onclick=e=>{if(e.target===viewer)viewer.close()};
  function cover(v){
    return `<img loading="lazy" decoding="async" alt="" src="${safe(v.cover_url)||asset('cloud.jpg')}"><span class="triangle">▶</span>`;
  }
  page.addEventListener('error',e=>{
    if(e.target.matches('.media img')&&!e.target.dataset.failed){
      e.target.dataset.failed='1';
      e.target.src=asset('cloud.jpg');
    }
  },true);
  function video(){
    const clips=data.clips.filter(v=>safe(v.url));
    if(!clips.length)return '<p>暂无切片</p>';
    const v=clips[featured]||clips[0];
    return `<div class="video">
      <a class="media screen" href="${safe(v.url)}" ${ext}>${cover(v)}</a>
      <h2>${esc(v.title)}</h2><small>${esc(v.author_nick)}　 /　 ${esc(v.duration)}　 ·　 ${Number(v.play_count||0).toLocaleString()} 次播放</small>
      <div class="strip">${clips.slice(sheet*4,sheet*4+4).map((c,i)=>`<button data-clip="${sheet*4+i}" aria-pressed="${sheet*4+i===featured}"><div class="media">${cover(c)}</div>${esc(c.title)}</button>`).join('')}</div>
      ${pager(clips.length,4)}</div>`;
  }
  function dance(){
    return '<div class="dance"><button data-step="-1" aria-label="上一支">←</button><div id="record"></div><button data-step="1" aria-label="下一支">→</button></div><div class="tracklist"></div>';
  }
  function paintDance(direction=1){
    $('#record').style.setProperty('--shift',direction*50+'px');
    const v=library.dances[track],match=data.clips.find(c=>c.bvid===v.bvid);
    $('#record').innerHTML=`<a class="media" href="${safe(v.url)}" ${ext}>${cover(match?.cover_url ? match : v)}</a><h2>${esc(v.title)}</h2><small>${pad(track+1)}　/　${pad(library.dances.length)}　　 ${esc(v.duration)}　·　 BILIBILI ↗</small>`;
    $('.tracklist').innerHTML=library.dances.map((item,i)=>`<button data-track="${i}" aria-pressed="${track===i}">${esc(item.title)}</button>`).join('');
  }
  const tiers = [
    ['SP', 1, [1, 30, 53, 12, 11, 60], '#962454'],
    ['UR', 4, [9, 8, 29, 27, 33, 45, 39, 50, 67], '#89500c'],
    ['SSR', 15, [2, 5, 13, 15, 21, 26, 36, 44, 46, 51, 59, 62, 63, 69], '#58399a'],
    [
      'SR',
      30,
      [3, 4, 7, 10, 14, 17, 18, 19, 23, 24, 28, 32, 34, 35, 40, 42, 47, 52, 54, 61, 68],
      '#126576',
    ],
    ['R', 50, [], '#525568'],
  ];
  deck.forEach((_,i)=>{
    if(!tiers.some(t=>t[2].includes(i+1)))tiers[4][2].push(i+1);
  });
  function read(key,fallback){
    try{return JSON.parse(localStorage.getItem('gemini.'+key))??fallback}catch{return fallback}
  }
  function cardState(){
    const now=new Date(), today=Date.UTC(now.getFullYear(),now.getMonth(),now.getDate())/86400000;
    const dates=new Set(read('dates',[]));
    const collection=read('secret13',read('collection69',{}));
    collection.counts=deck.map((_,i)=>Number(collection.counts?.[i])||0);
    collection.used??={};
    const left=dates.has(today)?Math.max(0,dates.size*7-(collection.used[today]||0)):0;
    return {today,dates,collection,left};
  }
  let result;
  function cards(){
    const {today,dates,collection,left}=cardState();
    const signed=dates.has(today);
    pictures=deck.filter((_,i)=>collection.counts[i]>0);
    return `<div class="pack"><div class="cardface">${result?'<img alt="抽到的小卡" src="'+result.src+'">':'<img alt="小卡背面" src="'+asset('signature.png')+'">'}</div>
      <article><small>${result?result.rank+'　/　NO. '+pad(result.id):'XIAO WEI　 /　 06.09'}</small>
      <h2>已收藏 ${pictures.length} / 69</h2>
      <p>累计签到 ${dates.size} 天 · ${signed?'今日剩余 '+left+' 抽':'今日未签到'}</p>
      <button class="solid" id="draw" ${signed&&!left?'disabled':''}>${!signed?'签到解锁抽卡':left?'抽一张':'今日已抽完'}</button>
      <p>每天可抽累计签到天数 × 7 次，收藏保存在本机。</p>
      <small>${tiers.map(t=>t[0]+' '+t[1]+'%').join('　')}</small></article></div>
      <div class="gallery">${pictures.map((src,i)=>`<button data-photo="${i}"><img loading="lazy" src="${src}" alt="收藏 ${i+1}"></button>`).join('')}</div>`;
  }
  function draw(){
    const {today,dates,collection,left}=cardState();
    try{
      if(!dates.has(today)){
        dates.add(today);
        localStorage.setItem('gemini.dates',JSON.stringify([...dates]));
      } else if(left){
        let r=Math.random()*100;
        const [rank,,ids]=tiers.find(t=>(r-=t[1])<0);
        const id=ids[Math.floor(Math.random()*ids.length)];
        collection.counts[id-1]++;
        collection.used[today]=(collection.used[today]||0)+1;
        localStorage.setItem('gemini.secret13',JSON.stringify(collection));
        result={rank,id,src:deck[id-1]};
      }
      render();
    }catch{toast('请允许浏览器本地存储以保存小卡')}
  }
  function diary(){
    pictures=cats;
    const names=['小黄花寿星','再睡五分钟','和小唯照镜子','生日蛋糕','午后时光','窝成一团','软软来信','抱抱','打个哈欠','晚安'];
    return `<div class="diary"><video controls playsinline preload="none" poster="${asset('cat-01.webp')}" src="${asset('ruanruan.mp4')}?v=7b5741571222"></video>
      <article><small>RUAN RUAN</small><h2>软软日记</h2><p>小唯家的猫咪，软软。</p></article></div>
      <div class="gallery">${cats.map((src,i)=>`<button data-photo="${i}"><img loading="lazy" src="${src}" alt="">${pad(i+1)}　${names[i]}</button>`).join('')}</div>`;
  }
  function wall(){
    const notes=[...data.notes].sort((a,b)=>order==='popular'?b.likes-a.likes:b.created_at-a.created_at);
    return `<form id="smWallForm"><input required name="nick" maxlength="24" placeholder="昵称" aria-label="昵称">
      <textarea required name="content" maxlength="240" placeholder="写给小唯的话…" aria-label="留言"></textarea>
      <button class="solid">发布留言</button></form>
      <div class="tabs"><button data-order="newest" aria-pressed="${order==='newest'}">最新</button><button data-order="popular" aria-pressed="${order==='popular'}">高赞</button></div>
      <div id="letters">${notes.map(n=>`<article><b>${esc(n.nick)}</b><button data-sm-like="${esc(n.id)}">♥ ${Number(n.likes)||0}</button><p>${esc(n.content)}</p></article>`).join('')}</div>`;
  }
  function submit(){return modules.renderSubmitPage(data,ui)}
  function render(){
    clearTimeout(timer);
    const [label,title,build]=pages[route];
    document.title=label+' · Xiao Wei 小唯';
    document.body.classList.toggle('home',route==='home');
    const index=Object.keys(pages).indexOf(route);
    page.innerHTML=route==='home'?home():`
      <div class="rail">${pad(index)}<i></i>${title.toUpperCase()}</div>
      <section class="${route}">${route==='archive'?'':`<h1>${title.toUpperCase()}</h1>`}${build()}</section>`;
    if(route==='home')change(0);
    if(route==='dance')paintDance();
    if(route==='wall')$('#smWallForm').oninput=()=>{page.dataset.dirty='1'};
  }
  function navigate(){
    if(viewer.open)viewer.close();
    const hash=location.hash.replace(/^#\/?/,'').split('?')[0];
    const key=({book:'gallery',club:'cards',stage:'clips',collector:'cards',encore:'dance',profile:'archive',video:'clips',memes:'archive',stickers:'gallery'})[hash]||hash;
    route=Object.hasOwn(pages,key)?key:'home';
    sheet=featured=album=track=0;
    delete page.dataset.dirty;
    render();
    window.scrollTo(0,0);
    for(const a of links){
      if(a.hash==='#/'+route)a.setAttribute('aria-current','page');
      else a.removeAttribute('aria-current');
    }
  }
  page.addEventListener('click',e=>{
    const btn=e.target.closest('button');
    if(!btn)return;
    const d=btn.dataset;
    if('step' in d)change(+d.step);
    if('photo' in d)lightbox(+d.photo);
    if('track' in d){change(+d.track-track)}
    if('album' in d){album=+d.album;sheet=0;render()}
    if('clip' in d){featured=+d.clip;render();window.scrollTo(0,0)}
    if('sheet' in d){sheet=+d.sheet;featured=sheet*4;render();window.scrollTo(0,0)}
    if('order' in d){order=d.order;const form=$('#smWallForm');render();$('#smWallForm').replaceWith(form)}
    if(btn.id==='draw')draw();
  });
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!menu.hidden)openMenu(false);
    if(!menu.hidden || !['ArrowLeft','ArrowRight'].includes(e.key))return;
    const dir=e.key==='ArrowRight'?1:-1;
    if(viewer.open)lightbox(photo+dir);
    else change(dir);
  });
  let touch;
  document.addEventListener('touchstart',e=>{touch=e.touches[0]},{passive:true});
  document.addEventListener('touchend',e=>{
    if(!touch||!menu.hidden)return;
    const end=e.changedTouches[0], dx=end.clientX-touch.clientX;
    if(Math.abs(dx)>Math.max(50,Math.abs(end.clientY-touch.clientY))){
      const dir=dx<0?1:-1;
      if(viewer.open)lightbox(photo+dir);
      else change(dir);
    }
    touch=null;
  });
  modules.bindInteractions({root:page,slug:'xiaowei',getData:()=>data,ui,rerender:render,toast,openLightbox:()=>{}});
  async function refresh(){
    if(document.hidden)return;
    try{
      const r=await fetch('/api/cosmos/star/xiaowei',{cache:'no-store'});
      if(!r.ok)throw Error();
      const fresh=await r.json();
      if(!fresh.star)throw Error();
      Object.assign(data,fresh);
      if(route==='home')showLive();
      else if(!loaded && ['clips','gallery','dance','wall'].includes(route) && !page.dataset.dirty && !viewer.open)render();
      loaded=true;
    }catch{
      data.star.live=null;
      showLive();
      if(!loaded)toast('暂时无法同步，正在显示本地内容');
    }
  }
  window.addEventListener('hashchange',navigate);
  navigate();
  refresh();
  setInterval(refresh,60000);
})();
