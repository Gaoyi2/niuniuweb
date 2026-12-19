(() => {
  const sky = document.querySelector('.weather');
  const random = (min, max) => min + Math.random() * (max - min);
  function layer(name, count, style) {
    const group = document.createElement('div');
    group.className = name;
    for (let i = 0; i < count; i++) {
      const part = document.createElement('i');
      part.style.cssText = style(i);
      group.append(part);
    }
    sky.append(group);
    return group;
  }

  const flock = layer('flock', 5, i =>
    'left:' + [0,16,29,43,57][i] + '%;top:' + [0,27,7,39,19][i] +
    '%;animation-delay:-' + i * .37 + 's;scale:' + random(.65,1.15));
  for (const bird of flock.children) {
    bird.innerHTML = '<svg viewBox="0 0 40 16"><path d="M0 2Q13 1 20 12Q26 2 40 2Q28 5 20 16Q11 5 0 2"/></svg>';
  }

  layer('glints', 32, () =>
    'left:' + random(2,98) + '%;top:' + random(19,50) +
    '%;animation-delay:-' + random(0,5) + 's;animation-duration:' + random(2,5) + 's');
  layer('dusk', 1, () => '');
  layer('rain', 55, () =>
    'left:' + random(0,120) + '%;animation-delay:-' + random(0,2) +
    's;animation-duration:' + random(.85,1.7) + 's;opacity:' + random(.15,.65));

  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  document.addEventListener('click', event => {
    if (!event.detail || reduce.matches || !event.isTrusted) return;
    const burst = document.createElement('div');
    burst.className = 'burst';
    burst.setAttribute('aria-hidden','true');
    burst.style.left = event.clientX + 'px';
    burst.style.top = event.clientY + 'px';
    document.body.append(burst);
    burst.textContent = '🐼';
    const drift = random(-24,24);
    burst.animate([
      {transform:'translate(-50%,-50%) scale(.35)',opacity:0},
      {transform:'translate(-50%,-120%) scale(1.18) rotate(-12deg)',opacity:1,offset:.22},
      {transform:'translate('+drift+'px,-320%) scale(.8) rotate(15deg)',opacity:0}
    ], {duration:850,easing:'ease-out',fill:'forwards'}).finished.then(() => burst.remove());
  });
})();

(() => {
  const stage = document.querySelector('#home');
  const layer = stage.querySelector('.atmosphere');
  const tide = layer.querySelector('g');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  for (let i = 0; i < 12; i++) {
    const line = document.createElementNS('http://www.w3.org/2000/svg','path');
    line.setAttribute('d', 'M0 ' + (36 + i*10) + ' C240 ' + (250 - i*7) +
      ' 390 ' + (15 + i*12) + ' 620 ' + (90 - i*6) + ' T930 60');
    tide.append(line);
  }
  for (let i = 0; i < 30; i++) {
    const dot = document.createElement('i');
    dot.style.left = Math.random()*62 + '%';
    dot.style.top = Math.random()*100 + '%';
    dot.style.animationDelay = -Math.random()*16 + 's';
    dot.style.animationDuration = 8 + Math.random()*9 + 's';
    layer.append(dot);
  }
  stage.addEventListener('pointermove', event => {
    if (reduced.matches || event.pointerType !== 'mouse') return;
    const box = stage.getBoundingClientRect();
    layer.style.setProperty('--x', event.clientX - box.left + 'px');
    layer.style.setProperty('--y', event.clientY - box.top + 'px');
  });
  new MutationObserver(() => {
    if (reduced.matches) return;
    stage.querySelector('.flourish path').animate(
      [{strokeDashoffset:1},{strokeDashoffset:0}], {duration:1050,easing:'ease-out'});
    stage.querySelector('.greeting').animate(
      [{opacity:.1,transform:'translateY(8px)'},{opacity:1,transform:'none'}], {duration:480});
  }).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
})();

(() => {
  const home = document.querySelector('#home');
  const scene = home.querySelector('.scene');
  const light = home.querySelector('.film-light');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  let frame;
  function offset(x, y) {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      scene.style.setProperty('--depth-x', x + 'px');
      scene.style.setProperty('--depth-y', y + '%');
    });
  }
  home.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse' || reduce.matches) return;
    const rect = home.getBoundingClientRect();
    offset((e.clientX/rect.width-.5)*18, ((e.clientY-rect.top)/rect.height-.5)*2.4);
  });
  home.addEventListener('pointerleave', () => offset(0,0));
  reduce.addEventListener('change', () => offset(0,0));

  new MutationObserver(() => {
    if (reduce.matches || home.hidden) return;
    light.getAnimations().forEach(animation => animation.cancel());
    light.animate([
      {opacity:0, transform:'translateX(-55%)'},
      {opacity:.42, offset:.38},
      {opacity:0, transform:'translateX(75%)'}
    ], {duration:1000,easing:'ease-in-out'});
  }).observe(document.documentElement, {attributes:true,attributeFilter:['data-theme']});

  const letters = {
    summer: ['清晨', '风刚好，天也很蓝。今天的第一句早安，留给你。'],
    sea: ['正午', '白鸥飞过去了。忙了半天，记得给自己留一顿好吃的午饭。'],
    sunset: ['黄昏', '这一分钟的海是橘子味的。谢谢你停下来，陪我看完这场日落。'],
    night: ['深夜', '雨落在窗外，烦恼也先放在窗外吧。晚安，明天见。']
  };
  const card = document.getElementById('pandaCard');
  let taps = 0, last = 0;
  document.querySelector('.brand').addEventListener('click', e => {
    if (home.hidden || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    const now = performance.now();
    taps = now-last < 1200 ? taps+1 : 1;
    last = now;
    if (!reduce.matches) e.currentTarget.querySelector('svg').animate([
      {transform:'rotate(0)'},{transform:'rotate(-15deg) scale(1.16)'},{transform:'rotate(0)'}
    ], {duration:340});
    if (taps < 3) {
      if (window.scrollY) window.scrollTo(0,0);
      return;
    }
    taps = 0;
    const [period, message] = letters[document.documentElement.dataset.theme];
    card.querySelector('small span').textContent = period;
    card.querySelector('p').textContent = message;
    card.showModal();
  });
  card.addEventListener('click', e => {
    if (e.target === card && !card.matches(':hover')) card.close();
  });
})();
