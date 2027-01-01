const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {execFileSync}=require('node:child_process')
const {createCanvas}=require('@napi-rs/canvas'),sharp=require('sharp')
const {min,max,sin,cos,PI,round}=Math
const n2=i=>String(i).padStart(2,'0')
const W=1280,H=1440,stageY=1260,S=1.5
const {lista,seleccionar,dibujar}=require('./animar.cjs')
const ss=t=>(t=min(1,max(0,t)),t*t*(3-2*t))

const gold='#dfb797',ivory='#fff0dc'
const paint=(g,x,y,s,font,col,align='left')=>{g.fillStyle=col;g.font=font;g.textAlign=align;g.fillText(s,x,y)}
const line=(g,x,y,x2,y2,f,w=1)=>{g.beginPath();g.moveTo(x,y);g.lineTo(x2,y2);g.strokeStyle=f;g.lineWidth=w;g.stroke()}

function backdrop(){
 const b=createCanvas(W*S,H*S),q=b.getContext('2d')
 q.scale(S,S)
 const bg=q.createRadialGradient(644,587,24,681,553,1100)
 bg.addColorStop(0,'#44404b');bg.addColorStop(.38,'#353441');bg.addColorStop(.78,'#222431');bg.addColorStop(1,'#161925')
 q.fillStyle=bg;q.fillRect(0,0,W,H)


 const br=q.createLinearGradient(0,stageY+12,0,H);br.addColorStop(0,'#0e111e00');br.addColorStop(1,'#0e111e86')
 q.fillStyle=br;q.fillRect(0,stageY+12,W,H-stageY-12)
 return b
}
function ellipse(g,x,y,w,h,alpha){
 g.save();g.translate(x,y);g.scale(w,h)
 const d=g.createRadialGradient(0,0,0,0,0,1)
 d.addColorStop(0,'rgba(9,8,15,'+alpha+')');d.addColorStop(.48,'rgba(9,8,15,'+alpha*.52+')');d.addColorStop(1,'rgba(9,8,15,0)')
 g.fillStyle=d;g.fillRect(-1,-1,2,2);g.restore()
}
function floor(g,x,y,seat,height,sc){
 if(y>H+214)return
 g.save()
 g.globalAlpha=1-ss((y-stageY-32)/167)
 const f=g.createLinearGradient(0,y-210,0,y+52)
 f.addColorStop(0,'#48414900');f.addColorStop(.88,'#624D5353');f.addColorStop(1,'#45383f00')
 g.fillStyle=f;g.fillRect(0,y-213,W,285)
 const l=g.createLinearGradient(42,0,1238,0)
 l.addColorStop(0,'#ddc6ae00');l.addColorStop(.5,'#ddc6ae66');l.addColorStop(1,'#ddc6ae00')
 line(g,40,y,1240,y,l,1.3)
 const cx=x+17-193*seat,rad=(240+255*seat+100*height)*sc/.68
 ellipse(g,cx,y,rad,15,.61-.4*height)
 ellipse(g,cx,y+2,rad*1.55,33,.26-.14*height)
 g.restore()
}

const fade=(g)=>{
 const a=g.createLinearGradient(0,0,0,H)
 a.addColorStop(0,'rgba(30,31,45,.90)');a.addColorStop(.145,'rgba(30,31,45,0)')
 a.addColorStop(.84,'rgba(25,26,40,0)');a.addColorStop(.94,'rgba(25,26,40,.92)');a.addColorStop(1,'rgba(25,26,40,.99)')
 g.fillStyle=a;g.fillRect(0,0,W,H)
}
function shelf(g,x,y,w,a=1){
 g.save();g.translate(x-w/2,y);g.globalAlpha*=a
 const h=g.createLinearGradient(0,0,0,64)
 h.addColorStop(0,'#59515f');h.addColorStop(1,'#302f40')
 g.fillStyle=h;g.fillRect(0,0,w,48)
 for(let [dy,sz,color] of [[0,3,'#bd9680'],[5,2,'#81747a'],[29,4,'#282835'],[34,3,'#60596a'],[41,7,'#29283a']]){
  g.fillStyle=color;g.fillRect(0,dy,w,sz)
 }
 for(let r=1;r<9;r++){
  g.save();g.translate(w*r/9,16.5);g.rotate(PI/4);g.fillStyle='#242737';g.fillRect(-6,-6,12,12);g.fillStyle='#b18b78';g.fillRect(-4,-4,8,8);g.restore()
 }
 g.restore()
}
const fondo=backdrop()
function plano(item,i){
 const [a,b]=item.clave.split('-').map(Number)
 const t=i/Math.max(1,item.n-1)
 if(a===1){
  const x=[0,624,641,633,505+172*ss(t),604+76*ss(t*1.35),639,554+135*ss((t-.12)/.77),616+113*ss((t-.09)/.65),624+187*ss((i-3)/18),624+187*ss((21-i)/17),620][b]
  return [x,stageY,b===7?.447:b===11?.353:b===8?.615:.665]
 }
 if(a===2){
  if(b===5)return [575,stageY-982*.432,.432]
  if(b===6||b===7)return [640,679,.535]
  if(b===8)return [640,690,.632]
  return [b===2?578:b===4?692:617,stageY,.68]
 }
 return [item.x??640,item.suelo??stageY,item.zoom??.65]
}
async function fotograma(g,item,i,lento=false,etiqueta=item){
 const [x,y,z]=plano(item,i)
 const [lote,id]=etiqueta.clave.split('-')
 const sec=lista.filter(m=>m.clave.startsWith(lote+'-'))
 const j=sec.indexOf(etiqueta)
 const t=i/Math.max(1,item.n-1)
 g.save()
 g.drawImage(fondo,0,0,W,H)
 g.lineCap=g.lineJoin='round'
 if(item.clave==='02-05'){
  shelf(g,640,y,876,1-.6*ss((t-.25)/.17)*ss((.89-t)/.18))
  shelf(g,640,stageY,1180)
 }else if(y===stageY){
  const sentada=item.clave==='01-09'?ss(i/22):item.clave==='01-10'?ss((23-i)/22):0
  floor(g,x,y,sentada,0,z)
 }
 g.save()
 g.translate(x,y)
 g.scale(z,z)
 await dibujar(g,item,i,true)
 g.restore()
 if(y<800)fade(g)
 paint(g,60,67,'E C H O E S   O F   D A W N','700 21px Inter, Arial, sans-serif',gold)
 paint(g,57,134,'MFU','700 63px "Cormorant Garamond", Georgia, serif',ivory)
 paint(g,W-62,69,id+'  /  '+n2(sec.length),'400 26px Inter, Arial, sans-serif',ivory,'right')
 if(lento)paint(g,W-62,118,'Cámara lenta   × 0,5','400 26px Inter, Arial, sans-serif',gold,'right')
 const size=Math.min(68,Math.floor(1530/etiqueta.nombre.length))
 paint(g,59,H-67,etiqueta.nombre,'700 '+size+'px "Cormorant Garamond", Georgia, serif',ivory)
 paint(g,W-62,H-75,etiqueta.n+' fotogramas','400 29px Inter, Arial, sans-serif','#d5ccd3','right')
 const width=(W-128-(sec.length-1)*12)/sec.length
 for(let k=0;k<sec.length;k++){
  const p=64+(width+12)*k
  line(g,p,H-32,p+width,H-32,k===j?gold:'#756771',k===j?4:2)
 }
 g.restore()
}
const secuencia=m=>m.clave==='01-11'?m.meta.secuencia_con_doble_salto.flatMap(v=>{
 const item=seleccionar('01-'+v.animacion.slice(0,2))[0]
 return Array.from({length:v.hasta-v.desde+1},(_,i)=>[item,v.desde-1+i])
}):m.duraciones.map((_,i)=>[m,i])
async function rodar(args){
 const clave=args.find(a=>!a.startsWith('--'))||'01-01'
 const items=seleccionar(clave),lento=args.includes('--lento')
 const ancho=args.includes('--rapido')?640:1280,alto=ancho*9/8
 const filtro=args.includes('--rapido')?.75:S
 const ruta=path.join(__dirname,'salida')
 const archivo=path.join(ruta,'MFU-'+clave+'-Revision.mp4')
 fs.mkdirSync(ruta,{recursive:true})
 const carpeta=fs.mkdtempSync(path.join(ruta,'.tomas-'))
 const c=createCanvas(W*filtro,H*filtro)
 const g=c.getContext('2d')
 g.scale(filtro,filtro)
 sharp.cache(false)
 sharp.concurrency(2)
 const listaArchivos=['ffconcat version 1.0']
 let contador=0,ultimo=''
 try{
  for(const item of items){
   const frames=secuencia(item)
   for(const rate of lento?[1,2]:[1]){
    for(const [m,i] of frames){
     await fotograma(g,m,i,rate===2,item)
     const raw=g.getImageData(0,0,c.width,c.height)
     ultimo=String(++contador).padStart(6,'0')+'.png'
     await sharp(Buffer.from(raw.data.buffer),{raw:{width:c.width,height:c.height,channels:4}}).removeAlpha().resize(ancho,alto).png({compressionLevel:1}).toFile(path.join(carpeta,ultimo))
     listaArchivos.push('file '+ultimo,'option framerate 1000','duration '+(m.duraciones[i]*rate/1000).toFixed(3))
     if(global.gc&&contador%10===0)global.gc()
    }
   }
   console.log(item.clave,item.nombre)
  }
  listaArchivos.push('file '+ultimo,'option framerate 1000','')
  fs.writeFileSync(path.join(carpeta,'clip.ffconcat'),listaArchivos.join('\n'))
  execFileSync('ffmpeg',['-v','error','-y','-f','concat','-safe','0','-i','clip.ffconcat','-vf','scale=out_color_matrix=bt709:out_range=tv,format=yuv420p','-fps_mode','vfr','-enc_time_base','1:1000','-c:v','libx264','-preset','veryfast','-crf','14','-bf','0','-colorspace','bt709','-color_trc','bt709','-color_primaries','bt709','-movflags','+faststart','-an','video.mp4'],{cwd:carpeta})
  execFileSync('ffmpeg',['-v','error','-xerror','-i','video.mp4','-map','0:v','-fps_mode','passthrough','-enc_time_base','1:16000','-f','null','-'],{cwd:carpeta})
  fs.renameSync(path.join(carpeta,'video.mp4'),archivo)
  console.log(archivo)
 }finally{
  fs.rmSync(carpeta,{recursive:true,force:true})
 }
}
if(require.main===module)rodar(process.argv.slice(2)).catch(e=>{console.error(e);process.exitCode=1})
module.exports={fotograma,plano}
