const {neutral,ss,ik,foot,tween,clamp,lerp,sole}=require('./motion.cjs')
const {arm,rot,add,limb}=require('./torso.cjs')
const {key,put}=require('./acts.cjs')
const {drawRest}=require('./restarm.cjs')
const {sin,cos,PI,max,min,hypot}=Math
const baseX=limb(neutral.n).a[0],D=PI/180,level=118
const roll=a=>D*a*(sole(0)+4*sole(a/2)+sole(a))/6
const finalX=baseX+roll(-17)-507,last=752+finalX
const near=[68,103,54,0],far=[-28,-10,-90,0]
const end=[1,-27,1,0,0,23,near,far]
const lowering=[
 put(0,neutral),
 [.10,4,3,-4,1,1,[-2,14,9,0],[-10,7,5,0]],
 [.22,16,10,1,3,7,[12,31,20,0],[-35,-16,-15,0]],
 [.36,30,17,7,6,13,[36,62,47,0],[-54,-25,-22,0]],
 [.48,28,15,6,8,18,[50,82,63,0],[-65,-35,-38,0]],
 [.59,16,11,0,5,21,[60,100,81,0],[-68,-42,-51,0]],
 [.70,-4,7,-4,2,27,[62,109,91,0],[-58,-37,-62,0]],
 [.78,-18,3,-1,1,27,[66,113,85,0],[-42,-26,-79,0]],
 [.858,-27,-1,11,1,26,[69,113,70,0],[-32,-14,-89,0]],
 [.918,-29,-2,7,-1,25,[69,108,58,0],[-26,-9,-90,0]],
 end
]
const rising=[
 put(0,neutral),
 [.13,6,3,-7,0,4,[0,20,14,0],[-9,9,7,0]],
 [.25,18,8,5,2,6,[15,43,32,0],[6,33,26,0]],
 [.37,33,14,16,6,8,[38,71,55,0],[23,65,56,0]],
 [.48,37,18,15,7,12,[55,90,75,0],[13,82,74,0]],
 [.56,29,17,6,5,12,[66,102,90,0],[-24,88,73,0]],
 [.615,20,16,2,4,14,[70,110,96,0],[-58,53,43,0]],
 [.66,9,13,-4,3,16,[72,114,99,0],[-58,-8,-14,0]],
 [.738,-7,8,-9,2,20,[77,117,91,0],[-53,-35,-56,0]],
 [.82,-17,5,2,1,25,[76,114,76,0],[-40,-27,-79,0]],
 [.904,-24,3,9,1,26,[71,108,61,0],[-32,-14,-89,0]],
 end
]
const sink=[
 [0,neutral.y,0,0,0,0,0],
 [.12,855,-20,0,0,0,0],
 [.27,742,-73,0,0,0,0],
 [.40,583,-118,0,-13,5,0],
 [.51,425,-165,0,-26,13,0],
 [.59,329,-229,0,15,4,23],
 [.693,216,-352,-4,133,-19,52],
 [.76,163,-464,-8,205,-32,45],
 [.836,124,-543,-14,214,-48,11],
 [.883,level,-564,-16,last+5,-53,0],
 [.945,level,finalX,-17,last,-56,0],
 [1,level,finalX,-17,last,-56,0]
]
const lift=[
 [0,neutral.y,0,0,0,0,0],
 [.14,855,-23,0,0,0,0],
 [.29,718,-71,0,-25,0,0],
 [.445,529,-135,0,-39,8,0],
 [.53,416,-182,0,-24,11,0],
 [.62,289,-265,0,56,-3,31],
 [.725,189,-394,-4,177,-30,59],
 [.803,139,-497,-10,217,-42,34],
 [.886,level,-555,-15,last+8,-51,0],
 [.946,level,finalX,-17,last,-56,0],
 [1,level,finalX,-17,last,-56,0]
]
function seat(t,up=false){
 if(t<=0)return neutral
 const p=key(t,up?rising:lowering)
 p.b=tween(t,up?[[0,...neutral.b],[.09,-16,3,6,0],[.18,-38,-20,-15,0],[.3,-50,-40,-34,0],[.4,-61,-50,-47,0],[.52,-67,-53,-54,0],[.66,-62,-42,-48,0],[.738,-53,-35,-56,0],[.82,-40,-27,-79,0],[.9,-32,-14,-90,0],[1,...far]]:[[0,...neutral.b],[.1,-13,9,7,0],[.18,-37,-16,-12,0],[.29,-53,-39,-36,0],[.4,-63,-48,-48,0],[.52,-69,-48,-52,0],[.6,-68,-42,-52,0],[.70,-58,-37,-62,0],[.78,-42,-26,-79,0],[.856,-32,-14,-90,0],[.918,-26,-9,-90,0],[1,...far]])
 const [y,x,nr,dx,fr,fg]=tween(t,up?lift:sink)
 p.y=max(level,y)
 p.x=x
 p.n=foot(baseX+roll(nr)-x,p.y,nr)
 const trailing=baseX+roll(fr)
 const front=last+roll(fr)-roll(-56)
 const depart=ss((t-(up?.53:.51))/(up?.125:.13)),land=ss((t-(up?.796:.762))/(up?.09:.121))
 const backX=lerp(lerp(trailing,dx,depart),front,land)
 p.f=foot(backX-x,p.y,fr,max(0,fg))
 p.pelvis=lerp(p.lean*.42,-24,ss((t-.33)/.44))
 const breath=(t<=1?0:(t-1)*PI*2)
 const b=1-cos(breath),r=sin(breath),a=sin(breath-.65)+sin(.65)
 if(t>=1){
  p.air=.61*b;p.lean+=.27*b
  p.tilt=1-1.6*b+.38*r
  p.bounce=-2*b+.98*r;p.sway=.8*a
  p.a[2]+=.84*a
  p.eye=tween(t,[[1,0],[1.30,0],[1+13/40,.66],[1+14/40,1],[1+15/40,.52],[1+16/40,0],[2,0]])[0]
 }
 const settle=ss((t-(up?.646:.623))/(up?.274:.226))
 const weight=ss((t-(up?.636:.652))/(up?.265:.228))
 const [gravityX,gravityY]=rot([2.2*weight,23*weight],-p.lean)
 p.sway+=gravityX
 p.bounce+=gravityY
 p.sternum=[gravityX*.60,gravityY*.71]
 const [neckX,neckY]=rot([26*settle,23*settle],-p.lean)
 p.neckX=neckX
 p.neckY=neckY
 const knee=limb(p.n).k,S=arm(p,false).s
 const [v,u]=ik(knee[0]+5-S[0],knee[1]-69-S[1],205,211)
 const rest=ss((t-(up?.802:.798))/(up?.198:.168))
 p.a[0]=lerp(p.a[0],u,rest)
 p.a[1]=lerp(p.a[1],v,rest)
 const brace=ss((t-(up?.68:.656))/(up?.224:.21))
 const touch=ss((t-(up?.77:.738))/(up?.132:.134))
 const fold=ss((t-(up?.67:.596))/(up?.3:.34))
 const prime=ss((t-(up?.53:.448))/(up?.38:.394))
 p.b[2]=max(-90,p.b[2])
 const shift=ss((t-.12)/.19)*ss((.72-t)/.11)
 p.farShoulder=[-7*prime+4*shift,32*prime+6*shift]
 const anchor=ss((t-(up?.723:.667))/(up?.216:.215))
 p.b[0]=lerp(p.b[0],-25.3,anchor)
 p.b[1]=lerp(p.b[1],-24,anchor)
 const load=ss((t-(up?.730:.68))/(up?.125:.143))*(1-ss((t-(up?.872:.839))/(up?.128:.084)))
 p.b[0]-=4.8*load
 p.b[1]-=2.2*load
 const wrist=arm(p,true).w
 const target=[finalX-391-x,p.y-56.5]
 const drift=rot([(target[0]-wrist[0])*touch,(target[1]-wrist[1])*touch],-p.lean)
 p.farShoulder=add(p.farShoulder,drift)
 p.armDraw=(ctx,o)=>drawRest(ctx,o,o.far?brace:fold)
 return p
}
function sit(t){
 const i=t*64
 return seat(i<24?i/24:1+(i-24)/40)
}
function stand(t){return seat(1-t,true)}
module.exports={sit,stand,seat}
