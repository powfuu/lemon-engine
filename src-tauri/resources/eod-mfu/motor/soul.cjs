const {act,arm,rot,add,off,lerp,R}=require('./torso.cjs')
const {neutral,ss,tween,foot}=require('./motion.cjs')
const {draw,comp,initSpin}=require('./soulturn.cjs')
const {drawArm}=require('./arm.cjs')
const {sin,cos,hypot,min,max,PI,atan2,sqrt,abs}=Math
const TAU=2*PI
const initSoul=initSpin
const ramp=(t,a,b)=>ss((t-a)/(b-a))
function pose(t){
 const [x,y,twist,hyaw,head,lean,tilt,heave]=tween(t,[
 [0,0,neutral.y,90,90,90,0,0,0],[.052,-6,862,90,90,92,1,1,-3],
 [.09,3,830,104,96,123,3,1,9],[.16,22,848,153,141,167,1,-2,-3],
 [.214,18,855,174,174,170,-1,0,5],[.29,1,859,177,177,153,-2,2,4],
 [.38,-24,866,167,176,145,-3,4,-7],[.49,-18,862,166,175,148,-1,3,1],
 [.575,8,854,175,175,163,2,1,4],[.64,13,867,178,176,178,1,-1,-7],
 [.701,-2,870,179,174,177,-1,1,-4],[.77,-3,859,172,173,149,-2,2,4],
 [.82,-19,845,145,159,115,-2,-1,-4],[.875,-15,835,106,108,92,0,3,6],
 [.909,-11,843,90,90,90,2,4,8],[.97,1,871,90,90,90,-.55,-.8,-3],
 [1,0,neutral.y,90,90,90,0,0,0]])
 const u=comp(twist),h=comp(hyaw)
 const [a,b,c,q,r,v,fold]=tween(t,[
 [0,-4.9,12.4,8,-4.9,12.4,8,0],[.052,-7,11,6,-3,14,9,0],
 [.12,-10,5,10,19,40,29,.06],[.20,13,18,12,-7,6,8,.12],[.254,17,31,20,-8,-11,-8,.14],
 [.34,38,67,48,-12,-12,-10,.12],[.442,51,100,81,-11,-10,-6,.05],
 [.51,47,104,92,-8,-7,-4,.09],[.564,44,119,107,-7,-5,-5,.18],
 [.623,37,136,135,-11,-20,-22,.52],[.704,36,119,131,-18,-26,-20,.68],
 [.774,27,67,80,-13,-18,-17,.34],[.85,19,36,21,-4,5,0,.1],
 [.93,-9,4,-3,3,23,19,.02],[1,-4.9,12.4,8,-4.9,12.4,8,0]])
 const [nx,na,nl,fx,fa,fl]=tween(t,[
 [0,-32,0,0,-32,0,0],[.058,-32,0,0,-32,0,0],[.099,-21,14,0,-32,0,0],
 [.148,29,25,30,-32,0,0],[.21,100,2,0,-32,0,0],[.24,100,0,0,-46,5,12],
 [.31,100,0,0,-122,0,0],[.764,100,0,0,-122,0,0],[.821,100,0,0,-76,4,32],
 [.863,79,11,8,-32,0,0],[.891,38,13,26,-32,0,0],
 [.943,-32,0,0,-32,0,0],[1,-32,0,0,-32,0,0]])
 const p={x,y,lean,tilt,head,u,h,heave,twist,fold,t,armDraw:require("./soularm.cjs").drawArm}
 const A=[a,b,c,fold],B=[q,r,v,fold*.2]
 p.arms=[-1,1].map((d,i)=>{
   const [q,v,w,curl]=i?B:A
   const s=rot([u.c*d*126*(.69+.31*ss((twist-103)/20))-16*u.s,-425],lean)
   const e=off(s,q,211),wr=off(e,v,205)
   return {s,e,w:wr,angle:w,curl,cup:i?0:ramp(t,.229,.39)*ramp(t,.74,.57),far:false,mirror:false,level:ss((d*u.s-.05)/.84),d}
 })
 p.feet=[-1,1].map((d,i)=>{
  const X=(i?fx:nx)-x,z=i?fa:na,lift=i?fl:nl
  const H=[d*79*h.c*(.58+.42*ss((hyaw-105)/34)),0],Y=y-107-lift-z*1.65
  const dx=X-H[0],dist=hypot(dx,Y)
  const l=(344**2+dist**2-424**2)/(2*dist)
  const r=sqrt(max(0,344**2-l**2))
  const k=[H[0]+l*dx/dist+r*h.s*Y/dist-h.c*d*19,l*Y/dist-r*h.s*dx/dist]
  const dir=sin((hyaw+d*7*h.c)*R)
  return {back:true,ank:z,h:H,k,x:X,y:Y,dir,angle:z,side:h.c*d<0?-1:1,depth:ss((d*h.s-.1)/.87),d,floor:y,lift:lift+.2}
 })
 if(twist<97){
  p.profile={x,y,lean,tilt,yaw:0,a:A,b:B,n:foot(nx-x,y,na,nl),f:foot(fx-x,y,fa,fl),bounce:heave,eye:ramp(t,.865,.877)*ramp(t,.915,.901)}
  if(t===0||t===1)p.profile=neutral
 }
 return p
}
function soul(g,t,effects=true){
 const p=pose(t);draw(g,p);if(effects)require('./soulflame.cjs').effects(g,t,p,pose)
}
module.exports={initSoul,soul,pose}
