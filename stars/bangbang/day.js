// Apply the saved mode before first paint. Older theme-only visits start on Auto.
const dayCycle = (() => {
  const storageKey = 'bangbang.dayMode';
  const modes = ['auto', 'summer', 'sea', 'sunset', 'night', 'christmas'];
  // data-theme 供环境音、桌宠和天气使用；data-scene 驱动 scenes.css 里的颜色变量。
  const scenes = {summer: 'dawn', sea: 'noon', sunset: 'dusk', night: 'night', christmas: 'christmas'};
  let mode = 'auto';
  try {
    const saved = localStorage.getItem(storageKey);
    if (modes.includes(saved)) mode = saved;
  } catch {}

  if (new URLSearchParams(location.search).get('theme') === 'christmas') mode = 'christmas';

  function resolve(now) {
    if (mode !== 'auto') return mode;
    if (now.getMonth() === 11 && [24, 25].includes(now.getDate())) return 'christmas';
    const hour = now.getHours();
    if (hour < 5 || hour >= 22) return 'night';
    if (hour < 11) return 'summer';
    if (hour < 17) return 'sea';
    return 'sunset';
  }

  function apply(key) {
    const root = document.documentElement;
    root.dataset.scene = scenes[key];
    root.dataset.theme = key;
  }

  const widths = {summer:1152, sea:1440, sunset:1440, night:1151};
  const sizes = '(max-width:860px) 100vw, 72vw';
  // 手机照片只有一屏宽，960 的图已经够清楚，不下载大图
  const phone = matchMedia('(max-width:680px)').matches;
  function candidates(key) {
    const path = '/stars/bangbang/assets/hero-' + key;
    const small = path + '-640.webp 640w, ' + path + '-960.webp 960w';
    if (phone) return small;
    return small + ', ' + path + '.webp ' + widths[key] + 'w';
  }

  // 四张大图只先下载当前景，其余等切换到或页面空闲时再取。
  function loadPhoto(key, urgent) {
    const img = document.querySelector('.portrait.' + key);
    if (!img) return;
    if (urgent) img.fetchPriority = 'high';
    if (img.hasAttribute('src')) return;
    if (!document.querySelector('.portrait[aria-hidden]')) {
      // 首屏直接复用 head 预载的那一张，不经过缩略图或渐进替换。
      document.querySelectorAll('.portrait').forEach(item => item.setAttribute('aria-hidden', item !== img));
      img.decoding = 'sync';
      if (phone) {
        img.addEventListener('error', () => { img.removeAttribute('srcset'); }, {once:true});
        img.sizes = sizes;
        img.srcset = candidates(key);
      } else if (key !== 'christmas') img.addEventListener('error', () => {
        img.src = img.dataset.full.replace('.webp', '-960.webp');
      }, {once:true});
    } else if (phone || key !== 'christmas') {
      img.sizes = sizes;
      img.srcset = candidates(key);
    }
    img.src = img.dataset.full;
  }

  const initial = resolve(new Date());
  apply(initial);
  // 解析页面头部时就请求当前景的主图。
  if (/^(#\/?(home)?)?$/.test(location.hash)) {
    if(initial!=='christmas' && !matchMedia('(prefers-reduced-motion: reduce)').matches){
      document.documentElement.setAttribute('data-arriving','');
      setTimeout(()=>document.documentElement.removeAttribute('data-arriving'),4500);
    }
    const photo = document.createElement('link');
    photo.rel = 'preload';
    photo.as = 'image';
    photo.fetchPriority = 'high';
    if (phone) {
      photo.imageSizes = sizes;
      photo.imageSrcset = candidates(initial);
    } else photo.href = '/stars/bangbang/assets/hero-' + initial + (initial === 'christmas' ? '.jpg' : '.webp');
    document.head.append(photo);
  }
  const dust = new Image();
  function warmChristmas() {
    if (!dust.src) dust.src = '/stars/bangbang/assets/christmas-dust.webp?v=12';
  }
  if (initial === 'christmas' && !matchMedia('(prefers-reduced-motion: reduce)').matches) warmChristmas();
  const pets = {summer:'A', sea:'D', sunset:'B', night:'C', christmas:'B'};
  const petKey = 'bangbang.pet.v1';
  let petState = {};
  try { petState = JSON.parse(localStorage.getItem(petKey)) || {}; } catch {}
  const chosen = ['A','B','C','D'].includes(petState.mode) ||
    (petState.mode === 'E' && petState.unlocked === true);
  // 小图是三列精灵表，每帧只有 160px，只用于缩略图和低像素密度的底栏。
  function petSource(who, mini = false) {
    const compact = mini || (matchMedia('(max-width:860px)').matches && devicePixelRatio <= 2);
    return '/stars/bangbang/assets/pet-' + who + (compact ? '-480' : '') + '.webp';
  }
  const firstPet = new Image();
  // 手机网速有限，先让首屏照片下完
  firstPet.fetchPriority = phone ? 'low' : 'high';
  firstPet.src = petSource(chosen ? petState.mode : pets[initial], petState.mini === true);
  return {
    dust, warmChristmas, pets, petKey, petState, firstPet, petSource,
    resolve,
    apply,
    loadPhoto,
    get mode() { return mode; },
    select(value) {
      if (!modes.includes(value)) return;
      mode = value;
      const url = new URL(location.href);
      if (url.searchParams.get('theme') === 'christmas') {
        url.searchParams.delete('theme');
        history.replaceState(history.state, '', url);
      }
      try { localStorage.setItem(storageKey, mode); } catch {}
    }
  };
})();
