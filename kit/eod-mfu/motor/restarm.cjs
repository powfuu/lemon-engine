const {Path2D}=require('@napi-rs/canvas');
const {PI,sin,cos,min,max,hypot,atan2,abs}=Math;
const rad=PI/180,mid=(p,q,t=.5)=>[p[0]+(q[0]-p[0])*t,p[1]+(q[1]-p[1])*t];
const bearing=(p,q)=>atan2(q[0]-p[0],q[1]-p[1]);
const dist=(p,q)=>hypot(q[0]-p[0],q[1]-p[1]);
const plane=([x,y],a,d=1)=>(u,v)=>[x+cos(a)*d*u+sin(a)*v,y-sin(a)*d*u+cos(a)*v];
const {drawArm}=require('./arm.cjs')
function drawRest(ctx,o,t){
 if(t<.001)return drawArm(ctx,o)
 const {s,e,w,far,angle,mirror=false}=o
 const base=far?'#E2B7A0':'#FAEBD4',shade=far?'#CC947A':'#E2B7A0',deep=far?'#B57460':'#CC947A',ink='#1D0304';
 const a=bearing(s,e),b=bearing(e,w),h=angle==null?b:angle*rad;
 const l=dist(s,e),k=dist(e,w),A=plane(s,a),B=plane(e,b),E=plane(e,a),G=plane(w,b);
 const d=mirror?-1:1,H=plane(w,h,d);
 const make=(fn,...coords)=>{
  let p=new Path2D(),i=0;
  p.moveTo(...fn(coords[i++],coords[i++]));
  for(;i<coords.length;){
   const code=coords[i++],pair=()=>fn(coords[i++],coords[i++]);
   if(code==='C')p.bezierCurveTo(...pair(),...pair(),...pair());
   else if(code==='Q')p.quadraticCurveTo(...pair(),...pair());
   else if(code==='L')p.lineTo(...pair());
   else if(code==='M')p.moveTo(...pair());
   else if(code==='Z')p.closePath();
  }
  return p;
 };
 const fill=(p,c)=>{ctx.fillStyle=c;ctx.fill(p)};
 const paint=(f,c,...cs)=>fill(make(f,...cs),c);
 const stroke=(p,r,c=ink)=>{ctx.lineWidth=r;ctx.strokeStyle=c;ctx.stroke(p)};
 const upper=make(A,-48,19,'C',-53,-28,-33,-53,-3,-53,'C',30,-53,51,-28,49,9,
   'C',48,45,41,53,40,85,'C',39,126,33,l-32,32,l,
   'C',32,l+40,-33,l+45,-33,l,'C',-33,l-33,-40,119,-42,92,'C',-44,64,-45,50,-48,19,'Z');
 const fore=new Path2D();
 fore.moveTo(...B(-33,0));
 fore.bezierCurveTo(...B(-33,-39),...B(32,-40),...B(32,0));
 fore.bezierCurveTo(...B(32,13),...B(40,38),...B(39,70));
 fore.bezierCurveTo(...B(38,111),...G(22,-29),...G(23,0));
 fore.bezierCurveTo(...G(23,31),...G(-23,31),...G(-23,0));
 fore.bezierCurveTo(...G(-23,-24),...B(-37,113),...B(-38,72));
 fore.bezierCurveTo(...B(-39,38),...B(-33,20),...B(-33,0));fore.closePath();

const drawBase=()=>{
 const shapes=far?[upper,fore,bridge,palm,thumb]:[upper,fore,palm,thumb];
 ctx.save();
 ctx.lineJoin='round';ctx.lineCap='round';
 for(const p of shapes)stroke(p,p===upper||p===fore?5.8:5.1);
 for(const p of shapes)fill(p,base);
 ctx.save();ctx.clip(upper);
 paint(A,  shade,-52,-12,'C',-45,25,-36,43,-38,84,'C',-39,124,-35,160,-33,l-9,'C',-35,l-33,-48,145,-55,67,'Z');
 ctx.restore();
 ctx.save();ctx.clip(fore);
 paint(B,shade,-35,-6,'C',-31,20,-28,31,-31,47,'C',-36,82,-23,151,-23,k-8,'C',-27,k-46,-47,84,-41,33,'Z');
 ctx.restore();
 const delta=atan2(sin(b-a),cos(b-a)),n=abs(delta);
 if(n>.2 && n<2.8){
  const side=delta>0?1:-1;
  const outer=side>0?[B(32,0),B(32,13),B(40,38),B(39,70),B(38,111),G(22,-29),G(23,0)]:[B(-33,0),B(-33,20),B(-39,38),B(-38,72),B(-37,113),G(-23,-24),G(-23,0)];
  function cubic(t){
   const j=t>=1?3:0;if(j)t--;
   const r=mid(outer[j+1],outer[j+2],t);
   return mid(mid(mid(outer[j],outer[j+1],t),r,t),mid(r,mid(outer[j+2],outer[j+3],t),t),t);
  }
  let low=0,high=2;
  for(let i=0;i<13;i++){
   const t=(low+high)*.5;
   if(upper.isPointInPath(...cubic(t)))low=t;else high=t;
  }
  const p=cubic(low),q=cubic(low+.008),length=min(31,(n-.2)*17+6);
  if(low<1.88){
   const fold=plane(p,bearing(p,q),side);
   paint(fold,ink,-.3,1,'Q',.2,-length*.5,-length*.17,-length,'Q',2.4,-length*.6,2.95,1,'Z');
  }
 }
}
 const tilt=(angle-(far?-90:54))*rad
 const C=plane(w,tilt)
 
 const regular=[
  -23,0, -23,24,-36,43,-37,74,
  -37,95,-38,119,-33,130, -30,139,-25,145,-20,139, -20,139,-20,139,-20,139,
  -18,147,-16,151,-11,156, -8,158,-5,157,-4,155, -4,155,-4,155,-4,155,
  -2,162,2,168,6,167, 12,167,13,157,13,151, 14,143,12,126,12,112,
  16,125,16,146,21,153, 26,161,32,158,32,149, 33,127,33,105,34,81,
  34,60,28,37,23,0, 23,-30,-23,-30,-23,0
 ]
 const knee=[
   6,22, 23,21,49,32,63,37,
   77,42,87,61,95,71, 99,76,105,73,104,68, 104,68,104,68,104,68,
   106,73,111,85,116,88, 122,92,126,88,125,82, 125,82,125,82,125,82,
   130,88,136,85,135,78, 134,72,131,66,128,59, 127,56,126,54,125,52,
   125,52,125,52,125,52, 125,52,125,52,125,52, 121,42,115,31,106,24,
   102,18,91,9,83,7, 65,3,18,-23,-6,-22
 ]
 const support=[
   -21,-10, -32,8,-61,7,-82,15,
   -97,19,-108,22,-118,25, -124,27,-126,30,-126,33, -126,33,-126,33,-126,33,
   -136,36,-142,36,-146,39, -150,41,-149,45,-148,45, -148,45,-148,45,-148,45,
   -155,46,-159,48,-159,51, -159,54,-156,54,-150,54, -146,54,-142,54,-139,54,
   -132,54,-121,54,-115,53, -101,51,-93,49,-83,47, -67,44,-58,44,-49,48,
   -38,52,-26,54,-18,54, 7,54,12,31,21,10
 ]
 const finger=[
  21,-5, 23,31,44,40,47,63, 49,77,55,83,52,93,
  51,99,53,108,47,108, 38,108,38,89,36,83, 34,77,29,77,20,73, 4,67,0,43,15,13
 ]
 const thumbKnee=[
   21,-7, 42,3,69,13,80,24, 85,29,91,35,94,43,
   95,48,90,51,84,48, 77,43,74,39,68,35, 54,26,47,26,33,22, 28,21,21,10,21,-7
 ]
 const thumbSupport=[
   -18,44, -33,53,-47,53,-57,53, -66,53,-78,54,-84,54,
   -89,54,-93,53,-93,50, -93,46,-89,43,-83,41, -71,36,-61,35,-52,32, -40,28,-27,34,-18,44
 ]
 const tweenPairs=(q,v)=>{
  const coords=[]
  for(let i=0;i<q.length;i+=2)coords.push(mid(H(q[i],q[i+1]),C(v[i],v[i+1]),t))
  return coords
 }
 const trace=(rows,close=false)=>{const p=new Path2D();p.moveTo(...rows[0]);
   for(let i=1;i<rows.length;i+=3)p.bezierCurveTo(...rows[i],...rows[i+1],...rows[i+2])
   if(close)p.closePath()
   return p
 }
 const shape=tweenPairs(regular,far?support:knee)
 if(!far&&t<1){
  const step=Math.sin(t*PI)*Math.sqrt(1-t)
  for(const [i,x,y] of [[29,1,1],[30,2,2],[31,2,3],[32,5,4],[33,7,5],[34,13,5],[35,14,-4],[36,9,-9],[37,4,-6],[38,3,-4]]){
   const b=C(x,y)
   shape[i]=[shape[i][0]+step*(b[0]-w[0]),shape[i][1]+step*(b[1]-w[1])]
  }
 }
 const pad=tweenPairs(finger,far?thumbSupport:thumbKnee)
 const palm=trace(shape),thumb=trace(pad,true)
 palm.bezierCurveTo(...G(23,-22),...G(-23,-22),...shape[0]);palm.closePath()
 const bridge=trace([G(-19,-50),G(-23,-14),mid(G(-10,1),C(-20,-8),t),mid(G(-7,1),C(-40,10),t),mid(G(-3,6),C(-34,19),t),G(3,14),G(8,-48)],true)
 drawBase()

 const press=(f,z,i,r=.95)=>{
  const a=tweenPairs(f,far?z:i)
  const p=trace(a)
  const [x,y]=a[3]
  const [x0,y0]=a[2]
  const d=hypot(x-x0,y-y0)||1
  const dx=(y0-y)/d*r,dy=(x-x0)/d*r
  p.bezierCurveTo(x0+dx*2.9,y0+dy*2.9,a[1][0]+2.5*dx,a[1][1]+2.5*dy,a[0][0]+2.2*dx,a[0][1]+2.2*dy)
  p.closePath()
  fill(p,ink)
 }
 ctx.save();ctx.clip(palm)
 for(let n of [2,5,8,11]){
   ctx.save();if(n===11&&!far)ctx.globalAlpha*=1-t
   let q=shape.slice((n-1)*3,(n+1)*3+1)

   const c1=(x,y)=>[x+4-(far?3:0)*t,y-3+2*t]
   const c2=(x,y)=>[x+2,y-2+t]
   q.push(c1(...q[5]),c1(...q[4]),c1(...q[3]),c1(...q[2]),c2(...q[1]),q[0])
   fill(trace(q),shade)
   ctx.restore()
 }
 ctx.save()
 ctx.globalAlpha*=(far?max(0,1-t*2.7):1-t)
 if(far){
   paint(H,shade,33,29,'C',27,58,19,55,-18,66,'L',20,61,'L',35,77,'Q',35,63,33,29)
   paint(H,shade,-35,90,'C',-27,75,8,90,34,74,'Q',29,86,36,100,'Q',0,77,-35,90,'Z')
   paint(H,ink,-22,86,'Q',-12,80,-5,86,'Q',-11,82,-22,86,'M',-3,86,'Q',5,79,13,85,'Q',7,81,-3,86,'M',15,85,'Q',24,78,32,82,'Q',26,79,15,85)
 }else paint(H,shade,-29,62,'Q',-23,72,-25,81,'Q',-25,71,-29,62,'M',-8,43,'Q',-3,62,-6,73,'Q',-6,61,-8,43,'M',13,46,'Q',16,60,14,66,'Q',14,58,13,46)
 ctx.restore()
 ctx.save();ctx.globalAlpha*=t
 if(far){
   paint(C,shade,23,-11,'C',13,17,0,45,-25,47,'Q',-38,46,-61,40,'L',-43,56,'L',16,56,'Q',35,33,23,-11)
   paint(C,shade,-44,38,'Q',-107,46,-143,55,'L',-88,57)
   paint(C,shade,-8,-11,'Q',-18,3,-32,7,'Q',-19,6,-8,-11)
 }else{
   paint(C,shade,97,62,'Q',102,65,101,70,'Q',100,65,97,62,'M',118,78,'Q',123,81,122,86,'Q',121,82,118,78)
   paint(C,shade,1,23,'C',26,26,46,35,64,43,'C',48,32,21,25,1,23)
   paint(C,shade,65,23,'Q',75,28,83,37,'Q',77,28,65,23)
   paint(C,shade,104,71,'Q',96,57,85,46,'Q',101,58,107,74)
   paint(C,shade,125,84,'Q',118,63,102,46,'Q',119,60,127,85)
   paint(C,shade,98,33,'Q',96,29,91,27,'Q',97,28,98,33)
 }
 ctx.restore()
 press([-21,140,-24,116,-20,97,-23,83],[-126,33,-113,30,-91,24,-79,21],[104,70,100,58,87,42,76,38])
 press([-5,156,-9,125,-4,104,-8,87],[-148,45,-132,41,-89,31,-72,29],[125,84,122,70,108,49,98,43])
 if(!far){ctx.save();ctx.globalAlpha*=max(0,1-t*t*t*t)}
 press([11,113,12,101,12,91,11,85],[-139,54,-114,49,-104,44,-86,42],[125,52,122,46,118,43,117,41])
 if(!far)ctx.restore()
 ctx.restore()
 if(far){
   ctx.save();ctx.globalAlpha*=t;ctx.clip(thumb)
   fill(thumb,base)
   paint(C,shade,-21,48,'Q',-48,50,-91,51,'Q',-47,46,-42,46,'Q',-29,46,-18,37)
   paint(C,shade,-84,43,'Q',-82,46,-81,51,'Q',-79,46,-84,43)
   ctx.restore()
 }
 if(!far){ctx.save();ctx.globalAlpha*=max(0,1-2*t)}
 press([32,94,32,72,33,66,31,54],[-92,51,-94,40,-67,36,-48,31],[80,60,78,53,75,46,72,40])
 if(!far)ctx.restore()
 ctx.restore()
}
module.exports={drawRest}
