const { createCanvas,loadImage,Path2D }=require('@napi-rs/canvas');
const sharp=require('sharp');
const nodePath=require('node:path')
const duraciones=require('../datos/01/MFU-01-Idle.json').archivos.map(f=>f.duracion_ms)
let frameStart=0
const frames=duraciones.map((duration,i)=>{
 const phase=(frameStart+duration/2-72)/50
 frameStart+=duration
 return {phase,blink:({17:.62,18:1,19:.42})[i]||0}
})
const { sin, cos, PI, atan2, hypot }=Math;
sharp.cache(false);sharp.concurrency(2);
const W=400,H=1696,X=304,Y=136,S=3;
const skin='#FAEBD4',shade='#E2B7A0',deep='#CC947A',ink='#1D0304',plum='#906B72',half='#805A63',dark='#704951';
const shift=(x,y)=>(a,b)=>[a+x,b+y];
const rotate=(cx,cy,ox,oy,a)=>(x,y)=>[cx+(x-ox)*cos(a)-(y-oy)*sin(a),cy+(x-ox)*sin(a)+(y-oy)*cos(a)];
const mix=(p,q,t)=>[p[0]+(q[0]-p[0])*t,p[1]+(q[1]-p[1])*t];
const blend=(p,q,t)=>(x,y)=>mix(p(x,y),q(x,y),t);
function motion(i){
  function air(delay=0){
    let u=(i-delay*20)/80;u-=Math.floor(u);
    let s=u<.41?u/.41:(1-u)/.59;
    let a=s*s*(3-2*s);
    return a*.45+.55*(.5-.5*cos(PI*s));
  }
  const belly=air(-.11),cage=air(.025),scap=air(.105),nape=air(.15),follow=air(.24),soft=.6*air(.133)+.4*air(.19);
  const a=air(),v=air(-.26)-air(.31), w=air(.17)-air(.72);
  const ns=nape-.225, rb=cage-.23, os=scap-.23,sh=soft-.23,be=belly-.22;
  const hdx=-6.7*ns+1.8*v,hdy=-14.4*ns,tilt=(-.63*ns+.56*w)*PI/180;
  const head=rotate(476+hdx,382+hdy,476,382,tilt);
  const shoulder=shift(-9.2*os-1.85*v,-21.5*os-.94*w);
  const neck=blend(head,shoulder,.46), sternum=shift(3.2*rb,-19.7*rb);
  const ribs=shift(8.8*rb,-18.3*rb),abd=shift(13.45*be,-2.8*be);
  const bust=shift(12.4*rb+3.1*(soft-cage),-21*rb-7.6*sh+.77*v);
  const under=shift(7*rb+3.2*sh,-16.3*rb-8.3*sh);
  const back=shift(-5.8*rb,-14.5*rb),shoulderJoint=shoulder(454,509);
  const ua=-.009*(follow-.22)+.014*w;
  const upper=rotate(...shoulderJoint,454,509,ua);
  const elbow=upper(436,718);
  const fa=.021*(follow-.22)-.018*v+.015*(air(.42)-air(.96));
  const fore=rotate(...elbow,436,718,fa);
  const wrist=fore(480,918);
  const ha=fa*.57+.026*(air(.465)-.22)-.011*w;
  const hand=rotate(...wrist,480,918,ha);
  const arm=blend(shoulder,upper,.65);
  return {i,a,v,w,head,hdx,hdy,tilt,shoulder,neck,sternum,ribs,abd,bust,under,back,arm,upper,fore,hand,elbow,wrist,flex:air(.53)-.28};
}
let headImg,legs,canvas,ctx;
async function setup(){
 await setupLid();
 let src=await sharp(nodePath.join(__dirname,'../referencias/perfil.png')).ensureAlpha().raw().toBuffer(),f=Buffer.from(src);
 for(let i=0;i<f.length;i+=4)if(f[i+3]<2)f.writeUInt32LE(0,i);
 const original=()=>sharp(f,{raw:{width:960,height:1832,channels:4}});
 const headCel=await original().extract({left:370,top:159,width:238,height:243}).resize(238*S,243*S,{kernel:'lanczos3'}).png().toBuffer();
 headImg=await loadImage(headCel);
 legs=await original().extract({left:X,top:Y,width:W,height:H}).raw().toBuffer();
 canvas=createCanvas(W*S,(1124-Y)*S); ctx=canvas.getContext('2d');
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
 const lead=[m(H(439.9,394)),c(H(434.4,425),N(424,438),N(410,469)),c(O(388,512),K(382,547),K(402,605)),c(K(413,631),K(445,675),K(445,715)),c(D(445,745),[434,778],[416,801]),c([404,814],[386.5,827.5],[373.7,844.5])];
 const right=[m(H(516.6,394)),c(H(513,414),N(511,449),N(523,464)),c(N(538,487),S(548,495),S(574,508.5)),c(L(607,525),B(662,548.5),B(670.8,612.5)),c(B(678,651),U(644,698.5),U(583.2,693.4)),c(R(580,710),A(571,726),A(575,746.5)),c(A(578,766),[597.2,782],[590.5,844.5])];
 const body=[...lead,l([590.5,844.5])];
 for(let n=right.length-1;n>0;n--){let p=right[n];body.push(c(p[2],p[1],right[n-1].at(-1)))}
 body.push(z); paint(body,skin);
 paint([m(H(503,393)),l(H(516,393)),l(H(513,409)),q(H(509,402),H(503,393))],shade);
 paint([m(H(440,393)),l(H(447,393)),l(H(439,404)),z],shade);
 paint([m(N(498,462)),q(N(507,463.4),N(518.8,467)),q(N(505,467),N(498,462))],shade);
 paint([m(K(402,519)),c(K(400,545),K(403,574),K(408,586)),l(K(406,607)),q(K(391,570),K(402,519))],shade);
 paint([m(K(413,678)),c(K(414,722),K(416,743),[411,796]),c([433,755],K(470,765),K(485,720)),q(K(485,696),K(493,690)),z],shade);
 paint([m(R(542,689)),q(R(566,700),R(579,709)),l(R(582,694)),z],shade);
 line(lead,3.35);line(right,3.45);
 const band=[start(377,840.4),c([412,816],[456,797.5],[506,813.8]),c([526,820],[538,833],[555,844]),l([544,844]),c([526,824],[506,813],[480,811.1]),c([438,810],[407,822],[377,840.9])];
 path(band,plum,ink,2.1);
 const armPit=blend(T,K,.5),side=blend(T,B,.4);
 paint([m(armPit(487,540)),c(armPit(500,566),armPit(502,606),side(546,622)),l(side(532,643)),l(armPit(467,648)),z],shade);
 paint([m(armPit(503,605)),q(armPit(508,619),armPit(518,633)),l(armPit(526,636)),q(armPit(512,620),armPit(503,605))],deep);
 paint([m(armPit(504,609)),q(armPit(512,624),side(525,634)),l(side(519,635)),q(armPit(513,627),armPit(504,609))],ink);
 const pitEnd=side(562,526);
 const top=[m(pitEnd),c(L(595,549.5),B(646,588.5),B(671,612.5)),c(B(679,654),B(646,699.8),U(595.4,696.5)),q(U(589,696.3),U(583,695)),c(U(553,695),K(506,693.8),K(482,694.5)),q(K(476,695),K(471,687)),l(K(444,658)),l(K(445,611)),c(armPit(456,632),side(521,645),side(553,620)),c(side(585,595.6),side(584,554),pitEnd),z];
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
function drawArm(d){
 const {shoulder:T,upper:U,fore:F,hand:G,flex,bust:B,back:K}=d;
 const mid=blend(U,F,.45),up=blend(U,T,.5),wrist=blend(F,G,.4),ap=blend(T,K,.5),side=blend(T,B,.4);
 const J=(x,y)=>G(x-1.6*flex*Math.max(0,(y-1007)/74),y-.57*flex*Math.max(0,(y-1007)/74));
 const shoulderLine=[m(U(404.8,579)),c(T(395,543),T(403,487),T(426,461.8)),c(T(444,443),T(465.8,446.3),T(483,460.7)),q(T(507,480.7),side(562,526))];
 line(shoulderLine,4.78);
 line(shoulderLine,1.1,'#623C45');
 const outline=[m(up(407.8,531.5)),c(up(407.6,548.2),U(406,563.5),U(404.9,581)),c(U(401,628),U(400.3,667),mid(402.3,701.3)),c(mid(402.9,711.7),mid(399.3,723.6),mid(403,740.5)),c(F(408.5,767),F(408.1,795),F(420.5,824)),c(F(434,864.8),wrist(456.8,906),G(458.5,944)),c(G(455,965),G(461,991.7),G(465,1011)),c(G(469,1033),J(474,1063),J(485.1,1062.5)),c(J(487.4,1072.6),J(495,1085.7),J(501.3,1075.5)),c(J(504.5,1087.3),J(515.6,1089.5),J(516.3,1075)),c(J(516.7,1065),J(515.4,1046),J(513.8,1034)),c(J(521.2,1038),J(516.9,1070.7),J(525.5,1074)),c(J(535.1,1078.9),J(535.1,1051.4),J(534.1,1024)),c(J(535.7,1030.6),J(544,1032.3),J(542.7,1022.7)),c(G(541.5,1014.3),G(545.1,1009.4),G(542.8,999.5)),c(G(538.9,984),G(540.6,977.8),G(534,963.6)),c(G(527.4,949.3),G(514.5,936.8),wrist(510,926.2)),c(wrist(491.7,881.7),F(495.2,839.2),F(485,792.5)),c(F(479,750.8),mid(469.5,739.4),mid(470.4,715.1)),c(mid(471.7,692),U(484,620),U(489.3,571.1)),c(up(491.2,553),up(497.6,542.8),up(501.7,530.4))];
 const cap=[...outline,c(up(508,486),T(463,456),T(444,463)),q(T(409,481),up(407.8,531.5)),z];
 let limb=paint(cap,skin);
 ctx.save();ctx.clip(limb);
 paint([m(up(404,515)),q(up(410.6,552),U(405.7,574)),q(U(398.3,642),U(403.7,712)),q(U(395,641),up(404,515))],shade);
 paint([m(mid(402,725)),c(F(410,741),F(412.8,784),F(421.4,813.7)),q(F(436,864),wrist(453.4,901)),q(F(436,891),mid(396,757)),z],shade);
 paint([m(J(465,1016)),c(J(470,1031),J(475,1054.7),J(483,1051.6)),q(J(488,1063),J(499,1063.8)),l(J(505,1080)),l(J(487,1082)),l(J(463,1064)),z],shade);
 paint([m(J(494,1008)),q(J(500,1036),J(505,1079)),l(J(499,1070)),z],shade);
 paint([m(J(511,1008)),q(J(520.1,1047.6),J(525,1073.3)),l(J(511,1061)),z],shade);
 paint([m(J(527,973)),q(J(535,1004),J(541.8,1030.1)),l(J(534,1029)),z],shade);
 paint([m(J(525.5,1066.4)),q(J(526.4,1060.2),J(531.3,1060.4)),q(J(528,1062.1),J(525.5,1066.4))],shade);
 paint([m(J(507,1075.4)),q(J(506.2,1070.7),J(510.9,1071.5)),q(J(508.6,1072),J(507,1075.4)),z],shade);
 ctx.restore();
 line(outline,2.59);
 line(outline.slice(0,7),2.82);
 paint([m(up(408,524)),l(up(406.3,532)),l(up(409.1,532)),z],ink);
 paint([m(up(503.4,525.8)),l(up(502.7,531.7)),l(up(500,531.1)),z],ink);
 paint([m(J(476.1,1003)),c(J(476.2,1019),J(479,1049),J(484,1064)),l(J(486.5,1063.4)),c(J(483,1050.5),J(480,1013.4),J(478.4,1009)),z],ink);
 paint([m(J(492,1004)),c(J(492.8,1027),J(496.8,1068.6),J(500.7,1077.5)),l(J(503.4,1076.9)),q(J(496.4,1035),J(495.2,1013.3)),z],ink);
 paint([m(J(511.6,1004)),q(J(510.1,1015.9),J(512.45,1036.4)),l(J(515.6,1035.1)),q(J(515.6,1028.6),J(511.6,1004))],ink);
 paint([m(G(526.3,976)),c(G(527.6,990),G(532.2,1004),J(532.9,1027.9)),l(J(535.6,1025.5)),q(G(533.6,988),G(526.3,976))],ink);
}
let lidCel,lid=0;
async function setupLid(){
 const file=nodePath.join(__dirname,'../referencias/parpado.png');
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
 ctx.restore();
}
function coveredLeg(){
 ctx.fillStyle=skin;
 ctx.fillRect(402,834,123,266);
 ctx.fillRect(352,845,258,268);
}
async function render(i,blink=0){
 lid=blink;
 const d=motion(i);
 ctx.resetTransform();ctx.clearRect(0,0,canvas.width,canvas.height);ctx.save();
 ctx.scale(S,S);ctx.translate(-X,-Y);
 ctx.lineCap='round';ctx.lineJoin='round';
 drawTrunk(d);face(d);coveredLeg();drawArm(d);ctx.restore();
 const hi=ctx.getImageData(0,0,canvas.width,canvas.height);
 const buf=await sharp(Buffer.from(hi.data.buffer),{raw:{width:canvas.width,height:canvas.height,channels:4}}).resize(W,1124-Y,{kernel:sharp.kernel.lanczos3}).raw().toBuffer();
 const out=Buffer.from(legs);
 buf.copy(out,0,0,W*4*(816-Y));
 for(let y=816;y<1103;y++)for(let x=319;x<702;x++){
   const j=4*((y-Y)*W+x-X);
   let left=Math.min(421,399+(y-816)*.24),right=Math.min(565,498+(y-816)*.51);
   let seam=(x<left||x>right)?(x<left?824:833):1105;
   let t=Math.min(1,(seam-y)/7);if(x>392&&x<408&&y>=817&&y<=831)t=Math.max(Math.min(1,(824-y)/7),Math.min(1,Math.max(0,(x-397)/10)));
   if(t<=0)continue;
   if(t>=1)out.writeUInt32LE(buf.readUInt32LE(j),j);
   else{
    let u=buf[j+3]*t,b=out[j+3]*(1-t);
    if(u+b<.5)out.writeUInt32LE(0,j);
    else{
      for(let n=0;n<3;n++)out[j+n]=Math.round((buf[j+n]*u+out[j+n]*b)/(u+b));
      out[j+3]=Math.round(u+b);
    }
   }
 }
 return out;
}
const img=b=>sharp(b,{raw:{width:W,height:H,channels:4}});
const stage=createCanvas(W,H),inkLayer=stage.getContext('2d')
async function drawIdle(g,i){
  const frame=frames[i]
  const pixels=await render(frame.phase,frame.blink)
  const {ImageData}=require('@napi-rs/canvas')
  const rgba=new Uint8ClampedArray(pixels.buffer,pixels.byteOffset,pixels.length)
  inkLayer.putImageData(new ImageData(rgba,W,H),0,0)
  g.save()
  g.imageSmoothingEnabled=true
  g.imageSmoothingQuality='medium'
  g.drawImage(stage,-176,-1671)
  g.restore()
}
const rawIdle=i=>render(frames[i].phase,frames[i].blink)
module.exports={setup,drawIdle,motion,render,rawIdle}
