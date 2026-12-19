// 邦邦各页面的内容渲染。公共模块 star-modules.js 仍负责表单提交、点赞等接口交互。
window.BangbangPages = (() => {
  const esc = value => String(value ?? '').replace(/[&<>"']/g,
    c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
  // 后台可填的链接只放行站内地址和 http(s)
  const safeLink = url => /^(#|\/(?!\/)|https?:\/\/)/i.test(url || '') ? url : '';
  const arrow = '<svg class="ni-ico ni-ico-r" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8h9"/><path d="M8.5 4l4 4-4 4"/></svg>';

  // 公告日期是自由文本：认得出的换成时间戳，「常驻」之类返回 null
  function noticeTime(text, now = new Date()) {
    const m = /^(?:(\d{4})\s*[-/.年]\s*)?(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?$/.exec(String(text || '').trim());
    if (!m || +m[2] < 1 || +m[2] > 12 || +m[3] < 1 || +m[3] > 31) return null;
    const at = new Date(m[1] ? +m[1] : now.getFullYear(), m[2] - 1, +m[3]);
    // 没写年份又落在一个多月之后，多半是去年的记录
    if (!m[1] && at - now > 31 * 864e5) at.setFullYear(at.getFullYear() - 1);
    return at.getTime();
  }
  function sortNotices(list) {
    const pinned = list.filter(n => n.date === '置顶');
    const rest = list.filter(n => n.date !== '置顶').map((n, i) => ({n, i, t: noticeTime(n.date)}));
    rest.sort((a, b) => a.t !== null && b.t !== null ? b.t - a.t || a.i - b.i
      : a.t !== null ? -1 : b.t !== null ? 1 : a.i - b.i);
    return {pinned, rest: rest.map(x => x.n)};
  }

  // 资料更正。只替换还没在后台改过的旧默认文字；后台填了新内容就以后台为准
  const outdated = new Map(Object.entries({
    'CS2 主播': '无畏契约 / 户外主播',
    'CS2': '无畏契约 / 户外',
    '牛牛传媒 CS2 主播，直播氛围明快又有趣。欢迎 i邦 们来逛名场面切片、高清壁纸库与粉丝留言墙。':
      '牛牛传媒主播，主玩无畏契约和户外，直播氛围明快又有趣。欢迎 i邦 们来逛名场面切片、高清壁纸库与粉丝留言墙。',
    '晚间常驻开播': '每天下午或晚上开播 · 睡醒就播，时间不固定',
    '晚间常驻开播，临时请假或加播将第一时间更新在这里。': '每天下午或晚上开播，睡醒就播，时间不固定。临时请假或加播会第一时间写在这里。',
    'CS2 实力担当': '无畏契约 & 户外担当',
    '牛牛传媒 CS2 频道核心主播，日常操作与直播间互动节奏感十足。': '主玩无畏契约，也常播户外，日常操作与直播间互动节奏感十足。',
    '正式亮相虎牙 31460373 直播间，开启 CS2 直播之旅。': '正式亮相虎牙 31460373 直播间，开启直播之旅。',
    '欢迎步入邦邦的法式玫瑰花园！期待 i邦 们投递更多名场面与美图。': '欢迎来到「邦邦 · 一日四景」！期待 i邦 们投递更多名场面与美图。'
  }));
  function correct(value) {
    if (typeof value === 'string') return outdated.get(value.trim()) ?? value;
    if (Array.isArray(value)) return value.map(correct);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, correct(v)]));
    return value;
  }

  const kindClass = kind => kind === '请假' ? ' is-leave' : kind === '活动' ? ' is-act' : '';
  function noticeLink(n, cls) {
    const href = safeLink(n.link);
    return href ? `<a class="${cls}" href="${esc(href)}">${esc(n.link_text || '去看看')}${arrow}</a>` : '';
  }

  function home(data) {
    const {pinned, rest} = sortNotices(Array.isArray(data.star.notices) ? data.star.notices : []);
    return pinned.map(n => `
      <aside class="bb-pinned" aria-label="置顶公告">
        <svg viewBox="0 0 24 24" width="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 3h6l-1 6 4 4H6l4-4z"/><path d="M12 13v8"/></svg>
        <span class="bb-pinned-tag">置顶${n.kind ? ' · ' + esc(n.kind) : ''}</span>
        <p>${esc(n.text)}</p>
        ${noticeLink(n, 'sm-btn sm-btn-solid')}
      </aside>`).join('') + `
      <div class="bb-home-grid">
        <section class="sm-card bb-notices">
          <div class="sm-sec-head">
            <div class="sm-sec-title"><span class="sm-pill-tag">NOTICE</span><h2 class="sm-sec-h2">公告 &amp; 请假记录</h2></div>
            <span class="sm-sec-meta">${String(rest.length).padStart(2, '0')} 条</span>
          </div>
          ${rest.length ? `<ul>${rest.map(n => `
            <li><time>${esc(n.date || '最新')}</time><span class="sm-n-kind${kindClass(n.kind)}">${esc(n.kind || '公告')}</span>
              <p>${esc(n.text)} ${noticeLink(n, 'sm-n-link')}</p></li>`).join('')}</ul>`
            : '<p class="bb-quiet">最近没有请假，正常开播。</p>'}
        </section>
        <a class="sm-card bb-start" href="#/archive">
          <img src="/stars/bangbang/assets/photo-dawn-1-640.webp" width="640" height="846" alt="" loading="lazy" decoding="async">
          <div>
            <span class="sm-pill-tag">START HERE</span>
            <h2>第一次来？</h2>
            <p>三分钟认识邦邦：选手卡、性格标签、直播间黑话和高光大事件都在这里。</p>
            <span class="sm-btn">新人入坑指南${arrow}</span>
          </div>
        </a>
      </div>`;
  }

  return {esc, home, correct, sortNotices, noticeLink, arrow};
})();
