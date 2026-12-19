// 在首屏渲染前应用偏好。两个主题共用路由、表单、作品与养成状态。
(() => {
  const url = new URL(location.href),
    key = 'qiaoqiao.scene';
  let saved;
  try {
    saved = localStorage.getItem(key);
  } catch {}
  const requested = url.searchParams.get('theme');
  const allowed = ['cinema', 'cafe'];
  const root = document.documentElement;
  function apply(name) {
    const film = name === 'cinema';
    root.dataset.scene = name;
    document.getElementById('filmStyle').disabled = !film;
    document.querySelector('meta[name="theme-color"]').content = film ? '#0b142b' : '#fffaf3';
    document.title = document.title.replace(/乔乔猫咖|惜乔放映室/g, film ? '惜乔放映室' : '乔乔猫咖');
    const button = document.getElementById('sceneSwitch');
    if (!button) return;
    document
      .querySelectorAll('[data-brand]')
      .forEach((n) => (n.textContent = film ? '惜乔放映室' : '乔乔猫咖'));
    button.title = film ? '切换到奶油猫咖' : '切换到惜乔放映室';
    button.setAttribute('aria-label', button.title);
  }
  apply(allowed.includes(requested) ? requested : allowed.includes(saved) ? saved : 'cinema');
  document.addEventListener('DOMContentLoaded', () => {
    apply(root.dataset.scene);
    document.getElementById('sceneSwitch').addEventListener('click', () => {
      const next = root.dataset.scene === 'cinema' ? 'cafe' : 'cinema';
      apply(next);
      try {
        localStorage.setItem(key, next);
      } catch {}
      const link = new URL(location.href);
      if (link.searchParams.has('theme')) {
        link.searchParams.delete('theme');
        history.replaceState(history.state, '', link);
      }
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
        document.getElementById('view').animate?.([{ opacity: 0.68 }, { opacity: 1 }], { duration: 290 });
    });
  });
})();
