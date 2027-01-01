const { createCanvas,loadImage,Path2D }=require('@napi-rs/canvas');
const sharp=require('sharp');
const fs=require('node:fs');
const { sin, cos, PI, atan2, hypot }=Math;
sharp.cache(false);sharp.concurrency(2);
const W=400,H=1696,X=304,Y=136,S=3;
const skin='#FAEBD4',shade='#E2B7A0',deep='#CC947A',ink='#1D0304',plum='#906B72',half='#805A63',dark='#704951';
const shift=(x,y)=>(a,b)=>[a+x,b+y];
const rotate=(cx,cy,ox,oy,a)=>(x,y)=>[cx+(x-ox)*cos(a)-(y-oy)*sin(a),cy+(x-ox)*sin(a)+(y-oy)*cos(a)];
const mix=(p,q,t)=>[p[0]+(q[0]-p[0])*t,p[1]+(q[1]-p[1])*t];
const blend=(p,q,t)=>(x,y)=>mix(p(x,y),q(x,y),t);
let headImg,ctx;
async function setup(){
 await setupLid()
 headImg=await loadImage(await sharp(require('node:path').join(__dirname,'../referencias/perfil.png')).extract({left:370,top:159,width:238,height:243}).resize(476,486).png().toBuffer())
}
function path(p,fill,stroke,width=2.7){
 const q=new Path2D();
 for(const a of p){
 if(a[0]==='M')q.moveTo(...a[1]);
 if(a[0]==='L')q.lineTo(...a[1]);
 if(a[0]==='C')q.bezierCurveTo(...a[1],...a[2],...a[3]);
 if(a[0]==='Q')q.quadraticCurveTo(...a[1],...a[2]);
 if(a[0]==='Z')q.closePath()
 }
 if(fill){ctx.fillStyle=fill;ctx.fill(q)}
 if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=width;ctx.stroke(q)}
 return q;
}
const m=p=>['M',p],l=p=>['L',p],c=(...p)=>['C',...p],q=(...p)=>['Q',...p],z=['Z'];
const paint=(p,color)=>path(p,color),line=(p,width=2.7,color=ink)=>path(p,null,color,width);
const start=(x,y)=>m([x,y]);
function drawTrunk(d){
 const {head:H,neck:N,shoulder:T,sternum:S,ribs:R,abd:A,bust:B,under:U,back:K}=d;
 const L=blend(S,B,.44),O=blend(K,T,.55),D=blend(K,A,.34);
 const P=d.pelvis
 const lead=[m(H(439.9,394)),c(H(434.4,422),O(405,468),O(395,507)),c(O(389,531),K(389,571),K(403,604)),c(K(416,637),K(434,670),K(437,694)),c(K(443,742),P(435,777),P(415,799)),c(P(398,817),P(385,831),P(373,845))];
 const V=U(583.2,693.4),W=P(590.5,845)
 const b1=add(mix(V,W,.27),[-11,-2]),b2=add(mix(V,W,.71),[-6,-2])
 const m1=mix(V,b1,.5),m2=mix(b1,b2,.5),m3=mix(b2,W,.5),h1=mix(m1,m2,.5),h2=mix(m2,m3,.5)
 const right=[m(H(516.6,394)),c(H(513,414),N(511,449),N(523,464)),c(N(538,487),S(548,495),S(574,508.5)),c(L(607,525),B(662,548.5),B(670.8,612.5)),c(B(678,651),U(644,698.5),U(583.2,693.4)),c(mix(R(578,712),m1,d.bend),mix(A(571,730),h1,d.bend),mix(A(575,746.5),mix(h1,h2,.5),d.bend)),c(mix(A(579,763),h2,d.bend),mix(P(597.2,782),m3,d.bend),W)];
 const body=[...lead,l(P(373,883)),l(P(588,877)),l(P(590.5,845))];
 for(let n=right.length-1;n>0;n--){let p=right[n];body.push(c(p[2],p[1],right[n-1].at(-1)))}
 body.push(z); const cut=paint(body,skin);ctx.save();ctx.clip(cut);
 paint([m(H(503,393)),l(H(516,393)),l(H(513,409)),q(H(509,402),H(503,393))],shade);
 paint([m(H(440,393)),l(H(447,393)),l(H(439,404)),z],shade);
 paint([m(N(498,462)),q(N(507,463.4),N(518.8,467)),q(N(505,467),N(498,462))],shade);
 paint([m(K(402,519)),c(K(400,545),K(403,574),K(408,586)),l(K(406,607)),q(K(391,570),K(402,519))],shade);
 paint([m(K(415,645)),c(K(437,698),K(450,734),P(427,779)),c(K(468,754),K(450,704),K(448,697)),q(K(444,676),K(415,645))],shade);
 paint([m(R(542,689)),q(R(566,700),R(579,709)),l(R(582,694)),z],shade);
 ctx.restore();line(lead,3.35);line(right,3.45);
 const ax=d.ax||0,armPit=blend(T,K,.5),side=blend(T,B,.4);
 paint([m(armPit(487,540)),c(armPit(500,566),armPit(502,606),side(546,622)),l(side(532,643)),l(armPit(467,648)),z],shade);
 const tuck=ssx(ax/4.7),edge=()=>side(523,636-ax*.65),underArm=blend(armPit,edge,tuck),insideArm=blend(side,edge,tuck)
 if(tuck<1){
 paint([m(underArm(503,605)),q(underArm(508,619),underArm(518,633)),l(underArm(526,636)),q(underArm(512,620),underArm(503,605))],deep);
 paint([m(underArm(504,609)),q(underArm(512,624),insideArm(525,634)),l(insideArm(519,635)),q(underArm(513,627),underArm(504,609))],ink);
 }
 const pitEnd=side(562,526);
 const top=[m(pitEnd),c(L(595,549.5),B(646,588.5),B(671,612.5)),c(B(679,654),B(646,699.8),U(595.4,696.5)),q(U(589,696.3),U(583,695)),c(U(553,695),K(506,693.8),K(482,694.5)),l(K(437,694)),c(K(434,670),K(416,637),K(403,604)),c(K(410,625),side(511,649-ax*.4),side(553,620-ax)),c(side(585,595.6-ax),side(584,554),pitEnd),z];
 let cloth=paint(top,plum);
 ctx.save();ctx.clip(cloth);
 paint([m(side(544,624)),c(side(572,673),B(651,682),B(672,620)),l(B(694,673)),l(U(616,717)),l(K(438,714)),l(K(430,619)),c(side(467,636),side(508,653),side(544,624))],half);
 paint([m(K(458,630)),c(K(503,631),U(526,658),U(541,666)),q(U(568,689),U(590,697)),l(U(523,709)),l(K(400,703)),z],dark);
 paint([m(K(485,637)),q(K(512,640),U(545,677)),l(K(476,677))],half);
 paint([m(K(457,682)),q(K(517,678),U(549,684)),l(U(576,697)),l(K(449,706))],plum);
 paint([m(K(488,638)),c(side(521,644),side(547,632),side(564,604)),c(side(547,637),side(516,650),K(488,638))],dark);
 ctx.restore();
 line(top,2.25);
 const hem=[m(U(583,695.1)),c(U(565,690),U(551,674),U(530,658.5)),q(U(535,666),U(549,678.8)),q(K(524,677),K(502,679)),q(K(522,679.2),U(553,682.2)),q(U(566,693.2),U(583,695.1))];
 paint(hem,ink);
 paint([m(K(473,676)),q(K(484.5,681.5),K(503,679)),q(K(480,679.8),K(473,676))],ink);
 line([m(B(671.2,612.3)),c(B(679,654),B(646,699.8),U(595.4,696.5)),q(U(589,696.3),U(583,695))],3.2);
}
let lidCel,lid=0;
async function setupLid(){
 const file=require('node:path').join(__dirname,'../referencias/parpado.png');
 const left=694,top=615,width=305,height=134;
 const a=await sharp(file).ensureAlpha().extract({left,top,width,height}).raw().toBuffer();
 for(let j=0;j<a.length;j+=4){
  const u=Math.min(1,Math.max(0,(224-a[j+1])/220));
  const mask=u<.042?0:Math.min(1,(u-.042)/.935);
  a[j]=29;a[j+1]=3;a[j+2]=4;a[j+3]=Math.round(255*mask)
 }
 lidCel=await loadImage(await sharp(a,{raw:{width,height,channels:4}}).resize(189,83).png().toBuffer());
}
function drawBlink(p){
 if(!p)return;
 const full=p===1;
 const k=full?1:p,sx=508.7+4.4*k,sy=277.7+13.25*k,ex=565-2.7*k,ey=294.5+10.2*k;
 const topLid=[start(504,273),l([529,274]),l([566.5,279.9]),l([567.1,291]),l([567.5,297]),l([562.1,298.2])];
 if(full){
  paint([...topLid,l([566,298]),l([565,314]),l([505,313]),z],skin);
  ctx.drawImage(lidCel,505.33,283.5,63,27.67);
  return;
 }
 const innerX=531.3+1.9*k, innerY=287.7+17.1*k;
 const cover=[start(504,273),l([529,274]),l([566.3,279.9]),l([567.1,291]),l([566.3,296.1]),l([ex,ey]),c([553.1,289.3+16*k],[543,288.6+17.8*k],[innerX,innerY]),q([532,299.6+5.4*k],[539,303.4]),l([510,307]),z];
 paint(cover,skin);
 const lash=[start(sx,sy),c([526,283+11.1*k],[538,279.8+20.1*k],[554,284.3+17.4*k]),q([563,286.7+15.6*k],[ex,ey]),q([552.3,289.6+16.9*k],[innerX,innerY]),q([533.9,297.8+6.7*k],[539,303.5]),c([530.2,296.5+7.3*k],[527.4,290+8.7*k],[sx,sy]),z];
 paint(lash,ink);
 const crease=[start(533-5*k,279.3+11.3*k),q([559.8,277.9+14.9*k],[562.8,286.8+12.6*k]),q([556.1,281.3+14.2*k],[533-5*k,279.3+11.3*k]),z];
 paint(crease,deep);
}

function face(d){
 ctx.save();
 ctx.translate(476+d.hdx,382+d.hdy);ctx.rotate(d.tilt);ctx.translate(-476,-382);
 ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='low';
 ctx.drawImage(headImg,370,159,238,243);
 drawBlink(lid);
 if(d.pant>.001){
   const b=d.pant
   paint([start(555,348),q([562,345],[572,347]),l([570.5,351]),l([570.5,355]),l([554,356]),z],skin)
   paint([start(557,351),q([563,348-2*b],[572,349-1*b]),l([571,352+3*b]),q([562,354+3*b],[557,351]),z],'#532528')
   paint([start(561,352),q([567,351],[571,352]),l([570.6,352+1.9*b]),q([565,354],[561,352]),z],'#BF7A68')
   line([start(557,351),q([564,348.5-2*b],[572,349-b])],1.3)
 }

 ctx.restore();
}
const {drawLeg}=require('./leg.cjs'),{drawArm}=require('./arm.cjs');
const R=Math.PI/180
const rot=([x,y],a)=>[x*cos(a*R)-y*sin(a*R),x*sin(a*R)+y*cos(a*R)]
const add=([x,y],[u,v])=>[x+u,y+v]
const off=(p,a,r)=>add(p,rot([0,r],-a))
const clamp=(v,l=0,h=1)=>Math.max(l,Math.min(v,h))
const lerp=(a,b,t)=>a+(b-a)*t
function arm(p,far){
 const a=far?p.b:p.a
 const {lean=0,yaw=0}=p
 const [u=-5,v=12,w=14,curl=0]=a
 const aim=far?(p.farShoulder||[0,0]):(p.nearShoulder||[0,0])
 const s=rot([ -16+(far?-yaw:yaw)+aim[0], -425+aim[1] ],lean)
 const e=off(s,u,p.arm1||211),wr=off(e,v,p.arm2||205)
 return {s,e,w:wr,far,angle:w,curl,hand:a[4]||p.hand||'relax',mirror:!!a[5]}
}
function limb(a,far){
 const [u=2,v=-5.6,angle=0,x=0,y=0,l=344,d=424]=a
 const h=[x,y],k=off(h,u,l)
 return {h,k,a:off(k,v,d),angle,far}
}
const ssx=t=>clamp(t)**2*(3-2*clamp(t))
function act(context,p){
 ctx=context
 const {lean=0,tilt=0,bounce=0,sway=0,yaw=0,eye=0,air=0}=p
 const near=limb(p.n,false),far=limb(p.f,true)
 const A=arm(p,false),B=arm(p,true)
 const rho=(p.pelvis??(lean*.53-clamp(((p.n[0]||0)+(p.f[0]||0)-22)*.09,0,14)))-lean
 const t=rotate(470,934,470,934,rho*R)
 const u=rotate(470,934,470,934,rho*R*.28)
 const tuck=p.tuck||0;const nx=58*tuck+(p.neckX||0),ny=78*tuck+(p.neckY||0);const H=rotate(476+nx,382+ny,476,382,(tilt-lean)*R)
 const d={bend:ssx((-rho-7)/17),tilt:(tilt-lean)*R,hdx:nx,hdy:ny,head:H,neck:blend(H,shift(0,0),.37),shoulder:shift(.20*yaw,0),sternum:shift(1.7*air,-3*air),ribs:shift(2*air,bounce*.21-3*air),abd:blend(u,shift(5*air,0),.35),bust:shift(sway+4*air,bounce-6*air),under:shift(sway*.85+3*air,.88*bounce-6*air),back:shift(-air*1.6,0),pelvis:t}
 if(p.sternum){d.sternum=shift(1.7*air+p.sternum[0],-3*air+p.sternum[1]);d.ax=Math.max(0,p.sternum[1])*.36}
 ctx.save();ctx.translate(p.x||0,-(p.y??874))
 if(p.flip)ctx.scale(-1,1)
 if(p.roll)ctx.rotate(p.roll*R)
 ctx.lineCap=ctx.lineJoin='round'
 const showArm=p.armDraw||drawArm;showArm(ctx,B)
 drawLeg(ctx,{...far,pelvis:rho+lean})
 ctx.save()
 ctx.rotate(lean*R);ctx.translate(-470,-934)
 const rump=[m(t(373,845)),c(t(352,895),t(351,955),t(381,994)),c(t(408,1028),t(461,1050),t(505,1037)),c(t(567,1013),t(585,940),t(590.5,845))]
 path([...rump,z],skin);line([m(t(381,994)),...rump.slice(2)],3.55)
 drawTrunk(d)
 d.pant=p.pant||0;lid=eye
 face(d)
 const band=[m(t(373,845)),c(t(405,816),t(456,794),t(500,810)),c(t(534,821),t(557,851),t(589.5,853.5)),c(t(587,899),t(584,926),t(568,964)),l(t(562,967)),c(t(559,894),t(544,841),t(501,822)),c(t(459,804),t(409,823),t(373,845)),z]
 const fabric=path(band,plum)
 ctx.save();ctx.clip(fabric)
 paint([m(t(492,810)),c(t(543,828),t(550,863),t(590,863)),l(t(601,990)),l(t(538,990)),z],half)
 ctx.restore()
 line(band,2.6);ctx.save();ctx.clip(fabric);const T=rotate(470,934,0,0,-((p.n[0]||0)+lean)*R);line([m(T(0,-101)),c(T(63,-101),T(99,-61),T(106,14)),c(T(115,89),T(100,149),T(84,202))],5.3);ctx.restore()
 const sh=shift(yaw+(p.nearShoulder?.[0]||0),p.nearShoulder?.[1]||0)
 const pin=shift(yaw*.30,0)
 const strap=[m(d.back(403,604)),c(d.back(396,541),pin(408,452),pin(453,462)),c(pin(475,466),sh(511,489),blend(d.shoulder,d.bust,.4)(562,526))]
 line(strap,5.1);line(strap,1.9,'#69444B')
 ctx.restore()
 drawLeg(ctx,{...near,pelvis:rho+lean})
 showArm(ctx,A)
 ctx.restore()
}
module.exports={setup,act,limb,arm,rot,add,clamp,lerp,off,R}
