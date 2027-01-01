const {ss,tween}=require('./motion.cjs'),{lerp,off,rot,add}=require('./torso.cjs')
const {PI,sin,cos,min,max,hypot,atan2,pow}=Math,tau=PI*2
const ramp=(t,a,b)=>ss((t-a)/(b-a)),mix=(a,b,t)=>a.map((v,i)=>lerp(v,b[i],t))
const seed=(j,r)=>{const a=sin(j*51.75+r*196.88)*75210.13;return a-Math.floor(a)}
function glow(g,x,y,r,color,trans){
 g.save();g.globalAlpha*=trans
 const a=g.createRadialGradient(x,y,0,x,y,r)
 for(let [k,u] of [[0,'ff'],[.17,'dc'],[.43,'61'],[.79,'0f'],[1,'00']])a.addColorStop(k,color+u)
 g.fillStyle=a;g.fillRect(x-r,y-r,2*r,2*r);g.restore()
}
function glint(g,x,y,size,c='#efffff',vr=1,angle=0){
 g.save();g.translate(x,y);g.rotate(angle);g.scale(size,size*vr)
 g.beginPath();g.moveTo(-1,0);g.quadraticCurveTo(-.12,-.07,0,-1.7)
 g.quadraticCurveTo(.12,-.07,1,0);g.quadraticCurveTo(.12,.07,0,1.7)
 g.quadraticCurveTo(-.12,.07,-1,0);g.fillStyle=c;g.fill();g.restore()
}
function flame(g,t,sz,phase){
 if(sz<=.002)return
 g.save();g.scale(sz,sz);g.rotate(phase)
 const k=sin(23*tau*t),n=sin(tau*12*t),m=cos(tau*12*t)
 glow(g,0,0,191,'#1cfcc7',.56)
 const paint=(path,clr)=>{g.beginPath();g.moveTo(...path[0]);for(const a of path.slice(1))a.length===4?g.quadraticCurveTo(...a):g.bezierCurveTo(...a);g.closePath();g.fillStyle=clr;g.fill()}
 const aqua=g.createLinearGradient(0,-153,0,46)
 aqua.addColorStop(0,'#52fff354');aqua.addColorStop(.8,'#48fbeb');aqua.addColorStop(1,'#2cb8df')
 paint([[3,46],[-41,46,-66,5,-45,-23],[-47,-5,-34,-10,-30,-24],[-20+11*k,-55,-49+22*n,-57,8+32*n,-122-23*k],[1+34*n,-77,60+10*k,-65,39,-30],[69+5*n,-49,48+17*k,-66,53+n*17,-80],[86+n*11,-9,45,46,3,46]],aqua)
 paint([[22,38],[-29,62,-57,11,-36,-21],[-39,4,-21,-8,-18,-29],[-16,-60,12+30*m,-65,10+19*n,-98],[37+17*m,-62,21,-40,32,-27],[36,-22,43,-30,45,-36],[55,-12,56,20,22,38]],'#8bfff6')
 paint([[8,39],[-13,39,-33,28,-33,1],[-32,-9,-18,-8,-20,-22],[-13,-14,-13,-10,-6,-12],[2,-16,11+7*m,-37,1+8*n,-57],[25+4*k,-45,15,-9,30,-21],[41,-2,40,25,8,39]],'#fffef3')
 glow(g,3,-4,57,'#ffffff',.72)
 g.restore()
}
function anchor(t,p){
 const a=p.arms[0]
 const w=add([p.x,-p.y],a.w)
 const palm=add(off(w,a.angle,97),[0,-114+8*sin(tau*(3.52*t+.3))])
 const h=add([p.x,-p.y],rot([13,-365],p.lean))
 let point=tween(t,[[0,788,-332],[.14,774,-467],[.215,813,-723],[.27,802,-938],[.34,716,-1122],[.434,562,-1227]])
 const approach=ramp(t,.28,.435),fly=ramp(t,.52,.67)
 point=mix(point,palm,approach)
 point=mix(point,h,fly)
 point[1]-=66*sin(fly*PI)
 return point
}
function effects(g,t,p,pose){
 if(t<=0||t>=1)return
 const incoming=ramp(t,.003,.085),suck=ramp(t,.565,.67)
 const a=incoming*(1-suck),star=ramp(t,.624,.665)*ramp(t,.885,.689)
 const heart=add([p.x,-p.y],rot([13,-365],p.lean))
 const [x,y]=anchor(t,p)
 g.save();g.globalCompositeOperation='screen';g.lineCap='round';g.lineJoin='round'
 const at=u=>anchor(u,pose(u))
 if(t>.03&&t<.746){
  const n=19
  const trail=Array.from({length:n},(_,i)=>at(max(0,t-i*.0046)))
  for(let j=0;j<2;j++){
   let prev=trail[0]
   g.save();g.globalAlpha*=incoming*ramp(t,.43,.33)*.57+.56*ramp(t,.50,.57)*ramp(t,.712,.65)
   for(let i=1;i<n;i++){
    const [u,v]=trail[i],f=i/n,d=f*47*sin(f*7+j*PI+1)
    const cur=[u+d*(t<.49?1:.49),v+d*(t<.49?.5:1)]
    g.beginPath();g.moveTo(...prev);g.lineTo(...cur);g.lineWidth=(1-f)*(j?4.7:8.4)
    g.strokeStyle=j?'#97e4ff':'#55e4d3';g.stroke();prev=cur
   }
   g.restore()
  }
  for(let i=0;i<20;i++){
   const k=((t*5+seed(i,1))%1)
   const f=((t*6+seed(i,1))%1)
   const pt=trail[Math.floor(k*(n-1))]
   const angle=seed(i,7)*tau+4*t,size=1.6+seed(i,4)*6.7
   const r=(31+81*seed(i,5))*(.44+.94*k)
   const xx=pt[0]+r*cos(angle),yy=pt[1]+r*sin(angle)-43*k
   g.save();g.globalAlpha*=sin(k*PI)*incoming*ramp(t,.736,.628)
   glow(g,xx,yy,size*3,'#25e3e1',.58);glint(g,xx,yy,size,i%3?'#aefff5':'#fff9e0',.87,angle)
   g.restore()
  }
 }
 if(a>.003){
  g.save();g.globalAlpha*=Math.sqrt(a)
  const amount=1.01+.045*sin(t*53)+.18*ramp(t,.44,.49)*ramp(t,.58,.52)
  g.translate(x,y)
  flame(g,t,a*amount,-.23+.46*sin(t*18)+ramp(t,.515,.63)*1.25)
  g.restore()
 }
 if(star>.0001){
  const u=ramp(t,.619,.836),[hx,hy]=heart
  g.save();g.translate(hx,hy)
  glow(g,0,0,310-120*u,'#14e0bc',star*.75);glow(g,0,0,115,'#50ffe7',star*.91)
  g.globalCompositeOperation="source-over";glow(g,0,0,175,"#1acfb7",.61*star);glow(g,0,0,123,"#65fff0",.64*star);const flash=star*(1-u)
  g.save();g.globalAlpha*=flash
  glint(g,0,0,104,'#fdfff3',.31)
  glint(g,0,0,47,'#ffffff',1.24)
  glint(g,0,0,39,'#9bfff2',1,-.77)
  g.restore()
  for(let i=0;i<36;i++){
   const life=ramp(t,.64+.037*seed(i,11),.827+seed(i,8)*.127)
   if(life<=0||life>=1)continue
   const phase=seed(i,0)*tau+.35*life
   const r=(1-(1-life)**2)*(100+261*seed(i,3))
   const xx=r*cos(phase),yy=r*sin(phase)*.7+67*life*life
   const sz=(1.9+6.6*seed(i,5))*(1-life)**.43
   g.save();g.globalAlpha*=sin(PI*life)**.7;glow(g,xx,yy,sz*3,'#48facc',.76)
   glint(g,xx,yy,sz,i%4?'#a1fff1':'#fff6bc',1.45-life*.75,phase+PI*.5)
   g.restore()
  }
  g.restore()
 }
 g.restore()
}
module.exports={effects,anchor}
