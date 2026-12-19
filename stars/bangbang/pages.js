// 邦邦各页面共用的小工具。公共模块 star-modules.js 仍负责表单提交、点赞等接口交互。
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
    '法式玫瑰花园': '一日四景',
    '牛牛传媒 CS2 主播，直播氛围明快又有趣。欢迎 i邦 们来逛名场面切片、高清壁纸库与粉丝留言墙。':
      '牛牛传媒主播，主玩无畏契约和户外，直播氛围明快又有趣。欢迎 i邦们来逛名场面切片、高清壁纸库与粉丝留言墙。',
    '晚间常驻开播': '每天下午或晚上开播 · 睡醒就播，时间不固定',
    '晚间常驻开播，临时请假或加播将第一时间更新在这里。': '每天下午或晚上开播，睡醒就播，时间不固定。临时请假或加播会第一时间写在这里。',
    'CS2 实力担当': '无畏契约 & 户外担当',
    '牛牛传媒 CS2 频道核心主播，日常操作与直播间互动节奏感十足。': '主玩无畏契约，也常播户外，日常操作与直播间互动节奏感十足。',
    '正式亮相虎牙 31460373 直播间，开启 CS2 直播之旅。': '正式亮相虎牙 31460373 直播间，开启直播之旅。',
    '欢迎步入邦邦的法式玫瑰花园！期待 i邦 们投递更多名场面与美图。': '欢迎来到「邦邦 · 一日四景」！期待 i邦们投递更多名场面与美图。'
  }));
  // 模板把名字拼进中文句子时两边会多出空格：「欢迎来到 邦邦 直播间」。只收紧名字两侧，别的空格不动
  const tidy = text => text.replace(/(\p{Script=Han}) +(?=邦邦)/gu, '$1').replace(/(邦) +(?=\p{Script=Han})/gu, '$1');
  function correct(value) {
    if (typeof value === 'string') return tidy(outdated.get(value.trim()) ?? value);
    if (Array.isArray(value)) return value.map(correct);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, correct(v)]));
    return value;
  }

  function noticeLink(n, cls) {
    const href = safeLink(n.link);
    return href ? `<a class="${cls}" href="${esc(href)}">${esc(n.link_text || '去看看')}${arrow}</a>` : '';
  }

  // 大标题下面的手绘线
  const scribble = '<svg class="m-scribble" viewBox="0 0 220 16" preserveAspectRatio="none" fill="none" stroke="currentColor" stroke-linecap="round" aria-hidden="true"><path pathLength="1" d="M4 9c38-6 80-6 120-3 32 2 62 1 91-3M22 14c44-5 92-5 150-3"/></svg>';
  const heading = (text, more = '') => `<div class="m-head rise"><h2 class="m-h2">${text}${scribble}</h2>${more}</div>`;

  // 带 .rise 的元素进入视口时错落淡入
  const seen = new IntersectionObserver(list => list.forEach(x => {
    if (x.isIntersecting) { x.target.classList.add('is-in'); seen.unobserve(x.target); }
  }), {rootMargin: '0px 0px -6% 0px'});
  const enter = root => root.querySelectorAll('.rise').forEach(el => seen.observe(el));

  return {esc, correct, tidy, sortNotices, noticeLink, arrow, scribble, heading, enter};
})();
