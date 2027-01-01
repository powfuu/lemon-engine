const {act}=require('./torso.cjs')
const {gait}=require('./motion.cjs')
const {dash,stop}=require('./acts.cjs')
const {jump}=require('./air.cjs')
const {sit,stand}=require('./rest.cjs')
const {initSpin,spin}=require('./spin.cjs')
const {roll}=require('./primera-voltereta.cjs')
const {prepare,giro}=require('./primera-giro.cjs')
const idle=require('./idle.cjs')
const path=require('node:path')
const dir=path.join(__dirname,'../datos/01')
const firstTiming=require('node:fs').readdirSync(dir).filter(name=>/^MFU-\d\d-.*\.json$/.test(name)).sort().map(name=>require(path.join(dir,name)))

const poses=[null,null,t=>gait(t,false),t=>gait(t,true),dash,stop,giro,jump,roll,sit,stand,spin]
let setup
async function initFirst(){
 setup??=Promise.all([prepare(),initSpin(),idle.setup()])
 await setup
}
async function drawFirst(g,id,i){
 const track=firstTiming[id-1]
 if(!track||!Number.isInteger(id)||!Number.isInteger(i)||i<0||i>=track.fotogramas)throw new RangeError('Acción o fotograma fuera de rango')
 if(id===1)return idle.drawIdle(g,i)
 const t=i/(track.fotogramas-(track.bucle_desde?0:1))
 const pose=poses[id](t)
 if(pose.draw)pose.draw(g)
 else act(g,pose)
}
module.exports={initFirst,drawFirst,firstTiming}
