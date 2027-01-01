const assert=require('node:assert/strict')
const sharp=require('sharp')
const {createHash}=require('node:crypto')
const patrones=require('./referencias/control/muestras.json')
const {lista,render}=require('./animar.cjs')
async function comprobar(){
 const todos=process.argv.includes('--todo')
 let n=0,exactos=0,comparados=0
 sharp.cache(false)
 sharp.concurrency(1)
 for(const a of lista){
  assert(a.n===a.duraciones.length&&a.ms===a.duraciones.reduce((x,y)=>x+y,0)&&a.duraciones.every(v=>Number.isInteger(v)&&v>0),a.clave+' tiempos')
  const muestra=patrones[a.clave]
  const pasos=todos?Array.from({length:a.n},(_,i)=>i):[0,muestra?muestra.numero-1:Math.floor(a.n*.47),a.n-1]
  for(const i of pasos){
   const b=await render(a,i)
   const {data,info}=await sharp(b).raw().toBuffer({resolveWithObject:true})
   const {width:w,height:h,channels:c}=info
   assert(w===a.ancho&&h===a.alto&&c===4,a.clave+' tamaño o canal alfa')
   let relleno=false,lateral=false
   for(let j=3;j<data.length;j+=4){
    if(data[j]===0)continue
    relleno=true
    const px=(j-3)/4
    if(px<w||px>=(h-1)*w||px%w===0||px%w===w-1)lateral=true
   }
   assert(relleno&&!lateral,a.clave+' F'+(i+1)+' vacío o recortado')
   if(muestra&&muestra.numero===i+1){
    for(let j=0;j<data.length;j+=4)if(!data[j+3])data[j]=data[j+1]=data[j+2]=0
    comparados++
    if(createHash('sha256').update(data).digest('hex')===muestra.sha256)exactos++
    else console.warn('Diferencia en '+a.clave+' F'+(i+1)+'. Revisa el aspecto, las versiones y la plataforma.')
   }
   n++
   if(global.gc&&n%15===0)global.gc()
  }
  console.log(a.clave,a.nombre,'OK')
 }
 console.log(exactos+' de '+comparados+' fotogramas de control coinciden píxel a píxel')
 console.log(lista.length,'movimientos y',n,'fotogramas comprobados')
}
comprobar().catch(e=>{console.error(e);process.exitCode=1})
