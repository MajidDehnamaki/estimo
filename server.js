const http = require('node:http')
const { readFileSync } = require('node:fs')
const { randomBytes, randomUUID } = require('node:crypto')
const { networkInterfaces } = require('node:os')
const { WebSocketServer } = require('ws')
const QR = require('qrcode')

const lan = Object.entries(networkInterfaces())
  .filter(([name]) => !/vmware|virtual|tun|vpn/i.test(name))
  .flatMap(([, addresses]) => addresses)
  .find(a => !a.internal && a.family === 'IPv4')?.address
const files = new Map()
function asset(url, file, type) {
  files.set(url, [readFileSync(__dirname + '/' + file), type])
}
asset('/', 'index.html', 'text/html; charset=utf-8')
asset('/estimo.svg','estimo.svg','image/svg+xml')
asset('/icon.svg','icon.svg','image/svg+xml')
asset('/style.css','style.css','text/css')
asset('/app.js','app.js','text/javascript')
asset('/font.woff2','node_modules/@fontsource-variable/vazirmatn/files/vazirmatn-arabic-wght-normal.woff2','font/woff2')

const rooms = new Map()
const failures = new Map()
const server = http.createServer((req,res) => {
  res.setHeader('X-Robots-Tag','noindex, nofollow, noarchive')
  res.setHeader('Referrer-Policy','no-referrer')
  res.setHeader('Cache-Control','no-store')
  const path = req.url.split('?')[0]
  if (path === '/robots.txt') return res.writeHead(200,{'Content-Type':'text/plain'}).end('User-agent: *\nDisallow: /\n')
  const file = files.get(path)
  if (!file) return res.writeHead(404).end()
  res.writeHead(200, {'Content-Type':file[1]}).end(file[0])
})
const decks = {
  regular: [0,0.5,1,2,3,4,5,6,7,8,9,10,11,12],
  fib: [0,1,2,3,5,8,13,21,34,55,89]
}
function broadcast(room) {
  const players = [...room.members.values()]
  const people = players.map(p => ({
    name:p.name, host:p === room.host, voted:p.vote != null,
    vote:room.open ? p.vote : undefined, online:!!p.socket
  }))
  for (const [me,p] of players.entries()) {
    p.socket?.send(JSON.stringify({id:room.id,title:room.title,deck:room.deck,
      round:room.round,open:room.open,result:room.result,people,me,mine:p.vote,token:p.token}))
  }
}
const wss = new WebSocketServer({server,maxPayload:2048,
  verifyClient:({origin,req}) => !origin || origin === 'http://' + req.headers.host ||
    origin === 'https://' + req.headers.host || origin === process.env.PUBLIC_URL
})
const clean = (s,max) => typeof s === 'string' && s.length <= max && s.trim()
wss.on('connection', (socket,req) => {
  const ip = req.socket.remoteAddress
  let room, player
  const error = message => socket.send(JSON.stringify({error:message}))
  socket.alive = true
  socket.on('pong',()=> socket.alive = true)
  socket.on('message', raw => {
    let m
    try { m = JSON.parse(raw) } catch { return socket.close(1008) }
    if (!m || typeof m !== 'object') return socket.close(1008)
    if (!player) {
      if (m.action === 'create') {
        const title = clean(m.title,48)
        if (!title || !clean(m.name,24) || typeof m.deck !== 'string' || !Object.hasOwn(decks,m.deck)) return error('نام و نوع کارت‌ها را بررسی کنید.')
        let id
        do { id = randomBytes(16).toString('base64url') } while (rooms.has(id))
        room = {title,id,deck:[...decks[m.deck],'☕','∞'],members:new Map(),round:1,open:false}
        rooms.set(id,room)
      } else if (m.action === 'join') {
        const count = failures.get(ip) || 0
        if (count >= 12) return error('تلاش‌های ناموفق زیاد است. یک دقیقه دیگر امتحان کنید.')
        room = rooms.get(m.id)
        if (!room) {
          if (!count) setTimeout(()=>failures.delete(ip),60000).unref()
          failures.set(ip,count+1)
          return error('اتاق پیدا نشد. کد را بررسی کنید.')
        }
      } else return
      let member = room.members.get(m.token)
      if (!member) {
        if (!clean(m.name,24)) return error('نام خود را وارد کنید.')
        if (room.members.size >= 60) return error('ظرفیت اتاق تکمیل است.')
        member = {name:m.name.trim(), token:randomUUID(),vote:null}
        room.members.set(member.token,member)
        room.host ??= member
      }
      player = member
      clearTimeout(player.timer)
      player.socket?.close(4001)
      player.socket = socket
      const host = (req.headers.host || 'localhost').replace(/^(localhost|127\.0\.0\.1)(?=:|$)/, lan || '$1')
      const url = (process.env.PUBLIC_URL || 'http://' + host) + '/#room=' + room.id
      QR.toDataURL(url,{width:280,margin:4}).then(image=>{
        if (socket.readyState === 1) socket.send(JSON.stringify({invite:{url,image}}))
      }).catch(()=>socket.close(1011))
    } else {
      if (player.socket !== socket || m.round !== room.round) return
      if (m.action === 'vote' && !room.open && (m.value === null || room.deck.includes(m.value))) {
        player.vote = m.value
      } else if (player === room.host && m.action === 'reveal' && !room.open &&
        [...room.members.values()].some(p=>p.vote != null)) {
        room.open = true
        const votes = [...room.members.values()].map(p=>p.vote).filter(Number.isFinite)
        room.result = votes.length ? votes.reduce((sum,v)=>sum+v,0) / votes.length : null
      } else if (player === room.host && (m.action === 'reset' || (m.action === 'next' && room.open))) {
        room.open = false
        delete room.result
        if (m.action === 'next') room.round++
        for (const p of room.members.values()) p.vote = null
      } else if (m.action === 'leave') {
        remove()
        return socket.close()
      } else return
    }
    broadcast(room)
  })
  function remove() {
    room.members.delete(player.token)
    player.socket = null
    if (!room.members.size) rooms.delete(room.id)
    else {
      if (player === room.host) room.host = room.members.values().next().value
      broadcast(room)
    }
  }
  socket.on('error',()=>socket.terminate())
  socket.on('close',()=>{
    if (player?.socket !== socket) return
    player.socket = null
    player.timer = setTimeout(remove,10 * 60 * 1000).unref()
    broadcast(room)
  })
})
setInterval(()=>{
  for (const socket of wss.clients) {
    if (!socket.alive) socket.terminate()
    else { socket.alive = false; socket.ping() }
  }
},15000).unref()
if (require.main === module) server.listen(process.env.PORT || 3000,()=>{
  console.log('http://localhost:' + server.address().port, lan)
})
module.exports = server
