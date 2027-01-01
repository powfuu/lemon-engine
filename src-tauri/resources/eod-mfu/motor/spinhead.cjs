const sharp=require('sharp')
const {loadImage}=require('@napi-rs/canvas')
const {join}=require('node:path')
const views=[
 ['000',481.2,446.1,517.4,460,503,11],
 ['022-5',481.4,437.1,507.5,481,506,8],
 ['045',474.8,426.7,500.6,483,499,9],
 ['067-5',472.8,428.9,501,494,500,4],
 ['090',480.8,438.4,515.3,507,514,8],
 ['112-5',500.6,456.9,531.5],
 ['135',478.4,440.7,516],
 ['157-5',484,441,517.5],
 ['180',481.6,442.4,520.3]
]
let source,images
async function initHeads(){
 if(!source)source=Promise.all(views.map(async ([name])=>{
  const file=join(__dirname,'../referencias/individuales','MFU-Pose-'+name+'.webp')
  return loadImage(await sharp(file).extract({left:350,top:159,width:260,height:243}).resize(520,486).png().toBuffer())
 }))
 images=await source
}
function head(g,yaw,tilt=0){
 const rad=Math.PI/180,theta=yaw*rad,angle=tilt*rad
 const n=Math.round(Math.abs(Math.atan2(Math.sin(theta),Math.cos(theta)))/(rad*22.5))
 const [,cx,l,r,a,b,d]=views[n],sign=n===0||n===8?1:Math.sin(theta)<0?-1:1
 const x=10.8*Math.sin(theta),y=-552,c=Math.cos(angle),s=Math.sin(angle)
 const point=px=>[x+c*sign*(px-cx)-18.5*s,y+s*sign*(px-cx)+18.5*c]
 const left=point(sign>0?l:r),right=point(sign>0?r:l)
 function paint(){
  g.save()
  g.translate(x,y)
  g.rotate(angle)
  g.scale(sign,1)
  g.translate(-cx,-382)
  if(d){
   g.beginPath()
   g.moveTo(a-1,400)
   if(n===0)g.bezierCurveTo(a+12,402+d,b-11,402+d,b+1,400)
   else g.quadraticCurveTo(b-3,402+d,b-1,401+d)
   g.lineTo(b+.2,400)
   g.closePath()
   g.fillStyle='#E2B7A0'
   g.fill()
  }
  g.imageSmoothingEnabled=true
  g.imageSmoothingQuality='medium'
  g.drawImage(images[n],350,159,260,243)
  g.restore()
 }
 return {left,right,paint}
}
module.exports={initHeads,head}
