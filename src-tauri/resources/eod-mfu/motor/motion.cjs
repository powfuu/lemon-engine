const {limb,arm,rot,add,clamp,lerp,off,R}=require('./torso.cjs'),{sole}=require('./leg.cjs')
const {PI,sin,cos,min,max,hypot,atan2,acos,abs,sqrt}=Math, tau=2*PI
const c=t=>cos(t*tau),s=t=>sin(t*tau),ss=t=>(t=clamp(t),t*t*(3-2*t))
function tween(t,data,cyc=false){
 let a=data
 if(cyc){let period=a.at(-1)[0]-a[0][0];t-=(Math.floor((t-a[0][0])/period))*period;a=[[a.at(-2)[0]-period,...a.at(-2).slice(1)],...a,[a[1][0]+period,...a[1].slice(1)]]}
 if(t<=a[0][0])return a[0].slice(1)
 if(t>=a.at(-1)[0])return a.at(-1).slice(1)
 let i=a.findIndex(v=>v[0]>t)-1
 let p=a[i-1]||a[i],q=a[i],r=a[i+1],v=a[i+2]||r,H=r[0]-q[0],x=(t-q[0])/H
 return q.map((n,j)=>{
 const b=(r[j]-p[j])/(r[0]-p[0]),e=(v[j]-n)/(v[0]-q[0])
 const h=(n-p[j])*(r[j]-n)<0?0:b,d=(v[j]-r[j])*(r[j]-n)<0?0:e
 return lerp(n,r[j],x*x*(3-2*x))+H*x*(1-x)*(h*(1-x)-d*x)
 }).slice(1)
}
function ik(x,y,th=344,sh=424){
 let l=clamp(hypot(x,y),sh-th+.1,th+sh-.5)
 let a=atan2(x,y)
 return [(a+acos(clamp((th*th+l*l-sh*sh)/(2*th*l),-1,1)))/R,(a-acos(clamp((sh*sh+l*l-th*th)/(2*sh*l),-1,1)))/R]
}
function foot(x,y,angle=0,above=0){
 return [...ik(x,y-sole(angle)-above),angle]
}
const ground=n=>limb(n).a[1]+sole(n[2])
const pivot=(deg,a=150)=>a*(1-cos(deg*R))+97*sin(deg*R)
const neutral={lean:0,tilt:0,bounce:0,sway:0,yaw:0,a:[-4.9,12.4,8,0],b:[-4.9,12.4,8,0],n:[1.7,-5.7,0],f:[1.7,-5.7,0],y:ground([1.7,-5.7,0])}
const track=(t,fast)=>tween(t,fast?[[0,776],[.096,711],[.155,727],[.235,788],[.34,851],[.382,857],[.454,823],[.5,776]]:[[0,806],[.13,765],[.226,788],[.326,832],[.406,848],[.5,806]],true)[0]
function plant(t,fast){
 let d=fast?311:242,sp=fast?3460:2230
 let toe=fast?ss((t-.097)/.16)*54:ss((t-.185)/.172)*52
 let x=d-sp*t+pivot(toe)
 return foot(x,track(t,fast),toe)
}
function stride(t,fast){
 const p=fast?.245:.342
 t=(t+1)%1
 if(t<=p)return plant(t,fast)
 let table=fast?
 [[p-.019,...plant(p-.019,1)],[p,...plant(p,1)],[.295,-35,-48,68],[.375,-33,-71,86],[.48,-18,-98,112],[.58,13,-108,113],[.68,49,-76,86],[.76,69,-37,48],[.83,65,-5,18],[.917,41,20,-7],[.958,36,16,-6],[1,...plant(0,1)],[1.04,...plant(.04,1)]]:
 [[p-.019,...plant(p-.019,0)],[p,...plant(p,0)],[.39,-22,-48,70],[.47,-20,-68,89],[.566,-8,-83,90],[.68,19,-68,70],[.76,38,-42,49],[.84,46,-12,21],[.932,32,12,-6],[.962,30,11,-4],[1,...plant(0,0)],[1.04,...plant(.04,0)]]
 return tween(t,table)
}
function gait(t,fast){
 const beat=2*t, sy=track(t,fast)
 const u=t=>fast?[-18-43*c(t+.056),67-53*c(t+.007),69-52*c(t-.006),1]:[-16-32*c(t+.043),70-35*c(t-.008),73-34*c(t-.017),1]
 const lag=beat-(fast?.32:.387)
 const p={y:sy,n:stride(t,fast),f:stride(t+.5,fast),a:u(t),b:u(t+.5),lean:(fast?16.8:8.1)-(fast?2.3:1.75)*c(beat-.15),tilt:(fast?6.6:2.5)+(fast?2.1:1.4)*c(beat-.26),yaw:-(fast?16:12)*c(t+.037),bounce:(fast?24:18)*c(lag)+2.5*c(2*lag+.18),sway:(fast?5:3)+(fast?8:6)*c(lag-.195)}
 return p
}
module.exports={ik,foot,ground,plant,track,tween,gait,neutral,clamp,lerp,ss,sole,pivot}
