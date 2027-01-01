const {initHeads,head}=require('./spinhead.cjs')
const {pens,C,Q,absPt:add,orient}=require('./giro.cjs')
const {clamp,lerp}=require('./torso.cjs'),{ss}=require('./motion.cjs')
const {cos,sin,PI,min,max,sqrt,hypot,atan2,abs,floor}=Math
const TAU=2*PI,s=a=>sin(a*TAU),c=a=>cos(a*TAU),phase=a=>a-floor(a)
const skin='#FAEBD4',shade='#E2B7A0',deep='#CC947A',ln='#1D0304',pl='#906B72',half='#805A63',dark='#704951'
const pitch=252,top=-796,rail=354
const initClimb=async()=>await initHeads()
function ladder(g,t){
 const {path,fill,stroke}=pens(g)
 g.save()
 const value=(stops)=>{const a=g.createLinearGradient(0,-985,0,990);for(const [v,col] of stops)a.addColorStop(v,col);return a}
 const grad=(col)=>value([[0,col+'00'],[.11,col+'F0'],[.87,col+'F0'],[1,col+'00']])
 for(let d of [-1,1]){
  const x=d*rail
  for(const [w,col] of [[48,'#292734'],[42,'#524f60'],[32,'#454254']]){
   g.fillStyle=grad(col);g.fillRect(x-w/2,-990,w,1980)
  }
  g.fillStyle=grad('#958075');g.fillRect(x-18,-990,2,1980)
 }
 for(let i=-3;i<9;i++){
  const y=top+pitch*(2*t+i)
  if(abs(y)>1004)continue
  g.save();g.translate(0,y);g.globalAlpha*=.92*ss((960-abs(y))/135)
  const bar=(x,y,w,h,r,col)=>{g.fillStyle=col;g.beginPath();g.roundRect(x,y,w,h,r);g.fill()}
  bar(-rail,-18,rail*2,36,6,'#282635')
  bar(-rail,-14,rail*2,27,6,'#5d5867')
  bar(-rail,-14,rail*2,3.8,2,'#ac8c7c')
  bar(-rail,6,rail*2,7,2,'#464352')
  for(const d of [-1,1]){
   const x=d*rail
   bar(x-28,-25,56,50,5,'#302b38')
   bar(x-26,-22,52,43,4,'#715e5c')
   bar(x-25,-22,50,4,2,'#bd9680')
   bar(x-23,-16,46,29,3,'#574d58')
   fill('#aa8979',[x,-10],[x+10,0],[x,10],[x-10,0],'z')
   fill('#66555a',[x,-4],[x+4,0],[x,4],[x-4,0],'z')
  }
  g.restore()
 }
 g.restore()
}
const release=(t,a,b)=>ss((t-a)/(b-a))
function grip(g,hand){
 const {path,fill,stroke}=pens(g)
 const {w,x,y,open,d}=hand
 g.save();g.translate(x,y);g.scale(d,1)
 const wx=(w[0]-x)*d,wy=w[1]-y
 const u=open
 const palm=path([wx-23,wy],C([wx-27,wy-24],[-40,34],[-41,2]),[-42,-20,-34,-26,-25,-28],[-19,-35,-5,-33],[-1,-37,11,-36,16,-32],[29,-32,37,-21,38,-9],[43,18,wx+23,wy-14,wx+23,wy],[wx+23,wy+20,wx-23,wy+20,wx-23,wy],'z')
 const thumb=path([-8,54],[-21,47,-46-u*10,34,-47-u*15,14],[-47-u*16,6,-41-u*15,2,-37-u*13,5],[-31-u*12,15,-26,20,-21,13],[-12,13,-10,28,-8,54])
 const fingers=[]
 for(let i=0;i<4;i++){
  const xx=-32+19*i+u*(i-1)*3,base=-11+[0,-3,-1,6][i]
  const high=-29+[2,-5,-2,7][i]-u*[25,29,21,15][i]
  const off=u*(i-1.6)*6
  const p=path([xx-9,base+8],[xx-10,base-7,xx-9+off,high+5],[xx-6+off,high-5,xx+7+off,high-4,xx+10+off,high+4],[xx+11+off,high+14,xx+11,base+10],[xx,base+14,xx-9,base+8])
  fingers.push(p)
 }
 for(const p of [palm,thumb,...fingers])stroke(ln,5.7,p)
 for(const p of [palm,thumb,...fingers])fill(skin,p)
 fill(shade,[wx-20,wy],[-21,44,-32,33,-40,15],[-38,30,-27,46,wx-20,wy])
 fill(shade,[-32,20],[-27,29,wx-14,wy-7],[-20,31,-32,20])
 fill(ln,[-42-u*9,8],[-36-u*6,12,-32-u*4,25],[-37-u*8,15,-42-u*9,11])
 for(let i=0;i<3;i++){
  const x=-22+19*i+u*(i-.5)*3,y=[-25,-30,-24][i]-u*[21,23,17][i]
  const off=u*(i-1)*6
  fill(ln,[x+off-1,y],[x-2,y+7,x+1,-2+i*3],[x+2,-15,x+off+2,y],'z')
  fill(shade,[x-14,1+i*3],[x-9,-3+i*3,x-3,1+i*3],[x-10,0+i*3,x-14,1+i*3])
 }
 g.restore()
}
function arm(g,h){
 const {path,fill,stroke}=pens(g)
 const {S,E,w,d}=h
 const U=orient(S,E,1),V=orient(E,w,1)
 const upper=path(U(-48,.09),C(U(-53,-.25),U(48,-.41),U(50,.02)),C(U(50,.35),U(36,.53),U(33,.97)),C(U(33,1.23),U(-31,1.25),U(-32,.98)),C(U(-33,.68),U(-49,.41),U(-48,.09)),'z')
 const fore=path(V(-33,.02),C(V(-32,-.21),V(32,-.24),V(33,.02)),C(V(38,.19),V(43,.32),V(36,.53)),C(V(31,.71),V(25,.86),V(23,1)),C(V(23,1.18),V(-23,1.18),V(-23,1)),C(V(-25,.79),V(-39,.53),V(-38,.29)),C(V(-38,.17),V(-33,.04),V(-33,.02)),'z')
 stroke(ln,6.1,upper);stroke(ln,6.1,fore)
 grip(g,h)
 fill(skin,upper);fill(skin,fore)
 g.save();g.clip(upper)
 fill(shade,U(d*51,.12),C(U(d*40,.44),U(d*34,.53),U(d*33,.74)),U(d*38,.50),U(d*58,.44),'z')
 g.restore()
 fill(skin,fore);g.save();g.clip(fore)
 fill(shade,V(-32,.02),C(V(-37,.26),V(-30,.52),V(-23,.89)),C(V(-28,.69),V(-46,.23),V(-32,.02)))
 g.restore()
 const q=d
 fill(shade,add(E,q*15,-18),Q(add(E,q*8,2),add(E,-q*8,6)),Q(add(E,q*14,8),add(E,q*15,-18)))
}
function lower(g,L){
 const {path,fill,stroke}=pens(g)
 const {d,A,K,B,y,lift,drop}=L
 const P=(u,v)=>[d*u,v],Z=(v,w)=>add(A,d*v,w)
 const V=orient(K,A,1),T=(x,y)=>V(d*x,y)
 const bottom=y-A[1],R=(x,y)=>Z(x+lift*9*y/100,y)
 const outer=T(48,.01),inner=T(-47,.025)
 const a=ss((K[1]-120)/175)
 const end=[0,27],wide=lerp(187,188,a)
 const depth=K[1]-drop
 const J=(u,y)=>P(u,y+drop)
 const bend=ss((255-depth)/97)
 const top=path(B,
   C(add(B,d*36,55),J(wide,-7),J(wide,69)),
   C(J(wide,113+22*a),T(48,-.205),outer),
   C(T(48,.113),T(57,.155),T(58,.334)),
   C(T(59,.556),T(30,.683),R(29,-29)),
   C(R(29,0),R(26,11),R(35,32)),
   C(R(43,48),R(52,bottom-19),R(42,bottom-10)),
   C(R(34,bottom-1),R(16,bottom+1),R(1,bottom)),
   C(R(-13,bottom-1),R(-35,bottom-1),R(-39,bottom-9)),
   C(R(-43,bottom-17),R(-43,47),R(-37,33)),
   C(R(-31,20),R(-27,8),R(-28,-26)),
   C(T(-29,.744),T(-65,.61),T(-65,.417)),
   C(T(-65,.234),T(-47,.165),inner),
   C(T(-47,-.103),J(42+29*bend,148),J(42,98)),
   C(J(14,91),J(0,66),end))
 stroke(ln,6.1,top);fill(skin,top)
 g.save();g.clip(top)
 fill(shade,T(-46,.044),C(T(-43,.201),T(-64,.28),T(-58,.452)),Q(T(-53,.562),T(-47,.615)),C(T(-40,.732),R(-26,-55),R(-28,-21)),C(R(-29,-59),T(-93,.62),T(-69,.236)),T(-45,.031))
 fill(shade,T(41,-.033),Q(T(40,.032),T(30,.08)),Q(T(42,.056),T(41,-.033)))
 fill(shade,T(-18,-.034),Q(T(-23,.073),T(-48,.108)),T(-44,.23),Q(T(-34,.114),T(-24,.091)),Q(T(-17,.068),T(-18,-.034)))
 fill(shade,R(-40,48),C(R(-36,bottom-4),R(28,bottom-4),R(45,49)),R(47,bottom),R(-41,bottom+7))
 fill(shade,R(-26,-12),Q(R(-27,8),R(-17,25)),Q(R(-31,15),R(-26,-12)))
 fill(shade,R(26,-15),Q(R(20,12),R(29,21)),Q(R(20,20),R(26,-15)))
 fill(shade,R(40,bottom-21),Q(R(27,bottom-16),R(23,bottom-8)),Q(R(24,bottom-17),R(40,bottom-21)))
 g.restore()
}
function trunk(g,p){
 const {path,fill,stroke}=pens(g)
 const {hands,legs,turn,skew}=p
 const f=(x,y)=>[x+turn*clamp((-y-100)/315),y+skew*x/130*clamp((-y-100)/315)]
 g.save();g.translate(turn,0)
 const face=head(g,180,turn*.072)
 g.restore()
 const N=add(face.left,turn,14),M=add(face.right,turn,14)
 const [a,b]=legs,[l,r]=hands
 const neck=(d)=>f(d*74,-479),pit=d=>f(d*117,-333),waist=d=>f(d*83,-190)
 const bandX=d=>f(d*99,-232),rimX=d=>f(d*105,-268)
 const topS=(h)=>add(h.S,-h.d*5,-34)
 const edgeA=(d)=>[Q(f(d*34,-493),neck(d)),Q(f(d*106,-466),topS(d>0?r:l))]
 const edgeB=(d)=>[Q(f(d*108,-273),bandX(d)),Q(f(d*82,-215),waist(d)),Q(f(d*84,-169),d>0?b.B:a.B)]
 const body=path(N,...edgeA(-1),Q(f(-132,-373),pit(-1)),...edgeB(-1),[-33,-44],[33,-44],b.B,Q(f(84,-169),waist(1)),Q(f(82,-215),bandX(1)),Q(f(108,-273),pit(1)),Q(f(132,-373),topS(r)),Q(f(106,-466),neck(1)),Q(f(34,-493),M),'z')
 fill(skin,body)
 g.save();g.clip(body)
 
 fill(shade,f(0,-419),Q(f(-5,-381),f(1,-354)),Q(f(5,-399),f(0,-419)))
 fill(shade,f(-107,-279),C(f(-98,-252),f(-75,-231),f(-82,-178)),Q(f(-81,-211),f(-86,-215)),f(-112,-258))
 fill(shade,f(0,-109),Q(f(-7,-87),f(-1,-55)),Q(f(6,-89),f(0,-109)))
 fill(shade,f(1,-247),Q(f(-5,-227),f(0,-207)),Q(f(6,-217),f(1,-247)))
 const band=path(f(-124,-279),C(f(-73,-252),f(73,-252),f(124,-279)),f(114,-221),Q(f(0,-244),f(-114,-221)),'z')
 fill(half,band);stroke(ln,2.7,band)
 fill(pl,f(-12,-261),f(12,-261),f(12,-234),f(-12,-234),'z');stroke(ln,2.5,f(-12,-261),f(12,-261),f(12,-234),f(-12,-234),'z')
 stroke(dark,2,f(-3,-260),f(-3,-234))
 for(const d of [-1,1]){
  const strap=path(f(88*d,-483),Q(f(87*d,-389),f(60*d,-262)))
  stroke(ln,6.6,strap);stroke('#69444B',2.4,strap)
 }
 g.restore()
 for(const h of hands){
  const d=h.d
  const S=h.S
  fill(skin,add(S,-d*32,-7),add(S,-d*6,-31),Q(add(S,d*24,-23),add(S,d*37,0)),Q(f(d*121,-363),pit(d)),f(d*83,-340),'z')
  stroke(ln,3.2,d<0?N:M,Q(f(d*34,-493),neck(d)),Q(f(d*93,-473),add(S,-d*20,-42)))
  fill(ln,add(S,-d*21,-44),Q(add(S,-d*12,-42),add(S,d*7,-35)),Q(add(S,-d*11,-40),add(S,-d*20,-40)))
  stroke(ln,3.2,pit(d),...edgeB(d))
  fill(ln,add(pit(d),-1*d,1),Q(f(120*d,-355),f(132*d,-378)),Q(f(124*d,-355),add(pit(d),d*1.6,2)))
 }
 g.save();g.translate(turn,14);face.paint();g.restore()
}
function hips(g,p){
 const {path,fill,stroke}=pens(g)
 const [l,r]=p.legs
 fill(skin,[-61,-68],[61,-68],[46,58],[11,61],[0,38],[-11,61],[-46,58],'z')
 for(let h of [l,r]){
  const d=h.d
  const P=(u,y)=>[u*d,y+h.drop*clamp(y/59)]
  const base=P(0,27)
  const cross=P(42,98)
  fill(skin,[0,-46],P(96,-68),P(117,68),P(91,92),cross,C(P(14,91),P(0,66),base),[0,-45])
  const mark=path(P(137,59),C(P(117,87),P(73,106),cross),C(P(14,91),P(0,66),base),C(P(11,97),P(91,98),P(137,59)))
  fill(shade,mark)
  const edge=path(cross,C(P(66,103),P(88,99),P(108,86)),C(P(91,100),P(65,107),P(42,101)))
  fill(ln,edge)
 }
 const rim=path(l.B,C(add(l.B,35,3),[-59,-56],[0,-60]),C([59,-63],add(r.B,-32,7),r.B))
 const garment=path(l.B,C(add(l.B,35,3),[-59,-56],[0,-60]),C([59,-63],add(r.B,-32,7),r.B),C(add(r.B,-29,6),[12,-40],[4,21]),Q([0,24],[-4,21]),C([-12,-40],add(l.B,29,6),l.B),'z')
 fill(pl,garment);stroke(ln,2.8,garment)
 stroke(ln,4,rim);stroke(half,1.3,rim)
 fill(half,[-11,-32],[0,-14,9,-35],[3,18],[-2,19],'z')
 fill(ln,[-1,22],[-4,-3,0,-28],[2,-3,1,22])
}
function points(t){
 const dx=26*c(t+.06),dy=-23-13*s(2*t-.07)
 const turn=-17*c(t+.1),skew=-17*c(t+.06)
 const p={turn,skew,dx,dy}
 p.hands=[-1,1].map(d=>{
  const u=phase(t+(d===1?0:.5))
  const v=release(u,.583,.985),open=sin(v*PI),x=d*(215+31*open)-dx
  const y=top+pitch*2*(u-v)-dy
  const S=[d*123+turn,-422+d*skew]
  const w=[x+d*(12+11*open),y+60+12*open]
  const [a,b]=[w[0]-S[0],w[1]-S[1]],z=hypot(a,b)
  const dep=lerp(171,106,ss((z-108)/224))-55*open
  const q=hypot(dep,z),len=(211*211+q*q-205*205)/(2*q)
  const rad=sqrt(max(0,211**2-len**2))
  const angle=atan2(b,abs(a))+PI*.5
  const E=[S[0]+a*len/q+d*rad*cos(angle),S[1]+b*len/q+rad*sin(angle)]
  return {d,x,y,w,E,S,open,u}
 })
 p.legs=[-1,1].map(d=>{
  const u=phase(t+(d===1?.5:0)-.048)
  const v=release(u,.592,.97),lift=sin(v*PI),x=d*(116+33*lift)-dx
  const y=top+pitch*(5+.096+2*(u-v))-dy-13
  const A=[x,y-77-38*lift],drop=9.4*s(u-.34)
  const H=[78*d,drop],B=[d*129,-99+drop*.64]
  const a=A[0]-H[0],b=A[1]-H[1],z=-77-73*lift
  const q=hypot(a,b,z),r=(344**2+q**2-424**2)/(2*q),rad=sqrt(max(0,344**2-r**2))
  const k=ss((b-383)/344),e=.107-.091*k,ey=-(e*d*a+sqrt(1-e*e)*z)/b
  const mult=rad/sqrt(1+ey*ey)
  const K=[H[0]+r*a/q+d*mult*e,H[1]+r*b/q+mult*ey]
  return {d,x,y,lift,A,K,H,B,drop,u}
 })
 return p
}
function climb(g,t,ladderVisible=false){
 t=phase(t)
 const p=points(t)
 g.save();g.lineCap=g.lineJoin='round'
 if(ladderVisible)ladder(g,t)
 g.translate(p.dx,p.dy)
 for(const h of p.hands)arm(g,h)
 const {fill}=pens(g);fill(skin,p.legs[0].B,[0,-105],p.legs[1].B,[63,19],[-63,19],'z')
 for(const l of p.legs)lower(g,l)
 trunk(g,p);hips(g,p)
 g.restore()
}
module.exports={climb,initClimb,points}
