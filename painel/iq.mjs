export async function connect(auth){
 let session,id=0
 async function rpc(method,params={},notify=false){
 const headers={'content-type':'application/json',accept:'application/json, text/event-stream',authorization:auth}
 if(session) headers['mcp-session-id']=session
 const res=await fetch('https://binary-options.mcp.iqoption.com',{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',method,params,id:notify?undefined:++id}),signal:AbortSignal.timeout(12000)})
 if(!res.ok) throw Error('IQ HTTP '+res.status)
 session=res.headers.get('mcp-session-id')||session
 const raw=await res.text()
 if(notify)return
 const data=JSON.parse(raw.match(/^data: *(.*)$/m)?.[1]||raw)
 if(data.error||!data.result||data.result.isError)throw Error('IQ recusou a consulta ou ordem')
 return data.result
 }
 await rpc('initialize',{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'tracecom',version:'1.0'}})
 await rpc('notifications/initialized',{},true)
 return {rpc,async call(name,args={}){
 const r=await rpc('tools/call',{name,arguments:args})
 if(name==="sell_position" && r.content?.[0]?.text)return {received:true}
 return r.structuredContent??JSON.parse(r.content[0].text)
 }}
}

