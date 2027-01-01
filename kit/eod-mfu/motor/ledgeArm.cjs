const {Path2D}=require('@napi-rs/canvas');
const {PI,sin,cos,min,max,hypot,atan2,abs}=Math;
const rad=PI/180,mid=(p,q,t=.5)=>[p[0]+(q[0]-p[0])*t,p[1]+(q[1]-p[1])*t];
const bearing=(p,q)=>atan2(q[0]-p[0],q[1]-p[1]);
const dist=(p,q)=>hypot(q[0]-p[0],q[1]-p[1]);
const plane=([x,y],a,d=1)=>(u,v)=>[x+cos(a)*d*u+sin(a)*v,y-sin(a)*d*u+cos(a)*v];
function drawArm(ctx,{s,e,w,far=false,hand='relax',angle,curl,mirror=false,load=0}){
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
 const flex=max(0,min(1,curl??(hand==='fist'?1:0))),spread=(hand==='open'?1:0)*(1-flex);
 const support=hand==='support';
 const morph=(rest,open,fist)=>rest.map((x,i)=>x+spread*(open[i]-x)+flex*(fist[i]-x));
 const palmOutline=morph([
  -23,0, -23,24,-36,43,-37,74,
  -37,95,-38,119,-33,130, -30,139,-25,145,-20,139, -20,139,-20,139,-20,139,
  -18,147,-16,151,-11,156, -8,158,-5,157,-4,155, -4,155,-4,155,-4,155,
  -2,162,2,168,6,167, 12,167,13,157,13,151, 14,143,12,126,12,112,
  16,125,16,146,21,153, 26,161,32,158,32,149, 33,127,33,105,34,81,
  34,60,28,37,23,0, 23,-30,-23,-30,-23,0
 ],[
  -23,0, -24,27,-37,54,-38,76,
  -40,95,-54,115,-55,130, -55,141,-47,143,-43,135, -37,122,-30,105,-20,92,
  -25,116,-29,137,-29,151, -29,162,-18,162,-15,153, -11,137,-9,115,-4,92,
  -1,114,1,145,3,157, 5,170,16,171,18,159, 20,142,16,111,15,90,
  25,116,32,137,38,149, 43,160,52,157,52,146, 50,132,41,97,36,77,
  32,55,26,32,23,0, 23,-30,-23,-30,-23,0
 ],[
  -23,0, -23,22,-42,33,-47,55,
  -49,62,-48,66,-44,74, -38,87,-35,96,-25,94, -25,94,-25,94,-25,94,
  -23,100,-18,105,-14,105, -9,106,-5,104,-3,102, -3,102,-3,102,-3,102,
  -1,107,3,112,9,112, 16,112,20,109,23,104, 23,104,23,104,23,104,
  30,108,38,101,39,95, 43,82,43,78,43,73, 43,60,39,48,35,39,
  28,25,24,20,23,0, 23,-30,-23,-30,-23,0
 ]);
 function cubics(q,close=true){
  const p=new Path2D();p.moveTo(...H(q[0],q[1]));
  for(let i=2;i<q.length;i+=6)p.bezierCurveTo(...H(q[i],q[i+1]),...H(q[i+2],q[i+3]),...H(q[i+4],q[i+5]));
  if(close)p.closePath();
  return p;
 }
 const palm=cubics(palmOutline);
 const thumbOutline=morph([
  21,-5, 23,31,44,40,47,63, 49,77,55,83,52,93,
  51,99,53,108,47,108, 38,108,38,89,36,83, 34,77,29,77,20,73, 4,67,0,43,15,13
 ],[
  21,-5, 23,33,46,52,57,62, 66,71,81,76,84,86,
  87,92,81,95,76,93, 66,90,54,81,46,79, 38,77,30,85,18,73, 0,58,5,39,17,17
 ],[
  21,-5, 23,29,57,49,56,66, 55,75,52,82,51,86,
  48,92,44,94,39,92, 33,90,28,81,27,73, 25,69,21,67,19,66, 7,57,7,28,16,15
 ]);
 const thumb=cubics(thumbOutline);
 const side=(x,y)=>H(-y,x)
 const contour=[
  -8,-20, 22,-23,54,-17,77,-15, 87,-14,101,-8,112,-4,
  124,0,139,3,155,8, 166,11,166,19,157,20,
  150,21,145,20,139,20, 138,23,134,23,127,23,
  119,23,109,23,101,22, 98,24,90,23,83,22,
  61,19,47,19,34,21, 21,23,2,24,-6,20,
  -22,11,-22,-9,-8,-20
 ]
 const smooth=[
  -8,-20, 32,-22,54,-13,78,-9, 94,-6,105,1,118,7,
  133,15,144,24,155,36, 161,43,157,50,149,47,
  144,45,138,39,133,36, 136,42,130,45,121,42,
  117,40,107,36,99,32, 99,36,94,37,85,33,
  64,26,45,22,34,22, 21,23,2,24,-6,20,
  -22,11,-22,-9,-8,-20
 ]
 const profile=(a,b)=>{const pp=a.map((v,i)=>v*load+b[i]*(1-load));let p=new Path2D();p.moveTo(...side(...pp.slice(0,2)));for(let i=2;i<pp.length;i+=6)p.bezierCurveTo(...side(pp[i],pp[i+1]),...side(pp[i+2],pp[i+3]),...side(pp[i+4],pp[i+5]));return p}
 const flat=profile(contour,smooth)
 flat.closePath()
 const bridge=new Path2D()
 bridge.moveTo(...G(-20,-48));bridge.quadraticCurveTo(...G(-23,2),...side(15,21));bridge.lineTo(...side(32,18));bridge.lineTo(...G(18,-29));bridge.closePath()
 const shapes=[upper,fore,...(support?[flat]:[palm,thumb])];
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
 if(support){
   ctx.save();ctx.clip(flat)
   const paintMix=(a,b,col)=>{const p=profile(a,b);p.closePath();fill(p,col)}
   paintMix([-22,-16, 5,28,30,11,78,18, 123,20,145,16,167,18, 170,54,23,55,-22,34],[-22,-16, 5,28,30,11,78,25, 116,34,148,40,167,53, 170,75,27,64,-22,34],shade)
   paintMix([140,21, 128,18,114,10,89,6, 116,10,135,17,142,19],[134,39, 121,29,111,21,88,14, 111,18,127,29,136,35],ink)
   paintMix([101,24, 96,19,76,15,63,14, 77,13,98,17,104,22],[101,34, 96,30,78,24,63,20, 82,23,96,26,103,33],ink)
   paintMix([54,-5, 65,-4,79,-1,88,3, 83,-1,70,-5,54,-5],[54,-5, 65,-4,79,2,88,7, 83,2,70,-5,54,-5],shade)
   paintMix([150,9, 153,10,156,12,157,15, 156,12,154,9,150,9],[149,34, 151,36,153,40,153,43, 154,40,153,36,149,34],shade)
   ctx.restore()
 }else{
   ctx.save();ctx.clip(palm);
   const p=(n)=>palmOutline.slice(n*6,n*6+2);
   const tip=(n)=>p(n*3+1);
   const ends=[tip(1),tip(2),tip(3)];
   const crease=(n,rest,open,fist)=>{
    const [x,y]=ends[n],k=morph(rest,open,fist);
    return make(H,x-1.2,y+2,'C',k[0]-1.4,k[1],k[2]-1,k[3],k[4],k[5],'C',k[2]+2,k[3]+2,k[0]+1.2,k[1],x+1.35,y+2);
   };

   const taper=(n)=>{
     const q=palmOutline.slice(6*(n-1),6*(n+1)+2);
     const t=cubics([...q,q[10]+2,q[11]-3,q[8]+4,q[9]-4,q[6]+4,q[7]-4,q[4]+4,q[5]-5,q[2]+2,q[3],q[0],q[1]]);
     fill(t,shade);
   };
   taper(2);taper(5);taper(8);
   if(far){
    const R=(x,y)=>H(x,y*(1-.39*flex));
    if(flex<.53)paint(R,shade,33,29,'C',27,58,19,55,-18,66,'L',20,61,'L',35,77,'Q',35,63,33,29);
    if(flex<.49)paint(R,shade,-35,90,'C',-27,75,8,90,34,74,'Q',29,86,36,100,'Q',0,77,-35,90,'Z');
    if(flex<.46)paint(R,ink,-22,86,'Q',-12,80,-5,86,'Q',-11,82,-22,86,'M',-3,86,'Q',5,79,13,85,'Q',7,81,-3,86,'M',15,85,'Q',24,78,32,82,'Q',26,79,15,85);
   } else {
    paint(H,shade,-29,62,'Q',-23,72,-25,81,'Q',-25,71,-29,62,'M',-8,43,'Q',-3,62,-6,73,'Q',-6,61,-8,43,'M',13,46,'Q',16,60,14,66,'Q',14,58,13,46);
    if(flex<.7){
      for(const i of [8,11]){
       const [x,y]=p(i);
       paint(H,shade,x-4,y-8,'Q',x-3,y-13,x+3,y-11,'Q',x-1,y-11,x-4,y-8);
      }
    }
   }
   fill(crease(0,[-24,116,-20,97,-23,83],[-20,89,-18,85,-18,84],[-29,86,-32,78,-33,72]),ink);
   fill(crease(1,[-9,125,-4,104,-8,87],[-4,89,-4,85,-5,84],[-6,98,-11,88,-14,84]),ink);
   fill(crease(2,[12,101,12,91,11,85],[15,86,15,83,15,80],[21,99,19,91,14,82]),ink);
   ctx.restore();
   if(far&&flex>.42){
    const t=min(1,(flex-.42)/.51),r=t*t*(3-2*t);
    const adapt=(shape)=>shape.map((n,i)=>i%2?n*r+(1-r)*87:n*.9+n*.1*r+spread*(n/9));
    const arch=cubics(adapt([
      -50,72,-44,67,-44,52,-35,52,-28,52,-28,62,-25,67,
      -25,56,-23,50,-15,50,-8,50,-6,57,-4,64,
      -4,56,1,53,6,54,13,55,14,61,17,64,18,57,24,55,31,57
    ]),false);
    ctx.save();ctx.clip(palm);
    const dark=cubics(adapt([
     -44,74,-37,45,-15,49,-2,31,3,44,13,48,29,43,33,52,29,71,35,86,-6,91,-35,69,-44,74
    ]));
    fill(dark,shade);
    let fingers=new Path2D(arch);
    fingers.lineTo(...H(39,112));fingers.lineTo(...H(-55,139));fingers.closePath();
    fill(fingers,base);
    stroke(arch,1.4*r+.7);
    const inside=(n,px,py,mx,my)=>{
      const [x,y]=ends[n];
      const [u,v]=adapt([px,py]);
      return make(H,x-1.25,y+2.2,'Q',mx*r+(1-r)*x,my+19*(1-r),u-1.1,v-1,'L',u+1,v-1,'Q',mx*r+(1-r)*x+2.25,my+19*(1-r),x+1.25,y+2.2);
    };
    fill(inside(0,-25,67,-24,79),ink);
    fill(inside(1,-4,64,0,85),ink);
    fill(inside(2,17,64,23,88),ink);
    ctx.restore();
   }
   const shadeThumb=morph([32,64, 39,91,47,105, 37,107,34,92],[31,68, 51,74,76,92, 60,87,48,82],[32,63, 42,75,43,91, 35,90,34,71]);
   paint(H,shade,shadeThumb[0],shadeThumb[1],'Q',...shadeThumb.slice(2,6),'Q',...shadeThumb.slice(6,10),'Z');
   const thumbLine=morph([31,54, 31,68,32,96, 35,94, 34,70],[36,61, 34,68,36,80, 39,79, 37,70],[29,60, 39,74,39.3,96, 42,96, 42,74]);
   paint(H,ink,thumbLine[0],thumbLine[1],'Q',...thumbLine.slice(2,6),'L',...thumbLine.slice(6,8),'Q',...thumbLine.slice(8),thumbLine[0],thumbLine[1]);
   if(far&&flex>.36){
    const t=(flex-.36)/.64;
    const finger=(x,y)=>H(37+(x-37)*t,77+(y-77)*t);
    const surface=make(finger,17,23,'C',26,37,30,62,15,65,'C',-2,70,-9,85,2,88,
       'C',12,92,19,85,30,85,'Q',43,85,48,78,'L',54,58,'Q',46,33,17,23);
    ctx.save();ctx.clip(thumb);fill(surface,base);ctx.restore();
    const bridge=make(finger,17,23,'C',26,37,30,62,15,65,'C',-2,70,-9,85,2,88,
       'C',12,92,19,85,30,85,'Q',43,85,48,78,'Q',49,48,17,23);
    fill(bridge,base);
    const seam=make(finger,17,23,'C',26,37,30,62,15,65,'C',-2,70,-9,85,2,88,
       'C',12,92,19,85,30,85,'Q',43,85,48,78);
    stroke(seam,2.1*t);paint(finger,shade,2,82,'Q',6,85,11,82,'Q',7,84,2,82);
   }
 }
 ctx.restore();
}
module.exports={drawArm};
