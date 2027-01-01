const {neutral,ss,ik,foot,ground,plant,track,tween,gait,clamp,lerp,sole,pivot}=require('./motion.cjs')
const {arm,rot,add,off,limb,act}=require('./torso.cjs')
const {stand}=require('./rest.cjs')
const {min,max,sin,cos,PI}=Math
const fall=[
 [0, -180,401,-69,-53,-54, 6,8,-2, [52,77,65,.09], [82,129,117,.1], [116,57,-33], [145,37,-12], .91, .61],
 [.073, -225,177,-80,-66,-69, 8,14,0, [48,69,62,.13], [82,135,125,.09], [120,60,-38], [149,41,-16],1,.85],
 [.096, -239,121,-84,-70,-76, 19,4,0, [52,73,71,.16], [84,140,130,.06], [129,60,-39], [151,45,-20],1,1],
 [.14,-256,122,-90,-86,-86, 20,-18,4, [71,91,78,.15], [90,142,120,.08], [130,72,-48], [158,60,-32],1,.8],
 [.225,-275,169,-85,-63,-84,-13,5,7,[74,103,84,.05],[92,138,124,.12],[123,84,-58],[148,62,-41],1,.58],
 [.35,-283,119,-87,-78,-86,12,-16,10,[68,88,86,.06],[88,126,126,.13],[114,75,-61],[137,59,-40],1,.44],
 [.475,-284,118,-91,-84,-89,5,1,7,[68,87,88,.03],[86,107,101,.15],[99,75,-57],[117,60,-43],1,.3],
 [.56,-284,118,-92,-90,-90,3,-4,7,[70,89,87,.03],[83,101,92,.14],[94,80,-64],[115,60,-42],1,.32],
 [.655,-284,118,-91,-86,-90,1,-1,7,[70,87,89,.03],[82,100,92,.14],[96,80,-65],[113,58,-42],.93,.38],
 [.78,-284,118,-92,-88,-90,2,-3,7,[70,87,89,.03],[82,100,92,.14],[94,80,-62],[109,62,-44],.87,.26],
 [1,-284,118,-92,-88,-90,2,-3,7,[70,87,89,.03],[82,100,92,.14],[94,80,-62],[108,62,-44],.94,.26]
]
function pose(t,keys){
 const flat=keys.map(([t,x,y,l,h,p,j,s,v,a,b,n,f,e,o])=>[t,x,y,l,h,p,j,s,v,...a,...b,...n,...f,e,o])
 const [x,y,lean,tilt,pelvis,bounce,sway,yaw,...r]=tween(t,flat)
 const roll=pelvis
 const use=(f,leg)=>f.map((u,i)=>i===3?u:leg&&i===2?u-roll:u+roll)
 const a=use(r.slice(0,4)),b=use(r.slice(4,8)),n=use(r.slice(8,11),true),f=use(r.slice(11,14),true)
 return {x,y,lean:lean-roll,tilt:tilt-roll,pelvis:0,bounce,sway,yaw,roll,a,b,n,f,eye:r[14],pant:r[15]}
}
function crash(t){return pose(t,fall)}
module.exports={crash,pose,fall}
const D=PI/180
function ankle(p,which,height=0){
 const a=p[which],target=p.y-sole(a[2]+p.roll)-height
 a[1]=Math.acos(clamp((target-344*cos((a[0]-p.roll)*D))/424,-1,1))/D+p.roll
}
function balance(p,t){
 const [x,y,a]=tween(t,[
  [0,0,0,0],[.041,2,7,9],[.071,7,19,23],[.096,8,21,21],[.14,0,0,10],[.225,0,0,0],[.35,1,1,2],[.52,0,0,0],[1,0,0,0]])
 p.a[0]+=x;p.a[1]+=y;p.a[2]+=a
 p.y=max(p.y,132-3*ss((t-.05)/.046)*ss((.17-t)/.06));p.lean-=1.5*ss((t-.28)/.1);p.tilt-=3*ss((t-.29)/.15);p.neckY=11*ss((t-.05)/.065);const floor=p.y-41
 function moveTo(i,z){
  const A=rot(arm(p,false)[i===0?'s':'e'],p.roll)
  const rise=(z-A[1])/(i===0?211:205)
  const newA=Math.acos(clamp(rise,-1,1))/D+p.roll
  p.a[i]=Math.max(p.a[i],newA)
 }
 moveTo(0,floor);moveTo(1,floor)
 if(t>.38){
  const l=ss((t-.38)/.09)
  p.f[0]+=l*(tween(t,[[.38,0],[.52,10],[.60,8],[.78,19],[1,21]])[0])
  for(const [w,a] of [['n',.46],['f',.422]]){
   const z=p[w][1];ankle(p,w,(w==='n'?18:28)*ss((t-a)/.10)*ss((a+.18-t)/.10));const expected=p[w][1]
   p[w][1]=max(expected,lerp(z,expected,ss((t-.38)/(a-.38))))
  }
 }
 return p
}
function crash2(t){return balance(pose(t,fall),t)}
const throwKeys=[
 [0,556,neutral.y,0,0,0,0,0,0,neutral.a,neutral.b,neutral.n,neutral.f,0,0],
 [.11,556,neutral.y,0,0,0,0,0,0,neutral.a,neutral.b,neutral.n,neutral.f,0,0],
 [.15,535,856,-5,2,-1,7,6,0,[0,15,12,.06],[1,19,15,.07],[9,-13,0],[11,-17,0],.25,.1],
 [.195,474,786,-18,1,-11,15,13,9,[11,37,29,.12],[17,46,54,.22],[30,-15,2],[31,-24,8],1,.85],
 [.233,427,809,-29,-14,-21,6,12,14,[15,51,54,.2],[27,71,83,.19],[29,-8,2],[41,-19,18],1,1],
 [.29,362,909,-36,-36,-27,0,0,17,[22,64,76,.19],[43,94,105,.09],[27,2,3],[58,-15,35],.99,.91],
 [.41,243,1039,-43,-54,-31,-12,-12,14,[38,78,94,.12],[67,114,124,.05],[36,7,17],[83,4,36],.94,.76],
 [.54,119,1083,-49,-59,-35,-16,-11,8,[67,98,109,.04],[81,133,145,.04],[56,20,5],[101,7,38],.86,.52],
 [.68,1,1015,-52,-53,-40,-10,-1,1,[75,96,101,.15],[81,128,136,.07],[84,35,-7],[120,17,22],.42,.4],
 [.83,-98,817,-57,-40,-45,2,7,-4,[60,84,86,.2],[78,112,110,.14],[97,42,-19],[130,26,6],.3,.51],
 [1,...fall[0].slice(1)]
]
function launch(t){
 const p=pose(t,throwKeys)
 if(t<.11)return {...neutral,x:556}
 for(const [k,start,end] of [['n',.229,.304],['f',.184,.251]]){
  const a=p[k][2]+p.roll,s=ss((t-start)/(end-start))
  if(t<end){
   const b=foot(524-p.x,p.y,a)
   p[k]=p[k].map((v,j)=>lerp(b[j]+(j===2?-p.roll:p.roll),v,s))
  }
 }
 if(t<.33){
  for(const k of ['n','f']){
   const height=rot(limb(p[k]).a,p.roll)[1]+sole(p[k][2]+p.roll)
   p.y=max(p.y,height)
  }
 }
 return p
}
module.exports={crash:crash2,launch}
function unpack(p,t,x){
 const r=p.roll||0
 const v=(q,k)=>q.map((a,j)=>j===3?a:k&&j===2?a+r:a-r)
 return [t,x,p.y,p.lean+r,p.tilt+r,(p.pelvis||0)+r,p.bounce,p.sway,p.yaw,v(p.a),v(p.b),v(p.n,1),v(p.f,1),p.eye||0,p.pant||0]
}
const recover0=crash2(1)
const seated=stand(.025),offset=-285-seated.x
const rising=[
 unpack(recover0,0,-284),
 [.08,-284,132,-93,-86,-90,1,-1,7,[73,91,92,.07],[83,104,97,.18],[95,81,-63],[133,58,-41],.52,.38],
 [.17,-284,133,-82,-50,-79,6,6,9,[69,106,108,.13],[57,106,105,.16],[103,73,-55],[137,52,-38],.32,.56],
 [.26,-284,134,-65,-29,-61,18,3,14,[65,134,144,.29],[13,80,89,.03],[118,64,-40],[132,55,-38],.4,.74],
 [.39,-285,125,-42,-6,-37,24,-1,24,[65,127,116,.21],[-19,20,19,.01],[139,49,-22],[108,71,-49],.16,.41],
 unpack(seated,.49,-285)
]
function recover(t){
 if(t<=0)return recover0
 if(t>=.49){
  const u=.025+.975*((t-.49)/.51)
  const p={...stand(u)}
  p.x=(p.x||0)+offset
  p.pant=.25*ss((.86-t)/.37)
  p.eye=.12*ss((.59-t)/.10)+.86*ss((t-.645)/.035)*ss((.72-t)/.04)
  return p
 }
 const p=pose(t,rising),u=ss((t-.26)/.23)
 p.a[0]+=3.4*ss(t/.05)*ss((.104-t)/.043)
 const straighten=ss(t/.19)
 p.neckX=seated.neckX*u;p.neckY=lerp(11,seated.neckY,ss(t/.49))
 p.farShoulder=seated.farShoulder.map(x=>u*x)
 p.sternum=seated.sternum.map(x=>x*u)
 const r=p.roll
 if(t>.152){const [theta,phi,gamma]=tween(t,[[.152,63,106,105],[.202,35,111,118],[.256,-2,119,124],[.286,-25,93,76],[.32,-62,65,33],[.346,-82,43,0],[.369,-82,25,-25],[.403,-69,1,-57],[.423,-52,-13,-79],[.448,-34,-19,-89],[.49,...seated.b.slice(0,3)]])
 const mix=ss((t-.152)/.05);p.b=[theta,phi,gamma].map((q,i)=>lerp(p.b[i],q+r,mix)).concat([p.b[3]])
 }
 for(const k of ['n','f']){
   const near=k==='n'
   const l=ss((t-(near?.242:.175))/(near?.248:.315))
   const q=p[k],end=seated[k]
   q[0]=lerp(q[0],end[0]+r,l)
   ankle(p,k,!near?29*ss((t-.204)/.078)*ss((.45-t)/.157):0)
 }
 p.eye+=.12*u;p.pant+=.25*u
 const a=p.a,b=p.b
 const shift=ss((t-.361)/.129)
 p.lean=lerp(p.lean,seated.lean-r,shift)
 p.tilt=lerp(p.tilt,seated.tilt-r,shift)
 p.pelvis=lerp(p.pelvis,seated.pelvis-r,shift)
 if(t>.36) p.armDraw=(ctx,o)=>require('./restarm.cjs').drawRest(ctx,o,o.far?ss((t-.337)/.106):shift)
 return p
}
module.exports.recover=recover
