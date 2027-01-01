const fs = require('node:fs/promises')
const path = require('node:path')
const {crc32, deflateRawSync} = require('node:zlib')
const assert = require('node:assert/strict')

function horaDos(fecha) {
  const hora = (fecha.getHours()<<11) | (fecha.getMinutes()<<5) | (fecha.getSeconds()>>1)
  const dia = ((Math.max(1980,Math.min(2107,fecha.getFullYear()))-1980)<<9) | ((fecha.getMonth()+1)<<5) | fecha.getDate()
  return [hora,dia]
}

async function comprimirZip(raiz, nombre) {
  const entradas = await fs.readdir(raiz, {recursive:true,withFileTypes:true})
  const rutas = entradas.filter(e=>e.isFile()).map(e=>path.relative(raiz,path.join(e.parentPath,e.name))).sort()
  assert(rutas.length && rutas.length<65535, 'Revisa la cantidad de archivos que se van a comprimir.')
  const [hora,dia] = horaDos(new Date())
  const indice = []
  const salida = await fs.open(path.join(raiz,nombre),'wx')
  let inicio=0
  try {
    for (const ruta of rutas) {
      const texto = ruta.split(path.sep).join('/')
      assert(!path.isAbsolute(ruta) && !texto.split('/').includes('..'), 'Ruta de exportación incorrecta.')
      const etiqueta = Buffer.from(texto,'utf8')
      const original = await fs.readFile(path.join(raiz,ruta))
      const reducido = deflateRawSync(original,{level:6})
      const usarDeflate = reducido.length < original.length
      const datos = usarDeflate ? reducido : original
      const total = 30+etiqueta.length+datos.length
      assert(etiqueta.length<=65535 && original.length<0xffffffff && inicio+total<0xffffffff, 'El ZIP supera los límites del formato. Exporta las animaciones por separado.')
      const local = Buffer.alloc(30)
      local.writeUInt32LE(0x04034b50,0)
      local.writeUInt16LE(20,4)
      local.writeUInt16LE(0x800,6)
      local.writeUInt16LE(usarDeflate?8:0,8)
      local.writeUInt16LE(hora,10)
      local.writeUInt16LE(dia,12)
      local.writeUInt32LE(crc32(original),14)
      local.writeUInt32LE(datos.length,18)
      local.writeUInt32LE(original.length,22)
      local.writeUInt16LE(etiqueta.length,26)
      const central = Buffer.alloc(46)
      central.writeUInt32LE(0x02014b50,0)
      central.writeUInt16LE(20,4)
      local.copy(central,6,4)
      central.writeUInt32LE(inicio,42)
      indice.push(central,etiqueta)
      await salida.writeFile(Buffer.concat([local,etiqueta]))
      await salida.writeFile(datos)
      inicio+=total
    }
    const directorio = Buffer.concat(indice)
    assert(inicio+directorio.length+22<0xffffffff,'Exporta las animaciones en varios grupos para reducir el tamaño.')
    const fin = Buffer.alloc(22)
    fin.writeUInt32LE(0x06054b50,0)
    fin.writeUInt16LE(rutas.length,8)
    fin.writeUInt16LE(rutas.length,10)
    fin.writeUInt32LE(directorio.length,12)
    fin.writeUInt32LE(inicio,16)
    await salida.writeFile(Buffer.concat([directorio,fin]))
    await salida.sync()
  } finally {
    await salida.close()
  }
}

module.exports={comprimirZip}
