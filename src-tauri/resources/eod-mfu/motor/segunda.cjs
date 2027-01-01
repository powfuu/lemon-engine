const {act}=require('./torso.cjs')
const {retreat,tired,crouch,platform}=require('./traverse.cjs')
const {state,ledge}=require('./ledge.cjs')
const {climb}=require('./climb.cjs')
function segunda(g,id,t,escenario=false){
 if(id===8)return climb(g,t,escenario)
 if(id===6||id===7){
  if(escenario)return ledge(g,t,id===7)
  const {p,camera}=state(t,id===7)
  g.save()
  g.translate(...camera)
  act(g,p)
  g.restore()
  return
 }
 const p=id===1?retreat(t):id===2?tired(t):id===3?retreat(t,true):id===4?crouch(t):platform(t)
 act(g,p)
}
module.exports={segunda}
