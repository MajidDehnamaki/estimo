const test = require('node:test')
const assert = require('node:assert/strict')
const {once} = require('node:events')
const WS = require('ws')
const server = require('./server')

test('two voters, private votes, host controls, reconnect and next round',{timeout:6000},async t=>{
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const host = '127.0.0.1:'+server.address().port
  t.after(()=>server.close())
  async function client(){
    const ws = new WS('ws://'+host)
    ws.on('message',raw=>{
      const data = JSON.parse(raw)
      ws.emit(data.invite ? 'invite' : 'state',data.invite || data)
    })
    t.after(()=>ws.terminate())
    await once(ws,'open')
    return ws
  }
  async function request(ws,action,data={}){
    const response = new Promise(resolve=>{
      function receive(state) {
        if (!state.error && action === 'reveal' && !state.open) return
        if (!state.error && action === 'vote' && state.mine !== data.value) return
        if (!state.error && action === 'next' && state.round !== (data.round || 1)+1) return
        if (!state.error && action === 'reset' && (state.open || state.people.some(p=>p.voted))) return
        ws.off('state',receive)
        resolve(state)
      }
      ws.on('state',receive)
    })
    ws.send(JSON.stringify({action,round:1,...data}))
    return response
  }
  const a = await client(), b = await client()
  const invitation = once(a,'invite')
  const room = await request(a,'create',{name:'A',title:'Sprint',deck:'fib'})
  assert.match(room.id,/^[\w-]{22}$/)
  assert.deepEqual(room.deck.slice(-2),['☕','∞'])
  const [qr] = await invitation
  assert.ok(qr.url.endsWith('/#room='+room.id))
  assert.equal((await fetch('http://'+host+'/qr/'+room.id)).status,404)
  assert.match((await fetch('http://'+host)).headers.get('x-robots-tag'),/noindex/)
  assert.match(qr.image,/^data:image\/png/)
  await request(a,'vote',{value:8})
  const guest = await request(b,'join',{name:'B',id:room.id})
  assert.equal(guest.people[0].voted,true)
  assert.equal(guest.people[0].vote,undefined)
  b.send(JSON.stringify({action:'reveal',round:1}))
  const voted = await request(b,'vote',{value:0})
  assert.equal(voted.open,false)
  assert.equal(voted.mine,0)
  const disconnected = new Promise(resolve=>{
    function onState(state) {
      if (state.people[1]?.online !== false) return
      a.off('state',onState)
      resolve()
    }
    a.on('state',onState)
  })
  b.close()
  await disconnected
  const c = await client()
  const resumed = await request(c,'join',{id:room.id,token:guest.token})
  assert.equal(resumed.people.length,2)
  assert.equal(resumed.mine,0)
  c.send(JSON.stringify({action:'reset',round:1}))
  assert.equal((await request(c,'vote',{value:0})).people[0].voted,true)
  const result = await request(a,'reveal')
  assert.deepEqual(result.people.map(p=>p.vote),[8,0])
  assert.equal(result.result,4)
  const cleared = await request(a,'reset')
  assert.equal(cleared.round,1)
  assert.equal(cleared.result,undefined)
  assert.equal(cleared.mine,null)
  await request(a,'vote',{value:3})
  await request(a,'reset')
  await request(a,'vote',{value:5})
  await request(a,'reveal')
  const next = await request(a,'next')
  assert.equal(next.round,2)
  assert.ok(next.people.every(p=>!p.voted))
  assert.equal(next.result,undefined)
  const d = await client()
  const regular = await request(d,'create',{name:'D',title:'Other',deck:'regular'})
  assert.ok(regular.deck.includes(4) && !room.deck.includes(4))
  assert.equal(regular.people.length,1)
  assert.deepEqual(regular.deck.slice(-2),['☕','∞'])
  await request(d,'vote',{value:'☕'})
  const coffee = await request(d,'reveal')
  assert.equal(coffee.result,null)
  assert.equal(coffee.people[0].vote,'☕')
  await request(a,'vote',{round:2,value:5})
  await request(c,'vote',{round:2,value:'∞'})
  const mixed = await request(a,'reveal',{round:2})
  assert.equal(mixed.result,5)
  assert.deepEqual(mixed.people.map(p=>p.vote),[5,'∞'])
  const probe = await client()
  for(let i=0;i<12;i++) assert.match((await request(probe,'join',{id:'invalid',name:'X'})).error,/پیدا/)
  const retry = await client()
  assert.match((await request(retry,'join',{id:room.id,name:'X'})).error,/دقیقه/)
})
