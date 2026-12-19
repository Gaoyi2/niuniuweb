(() => {
  const pet = document.querySelector('#companion');
  const actor = pet.querySelector('.pet-actor');
  const art = actor.firstElementChild;
  const menu = pet.querySelector('.pet-menu');
  const bubble = pet.querySelector('.pet-line');
  const panel = document.querySelector('#petPanel');
  const names = {A:'海岛邦', B:'御姐邦', C:'熊猫邦', D:'邦邦两拳'};
  const scenes = {summer:'A', sea:'D', sunset:'B', night:'C'};
  const poses = ['待机','开心','生气','害羞','睡觉','拎起'];
  const lines = {
    A:['','一起去吹风！','头发都乱啦','别看啦～','晚安呀','带我去哪？'],
    B:['','来得正好','嗯？再戳一下试试','就这一次哦','让我歇一会儿','慢点，鞋要掉了'],
    C:['','抱抱！','哼，没竹子了','脸红了…','呼噜呼噜','熊猫起飞！'],
    D:['','哈哈哈哈哈','邦邦给你两拳！','才没有害羞','下把叫我','救命！我没买甲！']
  };
  const url = key => 'url("/stars/bangbang/assets/pet-' + key + '.webp")';
  const key = 'bangbang.pet.v1';
  let mode = 'auto', mini = false, timer, drag, taps = 0, lastTap = 0;
  try {
    const prefs = JSON.parse(localStorage.getItem(key));
    if (prefs && Object.hasOwn(names,prefs.mode)) mode = prefs.mode;
    mini = prefs?.mini === true;
  } catch {}
  function save() {
    try { localStorage.setItem(key, JSON.stringify({mode,mini})); } catch {}
  }
  const selected = () => mode === 'auto' ? scenes[document.documentElement.dataset.theme] : mode;
  function show(pose = 0, who = selected()) {
    clearTimeout(timer);
    pet.classList.toggle('mini',mini);
    pet.dataset.pose = pose;
    pet.dataset.role = who;
    art.style.backgroundImage = url(who);
    art.style.backgroundPosition = (pose % 3)*50 + '% ' + Math.floor(pose/3)*100 + '%';
    menu.textContent = mini ? '🐼' : names[who] + ' ⌄';
    menu.setAttribute('aria-label',mini ? '展开桌宠' : names[who] + '，切换桌宠与动作');
    bubble.textContent = lines[who][pose];
    fitBubble();
    actor.setAttribute('aria-label',names[who] + ' · ' + poses[pose] + '，点击互动或拖动');
    if (mini || drag || pose === 4) return;
    timer = setTimeout(() => pose ? show() : show(4,mode === 'auto' ? 'C' : selected()), pose ? 3300 : 60000);
  }

  function addButton(parent, text) {
    const btn = document.createElement('button');
    btn.textContent = text;
    panel.querySelector(parent).append(btn);
    return btn;
  }
  const panelSamples = [];
  for (const [id,name] of Object.entries(names)) {
    const b = addButton('.pet-list',name);
    b.dataset.mode = id;
    const sample = document.createElement('span');
    sample.dataset.petKey = id;
    panelSamples.push(sample);
    b.prepend(sample);
  }
  let panelLoaded = false;
  function loadPanelSamples() {
    if (panelLoaded) return;
    panelLoaded = true;
    panelSamples.forEach(s => { s.style.backgroundImage = url(s.dataset.petKey); });
  }
  function updateChoices() {
    panel.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-pressed',b.dataset.mode === mode));
  }
  panel.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => {
    mode = b.dataset.mode;
    updateChoices();
    taps = 0;
    save();
    show(1);
  });
  poses.forEach((pose,i) => {
    addButton('.pet-poses',pose).onclick = () => { panel.close(); show(i); };
  });
  menu.onclick = () => {
    if (mini) { mini = false; save(); show(1); clampPosition(); return; }
    loadPanelSamples();
    updateChoices();
    panel.showModal();
  };
  panel.querySelector('#petMin').onclick = () => {
    mini = true; save(); panel.close(); show(); reset();
  };
  panel.querySelector('#petReset').onclick = () => { reset(); panel.close(); show(); };
  function reset() { pet.style.removeProperty('left'); pet.style.removeProperty('top'); }
  function fitBubble() {
    if (!bubble.textContent || mini) return;
    const half = bubble.offsetWidth/2 + 4;
    bubble.style.left = Math.max(half-pet.offsetLeft,Math.min(pet.offsetWidth/2,innerWidth-half-pet.offsetLeft))+"px";
  }
  function position(x,y) {
    pet.style.left = Math.max(0,Math.min(innerWidth-pet.offsetWidth,x))+'px';
    pet.style.top = Math.max(40,Math.min(innerHeight-pet.offsetHeight-6,y))+'px';
    fitBubble();
  }
  function clampPosition() {
    if (pet.style.left) position(pet.offsetLeft,pet.offsetTop);
    else fitBubble();
  }
  window.addEventListener('resize',clampPosition);
  actor.onpointerdown = e => {
    if (e.button !== 0 || drag) return;
    actor.setPointerCapture(e.pointerId);
    clearTimeout(timer);
    drag = {id:e.pointerId,x:e.clientX,y:e.clientY,left:pet.offsetLeft,top:pet.offsetTop};
  };
  actor.onpointermove = e => {
    if (drag?.id !== e.pointerId) return;
    const dx=e.clientX-drag.x, dy=e.clientY-drag.y;
    if (!drag.moved && Math.hypot(dx,dy)<6) return;
    if (!drag.moved) { drag.moved=true; show(5); }
    position(drag.left+dx,drag.top+dy);
  };
  function tap(head) {
    const now = performance.now();
    taps = now-lastTap<950 ? taps+1 : 1;
    lastTap = now;
    if (taps===3) { taps=0; show(2,'D'); }
    else if (taps===2) show(3,mode==='auto'?'A':selected());
    else show(head?3:1);
  }
  actor.onpointerup = e => {
    if (drag?.id !== e.pointerId) return;
    const moved = drag.moved;
    drag = null;
    if (moved) { taps=0; show(1); }
    else tap(e.clientY < actor.getBoundingClientRect().top+actor.offsetHeight*.35);
  };
  actor.onlostpointercapture = () => { if (drag) { drag=null; show(); } };
  actor.onclick = e => { if (!e.detail) tap(false); };
  new MutationObserver(() => {
    if (mode==='auto' && !drag) show();
  }).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
  show();
})();

