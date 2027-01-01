const {limb,arm,rot,add,lerp,clamp,off}=require('./torso.cjs')
const mix=(p,q,t=.5)=>[lerp(p[0],q[0],t),lerp(p[1],q[1],t)]
function center(p){
 const tuck=p.tuck||0
 const neck=rot([6+58*tuck,-552+78*tuck],p.lean)
 const head=add(neck,rot([3,-102],p.tilt))
 let m=[0,0],z=0
 const addMass=(u,k)=>{m[0]+=u[0]*k;m[1]+=u[1]*k;z+=k}
 addMass(head,8.2);addMass(rot([40,-290],p.lean),28);addMass(rot([9,-47],p.pelvis??0),18)
 for(let far of [false,true]){
 const a=arm(p,far),l=limb(far?p.f:p.n,far)
 addMass(mix(a.s,a.e,.44),2.65);addMass(mix(a.e,a.w,.45),1.43);addMass(off(a.w,a.angle,54),.6)
 addMass(mix(l.h,l.k,.43),12.8);addMass(mix(l.k,l.a,.42),4.8);addMass(add(l.a,rot([67,69],l.angle)),1.42)
 }
 return rot(m.map(v=>v/z),p.roll||0)
}
function balance(p,t,u,v){
 let delta=center(p),target=mix(center(u),center(v),t)
 let k=clamp(7*Math.min(t,1-t))
 p.x=(target[0]-delta[0])*k
 p.y+=(delta[1]-target[1])*k
 return p
}
module.exports={center,balance}
