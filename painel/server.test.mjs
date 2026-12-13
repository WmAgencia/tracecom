import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
process.env.PORT='0'
process.env.PANEL_PASSWORD=randomUUID()
process.env.IQ_MCP_TOKEN='mock'
const writes=[]
global.fetch=async(_,options)=>{
 const {method,params:{name,arguments:a}}=JSON.parse(options.body)
 if(method!=='tools/call')return Response.json({result:{}})
 let data
 if(name==='list_balances') data={balances:[{type:'regular',balance_id:91,amount:50},{type:'training',balance_id:94,amount:100}]}
 else if(name==='list_assets') data={assets:[{asset_id:7,is_open:true,profit_percent:80,expirations:[2200000000]}]}
 else if(name==='list_positions')data={positions:[{position_id:a.balance_id+10,status:'open',sell_profit:1}]}
 else{
 writes.push([name,a])
 if(name==='sell_position')return Response.json({result:{content:[{text:'ok'}]}})
 if(writes.length===2)throw Error('timeout')
 data={position_id:writes.length}
 }
 return Response.json({result:{structuredContent:data}})
}
const {handle,server}=await import('./server.mjs')
test.after(()=>server.close())
const ticket=async mode=>(await handle({action:'state',mode})).ticket
const open={action:'open',mode:4,count:3,asset:7,percent:80,expired:2200000000,direction:'call',amount:2}
test('lote com falha parcial sem repetição',async()=>{
 const p={...open,ticket:await ticket(4)}
 const r=await handle(p)
 assert.match(r.results[1],/Sem confirmação/)
 await assert.rejects(handle(p))
 assert.equal(writes.length,3)
 assert.ok(writes.every(([,a])=>a.balance_id===94))
})
test('proteções de conta, valor e vencimento',async()=>{
 for(const change of [{mode:1},{amount:100},{count:11},{percent:81},{expired:1},{amount:-1}]){
 await assert.rejects(handle({...open,...change,ticket:await ticket(change.mode??4)}))
 }
 await assert.rejects(handle({...open,mode:1,confirm:'REAL',ticket:await ticket(4)}))
 assert.equal(writes.length,3)
})
test('venda somente da conta selecionada e com cotação',async()=>{
 const p={action:'sell',mode:1,id:101,confirm:'REAL',quote:1}
 for(const change of [{id:104},{quote:2}])await assert.rejects(handle({...p,...change,ticket:await ticket(1)}))
 await handle({...p,ticket:await ticket(1)})
 assert.deepEqual(writes.at(-1),['sell_position',{position_id:101}])
})
