const fs = require('node:fs/promises')
const path = require('node:path')
const assert = require('node:assert/strict')
const {comprimirZip} = require('./motor/zip.cjs')
const sharp = require('sharp')
const {board, keyFrames} = require('./motor/lamina.cjs')
const {seleccionar, render} = require('./animar.cjs')

const ejemplos = {"01-02":[1,5,11,17,21,27],"01-03":[1,4,8,13,16,20],"01-04":[1,4,7,12,19,24],"01-05":[1,5,9,13,17,24],"01-06":[1,7,13,16,24,30],"01-07":[1,5,11,20,31,35],"01-08":[1,10,19,26,34,44],"01-09":[1,8,16,25,40,57],"01-10":[1,5,9,13,17,24],"01-11":[1,11,15,20,24,36],"01-01":[1,8,15,19,25,34]}
const limite = 8192
const numero = i => String(i).padStart(2, '0')
const redondear = x => +x.toFixed(7)
const entero = x => Number.isInteger(x) && x > 0
const carpeta = item => item.clave.split('-')[1] + '-' + item.slug

function distribuir({n, ancho, alto, meta}) {
  if (meta?.cuadricula) {
    const [c, r] = meta.cuadricula
    assert(entero(c) && entero(r) && c*r >= n && c*ancho <= limite && r*alto <= limite, 'Revisa la cuadrícula indicada en los metadatos.')
    return {c, r, w:ancho, h:alto}
  }
  let mejor
  for (let c = 1; c <= n; c++) {
    const r = Math.ceil(n/c)
    const escala = Math.min(1, limite/(c*ancho), limite/(r*alto))
    const lado = Math.max(c*ancho, r*alto)
    if (!mejor || escala > mejor.escala || (escala === mejor.escala && lado < mejor.lado)) {
      mejor = {c, r, escala, lado, w:Math.floor(escala*ancho), h:Math.floor(escala*alto)}
    }
  }
  assert(mejor.w && mejor.h, 'Divide la animación en secuencias más cortas.')
  return mejor
}

function limites(data, w, h, ruta) {
  let left=w, top=h, right=0, bottom=0
  for (let y=0; y<h; y++) {
    const offset=4*y*w+3
    let l=0, r=w
    while (l<w && data[offset+4*l]===0) l++
    if (l===w) continue
    while (r>l && data[offset+4*(r-1)]===0) r--
    left=Math.min(left,l)
    right=Math.max(right,r)
    top=Math.min(top,y)
    bottom=y+1
  }
  assert(right>left && bottom>top, 'Fotograma vacío en '+ruta)
  assert(left>0 && top>0 && right<w && bottom<h, 'El personaje toca un borde. Revisa el encuadre de '+ruta)
  return {left, top, right, bottom}
}

async function exportar(item, destino) {
  const {clave, slug, nombre, ancho, alto, n, ms, bucle, duraciones} = item
  assert.match(clave, /^\d{2}-\d{2}$/)
  assert.match(slug, /^[A-Za-z0-9_-]+$/)
  assert([ancho, alto, n, ms].every(entero) && item.escala>0, 'Revisa medidas, escala y duración.')
  assert(duraciones.length===n && duraciones.every(entero) && duraciones.reduce((a,b)=>a+b,0)===ms, 'Los tiempos por fotograma no suman la duración total.')
  const [lote,id]=clave.split('-')
  const meta = item.meta ?? {}
  const {c,r,w,h} = distribuir(item)
  const width = c*w, height = r*h
  const factor = Math.min(w/ancho,h/alto), escala = item.escala*factor
  const pivote = item.pivote.map((v,j)=>Math.round(v*(j ? h/alto : w/ancho)))
  const dir = path.join(destino, carpeta(item))
  const base = 'MFU-'+carpeta(item)
  const lamina = 'laminas/'+base+'-'+c+'x'+r+'.webp'
  const referencia = base+'-Referencia.webp'
  const archivos = [], cajas = []
  const atlas = Buffer.alloc(width*height*4)
  const desde = bucle ? meta.bucle_desde ?? 1 : 1
  const hasta = bucle ? meta.bucle_hasta ?? n : n
  assert(entero(desde) && hasta<=n && desde<=hasta, 'Revisa los límites del bucle.')
  await fs.mkdir(path.join(dir,'laminas'), {recursive:true})
  await fs.mkdir(path.join(dir,'individuales'), {recursive:true})
  let inicio=0, uniforme=true
  for (let i=0; i<n; i++) {
    const x=(i%c)*w, y=Math.floor(i/c)*h
    const imagen='individuales/'+base+'-'+numero(i+1)+'.webp'
    const frame = sharp(await render(item,i))
    const datos = await frame.metadata()
    assert(datos.hasAlpha && datos.width===ancho && datos.height===alto, 'Dimensiones o transparencia incorrectas en '+imagen)
    if (w!==ancho || h!==alto) frame.resize(w,h,{fit:'fill',kernel:'lanczos3'})
    const raw = {width:w, height:h, channels:4}
    const data = await frame.toColourspace('srgb').ensureAlpha().raw().toBuffer()
    cajas.push(limites(data,w,h,imagen))
    await sharp(data,{raw}).webp({lossless:true,effort:1}).toFile(path.join(dir,imagen))
    for (let j=0; j<h; j++) data.copy(atlas,4*((y+j)*width+x),4*j*w,4*(j+1)*w)
    uniforme = uniforme && Math.abs(inicio-i*ms/n)<=1
    archivos.push({...meta.archivos?.[i],numero:i+1,imagen,x,y,inicio_ms:inicio,duracion_ms:duraciones[i]})
    inicio += duraciones[i]
  }
  const muestras = meta.fotogramas_de_referencia ?? item.muestras ?? ejemplos[clave] ?? keyFrames(n,desde,bucle)
  assert(muestras.length===6 && muestras.every(f=>entero(f)&&f<=n), 'Selecciona seis fotogramas de referencia válidos.')
  const descripcion = meta.descripcion ?? item.descripcion ?? 'El archivo JSON indica el momento de inicio y la duración de cada fotograma.'
  const m = {
    proyecto:'Echoes of Dawn', personaje:'MFU', modelo:'MFU EOD v3', version:3,
    altura_cm:163, piel:['#FAEBD4','#E2B7A0','#CC947A'], linea:'#1D0304',
    orden:'Por filas, de izquierda a derecha y de arriba abajo', origen_px:'Esquina superior izquierda',
    ajuste_de_escala:'Aplica escala_relativa_al_idle con el origen en pivote_px para igualar el tamaño del idle.',
    ...meta, nombre, animacion:slug.toLowerCase(), tanda:Number(lote), descripcion,
    vista:meta.vista ?? item.vista ?? (clave==='03-09' ? 'Giro de perfil derecho a espaldas y regreso' : 'Perfil derecho'),
    px_por_cm:redondear(escala*10), escala_relativa_al_idle:redondear(1/escala),
    pivote_px:pivote, celda_px:[w,h], tamano_lamina_px:[width,height], cuadricula:[c,r],
    celdas_libres_al_final:c*r-n, fotogramas:n, duracion_ms:ms, bucle:Boolean(bucle),
    reproduccion:'Reproduce cada fotograma durante duracion_ms siguiendo el orden de archivos.',
    fotogramas_de_referencia:muestras, lamina, referencia, archivos
  }
  delete m.fps
  if (uniforme) m.fps=+(n*1000/ms).toFixed(3)
  delete m.bucle_desde
  delete m.bucle_hasta
  delete m.duracion_bucle_ms
  if (bucle) {
    m.bucle_desde=desde
    m.bucle_hasta=hasta
    m.duracion_bucle_ms=duraciones.slice(desde-1,hasta).reduce((a,b)=>a+b,0)
  }
  await sharp(atlas,{raw:{width,height,channels:4}}).webp({lossless:true,effort:0}).toFile(path.join(dir,lamina))
  await board(dir,m,{id,label:nombre,keys:muestras,description:descripcion,loop:bucle,loopFrom:desde},cajas)
  await fs.writeFile(path.join(dir,base+'.json'),JSON.stringify(m,null,2)+'\n')
  console.log(clave,nombre,n+' fotogramas',width+' × '+height+' px',ms+' ms')
}

async function ejecutar(args) {
  const comprimir = args.includes('--zip')
  const claves = args.filter(k=>k!=='--zip')
  assert(claves.length===1 && /^\d{2}(?:-\d{2})?$/.test(claves[0]), 'Indica una animación o una tanda. Prueba con node exportar.cjs 02-01 --zip')
  const clave = claves[0]
  const items = seleccionar(clave)
  const raiz = path.join(__dirname,'salida')
  const destino = path.join(raiz,clave)
  await fs.mkdir(raiz,{recursive:true})
  for (const item of items) {
    const dir = path.join(destino,carpeta(item))
    const base = 'MFU-'+carpeta(item)
    const previo = await fs.readdir(dir,{recursive:true}).catch(e=>{if(e.code==='ENOENT') return []; throw e})
    const forma = new RegExp('^(?:'+base+'(?:-Referencia[.]webp|[.]json)|individuales(?:/'+base+'-[0-9]+[.]webp)?|laminas(?:/'+base+'-[0-9]+x[0-9]+[.]webp)?)$')
    assert(previo.every(p=>forma.test(p.split(path.sep).join('/'))),'Se encontraron otros archivos en '+dir+'. Consérvalos antes de volver a exportar.')
  }
  const temporal = await fs.mkdtemp(path.join(raiz,'.exportar-'))
  try {
    sharp.cache(false)
    sharp.concurrency(2)
    for (const item of items) await exportar(item,temporal)
    const nombreZip = 'MFU-EOD-Tanda-'+clave+'.zip'
    if (comprimir) await comprimirZip(temporal,nombreZip)
    await fs.mkdir(destino,{recursive:true})
    for (const item of items) {
      const nombre = carpeta(item)
      const directorio = path.join(destino,nombre)
      const previo = path.join(temporal,'.anterior-'+nombre)
      let existe = true
      try {await fs.rename(directorio,previo)} catch(e) {if(e.code==='ENOENT') existe=false; else throw e}
      try {await fs.rename(path.join(temporal,nombre),directorio)} catch(e) {
        if(existe) await fs.rename(previo,directorio)
        throw e
      }
    }
    if (comprimir) await fs.rename(path.join(temporal,nombreZip),path.join(raiz,nombreZip))
  } finally {
    await fs.rm(temporal,{recursive:true,force:true})
  }
}

if (require.main===module) ejecutar(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1})
module.exports={exportar}
