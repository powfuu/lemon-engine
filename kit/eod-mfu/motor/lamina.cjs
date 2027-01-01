const path = require('node:path')
const assert = require('node:assert/strict')
const sharp = require('sharp')
const {createCanvas}=require('@napi-rs/canvas')
const pen=createCanvas(1,1).getContext('2d')
const nn = n => String(n).padStart(2, '0')
const seconds = ms => (ms / 1000).toFixed(3).replace(/\.?0+$/, '').replace('.', ',') + ' s'
const escape = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const black='#321E27', plum='#825367', grey='#DED5D4', ink='#553844', body='#524952'
const serif='Cormorant Garamond', sans='Inter'
const palette=['#FAEBD4','#E2B7A0','#CC947A','#1D0304']
const text=(x,y,v,size,col=black,f=sans,weight=400,anchor='start',sp=0)=>`<text x="${x}" y="${y}" font-family="${f}" font-size="${size}" fill="${col}" font-weight="${weight}" text-anchor="${anchor}" letter-spacing="${sp}">${escape(v)}</text>`
const line=(x,y,a,b,col=grey,sw=2)=>`<path d="M${x} ${y} L${a} ${b}" stroke="${col}" stroke-width="${sw}"/>`
const rect=(x,y,w,h,fill,stroke='none')=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>`
const size=(x,y)=>x+' × '+y
function extent(s,px,f=sans,weight=400){
  pen.font=weight+' '+px+'px "'+f+'"'
  return pen.measureText(s).width
}
function noteText(note,L,R){
  const max=R-L-30, base=46, total=extent(note,base)
  if(total<=max*1.12)return text(L,2190,note,Math.min(base,Math.floor(base*max/total)),body,sans,420)
  const words=note.split(/\s+/)
  let split=1,score=Infinity,seen=0
  for(let j=1;j<words.length;j++){
    seen+=extent(words[j-1]+' ',base)
    const cost=Math.abs(seen-total*.5)+( /[.!?]$/.test(words[j-1])?0:total*.08 )
    if(cost<score){score=cost;split=j}
  }
  const lines=[words.slice(0,split).join(' '),words.slice(split).join(' ')]
  const font=Math.min(44,Math.floor(base*max/Math.max(...lines.map(s=>extent(s,base)))))
  return lines.map((s,i)=>text(L,2161+54*i,s,font,body,sans,420)).join('')
}
const keyFrames=(n,from,loop)=>{
  if(from>1 && from>=5)return [1,1+Math.round((from-1)*.33),1+Math.round((from-1)*.67),from,from+Math.round((n-from)*.48),n]
  return Array.from({length:6},(_,i)=>Math.min(n,1+Math.round(i*(loop?n/6:(n-1)/5))))
}
async function board(dir,m,info,boxes){
  const W=3340,H=2540,L=110,R=W-L,K=(R-L)/3, startY=363, rowH=861
  const {id, label, keys, description, loop, loopFrom=1} = info
  const samples=keys || keyFrames(m.fotogramas,loopFrom,loop)
  assert.equal(samples.length,6)
  const [col,row]=m.cuadricula,[w,h]=m.celda_px,[px,py]=m.pivote_px
  const rawBox=samples.map(i=>boxes[i-1])
  const x0=Math.min(px,...rawBox.map(b=>b.left)),x1=Math.max(px,...rawBox.map(b=>b.right))
  const y0=Math.min(...rawBox.map(b=>b.top)),y1=Math.max(py,...rawBox.map(b=>b.bottom))
  const ratio=Math.min((K-75)/(x1-x0),(rowH-150)/(y1-y0))
  const dw=Math.round(w*ratio),dh=Math.round(h*ratio)
  const leftOffset=Math.round((K-(x1+x0)*ratio)/2), topOffset=Math.round(rowH-40-y1*ratio)
  const time=seconds(m.duracion_ms)
  const duration=m.fotogramas+' fotogramas   ·   '+time
  const labelWidth=R-L-489-110-extent(duration,58)
  const labelSize=Math.min(105,Math.floor(105*labelWidth/extent(label,105,serif,700)))
  const onGround=py>=h*.88
  const loopNote=loopFrom>1?'Bucle desde F'+nn(loopFrom):loop?'Bucle completo':'Una reproducción'
  const speedLabel=m.fps?String(m.fps).replace('.',',')+' fps':'Tiempo variable'
  let v=rect(0,0,W,H,'white')+text(L,105,'ECHOES OF DAWN',43,plum,sans,700,'start',8)+text(R,105,'ANIMACIÓN  2D     /     '+nn(id),40,plum,sans,500,'end',3)
  v+=text(L-6,270,'MFU',173,black,serif,700)+line(L+427,158,L+427,264,plum,3)+text(L+489,254,label,labelSize,black,serif,700)+text(R,252,duration,58,ink,sans,400,'end')+line(L,322,R,322,ink,4)
  const layers=[]
  for(let k=0;k<6;k++){
    const i=samples[k]-1, f=m.archivos[i]
    const x=L+(k%3)*K, y=startY+Math.floor(k/3)*rowH
    if(k%3>0)v+=line(x,y-5,x,y+rowH-10)
    if(k===0)v+=line(L,y+rowH-5,R,y+rowH-5)
    v+=text(x+35,y+60,'F'+nn(f.numero),53,ink,sans,620)+text(x+K-34,y+60,seconds(f.inicio_ms),42,plum,sans,400,'end')
    const left=x+leftOffset, top=y+topOffset, xp=left+px*dw/w, yp=top+py*dh/h
    if(onGround)v+=line(x+29,yp,x+K-29,yp,'#C6B9BB',2.2)+line(xp,yp+4,xp,yp+17,plum,3)
    else v+=line(xp,y+rowH-34,xp,y+rowH-21,plum,3)
    const b=boxes[i], bx=Math.max(0,b.left-1),by=Math.max(0,b.top-1),bw=Math.min(w,b.right+1)-bx,bh=Math.min(h,b.bottom+1)-by
    const input=await sharp(path.join(dir,f.imagen)).extract({left:bx,top:by,width:bw,height:bh}).resize(Math.max(1,Math.round(bw*dw/w)),Math.max(1,Math.round(bh*dh/h)),{fit:'fill'}).png().toBuffer()
    layers.push({input, left:Math.round(left+bx*dw/w), top:Math.round(top+by*dh/h)})
  }
  v+=line(L,2104,R,2104,ink,3)
  const note=description || (loopFrom>1?'Reproduce desde F01 y vuelve a F'+nn(loopFrom)+' al terminar la secuencia.':'El archivo JSON indica el momento de inicio y la duración de cada fotograma.')
  v+=noteText(note,L,R)
  v+=line(L,2244,R,2244,grey,2)
  v+=text(L,2333,size(col,row)+' celdas',44,ink,sans,550)+text(L+428,2333,size(w,h)+' px',44,body)+text(L+962,2333,'Pivote ('+px+', '+py+')',44,body)
  v+=text(L+1860,2333,speedLabel,44,body)+text(R,2333,loopNote,44,ink,sans,500,'end')
  v+=line(L,2394,R,2394)
  v+=text(L,2480,(m.celdas_libres_al_final?'Por filas, de izquierda a derecha, hasta F'+nn(m.fotogramas)+'.':'Lectura por filas, de izquierda a derecha.'),40,body)
  palette.forEach((v0,i)=>{const x=R-(4-i)*343+7;v+=rect(x,2441,59,52,v0,i===0?'#CCBEB4':'none')+text(x+80,2481,v0,39,body)})
  const svg=Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${v}</svg>`)
  await sharp(svg).composite(layers).webp({lossless:true,effort:2}).toFile(path.join(dir,m.referencia))
}
module.exports={board,keyFrames}
