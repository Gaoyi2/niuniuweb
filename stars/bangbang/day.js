// Apply the saved mode before first paint. Older theme-only visits start on Auto.
const dayCycle = (() => {
  const storageKey = 'bangbang.dayMode';
  const modes = ['auto', 'summer', 'sea', 'sunset', 'night'];
  // data-theme 供环境音、桌宠和天气使用；data-scene 驱动 scenes.css 里的颜色变量。
  const scenes = {summer: 'dawn', sea: 'noon', sunset: 'dusk', night: 'night'};
  let mode = 'auto';
  try {
    const saved = localStorage.getItem(storageKey);
    if (modes.includes(saved)) mode = saved;
  } catch {}

  function resolve(now) {
    if (mode !== 'auto') return mode;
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

  apply(resolve(new Date()));
  return {
    resolve,
    apply,
    get mode() { return mode; },
    select(value) {
      if (!modes.includes(value)) return;
      mode = value;
      try { localStorage.setItem(storageKey, mode); } catch {}
    }
  };
})();
