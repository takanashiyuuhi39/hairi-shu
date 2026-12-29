const preferenceKey = 'hairi_appearance';

export function resolveAppearance(choice, dark) {
  return choice === 'dark' || choice === 'light' ? choice : dark ? 'dark' : 'light';
}

export function savedPage(value) {
  return ['home','profile','trainer','review','guide'].includes(value) ? value : 'home';
}

async function cacheSummary() {
  try {
    if (!('serviceWorker' in navigator && 'caches' in window)) return '此环境不支持离线缓存';
    const ready = navigator.serviceWorker.controller && await caches.has('mjai-shell-v32');
    const entries = ready ? await (await caches.open('mjai-shell-v32')).keys() : [];
    let summary = entries.length ? `已缓存 ${entries.length} 项应用资源` : '本版本缓存尚未就绪';
    const estimate = await navigator.storage?.estimate?.().catch(() => null);
    if (Number.isFinite(estimate?.usage)) summary += ` · 本站占用约 ${(estimate.usage / 1048576).toFixed(1)} MB`;
    return summary;
  } catch { return '当前无法读取缓存状态'; }
}

function bindTabTitle() {
  const away = '摸牌中… |_・)';
  const back = '立直一发！(・ω・)ノ';
  let original = document.title;
  let timer;
  document.addEventListener('visibilitychange', () => {
    clearTimeout(timer);
    if (![away, back].includes(document.title)) original = document.title;
    document.title = document.hidden ? away : back;
    if (!document.hidden) timer = setTimeout(() => {
      if (document.title === back) document.title = original;
    }, 2000);
  });
}

export function initShell(navigate, snapshot, loadPlayer, openPlayer) {
  bindTabTitle();
  const drawer = document.getElementById('sideDrawer');
  const settings = document.getElementById('settingsDialog');
  const system = matchMedia('(prefers-color-scheme: dark)');
  let choice = 'system';
  try { choice = localStorage.getItem(preferenceKey) || 'system'; } catch {}
  function apply() {
    const appearance = resolveAppearance(choice, system.matches);
    document.documentElement.dataset.appearance = appearance;
    for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
      meta.content = appearance === 'dark' ? '#0D1729' : '#F3F7FC';
    }
  }
  apply();
  system.addEventListener('change', apply);
  for (const input of settings.querySelectorAll('input')) {
    input.checked = input.value === choice;
    input.onchange = () => {
      choice = input.value;
      try { localStorage.setItem(preferenceKey, choice); } catch {}
      apply();
    };
  }
  function refreshDrawer(load = false) {
    if (!drawer.open) return;
    const {profile, pending, error} = snapshot();
    const player = drawer.querySelector('#drawerPlayer');
    player.querySelector('strong').textContent = profile?.nickname ||
      (pending ? '正在读取档案…' : error || profile ? '查看战绩 →' : '绑定雀魂档案 →');
    player.querySelector('small').textContent = profile?.level?.label || 'HAIRI / PLAYER';
    if (load && pending) loadPlayer();
  }
  document.getElementById('menuBtn').onclick = () => {
    drawer.showModal();
    refreshDrawer(true);
  };
  for (const panel of [drawer, settings]) {
    panel.querySelector('[data-dismiss]').onclick = () => panel.close();
    panel.onclick = event => {
      const rect = panel.getBoundingClientRect();
      if (event.target === panel && (event.clientX < rect.left || event.clientX > rect.right ||
          event.clientY < rect.top || event.clientY > rect.bottom)) panel.close();
    };
  }
  for (const button of drawer.querySelectorAll('[data-route]')) {
    button.onclick = async () => {
      drawer.close();
      const route = button.dataset.route;
      if (route === 'player') return openPlayer();
      if (route !== 'settings') return navigate(route);
      settings.showModal();
      const message = document.getElementById('cacheStatus');
      message.textContent = '正在检查缓存…';
      message.textContent = await cacheSummary();
    };
  }
  return refreshDrawer;
}
