const {jump}=require('./air.cjs')
const {setup,act,R,add,off,rot,lerp,clamp,arm,limb}=require('./torso.cjs')
const {initHeads,head}=require('./spinhead.cjs')
const {drawArm}=require('./arm.cjs')
const {ss,tween}=require('./motion.cjs')
const {pens,Q,C,lower,colors,orient,at,mix,absPt:plus}=require('./giro.cjs')
const {sin,cos,hypot,atan2,acos,abs,min,max,sqrt}=Math
const sk='#FAEBD4',sh='#E2B7A0',dk='#CC947A',ln='#1D0304',pl='#906B72',half='#805A63',dark='#704951'
async function initSpin(){await initHeads()}
const comp=(yaw)=>{
 const s=sin(yaw*R),c=cos(yaw*R),side=s<0?-1:1,phi=acos(clamp(c,-1,1))/(22.5*R)
 const j=min(7,Math.floor(phi)),v=phi-j
 const k=(...p)=>lerp(p[j],p[j+1],v)
 return {s,c,side,phi,k}
}
const flightCount=48
const curve=[
 [0,.000],[4,.029],[8,.064],[10,.094],
 [11,.117],[12,.171],[13,.229],[14,.277],[15,.322],
 [16,.366],[17,.408],[18,.452],[19,.496],[20,.537],
 [21,.576],[22,.615],[23,.655],[24,.697],[25,.744],[26,.796],[27,.869],
 [28,.908],[30,.934],[35,.963],[41,.981],[47,1]]
function build(time){
 const f=time*(flightCount-1)
 const t=tween(f,curve)[0]
 const a=jump(17/39),b=jump(24/39)
 const [yaw,lead,lag,lean,tilt,heave]=tween(t,[
 [0,90,0,0,a.lean,a.tilt,a.bounce],[.065,90,-4,0,2,-5,9],[.135,75,-14,8,-2,-9,18],[.242,36,-21,14,-4,-6,9],[.35,-16,-15,14,-6,-2,-2],[.49,-87,-10,11,-4,6,-9],[.622,-160,-18,14,0,2,-16],[.73,-215,-14,13,5,-4,-11],[.85,-258,-8,6,6,-5,0],[.94,-270,0,0,8,2,-7],[1,-270,0,0,b.lean,b.tilt,b.bounce]])
 const [thA,shA,ftA,thB,shB,ftB]=tween(t,[
 [0,...a.n,...a.f],[.098,58,-16,48,-10,-59,80],[.23,63,-42,84,-4,-29,66],[.372,54,-55,93,0,-12,50],[.53,43,-55,92,1,-7,44],[.67,46,-46,87,1,-10,50],[.8,53,-29,68,-3,-28,61],[.915,47,-6,34,-8,-57,75],[1,...b.n,...b.f]])
 const [ur,vr,wr,ul,vl,wl,ab,ad,bc,bd]=tween(t,[
 [0,...a.a.slice(0,3),...a.b.slice(0,3),0,0,0,0],
 [.096,-58,-29,-29,25,48,38,10,9,10,7],
 [.20,-48,-22,-16,21,35,34,41,38,28,30],
 [.34,-23,-10,-6,8,19,17,42,37,48,44],
 [.48,-22,4,0,12,24,16,24,27,26,32],
 [.60,-24,1,1,17,32,28,23,26,27,30],
 [.725,-32,-14,-13,15,30,22,44,48,53,47],
 [.834,-50,-15,-18,16,40,33,40,44,44,43],
 [.945,-52,-12,-15,15,39,30,7,9,5,10],
 [1,...b.a.slice(0,3),...b.b.slice(0,3),0,0,0,0]])
 const u=comp(yaw),h=comp(yaw+lag)
 const p={yaw,head:yaw+lead,lean,tilt,heave,u,h,t,lag}
 const power=ss(t/.29)*ss((1-t)/.26)
 p.arms=[-1,1].map((d,i)=>{
   const [q,v,w,r,l]=i?[ul,vl,wl,bc,bd]:[ur,vr,wr,ab,ad]
   const shoulder=[u.c*d*126-16*u.s+u.s*u.s*d*9,-424+d*4*u.s]
   const s=rot(shoulder,lean)
   const vec=(q,r,len)=>[len*(sin(q*R)*cos(r*R)*u.s+d*sin(r*R)*u.c),len*cos(q*R)*cos(r*R)]
   const e=add(s,vec(q,r,211)),wrist=add(e,vec(v,l,205))
   const V=vec(w,l*.85,1),ang=atan2(V[0],V[1])/R
   return {s,e,w:wrist,angle:ang,curl:.045+.12*power,far:false,mirror:(u.c*d+u.s)<0,level:ss((d*u.s-.05)/.84),d}
 })
 p.feet=[-1,1].map((d,i)=>{
   const [q,v,z]=i?[thB,shB,ftB]:[thA,shA,ftA]
   const start=[d*79*h.c,0]
   const knee=add(start,[sin(q*R)*344*h.s+h.c*d*33*power,cos(q*R)*344])
   const A=add(knee,[sin(v*R)*424*h.s-h.c*d*27*power,cos(v*R)*424])
   const dir=sin((yaw+lag+5*d*power)*R)
   return {back:h.c<0,ank:z,h:start,k:knee,x:A[0],y:A[1],dir,angle:z*abs(dir),side:h.c*d<0?-1:1,depth:ss((d*h.s-.1)/.87),d}
 })
 p.x=-10*sin(2*Math.PI*time)
 p.y=lerp(a.y,b.y,time)+4*time*(1-time)*790
 if(t<.095||t>.905){
   const base=t<.5?a:b
   p.yaw=t<.5?90:-270
   p.profile={...base,x:p.x,y:p.y,lean,tilt,bounce:heave,a:[ur,vr,wr,.045],b:[ul,vl,wl,.08],n:[thA,shA,ftA],f:[thB,shB,ftB]}
   if(f>=28){
     const x=p.profile
     const relax=tween(f,[[28,0,0,0,0,0,0,0,0,0,0],[32,-2,-2.5,-4,-1,8,7,-4,-5,2,1],[37,-3,-3,-6,3,7,9,-7,-9,6,6],[42,-1,-1.7,-3,2,4,6,-3,-6,3,3],[47,0,0,0,0,0,0,0,0,0,0]])
     x.lean+=relax[0];x.tilt+=relax[1];x.bounce+=relax[2]
     x.n[0]+=relax[3];x.n[1]+=relax[4];x.f[1]+=relax[5]
     x.a[0]+=relax[6];x.a[1]+=relax[7];x.a[2]+=relax[7]*.8;x.n[2]+=relax[8];x.f[2]+=relax[9]
   }
   if(!time||time>=1)p.profile=base
 }
 return p
}
function torso(g,p){
 const {path,fill,stroke}=pens(g)
 const {u,lean,heave:dy}=p,{k,side,phi}=u
 g.save();g.rotate(lean*R);g.scale(side,1)
 const face=head(g,p.head*side,(p.tilt-lean)*side)
 const N=face.left,B=face.right,cl=[k(-75,-65,-68,-51,-25,-33,-53,-75,-86),-478],cr=[k(75,63,59,46,57,51,63,70,86),-478]
 const sl=[k(-127,-126,-102,-72,-40,-49,-106,-123,-127),-462],sr=[k(127,122,105,79,76,105,113,123,127),-462]
 const far=side>0?1:0
 const width=ss((abs(u.c)-.7)/.24)
 const farS=rot(p.arms[far].s,-lean)
 const joint=u.c>0?sr:sl
 joint[0]=lerp(joint[0],farS[0]*side,width)
 joint[1]=lerp(joint[1],farS[1]-52.7,width)
 const lp=[k(-129,-117,-100,-88,-68,-68,-76,-88,-116),k(-350,-344,-318,-322,-328,-316,-312,-302,-310)]
 const rp=[k(129,126,133,117,112,113,121,125,116),-342]
 const a=[k(-91,-77,-57,-54,-34,-36,-60,-77,-92),-232+dy*.21],b=[k(91,100,114,115,111,113,113,104,92),-232+dy*.21]
 const l=[k(-83,-67,-43,-35,-28,-31,-45,-63,-83),-188]
 const r=[k(83,95,111,108,105,103,112,98,83),-188]
 const L=[k(-132,-115,-105,-96,-97,-119,-134,-147,-132),-100]
 const D=[k(132,136,140,126,119,124,130,131,132),-100]
 const chestL=[Q(plus(N,1,42),cl),Q(plus(cl,-14,7),sl),Q(plus(sl,-24,47),lp),Q(plus(lp,3,44),a),Q(plus(a,9,23),l),C(plus(l,0,29),plus(L,12,-32),L)]
 const chestR=[Q(plus(B,-1,42),cr),Q(plus(cr,14,7),sr),Q(plus(sr,24,47),rp),Q(plus(rp,-3,44),b),Q(plus(b,-9,23),r),C(plus(r,0,29),plus(D,-12,-32),D)]
 const body=path(N,...chestL,[-47,-31],[57,-31],D,C(plus(D,-12,-32),plus(r,0,29),r),Q(plus(b,-9,23),b),Q(plus(rp,-3,44),rp),Q(plus(sr,24,47),sr),Q(plus(cr,14,7),cr),Q(plus(B,-1,42),B),'z')
 const edge=()=>{
  for(const [which,X,segments,Z,F] of [[-1,N,chestL,lp,sl],[1,B,chestR,rp,sr]]){
   if(which*u.c<=0||width<.01){stroke(ln,3.3,X,...segments);continue}
   stroke(ln,3.3,X,...segments.slice(0,2))
   g.save();g.globalAlpha*=1-width
   stroke(ln,3.3,F,segments[2])
   g.restore()
   const join=plus(Z,-which*5,-47)
   if(u.c<0){const mid=mix(F,plus(F,24*which,47),.51),tail=mix(plus(F,24*which,47),Z,.51);stroke(ln,3.2,mix(mid,tail,.51),Q(tail,Z))}
   stroke(ln,3.3,Z,...segments.slice(3))
   fill(ln,Z,Q(plus(join,which*2,16),join),Q(plus(join,which*1,26),plus(Z,3*which,2)))
  }
 }
 fill(sk,body)
 g.save();g.clip(body)
 fill(sh,lp,C(plus(lp,35,56),plus(a,16,7),plus(l,0,22)),plus(l,-29,22))
 fill(sh,a,Q([0,-235+dy*.3],b),plus(b,-10,9),Q([13,-226+dy*.3],plus(a,3,12)))
 if(phi<3.42){
  const n=k(0,44,90,101,110,110,110,110,110)
  fill(sh,[n,-177],[n+5,-162,n,-151],[n-5,-161,n,-177])
  fill(ln,[n,-171],[n+2,-165,n,-157],[n-2,-164,n,-171])
  const clav=k(0,33,64,76,92,92,92,92,92)
  fill(sh,plus(cl,6,10),[clav-36,-465,clav-15,-465],[clav-7,-461],[clav-18,-460,...plus(cl,6,10)])
 }else if(phi>5.45){
  const x=k(-85,-85,-85,-85,-85,-76,-52,-24,0)
  fill(sh,[x,-429],[x-8,-392,x+1,-350],[x-1,-402,x,-429])
  fill(sh,[x,-295],[x+5,-222,x,-195],[x-4,-209,x,-295])
 }
 g.restore()
 edge()
 const back=ss((phi-3.7)/1.8)
 const m=[k(0,27,60,78,-14,-47,-38,-24,0),-262+dy*.14]
 const strip=path(lp,C(plus(lp,22,25),plus(m,-52,-22),m),Q(plus(rp,-12,48),rp),Q(plus(rp,-3,44),b),Q([0,-247+dy*.22],a),Q(plus(lp,3,44),lp),'z')
 fill(half,strip);stroke(ln,2.7,strip)
 const point=(x,y)=>[x,y+dy]
 const av=k(0,48,97,135,166,178,180,180,180)
 const f=k(0,45,103,155,200,189,157,122,116)
 if(phi<6.95){
  const A=point(k(-104,-57,-14,34,80,81,69,67,65),k(-405,-404,-419,-402,-385,-376,-373,-372,-372)-dy*.58)
  const Y=point(k(104,116,165,191,200,194,163,141,127),k(-405,-392,-368,-338,-332,-338,-355,-355,-355)-dy*.25)
  const V=point(k(0,51,111,166,200,193,170,136,110),k(-290,-305,-298,-302,-321,-312,-322,-315,-315))
  const E=point(k(141,160,197,196,201,198,181,137,123),-322)
  const U=point(k(-65,-11,32,70,111,122,101,91,79),-242)
  const M=point(k(0,48,103,133,135,136,119,89,85),k(-256,-268,-251,-243,-241,-239,-246,-238,-239))
  const S=point(k(65,102,146,153,132,137,129,117,112),-243)
  const upper=path(plus(N,18,59),A,C(plus(A,-17,35),plus(U,-27,-25),plus(U,8,-29)),plus(M,0,-28),plus(S,-13,-23),C(plus(S,19,-22),plus(E,-6,32),E),C(plus(E,0,-63),plus(cr,41,31),cr))
  fill(sk,upper)
  const down=path(cr,C(plus(cr,41,31),plus(E,0,-63),E))
  if(phi>1.47)stroke(ln,3.1,down)
  const inner=k(65,60,45,27,12,0,0,0,0),inner2=k(65,39,19,8,0,0,0,0)
  const ax=plus(A,k(-2,1,18,16,16,9,0,0,0),k(68,65,58,66,34,32,28,24,24))
  const ay=plus(Y,k(2,21,25,6,0,1,1,0,0),k(68,53,35,18,5,6,5,5,5))
  const edge=k(-138,-106,-93,-69,-51,-53,-57,-54,-55)
  const end=point(edge,k(-330,-304,-305,-289,-271,-277,-277,-277,-277)-dy*.63)
  const center=point(k(0,42,83,128,157,153,153,153,153),-398)
  if(phi<3.38){
   fill(sh,V,Q(plus(V,-13,-4),plus(V,-13,-25)),plus(V,0,-16),plus(V,13,-24),plus(V,9,2))
   fill(ln,center,C(plus(center,21,24),plus(V,12,-16),V),C(plus(V,8,-11),plus(center,21,30),center))
  }
  const top=path(A,C(ax,plus(V,-inner,0),V),C(plus(V,inner2,0),ay,Y),Q(plus(E,-1,-11),E),C(plus(E,3,48),plus(S,k(55,51,41,38,45,42,34,32,30),3),S),Q(plus(M,21,3),M),Q(plus(M,-23,6),U),C(plus(U,-62,0),plus(end,3,35),end),C(plus(end,k(13,12,57,88,108,88,52,48,48),13),plus(A,k(-9,-7,6,31,42,19,7,6,6),52),A),'z')
  fill(pl,top)
  g.save();g.clip(top)
  fill(half,plus(end,-14,-26),C(plus(end,22,58),plus(U,10,0),plus(M,0,-25)),C(plus(S,33,-16),plus(E,1,10),plus(E,16,-32)),plus(E,20,147),plus(end,-3,121))
  fill(dark,plus(end,0,81),Q(plus(M,-11,-6),plus(M,0,-13)),Q(plus(S,42,4),plus(E,14,52)),plus(E,10,141),plus(end,-15,135))
  g.restore();stroke(ln,2.65,top)
  if(phi<5){
   const P=path(cl,C(plus(cl,22,-4),plus(A,-15,-29),A));stroke(ln,5,P);stroke(half,1.8,P)
   if(phi<1.6){const T=path(cr,Q(plus(cr,8,5),Y));stroke(ln,5,T);stroke(half,1.8,T)}
  }
 }
 if(phi>5.00){
  const x=k(-84,-84,-84,-84,-84,-42,-37,-21,0)
  const left=plus(lp,0,24),right=plus(rp,0,19)
  const end=plus(m,0,2)
  const cape=path(N,...chestL.slice(0,3),left,Q(plus(left,15,23),end),Q(plus(rp,-6,40),right),rp,Q(plus(sr,24,47),sr),Q(plus(cr,14,7),cr),Q(plus(B,-1,42),B),'z')
  g.save();g.clip(body);fill(sk,cape)
  const line=path(left,Q(plus(left,15,23),end),Q(plus(rp,-6,40),right));stroke(ln,2.8,line)
  const band=path(plus(cl,12,0),Q([cl[0]-11,-390],[x-51,-257]))
  const band2=path(plus(cr,-9,4),Q([cr[0]-8,-427],[x+49,-255]))
  for(const s of [band,band2]){stroke(ln,6.1,s);stroke(half,2.8,s)}
  fill(sh,[x,-429],[x-8,-392,x+1,-350],[x-1,-402,x,-429])
  g.restore()
  edge()
  g.save();g.clip(body);fill(pl,[x-12,-265],[x+11,-265],[x+10,-242],[x-11,-241],'z')
  stroke(ln,2.1,[x-12,-265],[x+11,-265],[x+10,-242],[x-11,-241],'z');g.restore()
 }
 face.paint()
 g.restore()
}
function belt(p){
 const {u,h,lean}=p,{k,side}=u
 let L=rot([k(-132,-115,-105,-96,-97,-119,-134,-147,-132)*side,-100],lean)
 let D=rot([k(132,136,140,126,119,124,130,131,132)*side,-100],lean)
 if(side<0)[L,D]=[D,L]
 const v=abs(h.s),f=ss((v-.52)/.48),sign=h.s*(h.c>=0?1:-1)<0?-1:1
 const tip=[sign*92*v*(1-f*.82),lerp(32,-111,f)]
 const mid=[tip[0]*.62,lerp(-51,-122,f)]
 return {L,D,v,f,sign,tip,mid}
}
function volume(p,d,near){
 const {L,D,v,f,sign,tip,mid}=belt(p)
 const loc=d.d*p.h.c
 return (side,T)=>{
   const W=side<0?L:D
   const outer=loc*side>0
   const amount=outer?1:ss((.56-abs(loc))/.56)
   const ctrlA=[lerp(tip[0],W[0],.4),tip[1]-lerp(63,0,f)]
   const ctrlB=[lerp(W[0],mid[0],.33),W[1]+lerp(17,-15,f)]
   const aa=mix(tip,ctrlA,amount),bb=mix(ctrlA,ctrlB,amount),cc=mix(ctrlB,W,amount)
   const start=mix(mix(aa,bb,amount),mix(bb,cc,amount),amount)
   start[1]-=(1-amount)*5
   if(!near&&abs(loc)<.5&&loc*side<=0)start[0]*=1-.18*ss((v-.82)/.18)
   const H=T(side*(96+3*amount),112)
   const end=T(55*side,307)
   const target=T(side*94,148)
   const from=mix(mix(start,H,.36),plus(start,side*(36+13*v),54),amount)
   const ctrl=mix(T(side*90,41),T(side*(113+14*v),38),amount)
   const next=mix(H,target,1.52)
   const last=T(66*side,234)
   const leading=ss((side*(d.k[0]-d.h[0])-65)/150)
   const f0=mix(start,end,.24),f1=mix(start,end,.52)
   const h1=mix(H,mix(start,end,.47),leading)
   const f2=plus(mix(start,end,.17),7*side,24)
   const f3=plus(mix(start,end,.32),-4*side,2)
   return [start,mix(from,f2,leading),mix(ctrl,f3,leading),h1,mix(next,plus(mix(start,end,.64),8*side,-1),leading),mix(last,plus(mix(start,end,.91),side*5,-3),leading),end]
 }
}
function hips(g,p){
 const {path,fill,stroke}=pens(g)
 const {L,D,v,f,sign,tip,mid}=belt(p)
 const top1=mix(L,mid,.33),top2=mix(D,mid,.33)
 const A=[top1[0],L[1]+lerp(12,-34,f)],B=[lerp(mid[0],L[0],.4),mid[1]]
 const E=[lerp(mid[0],D[0],.4),mid[1]],F=[top2[0],D[1]+lerp(12,-34,f)]
 const top=[C(A,B,mid),C(E,F,D)]
 const rim=path(L,...top)
 const d=lerp(7,0,f)
 const lower=(z,dir,control)=>[lerp(tip[0],z[0],.4),tip[1]-lerp(63,0,f)]
 const shape=path(L,...top,C(plus(F,0,lerp(5,11,f)),lower(D,1),plus(tip,d,0)),Q(plus(tip,0,4*(1-f)),plus(tip,-d,0)),C(lower(L,-1),plus(A,0,lerp(5,11,f)),L),'z')
 fill(sk,L,[0,-169,...D],C(plus(F,0,8),lower(D,1),plus(tip,d,0)),plus(tip,-d,0),C(lower(L,-1),plus(A,0,8),L))
 fill(pl,shape);stroke(ln,2.7,shape);stroke(ln,4,rim);stroke(half,1.3,rim)
}
const hand=(g,p,i)=>{
 const c=p.arms[i].level
 const {s,e,w}=p.arms[i]
 const length=hypot(e[0]-w[0],e[1]-w[1])
 const B=orient(e,w,length)
 const {path}=pens(g)
 const fore=path(B(-33,0),C(B(-33,-39),B(32,-40),B(32,0)),C(B(32,.11*length),B(40,.19*length),B(39,.35*length)),C(B(38,.56*length),B(22,.86*length),B(23,length)),C(B(23,length+30),B(-23,length+30),B(-23,length)),C(B(-23,length*.86),B(-37,length*.57),B(-38,length*.37)),C(B(-39,length*.22),B(-33,length*.1),B(-33,0)),'z')
 let topShape,armShape
 const proxy=new Proxy(g,{get(t,k){if(["stroke","fill","clip"].includes(k))return (target,...rest)=>{if(k==="stroke"){if(!topShape){
 topShape=target
 const mag=ss((abs(p.u.c)-.7)/.25)
 if(mag>0&&i===(p.u.s>0?0:1)){
 const mid=rot(s,-p.lean),sign=mid[0]<0?-1:1,center=rot([mid[0]-sign*40,mid[1]-16],p.lean)
 t.save();t.beginPath();t.rect(-1300,-1100,2600,2500);t.ellipse(...center,18*mag,34*mag,-sign*.23,0,Math.PI*2,true)
 t.clip('evenodd');const output=t.stroke(target,...rest);t.restore();return output
 }
 }else if(!armShape)armShape=target}return t[k](target===armShape?fore:target,...rest)};const v=t[k];return typeof v==='function'?v.bind(t):v},set(t,k,v){if(k==='fillStyle')v=v===sk?colors(sk,sh,c):v===sh?colors(sh,dk,c):v;t[k]=v;return true}})
 drawArm(proxy,p.arms[i])
}
function draw(g,p){
 if(p.profile)return act(g,p.profile)
 const {fill}=pens(g)
 g.save();g.translate(p.x,-p.y);g.lineCap=g.lineJoin='round'
 const far=p.u.s>0?1:0,fleg=p.h.s>0?1:0
 hand(g,p,far)
 p.feet.forEach((f,i)=>f.exterior=volume(p,f,i!==fleg))
 torso(g,p)
 const {L,D,tip}=belt(p)
 fill(sk,L,D,tip)
 lower(g,p.feet[fleg])
 lower(g,p.feet[1-fleg])
 hips(g,p)
 hand(g,p,1-far)
 g.restore()
}
function spin(t){
 const p=build(t)
 return {...p,draw:g=>draw(g,p)}
}
module.exports={initSpin,spin,flightCount}

module.exports.belt=belt
