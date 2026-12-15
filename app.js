const $ = id => document.getElementById(id)
const number = n => n.toLocaleString('fa-IR',{maximumFractionDigits:2})
const dialog = document.querySelector('dialog')
$('help').onclick = () => dialog.showModal()
dialog.querySelector('button').onclick = () => dialog.close()
let joining, socket, state, resumeRequest, retryTimer, stopped = false
let editingVote = false
function mode(join) {
  joining = join
  $('create').ariaPressed = String(!join)
  $('join').ariaPressed = String(join)
  $('codeLabel').hidden = $('code').disabled = !join
  $('titleLabel').hidden = $('options').hidden = $('title').disabled = join
  $('submit').textContent = join ? 'ورود به اتاق' : 'ساخت اتاق'
  $('status').textContent = ''
}
$('create').onclick = () => mode(false)
$('join').onclick = () => mode(true)
$('code').value = new URLSearchParams(location.hash.slice(1)).get('room') || ''
$('person').value = sessionStorage.person || ''
mode(!!$('code').value)
function send(action,value) {
  if (socket.readyState === 1) socket.send(JSON.stringify({action,value,round:state.round}))
}
$('setup').onsubmit = e => {
  e.preventDefault()
  const name = $('person').value.trim()
  sessionStorage.person = name
  connect(joining ? {action:'join',name,id:$('code').value.trim()} :
    {action:'create',name,title:$('title').value.trim(),deck:$('setup').elements.deck.value})
}
function connect(request) {
  editingVote = false
  clearTimeout(retryTimer)
  if (socket) {
    socket.onopen = socket.onmessage = socket.onclose = null
    socket.close()
  }
  document.querySelector('.board').inert = $('voting').inert = true
  $('submit').disabled = true
  $('status').textContent = 'در حال اتصال…'
  const ws = socket = new WebSocket(location.origin.replace(/^http/,'ws'))
  ws.onopen = () => ws.send(JSON.stringify(request))
  ws.onmessage = event => {
    const data = JSON.parse(event.data)
    if (data.invite) {
      $('qr').src = data.invite.image
      $('link').value = data.invite.url
      $('copy').disabled = false
      return
    }
    if (data.error) {
      resumeRequest = state = null
      $('room').hidden = true
      $('home').hidden = false
      $('status').textContent = data.error
      $('submit').disabled = false
      ws.onclose = null
      ws.close()
      return
    }
    $('status').textContent = ''
    if (!state) {
      history.replaceState(null,'','/#room='+data.id)
      $('home').hidden = true
      $('room').hidden = false
      $('roomName').textContent = data.title
      $('roomId').textContent = data.id
      $('copy').disabled = true
    }
    state = data
    sessionStorage[data.id] = data.token
    resumeRequest = {action:'join',id:data.id,token:data.token,name:sessionStorage.person}
    document.querySelector('.board').inert = $('voting').inert = false
    render()
  }
  ws.onclose = e => {
    if (stopped) return
    if (e.code === 4001) {
      resumeRequest = state = null
      $('home').hidden = false
      $('submit').disabled = false
      $('room').hidden = true
      $('status').textContent = 'این نشست در زبانهٔ دیگری باز شده است.'
    } else if (resumeRequest) {
      document.querySelector('.board').inert = $('voting').inert = true
      $('status').textContent = 'ارتباط قطع شد. در حال اتصال دوباره…'
      retryTimer = setTimeout(resume,1200)
    } else {
      $('submit').disabled = false
      $('status').textContent = 'اتصال برقرار نشد. دوباره تلاش کنید.'
    }
  }
}
function resume() {
  if (resumeRequest && !stopped) connect(resumeRequest)
}
window.addEventListener('online',resume)
document.addEventListener('visibilitychange',()=>{
  if (document.visibilityState === 'visible') resume()
})
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('link').value)
    $('copy').textContent = 'کپی شد ✓'
    setTimeout(()=>$('copy').textContent='کپی لینک دعوت',1800)
  } catch { $('link').hidden = false; $('link').select() }
}
$('leave').onclick = () => {
  stopped = true
  send('leave')
  delete sessionStorage[state.id]
  location.assign('/')
}
$('action').onclick = () => send(state.open ? 'next' : 'reveal')
$('reset').onclick = () => send('reset')
$('edit').onclick = () => {
  editingVote = true
  render()
  $('cards').querySelector('[aria-pressed="true"]')?.focus()
}
function render() {
  const {people,me,open,round,mine,deck} = state
  const votes = people.filter(p=>p.voted)
  $('round').textContent = 'دور ' + number(round)
  $('count').textContent = number(votes.length)+' از '+number(people.length)+' نفر رأی داده‌اند'
  $('people').replaceChildren(...people.map((p,i)=>{
    const box = document.createElement('div')
    const card = document.createElement('div')
    card.className = 'card' + (p.voted ? ' ready' : '')
    if (open && p.voted) paintCard(card,p.vote)
    else card.textContent = !p.online && !p.voted ? '…' : !p.voted ? '؟' : '✓'
    box.append(card,p.name + (i === me ? ' (شما)' : ''),document.createElement('br'),
      !p.online ? 'قطع ارتباط' : p.host ? 'میزبان' : '')
    return box
  }))
  $('result').textContent = open ? (state.result === null ? 'تخمین عددی ثبت نشد' : 'میانگین تخمین‌ها ‌ '+number(state.result)+' ساعت') :
    people[me].host ? '' : 'منتظر نمایش کارت‌ها توسط میزبان'
  if (mine == null || open) editingVote = false
  const waiting = !open && mine != null && !editingVote
  $('action').hidden = $('reset').hidden = !people[me].host
  $('edit').hidden = !waiting
  $('reset').disabled = !votes.length && !open
  $('action').disabled = !votes.length && !open
  $('action').textContent = open ? 'شروع دور بعد' : 'نمایش کارت‌ها'
  $('voting').hidden = open
  $('picker').hidden = waiting
  if ($('game').hidden === waiting) {
    $('game').hidden = !waiting
    resetGame()
  }
  if (waiting || open) {
    $('cards').replaceChildren()
    return
  }
  $('cards').replaceChildren(...deck.map(value=>{
    const button = document.createElement('button')
    paintCard(button,value)
    button.ariaPressed = String(value === mine)
    button.onclick = () => {
      editingVote = false
      send('vote',value === mine ? null : value)
      if (socket.readyState === 1) $('picker').hidden = true
    }
    return button
  }))
}
let frame, lastTick, obstacleX, jumpTime, score
function resetGame() {
  cancelAnimationFrame(frame)
  frame = null
  jumpTime = 0
  score = 0
  obstacleX = $('track').clientWidth * 0.85
  $('rock').style.transform = 'translateX('+obstacleX+'px)'
  $('bunny').style.transform = ''
  $('score').textContent = 'امتیاز '+number(score)
  $('gameHint').textContent = 'برای پریدن از روی قارچ، زمین بازی را لمس کن یا روی آن کلید فاصله بزن.'
}
function tick(time) {
  if ($('room').hidden || $('game').hidden) return resetGame()
  const dt = Math.min((time-lastTick)/1000,0.04)
  lastTick = time
  jumpTime = Math.max(0,jumpTime-dt)
  const height = 480 * jumpTime * (0.72-jumpTime)
  obstacleX -= (190 + Math.min(score,12)*8) * dt
  if (obstacleX < -24) {
    score++
    $('score').textContent = 'امتیاز '+number(score)
    obstacleX = $('track').clientWidth + Math.random()*60
  }
  $('bunny').style.transform = 'translateY('+(-height)+'px)'
  $('rock').style.transform = 'translateX('+obstacleX+'px)'
  if (obstacleX < 61 && obstacleX+18 > 42 && height < 18) {
    frame = null
    $('gameHint').textContent = 'به قارچ خوردی! برای بازی دوباره، زمین بازی را بزن.'
    return
  }
  frame = requestAnimationFrame(tick)
}
$('track').onclick = () => {
  if (frame == null) {
    resetGame()
    lastTick = performance.now()
    frame = requestAnimationFrame(tick)
  }
  if (jumpTime === 0) jumpTime = 0.72
}
if (joining && /^[\w-]{22}$/.test($('code').value) && sessionStorage.getItem($('code').value)) {
  resumeRequest = {action:'join',id:$('code').value,token:sessionStorage[$('code').value],name:sessionStorage.person}
  resume()
}

// Original miniature illustrations. Only constant SVG markup goes into the card.
const art = {
  0: ['#ffbb85','<circle cx="32" cy="34" r="23" fill="#db8c4d"/><circle cx="32" cy="30" r="22" fill="#ff95af"/><circle cx="32" cy="30" r="8" fill="white"/><path d="m16 27 3 2m9-14 2 3m12 0 3 3m-1 16 4-1m-24 7 4 1"/>'],
  0.5: ['#a0a1ea','<path d="M42 7a25 25 0 1 0 13 38Q20 46 42 7" fill="#ffcf59"/><path d="m49 13 2 6 6 2-6 2-2 6-2-6-6-2 6-2Z" fill="white"/>'],
  1: ['#f79382','<path d="M31 24C4 7 4 43 22 55q5 4 10 0 8 5 13-1C62 32 52 9 31 24Z" fill="#f35c54"/><path d="M32 25Q34 13 26 7M32 17Q34 3 51 6 48 19 32 17" fill="#77c882"/><path d="M17 33q0-5 5-5" stroke="white"/>'],
  2: ['#f6b0c6','<path d="M6 30 45 14q12 6 12 16v22H6Z" fill="#ffa8be"/><path d="M6 30h51M6 40h51" stroke="#fff3cd" stroke-width="6"/><path d="M6 30 45 14q12 6 12 16ZM6 30v22h51V30" fill="none"/><circle cx="37" cy="16" r="7" fill="#ef5350"/><path d="M37 9q0-5 6-6"/>'],
  3: ['#83ceed','<path d="M25 31 9 36 5 49l19-4 3 14 12-7 1-19" fill="#ee6255"/><path d="M16 42Q26 8 57 6 55 36 25 50Z" fill="white"/><path d="M39 11 53 25 57 6Z" fill="#fa755e"/><circle cx="36" cy="26" r="6" fill="#6dd2e0"/><path d="m16 49-9 9 13-5" fill="#ffc447"/>'],
  4: ['#85d8b1','<path d="M32 31C-9 26 16 1 25 13 32-1 49 11 32 31 42-8 70 20 53 26 67 36 49 44 32 31 65 44 40 67 33 51 19 66 14 42 32 31 5 62 0 30 14 33 1 19 26 16 32 31Z" fill="#51bc81"/><path d="M32 31q5 19-14 28"/>'],
  5: ['#f6cc76','<path d="M12 26Q8 9 24 14 34 4 44 18T53 42Q36 60 13 42Z" fill="#bd8157"/><path d="M19 32Q32 23 45 32L56 43Q32 55 8 43Z" fill="#ffba46"/><path d="M21 24v2m21-2v2M25 36h1m11 0h1"/>'],
  6: ['#79d9ce','<path d="M16 26Q2 22 7 39 12 49 23 45M48 26Q62 22 57 39 52 49 41 45M32 37v13M19 55h26" fill="none"/><path d="M12 12h40Q50 43 32 44 14 43 12 12Z" fill="#ffd051"/><path d="m32 19 2 5 6 1-5 4 1 6-4-3-5 3 1-6-4-4 6-1Z" fill="white"/>'],
  7: ['#aebaf1','<path d="m32 5 8 17 19 3-14 13 4 19-17-9-17 9 4-19L5 25l19-3Z" fill="#ffce54"/><path d="M25 29v2m14-2v2m-11 6q4 5 8 0" fill="none"/>'],
  8: ['#f6a49a','<path d="M7 45Q8 29 17 12l12-4 9 9-8 8-7-3-1 13Q41 19 55 36 64 55 36 55 12 56 7 45Z" fill="#ffb776"/><path d="M22 35l-3 6m15-8q7-4 12 1" fill="none"/>'],
  9: ['#8adecd','<path d="M30 50C-12 23 16 5 32 19 48 5 76 23 34 50l4 5H26Z" fill="#fc7278"/><path d="M32 55q-1 5-6 6M17 29q1-6 6-6" fill="none"/>'],
  10: ['#a7cdfa','<path d="M4 53 24 17l8 13 9-20 19 43Z" fill="#4eaeb2"/><path d="m30 33 11-23 11 25-10-6-5 6Z" fill="white"/><path d="M24 17V4l11 5-11 4" fill="#fa6b5f"/>'],
  11: ['#e1adf3','<path d="m10 44 23-23 9 9-23 23-13 5Z" fill="#ffbf49"/><path d="m10 44 9 9-13 5Z" fill="white"/><path d="m33 21 9-9 9 9-9 9Z" fill="#fa8492"/><path d="M35 54q20-9 22 0H35Z" fill="#83dcd0"/>'],
  12: ['#ffb585','<circle cx="32" cy="34" r="23" fill="white"/><path d="M32 17v17l10 6M11 14 21 6m22 0 10 8M16 51l-5 7m37-7 5 7" fill="none"/>'],
  13: ['#c8afe6','<circle cx="19" cy="20" r="13" fill="#edabc2"/><circle cx="45" cy="20" r="13" fill="#edabc2"/><path d="M11 32a21 19 0 0 1 42 0Q33 73 11 32Z" fill="#b5b9d7"/><path d="M23 30v3m18-3v3M20 39 5 36m15 8L6 47m38-8 15-3m-15 8 14 3"/><circle cx="32" cy="46" r="4" fill="#ff8798"/>'],
  21: ['#f5c66f','<path d="M12 35Q12 4 28 26 32 0 42 26 54 8 56 35" fill="white"/><path d="M5 33h54l-8 21H13Z" fill="#e7a04e"/><path d="M10 41h44m-34-8 3 21m10-21v21m12-21-3 21"/>'],
  34: ['#c8b4ff','<path d="M40 15Q56 18 49 35 38 63 12 53 0 41 19 34 31 31 32 21Z" fill="#9761cc"/><path d="m32 24-4-10 12 1 6-10 2 10 9 5-11 2-4 7-3-8Z" fill="#86ce79"/>'],
  55: ['#92d7eb','<circle cx="32" cy="32" r="20" fill="#f5b973"/><path d="M5 49Q2 40 27 31 65 15 59 27 51 41 5 49Z" fill="#ffecad"/><circle cx="49" cy="8" r="4" fill="#fff"/>'],
  89: ['#a3da9b','<path d="M13 23 7 6l16 9m18 0L57 6l-6 17" fill="#ffbc58"/><path d="M8 52V32q0-24 24-20 24-4 24 20v20Z" fill="#65ceac"/><circle cx="32" cy="27" r="10" fill="white"/><circle cx="32" cy="27" r="3"/><path d="M19 41h26l-6 7-5-7-6 7-5-7Z" fill="white"/>'],
  '☕': ['#ffbd87','<path d="M46 26q22-4 8 13l-9 2M6 54h50M20 18q-6-5 0-12m12 12q-6-5 0-12m12 12q-6-5 0-12" fill="none"/><path d="M9 24h39Q48 52 29 52 9 52 9 24Z" fill="#fff7dc"/><path d="M14 29h29" stroke="#a06546"/>'],
  '∞': ['#fcaec5','<path d="M24 31Q3 32 4 12l11 7-2-13q16 7 17 22" fill="white"/><path d="M13 43Q8 26 32 22l-1-11 12 8 11-6-2 13Q67 54 32 53 17 56 13 43Z" fill="#ff9cb0"/><ellipse cx="44" cy="41" rx="12" ry="8" fill="#ffccd4"/><path d="M39 40v2m9-2v2M30 30v1m18-2v1"/>']
}
function paintCard(el,value) {
  const [color,svg] = art[value]
  const label = value === 0.5 ? '½' : number(value)
  el.classList.add('illustrated')
  el.style.setProperty('--accent',color)
  el.setAttribute('aria-label',value === '☕' ? 'قهوه، استراحت' : value === '∞' ? 'بی‌نهایت' : label)
  el.innerHTML = '<b>'+label+'</b><svg aria-hidden="true" viewBox="0 0 64 64" stroke="#273748" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">'+svg+'</svg><b aria-hidden="true">'+label+'</b>'
}
