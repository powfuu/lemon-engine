const {act}=require('./torso.cjs')
const {front,back,daze}=require('./reaction.cjs')
const {launch,crash,recover}=require('./knocked.cjs')
const {death,revive}=require('./fate.cjs')
const {soul}=require('./soul.cjs')
const {effects}=require('./effects.cjs')
const planos=[
 ['Impacto-Frontal','Impacto frontal',40,950,960,1636,612,1590,.94,723,.665],
 ['Impacto-Trasero','Impacto por la espalda',48,1100,1024,1364,167,1331,.79,422,.665],
 ['Golpe-Fuerte','Golpe fuerte',44,872,1024,884,540,855,.485,678,.573],
 ['Caida','Caída al suelo',36,780,1800,872,1070,828,.98,678,.573],
 ['Incorporacion','Incorporación',72,1660,1024,884,540,855,.485,678,.573],
 ['Aturdimiento','Aturdimiento',80,2000,720,1024,286,988,.575,589,.65],
 ['Muerte','Muerte',88,2100,744,936,226,895,.455,483,.588],
 ['Revivir','Revivir',100,2450,812,818,286,792,.41,483,.588],
 ['Recolectar-Alma','Recolectar alma',108,2700,680,904,212,852,.488,492,.65]
]
function tercera(g,id,t,fx=false){
 if(id===9)return soul(g,t,fx)
 const p=[null,front,back,launch,crash,recover,daze,death,revive][id](t)
 if(fx)effects(g,id,t,p,false)
 act(g,p)
 if(fx)effects(g,id,t,p,true)
}
module.exports={tercera,planos}
