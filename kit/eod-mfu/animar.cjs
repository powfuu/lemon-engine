const fs=require('node:fs')
const path=require('node:path')
const {createCanvas}=require('@napi-rs/canvas')
const sharp=require('sharp')
const {setup}=require('./motor/torso.cjs')
const {initHeads}=require('./motor/spinhead.cjs')
const {segunda}=require('./motor/segunda.cjs')
const {tercera,planos}=require('./motor/tercera.cjs')
const pad=n=>String(n).padStart(2,'0')
const tiempos=(n,ms)=>Array.from({length:n},(_,i)=>Math.round((i+1)*ms/n)-Math.round(i*ms/n))
const lista=[]
for(const lote of ['01','02']){
 const dir=path.join(__dirname,'datos',lote)
 for(const archivo of fs.readdirSync(dir).filter(v=>v.endsWith('.json')).sort()){
  const meta=JSON.parse(fs.readFileSync(path.join(dir,archivo),'utf8'))
  const [,id,slug]=archivo.match(/^MFU-(\d{2})-(.+)\.json$/)
  const [ancho,alto]=meta.celda_px
  lista.push({clave:lote+'-'+id,slug,nombre:meta.nombre,n:meta.fotogramas,ms:meta.duracion_ms,duraciones:meta.archivos.map(v=>v.duracion_ms),bucle:meta.bucle,ancho,alto,pivote:meta.pivote_px,escala:meta.px_por_cm/10,meta,estado:'Aprobada'})
 }
}
for(const [i,[slug,nombre,n,ms,ancho,alto,px,py,escala,x,zoom]] of planos.entries()){
 const duraciones=tiempos(n,ms)
 if(i===2){
  duraciones.splice(0,n,...tiempos(n-1,ms),1)
  duraciones[n-2]--
 }
 lista.push({clave:'03-'+pad(i+1),slug,nombre,n,ms,ancho,alto,pivote:[px,py],escala,duraciones,bucle:i===5,meta:null,estado:'En revisión',x,zoom})
}
for(const nuevo of require('./nuevas.cjs')){
 if(!/^\d{2}-\d{2}$/.test(nuevo.clave)||lista.some(m=>m.clave===nuevo.clave)||!/^[a-zA-Z0-9_-]+$/.test(nuevo.slug))throw Error('Revisa la clave y el nombre de la animación')
 lista.push({estado:'Prueba',meta:null,duraciones:tiempos(nuevo.n,nuevo.ms),...nuevo})
}
let preparado,primera
async function preparar(lote){
 if(!preparado)preparado=Promise.all([setup(),initHeads()])
 await preparado
 if(lote==='01'){
  if(!primera)primera=require('./motor/primera.cjs').initFirst()
  await primera
 }
}
async function dibujar(g,item,i,fx=false){
 const [lote,id]=item.clave.split('-')
 if(!Number.isInteger(i)||i<0||i>=item.n)throw Error('Fotograma fuera de rango')
 await preparar(lote)
 const t=i/(item.bucle&&(!item.meta||item.meta.bucle_desde===1)?item.n:Math.max(1,item.n-1))
 g.save()
 g.lineJoin=g.lineCap='round'
 try{
  if(item.dibujar)await item.dibujar(g,t,i,fx)
  else if(lote==='01')await require('./motor/primera.cjs').drawFirst(g,+id,i)
  else if(lote==='02')segunda(g,+id,t,fx)
  else if(lote==='03')tercera(g,+id,t,fx)
  else throw Error('Falta el dibujo de '+item.clave)
 }finally{g.restore()}
}
async function render(item,i){
 const {ancho:w,alto:h,pivote:[x,y],escala}=item
 if(item.clave==='01-01'){
  await preparar('01')
  const base=await require('./motor/idle.cjs').rawIdle(i)
  return sharp(base,{raw:{width:w,height:h,channels:4}}).png({compressionLevel:1}).toBuffer()
 }
 const c=createCanvas(w*2,h*2),g=c.getContext('2d')
 g.translate(2*x,2*y)
 g.scale(2*escala,2*escala)
 await dibujar(g,item,i)
 const raw=g.getImageData(0,0,c.width,c.height)
 return sharp(Buffer.from(raw.data.buffer),{raw:{width:c.width,height:c.height,channels:4}}).resize(w,h,{kernel:'lanczos3'}).png({compressionLevel:1}).toBuffer()
}
function seleccionar(clave){
 const items=lista.filter(m=>m.clave===clave||m.clave.split('-')[0]===clave)
 if(!items.length)throw Error('Clave desconocida. Ejecuta node animar.cjs para ver las disponibles.')
 return items
}
if(require.main===module)for(const m of lista)console.log(m.clave,m.nombre,'·',m.n,'f ·',m.ms,'ms ·',m.estado)
module.exports={lista,render,dibujar,preparar,seleccionar}
