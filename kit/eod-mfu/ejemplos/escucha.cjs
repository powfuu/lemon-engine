const {act,limb}=require('../motor/torso.cjs')
const {neutral,ss,foot}=require('../motor/motion.cjs')
const apoyo=limb(neutral.n).a[0]

function dibujar(g,t){
 const inclinar=ss(t/.33)*(1-ss((t-.58)/.42))
 const mirar=ss(t/.23)*(1-ss((t-.52)/.48))
 const seguir=ss((t-.07)/.33)*(1-ss((t-.64)/.36))
 const x=8*inclinar
 const y=neutral.y-24*inclinar
 const pierna=foot(apoyo-x,y)
 act(g,{
  ...neutral,x,y,
  lean:3*inclinar,
  tilt:-5*mirar,
  sway:2*seguir,
  bounce:3*(inclinar-seguir),
  n:pierna,f:pierna,
  a:[-4.9-3*seguir,12.4+6*seguir,8+4*seguir,.12*seguir],
  b:[-4.9+3*seguir,12.4+9*seguir,8+6*seguir,.12*seguir]
 })
}

module.exports={clave:'90-01',slug:'Escucha',nombre:'Escucha',n:32,ms:960,bucle:false,ancho:600,alto:1664,escala:.95,pivote:[255,1611],dibujar}
