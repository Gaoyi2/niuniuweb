// 「认识邦邦」：选手卡、性格便签、梗百科、里程碑。
window.BangbangArchive = (() => {
  const {esc, arrow, heading, enter, scribble} = BangbangPages;

  // 梗百科一条词条都没有时怎么显示：
  //   'compact' 缩成一行「还在长大，来投第一条」；
  //   'samples' 先摆几条示例。示例只写在下面这个文件里，不进数据库，有了第一条真词条就自动收起
  const EMPTY_MEMES = 'compact';
  const sampleMemes = [
    {id: -11, term: '睡醒就播', category: '开播规律', meaning: '邦邦的开播时间表。每天下午或晚上开播，具体几点，看几点睡醒。'},
    {id: -12, term: 'i邦', category: '粉丝牌', meaning: '邦邦直播间的粉丝牌，也是大家对自己人的称呼。'},
    {id: -13, term: '一日四景', category: '本站', meaning: '清晨草帽、正午海鸥、黄昏鸡蛋花、深夜细雨。什么时候来，就看到什么时候的邦邦。'}
  ];

  const stamps = {ORIGIN: '起点', GROWING: '成长中', 'LIVE NOW': '此刻', HIGHLIGHT: '高光'};
  // 后台默认的阶段名是英文，换成中文；填了年份或别的文字就原样显示
  function chapter(text) {
    const m = /^CHAPTER\s*0*(\d+)$/i.exec(text || '');
    return m ? `第 ${m[1]} 章` : /^NOW$/i.test(text || '') ? '现在' : text;
  }
  const chat = text => String(text || '').trim().replace(/^[「『“"]+|[」』”"]+$/g, '');

  function playerCard(s) {
    const name = String(s.name || '邦邦').replace(/【牛牛】/g, '');
    const [plan, note] = String(s.schedule_text || '睡醒就播').split(/\s*[·|]\s*/);
    return `<div class="a-card rise" data-flip><div class="a-turner">
      <section class="a-face a-front" aria-label="选手卡正面">
        <div class="a-photo"><img src="/stars/bangbang/assets/player-card.webp" srcset="/stars/bangbang/assets/player-card-480.webp 480w, /stars/bangbang/assets/player-card.webp 800w" sizes="(max-width:680px) 86vw, 400px" width="800" height="815" alt="${esc(name)}写真" decoding="async"></div>
        <div class="a-info">
          <div class="a-name"><h3>${esc(name)}</h3>${s.badge_name ? `<span>${esc(s.badge_name)}</span>` : ''}</div>
          <dl>
            <div><dt>主玩</dt><dd>${esc(s.category || '无畏契约 / 户外')}</dd></div>
            <div><dt>开播</dt><dd>${esc(plan)}${note ? `<small>${esc(note)}</small>` : ''}</dd></div>
            <div><dt>房间号</dt><dd class="a-num">${esc(s.room_id)}</dd></div>
          </dl>
          <button type="button" class="a-flip" data-flip-btn>翻到背面，看看简介${arrow}</button>
        </div>
      </section>
      <section class="a-face a-back" aria-label="选手卡背面" inert>
        <div class="a-info">
          <h3>${esc(s.role || '牛牛传媒主播')}</h3>
          <p>${esc(s.bio || '')}</p>
          ${(s.tags || []).length ? `<ul class="a-tags">${s.tags.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
          <div class="a-go"><a class="a-btn" href="https://www.huya.com/${encodeURIComponent(s.room_id || '31460373')}" target="_blank" rel="noopener noreferrer">去直播间找邦邦</a>
            <a class="m-link" href="/data#/room/${encodeURIComponent(s.room_id || '31460373')}">看直播数据${arrow}</a></div>
          <button type="button" class="a-flip" data-flip-btn>翻回正面${arrow}</button>
        </div>
      </section>
    </div></div>`;
  }

  function people(list) {
    return `<div class="a-people">${list.slice(0, 3).map((p, i) => `
      <article class="a-trait rise" style="--i:${i + 1}"><h3>${esc(p.title)}</h3><p>${esc(p.desc)}</p>
        ${p.quote ? `<p class="a-danmu"><span>${esc(chat(p.quote))}</span></p>` : ''}</article>`).join('')}</div>`;
  }

  function memeList(list, ui) {
    if (!list.length) return '<p class="a-none">没有找到这个梗。换个词试试，或者把它投稿进来。</p>';
    return list.map((m, i) => {
      const open = ui.openMemeId ? ui.openMemeId === m.id : i === 0;
      return `<article class="a-meme${open ? ' is-open' : ''}">
        <h3><button type="button" data-sm-acc-toggle="${m.id}" aria-expanded="${open}"><span>${esc(m.term)}</span><small>${esc(m.category || '弹幕黑话')}</small><i aria-hidden="true"></i></button></h3>
        <div class="a-meme-body"><div><p>${esc(m.meaning)}</p>${m.example ? `<p class="a-danmu"><span>${esc(chat(m.example))}</span></p>` : ''}
          ${m.id < 0 ? '' : `<small>整理：${esc(m.author_nick || '水友分享')}</small>`}</div></div></article>`;
    }).join('');
  }
  function pills(memes, ui) {
    const cats = ['all', ...new Set(memes.map(m => m.category).filter(Boolean))];
    return cats.length < 3 ? '' : cats.map(c =>
      `<button type="button" class="a-pill${ui.memeCat === c ? ' is-on' : ''}" aria-pressed="${ui.memeCat === c}" data-sm-mcat="${esc(c)}">${c === 'all' ? '全部' : esc(c)}</button>`).join('');
  }
  function filtered(memes, ui) {
    const q = ui.memeQ.trim().toLowerCase();
    return memes.filter(m => (ui.memeCat === 'all' || m.category === ui.memeCat) &&
      (!q || `${m.term} ${m.meaning} ${m.example || ''}`.toLowerCase().includes(q)));
  }
  function dictionary(real, ui) {
    if (!real.length && EMPTY_MEMES !== 'samples') return `<section class="a-sec" id="bbMemes">${heading('直播间梗百科')}
      <div class="a-grow rise"><p><span>梗百科还在长大，</span><span>来投第一条</span></p><a class="a-btn" href="#/submit">写下第一个梗</a></div></section>`;
    const memes = real.length ? real : sampleMemes;
    return `<section class="a-sec" id="bbMemes">${heading('直播间梗百科', `<p>${real.length ? '看懂弹幕，从这里开始' : '先放几条示例，等你来投第一条'}</p><a class="m-link" href="#/submit">补一个新梗${arrow}</a>`)}
      <div class="a-book rise">
        <div class="a-search"><input id="smMemeSearch" type="search" value="${esc(ui.memeQ)}" placeholder="搜一个梗" aria-label="搜索梗百科"><div class="a-pills">${pills(memes, ui)}</div></div>
        <div class="a-memes">${memeList(filtered(memes, ui), ui)}</div>
      </div></section>`;
  }

  function milestones(list) {
    if (!list.length) return '';
    // 后台保存里程碑时会把印章统一写成 HIGHLIGHT，所以也认阶段名「现在」
    const now = list.findIndex(m => /^live now$/i.test(m.stamp || '') || /^(now|现在|此刻)$/i.test(m.year || ''));
    const stamp = (m, i) => i === now ? '此刻' : stamps[m.stamp] || m.stamp || '高光';
    return `<section class="a-sec">${heading('一路走来')}
      <ol class="a-road">${list.map((m, i) => `
        <li class="rise${i === now ? ' is-now' : ''}" style="--i:${i}"${i === now ? ' aria-current="step"' : ''}>
          <span class="a-when">${esc([chapter(m.year), m.date].filter(Boolean).join(' · '))}</span>
          <h3>${esc(m.title)}</h3><p>${esc(m.desc)}</p>
          <span class="a-stamp">${esc(stamp(m, i))}</span></li>`).join('')}</ol></section>`;
  }

  const arr = x => Array.isArray(x) ? x : [];
  function archive(data, ui) {
    const s = data.star;
    return `<section class="a-top">${heading('认识邦邦', '<p>三分钟，从路人变成 i邦</p>')}
        <div class="a-grid">${playerCard(s)}${people(arr(s.persona))}</div></section>
      ${dictionary(arr(data.memes), ui)}
      ${milestones(arr(s.milestones))}`;
  }

  function flip(card, back) {
    card.classList.toggle('is-back', back);
    const [front, rear] = card.querySelectorAll('.a-face');
    front.inert = back;
    rear.inert = !back;
  }

  // 搜索和展开词条时只换梗百科那一块，不动输入框（否则中文输入法会被打断），选手卡也不会翻回去
  function paint(view, html) {
    const next = document.createElement('template');
    next.innerHTML = html;
    if (view.querySelector('.a-top')) {
      for (const part of ['.a-memes', '.a-pills']) {
        const old = view.querySelector(part), fresh = next.content.querySelector(part);
        if (old && fresh && old.innerHTML !== fresh.innerHTML) old.replaceWith(fresh);
      }
      return;
    }
    view.replaceChildren(next.content);
    enter(view);
    const card = view.querySelector('[data-flip]');
    card.addEventListener('click', event => {
      const button = event.target.closest('[data-flip-btn]');
      if (event.target.closest('a') || (!button && !matchMedia('(max-width:860px)').matches) || String(getSelection())) return;
      const back = !card.classList.contains('is-back');
      flip(card, back);
      if (button) card.querySelector(back ? '.a-back .a-flip' : '.a-front .a-flip').focus({preventScroll: true});
    });
  }

  return {archive, paint};
})();
