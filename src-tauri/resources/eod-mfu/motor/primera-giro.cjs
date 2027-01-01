const sharp=require('sharp')
const {Path2D,loadImage}=require('@napi-rs/canvas')
const {drawArm}=require('./arm.cjs')
const {tween,ss}=require('./motion.cjs')
const {rot,add,clamp,lerp,R}=require('./torso.cjs')
const {sin,cos,hypot,atan2,abs,min,max,round}=Math
const skin='#FAEBD4',shade='#E2B7A0',deep='#CC947A',ink='#1D0304',plum='#906B72',half='#805A63',dark='#704951'
const necks=[[481,445,518],[473,436,509],[466,425,502],[467,427,503],[470,437,517]]
let heads
async function prepare(){
 if(heads)return
 heads=await Promise.all(['000','022-5','045','067-5','090'].map(async name=>loadImage(await sharp(require('node:path').join(__dirname,'../referencias/individuales/MFU-Pose-'+name+'.webp')).extract({left:350,top:159,width:260,height:243}).resize(520,486).png().toBuffer())))
}
const mix=(p,q,t)=>[lerp(p[0],q[0],t),lerp(p[1],q[1],t)]
const absPt=(p,x,y)=>[p[0]+x,p[1]+y]
const orient=(p,q,ref=1)=>{
 const x=q[0]-p[0],y=q[1]-p[1],S=hypot(x,y)
 return (u,v)=>[p[0]+u*y/S+v*x/ref,p[1]-u*x/S+v*y/ref]
}
const at=(p,deg,flip=1)=>(x,y)=>add(p,rot([flip*x,y],deg))
const colors=(a,b,t)=>t<.001?a:t>.999?b:'#'+[1,3,5].map(i=>round(lerp(parseInt(a.slice(i,i+2),16),parseInt(b.slice(i,i+2),16),t)).toString(16).padStart(2,'0')).join('')
function pens(g){
 const path=(p,...items)=>{
  const P=new Path2D()
  P.moveTo(...p)
  for(const a of items){
   if(a==='z')P.closePath()
   else if(a.length===6)P.bezierCurveTo(...a)
   else if(a.length===4)P.quadraticCurveTo(...a)
   else P.lineTo(...a)
  }
  return P
 }
 const stroke=(c,w,p,...args)=>{
  const P=p instanceof Path2D?p:path(p,...args)
  g.lineWidth=w;g.strokeStyle=c;g.stroke(P);return P
 }
 const fill=(c,p,...args)=>{
  const P=p instanceof Path2D?p:path(p,...args)
  g.fillStyle=c;g.fill(P);return P
 }
 return {path,fill,stroke}
}
const Q=(a,b)=>a.concat(b)
const C=(a,b,c)=>a.concat(b,c)
function upper(g,p){
 const {fill,stroke,path}=pens(g)
 const {lean,head,tilt,twist,heave,roll}=p
 const side=twist<0?-1:1,view=abs(twist),j=min(3,Math.floor(view)),f=view-j
 const val=(...a)=>lerp(a[j],a[j+1],f)
 const key=(...a)=>[val(...a.map(v=>v[0])),val(...a.map(v=>v[1]))]
 const a=round(abs(head)),hs=(head<0?-1:1)*side
 const [ref,lx,rx]=necks[a]
 const H=at([val(0,0,-1,0,6)+(abs(head)-a)*24*hs,-552],(tilt-lean)*side,hs)
 const n1=H((hs>0?lx+1:rx-2)-ref,16),n2=H((hs>0?rx-2:lx+1)-ref,16)
 const a1=key([-80,-482],[-68,-489],[-60,-491],[-44,-478],[-24,-484])
 const a2=key([80,-482],[70,-488],[66,-484],[50,-478],[41,-467])
 p.neck=[n1,n2].map(n=>rot([side*n[0],n[1]],lean))
 p.top=[a1,a2].map(n=>rot([side*n[0],n[1]],lean))
 const ls=key([-132,-459],[-123,-459],[-107,-463],[-72,-467],[-43,-453])
 const rs=key([132,-459],[120,-456],[101,-452],[85,-442],[60,-435])
 const cen=rot(p.arms[side>0?0:1].s,-lean)
 const shoulder=[cen[0]*side,-431]
 const lpit=absPt(key([-121,-333],[-110,-334],[-100,-322],[-84,-318],[-76,-318]),roll*.46*side,heave*.46)
 const rpit=key([121,-372],[124,-362],[130,-348],[125,-333],[121,-331])
 const lb=key([-96,-232],[-75,-236],[-55,-236],[-41,-237],[-34,-240])
 const rb=key([96,-232],[110,-236],[123,-236],[125,-237],[111,-240])
 const lw=key([-84,-185],[-68,-185],[-40,-185],[-26,-185],[-34,-185])
 const rw=key([84,-185],[103,-185],[120,-185],[119,-185],[106,-185])
 const lhip=key([-132,-100],[-116,-104],[-108,-109],[-101,-99],[-97,-89])
 const rhip=key([132,-100],[141,-100],[149,-100],[143,-100],[120,-89])
 g.save()
 g.rotate(lean*R)
 g.scale(side,1)
 const left=path(shoulder,Q(absPt(lpit,0,-53),lpit),Q(absPt(lpit,5,45),lb),C(absPt(lb,10,19),absPt(lw,5,-12),lw),C(absPt(lw,-5,18),absPt(lhip,12,-24),lhip))
 const right=path(n2,Q(absPt(n2,-1,27),a2),Q(absPt(a2,33,6),rs),Q(absPt(rs,22,35),rpit),Q(absPt(rpit,-5,45),rb),C(absPt(rb,-10,19),absPt(rw,-5,-12),rw),C(absPt(rw,5,18),absPt(rhip,-12,-24),rhip))
 const body=path(n1,[n1[0],n1[1]+49],shoulder,Q(absPt(lpit,0,-53),lpit),Q(absPt(lpit,5,45),lb),C(absPt(lb,10,19),absPt(lw,5,-12),lw),C(absPt(lw,-5,18),absPt(lhip,12,-24),lhip),[-10,-18],[14,-18],rhip,C(absPt(rhip,-12,-24),absPt(rw,5,18),rw),C(absPt(rw,-5,-12),absPt(rb,-10,19),rb),Q(absPt(rpit,-5,45),rpit),Q(absPt(rs,22,35),rs),Q(absPt(a2,33,6),a2),Q(absPt(n2,-1,27),n2),'z')
 fill(skin,body)
 g.save();g.clip(body)
 if(!a)fill(shade,H(-28,14),Q(H(0,51),H(28,14)),H(20,8),H(-17,5))
 else{
 fill(shade,H(rx-ref-13-a*1.1,14),H(rx-ref+1,36),H(rx-ref+1,9))
 fill(shade,H(lx-ref,14),H(lx-ref,33),H(lx-ref+7,16))
 }
 fill(shade,lb,C(absPt(lb,21,12),absPt(lw,8,-11),absPt(lw,11,8)),Q(absPt(lb,9,-8),absPt(lb,26,-2)),Q([val(0,57,79,88,102),-236],absPt(rb,-4,23)),absPt(rb,11,-38),absPt(lb,0,-29))
 const navel=val(0,54,93,108,119)
 if(view<3.6){
 fill(shade,[navel,-180],[navel+7,-156,navel+1,-147],[navel-6,-154,navel,-180])
 fill(ink,[navel,-174],[navel+2,-163,navel,-156],[navel-2,-164,navel,-174])
 }
 const collar=val(0,35,61,81,93)
 fill(shade,absPt(a1,-1,13),[collar-28,-463,collar-20,-468],[collar-7,-461],[collar-31,-465,...absPt(a1,-1,18)])
 if(view<=2.1)fill(shade,absPt(a2,1,13),[collar+21,-466,collar+15,-468],[collar+5,-461],[collar+27,-465,...absPt(a2,1,18)])
 g.restore()
 stroke(ink,3.35,left);stroke(ink,3.35,right)
 const chest=(P,k=1)=>absPt(P,k*roll*side,k*heave)
 const l=chest(key([-105,-398],[-51,-413],[-17,-404],[56,-408],[92,-408]),.38)
 const r=chest(key([105,-398],[107,-410],[140,-408],[173,-384],[195,-337]),.67)
 const valley=chest(key([0,-290],[52,-308],[116,-300],[164,-305],[202,-321]))
 const d=lpit
 const e=chest(key([140,-317],[160,-318],[190,-319],[202,-321],[202,-321]))
 const u=chest(key([-59,-240],[-5,-249],[38,-243],[83,-239],[112,-239]),.84)
 const v=chest(key([59,-240],[98,-249],[128,-243],[142,-239],[128,-239]),.84)
 const m=chest(key([0,-254],[56,-263],[109,-247],[119,-244],[113,-239]),.86)
 const leftShade=chest(key([-48,-315],[-8,-319],[42,-311],[80,-308],[88,-303]))
 const rightShade=chest(key([48,-315],[94,-319],[145,-311],[183,-308],[195,-308]))
 const bl=lb,br=rb
 const skinShape=path(absPt(n1,9,65),[...absPt(l,-7,-13),l[0]-6,l[1]+25],absPt(d,22,12),[...absPt(d,6,56),...u],v,[...absPt(e,1,65),...e],Q(absPt(e,-1,-30*min(1,4.35-view)),r),Q(absPt(a2,29,25),a2))
 fill(skin,skinShape)
 const c0=chest([val(0,31,53,102,151),val(-385,-402,-416,-419,-360)],.64)
 const c1=chest([val(-2,56,113,156,183),val(-342,-346,-358,-370,-336)],.84)
 const c2=chest([val(0,67,127,178,197),val(-294,-309,-300,-307,-322)])
 const rightInner=val(47,31,24,17,0)
 const leftInner=val(66,50,45,33,8)
 const L=absPt(l,val(-15,-4,6,14,34),val(66,94,63,61,42))
 const R1=absPt(r,val(15,26,38,34,5),val(66,59,68,65,11))
 const cup=path(l,C(L,absPt(valley,-leftInner,0),valley),C(absPt(valley,rightInner,0),R1,r))
 const armpit=d;const below=path(bl,Q([val(-3,48,72,95,111),-252+heave*.56],br),mix(e,r,.07),absPt(m,0,-12),d,armpit,Q(absPt(lpit,5,45),bl))
 fill(half,below)
 stroke(ink,2.7,d,armpit,Q(absPt(lpit,5,45),bl),Q([val(-3,48,72,95,111),-252+heave*.56],br))
 fill(shade,absPt(leftShade,-11,0),Q(absPt(valley,-10,4),mix(c0,valley,.52)),Q(absPt(valley,1,-1),absPt(rightShade,2,7)),Q(absPt(valley,rightInner,20),absPt(valley,0,16)),Q(absPt(valley,-leftInner,12),absPt(leftShade,-11,0)))
 if(view<3.35)fill(ink,c0,C(c1,c2,valley),C(absPt(c2,-4,-1),absPt(c1,-1.7,-1),c0))
 const nearEdge=val(-28,-3,6,17,35)
 if(view>1.6){
  const b=absPt(l,-46*ss((view-1.3)/2.1),29),a0=absPt(d,26,0)
  fill(shade,a0,Q(absPt(a0,3,-34),b),Q(absPt(b,-10,32),absPt(a0,31,9)))
 }
 const top=path(l,C(L,absPt(valley,-leftInner,0),valley),C(absPt(valley,rightInner,0),R1,r),Q(absPt(e,-1,-30*min(1,4.35-view)),e),C(absPt(e,3,48),absPt(v,47,5),v),Q(absPt(m,23,3),m),Q(absPt(m,-27,6),u),C(absPt(u,-57,0),absPt(d,5,52),d),C(absPt(d,49*min(1,view),val(-59,10,14,8,7)),absPt(l,nearEdge,val(26,42,62,66,55)),l),'z')
 if(view<=1.24){g.restore();armDraw(g,p,side>0?1:0,2);g.save();g.rotate(lean*R);g.scale(side,1)}
 fill(plum,top)
 g.save();g.clip(top)
 fill(half,absPt(d,-32,-9),C(absPt(d,32,55),absPt(u,3,-4),absPt(m,0,-24)),C(absPt(v,-1,-10),absPt(e,-23,76),absPt(e,7,-24)),absPt(e,20,126),absPt(d,-31,128))
 fill(dark,absPt(d,-9,45),Q(absPt(u,-5,7),absPt(m,0,-14)),Q(absPt(v,21,5),absPt(e,12,32)),absPt(e,1,100),absPt(d,-14,116))
 g.restore()
 stroke(ink,2.55,top)
 if(view>1.24)stroke(ink,3.1,a2,Q(absPt(a2,29,25),r))
 g.save()
 g.translate(...H(0,0));g.rotate((tilt-lean)*side*R);g.scale(hs,1)
 g.imageSmoothingEnabled=true;g.imageSmoothingQuality='low'
 g.drawImage(heads[a],350-ref,-223,260,243)
 g.restore()
 g.restore()
 return ()=>{
  g.save();g.rotate(lean*R);g.scale(side,1)
  const arc=ss((view-1.9)/1.95)
  const start=p.strap?rot(p.strap,-lean):[side*a1[0],a1[1]]
  const from=[start[0]*side,start[1]]
  const strap=path(from,C(absPt(from,15+23*arc,0),absPt(l,-15*arc,-34+18*arc),l))
  stroke(ink,5.3,strap);stroke('#69444B',1.8,strap)
  if(p.farStrap){
   const f0=rot(p.farStrap,-lean),far0=[f0[0]*side,f0[1]]
   const strap2=path(far0,C(absPt(far0,8,2),absPt(r,-7,-37),r))
   stroke(ink,5.3,strap2);stroke('#69444B',1.8,strap2)
  }
  g.restore()
 }
}
function lower(g,d,body){
 const {h,k,x,y,angle,dir,depth,side}=d
 const skin0=colors(skin,shade,depth),shade0=colors(shade,deep,depth),{fill,stroke,path}=pens(g)
 const df=dir<0?-1:1,profile=abs(dir),f=ss(profile),A=[x,y]
 const T=orient(h,k,344)
 const foot=at(A,angle*df,df)
 const toe=(a,b,c,d)=>foot(lerp(a,c,f),lerp(b,d,f))
 const heal=toe(-34,4,-32,1),fore=toe(34,4,36,1)
 const p=toe(46,71,166,81),q=toe(-46,71,-47,68)
 const rows=Array.from({length:6},(_,i)=>toe(46-i*18,98+6*sin(i*.628),[156,146,135,122,107,89][i],[94,98,101,103,103,102][i]))
 const pointY=pt=>pt[1]
 const dy=d.lift?d.floor-d.lift-max(...rows.map(pointY),p[1],q[1])-3:0
 A[1]+=dy;const G=orient(k,A,424)
 for(const pt of [p,q,heal,fore,...rows])pt[1]+=dy
 const F=at(A,angle*df,df)
 const D=(a,b,c,d)=>F(lerp(a,c,f),lerp(b,d,f))
 const toePath=path(heal,C(D(-30,25,-35,31),D(-44,44,-49,48),q),C(D(-43,91,-47,97),D(-50,93,-10,102),D(-40,100,21,99)),Q(D(-36,103,55,99),rows[5]))
 for(let i=5;i>0;i--){
  const [mx,my]=mix(rows[i],rows[i-1],.5)
  toePath.quadraticCurveTo(mx+df*1,my+5,...rows[i-1])
 }
 toePath.quadraticCurveTo(...D(51,96,171,91),...p)
 toePath.bezierCurveTo(...D(47,45,138,55),...D(36,28,58,27),...fore)
 const vs1=profile*df
 const hip=absPt(h,0,-94)
 const back=body?ss((abs(body.twist)-.65)/3.35):0
 const U=(x,y)=>T(side*x,y)
 const H=body?hipPoints(body)[0]:hip
 const turn=U(99+4*back,58),mid=U(93,110)
 const s1=absPt(H,side*(30+29*back),(turn[1]-H[1])*.36)
 const s2=U(104+32*back,18)
 const s3=mix(turn,s2,-.24),s4=U(96,87)
 const left=body&&side<0,right=body&&side>0
 const thigh=path(left?mid:T(-100,46),
 ...(left?[C(s4,s3,turn),C(s2,s1,H),hip]:[C(T(-123,-57),T(-57,-101),hip)]),
 ...(right?[H,C(s1,s2,turn),C(s3,s4,mid),C(U(85,171),T(72,209),T(57,300))]:[C(T(64,-100),T(102,-63),T(102,16)),C(T(116,109),T(72,209),T(57,300))]),
 C(T(50,350),G(55,-16),G(50,32)),C(G(33+17*(1-vs1),92),G(46-20*vs1,131),G(47-15*vs1,176)),C(G(48-10*vs1,233),G(25,314),G(29,391)),
 Q(G(29,412),df>0?fore:heal),
 df>0?heal:fore,
 Q(G(-28,411),G(-28,387)),C(G(-31,317),G(-62-16*vs1,253),G(-64-15*vs1,174)),C(G(-66-14*vs1,101),G(-45,76),G(-50,35)),C(G(-55,-6),T(-52,351),T(-55,307)),left?C(T(-69,198),T(-85,165),mid):C(T(-69,198),T(-86,173),T(-100,46)),'z')
 stroke(ink,6.1,thigh);stroke(ink,5.6,toePath)
 fill(skin0,thigh);fill(skin0,toePath);stroke(skin0,5.3,mix(heal,fore,.05),mix(heal,fore,.95))
 g.save();g.clip(thigh)
 const edge=left?109+20*back:112
 const tipY=59+(left?2*back:0)
 g.save()
 if(right)g.globalAlpha*=1-.62*back
 fill(shade0,T(-edge-12,9),C(T(-edge-2,28),T(-95,tipY+1),T(-60,tipY)),C(T(-78,tipY+4),T(-87,75),T(-81,112)),C(T(-71,169),T(-56,212),T(-45,293)),C(T(-44,307),T(-45,317),T(-51,328)),Q(T(-54,311),T(-76,286)),T(-137,234),T(-145,97))
 g.restore()
 if(right&&back>0){
  g.save();g.globalAlpha*=back
  fill(shade0,U(137,0),C(U(127,34),U(98,60),U(65,61)),C(U(87,65),U(87,83),U(81,117)),C(U(71,170),U(56,224),U(49,292)),Q(U(47,305),U(53,323)),U(120,226),U(146,160))
  g.restore()
 }
 fill(shade0,G(-41,28),C(G(-42,59),G(-58-13*vs1,109),G(-48-14*vs1,190)),Q(G(-51,171),G(-45,150)),C(G(-50,216),G(-21,306),G(-22,372)),Q(G(-22,401),G(-35,423)),G(-121,245),G(-102,85),Q(G(-53,65),G(-41,28)))
 const xk=23*dir
 fill(shade0,T(xk-26+20*profile,319),C(T(xk-27+24*profile,347),G(xk+9,37),G(xk+28-8*profile,7)),Q(G(xk+4,62),G(xk-8,43)),Q(G(xk-26+9*profile,23),T(xk-26+20*profile,319)))
 g.restore()
 g.save();g.clip(toePath)
 fill(shade0,D(-48,60,-45,60),C(D(-40,112,-50,125),D(3,98,55,89),D(47,95,167,90)),D(53,110,167,125),D(-55,116,-50,128))
 for(let i=1;i<5;i++){
  const a=rows[i]
  fill(ink,a,Q(absPt(a,df*lerp(2,-3,f),-11),absPt(a,-df*(2+16*f),-18)),Q(absPt(a,df*(4-4*f),-13),absPt(a,2*df,0)))
 }
 fill(shade0,F(-20,-8),Q(F(-23,34),F(-9,41)),Q(F(-32,33),F(-20,-8)))
 g.restore()
}
function hipPoints(p){
 const view=abs(p.twist),j=min(3,Math.floor(view)),f=view-j,side=p.twist<0?-1:1
 const val=(...a)=>lerp(a[j],a[j+1],f)
 return [rot([side*val(-132,-116,-108,-101,-97),val(-100,-104,-109,-99,-89)],p.lean),rot([side*val(132,141,149,143,120),val(-100,-100,-100,-100,-89)],p.lean)]
}
function waist(g,p){
 const {fill,stroke,path}=pens(g),{twist,lean}=p
 const side=twist>=0?1:-1,v=abs(twist)/4
 const [l,r]=hipPoints(p)
 const m=[lerp(0,103,v)*side,lerp(-46,-73,v)],tip=[lerp(0,91,v)*side,lerp(37,9,v)]
 const A=absPt(l,44*side,lerp(11,-35,v))
 const B=absPt(m,-65*side,lerp(0,-19,v))
 const C0=absPt(m,61*(1-v)*side,lerp(0,2,v))
 const D=absPt(r,-31*(1-v)*side,lerp(20,3,v))
 const band=path(l,C(A,B,m),C(C0,D,r),C(absPt(r,-33*(1-v)*side,22),absPt(tip,42*side,-33),absPt(tip,8*side,0)),Q(absPt(tip,0,4),absPt(tip,-8*side,0)),C(absPt(tip,-40*side,-64),absPt(l,25*side,lerp(12,-33,v)),l),'z')
 fill(plum,band)
 g.save();g.clip(band)
 fill(half,absPt(tip,-61,-58),Q(absPt(tip,-8,19),absPt(tip,70,-58)),absPt(tip,60,8),absPt(tip,-65,9))
 g.restore()
 stroke(ink,2.8,band);stroke(ink,4.2,l,C(A,B,m),C(C0,D,r));stroke(half,1.35,l,C(A,B,m),C(C0,D,r))
}
function frame(t){

 const [x,y,lean,tilt,twist,head,heave,roll]=tween(t,[
 [0,0,806,7.07,2.4,4,4,-16,-2],[.07,39,774,6.12,2.6,3.98,3.94,-4,1],[.22,72,741,3.7,4.6,3.56,3.2,15,8],[.34,76,709,1.58,4.3,2.78,1.55,5,3],[.423,65,677,.41,1.9,1.74,-.08,4,-2],[.51,42,656,-2.14,-3,-.08,-1.79,18,-7],[.59,14,668,-4.43,-5.7,-1.87,-2.89,12,-9],[.711,-22,720,-6.58,-4.75,-3.15,-3.78,-15,-5],[.853,-36,780,-8,-2.5,-3.79,-4,-1,-3],[1,-10,831.7,-9.85,-1.42,-4,-4,-2,-8]
 ])

 const [Lh,Lk,Lv,La,Ly,Lf,Ld,Lift]=tween(t,[
 [0,0,-102,328,-510,443,90.8,1,190],[.15,-16,-128,319,-510,491,75,.97,138],[.25,-34,-167,301,-472,571,60,.85,73],[.36,-58,-206,264,-399,588,34,.5,20],[.442,-78,-232,224,-330,578,3,.08,.2],[.53,-82,-255,203,-294,567,2,-.44,.2],[.61,-75,-288,205,-246,560,16,-.76,3],[.746,-42,-312,192,-175,499,49,-.96,50],[.88,-9,-273,214,-67,504,51,-1,88],[1,0,-246,240,-121,646,26,-1,20]
 ])
 const [Rh,Rk,Rv,Ra,Ry,Rf,Rd]=tween(t,[
 [0,0,204.6,276.5,242,699,0,1],[.12,14,208,275,242,664,0,.998],[.25,36,212,267,242,606,0,.94],[.4,73,234,225,242,601,0,.65],[.505,82,262,193,245,567,0,.27],[.58,75,270,209,246,576,0,-.045],[.69,48,234,262,264,594,7,-.59],[.8,21,188,306,286,640,19,-.87],[.91,7,119,331,318,638,36,-1],[1,0,73.1,336.2,353.3,645,47.3,-1]
 ])
 const feet=[
  {side:-1,floor:y,h:[Lh,0],k:[Lk,Lv],x:La,y:Ly,angle:Lf,dir:Ld,depth:ss((t-.665)/.22),lift:Lift},
  {side:1,floor:y,h:[Rh,0],k:[Rk,Rv],x:Ra-x,y:Ry,angle:Rf,dir:Rd,depth:1-ss((t-.14)/.25),lift:.1}
 ]
 const [le,ly,lw,lh,la]=tween(t,[
 [0,102,-218,300,-271,107],[.13,77,-218,261,-291,110],[.26,27,-219,202,-318,120],[.38,-68,-226,84,-321,120],[.455,-146,-239,-31,-321,121],[.525,-223,-238,-112,-271,101],[.565,-241,-234,-136,-213,72],[.623,-222,-242,-139,-154,42],[.71,-179,-249,-159,-105,8],[.764,-123,-257,-162,-91,-8],[.84,-62,-260,-123,-111,-20],[.93,18,-249,-97,-106,-39],[1,79,-256,-90,-141,-61]
 ])
 const [re,ry,rw,rh,ra]=tween(t,[
 [0,-129,-281,-11,-113,39],[.12,-42,-239,39,-104,24],[.24,72,-233,111,-95,17],[.32,135,-253,167,-92,11],[.384,180,-251,164,-95,-7],[.465,207,-251,130,-120,-32],[.525,236,-236,138,-163,-57],[.57,213,-238,116,-241,-90],[.607,170,-237,60,-286,-109],[.68,103,-228,-55,-310,-117],[.8,7,-220,-179,-291,-110],[.92,-53,-217,-251,-236,-93],[1,-85,-210,-289,-190,-85]
 ])
 const th=twist*22.5*R, sn=sin(th),cs=cos(th)
 const arms=[0,1].map(i=>{
  const z=i===0?-1:1,depth=sn*z,frontal=1-abs(sn)
  const s=rot([z*128*cs-14*sn+z*11*sn*sn,-424+4*depth+5*frontal],lean)
  const e=i===0?[le,ly]:[re,ry],w=i===0?[lw,lh]:[rw,rh],angle=i===0?la:ra
  const dl=hypot(e[0]-s[0],e[1]-s[1])
  const limb=clamp(dl,180,212)
  e[0]=s[0]+(e[0]-s[0])*limb/dl;e[1]=s[1]+(e[1]-s[1])*limb/dl
  return {s,e,w,angle,curl:1,far:i===0?t>.702:t<.362,mirror:!!i}
 })
 return {x,y,lean,tilt,twist,head,heave,roll,arms,feet,t}
}
function armDraw(g,p,i,front=false,overlay=false){
 const arm=p.arms[i],level=i===0?ss((p.t-.71)/.18):1-ss((p.t-.22)/.17)
 const table=arm.far?{[shade]:colors(skin,shade,level),[deep]:colors(shade,deep,level)}:{[skin]:colors(skin,shade,level),[shade]:colors(shade,deep,level)}
 const {s,e,w}=arm
 const {path,fill,stroke}=pens(g)
 const df=i===0?-1:1, l=hypot(e[0]-s[0],e[1]-s[1]),k=hypot(w[0]-e[0],w[1]-e[1])
 const A=orient(s,e,l),B=orient(e,w,k)
 const O=(u,v)=>A(df*u,v)
 const I=O(-40,59),V=O(49,14)
 const N=front?absPt(p.neck[front===2?1:0],-df*.62,1):O(-32,-42)
 const u=ss((abs(p.twist)-.95)/2.95)
 const S=rot([df*28,0],p.lean)
 const pit=O(-27,22)
 const top=absPt(s,-df*7,-54)
 const cap=absPt(s,df*29,-51)
 const bend=absPt(N,df*1.6,41)
 const lip=absPt(top,-df*max(11,abs(N[0]-top[0])*.42),-1)
 const link=C(bend,lip,top)
 const rim=path(N,link,C(cap,O(52,-19),V),C(O(48,38),O(42,56),O(41,81)),C(O(39,118),O(32,l-28),O(32,l)),C(O(32,l+40),O(-33,l+45),O(-33,l)),C(O(-33,l-41),O(-42,106),I))
 const mask=new Path2D(rim)
 mask.bezierCurveTo(...O(-40,46),...O(-29,21),...absPt(N,-df*1,48))
 mask.closePath()
 if(front){
   const f=.5+.46*u,w=1-f
   const c1=mix(N,bend,f),c2=mix(bend,lip,f),c3=mix(lip,top,f)
   p[front===2?"farStrap":"strap"]=mix(mix(c1,c2,f),mix(c2,c3,f),f)
 }
 const fore=path(B(-33,0),C(B(-33,-39),B(32,-40),B(32,0)),C(B(32,.11*k),B(40,.19*k),B(39,.35*k)),C(B(38,.56*k),B(22,.86*k),B(23,k)),C(B(23,k+30),B(-23,k+30),B(-23,k)),C(B(-23,k*.86),B(-37,k*.57),B(-38,k*.37)),C(B(-39,k*.22),B(-33,k*.1),B(-33,0)),'z')
 let origUpper,origFore
 function patch(key,p){
  if(key==='stroke'){
   if(!origUpper)origUpper=p
   else if(!origFore)origFore=p
  }
  if(p===origUpper && overlay)return new Path2D()
  if(p===origUpper && front)return key==='stroke'?rim:mask
  if(p===origFore)return fore
  return p
 }
 const proxy=new Proxy(g,{get(target,key){
 if(['stroke','fill','clip'].includes(key))return (p,...a)=>target[key](patch(key,p),...a)
 const x=target[key];return typeof x==='function'?x.bind(target):x
 },set(target,key,val){target[key]=key==='fillStyle'&&table[val]?table[val]:val;return true}})
 drawArm(proxy,arm)
 if(front) fill(ink,absPt(I,-df*3,2),Q(O(-40,43),O(-32,31)),Q(O(-40,48),absPt(I,0,2)))
}
function giro(t){
 const p=frame(t)
 return {draw:g=>{
  const {x,y,lean,twist,arms,feet}=p,{fill,stroke,path}=pens(g)
  g.save();g.translate(x,-y)
  g.lineJoin=g.lineCap='round'
  const far=twist>=0?1:0,near=1-far
  if(abs(twist)>1.24)armDraw(g,p,far)
  const [l0,r0]=hipPoints(p),l=twist>=0?l0:r0,r=twist>=0?r0:l0
  fill(skin,l,[-89,58,-26,83,0,37],[43,96,98,19,...r])
  lower(g,feet[far])
  const strap=upper(g,p)
  lower(g,feet[near],p)
  fill(skin,l,[0,-127,...r],absPt(r,-19,32),[0,11],absPt(l,19,32))
  waist(g,p)
  if(!arms[far].far){
   g.save()
   const aa=arms[far],k=hypot(aa.e[0]-aa.w[0],aa.e[1]-aa.w[1]),A=orient(aa.e,aa.w,k)
   const z=ss((abs(twist)-1.05)/1.2)
   const start=t<.51?lerp(25,65,z):(t<.60?-39:72)
   const mask=path(A(-66,start),A(66,start),A(99,k+147),A(-99,k+147),'z')
   g.clip(mask)
   armDraw(g,p,far,false,true);g.restore()
  }
  armDraw(g,p,near,true)
  strap()
  g.restore()
 }}
}
module.exports={prepare,giro}
