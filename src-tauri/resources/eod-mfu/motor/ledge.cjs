const {neutral,ss,ik,foot,tween,clamp,lerp,sole}=require('./motion.cjs')
const {arm,rot,add,limb,act}=require('./torso.cjs')
const {PI,sin,cos,max,min,hypot}=Math
const TAU=2*PI
async function initLedge(){}
const fall=[
 [0,-748,259,22,-11,11,0,24,-58,78,59,-29,46],
 [.09,-562,272,18,-16,-4,-1,18,-49,71,41,-26,45],
 [.17,-425,414,13,-13,-9,4,8,-40,70,34,-27,39],
 [.244,-367,602,12,-8,-7,7,5,-36,65,21,-24,42],
 [.293,-355,682,15,4,22,2,7,-24,51,29,-17,40],
 [.355,-333,643,15,3,7,-2,21,-22,47,37,-12,38],
 [.46,-371,653,13,-11,-3,3,12,-35,58,27,-26,45],
 [.56,-390,640,12,-10,5,4,8,-34,53,24,-30,42],
 [.625,-374,659,13,-7,5,4,12,-30,49,32,-23,38],
 [.687,-389,610,15,-2,15,6,16,-32,45,34,-26,42],
 [.76,-472,636,19,5,0,3,14,-40,57,38,-24,34],
 [.845,-588,838,16,6,-14,7,4,-47,73,30,-15,28],
 [.923,-691,1220,11,2,-20,2,-1,-50,78,18,-9,32],
 [1,-769,1755,8,1,-17,1,1,-55,79,16,-2,33]]
const rise=[
 [0,-374,659,13,-7,5,4,12,-30,49,32,-23,38],
 [.07,-392,631,14,-11,-2,3,16,-31,47,43,-17,31],
 [.125,-395,664,16,-12,7,4,20,-28,51,61,-22,46],
 [.21,-395,508,17,-11,17,6,4,-35,57,67,-32,47],
 [.289,-385,311,21,-8,9,7,-3,-47,67,61,-33,54],
 [.36,-396,170,29,-6,3,7,-9,-41,63,64,-27,44],
 [.433,-373,16,45,1,6,7,-3,-27,56,81,-45,60],
 [.493,-355,-124,59,12,16,10,5,-33,60,101,-57,68],
 [.548,-309,-273,72,25,22,18,8,-41,72,98,-43,67],
 [.602,-180,-408,58,25,21,19,16,-61,81,101,-16,38],
 [.66,-22,-490,43,17,11,9,20,-79,95,99,-12,21],
 [.715,86,-488,39,14,24,8,27,-85,99,93,-24,12],
 [.77,183,-570,32,8,8,9,41,-89,93,76,-32,7],
 [.853,276,-754,16,2,12,3,22,-59,65,35,-24,2],
 [.932,298,-873,3,-2,-8,-1,5,-13,7,1,-6,0],
 [1,300,-neutral.y,0,0,0,0,...neutral.n,...neutral.f]]
const reach=[
 [0,76,108,112,62,90,90],[.055,91,117,118,84,108,123],[.13,92,139,112,90,126,113],
 [.60,101,167,90,96,164,90],[.68,105,159,90,108,156,90],[.733,115,157,127,123,159,122],
 [.792,125,155,148,126,173,165],[.855,84,130,133,109,153,151],[.94,15,87,98,63,123,120],[1,-28,16,25,31,96,100]]
const drive=[
 [0,4,24,90,10,32,90],[.42,-20,42,90,-19,42,90],
 [.49,-22,23,74,21,71,81],[.534,-16,13,51,32,75,81],
 [.595,-43,-9,18,41,98,96],[.67,-73,-34,-23,48,105,103],
 [.729,-75,-37,-43,35,104,99],[.784,-51,-25,-33,29,81,78],
 [.87,-24,9,14,25,53,51],[.938,2,22,11,2,20,14],[1,...neutral.a.slice(0,3),...neutral.b.slice(0,3)]]
function state(t,up){
 let [x,cy,lean,tilt,bounce,sway,...legs]=tween(t,up?rise:fall)
 const hang=up?1-ss((t-.05)/.12):ss((t-.13)/.13)*(1-ss((t-.625)/.062))
 cy+=hang*42
 x-=hang*3
 if(!up)x-=ss((t-.301)/.052)*(1-ss((t-.353)/.09))*21
 if(up)x-=ss((t-.363)/.081)*(1-ss((t-.454)/.07))*50
 const p={x,y:-cy,lean,tilt,bounce,sway,n:legs.slice(0,3),f:legs.slice(3,6),yaw:up?tween(t,[[0,-6],[.26,-9],[.43,-8],[.54,-8],[.69,-19],[.77,-11],[1,0]])[0]:-6}
 p.eye=up?tween(t,[[0,0],[.117,0],[.148,.96],[.174,0],[1,0]])[0]:tween(t,[[0,0],[.269,0],[.306,.94],[.347,0],[.482,0],[.503,1],[.534,0],[1,0]])[0]
 if(up){
  const fold=ss((t-.302)/.24)*(1-ss((t-.56)/.24))
  p.neckX=15*fold;p.neckY=11*fold
  p.sternum=[sway*.56,bounce*.5]
  const blend=(a,b,u)=>a.map((v,i)=>lerp(v,b[i],u))
  if(t>.548){
   const [fX,fY,fR]=tween(t,[[.548,-154,121,54],[.59,-135,-18,42],[.63,-26,-68,22],[.681,178,-31,5],[.704,268,0,0],[1,268,0,0]])
   const anchor=foot(fX-x,p.y,fR,-fY)
   p.f=blend(p.f,anchor,ss((t-.548)/.054))
  }
  if(t>.77){
   const [nX,nY,nR]=tween(t,[[.77,-15,-134,92],[.808,36,-116,69],[.849,108,-90,49],[.894,213,-45,17],[.944,268,0,0],[1,268,0,0]])
   p.n=blend(p.n,foot(nX-x,p.y,nR,-nY),ss((t-.77)/.057))
  }
  if(t>.94){
   const u=ss((t-.94)/.06)
   p.n=blend(p.n,neutral.n,u);p.f=blend(p.f,neutral.f,u)
  }
 }
 const free=tween(t,up?drive:reach)
 function hand(far){
   const u=up?1-ss((t-(far?.432:.531))/(far?.115:.078)):ss((t-(far?.095:.09))/(far?.123:.125))*(1-ss((t-(far?.658:.69))/(far?.104:.089)))
   const reachLoad=up?1-ss((t-(far?.437:.532))/(far?.094:.106)):ss((t-.117)/.08)*(1-ss((t-.697)/.071))
   const z=free.slice(far?3:0,far?6:3); z[2]+=9*(1-reachLoad)
   const s=arm({...p,a:z,b:z},far).s
   const goal=[(far?-24:-44)-x-s[0],(far?-25.6:-24.9)-cy-s[1]]
   let dist=hypot(...goal)
   if(dist>415.3&&u>.15){
    const shift=goal.map(c=>c/dist*min(28,dist-415.3)*ss(u))
    p[far?'farShoulder':'nearShoulder']=rot(shift,-p.lean)
    goal[0]-=shift[0];goal[1]-=shift[1]
   }
   let [v,a]=ik(...goal,205,211)
   if(a>200){a-=360;v-=360}
   let h=[a,v,90].map((w,j)=>lerp(z[j],w,u))
   if(up&&far){
    const lift=ss((t-.432)/.046)*(1-ss((t-.484)/.059))
    h[0]+=2.8*lift;h[1]+=5.5*lift;h[2]+=6.1*lift
   }
   if(up&&!far){
    h[2]+=tween(t,[[0,0],[.532,0],[.548,8.2],[.559,12],[.582,5],[.603,0],[1,0]])[0]
   }
   p[far?'farLoad':'nearLoad']=reachLoad
   return [...h,0,'support']
 }
 p.a=hand(false);p.b=hand(true)
 p.armDraw=(g,o)=>require('./ledgeArm.cjs').drawArm(g,{...o,load:o.far?p.farLoad:p.nearLoad})
 const camera=tween(t,up?[[0,180,-746],[.122,185,-703],[.302,188,-325],[.422,175,-45],[.56,87,190],[.702,-127,467],[.88,-278,784],[1,-294,825]]:[[0,347,-302],[.12,211,-410],[.285,161,-722],[.465,177,-730],[.63,180,-746],[.756,217,-704],[.84,320,-874],[.938,450,-1202],[1,521,-1655]])
 return {p,camera}
}
function shelf(g){
 const gradient=g.createLinearGradient(0,0,0,1880)
 gradient.addColorStop(0,'#444254');gradient.addColorStop(.38,'#373641');gradient.addColorStop(1,'#282939')
 g.fillStyle=gradient;g.fillRect(0,0,2450,3400)
 g.fillStyle='#242432';g.fillRect(0,0,7,3500)
 g.fillStyle='#62535c';g.fillRect(8,0,4,3500)
 for(let y=108,k=0;y<3300;y+=244,k++){
  g.fillStyle='#232433';g.fillRect(0,y,2450,5)
  g.fillStyle='#534d59';g.fillRect(12,y+5,2450,3)
  for(let x=k%2?343:133;x<2450;x+=613){g.fillStyle='#272736';g.fillRect(x,y+5,5,242);g.fillStyle='#494755';g.fillRect(x+5,y+5,3,242)}
 }
 g.fillStyle='#232230';g.fillRect(0,73,2450,34)
 g.fillStyle='#60596a';g.fillRect(0,69,2450,9)
 g.fillStyle='#524f60';g.fillRect(0,0,2450,67)
 g.fillStyle='#bd9680';g.fillRect(0,0,2450,6)
 g.fillStyle='#81747a';g.fillRect(0,10,2450,3)
 g.fillStyle='#373648';g.fillRect(0,56,2450,9)
 g.fillStyle='#af8c7c';g.fillRect(0,0,6,71)
 for(let x=43;x<2400;x+=345){g.save();g.translate(x,34);g.rotate(PI*.25);g.fillStyle='#292a3a';g.fillRect(-13,-13,26,26);g.fillStyle='#ac8979';g.fillRect(-9,-9,18,18);g.restore()}
}
function ledge(g,t,up){
 const {p,camera}=state(t,up)
 g.save();g.translate(...camera);shelf(g)
 act(g,p)
 g.restore()
}
module.exports={initLedge,ledge,state}
