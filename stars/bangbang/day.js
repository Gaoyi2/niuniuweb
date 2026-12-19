// Apply the saved mode before first paint. Older theme-only visits start on Auto.
const dayCycle = (() => {
  const storageKey = 'bangbang.dayMode';
  const modes = ['auto', 'summer', 'sea', 'sunset', 'night'];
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

  document.documentElement.dataset.theme = resolve(new Date());
  return {
    resolve,
    get mode() { return mode; },
    select(value) {
      if (!modes.includes(value)) return;
      mode = value;
      try { localStorage.setItem(storageKey, mode); } catch {}
    }
  };
})();
