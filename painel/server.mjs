import {connect} from './iq.mjs'
import {createServer} from 'node:http'
import {randomUUID,timingSafeEqual} from 'node:crypto'
import {readFileSync} from 'node:fs'
const {IQ_MCP_TOKEN,PANEL_PASSWORD,RAILWAY_PUBLIC_DOMAIN,PORT=31640}=process.env
if(!IQ_MCP_TOKEN||!PANEL_PASSWORD||PANEL_PASSWORD.length<24)throw Error('Configure IQ_MCP_TOKEN e PANEL_PASSWORD')
const html=readFileSync(new URL('index.html',import.meta.url))
const credential=Buffer.from('Basic '+Buffer.from('tracecom:'+PANEL_PASSWORD).toString('base64'))
let client,busy=false,writes=[],tickets=new Map()
const check=(ok,msg)=>{if(!ok)throw Error(msg)}
async function call(name,args){
 client??=connect('Bearer '+IQ_MCP_TOKEN)
 try{return await (await client).call(name,args)}catch{client=null;throw Error('Falha na IQ. Confira as posições antes de tentar novamente.')}
}
async function account(mode){
 check(mode===4||mode===1,'Conta inválida')
 const rows=(await call('list_balances')).balances.filter(b=>b.type===(mode===4?'training':'regular'))
 check(rows.length===1 && Number.isSafeInteger(rows[0].balance_id),'Conta indisponível ou ambígua')
 return rows[0]
}
async function positions(id){
 return (await call('list_positions',{balance_id:id})).positions??[]
}
async function assets(){
 return (await call('list_assets',{only_enabled:true})).assets.filter(a=>a.is_open&&a.expirations?.length&&a.profit_percent>0)
}
export async function handle(p){
 if(p.action==='state'){
 const b=await account(p.mode)
 const [list,open]=await Promise.all([assets(),positions(b.balance_id)])
 for(const [key,v] of tickets)if(v.until<Date.now())tickets.delete(key)
 const ticket=randomUUID()
 tickets.set(ticket,{mode:p.mode,id:b.balance_id,until:Date.now()+45000})
 return {ticket,list,open,amount:b.amount,currency:b.currency}
 }
 const t=tickets.get(p.ticket)
 tickets.delete(p.ticket)
 check(t&&t.until>Date.now()&&t.mode===p.mode,'Atualize a conta')
 check(p.mode===4||p.confirm==='REAL','Confirme a conta real')
 check(!busy,'Há outra operação em andamento')
 busy=true
 try{
 const b=await account(p.mode)
 check(t.id===b.balance_id,'Conta alterada')
 let orders=[]
 if(p.action==='open'){
 check(Number.isInteger(p.count)&&p.count>=1&&p.count<=10,'Quantidade inválida')
 check(Number.isFinite(p.amount)&&p.amount>0&&Math.round(p.amount*100)/100===p.amount&&Math.round(p.amount*100)*p.count<=Math.round(b.amount*100),'Valor inválido ou saldo insuficiente')
 check(['call','put'].includes(p.direction),'Direção inválida')
 const a=(await assets()).find(x=>x.asset_id===p.asset)
 check(a&&a.profit_percent===p.percent&&a.expirations.includes(p.expired)&&p.expired>Date.now()/1000,'Ativo, retorno ou vencimento mudou')
 orders=Array.from({length:p.count},()=>['place_trade',{balance_id:t.id,asset_id:p.asset,amount:p.amount,direction:p.direction,profit_percent:p.percent,expired:p.expired}])
 }else{
 check(p.action==='sell'&&Number.isSafeInteger(p.id),'Pedido inválido')
 const row=(await positions(t.id)).find(x=>x.position_id===p.id&&x.status==='open')
 check(Number.isFinite(row?.sell_profit)&&row.sell_profit>=p.quote&&Number.isFinite(p.quote),'Cotação piorou ou venda indisponível')
 orders=[['sell_position',{position_id:p.id}]]
 }
 writes=writes.filter(time=>time>Date.now()-60000)
 check(writes.length+orders.length<=10,'Limite de 10 operações por minuto')
 writes.push(...orders.map(()=>Date.now()))
 const results=await Promise.allSettled(orders.map(([name,args])=>call(name,args)))
 return {results:results.map(r=>r.status==='fulfilled'?(r.value?.position_id?'Aberta #'+r.value.position_id:r.value?.received?'Venda recebida':'Sem confirmação'):'Sem confirmação. Consulte a IQ antes de repetir.')}
 }finally{busy=false}
}
export const server=createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store')
 res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
 if(req.url==='/health')return res.end('ok')
 const origin=RAILWAY_PUBLIC_DOMAIN?'https://'+RAILWAY_PUBLIC_DOMAIN:'http://127.0.0.1:'+PORT
 if(req.headers.host!==new URL(origin).host)return res.writeHead(403).end()
 const auth=Buffer.from(req.headers.authorization||'')
 if(auth.length!==credential.length||!timingSafeEqual(auth,credential))return res.writeHead(401,{'WWW-Authenticate':'Basic realm="Tracecom"'}).end()
 if(req.method==='GET'&&req.url==='/')return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(html)
 if(req.method!=='POST'||req.url!=='/api'||req.headers.origin!==origin||req.headers['content-type']!=='application/json')return res.writeHead(403).end()
 res.setHeader('Content-Type','application/json')
 try{
 let body=''
 for await(const chunk of req){body+=chunk;if(body.length>4096)throw Error('Pedido grande')}
 res.end(JSON.stringify(await handle(JSON.parse(body))))
 }catch(e){res.writeHead(400).end(JSON.stringify({error:e.message.slice(0,120)}))}
}).listen(PORT,process.env.RAILWAY_ENVIRONMENT?'0.0.0.0':'127.0.0.1')

