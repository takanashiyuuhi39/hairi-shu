import { fortune, example, reviewCard, profileCard, copyLimits, withCopy } from './hairi_card_data.js';
import { draw, tileImage } from './hairi_card_render.js';

export function openCard({row, profile, scope} = {}, wait) {
  if (document.querySelector('.hc-dialog')) return wait?.stop();
  const report = row ? reviewCard(row) : profile ? profileCard(profile, scope) : example();
  const dialog = document.createElement('dialog');
  dialog.className = 'hc-dialog';
  dialog.setAttribute('aria-label','雀士出卡机');
  dialog.innerHTML = `
    <header><strong>雀士出卡机 · Hairi Card</strong><button class="text" data-close>关闭</button></header>
    <div class="hc-body">
      <img class="hc-preview" alt="战报卡预览，可长按保存" width="1080" height="1440">
      <div class="hc-controls">
        <div class="hc-group"><button data-mode="luck">今日雀运卡</button>
          <button data-mode="report">${row || profile ? '牌局战报卡' : '战报示例'}</button></div>
        <div class="hc-group"><button data-theme="blue">星穹蓝金</button>
          <button data-theme="lime">柠绿星辰</button><button data-theme="pop">波普暴击</button></div>
        <input type="text" maxlength="32" aria-label="卡片昵称（选填）" placeholder="输入卡片昵称" autocomplete="off">
        <div class="hc-row"><button class="text" data-upload>换上我的头像</button>
          <label><input type="checkbox">显示迷你二维码</label></div>
        <input type="file" accept="image/jpeg,image/png,image/webp" hidden>
        <div class="hc-crop" hidden>
          <label>缩放<input type="range" name="zoom" min="1" max="4" step=".01" value="1"></label>
          <label>水平<input type="range" name="x" min="-1" max="1" step=".01" value="0"></label>
          <label>垂直<input type="range" name="y" min="-1" max="1" step=".01" value="0"></label>
          <button class="text" data-reset>恢复默认牌面</button>
        </div>
        <details class="hc-copy">
          <summary>自定义文案</summary>
          <button type="button" class="text" data-copy-reset>恢复默认</button>
          <label>主标题<input type="text" data-copy="title" autocomplete="off"></label>
          <label>吐槽 / 签文<input type="text" data-copy="quote" autocomplete="off"></label>
          <label>竖排短句<input type="text" data-copy="sideNote" autocomplete="off"></label>
          <small>留空使用默认文案。切换卡型会清空自定义文案。</small>
        </details>
        <small>头像和文案仅在本机处理。图片可长按保存。</small>
      </div>
    </div>
    <footer>
      <div role="status" aria-live="polite"></div>
      <button class="primary" data-download>下载 PNG</button><button class="secondary" data-share>分享</button>
    </footer>`;
  document.body.append(dialog);
  const $ = sel => dialog.querySelector(sel);
  const nick = $('input[type=text]'), file = $('input[type=file]'), qr = $('input[type=checkbox]');
  const preview = $('img'), status = $('[role=status]'), sliders = [...dialog.querySelectorAll('[type=range]')];
  const save = $('[data-download]'), share = $('[data-share]');
  const inputs = [...dialog.querySelectorAll('[data-copy]')];
  for (const input of inputs) {
    input.maxLength = copyLimits[input.dataset.copy];
    input.oninput = refresh;
  }
  function resetCopy() {
    for (const input of inputs) input.value = '';
    refresh();
  }
  $('[data-copy-reset]').onclick = resetCopy;
  const canvas = document.createElement('canvas');
  canvas.width = 1080; canvas.height = 1440;
  const tiles = new Map();
  let luck = !row && !profile, manual, avatar, url, png, revision=0, upload=0;
  let toastTimer;
  function notify(message) {
    clearTimeout(toastTimer);
    status.textContent = message;
    if (message) toastTimer = setTimeout(() => { status.textContent = ''; }, 6000);
  }
  nick.value = report.nick;
  function refresh() {
    const id = ++revision;
    save.disabled = share.disabled = true;
    requestAnimationFrame(async () => {
      if (id !== revision) return;
      try {
        const name = nick.value.trim();
        const base = luck ? fortune(name) : {...report,nick:name};
        const edits = {};
        for (const input of inputs) {
          const key = input.dataset.copy;
          input.placeholder = base[key];
          edits[key] = input.value;
        }
        const card = withCopy(base, edits);
        const theme = manual || card.theme;
        for (const b of dialog.querySelectorAll('[data-mode],[data-theme]')) {
          b.setAttribute('aria-pressed', String(b.dataset.theme === theme || b.dataset.mode === (luck?'luck':'report')));
        }
        if (!avatar && !tiles.has(card.tile)) tiles.set(card.tile,tileImage(card.tile));
        const image = avatar || await tiles.get(card.tile);
        if (id !== revision) return;
        const crop = avatar && Object.fromEntries(sliders.map(s=>[s.name,s.valueAsNumber]));
        draw(canvas,card,theme,image,crop,qr.checked);
        const blob = await new Promise(resolve => canvas.toBlob(resolve,'image/png'));
        if (id !== revision) return;
        if (!blob) throw new Error();
        png = new File([blob], 'Hairi-'+(luck?'Luck':'Report')+'.png',{type:'image/png'});
        if (url) URL.revokeObjectURL(url);
        url = URL.createObjectURL(png);
        preview.src = url;
        await preview.decode();
        if (id !== revision) return;
        wait?.stop();
        wait = null;
        preview.alt = [card.source,card.title,card.rank && `第${card.rank}位`,card.grade,
          ...card.fields.flat(),card.quote,card.sideNote].filter(v=>v!=null).join(' ');
        save.disabled = share.disabled = false;
      } catch {
        if (id !== revision) return;
        wait?.stop();
        notify('生成失败，请重新打开出卡机。');
      }
    });
  }
  for (const b of dialog.querySelectorAll('[data-mode]')) b.onclick=()=>{
    const next = b.dataset.mode==='luck';
    if (next === luck) return;
    luck=next; manual=null; resetCopy();
  };
  for (const b of dialog.querySelectorAll('[data-theme]')) b.onclick=()=>{ manual=b.dataset.theme; refresh(); };
  for (const control of [nick,qr,...sliders]) control.oninput=refresh;
  function setAvatar(img) {
    avatar=img;
    $('.hc-crop').hidden=!img;
    for (const s of sliders) s.value=s.defaultValue;
    notify('');
    refresh();
  }
  $('[data-upload]').onclick=()=>file.click();
  $('[data-reset]').onclick=()=>{ upload++; setAvatar(null); };
  file.onchange=async ()=>{
    const selected=file.files[0];
    file.value='';
    if (!selected) return;
    const id=++upload;
    const local=URL.createObjectURL(selected);
    try {
      if (!['image/jpeg','image/png','image/webp'].includes(selected.type)) throw new Error();
      const img=new Image();
      img.src=local;
      await img.decode();
      if (id===upload) setAvatar(img);
    } catch {
      if (id===upload) notify('无法读取，请选择 JPG、PNG 或 WebP 图片。');
    } finally { URL.revokeObjectURL(local); }
  };
  save.onclick=()=>{
    const a=document.createElement('a');
    a.href=url; a.download=png.name; a.click();
  };
  share.onclick=async ()=>{
    try {
      if (navigator.canShare?.({files:[png]})) {
        await navigator.share({files:[png]});
        return;
      }
    } catch (e) { if (e.name==='AbortError') return; }
    if (dialog.open) notify('此设备无法直接分享。请长按上方卡片保存，或点击「下载 PNG」。');
  };
  $('[data-close]').onclick=()=>dialog.close();
  dialog.onclose=()=>{
    revision++; upload++;
    clearTimeout(toastTimer);
    wait?.stop();
    if (url) URL.revokeObjectURL(url);
    dialog.remove();
  };
  dialog.showModal();
  wait?.moveTo(dialog);
  refresh();
}
