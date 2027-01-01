const {neutral,ss,ik,foot,ground,plant,track,tween,gait,clamp,lerp,sole,pivot}=require('./motion.cjs')
const {arm,rot,add,off,limb,act}=require('./torso.cjs')
const {key,row,put}=require('./acts.cjs')
const {sin,cos,PI,max,min,hypot}=Math
const TAU=2*PI,wave=t=>sin(t*TAU),cyc=t=>cos(t*TAU),phase=t=>t-Math.floor(t)
function blink(t,m,w=.05){
 const z=(t-m)/w
 return z<0||z>=1?0:z<.29?ss(z/.29):z<.48?1:1-ss((z-.48)/.52)
}
function inhale(time){
 const t=phase(time)
 return ss(t<.37?t/.37:(1-t)/.63)
}
function step(t,y,tired,far){
 const u=phase(t+(far?.5:0)),d=tired?750:945
 const end=tired?(far?.65:.59):.602
 const toe=tired?19:23
 let a=toe*ss(1-u/.154)-10*ss((u-end+.115)/.115),lift=0,x=0
 if(u>end){
  const r=(u-end)/(1-end)
  const h=tired?(far?44:77):92
  a=tween(r,[[0,-10],[.16,-12],[.47,-3],[.75,18],[.88,toe+2],[1,toe]])[0]
  lift=h*ss(min(r/.48,(1-r)/.52))
  x=d*ss(r)
 }
 const dx=a>0?pivot(a,137):(-21*(1-cos(a*PI/180))+99*sin(a*PI/180))
 const dxBody=tired?11*wave(t-.23):4*wave(t*2-.18)
 const xx=d*(u-end*.5)-x+dx-24-dxBody
 return foot(xx,y,a,lift)
}
function tiredTop(t,p,walking=false){
 const r=t*2,h=inhale(r-.08),head=inhale(r-.18)
 const drop=walking?wave(t*2+.15):0,slow=sin(TAU*(t+.4))
 let l=(walking?16:21)-h*5.2+slow*1.35+drop*1.8
 Object.assign(p,{lean:l,tilt:(walking?5.4:20)-head*(walking?5:12)+3*slow+drop*1.25,neckX:10+3*slow,neckY:12-3*head,air:3.3*h,
   bounce:9-14*inhale(r-.15)+5*wave(r-.33)+drop*6,sway:4+2*wave(r-.19),yaw:-11+4*slow,pelvis:l*.13-3,
   a:walking?[-4.5+7.5*cyc(t+.015)+1.4*head,19+7.8*cyc(t-.052)+1.8*drop,13.3+6.6*cyc(t-.075)+1.9*drop,.08+.025*cyc(t-.04)]:[-5.7+1.6*slow+2.7*head,15.2+1.8*head-1.2*slow,9.3+2.4*inhale(r-.23)-slow,.052],
   b:walking?[13-9*cyc(t+.024)-2.5*h,37-14*cyc(t-.045)+3*drop,29-14*cyc(t-.07)+3*drop,.16]:[6+2.4*head,29+5*h,23+5*h,.14],
   eye:walking?max(.10+.07*(1-head),blink(t,.71,.12)):max(.2+.17*(1-head),blink(t,.327,.15),blink(t,.86,.08)),
   pant:.22+.7*inhale(r-.24),sternum:[2*h,-10*h]})
 
 return p
}
function retreat(t,tired=false){
 t=phase(t)
 const r=wave(t*2-.34),v=cyc(t+.024)
 const h=(tired?768:809)+r*(tired?23:22)+(tired?-17*wave(t-.14):0)
 const p={n:step(t,h,tired,false),f:step(t,h,tired,true),y:h,x:tired?11*wave(t-.23):4*wave(t*2-.18)}
 if(tired)return tiredTop(t,p,true)
 return Object.assign(p,{lean:4+2.2*wave(t*2+.14),yaw:11*cyc(t-.04),tilt:-2+1.5*wave(t*2-.1),bounce:9*wave(t*2-.21),sway:3*wave(t*2-.17),
  a:[5+24*v,42+25*cyc(t-.046),36+26*cyc(t-.075),.55+.18*v],
  b:[11-22*v,61-27*cyc(t-.046),58-28*cyc(t-.08),.53-.15*v],eye:0,air:1+sin(t*TAU)})
}
function tired(t){
 t=phase(t)
 const y=773+11*inhale(t*2)+6*wave(t+.13),x=-29+12*wave(t-.14)
 return tiredTop(t,{n:foot(-210-x,y,7),f:foot(120-x,y,0),x,y})
}
function crouch(t){
 const b=t<.29?0:t>.76?1:(t-.29)/.47
 const a=inhale(b),lag=inhale(phase(b-.1))-.087
 const p=key(t,[put(0,neutral),put(.037,neutral),
  [.105,11,4,9,3,-4,[11,37,29,.1],[16,41,33,.11]],
  [.18,25,5,21,5,-12,[11,75,60,.2],[26,87,72,.19]],
  [.25,34,6,25,9,-11,[-8,90,68,.16],[11,103,84,.18]],
  [.315,29,3,7,5,-10,[-13,88,68,.18],[7,100,81,.16]],
  [.50,28,-1,-1,6,-9,[-16,89,71,.18],[5,102,83,.17]],
  [.724,29,3,7,5,-10,[-13,88,68,.18],[7,100,81,.16]],
  [.781,32,5,14,9,-10,[-11,90,62,.23],[12,102,81,.22]],
  [.851,26,2,17,8,-9,[6,63,51,.38],[17,79,68,.22]],
  [.943,3,-2,-12,1,1,[-4,29,21,.11],[.5,35,28,.085]],
  [.975,-1,0,-2,-1,0,[-6,11,6,0],[-4.3,13,8,0]],put(1,neutral)])
 let [h,x,rX,ang,lift]=tween(t,[
  [0,neutral.y,0,-31.906,0,0],[.037,neutral.y,0,-31.906,0,0],[.105,786,-39,-84,18,28],[.18,580,-106,-353,53,77],[.23,446,-165,-536,69,21],[.262,403,-182,-558,70,0],[.32,415,-175,-558,70,0],[.55,417,-167,-558,70,0],[.73,415,-175,-558,70,0],[.78,404,-182,-558,70,0],[.812,471,-151,-502,63,18],[.87,682,-85,-280,44,65],[.947,856,-5,-47,5,5],[.975,neutral.y,0,-31.906,0,0],[1,neutral.y,0,-31.906,0,0]])
 p.y=h;p.x=x;p.n=foot(-31.906-x,h,0);p.f=foot(rX-x,h,ang,max(0,lift));p.eye=blink(t,.533,.052)
 p.air=1.7*a;p.neckX=12*ss(p.lean/30);p.neckY=11*ss(p.lean/30);p.sternum=[0,-6*a];p.bounce-=lag*4
 if(t<.037||t>=.982)return neutral
 return p
}
const distance=982
function platform(t){
 const p=key(t,[put(0,neutral),put(.07,neutral),
 [.14,14,3,11,6,-4,[-4,17,11,0.05],[1,24,17,0.08]],
 [.224,33,12,21,8,-12,[-8,31,24,0.115],[8,43,35,0.14]],
 [.26,30,7,9,4,-10,[-7,35,29,0.13],[9,46,39,0.14]],
 [.337,16,6,-14,0,-5,[-3,26,22,0.095],[7,36,31,0.125]],
 [.445,7,6,-22,1,-1,[-6,17,12,0.07],[9,26,19,0.085]],
 [.561,4,1,-25,0,-6,[-11,14,10,0.085],[11,29,25,0.1]],
 [.646,9,4,-10,5,-8,[-8,18,14,0.1],[8,38,32,0.115]],
 [.713,31,11,29,8,-13,[-5,30,22,0.16],[8,45,34,0.16]],
 [.76,35,12,15,12,-11,[-8,37,29,0.15],[6,46,39,0.17]],
 [.844,17,1,-7,7,-4,[-7,27,22,0.1],[4,32,28,0.11]],
 [.931,2,-2,-8,0,1,[-4.6,14,10,0.04],[-2.8,16,12,0.05]],
 put(.978,neutral),put(1,neutral)])
 const [h,x]=tween(t,[[0,neutral.y,0],[.07,neutral.y,0],[.14,774,-38],[.218,581,-109],[.26,633,-102],[.334,729,-51],[.387,725,-23],[.475,614,17],[.556,386,47],[.643,-86,78],[.705,-414,42],[.745,-468,19],[.806,-357,52],[.88,-184,94],[.963,neutral.y-distance,110],[1,neutral.y-distance,110]])
 p.y=h;p.x=x
 const a=tween(t,[[0,...neutral.n,...neutral.f],[.18,39,-24,0,39,-24,0],[.241,59,-40,4,50,-59,26],[.297,48,-34,19,32,-51,47],[.377,36,-26,45,17,-56,70],[.465,32,-23,54,4,-42,64],[.55,25,-14,48,3,-30,59],[.608,18,-7,25,3,-22,39],[.659,24,-14,8,10,-32,26],[.73,63,-53,0,41,-77,35],[1,...neutral.n,...neutral.f]])
 const blend=(v,q,r)=>v.map((n,k)=>lerp(n,q[k],r))
 if(t<.35){
  let q=ss((t-.203)/.129)
  p.n=blend(foot(-32-x,h,0),a.slice(0,3),ss((t-.238)/.112));p.f=blend(foot(-32-x,h,0),a.slice(3),ss((t-.236)/.114))
 }else{
  const v=ss((t-.588)/.058),w=ss((t-.6)/.046)
  const f=tween(t,[[.58,-113,23,86],[.684,-130,21,15],[.749,-133,19,0],[.81,-93,15,13],[.93,57,3,12],[.963,78.094,0,0],[1,78.094,0,0]])
  const elevated=h+distance
  p.n=blend(a.slice(0,3),foot(78.094-x,elevated,0),v)
  p.f=blend(a.slice(3),foot(f[0]-x,elevated,f[1],f[2]),w)
 }
 if(t<.07)return neutral
 if(t>.966)return {...neutral,x:110,y:neutral.y-distance}
 return p
}
module.exports={retreat,tired,crouch,platform,distance}
