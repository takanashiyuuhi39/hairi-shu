import qrcode from './vendor/qrcode.min.js';

const palettes = {
  blue:['#faf8f2','#1f2a44','#2c52a3','#d4af57','#e2ebfa'],
  lime:['#f7ffdf','#163d36','#277448','#a8e64a','#e8f8b8'],
  pop:['#ffd166','#111827','#7b2cbf','#e63946','#fff6d9'],
};
const qr = qrcode(0,'M');
qr.addData('https://hairi.yuuhi39.me');
qr.make();

// Original tile faces. Only the internal tile pool supplies SVG content.
export async function tileImage(tile) {
  let face = '';
  if (tile.endsWith('筒')) {
    const count = '一二三四五六七八九'.indexOf(tile[0])+1;
    const xs = count === 9 ? [-82,0,82] : [-68,68];
    const dots = count <= 3 ? Array.from({length:count},(_,i) => [(i-(count-1)/2)*48,(i-(count-1)/2)*104])
      : [-108,0,108].flatMap(y => count === 5 && !y ? [[0,0]] : xs.map(x => [x,y]));
    dots.forEach(([x,y],i) => {
      const color = ['#166e67','#c42740','#203b70'][i%3];
      face += `<g transform="translate(${x} ${y}) scale(${count === 1 ? 2.55 : count === 9 ? .86 : 1})" fill="${color}">
        <circle r="42"/><circle r="32" stroke="white" stroke-width="4"/>
        ${Array.from({length:8},(_,j) => `<circle transform="rotate(${45*j})" cy="-22" r="4" fill="white"/>`).join('')}
        <circle r="11" fill="white"/><circle r="7"/></g>`;
    });
  } else {
    face = [...tile].map((ch,i) => `<text x="0" y="${tile.length===1 ? 85 : i*163-24}" text-anchor="middle"
      font-family="KaiTi,STKaiti,Microsoft YaHei,sans-serif" font-size="${tile.length===1 ? 251 : 162}" font-weight="bold"
      fill="${ch==='發' ? '#13845e' : '中萬'.includes(ch) ? '#ce2440' : '#142c4d'}">${ch}</text>`).join('');
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1040" viewBox="0 0 400 520">
    <defs><linearGradient id="side"><stop stop-color="#105755"/><stop offset=".8" stop-color="#28b39b"/><stop offset="1" stop-color="#126658"/></linearGradient>
    <linearGradient id="face" x2=".7" y2="1"><stop stop-color="white"/><stop offset="1" stop-color="#fff6dc"/></linearGradient></defs>
    <rect x="48" y="64" width="343" height="446" rx="53" fill="url(#side)" stroke="#163e4a" stroke-width="6"/>
    <rect x="25" y="32" width="350" height="453" rx="56" fill="#ddc799" stroke="#af976a" stroke-width="4"/>
    <rect x="9" y="9" width="344" height="444" rx="53" fill="url(#face)" stroke="#decfaa" stroke-width="6"/>
    <rect x="19" y="19" width="324" height="424" rx="46" fill="none" stroke="white" stroke-width="9"/>
    <g transform="translate(181 229)">${face}</g></svg>`;
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
  await img.decode();
  return img;
}

export function draw(canvas, card, theme, image, crop, showQR) {
  const c = canvas.getContext('2d');
  const [paper,ink,main,accent,tint] = palettes[theme];
  const pop = theme==='pop', lime = theme==='lime', blue = theme==='blue';
  const white = '#fff';
  c.save();
  c.lineJoin = 'round';
  c.miterLimit = 2;
  c.textBaseline = 'middle';
  function paint(fill,stroke,w) {
    if (fill) { c.fillStyle=fill; c.fill(); }
    if (stroke) { c.strokeStyle=stroke; c.lineWidth=w; c.stroke(); }
  }
  function box(x,y,w,h,r,...style) {
    c.beginPath(); c.roundRect(x,y,w,h,r); paint(...style);
  }
  function circle(x,y,r,...style) {
    c.beginPath(); c.arc(x,y,r,0,2*Math.PI); paint(...style);
  }
  function poly(points,...style) {
    c.beginPath();
    for (const [x,y] of points) c.lineTo(x,y);
    c.closePath(); paint(...style);
  }
  function star(x,y,r,color) {
    poly(Array.from({length:8},(_,i) => {
      const a=i*Math.PI/4, d=i%2 ? r*.3 : r;
      return [x+Math.cos(a)*d,y+Math.sin(a)*d];
    }),color);
  }
  function tilt(x,y,a,fn) {
    c.save(); c.translate(x,y); c.rotate(a); fn(); c.restore();
  }
  function text(value,x,y,size,color,width,align='left',outline=0,font='Arial',minSize=size) {
    let s=String(value);
    const family = `${font}, "Microsoft YaHei", "PingFang SC", sans-serif`;
    c.font=`bold ${size}px ${family}`;
    c.textAlign=align;
    const measured = c.measureText(s).width;
    if (measured > width && minSize < size) {
      const fitted = Math.max(minSize,Math.floor(size*width/measured));
      c.font=`bold ${fitted}px ${family}`;
    }
    if (c.measureText(s).width > width) {
      const chars = Array.from(s);
      while (chars.length && c.measureText(chars.join('')+'…').width > width) chars.pop();
      s=chars.join('')+'…';
    }
    if (outline) {
      c.lineWidth=outline; c.strokeStyle=white; c.strokeText(s,x,y);
    }
    c.fillStyle=color; c.fillText(s,x,y);
  }
  box(0,0,1080,1440,0,paper);
  if (blue) {
    for (let r=500;r<1000;r+=13) circle(1110,10,r,null,'#5b86d624',3);
    text('HAIRI',42,354,330,'#2c52a30c',1000,'left',0,'Georgia');
    box(24,24,1032,1392,0,null,accent,3);
    box(36,36,1008,1368,0,null,accent,1);
    for (const x of [36,1044]) for (const y of [36,1404]) star(x,y,25,accent);
  } else {
    for (let y=30;y<1440;y+=pop?24:76) for(let x=30;x<1080;x+=pop?24:76) {
      if (pop) circle(x,y,4,'#e6394638');
      else star(x+(y%152===30?0:38),y,13,'#c5ef7f85');
    }
    box(17,17,1046,1406,lime?52:0,null,pop?ink:accent,pop?25:18);
    box(38,38,1004,1364,lime?37:0,null,pop?ink:main,4);
  }
  poly([[52,62],[530,62],[498,100],[530,138],[52,138]],main);
  text(card.source,83,100,35,white,401);
  text(card.date,1000,102,36,ink,416,'right');
  const cx=694, cy=544;
  if (pop) {
    poly(Array.from({length:40},(_,i) => {
      const a=i*Math.PI/20,r=i%2?226:286;
      return [cx+Math.cos(a)*r,cy+Math.sin(a)*r];
    }),accent,ink,7);
  } else {
    circle(cx,cy,259,blue?tint:accent,white,14);
    circle(cx,cy,281,null,blue?accent:main,3);
    for(let i=0;i<24;i++) tilt(cx,cy,i*Math.PI/12,()=>star(0,281,i%3?6:17,blue?accent:main));
  }
  tilt(cx,cy,-.135,()=>{
    c.shadowColor='#17244045'; c.shadowBlur=24; c.shadowOffsetY=18;
    if (crop) {
      circle(0,0,225,white);
      c.shadowColor='transparent';
      circle(0,0,213,tint); c.clip();
      const scale=426/Math.min(image.width,image.height)*crop.zoom;
      const w=image.width*scale,h=image.height*scale;
      c.rotate(.135);
      c.drawImage(image,-w/2+(w-426)*crop.x/2,-h/2+(h-426)*crop.y/2,w,h);
    } else c.drawImage(image,-158,-205,316,411);
  });
  for (const [x,y,r] of [[470,392,35],[876,728,40],[930,430,23],[520,740,17]]) {
    star(x,y,r+6,white); star(x,y,r,pop?main:blue?accent:'#79bd1f');
  }
  // Leave room below the date at the raised end of a long poster title.
  const longTitle = Array.from(card.title).length > 6;
  const titleSize = longTitle ? 96 : 122;
  tilt(78,236,pop ? (longTitle ? -.034 : -.06) : 0,()=>{
    if (!blue) text(card.title,5,11,titleSize,ink,912,'left',19,'Arial',78);
    text(card.title,0,0,titleSize,pop?accent:main,912,'left',blue?8:14,'Arial',78);
  });
  const grade=card.grade || 'Σ';
  text(card.fortune?'LUCK  /  雀运':card.rank?`RANK / 第${card.rank}位`:'STATS',86,393,34,ink,344);
  const doubleGrade = grade.length === 2;
  tilt(doubleGrade ? 232 : 248,548,pop?-.09:0,()=>{
    const size=doubleGrade ? 184 : 285;
    text(grade,6,14,size,blue?accent:ink,393,'center',20,blue?'Georgia':'Arial');
    text(grade,0,0,size,main,393,'center',12,blue?'Georgia':'Arial');
  });
  card.tags.forEach((tag,i)=>tilt(88+i*144,709+i*76,i?.06:-.06,()=>{
    box(0,-32,224,64,32,i?main:ink,white,5);
    text(tag,112,0,32,white,203,'center');
  }));
  const motto = Array.from(card.sideNote);
  motto.forEach((ch,i)=>text(ch,1004,532+(i-(motto.length-1)/2)*45,28,ink,36,'center'));
  box(66,845,948,389,30,pop?ink:white);
  if(lime) {
    c.setLineDash([14,10]); box(76,855,928,369,24,null,main,3); c.setLineDash([]);
  }
  text(card.nick || (card.fortune?'今日雀运':'雀士战报'),105,900,43,pop?white:ink,595);
  text('HAIRI  /  '+(card.fortune?'LUCK':'LOG'),970,900,29,pop?paper:main,260,'right');
  card.fields.forEach(([label,val],i)=>{
    const x=103+i%2*445,y=947+Math.floor(i/2)*83;
    box(x,y,425,68,34,tint);
    box(x,y,161,68,34,main);
    text(label,x+81,y+34,31,white,145,'center');
    text(val,x+291,y+34,34,ink,242,'center');
  });
  if (pop) poly([[94,1133],[980,1112],[958,1200],[254,1200],[220,1223],[216,1200],[110,1200]],white);
  text(card.quote,540,1163,39,ink,825,'center',0,'Arial',28);
  tilt(143,1318,-.26,()=>{
    circle(0,0,65,paper,main,5); circle(0,0,54,null,main,2);
    text('牌理',0,-11,37,main,94,'center');
    text('SHU',0,26,22,main,80,'center');
  });
  box(239,1262,374,62,0,white);
  for(let x=248,i=0;x<595;i++) {
    const w=[3,6,2,4,8,3,4][i%7];
    box(x,1266,w,54,0,'#000'); x+=w+3+i%4;
  }
  text('hairi.yuuhi39.me',245,1358,36,ink,410);
  text('HAIRI SHU',850,1299,29,main,220,'right');
  text(card.fortune?'仅供娱乐':'牌理集',850,1346,29,ink,215,'right');
  if(showQR) {
    const n=qr.getModuleCount();
    box(875,1252,(n+8)*4,(n+8)*4,0,white);
    for(let y=0;y<n;y++) for(let x=0;x<n;x++) if(qr.isDark(y,x)) box(891+x*4,1268+y*4,4,4,0,'#000');
  } else star(947,1317,46,blue?accent:main);
  c.restore();
}
