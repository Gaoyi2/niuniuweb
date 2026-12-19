// 首页首屏以下的内容：今日便签、拍立得写真、公告笔记纸、新人入口，以及入场和视差动效。
window.BangbangHome = (() => {
  const {esc, sortNotices, noticeLink, arrow, scribble, heading, enter} = BangbangPages;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const dir = '/stars/bangbang/assets/';

  // 每景三张，先用自己分组的照片。黄昏和深夜不够，就从本景主图里裁一张特写，点开看完整主图；
  // 只有「拍完照再吃蛋糕」会同时出现在黄昏和深夜。at 是取景位置
  const photos = {
    'dawn-1': {text: '白T恤和小红帽', at: '50% 30%'},
    'dawn-2': {text: '窗边晒太阳', at: '50% 45%'},
    'dawn-3': {text: '木屋檐下的风', at: '50% 62%'},
    'noon-1': {text: '和墨镜狗狗看海鸥', at: '50% 60%'},
    'noon-2': {text: '绣球花开了', at: '54% 50%'},
    'noon-3': {text: '草帽配碎花裙', at: '50% 55%'},
    'dusk-1': {text: '拍完照再吃蛋糕', at: '40% 50%'},
    'dusk-2': {text: '抱着一大束花', at: '40% 60%'},
    'night-1': {text: '钢琴和蛋糕', at: '50% 45%'},
    'dusk-hero': {text: '耳边别一朵鸡蛋花', at: '50% 50%', small: 'closeup-dusk.webp', full: 'hero-sunset.webp'},
    'night-hero': {text: '桌上点着小蜡烛', at: '50% 50%', small: 'closeup-night.webp', full: 'hero-night.webp'}
  };
  const picks = {
    dawn: ['dawn-1', 'dawn-2', 'dawn-3'], noon: ['noon-1', 'noon-2', 'noon-3'],
    dusk: ['dusk-2', 'dusk-hero', 'dusk-1'], night: ['night-1', 'night-hero', 'dusk-1']
  };
  const when = {dawn: '清晨', noon: '正午', dusk: '黄昏', night: '深夜'};

  // 四景各一个小装饰，按 data-scene 显示
  const petal = turn => `<path transform="rotate(${turn} 32 32)" d="M32 31C22 25 21 11 31 5c11 1 14 16 1 26z"/>`;
  const ornaments = `
    <svg class="o-dawn" viewBox="0 0 84 64"><path class="f" d="M24 39C25 20 32 13 43 13s17 8 18 26z"/><path class="f" d="M4 42c8-7 22-5 38-5s30-2 38 5c-6 9-22 12-38 12S10 51 4 42z"/><path class="k" d="M24 37c10 5 27 5 37 0l-1-7c-9 4-26 4-35 0z"/><path d="M34 18l-2 8M43 15v9M52 18l2 8M14 44l9 3M33 49l10 1M54 49l9-2"/></svg>
    <svg class="o-noon" viewBox="0 0 96 64"><path class="f" d="M47 37C39 22 24 14 4 17c15 3 24 11 31 23 4 7 13 9 21 6l15 2-9-8c2-12 12-21 30-27-21-1-34 8-39 22-2-1-4 0-6 2z"/><path class="k" d="M64 40l9 1-7 3z"/><path d="M14 18c9 3 17 9 24 19M81 15c-9 4-15 10-19 19"/></svg>
    <svg class="o-dusk" viewBox="0 0 64 64"><g class="f">${[0, 72, 144, 216, 288].map(petal).join('')}</g><circle class="k" cx="32" cy="32" r="5"/></svg>
    <svg class="o-night" viewBox="0 0 72 64"><path class="f" d="M36 8c8 13 13 20 13 28a13 13 0 0 1-26 0c0-8 5-15 13-28z"/><path class="f" d="M12 26c4 7 7 10 7 15a7 7 0 0 1-14 0c0-5 3-8 7-15zM60 30c4 7 7 10 7 15a7 7 0 0 1-14 0c0-5 3-8 7-15z"/><path class="h" d="M30 36c0 4 2 7 5 8"/></svg>`;
  const ornament = `<div class="m-orn rise" aria-hidden="true"><i></i>${ornaments}<i></i></div>`;

  function polaroid(id, i) {
    const {text, at, small} = photos[id];
    return `<button class="m-shot rise" style="--i:${i}" data-photo="${id}" aria-label="看大图：${text}">
      <span class="m-frame"><img data-drift src="${dir}${small || `photo-${id}-640.webp`}" alt="${text}" style="object-position:${at}" loading="lazy" decoding="async"></span>
      <span class="m-cap">${text}</span></button>`;
  }

  // 公告旁边的小便签：挑墙上最近一张短留言（置顶优先，刷屏的重复字跳过），只在桌面显示
  function wallNote(notes) {
    const note = (Array.isArray(notes) ? [...notes] : []).sort((a, b) => b.pinned - a.pinned || b.created_at - a.created_at)
      .find(n => n.content && n.content.length <= 40 && !/^(.{1,4})\1{3,}$/.test(n.content));
    return `<a class="m-sticky rise" style="--i:2" href="#/wall"><span class="m-sticky-t">${note ? '墙上刚贴的' : '墙上还空着'}</span>
      <q>${esc(note ? note.content : '来贴第一张便签吧')}</q>${note ? `<small>${esc(note.nick)}</small>` : ''}
      <span class="m-link">我也写一张${arrow}</span></a>`;
  }

  function home(data) {
    const scene = document.documentElement.dataset.scene;
    const {pinned, rest} = sortNotices(Array.isArray(data.star.notices) ? data.star.notices : []);
    return `
      <p class="m-today rise" aria-live="polite"><span class="m-today-t">邦邦今天</span><span class="m-today-s"></span></p>
      <section class="m-photos">
        ${heading('今日写真', `<p>${when[scene]}的邦邦，先看这几张</p><a class="m-link" href="#/gallery">翻开整本写真集${arrow}</a>`)}
        <div class="m-row">${picks[scene].map(polaroid).join('')}</div>
      </section>
      ${ornament}
      <section class="m-words">
        <h2 class="m-h2 rise">给 i邦的话${scribble}</h2>
        <div class="m-letter rise" style="--i:1">
          ${pinned.map(n => `<div class="m-pin"><p>${esc(n.text)}</p>${noticeLink(n, 'm-link')}</div>`).join('')}
          ${rest.length ? `<ul>${rest.map(n => `
            <li><span>${esc([n.date, n.kind === '公告' ? '' : n.kind].filter(Boolean).join(' · ') || '最新')}</span><p>${esc(n.text)} ${noticeLink(n, 'm-link')}</p></li>`).join('')}</ul>`
            : '<p class="m-quiet">最近没有请假，睡醒就播。</p>'}
        </div>
        ${wallNote(data.notes)}
      </section>
      ${ornament}
      <a class="m-first" href="#/archive">
        <span class="m-first-pic rise"><span class="m-frame"><img data-drift src="${dir}passport-cover.webp" srcset="${dir}passport-cover-480.webp 480w, ${dir}passport-cover.webp 800w" sizes="300px" width="800" height="1000" alt="" loading="lazy" decoding="async"></span></span>
        <span class="m-first-txt rise" style="--i:1"><b>第一次来？${scribble}</b><span>先认识一下邦邦吧。主玩什么、几点开播、直播间里大家都在笑什么梗，三分钟就能看明白。</span><span class="m-link">带我认识邦邦${arrow}</span></span>
      </a>`;
  }

  const spell = sec => {
    const min = Math.max(1, Math.floor(sec / 60)), h = Math.floor(min / 60), m = min % 60;
    return (h ? h + ' 小时' : '') + (h && m ? ' ' : '') + (m || !h ? m + ' 分' : '');
  };
  let live;
  function today(next = live) {
    live = next;
    const el = document.querySelector('.m-today-s');
    if (!el) return;
    const on = live?.live_status === 'ON', sec = Number(live?.live_seconds) || 0;
    const chats = (Number(live?.chats) || 0).toLocaleString('zh-CN');
    const line = live === undefined ? '正在看看开播了没…'
      : live === null ? '暂时看不到直播状态，晚点再来看看'
      : on ? (sec ? `今天已经陪 i邦 <b>${spell(sec)}</b>` : '刚刚开播啦') + `<i> · </i>弹幕 <b>${chats} 条</b>`
      : '休息中 · 睡醒就播';
    const html = line + (live && !on && sec ? `<small>今天已经陪过 i邦 ${spell(sec)}</small>` : '');
    el.parentNode.classList.toggle('is-live', on);
    if (el.shown !== html) el.innerHTML = el.shown = html;
  }

  // 照片随滚动轻轻错位
  let queued = 0;
  function drift() {
    queued = 0;
    if (reduced.matches || document.body.classList.contains('inside')) return;
    const h = innerHeight;
    document.documentElement.style.setProperty('--scrolled', Math.min(1, scrollY / h).toFixed(3));
    document.querySelectorAll('[data-drift]').forEach(img => {
      const box = img.parentNode.getBoundingClientRect();
      if (box.bottom < -60 || box.top > h + 60) return;
      img.style.setProperty('--drift', ((box.top + box.height / 2) / h - .5).toFixed(3));
    });
  }
  addEventListener('scroll', () => { queued ||= requestAnimationFrame(drift); }, {passive: true});
  addEventListener('resize', () => { queued ||= requestAnimationFrame(drift); });

  // 只换了景就只换写真那一段，别的内容不重新入场
  function paint(view, html, openLightbox) {
    const next = document.createElement('template');
    next.innerHTML = html;
    const old = view.querySelector('.m-photos'), fresh = next.content.querySelector('.m-photos');
    const others = next.cloneNode(true);
    others.content.querySelector('.m-photos').remove();
    const rest = others.innerHTML;
    if (old && view.rest === rest) old.replaceWith(fresh);
    else view.replaceChildren(next.content);
    view.rest = rest;

    enter(view);
    // 便签在首屏底边露个头，提示下面还有内容，所以不等滚动就入场
    requestAnimationFrame(() => view.querySelector('.m-today').classList.add('is-in'));
    view.querySelectorAll('[data-photo]').forEach(b => b.onclick = () =>
      {
      const {text, full} = photos[b.dataset.photo];
      openLightbox({title: text, image_url: dir + (full || `photo-${b.dataset.photo}.webp`)});
    });
    today();
    drift();
  }
  return {home, paint, today};
})();
