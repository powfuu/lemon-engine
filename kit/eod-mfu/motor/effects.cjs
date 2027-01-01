const {rot,add}=require('./torso.cjs'),{ss,lerp,clamp,tween}=require('./motion.cjs')
const {PI,sin,cos,min,max,abs,pow}=Math,tau=PI*2
const rand=(i,j)=>{let a=sin(i*25.39+j*516.977)*87654.673;return a-Math.floor(a)}
function glow(g,x,y,w,h,c,a){
 if(a<=.0001)return
 g.save();g.translate(x,y);g.scale(w,h);g.globalAlpha*=min(1,a)
 const d=g.createRadialGradient(0,0,0,0,0,1)
 for(const [k,v] of [[0,'ff'],[.18,'b8'],[.54,'40'],[1,'00']])d.addColorStop(k,c+v)
 g.fillStyle=d;g.fillRect(-1,-1,2,2);g.restore()
}
function glint(g,x,y,r,w,color,theta=.19){
 if(w<.1)return
 g.save();g.translate(x,y);g.rotate(theta);g.fillStyle=color
 g.beginPath();g.moveTo(-w,0);g.quadraticCurveTo(-w*.1,-r*.09,0,-r)
 g.quadraticCurveTo(w*.1,-r*.09,w,0);g.quadraticCurveTo(w*.12,r*.09,0,r)
 g.quadraticCurveTo(-w*.12,r*.09,-w,0);g.fill();g.restore()
}
function fleck(g,x,y,rad,len,w,color){
 g.save();g.fillStyle=color;g.translate(x,y);g.rotate(rad)
 g.beginPath();g.moveTo(-len*.34,0);g.lineTo(0,-w);g.lineTo(len*.66,0);g.lineTo(0,w);g.closePath();g.fill();g.restore()
}
function impact(g,x,y,k,dir,mag=1){
 if(k<0||k>=1)return
 g.save();g.translate(x,y);g.scale(mag*dir,mag)
 const q=(1-k)**2
 glow(g,0,0,205,172,'#ff7461',.75*q)
 glint(g,0,0,154*q,64*q,'#ff906e',-.43)
 glint(g,0,0,123*q,53*q,'#ffffea',-.43)
 for(let i=0;i<16;i++){
   const j=rand(i,1),a=(rand(i,5)*2-1)*1.41+(i%5===0?PI:0)
   const z=24+(1-(1-k)**2)*lerp(64,391,j)
   g.globalAlpha=(1-k)**.82
   const c=['#fff7e2','#f6a479','#ffe0b6'][i%3]
   fleck(g,cos(a)*z,sin(a)*z+38*k*k,a,(12+92*rand(i,3))*q+5,(2+5*j)*(1-k),c)
 }
 g.restore()
}
function dust(g,x,k,mag=1){
 if(k<=0||k>=1)return
 g.save();g.translate(x,0);g.scale(mag,mag)
 const u=1-(1-k)**2
 for(let i=0;i<21;i++){
  const h=rand(i,2),z=(rand(i,7)*2-1),v=ss(k/.08)*ss((1-k)/.75)
  const dx=z*(66+u*(235+207*h)),dy=-9-(sin(PI*(k**.68))*(18+99*rand(i,1)))
  g.globalAlpha=v*.69
  fleck(g,dx,dy,z*3+k*5,4+h*18,1+h*3.1,['#bd8e7c','#dfb797','#d1bbb5'][i%3])
 }
 for(let d of [-1,1])glow(g,u*235*d,-8-29*k,174+61*u,27+68*k,'#ebbc9e',ss(k/.075)*.19*(1-k))
 g.restore()
}
function dizziness(g,p,t,fore){
 const [x,y]=add([p.x||0,-p.y],rot([4,-654],p.lean))
 for(let i=0;i<3;i++){
  const th=tau*(t+i/3),z=sin(th)
  if((z>=0)!==fore)continue
  const dx=x+154*cos(th),dy=y-114+27*z+7*sin(2*th)
  const sc=.7+.28*z
  g.save();g.globalAlpha=.54+.33*z
  g.strokeStyle='#e2b783';g.lineWidth=2.2*sc;g.beginPath();g.ellipse(x,y-114,154,26,-.016,th-.55,th);g.stroke()
  glow(g,dx,dy,34,32,'#efaa5c',.48)
  glint(g,dx,dy,20*sc,10*sc,'#ffe9b1',.25)
  g.restore()
 }
}
function revival(g,p,t,front){
 const [px,py]=add([p.x||0,-p.y],rot([57,-371],p.lean))
 const a=ss(t/.09)*ss((.84-t)/.17)
 if(a<=0)return
 g.save()
 const pulse=ss(t/.066)*ss((.242-t)/.174)+.55*ss((t-.49)/.1)*ss((.716-t)/.126)
 const x=(p.x||0)*.62
 if(!front){
  glow(g,x,-6,615,46,'#52eae3',a*.61)
  glow(g,x,-111,349,412,'#45bebd',a*.22)
  glow(g,px,py,412,487,'#22cbd6',a*.29)
  for(const [k,v] of [[0,1],[.09,.73],[.2,.51]]){
    const u=clamp((t-k)/.57)
    if(u<=0||u>=1)continue
    g.save();g.globalAlpha*=a*(1-u)**1.5
    g.strokeStyle='#75ebe1';g.lineWidth=5*v
    g.beginPath();g.ellipse(x,-7,65+533*ss(u),3+20*ss(u),0,PI,2*PI);g.stroke();g.restore()
  }
 }else{
   glow(g,px,py,242,219,'#36e2d9',.48*pulse+.12*a)
   glow(g,px,py,74,68,'#bffff6',pulse)
   glint(g,px,py,72*pulse,42*pulse,'#f5fff6',.08)
 }
 for(let i=0;i<69;i++){
   if(!!(i%4===0)!==front)continue
   const u=clamp((t-rand(i,9)*.54+.024)/(.267+rand(i,4)*.36))
   if(u<=0||u>=1)continue
   const sc=(.26+rand(i,1)*.86)*sin(PI*u)
   const angle=rand(i,12)*tau+2.63*u,spread=110+430*rand(i,0)
   const dx=x+cos(angle)*spread*(1-u*.35)
   const dy=-12-(730+rand(i,3)*1115)*u
   g.save();g.globalAlpha*=a*sc*(front?.68:.88)
   const tint=i%6===0?'#ffe9ae':'#9bfff2'
   if(i%3===0)glow(g,dx,dy,24*sc,32*sc,'#63ece8',.8)
   if(i%4===1)glint(g,dx,dy,14*sc,7*sc,tint,.1)
   else fleck(g,dx,dy,1.58-.32*sin(angle),21*sc,3.8*sc,tint)
   g.restore()
 }
 g.restore()
}
function effects(g,id,t,p,front){
 if(id===6)dizziness(g,p,t,front)
 if(id===8)revival(g,p,t,front)
 if(!front)return
 if(id===1)impact(g,112,-1264,(t-.072)/.258,1)
 if(id===2)impact(g,-73,-1164,(t-.061)/.244,-1)
 if(id===3)impact(g,663,-1114,(t-.11)/.285,1,1.08)
 if(id===4){dust(g,-253,(t-.087)/.61,1.05);dust(g,499,(t-.443)/.42,.51)}
 if(id===7)dust(g,390,(t-.43)/.28,.6)
 if(id===8)dust(g,-63,(t-.78)/.208,.68)
}
module.exports={effects,glow}
