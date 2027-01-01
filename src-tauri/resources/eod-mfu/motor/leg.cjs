const {Path2D}=require('@napi-rs/canvas')
const D=Math.PI/180
const rot=(p,q)=>Math.atan2(p[0]-q[0],q[1]-p[1])
const len=(p,q)=>Math.hypot(p[0]-q[0],p[1]-q[1])
const diff=(a,b)=>Math.atan2(Math.sin(a-b),Math.cos(a-b))
const mix=(p,q,t)=>[p[0]+t*(q[0]-p[0]),p[1]+t*(q[1]-p[1])]
const clamp=t=>Math.max(0,Math.min(t,1))
const at=([u,v],r,s=1)=>{const a=Math.cos(r),b=Math.sin(r);return (x,y)=>[u+a*x-b*y*s,v+b*x+a*y*s]}
const M=(p,a)=>p.moveTo(...a)
const L=(p,a)=>p.lineTo(...a)
const C=(p,a,b,c)=>p.bezierCurveTo(...a,...b,...c)
const Q=(p,a,b)=>p.quadraticCurveTo(...a,...b)
function toePath(p,F){
  C(p,F(91,51),F(114,67),F(131,74))
  C(p,F(145,78),F(157,88),F(163,91))
  C(p,F(172,95),F(170,107),F(163,111))
  C(p,F(160,115),F(154,116),F(151,115))
  C(p,F(148,119),F(143,120),F(139,118))
  C(p,F(135,122),F(130,123),F(125,121))
  C(p,F(120,126),F(113,125),F(105,123))
  C(p,F(95,123),F(91,126),F(76,124))
  C(p,F(57,122),F(41,117),F(23,118))
  C(p,F(-3,120),F(-25,123),F(-40,112))
  C(p,F(-51,102),F(-50,83),F(-44,64))
}
function sole(angle=0){
  const p=new Path2D(),F=at([0,0],angle*D,.835)
  M(p,F(59,28))
  toePath(p,F)
  return p.computeTightBounds()[3]+3
}
function drawLeg(ctx,{h,k,a,angle=0,far=false,pelvis=0}) {
  const b=rot(h,k),e=rot(k,a),f=angle*D
  const flex=diff(e,b),bend=clamp((flex-.15)/1.9),heel=diff(f,e)
  const T=at(h,b,len(h,k)/344),G=at(k,e,len(k,a)/424),K=at(k,b+flex*.52),F=at(a,f,.835),A=at(a,e)
  const skin=far?'#E2B7A0':'#FAEBD4',shade=far?'#CC947A':'#E2B7A0',ink='#1D0304'
  let p=new Path2D()
  const interior=(path,clr=shade)=>{path.closePath();ctx.fillStyle=clr;ctx.fill(path)}
  const accent=(path,clr=ink,w=2.6)=>{ctx.lineWidth=w;ctx.strokeStyle=clr;ctx.stroke(path)}
  ctx.save()
  ctx.lineCap=ctx.lineJoin='round'
  const outK=T(55,332),outG=G(46,25)
  const offset=clamp((-diff(b,pelvis*D)-1.12)/.77)*.115
  const p1=mix(T(106,14),T(115,89),offset),p2=mix(T(115,89),T(100,149),offset),p3=mix(T(100,149),T(84,202),offset)
  const p4=mix(p1,p2,offset),p5=mix(p2,p3,offset),p6=mix(p4,p5,offset)
  M(p,p6)
  C(p,p5,p3,T(84,202))
  C(p,T(65,280),T(55,294),outK)
  const cap=K(54+3*bend,1),span=10+25*bend
  C(p,T(55,337+11*bend),K(55+4*bend,1-span),cap)
  C(p,K(53+2*bend,1+span),G(51,10-12*bend),outG)
  C(p,G(35,52),G(34,53),G(31,85))
  C(p,G(27,183),G(17,262),A(24,-79))
  const dors=clamp(-heel/.85),ext=clamp(heel/1.1)
  const delta=24*dors
  const top=A(30,-21-delta)
  C(p,A(25,-57),A(27,-37-delta*.77),top)
  C(p,mix(A(35+11*ext,10-delta),F(38,-6),.2*ext),F(39+11*dors-8*ext,13+7*dors-4*ext),F(59,28))
  toePath(p,F)
  const ach=mix(A(-33,-6+4*ext),F(-36,3+34*ext),.25+.41*ext)
  const pre=mix(A(-33,-39),F(-58,7),.68*ext)
  C(p,F(-38,41),mix(ach,pre,-.44+.07*ext),ach)
  C(p,pre,G(-45,330),G(-62,272))
  C(p,G(-78,216),G(-92,180),G(-79,117))
  C(p,G(-69,72),G(-51,43),G(-51,15))
  const fold=K(-52,0)
  C(p,G(-51,9-18*bend),K(-52,9-44*bend),fold)
  C(p,K(-52,-10+44*bend),T(-52,331+18*bend),T(-53,318))
  C(p,T(-56,276),T(-70,228),T(-81,181))
  const tilt=diff(b,pelvis*D)
  const front=clamp((tilt+.45)/.94)*10+(!far?clamp((tilt-.04)/.27)*17:0)
  const P=at([0,0],pelvis*D),r=Math.hypot(89,81),s0=Math.atan2(-81,89)
  const arc=(s,d=0,w=0)=>P(-8-(r+w)*Math.cos(s)+d*Math.sin(s),-8+(r+w)*Math.sin(s)+d*Math.cos(s))
  const arcspan=(p,start,end,w=0)=>{
    let n=Math.ceil(Math.abs(end-start)/1.1),ang=(end-start)/n
    const handle=4/3*(r+w)*Math.tan(ang*.25)
    for(let i=0;i<n;i++)C(p,arc(start+i*ang,handle,w),arc(start+(i+1)*ang,-handle,w),arc(start+(i+1)*ang,0,w))
  }
  const flexion=clamp((-tilt/D-23)/92),fwd=flexion*flexion*(3-2*flexion)
  const s1=(34-18*fwd)*D-tilt
  let rest
  if(far){
   C(p,T(-91,143),T(-89,113),T(-96,82))
   C(p,T(-98,74),T(-99,61),T(-101,54))
   rest=new Path2D(p)
   C(rest,T(-126,-43),T(-60,-102),T(5,-101))
  }else{
   C(p,T(-91,142),T(-92,119),T(-94,102))
   C(p,T(-96,81-15*fwd),arc(s1,14+11*fwd),arc(s1))
   arcspan(p,s1,s0)
   rest=new Path2D(p)
   Q(rest,P(-82,-91),P(-8,-8))
   L(rest,T(5,-101))
  }
  C(rest,T(63,-101),T(99,-61),T(106,14))
  C(rest,p1,p4,p6)
  rest.closePath()
  if(front>0) {
    M(p,T(106,14))
    Q(p,T(106-.047*front,14-.5*front),T(106-.093*front-.0019*front*front,14-front))
  }
  if(!far)ctx.lineCap='round'
  accent(p,ink,6)
  ctx.fillStyle=skin
  ctx.fill(rest)
  ctx.save()
  ctx.clip(rest)
  const calf=new Path2D()
  M(calf,G(-44,61))
  C(calf,G(-73,119),G(-82,161),G(-61,224))
  Q(calf,G(-61,211),G(-58,199))
  C(calf,G(-60,228),G(-54,258),G(-47,290))
  C(calf,G(-34,351),mix(A(-24,-29),F(-50,20),.67*ext),mix(A(-28,-4),F(-24,25),.65*ext))
  Q(calf,mix(A(-31,11),F(-26,35),.67*ext),mix(A(-37,23),F(-35,45),.67*ext))
  C(calf,pre,G(-46,331),G(-65,277))
  C(calf,G(-84,213),G(-97,164),G(-85,109))
  C(calf,G(-71,51),G(-58,46),G(-57,15))
  Q(calf,G(-55,-7),G(-40,-15))
  Q(calf,G(-33,23),G(-44,61))
  interior(calf)
  const mask=new Path2D()
  M(mask,T(-102,52))
  C(mask,T(-103,110),T(-100,142),T(-88,181))
  C(mask,T(-74,228),T(-56,275),T(-54,318))
  Q(mask,T(-54,342),T(-31,349))
  L(mask,T(70,344));L(mask,T(70,-40));L(mask,T(-100,-40))
  interior(mask,skin)
  const inside=new Path2D()
  const s2=Math.max(s0+.03,s1-(51+18*fwd)*D)
  if(far) {
   M(inside,T(-101,27))
   C(inside,T(-99,44),T(-87,47),T(-63,53))
   C(inside,T(-78,56),T(-89,62),T(-85,92))
  }else{
   M(inside,arc(s2,0,0))
   C(inside,arc(s2,59,-2),T(-109+10*fwd,57-12*fwd),T(-56-3*fwd,60-11*fwd))
   C(inside,T(-80,64-9*fwd),T(-87,66-6*fwd),T(-85,92))
  }
  C(inside,T(-81,131),T(-78,151),T(-72,182))
  C(inside,T(-60,224),T(-39,283),T(-39,317))
  Q(inside,T(-38,335),T(-40+14*bend,355-21*bend))
  Q(inside,T(-53,352),T(-54,314))
  C(inside,T(-60,262),T(-76,218),T(-84,181))
  C(inside,T(-96,146),T(-98,113),T(-100,95))
  if(far)L(inside,T(-104,38))
  else{
   C(inside,T(-101,73-12*fwd),arc(s1,12,6),arc(s1,0,6))
   arcspan(inside,s1,s2,6)
  }
  interior(inside)
  const pat=new Path2D()
  M(pat,K(24,-23))
  C(pat,K(17,-4),K(21,24),K(42,27))
  C(pat,K(39,39),K(32,50),K(24,46))
  C(pat,K(15,26),K(9,-3),K(24,-23))
  interior(pat)
  const mal=new Path2D(),An=at(a,e+heel*(.35+.3*ext))
  M(mal,An(-19+8*dors,-29+4*ext))
  C(mal,An(-15+7*dors,-4),An(-22,18),An(-15,28))
  Q(mal,An(-7,36),An(-6,45))
  C(mal,An(-23,46),An(-29,29),An(-24+4*dors,10))
  Q(mal,An(-21+5*dors,-9),An(-19+8*dors,-29+4*ext))
  interior(mal)
  const sole=new Path2D()
  M(sole,F(-45,72))
  C(sole,F(-43,115),F(-18,112),F(18,110))
  C(sole,F(50,108),F(62,123),F(96,118))
  C(sole,F(108,115),F(119,126),F(125,117))
  C(sole,F(137,118),F(156,108),F(168,105))
  L(sole,F(171,129));L(sole,F(-50,130));L(sole,F(-50,90))
  interior(sole)
  for(const [x,y,px,py,u,v] of [[125,121,125,107,107,104],[139,118,136,105,121,99],[151,115,146,101,128,95],[163,111,161,99,137,93]]) {
    const toe=new Path2D()
    M(toe,F(x,y)); Q(toe,F(px,py),F(u,v));Q(toe,F(px-1,py+4),F(x-3,y+1));interior(toe,shade)
    const cut=new Path2D()
    M(cut,F(x,y))
    Q(cut,F(px,py),F(u,v));Q(cut,F(px+3,py-3),F(x+2,y))
    interior(cut,ink)
  }
  ctx.restore()
  ctx.restore()
}
module.exports={drawLeg,sole}
