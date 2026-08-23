import { useCallback, useEffect, useRef, useState } from 'react'
import { toPng } from 'html-to-image'
import { io } from 'socket.io-client'
import './App.css'

const emptyAuthForm = { nickname: '', password: '', passwordConfirm: '' }
const loginFormDefault = { nickname: '', password: '' }
const PTT_HELPER_ORIGIN = 'http://127.0.0.1:17823'

const KOAP_HINTS = [
  {
    article: '12.6',
    title: 'Ремни безопасности / шлем',
    amount: 1000,
    notes: 'Водитель двигался, не будучи пристёгнутым ремнём безопасности.',
  },
  {
    article: '12.9 ч.2',
    title: 'Превышение скорости на 20–40 км/ч',
    amount: 500,
    notes: 'Зафиксировано превышение установленной скорости движения на 20–40 км/ч.',
  },
  {
    article: '12.9 ч.3',
    title: 'Превышение скорости на 40–60 км/ч',
    amount: 1500,
    notes: 'Зафиксировано превышение установленной скорости движения на 40–60 км/ч.',
  },
  {
    article: '12.12 ч.1',
    title: 'Проезд на запрещающий сигнал',
    amount: 1000,
    notes: 'Водитель проехал перекрёсток на запрещающий сигнал светофора.',
  },
  {
    article: '12.15 ч.4',
    title: 'Выезд на полосу встречного движения',
    amount: 5000,
    notes: 'Водитель выехал на полосу, предназначенную для встречного движения.',
  },
  {
    article: '12.7 ч.1',
    title: 'Управление без права управления',
    amount: 5000,
    notes: 'Лицо управляло ТС, не имея права управления транспортными средствами.',
  },
  {
    article: '12.8 ч.1',
    title: 'Управление в состоянии опьянения',
    amount: 30000,
    decision: 'лишение',
    notes: 'Имеются признаки опьянения. Управление ТС в состоянии опьянения.',
  },
  {
    article: '12.26 ч.1',
    title: 'Отказ от медосвидетельствования',
    amount: 30000,
    decision: 'лишение',
    notes: 'Водитель отказался от прохождения медицинского освидетельствования.',
  },
]

const STATUS_OPTIONS = [
  { id: 'line', label: 'На линии' },
  { id: 'review', label: 'На разборе' },
  { id: 'office', label: 'В отделе' },
  { id: 'lunch', label: 'Обед' },
]

function statusLabel(id) {
  return STATUS_OPTIONS.find((item) => item.id === id)?.label || id
}

function lineRoster(ops) {
  const patrolByUser = new Map((ops?.patrols || []).map((item) => [Number(item.userId), item]))
  return (ops?.statuses || []).map((row) => ({
    ...row,
    patrol: patrolByUser.get(Number(row.userId)) || null,
  }))
}

const RANK_OPTIONS = [
  'инспектор ДПС',
  'старший инспектор ДПС',
  'рядовой полиции',
  'младший сержант полиции',
  'сержант полиции',
  'старший сержант полиции',
  'старшина полиции',
  'прапорщик полиции',
  'старший прапорщик полиции',
  'младший лейтенант полиции',
  'лейтенант полиции',
  'старший лейтенант полиции',
  'капитан полиции',
  'майор полиции',
  'подполковник полиции',
  'полковник полиции',
]

const emptyCabinetProfile = {
  callsign: '',
  rank: 'инспектор ДПС',
  badge: '',
  phone: '',
  radio: '',
  unit: 'УГИБДД по Нижегородской области',
  position: 'строевой инспектор ДПС',
  notes: '',
}

function printDocument(node, title) {
  if (!node) return
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.style.position = 'fixed'
  frame.style.width = '0'
  frame.style.height = '0'
  frame.style.border = '0'
  document.body.appendChild(frame)
  const doc = frame.contentDocument
  doc.open()
  doc.write(
    `<!doctype html><html><head><title>${title || 'Печать'}</title><style>
      body{font-family:"Times New Roman",Times,serif;padding:24px;color:#111}
      img{max-width:100%}
      @page{margin:12mm}
    </style></head><body>${node.outerHTML}</body></html>`,
  )
  doc.close()
  const done = () => setTimeout(() => frame.remove(), 800)
  frame.onload = () => {
    frame.contentWindow.focus()
    frame.contentWindow.print()
    done()
  }
}

function playAlertBeep() {
  try {
    const ctx = new AudioContext()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'square'
    osc.frequency.value = 880
    gain.gain.value = 0.06
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + 0.16)
  } catch {
    /* звук недоступен */
  }
}

function encodeWavPcm(samples, sampleRate = 22050) {
  const bytes = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(bytes)
  const ascii = (offset, text) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i))
  }
  ascii(0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  ascii(8, 'WAVE')
  ascii(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  ascii(36, 'data')
  view.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i += 1) {
    view.setInt16(44 + i * 2, samples[i], true)
  }
  return URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }))
}

function backupAlarmUrl() {
  const sampleRate = 22050
  const total = Math.floor(sampleRate * 2.6)
  const samples = new Int16Array(total)
  for (let i = 0; i < total; i += 1) {
    const t = i / sampleRate
    const pulse = t % 0.42
    if (pulse > 0.2) continue
    const freq = Math.floor(t / 0.42) % 2 === 0 ? 880 : 1240
    samples[i] = Math.sin(2 * Math.PI * freq * t) * 0.78 * 32767
  }
  return encodeWavPcm(samples, sampleRate)
}

function silenceUrl() {
  return encodeWavPcm(new Int16Array(22050), 22050)
}

let backupAlarmSrc
let silenceSrc
let backupAlarmNode
let lineKeepaliveNode

function ensureBackupAudio() {
  if (!backupAlarmSrc) backupAlarmSrc = backupAlarmUrl()
  if (!silenceSrc) silenceSrc = silenceUrl()
  if (!backupAlarmNode) {
    backupAlarmNode = new Audio(backupAlarmSrc)
    backupAlarmNode.preload = 'auto'
  }
  if (!lineKeepaliveNode) {
    lineKeepaliveNode = new Audio(silenceSrc)
    lineKeepaliveNode.loop = true
    lineKeepaliveNode.volume = 0.001
  }
}

function armLineAlerts() {
  unlockVoiceCues()
  ensureBackupAudio()
  lineKeepaliveNode.play().catch(() => {})
  backupAlarmNode.volume = 0.001
  backupAlarmNode
    .play()
    .then(() => {
      backupAlarmNode.pause()
      backupAlarmNode.currentTime = 0
      backupAlarmNode.volume = 1
    })
    .catch(() => {})
  if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
    Notification.requestPermission().catch(() => {})
  }
}

function disarmLineAlerts() {
  try {
    lineKeepaliveNode?.pause()
  } catch {
    /* ignore */
  }
}

function playBackupAlarm(alert) {
  unlockVoiceCues()
  ensureBackupAudio()
  const fire = () => {
    try {
      backupAlarmNode.volume = 1
      backupAlarmNode.currentTime = 0
      backupAlarmNode.play().catch(() => {})
    } catch {
      /* ignore */
    }
  }
  fire()
  window.setTimeout(fire, 2700)
  const ctx = unlockVoiceCues()
  if (ctx) {
    const now = ctx.currentTime
    for (let i = 0; i < 6; i += 1) {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'square'
      osc.frequency.value = i % 2 === 0 ? 920 : 1280
      const start = now + i * 0.22
      gain.gain.setValueAtTime(0.001, start)
      gain.gain.linearRampToValueAtTime(0.11, start + 0.02)
      gain.gain.linearRampToValueAtTime(0.0001, start + 0.16)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(start)
      osc.stop(start + 0.18)
    }
  }
  const text = `ПОДМОГА: ${alert?.nickname || 'экипаж'} · ${alert?.location || ''}${
    alert?.plateNumber ? ` · ${alert.plateNumber}` : ''
  }`
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      const note = new Notification('Вызов подмоги ГИБДД', {
        body: text,
        tag: 'gibdd-backup',
        requireInteraction: true,
        silent: false,
      })
      window.setTimeout(() => note.close(), 20000)
    } catch {
      /* уведомления недоступны */
    }
  }
}

let voiceCueCtx = null

function unlockVoiceCues() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext
    if (!AudioCtx) return null
    if (!voiceCueCtx || voiceCueCtx.state === 'closed') {
      voiceCueCtx = new AudioCtx()
    }
    if (voiceCueCtx.state === 'suspended') {
      voiceCueCtx.resume().catch(() => {})
    }
    return voiceCueCtx
  } catch {
    return null
  }
}

let radioPttBuffers = { on: null, off: null }
let radioPttLoad = null
let radioClipSources = []

function stopRadioClips() {
  for (const node of radioClipSources) {
    try {
      node.stop()
    } catch {
      /* already stopped */
    }
  }
  radioClipSources = []
}

async function preloadRadioPttSound() {
  if (radioPttBuffers.on && radioPttBuffers.off) return
  if (radioPttLoad) {
    await radioPttLoad
    return
  }
  const ctx = unlockVoiceCues()
  if (!ctx) return
  radioPttLoad = (async () => {
    const decode = async (url) => {
      const response = await fetch(url)
      if (!response.ok) throw new Error('no clip')
      const bytes = await response.arrayBuffer()
      return ctx.decodeAudioData(bytes.slice(0))
    }
    const [onBuf, offBuf] = await Promise.all([
      decode('/radio-ptt-on.mp3'),
      decode('/radio-ptt-off.mp3'),
    ])
    radioPttBuffers = { on: onBuf, off: offBuf }
  })()
  try {
    await radioPttLoad
  } catch {
    radioPttBuffers = { on: null, off: null }
  } finally {
    radioPttLoad = null
  }
}

function playRadioClipBuffer(buffer) {
  const ctx = unlockVoiceCues()
  if (!ctx || !buffer) return
  const source = ctx.createBufferSource()
  const gain = ctx.createGain()
  source.buffer = buffer
  gain.gain.value = 0.95
  source.connect(gain)
  gain.connect(ctx.destination)
  source.start()
  radioClipSources.push(source)
}

function playRadioHiss(kind) {
  stopRadioClips()
  const key = kind === 'radio-open' ? 'on' : 'off'
  if (radioPttBuffers[key]) {
    playRadioClipBuffer(radioPttBuffers[key])
    return
  }
  preloadRadioPttSound().then(() => {
    playRadioClipBuffer(radioPttBuffers[key])
  })
}

function playVoiceCue(kind) {
  try {
    if (kind === 'radio-open' || kind === 'radio-close') {
      playRadioHiss(kind)
      return
    }
    const ctx = unlockVoiceCues()
    if (!ctx) return
    const now = ctx.currentTime
    const tones = {
      join: [
        [980, 0, 0.12],
        [1310, 0.11, 0.16],
      ],
      leave: [
        [720, 0, 0.12],
        [430, 0.11, 0.16],
      ],
      'mic-on': [[1180, 0, 0.13]],
      'mic-off': [[390, 0, 0.15]],
    }
    const notes = tones[kind] || tones.join
    for (const [freq, delay, dur] of notes) {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(freq, now + delay)
      gain.gain.setValueAtTime(0.001, now + delay)
      gain.gain.linearRampToValueAtTime(0.09, now + delay + 0.02)
      gain.gain.linearRampToValueAtTime(0.0001, now + delay + dur)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now + delay)
      osc.stop(now + delay + dur + 0.03)
    }
  } catch {
    /* звук недоступен */
  }
}

function readSavedUser() {
  try {
    const saved = localStorage.getItem('portal_user')
    if (!saved) return null
    return JSON.parse(saved)
  } catch {
    localStorage.removeItem('portal_user')
    return null
  }
}

const ROLE_LABELS = {
  user: 'Пользователь',
  inspector: 'Инспектор',
  admin: 'Администратор',
  chief: 'Начальник УГИБДД',
}

function isStaffRole(role) {
  return role === 'inspector' || role === 'admin' || role === 'chief'
}

function personLabel(user) {
  return String(user?.officialName || user?.nickname || '').trim()
}

function pttKeyLabel(code) {
  const value = String(code || '').trim()
  if (!value) return 'не назначена'
  if (value === 'Space') return 'Пробел'
  if (value.startsWith('Key')) return value.slice(3)
  if (value.startsWith('Digit')) return value.slice(5)
  if (value.startsWith('Control')) return 'Ctrl'
  if (value.startsWith('Shift')) return 'Shift'
  if (value.startsWith('Alt')) return 'Alt'
  return value
}

function MvdCrestWatermark() {
  const canvasRef = useRef(null)

  useEffect(() => {
    const image = new Image()
    image.src = '/mvd-emblem.png'
    image.onload = () => {
      const canvas = canvasRef.current
      if (!canvas) return
      canvas.width = image.naturalWidth
      canvas.height = image.naturalHeight
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.drawImage(image, 0, 0)
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
      const data = pixels.data
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] < 32 && data[i + 1] < 32 && data[i + 2] < 32) data[i + 3] = 0
      }
      ctx.putImageData(pixels, 0, 0)
    }
  }, [])

  return <canvas ref={canvasRef} aria-hidden="true" />
}

function makeRadioDistortionCurve(amount = 3) {
  const samples = 2048
  const curve = new Float32Array(samples)
  for (let i = 0; i < samples; i += 1) {
    const x = (i * 2) / samples - 1
    curve[i] = Math.tanh(x * amount)
  }
  return curve
}

function createRadioVoiceStream(inputStream) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext
  const ctx = new AudioCtx()
  const source = ctx.createMediaStreamSource(inputStream)
  const highpass = ctx.createBiquadFilter()
  highpass.type = 'highpass'
  highpass.frequency.value = 480
  highpass.Q.value = 0.75
  const highpass2 = ctx.createBiquadFilter()
  highpass2.type = 'highpass'
  highpass2.frequency.value = 720
  highpass2.Q.value = 0.6
  const lowpass = ctx.createBiquadFilter()
  lowpass.type = 'lowpass'
  lowpass.frequency.value = 2400
  lowpass.Q.value = 0.85
  const presence = ctx.createBiquadFilter()
  presence.type = 'peaking'
  presence.frequency.value = 1750
  presence.Q.value = 1.2
  presence.gain.value = 8
  const shaper = ctx.createWaveShaper()
  shaper.curve = makeRadioDistortionCurve(3.1)
  shaper.oversample = '2x'
  const compressor = ctx.createDynamicsCompressor()
  compressor.threshold.value = -30
  compressor.knee.value = 6
  compressor.ratio.value = 14
  compressor.attack.value = 0.002
  compressor.release.value = 0.1
  const outGain = ctx.createGain()
  outGain.gain.value = 0
  const dest = ctx.createMediaStreamDestination()
  source.connect(highpass)
  highpass.connect(highpass2)
  highpass2.connect(lowpass)
  lowpass.connect(presence)
  presence.connect(shaper)
  shaper.connect(compressor)
  compressor.connect(outGain)
  outGain.connect(dest)
  ctx.resume?.().catch(() => {})
  dest.stream.getAudioTracks().forEach((track) => {
    track.contentHint = 'speech'
  })
  return {
    stream: dest.stream,
    setLive(live) {
      outGain.gain.value = live ? 1.55 : 0
    },
    dispose() {
      try {
        source.disconnect()
        highpass.disconnect()
        highpass2.disconnect()
        lowpass.disconnect()
        presence.disconnect()
        shaper.disconnect()
        compressor.disconnect()
        outGain.disconnect()
      } catch {
        /* already disconnected */
      }
      dest.stream.getTracks().forEach((track) => track.stop())
      ctx.close().catch(() => {})
    },
  }
}

const VOICE_MIC_CONSTRAINTS = {
  audio: {
    channelCount: { ideal: 1 },
    sampleRate: { ideal: 48000 },
    sampleSize: { ideal: 16 },
    echoCancellation: { ideal: true },
    noiseSuppression: { ideal: true },
    autoGainControl: { ideal: true },
    latency: { ideal: 0.01 },
    voiceIsolation: { ideal: true },
  },
  video: false,
}

function enhanceVoiceSdp(sdp) {
  if (!sdp) return sdp
  const opus = sdp.match(/a=rtpmap:(\d+) opus\/48000/i)
  if (!opus) return sdp
  const pt = opus[1]
  const params = [
    'minptime=10',
    'useinbandfec=1',
    'usedtx=0',
    'stereo=0',
    'sprop-stereo=0',
    'maxaveragebitrate=160000',
    'maxplaybackrate=48000',
    'cbr=0',
  ].join(';')
  const fmtp = new RegExp(`a=fmtp:${pt}[^\\r\\n]*`)
  if (fmtp.test(sdp)) {
    return sdp.replace(fmtp, `a=fmtp:${pt} ${params}`)
  }
  return sdp.replace(
    new RegExp(`a=rtpmap:${pt} opus\\/48000\\/2`),
    `a=rtpmap:${pt} opus/48000/2\r\na=fmtp:${pt} ${params}`,
  )
}

async function applyVoiceSenderQuality(pc) {
  const sender = pc.getSenders().find((item) => item.track?.kind === 'audio')
  if (!sender) return
  try {
    if (sender.track) sender.track.contentHint = 'speech'
  } catch {
    /* hint не поддерживается */
  }
  try {
    const params = sender.getParameters()
    if (!params.encodings?.length) params.encodings = [{}]
    params.encodings[0].maxBitrate = 160000
    params.encodings[0].priority = 'high'
    params.encodings[0].networkPriority = 'high'
    await sender.setParameters(params)
  } catch {
    /* браузер может не принять параметры до negotiation */
  }
  try {
    const caps = RTCRtpSender.getCapabilities?.('audio')
    const transceiver = pc.getTransceivers?.().find((item) => item.sender === sender)
    if (caps && transceiver?.setCodecPreferences) {
      const opus = caps.codecs.filter((codec) => /opus/i.test(codec.mimeType))
      const other = caps.codecs.filter((codec) => !/opus/i.test(codec.mimeType))
      if (opus.length) transceiver.setCodecPreferences([...opus, ...other])
    }
  } catch {
    /* codec preferences optional */
  }
}

function tuneRemoteAudio(receiver) {
  if (!receiver || receiver.track?.kind !== 'audio') return
  try {
    if ('jitterBufferTarget' in receiver) receiver.jitterBufferTarget = 60
  } catch {
    /* не во всех браузерах */
  }
}

function appendUniqueMessage(prev, message) {
  if (!message?.id) return prev
  if (prev.some((item) => item.id === message.id)) return prev
  return [...prev, message]
}

async function readJson(response) {
  const text = await response.text()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('Сервер вернул некорректный ответ')
  }
}

function formatDateRu(value) {
  if (!value) return '«___» ____________ ______ г.'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return date.toLocaleDateString('ru-RU')
}

function decisionText(item) {
  if (item.decision === 'предупреждение') {
    return 'назначить административное наказание в виде предупреждения.'
  }
  if (item.decision === 'лишение') {
    return 'назначить административное наказание в виде лишения права управления транспортным средством.'
  }
  const amount = item.amount != null && item.amount !== '' ? `${item.amount}` : '______'
  const words = item.amountWords ? ` (${item.amountWords})` : ''
  return `назначить административное наказание в виде административного штрафа в размере ${amount} рублей${words}.`
}

function dash(value) {
  const text = String(value ?? '').trim()
  return text || '________________________________'
}

const SIGN_PAD = { width: 320, height: 88 }

function SignaturePad({ label, value, onChange, disabled }) {
  const canvasRef = useRef(null)
  const onChangeRef = useRef(onChange)
  const drawingRef = useRef(false)

  useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])

  const setupCtx = useCallback((canvas) => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    if (canvas.width !== SIGN_PAD.width * dpr || canvas.height !== SIGN_PAD.height * dpr) {
      canvas.width = SIGN_PAD.width * dpr
      canvas.height = SIGN_PAD.height * dpr
      canvas.style.width = `${SIGN_PAD.width}px`
      canvas.style.height = `${SIGN_PAD.height}px`
    }
    const ctx = canvas.getContext('2d')
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.lineWidth = 2.2
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = '#163a8a'
    return ctx
  }, [])

  const paintStored = useCallback(
    (dataUrl) => {
      const canvas = canvasRef.current
      if (!canvas) return
      const ctx = setupCtx(canvas)
      ctx.clearRect(0, 0, SIGN_PAD.width, SIGN_PAD.height)
      if (!dataUrl) return
      const img = new Image()
      img.onload = () => {
        ctx.drawImage(img, 0, 0, SIGN_PAD.width, SIGN_PAD.height)
      }
      img.src = dataUrl
    },
    [setupCtx],
  )

  useEffect(() => {
    paintStored(value)
  }, [value, paintStored])

  useEffect(() => {
    function handleUp(event) {
      if (!drawingRef.current) return
      drawingRef.current = false
      event.preventDefault()
      onChangeRef.current(canvasRef.current.toDataURL('image/png'))
    }
    window.addEventListener('mouseup', handleUp)
    window.addEventListener('touchend', handleUp)
    return () => {
      window.removeEventListener('mouseup', handleUp)
      window.removeEventListener('touchend', handleUp)
    }
  }, [])

  function point(event) {
    const canvas = canvasRef.current
    const rect = canvas.getBoundingClientRect()
    const src = event.touches?.[0] || event.changedTouches?.[0] || event
    return {
      x: ((src.clientX - rect.left) / rect.width) * SIGN_PAD.width,
      y: ((src.clientY - rect.top) / rect.height) * SIGN_PAD.height,
    }
  }

  function start(event) {
    if (disabled) return
    event.preventDefault()
    drawingRef.current = true
    const ctx = setupCtx(canvasRef.current)
    const { x, y } = point(event)
    ctx.beginPath()
    ctx.moveTo(x, y)
  }

  function move(event) {
    if (!drawingRef.current || disabled) return
    event.preventDefault()
    const ctx = canvasRef.current.getContext('2d')
    const { x, y } = point(event)
    ctx.lineTo(x, y)
    ctx.stroke()
  }

  function clearPad() {
    paintStored('')
    onChange('')
  }

  return (
    <div className="signature-pad">
      {label ? <p>{label}</p> : null}
      <canvas
        ref={canvasRef}
        className="signature-canvas"
        onMouseDown={start}
        onMouseMove={move}
        onTouchStart={start}
        onTouchMove={move}
      />
      {!disabled ? (
        <button type="button" className="ghost-btn" onClick={clearPad}>
          Очистить
        </button>
      ) : null}
    </div>
  )
}

function ResolutionDocument({ item, canDelete, canSign, onDelete, onSaveSignatures, onPaid }) {
  const nodeRef = useRef(null)
  const [saving, setSaving] = useState(false)
  const [savingSigns, setSavingSigns] = useState(false)
  const [signState, setSignState] = useState({
    id: item.id,
    offender: item.offenderSignature || '',
    officer: item.officerSignature || '',
  })
  if (signState.id !== item.id) {
    setSignState({
      id: item.id,
      offender: item.offenderSignature || '',
      officer: item.officerSignature || '',
    })
  }

  async function savePng() {
    if (!nodeRef.current) return
    setSaving(true)
    try {
      const dataUrl = await toPng(nodeRef.current, {
        cacheBust: true,
        pixelRatio: 2,
        backgroundColor: '#fffdf6',
      })
      const link = document.createElement('a')
      link.download = `postanovlenie-${item.number || item.id}.png`
      link.href = dataUrl
      link.click()
    } catch (err) {
      window.alert(err.message || 'Не удалось сохранить PNG')
    } finally {
      setSaving(false)
    }
  }

  async function saveSignatures() {
    if (!onSaveSignatures) return
    setSavingSigns(true)
    try {
      await onSaveSignatures(item, {
        offenderSignature: signState.offender,
        officerSignature: signState.officer,
      })
    } catch {
      /* ошибка уже показана в форме А/П */
    } finally {
      setSavingSigns(false)
    }
  }

  const uin = item.uin || item.number
  const offenderSignature = signState.offender
  const officerSignature = signState.officer
  return (
    <div className="resolution-wrap">
      <div className="resolution-actions">
        <button type="button" onClick={savePng} disabled={saving}>
          {saving ? 'Сохранение...' : 'Сохранить PNG'}
        </button>
        <button type="button" onClick={() => printDocument(nodeRef.current, `Постановление ${item.number}`)}>
          Печать / PDF
        </button>
        {onPaid ? (
          <button type="button" onClick={() => onPaid(item, !item.paid)}>
            {item.paid ? 'Оплата снята' : 'Штраф оплачен'}
          </button>
        ) : null}
        {canDelete ? (
          <button type="button" className="danger-btn" onClick={() => onDelete(item)}>
            Удалить
          </button>
        ) : null}
      </div>
      <article className="official-doc gibdd-blank" ref={nodeRef}>
      <div className="blank-top">
        <div>
          <p className="blank-kicker">Российская Федерация</p>
          <h3>ПОСТАНОВЛЕНИЕ</h3>
          <p>по делу об административном правонарушении</p>
        </div>
        <div className="blank-id">
          <div className="barcode" aria-hidden="true">
            {String(uin)
              .split('')
              .map((ch, i) => (
                <span key={`${ch}-${i}`} style={{ width: `${4 + (Number(ch) % 5 || 2)}px` }} />
              ))}
          </div>
          <strong>{uin}</strong>
        </div>
      </div>

      <div className="blank-grid">
        <p>
          <b>Дата рассмотрения дела</b>
          <span>{dash(formatDateRu(item.issuedAt))}</span>
        </p>
        <p>
          <b>место рассмотрения дела</b>
          <span>{dash(item.hearingPlace)}</span>
        </p>
      </div>

      <p className="blank-block">
        Я, {dash(item.officerTitle || 'инспектор ДПС ГИБДД')}, {dash(item.officerRank)}, {dash(item.createdBy)},
        адрес органа: {dash(item.departmentAddress)}, рассмотрев материалы дела об административном
        правонарушении в порядке ст.ст. 28.6, 29.7, 29.9, 29.10 КоАП РФ
        {item.protocolNumber ? <> (протокол № {item.protocolNumber})</> : null},
      </p>

      <p className="blank-section">Сведения о лице, в отношении которого возбуждено дело</p>
      <div className="blank-grid">
        <p>
          <b>Фамилия имя отчество</b>
          <span>{dash(item.offenderName)}</span>
        </p>
        <p>
          <b>дата и место рождения</b>
          <span>
            {dash(item.birthDate)} {dash(item.birthPlace)}
          </span>
        </p>
        <p>
          <b>гражданство</b>
          <span>{dash(item.citizenship)}</span>
        </p>
        <p>
          <b>русским языком владеет</b>
          <span>{item.speaksRussian === false ? 'нет' : 'да'}</span>
        </p>
        <p>
          <b>документ, удостоверяющий личность</b>
          <span>
            {dash(item.idDocType)} № {dash(item.idDocNumber)}, выдан {dash(item.idDocIssued)}
          </span>
        </p>
        <p>
          <b>зарегистрированный по адресу</b>
          <span>{dash(item.regAddress)}</span>
        </p>
        <p>
          <b>фактически проживающий</b>
          <span>{dash(item.factAddress)}</span>
        </p>
        <p>
          <b>телефон</b>
          <span>{dash(item.phone)}</span>
        </p>
        <p className="full">
          <b>работающий / служащий</b>
          <span>{dash(item.job)}</span>
        </p>
      </div>

      <p className="blank-section">Сведения о транспортном средстве и правонарушении</p>
      <div className="blank-grid">
        <p>
          <b>марка, модель</b>
          <span>{dash(item.vehicleModel)}</span>
        </p>
        <p>
          <b>гос. регистрационные знаки</b>
          <span>{dash(item.plateNumber)}</span>
        </p>
        <p>
          <b>дата, время совершения</b>
          <span>{dash(item.offenseAt)}</span>
        </p>
        <p>
          <b>место совершения</b>
          <span>{dash(item.offensePlace)}</span>
        </p>
        <p className="full">
          <b>пункт ПДД РФ</b>
          <span>{dash(item.pddClause)}</span>
        </p>
        <p className="full">
          <b>обстоятельства</b>
          <span>
            {dash(
              item.notes ||
                'Установлены обстоятельства совершения административного правонарушения в области дорожного движения.',
            )}
          </span>
        </p>
        <p className="full">
          <b>повреждения / последствия</b>
          <span>{dash(item.damages)}</span>
        </p>
        <p className="full">
          <b>страховой полис</b>
          <span>{dash(item.insurance)}</span>
        </p>
      </div>

      <p>
        Указанные действия квалифицированы по <strong>{dash(item.article)}</strong> КоАП РФ.
      </p>
      <p className="official-doc-center">
        <strong>ПОСТАНОВИЛ:</strong>
      </p>
      <ol className="official-doc-decision">
        <li>
          Признать {dash(item.offenderName)} виновным в совершении административного правонарушения,
          предусмотренного {dash(item.article)} КоАП РФ.
        </li>
        <li>{decisionText(item)}</li>
      </ol>

      <div className="doc-signs">
        <div className="doc-sign">
          <p>С постановлением ознакомлен, копию получил, вину не оспариваю</p>
          <div className="doc-sign-line">
            {offenderSignature ? (
              <img src={offenderSignature} alt="Подпись нарушителя" className="signature-img" />
            ) : (
              <span className="sign-placeholder" />
            )}
            <span>/ {dash(item.offenderName)} /</span>
          </div>
        </div>
        <div className="doc-sign">
          <p>Должностное лицо</p>
          <div className="doc-sign-line">
            {officerSignature ? (
              <img src={officerSignature} alt="Подпись должностного лица" className="signature-img" />
            ) : (
              <span className="sign-placeholder" />
            )}
            <span>/ {dash(item.createdBy)} /</span>
          </div>
        </div>
      </div>

      <div className="blank-pay">
        <div className="qr-box" aria-hidden="true" />
        <div>
          <p>
            <b>УИН</b> {dash(uin)}
          </p>
          <p>
            <b>Получатель</b> УФК (ГИБДД Moving Project)
          </p>
          <p>
            <b>ИНН</b> {dash(item.inn)} <b>КПП</b> {dash(item.kpp)} <b>БИК</b> {dash(item.bik)}
          </p>
          <p>
            <b>р/с</b> {dash(item.account)} <b>КБК</b> {dash(item.kbk)} <b>ОКТМО</b> {dash(item.oktmo)}
          </p>
          <p>Административный штраф уплатить не позднее 60 дней со дня вступления постановления в законную силу.</p>
        </div>
      </div>
    </article>
      {canSign ? (
        <div className="sign-editor">
          <p className="blank-section">Поставить подпись</p>
          <div className="sign-editor-grid">
            <SignaturePad
              label="Нарушитель"
              value={offenderSignature}
              onChange={(next) => setSignState((s) => ({ ...s, offender: next }))}
            />
            <SignaturePad
              label="Должностное лицо"
              value={officerSignature}
              onChange={(next) => setSignState((s) => ({ ...s, officer: next }))}
            />
          </div>
          <button type="button" onClick={saveSignatures} disabled={savingSigns}>
            {savingSigns ? 'Сохранение...' : 'Сохранить подписи'}
          </button>
        </div>
      ) : null}
    </div>
  )
}

function ProtocolDocument({ item, canDelete, canSign, onDelete, onSaveSignatures, onMakeResolution }) {
  const nodeRef = useRef(null)
  const [saving, setSaving] = useState(false)
  const [savingSigns, setSavingSigns] = useState(false)
  const [signState, setSignState] = useState({
    id: item.id,
    offender: item.offenderSignature || '',
    officer: item.officerSignature || '',
    copy: item.copySignature || '',
  })
  if (signState.id !== item.id) {
    setSignState({
      id: item.id,
      offender: item.offenderSignature || '',
      officer: item.officerSignature || '',
      copy: item.copySignature || '',
    })
  }

  async function savePng() {
    if (!nodeRef.current) return
    setSaving(true)
    try {
      const dataUrl = await toPng(nodeRef.current, {
        cacheBust: true,
        pixelRatio: 2,
        backgroundColor: '#fffdf6',
      })
      const link = document.createElement('a')
      link.download = `protokol-${item.number || item.id}.png`
      link.href = dataUrl
      link.click()
    } catch (err) {
      window.alert(err.message || 'Не удалось сохранить PNG')
    } finally {
      setSaving(false)
    }
  }

  async function saveSignatures() {
    if (!onSaveSignatures) return
    setSavingSigns(true)
    try {
      await onSaveSignatures(item, {
        offenderSignature: signState.offender,
        officerSignature: signState.officer,
        copySignature: signState.copy,
      })
    } catch {
      /* ошибка уже показана в форме А/П */
    } finally {
      setSavingSigns(false)
    }
  }

  const series = item.series || '35 АП'
  const uin = item.number
  const fullName =
    [item.lastName, item.firstName, item.patronymic].filter(Boolean).join(' ') || item.offenderName
  const composedPlace = item.composedPlace || item.location
  const offensePlace = item.offensePlace || item.location
  const offenderSignature = signState.offender
  const officerSignature = signState.officer
  const copySignature = signState.copy

  return (
    <div className="resolution-wrap">
      <div className="resolution-actions">
        <button type="button" onClick={savePng} disabled={saving}>
          {saving ? 'Сохранение...' : 'Сохранить PNG'}
        </button>
        <button type="button" onClick={() => printDocument(nodeRef.current, `Протокол ${item.number}`)}>
          Печать / PDF
        </button>
        {onMakeResolution ? (
          <button type="button" onClick={() => onMakeResolution(item)}>
            В постановление
          </button>
        ) : null}
        {canDelete ? (
          <button type="button" className="danger-btn" onClick={() => onDelete(item)}>
            Удалить
          </button>
        ) : null}
      </div>
      <article className="official-doc gibdd-blank protocol-blank" ref={nodeRef}>
        <div className="blank-top protocol-top">
          <div>
            <p className="blank-kicker">Российская Федерация</p>
            <h3>
              ПРОТОКОЛ {series} {uin}
            </h3>
            <p>об административном правонарушении</p>
          </div>
          <div className="blank-id">
            <div className="barcode" aria-hidden="true">
              {String(uin)
                .split('')
                .map((ch, i) => (
                  <span key={`${ch}-${i}`} style={{ width: `${4 + (Number(ch) % 5 || 2)}px` }} />
                ))}
            </div>
            <strong>
              {series} {uin}
            </strong>
            <span className="copy-stamp">КОПИЯ</span>
          </div>
        </div>

        <div className="blank-grid">
          <p>
            <b>«___» дата составления</b>
            <span>{dash(formatDateRu(item.issuedAt))}</span>
          </p>
          <p>
            <b>время составления</b>
            <span>{dash(item.composedTime)}</span>
          </p>
          <p className="full">
            <b>место составления</b>
            <span>{dash(composedPlace)}</span>
          </p>
          <p className="full">
            <b>должность, звание, подразделение, Ф.И.О. должностного лица</b>
            <span>
              {dash(item.officerTitle || 'инспектор ДПС ГИБДД')}, {dash(item.officerRank)},{' '}
              {dash(item.officerUnit)}, {dash(item.createdBy)}
            </span>
          </p>
        </div>

        <p className="blank-section">Сведения о лице, в отношении которого возбуждено дело</p>
        <div className="blank-grid fio-grid">
          <p>
            <b>фамилия</b>
            <span>{dash(item.lastName || fullName)}</span>
          </p>
          <p>
            <b>имя</b>
            <span>{dash(item.firstName)}</span>
          </p>
          <p>
            <b>отчество</b>
            <span>{dash(item.patronymic)}</span>
          </p>
        </div>
        <div className="blank-grid">
          <p>
            <b>дата и место рождения</b>
            <span>
              {dash(item.birthDate)} {dash(item.birthPlace)}
            </span>
          </p>
          <p>
            <b>русским языком</b>
            <span>{item.speaksRussian === false ? 'не владеет' : 'владеет'}</span>
          </p>
          <p className="full">
            <b>место жительства (регистрации), телефон</b>
            <span>
              {dash(item.regAddress)} {dash(item.phone)}
            </span>
          </p>
          <p className="full">
            <b>место жительства фактическое, телефон</b>
            <span>
              {dash(item.factAddress)} {dash(item.factPhone)}
            </span>
          </p>
          <p className="full">
            <b>место работы, адрес, телефон, должность</b>
            <span>
              {dash(item.job)} {dash(item.jobAddress)} {dash(item.jobPhone)} {dash(item.jobTitle)}
            </span>
          </p>
          <p className="full">
            <b>водительское удостоверение / документ</b>
            <span>
              {dash(item.idDocType || 'водительское удостоверение')} {dash(item.idDocNumber)}, выдан{' '}
              {dash(item.idDocIssued)}
            </span>
          </p>
        </div>

        <p className="blank-section">Сведения о транспортном средстве</p>
        <div className="blank-grid">
          <p className="full">
            <b>свидетельство о регистрации (серия, номер, кем и когда выдано)</b>
            <span>
              {dash(item.stsNumber)} {dash(item.stsIssued)}
            </span>
          </p>
          <p className="full">
            <b>собственник, адрес</b>
            <span>
              {dash(item.ownerName || fullName)} {dash(item.ownerAddress || item.regAddress)}
            </span>
          </p>
          <p>
            <b>марка, модель</b>
            <span>{dash(item.vehicleModel)}</span>
          </p>
          <p>
            <b>гос. регистрационный знак</b>
            <span>{dash(item.plateNumber)}</span>
          </p>
          <p className="full">
            <b>зарегистрировано в</b>
            <span>{dash(item.vehicleRegPlace)}</span>
          </p>
        </div>

        <p className="blank-section">Сведения о правонарушении</p>
        <div className="blank-grid">
          <p>
            <b>дата и время совершения</b>
            <span>
              {dash(item.offenseAt)} {dash(item.offenseTime)}
            </span>
          </p>
          <p>
            <b>место совершения</b>
            <span>{dash(offensePlace)}</span>
          </p>
          <p className="full">
            <b>существо правонарушения, пункт ПДД РФ</b>
            <span>
              {dash(item.pddClause)} {dash(item.notes)}
            </span>
          </p>
          <p className="full">
            <b>специальные технические средства</b>
            <span>{dash(item.techDevice)}</span>
          </p>
          <p>
            <b>часть</b>
            <span>{dash(item.articlePart)}</span>
          </p>
          <p>
            <b>статья КоАП РФ</b>
            <span>{dash(item.article)}</span>
          </p>
        </div>

        <p className="blank-section">Свидетели, потерпевшие</p>
        <p className="blank-block">{dash(item.witnesses)}</p>

        <p>
          Права и обязанности, предусмотренные ст. 25.1 КоАП РФ и ст. 51 Конституции РФ, мне разъяснены.
        </p>
        <p>
          Ответственность свидетеля / потерпевшего по ст.ст. 17.9, 25.2, 25.6 КоАП РФ разъяснена.
        </p>
        <p>
          <b>Иные сведения и приложения:</b> {dash(item.attachments)}
        </p>
        <p>
          <b>Место и время рассмотрения дела:</b> {dash(item.hearingPlace)} {dash(item.hearingAt)}
        </p>

        <p className="blank-section">Объяснения лица, в отношении которого возбуждено дело</p>
        <p className="blank-block">{dash(item.offenderExplanation)}</p>
        <p>
          Ходатайствую о рассмотрении дела по месту жительства:{' '}
          {item.residencePetition ? 'да' : 'нет'}
        </p>
        <p>С протоколом ознакомлен, копию получил.</p>
        <p>
          <b>Замечания по содержанию протокола:</b> {dash(item.comments)}
        </p>
        {item.refusedToSign ? <p>От подписи отказался.</p> : null}

        <div className="doc-signs protocol-signs">
          <div className="doc-sign">
            <p>Подпись лица, в отношении которого возбуждено дело</p>
            <div className="doc-sign-line">
              {offenderSignature ? (
                <img src={offenderSignature} alt="Подпись нарушителя" className="signature-img" />
              ) : (
                <span className="sign-placeholder" />
              )}
              <span>/ {dash(fullName)} /</span>
            </div>
          </div>
          <div className="doc-sign">
            <p>Подпись должностного лица</p>
            <div className="doc-sign-line">
              {officerSignature ? (
                <img src={officerSignature} alt="Подпись должностного лица" className="signature-img" />
              ) : (
                <span className="sign-placeholder" />
              )}
              <span>/ {dash(item.createdBy)} /</span>
            </div>
          </div>
          <div className="doc-sign">
            <p>Копию протокола получил</p>
            <div className="doc-sign-line">
              {copySignature ? (
                <img src={copySignature} alt="Подпись о получении копии" className="signature-img" />
              ) : (
                <span className="sign-placeholder" />
              )}
              <span>/ {dash(fullName)} /</span>
            </div>
          </div>
        </div>
      </article>
      {canSign ? (
        <div className="sign-editor">
          <p className="blank-section">Поставить подпись</p>
          <div className="sign-editor-grid sign-editor-grid-3">
            <SignaturePad
              label="Нарушитель"
              value={offenderSignature}
              onChange={(next) => setSignState((s) => ({ ...s, offender: next }))}
            />
            <SignaturePad
              label="Должностное лицо"
              value={officerSignature}
              onChange={(next) => setSignState((s) => ({ ...s, officer: next }))}
            />
            <SignaturePad
              label="Копию получил"
              value={copySignature}
              onChange={(next) => setSignState((s) => ({ ...s, copy: next }))}
            />
          </div>
          <button type="button" onClick={saveSignatures} disabled={savingSigns}>
            {savingSigns ? 'Сохранение...' : 'Сохранить подписи'}
          </button>
        </div>
      ) : null}
    </div>
  )
}

function reportStatusLabel(status) {
  if (status === 'approved') return 'одобрен'
  if (status === 'denied') return 'отказан'
  return 'на рассмотрении'
}

function ReportDocument({ item, canDelete, canSign, canReview, onDelete, onSaveSignature, onStatus }) {
  const nodeRef = useRef(null)
  const [saving, setSaving] = useState(false)
  const [savingSign, setSavingSign] = useState(false)
  const [sign, setSign] = useState({ id: item.id, value: item.officerSignature || '' })
  if (sign.id !== item.id) {
    setSign({ id: item.id, value: item.officerSignature || '' })
  }

  async function savePng() {
    if (!nodeRef.current) return
    setSaving(true)
    try {
      const dataUrl = await toPng(nodeRef.current, {
        cacheBust: true,
        pixelRatio: 2,
        backgroundColor: '#fffdf6',
      })
      const link = document.createElement('a')
      link.download = `raport-${item.number || item.id}.png`
      link.href = dataUrl
      link.click()
    } catch (err) {
      window.alert(err.message || 'Не удалось сохранить PNG')
    } finally {
      setSaving(false)
    }
  }

  async function saveSignature() {
    if (!onSaveSignature) return
    setSavingSign(true)
    try {
      await onSaveSignature(item, { officerSignature: sign.value })
    } catch {
      /* ошибка уже показана */
    } finally {
      setSavingSign(false)
    }
  }

  const officerSignature = sign.value
  return (
    <div className="resolution-wrap">
      <div className="resolution-actions">
        <button type="button" onClick={savePng} disabled={saving}>
          {saving ? 'Сохранение...' : 'Сохранить PNG'}
        </button>
        <button type="button" onClick={() => printDocument(nodeRef.current, `Рапорт ${item.number}`)}>
          Печать / PDF
        </button>
        {canReview ? (
          <>
            <button type="button" onClick={() => onStatus(item, 'approved')}>
              Одобрен
            </button>
            <button type="button" className="danger-btn" onClick={() => onStatus(item, 'denied')}>
              Отказан
            </button>
            {item.status !== 'pending' ? (
              <button type="button" className="ghost-btn" onClick={() => onStatus(item, 'pending')}>
                Снять метку
              </button>
            ) : null}
          </>
        ) : null}
        {canDelete ? (
          <button type="button" className="danger-btn" onClick={() => onDelete(item)}>
            Удалить
          </button>
        ) : null}
      </div>
      <article className={`official-doc gibdd-blank report-blank status-${item.status || 'pending'}`} ref={nodeRef}>
        {item.status === 'approved' || item.status === 'denied' ? (
          <div className={`report-stamp ${item.status}`}>
            {item.status === 'approved' ? 'ОДОБРЕН' : 'ОТКАЗАН'}
          </div>
        ) : null}
        <div className="report-addressee">
          <p>{dash(item.addressee || 'Начальнику УГИБДД по Нижегородской области')}</p>
          <p>
            от {dash(item.officerTitle || 'инспектора ДПС ГИБДД')}
            {item.officerRank ? `, ${item.officerRank}` : ''}
          </p>
          <p>{dash(item.createdBy)}</p>
        </div>
        <div className="blank-top">
          <div>
            <p className="blank-kicker">Российская Федерация</p>
            <h3>РАПОРТ</h3>
            <p>служебный</p>
          </div>
          <div className="blank-id">
            <strong>{item.number}</strong>
            <span>{reportStatusLabel(item.status)}</span>
          </div>
        </div>
        <div className="blank-grid">
          <p>
            <b>дата</b>
            <span>{dash(formatDateRu(item.issuedAt))}</span>
          </p>
          <p>
            <b>место составления</b>
            <span>{dash(item.city || 'г. Нижний Новгород')}</span>
          </p>
          <p className="full">
            <b>тема</b>
            <span>{dash(item.subject)}</span>
          </p>
          <p className="full">
            <b>должность, звание, подразделение, Ф.И.О.</b>
            <span>
              {dash(item.officerTitle || 'инспектор ДПС ГИБДД')}, {dash(item.officerRank)},{' '}
              {dash(item.officerUnit)}, {dash(item.createdBy)}
            </span>
          </p>
        </div>
        <p className="blank-section">Докладываю</p>
        <p className="blank-block report-body">{dash(item.body)}</p>
        {item.patrolVehicle ? (
          <p className="blank-block">
            Наряд: {dash(item.patrolVehicle)}, район / пост: {dash(item.patrolDistrict)}, экипаж:{' '}
            {dash(item.patrolCrew)}
          </p>
        ) : null}
        {item.attachments ? (
          <p>
            <b>Приложение:</b> {dash(item.attachments)}
          </p>
        ) : null}
        {item.reviewerNote ? (
          <p>
            <b>Резолюция:</b> {dash(item.reviewerNote)}
          </p>
        ) : null}
        <div className="doc-signs">
          <div className="doc-sign">
            <p>Должностное лицо</p>
            <div className="doc-sign-line">
              {officerSignature ? (
                <img src={officerSignature} alt="Подпись" className="signature-img" />
              ) : (
                <span className="sign-placeholder" />
              )}
              <span>/ {dash(item.createdBy)} /</span>
            </div>
          </div>
        </div>
      </article>
      {canSign ? (
        <div className="sign-editor">
          <p className="blank-section">Поставить подпись</p>
          <SignaturePad label="Докладчик" value={officerSignature} onChange={(next) => setSign((s) => ({ ...s, value: next }))} />
          <button type="button" onClick={saveSignature} disabled={savingSign}>
            {savingSign ? 'Сохранение...' : 'Сохранить подпись'}
          </button>
        </div>
      ) : null}
    </div>
  )
}

const emptyResolutionForm = {
  number: '',
  protocolId: '',
  issuedAt: '',
  hearingPlace: '',
  officerTitle: 'инспектор ДПС ГИБДД',
  officerRank: '',
  departmentAddress: '',
  offenderName: '',
  birthDate: '',
  birthPlace: '',
  citizenship: 'РФ',
  speaksRussian: true,
  idDocType: 'водительское удостоверение',
  idDocNumber: '',
  idDocIssued: '',
  regAddress: '',
  factAddress: '',
  phone: '',
  job: '',
  vehicleModel: '',
  plateNumber: '',
  offenseAt: '',
  offensePlace: '',
  pddClause: '',
  article: '',
  damages: '',
  insurance: '',
  notes: '',
  amount: '',
  amountWords: '',
  decision: 'штраф',
  uin: '',
  inn: '',
  kpp: '',
  bik: '',
  account: '',
  kbk: '',
  oktmo: '',
  offenderSignature: '',
  officerSignature: '',
}

const emptyProtocolForm = {
  series: '35 АП',
  number: '',
  issuedAt: '',
  composedTime: '',
  composedPlace: '',
  officerTitle: 'инспектор ДПС ГИБДД',
  officerRank: '',
  officerUnit: '',
  lastName: '',
  firstName: '',
  patronymic: '',
  birthDate: '',
  birthPlace: '',
  speaksRussian: true,
  regAddress: '',
  phone: '',
  factAddress: '',
  factPhone: '',
  job: '',
  jobAddress: '',
  jobPhone: '',
  jobTitle: '',
  idDocType: 'водительское удостоверение',
  idDocNumber: '',
  idDocIssued: '',
  stsNumber: '',
  stsIssued: '',
  ownerName: '',
  ownerAddress: '',
  vehicleModel: '',
  plateNumber: '',
  vehicleRegPlace: '',
  offenseAt: '',
  offenseTime: '',
  offensePlace: '',
  pddClause: '',
  notes: '',
  techDevice: '',
  articlePart: '',
  article: '',
  witnesses: '',
  attachments: '',
  hearingPlace: '',
  hearingAt: '',
  offenderExplanation: '',
  comments: '',
  residencePetition: false,
  refusedToSign: false,
  offenderSignature: '',
  officerSignature: '',
  copySignature: '',
}

const emptyReportForm = {
  number: '',
  issuedAt: '',
  addressee: 'Начальнику УГИБДД по Нижегородской области',
  subject: '',
  body: '',
  city: 'г. Нижний Новгород',
  officerTitle: 'инспектор ДПС ГИБДД',
  officerRank: '',
  officerUnit: 'УГИБДД по Нижегородской области',
  attachments: '',
  officerSignature: '',
}

function fillResolutionFromProtocol(protocol, nextNumber = '') {
  return {
    ...emptyResolutionForm,
    protocolId: String(protocol.id || ''),
    number: nextNumber,
    uin: nextNumber,
    issuedAt: protocol.issuedAt || '',
    hearingPlace: protocol.hearingPlace || protocol.composedPlace || '',
    officerTitle: protocol.officerTitle || 'инспектор ДПС ГИБДД',
    officerRank: protocol.officerRank || '',
    offenderName: protocol.offenderName || '',
    birthDate: protocol.birthDate || '',
    birthPlace: protocol.birthPlace || '',
    speaksRussian: protocol.speaksRussian !== false,
    idDocType: protocol.idDocType || 'водительское удостоверение',
    idDocNumber: protocol.idDocNumber || '',
    idDocIssued: protocol.idDocIssued || '',
    regAddress: protocol.regAddress || '',
    factAddress: protocol.factAddress || '',
    phone: protocol.phone || '',
    job: protocol.job || '',
    vehicleModel: protocol.vehicleModel || '',
    plateNumber: protocol.plateNumber || '',
    offenseAt: protocol.offenseAt || '',
    offensePlace: protocol.offensePlace || protocol.location || '',
    pddClause: protocol.pddClause || '',
    article: protocol.article || '',
    notes: protocol.notes || '',
  }
}

function App() {
  const [registerForm, setRegisterForm] = useState(emptyAuthForm)
  const [loginForm, setLoginForm] = useState(loginFormDefault)
  const [authMode, setAuthMode] = useState('login')
  const [authError, setAuthError] = useState('')
  const [user, setUser] = useState(readSavedUser)
  const userRef = useRef(user)
  userRef.current = user
  const [token, setToken] = useState(() => localStorage.getItem('portal_token') || '')
  const [messages, setMessages] = useState([])
  const [chatText, setChatText] = useState('')
  const [showRegisterPassword, setShowRegisterPassword] = useState(false)
  const [showLoginPassword, setShowLoginPassword] = useState(false)
  const [socketReady, setSocketReady] = useState(false)
  const [mainTab, setMainTab] = useState('desk')
  const [night, setNight] = useState(() => localStorage.getItem('gibdd_night') === '1')
  const [callsign, setCallsign] = useState(() => localStorage.getItem('gibdd_callsign') || '')
  const [now, setNow] = useState(() => new Date())
  const [summary, setSummary] = useState(null)
  const [dutyLog, setDutyLog] = useState([])
  const [dutyText, setDutyText] = useState('')
  const [lookupPlate, setLookupPlate] = useState('')
  const [lookupResult, setLookupResult] = useState(null)
  const [deskError, setDeskError] = useState('')
  const [ops, setOps] = useState(null)
  const [patrolForm, setPatrolForm] = useState({ vehicle: '', district: '', crew: '' })
  const [backupForm, setBackupForm] = useState({ plate: '', location: '' })
  const [actionForm, setActionForm] = useState({ plateNumber: '', kind: 'ban', reason: '' })
  const [driverQuery, setDriverQuery] = useState('')
  const [driverCard, setDriverCard] = useState(null)
  const [shiftReport, setShiftReport] = useState(null)
  const [alertFlash, setAlertFlash] = useState(false)
  const [vehicles, setVehicles] = useState([])
  const [vehicleSearch, setVehicleSearch] = useState('')
  const [wantedOnly, setWantedOnly] = useState(false)
  const [vehicleError, setVehicleError] = useState('')
  const [vehicleForm, setVehicleForm] = useState({ plateNumber: '', color: '', model: '' })
  const [apKind, setApKind] = useState('protocols')
  const [protocols, setProtocols] = useState([])
  const [resolutions, setResolutions] = useState([])
  const [apSearch, setApSearch] = useState('')
  const [plateSearch, setPlateSearch] = useState('')
  const [apError, setApError] = useState('')
  const [openApDoc, setOpenApDoc] = useState(null)
  const [protocolForm, setProtocolForm] = useState(emptyProtocolForm)
  const [resolutionForm, setResolutionForm] = useState(emptyResolutionForm)
  const [reports, setReports] = useState([])
  const [reportForm, setReportForm] = useState(emptyReportForm)
  const [news, setNews] = useState([])
  const [newsForm, setNewsForm] = useState({ title: '', body: '', photo: '' })
  const [newsError, setNewsError] = useState('')
  const [officers, setOfficers] = useState([])
  const [officerEditId, setOfficerEditId] = useState('')
  const [nickForm, setNickForm] = useState({ lastName: '', firstName: '', patronymic: '' })
  const [officerRole, setOfficerRole] = useState('inspector')
  const [staffForm, setStaffForm] = useState(emptyCabinetProfile)
  const [adminKind, setAdminKind] = useState('staff')
  const [adminError, setAdminError] = useState('')
  const [adminWanted, setAdminWanted] = useState([])
  const [cabinet, setCabinet] = useState(null)
  const [cabinetForm, setCabinetForm] = useState(emptyCabinetProfile)
  const [cabinetError, setCabinetError] = useState('')
  const [reminderBody, setReminderBody] = useState('')
  const [reminderDue, setReminderDue] = useState('')
  const [passwordForm, setPasswordForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirm: '',
  })
  const socketRef = useRef(null)
  const lookupRef = useRef(null)
  const loadDeskRef = useRef(null)
  const [inVoice, setInVoice] = useState(false)
  const [voiceMuted, setVoiceMuted] = useState(false)
  const [voiceBusy, setVoiceBusy] = useState(false)
  const [voiceError, setVoiceError] = useState('')
  const [voiceRoster, setVoiceRoster] = useState({})
  const [channels, setChannels] = useState([])
  const [selectedTextChannelId, setSelectedTextChannelId] = useState(0)
  const [selectedVoiceChannelId, setSelectedVoiceChannelId] = useState(0)
  const [channelDraft, setChannelDraft] = useState({ name: '', kind: 'text', radioMode: false })
  const [pttHeld, setPttHeld] = useState(false)
  const [capturingPtt, setCapturingPtt] = useState(false)
  const [pttMenuOpen, setPttMenuOpen] = useState(false)
  const [pttHelperReady, setPttHelperReady] = useState(false)
  const [textChannelsCollapsed, setTextChannelsCollapsed] = useState(
    () => localStorage.getItem('gibdd_text_channels_collapsed') === '1',
  )
  const localStreamRef = useRef(null)
  const rawMicRef = useRef(null)
  const radioFxRef = useRef(null)
  const peerConnectionsRef = useRef(new Map())
  const iceQueueRef = useRef(new Map())
  const remoteAudioBoxRef = useRef(null)
  const inVoiceRef = useRef(false)
  const radioModeRef = useRef(false)
  const pttHeldRef = useRef(false)
  const startPttRef = useRef(() => {})
  const stopPttRef = useRef(() => {})
  const selectedTextChannelIdRef = useRef(0)
  const audioCtxRef = useRef(null)
  const metersRef = useRef(new Map())
  const [speakingIds, setSpeakingIds] = useState(() => new Set())

  const stopLevelMeter = useCallback((id) => {
    const meter = metersRef.current.get(id)
    if (meter) {
      cancelAnimationFrame(meter.raf)
      try {
        meter.source.disconnect()
      } catch {
        /* already disconnected */
      }
      meter.probeStream?.getTracks().forEach((track) => track.stop())
      metersRef.current.delete(id)
    }
    setSpeakingIds((prev) => {
      if (!prev.has(id)) return prev
      const next = new Set(prev)
      next.delete(id)
      return next
    })
  }, [])

  const stopAllLevelMeters = useCallback(() => {
    for (const id of [...metersRef.current.keys()]) {
      const meter = metersRef.current.get(id)
      if (!meter) continue
      cancelAnimationFrame(meter.raf)
      try {
        meter.source.disconnect()
      } catch {
        /* already disconnected */
      }
      meter.probeStream?.getTracks().forEach((track) => track.stop())
    }
    metersRef.current.clear()
    setSpeakingIds(new Set())
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {})
      audioCtxRef.current = null
    }
  }, [])

  const attachLevelMeter = useCallback(
    (id, stream) => {
      stopLevelMeter(id)
      if (!stream) return
      const AudioCtx = window.AudioContext || window.webkitAudioContext
      if (!AudioCtx) return
      if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
        audioCtxRef.current = new AudioCtx()
      }
      const ctx = audioCtxRef.current
      ctx.resume?.().catch(() => {})
      const probeStream = stream.clone()
      const source = ctx.createMediaStreamSource(probeStream)
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 1024
      analyser.smoothingTimeConstant = 0.45
      source.connect(analyser)
      const samples = new Uint8Array(analyser.fftSize)
      const meter = { analyser, source, samples, probeStream, raf: 0 }
      let speaking = false
      let holdUntil = 0

      const tick = (now) => {
        analyser.getByteTimeDomainData(samples)
        let sum = 0
        for (let i = 0; i < samples.length; i += 1) {
          const value = (samples[i] - 128) / 128
          sum += value * value
        }
        const rms = Math.sqrt(sum / samples.length)
        if (rms > 0.045) {
          speaking = true
          holdUntil = now + 280
        } else if (now > holdUntil && rms < 0.03) {
          speaking = false
        }
        setSpeakingIds((prev) => {
          const has = prev.has(id)
          if (speaking === has) return prev
          const next = new Set(prev)
          if (speaking) next.add(id)
          else next.delete(id)
          return next
        })
        meter.raf = requestAnimationFrame(tick)
      }
      meter.raf = requestAnimationFrame(tick)
      metersRef.current.set(id, meter)
    },
    [stopLevelMeter],
  )
  const voiceMeterRef = useRef({ attachLevelMeter, stopLevelMeter, stopAllLevelMeters })
  voiceMeterRef.current = { attachLevelMeter, stopLevelMeter, stopAllLevelMeters }

  const logout = useCallback(() => {
    localStorage.removeItem('portal_token')
    localStorage.removeItem('portal_user')
    setUser(null)
    setToken('')
    setMessages([])
    setChatText('')
    setSocketReady(false)
    setVehicles([])
    setProtocols([])
    setResolutions([])
    setReports([])
    setOpenApDoc(null)
    setNews([])
    setOfficers([])
    setAdminWanted([])
    setAdminError('')
    setAdminKind('staff')
    setSummary(null)
    setDutyLog([])
    setLookupResult(null)
    setOps(null)
    setDriverCard(null)
    setShiftReport(null)
    setCabinet(null)
    setMainTab('news')
    setAuthError('')
    setRegisterForm(emptyAuthForm)
    setLoginForm(loginFormDefault)
    setAuthMode('login')
  }, [])

  useEffect(() => {
    document.documentElement.classList.toggle('night', night)
    localStorage.setItem('gibdd_night', night ? '1' : '0')
  }, [night])

  useEffect(() => {
    const unlock = () => unlockVoiceCues()
    window.addEventListener('pointerdown', unlock)
    window.addEventListener('keydown', unlock)
    return () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
    }
  }, [])

  useEffect(() => {
    localStorage.setItem('gibdd_callsign', callsign)
  }, [callsign])

  useEffect(() => {
    if (!token) return undefined
    let cancelled = false
    fetch('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } })
      .then(async (response) => {
        if (response.status === 401) {
          logout()
          return null
        }
        const data = await readJson(response)
        if (!response.ok) throw new Error(data.error || 'Не удалось обновить профиль')
        return data
      })
      .then((data) => {
        if (!cancelled && data) {
          localStorage.setItem('portal_user', JSON.stringify(data))
          setUser(data)
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [token, logout])

  useEffect(() => {
    if (!user) return
    if (!isStaffRole(user.role) && mainTab !== 'news') setMainTab('news')
    if (mainTab === 'admin' && user.role !== 'admin' && user.role !== 'chief') setMainTab('desk')
  }, [user, mainTab])

  useEffect(() => {
    if (mainTab !== 'desk' && mainTab !== 'cabinet' && mainTab !== 'admin') return undefined
    const timer = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(timer)
  }, [mainTab])

  useEffect(() => {
    if (!token || !isStaffRole(user?.role)) {
      return undefined
    }

    let cancelled = false
    const query = selectedTextChannelId ? `?channelId=${selectedTextChannelId}` : ''
    fetch(`/api/messages${query}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => {
        if (res.status === 401) {
          logout()
          throw new Error('unauthorized')
        }
        return res.ok ? res.json() : Promise.reject()
      })
      .then((data) => {
        if (!cancelled && Array.isArray(data)) setMessages(data)
      })
      .catch(() => {
        if (!cancelled) setMessages([])
      })

    return () => {
      cancelled = true
    }
  }, [token, logout, user?.role, selectedTextChannelId])

  useEffect(() => {
    if (!token || !isStaffRole(user?.role)) {
      return undefined
    }

    const socket = io({
      auth: { token },
      transports: ['websocket', 'polling'],
    })
    socketRef.current = socket

    const onNew = (message) => {
      if (
        message?.channelId &&
        selectedTextChannelIdRef.current &&
        Number(message.channelId) !== Number(selectedTextChannelIdRef.current)
      ) {
        return
      }
      setMessages((prev) => appendUniqueMessage(prev, message))
    }
    const refreshOps = () => {
      loadDeskRef.current?.().catch(() => {})
    }
    const onBackup = (alert) => {
      const myId = Number(userRef.current?.id)
      const onLineIds = Array.isArray(alert?.onLineUserIds)
        ? alert.onLineUserIds.map(Number)
        : []
      if (myId && onLineIds.includes(myId)) {
        playBackupAlarm(alert)
        setAlertFlash(true)
      }
      refreshOps()
    }

    function closeVoicePeer(peerId) {
      voiceMeterRef.current.stopLevelMeter(peerId)
      const pc = peerConnectionsRef.current.get(peerId)
      if (pc) {
        pc.close()
        peerConnectionsRef.current.delete(peerId)
      }
      iceQueueRef.current.delete(peerId)
      remoteAudioBoxRef.current?.querySelector(`[data-peer="${peerId}"]`)?.remove()
    }

    function stopLocalVoice() {
      inVoiceRef.current = false
      setInVoice(false)
      setVoiceMuted(false)
      setPttHeld(false)
      pttHeldRef.current = false
      radioModeRef.current = false
      for (const peerId of [...peerConnectionsRef.current.keys()]) {
        closeVoicePeer(peerId)
      }
      try {
        radioFxRef.current?.dispose()
      } catch {
        /* ignore */
      }
      radioFxRef.current = null
      rawMicRef.current?.getTracks().forEach((track) => track.stop())
      rawMicRef.current = null
      localStreamRef.current?.getTracks().forEach((track) => track.stop())
      localStreamRef.current = null
      voiceMeterRef.current.stopAllLevelMeters()
    }

    async function flushIce(peerId) {
      const pc = peerConnectionsRef.current.get(peerId)
      const queued = iceQueueRef.current.get(peerId) || []
      iceQueueRef.current.set(peerId, [])
      if (!pc) return
      for (const candidate of queued) {
        try {
          await pc.addIceCandidate(candidate)
        } catch {
          /* кандидат мог устареть */
        }
      }
    }

    async function ensurePeerConnection(peerId) {
      let pc = peerConnectionsRef.current.get(peerId)
      if (pc) return pc
      pc = new RTCPeerConnection({
        iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
      })
      const localStream = localStreamRef.current
      if (localStream) {
        for (const track of localStream.getTracks()) {
          track.contentHint = 'speech'
          pc.addTrack(track, localStream)
        }
      }
      applyVoiceSenderQuality(pc).catch(() => {})
      pc.onicecandidate = (event) => {
        if (!event.candidate) return
        socket.emit('voice:signal', {
          to: peerId,
          data: { type: 'ice', candidate: event.candidate },
        })
      }
      pc.ontrack = (event) => {
        const box = remoteAudioBoxRef.current
        const remoteStream = event.streams[0] || new MediaStream([event.track])
        tuneRemoteAudio(event.receiver)
        if (box) {
          let audio = box.querySelector(`[data-peer="${peerId}"]`)
          if (!audio) {
            audio = document.createElement('audio')
            audio.autoplay = true
            audio.playsInline = true
            audio.controls = false
            audio.muted = false
            audio.volume = 1
            audio.setAttribute('data-peer', peerId)
            box.appendChild(audio)
          }
          audio.srcObject = remoteStream
          const tryPlay = () => {
            audio.play().catch(() => {})
          }
          tryPlay()
          audio.onloadedmetadata = tryPlay
        }
        voiceMeterRef.current.attachLevelMeter(peerId, remoteStream)
      }
      peerConnectionsRef.current.set(peerId, pc)
      return pc
    }

    async function sendVoiceOffer(peerId) {
      const pc = await ensurePeerConnection(peerId)
      const offer = await pc.createOffer({
        offerToReceiveAudio: true,
        voiceActivityDetection: false,
      })
      offer.sdp = enhanceVoiceSdp(offer.sdp)
      await pc.setLocalDescription(offer)
      await applyVoiceSenderQuality(pc)
      socket.emit('voice:signal', { to: peerId, data: { type: 'offer', sdp: pc.localDescription } })
    }

    const onVoicePeers = (peers) => {
      if (!Array.isArray(peers)) return
      peers.forEach((peer) => {
        if (peer?.socketId) sendVoiceOffer(peer.socketId).catch(() => {})
      })
    }

    const onVoiceSignal = async ({ from, data } = {}) => {
      if (!from || !data || !inVoiceRef.current) return
      try {
        if (data.type === 'offer') {
          const pc = await ensurePeerConnection(from)
          await pc.setRemoteDescription(new RTCSessionDescription(data.sdp))
          const answer = await pc.createAnswer()
          answer.sdp = enhanceVoiceSdp(answer.sdp)
          await pc.setLocalDescription(answer)
          await applyVoiceSenderQuality(pc)
          socket.emit('voice:signal', { to: from, data: { type: 'answer', sdp: pc.localDescription } })
          await flushIce(from)
        } else if (data.type === 'answer') {
          const pc = await ensurePeerConnection(from)
          await pc.setRemoteDescription(new RTCSessionDescription(data.sdp))
          await flushIce(from)
        } else if (data.type === 'ice' && data.candidate) {
          const pc = peerConnectionsRef.current.get(from)
          if (!pc || !pc.remoteDescription) {
            const queued = iceQueueRef.current.get(from) || []
            queued.push(data.candidate)
            iceQueueRef.current.set(from, queued)
            return
          }
          await pc.addIceCandidate(data.candidate)
        }
      } catch {
        setVoiceError('Сбой голосового соединения')
      }
    }

    const onVoiceMembers = (payload) => {
      const members = Array.isArray(payload) ? payload : payload?.members
      const channelId = Number(payload?.channelId)
      if (Number.isInteger(channelId) && channelId > 0) {
        setVoiceRoster((prev) => ({ ...prev, [channelId]: Array.isArray(members) ? members : [] }))
        return
      }
      if (Array.isArray(members)) {
        setVoiceRoster((prev) => ({ ...prev, all: members }))
      }
    }
    const onVoicePeerLeft = ({ socketId } = {}) => {
      if (socketId) closeVoicePeer(socketId)
    }
    const onVoiceError = (message) => {
      setVoiceError(String(message || 'Ошибка голосового канала'))
      stopLocalVoice()
    }
    const onVoiceCue = ({ kind } = {}) => {
      if (kind) playVoiceCue(kind)
    }
    const onChannelsUpdate = () => {
      fetch('/api/channels', { headers: { Authorization: `Bearer ${token}` } })
        .then((res) => (res.ok ? res.json() : []))
        .then((list) => {
          if (Array.isArray(list)) setChannels(list)
        })
        .catch(() => {})
    }

    socket.on('connect', () => setSocketReady(true))
    socket.on('disconnect', () => {
      setSocketReady(false)
      stopLocalVoice()
    })
    socket.on('chat:new', onNew)
    socket.on('ops:status', refreshOps)
    socket.on('ops:patrol', refreshOps)
    socket.on('ops:backup', onBackup)
    socket.on('ops:backup-clear', refreshOps)
    socket.on('voice:peers', onVoicePeers)
    socket.on('voice:signal', onVoiceSignal)
    socket.on('voice:members', onVoiceMembers)
    socket.on('voice:peer-left', onVoicePeerLeft)
    socket.on('voice:error', onVoiceError)
    socket.on('voice:cue', onVoiceCue)
    socket.on('voice:kicked', stopLocalVoice)
    socket.on('channels:update', onChannelsUpdate)
    socket.on('connect_error', () => setSocketReady(false))

    return () => {
      socket.off('chat:new', onNew)
      socket.off('ops:status', refreshOps)
      socket.off('ops:patrol', refreshOps)
      socket.off('ops:backup', onBackup)
      socket.off('ops:backup-clear', refreshOps)
      socket.off('voice:peers', onVoicePeers)
      socket.off('voice:signal', onVoiceSignal)
      socket.off('voice:members', onVoiceMembers)
      socket.off('voice:peer-left', onVoicePeerLeft)
      socket.off('voice:error', onVoiceError)
      socket.off('voice:cue', onVoiceCue)
      socket.off('voice:kicked', stopLocalVoice)
      socket.off('channels:update', onChannelsUpdate)
      if (socket.connected) socket.emit('voice:leave')
      stopLocalVoice()
      socket.disconnect()
      socketRef.current = null
      setSocketReady(false)
    }
  }, [token, user?.role])

  const loadChannels = useCallback(async () => {
    if (!token || !isStaffRole(user?.role)) return
    const response = await fetch('/api/channels', {
      headers: { Authorization: `Bearer ${token}` },
    })
    const data = await readJson(response)
    if (!response.ok) throw new Error(data.error || 'Не удалось загрузить каналы')
    const list = Array.isArray(data) ? data : []
    setChannels(list)
    setSelectedTextChannelId((prev) => {
      if (prev && list.some((item) => item.id === prev && item.kind === 'text')) return prev
      return list.find((item) => item.kind === 'text')?.id || 0
    })
    setSelectedVoiceChannelId((prev) => {
      if (prev && list.some((item) => item.id === prev && item.kind === 'voice')) return prev
      return list.find((item) => item.kind === 'voice')?.id || 0
    })
  }, [token, user?.role])

  useEffect(() => {
    loadChannels().catch(() => setChannels([]))
  }, [loadChannels])

  useEffect(() => {
    selectedTextChannelIdRef.current = selectedTextChannelId
  }, [selectedTextChannelId])

  const loadVehicles = useCallback(async () => {
    if (!token) return
    const params = new URLSearchParams()
    if (vehicleSearch.trim()) params.set('q', vehicleSearch.trim())
    if (wantedOnly) params.set('wanted', '1')
    const query = params.toString()
    const response = await fetch(`/api/gibdd/vehicles${query ? `?${query}` : ''}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (response.status === 401) {
      logout()
      return
    }
    const data = await readJson(response)
    if (!response.ok) {
      throw new Error(data.error || 'Не удалось загрузить ТС')
    }
    setVehicles(Array.isArray(data) ? data : [])
  }, [token, vehicleSearch, wantedOnly, logout])

  useEffect(() => {
    if (!token || mainTab !== 'gibdd') return undefined
    let cancelled = false
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadVehicles()
      .then(() => {
        if (!cancelled) setVehicleError('')
      })
      .catch((err) => {
        if (!cancelled) setVehicleError(err.message)
      })
    return () => {
      cancelled = true
    }
  }, [token, mainTab, loadVehicles])

  const loadApDocs = useCallback(async () => {
    if (!token) return
    const protocolParams = new URLSearchParams()
    if (apSearch.trim()) protocolParams.set('q', apSearch.trim())
    if (plateSearch.trim()) protocolParams.set('plate', plateSearch.trim())
    const resolutionParams = new URLSearchParams()
    if (apSearch.trim()) resolutionParams.set('q', apSearch.trim())
    if (plateSearch.trim()) resolutionParams.set('plate', plateSearch.trim())
    const protocolQuery = protocolParams.toString()
    const resolutionQuery = resolutionParams.toString()
    const reportParams = new URLSearchParams()
    if (apSearch.trim()) reportParams.set('q', apSearch.trim())
    const reportQuery = reportParams.toString()
    const [protocolRes, resolutionRes, reportRes] = await Promise.all([
      fetch(`/api/gibdd/protocols${protocolQuery ? `?${protocolQuery}` : ''}`, {
        headers: { Authorization: `Bearer ${token}` },
      }),
      fetch(`/api/gibdd/resolutions${resolutionQuery ? `?${resolutionQuery}` : ''}`, {
        headers: { Authorization: `Bearer ${token}` },
      }),
      fetch(`/api/gibdd/reports${reportQuery ? `?${reportQuery}` : ''}`, {
        headers: { Authorization: `Bearer ${token}` },
      }),
    ])
    if (protocolRes.status === 401 || resolutionRes.status === 401 || reportRes.status === 401) {
      logout()
      return
    }
    const protocolData = await readJson(protocolRes)
    const resolutionData = await readJson(resolutionRes)
    const reportData = await readJson(reportRes)
    if (!protocolRes.ok) throw new Error(protocolData.error || 'Не удалось загрузить протоколы')
    if (!resolutionRes.ok) throw new Error(resolutionData.error || 'Не удалось загрузить постановления')
    if (!reportRes.ok) throw new Error(reportData.error || 'Не удалось загрузить рапорты')
    setProtocols(Array.isArray(protocolData) ? protocolData : [])
    setResolutions(Array.isArray(resolutionData) ? resolutionData : [])
    setReports(Array.isArray(reportData) ? reportData : [])
  }, [token, apSearch, plateSearch, logout])

  useEffect(() => {
    if (!token || (mainTab !== 'ap' && mainTab !== 'admin')) return undefined
    let cancelled = false
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadApDocs()
      .then(() => {
        if (!cancelled) setApError('')
      })
      .catch((err) => {
        if (!cancelled) setApError(err.message)
      })
    return () => {
      cancelled = true
    }
  }, [token, mainTab, loadApDocs])

  const loadDesk = useCallback(async () => {
    if (!token) return
    const [summaryRes, dutyRes, opsRes] = await Promise.all([
      fetch('/api/gibdd/summary', { headers: { Authorization: `Bearer ${token}` } }),
      fetch('/api/gibdd/duty-log', { headers: { Authorization: `Bearer ${token}` } }),
      fetch('/api/gibdd/ops', { headers: { Authorization: `Bearer ${token}` } }),
    ])
    if (summaryRes.status === 401 || dutyRes.status === 401 || opsRes.status === 401) {
      logout()
      return
    }
    const summaryData = await readJson(summaryRes)
    const dutyData = await readJson(dutyRes)
    const opsData = await readJson(opsRes)
    if (!summaryRes.ok) throw new Error(summaryData.error || 'Не удалось загрузить сводку')
    if (!dutyRes.ok) throw new Error(dutyData.error || 'Не удалось загрузить журнал')
    if (!opsRes.ok) throw new Error(opsData.error || 'Не удалось загрузить оперативку')
    setSummary(summaryData)
    setDutyLog(Array.isArray(dutyData) ? dutyData : [])
    setOps(opsData)
  }, [token, logout])

  const loadCabinet = useCallback(async () => {
    if (!token) return
    const response = await fetch('/api/gibdd/cabinet', {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (response.status === 401) {
      logout()
      return
    }
    const data = await readJson(response)
    if (!response.ok) throw new Error(data.error || 'Не удалось открыть кабинет')
    setCabinet(data)
    setCabinetForm({ ...emptyCabinetProfile, ...(data.profile || {}) })
    if (data.profile?.callsign) setCallsign(data.profile.callsign)
  }, [token, logout])

  useEffect(() => {
    if (!token || mainTab !== 'cabinet') return undefined
    let cancelled = false
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadCabinet()
      .then(() => {
        if (!cancelled) setCabinetError('')
      })
      .catch((err) => {
        if (!cancelled) setCabinetError(err.message)
      })
    return () => {
      cancelled = true
    }
  }, [token, mainTab, loadCabinet])

  useEffect(() => {
    if (!token || !isStaffRole(user?.role)) return undefined
    let cancelled = false
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadDesk()
      .then(() => {
        if (!cancelled) setDeskError('')
      })
      .catch((err) => {
        if (!cancelled) setDeskError(err.message)
      })
    return () => {
      cancelled = true
    }
  }, [token, loadDesk, user?.role])

  useEffect(() => {
    loadDeskRef.current = loadDesk
  }, [loadDesk])

  useEffect(() => {
    if (!alertFlash) return undefined
    const timer = setTimeout(() => setAlertFlash(false), 1400)
    return () => clearTimeout(timer)
  }, [alertFlash])

  useEffect(() => {
    const onLine = (ops?.statuses || []).some(
      (row) => Number(row.userId) === Number(user?.id) && row.status === 'line',
    )
    if (onLine) armLineAlerts()
    else disarmLineAlerts()
    const onVisible = () => {
      if (onLine) {
        unlockVoiceCues()
        armLineAlerts()
      }
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
    }
  }, [ops, user?.id])

  useEffect(() => {
    function onKey(event) {
      const tag = event.target?.tagName
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
      if ((event.key === '/' && !typing) || (event.ctrlKey && event.key.toLowerCase() === 'k')) {
        event.preventDefault()
        setMainTab('desk')
        setTimeout(() => lookupRef.current?.focus(), 0)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  function persistAuth(authToken, authUser) {
    localStorage.setItem('portal_token', authToken)
    localStorage.setItem('portal_user', JSON.stringify(authUser))
    setToken(authToken)
    setUser(authUser)
    setAuthError('')
    setMainTab(isStaffRole(authUser?.role) ? 'desk' : 'news')
  }

  async function handleRegister(event) {
    event.preventDefault()
    setAuthError('')

    const trimmedNickname = registerForm.nickname.trim()
    const payload = {
      nickname: trimmedNickname,
      password: registerForm.password,
      organization: 'ГИБДД',
    }
    if (!payload.nickname || !payload.password || !payload.organization) {
      setAuthError('Заполните все поля')
      return
    }
    if (registerForm.password !== registerForm.passwordConfirm) {
      setAuthError('Пароли не совпадают')
      return
    }

    try {
      const response = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await readJson(response)
      if (!response.ok) {
        setAuthError(data.error || 'Ошибка регистрации')
        return
      }
      persistAuth(data.token, data.user)
    } catch (err) {
      setAuthError(err.message || 'Не удалось связаться с сервером')
    }
  }

  async function handleLogin(event) {
    event.preventDefault()
    setAuthError('')

    const trimmedNickname = loginForm.nickname.trim()
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nickname: trimmedNickname,
          password: loginForm.password,
        }),
      })
      const data = await readJson(response)
      if (!response.ok) {
        setAuthError(data.error || 'Ошибка входа')
        return
      }
      persistAuth(data.token, data.user)
    } catch (err) {
      setAuthError(err.message || 'Не удалось связаться с сервером')
    }
  }

  function sendMessage(event) {
    event.preventDefault()
    const body = chatText.trim()
    const socket = socketRef.current
    if (!body || !socket?.connected) return
    socket.emit('chat:send', { text: body, channelId: selectedTextChannelId || undefined })
    setChatText('')
  }

  function setMicLive(live) {
    localStreamRef.current?.getAudioTracks().forEach((track) => {
      track.enabled = live
    })
    radioFxRef.current?.setLive?.(live)
    if (!live) {
      setSpeakingIds((prev) => {
        if (!prev.has('local')) return prev
        const next = new Set(prev)
        next.delete('local')
        return next
      })
    }
  }

  async function joinVoice(channelId = selectedVoiceChannelId) {
    const socket = socketRef.current
    if (!socket?.connected) {
      setVoiceError('Нет связи с сервером')
      return
    }
    const voiceChannel = channels.find((item) => item.id === channelId && item.kind === 'voice')
    if (!voiceChannel) {
      setVoiceError('Выберите голосовой канал')
      return
    }
    if (inVoiceRef.current) {
      unlockVoiceCues()
      socket.emit('voice:leave')
      for (const [peerId, pc] of peerConnectionsRef.current) {
        pc.close()
        remoteAudioBoxRef.current?.querySelector(`[data-peer="${peerId}"]`)?.remove()
      }
      peerConnectionsRef.current.clear()
      iceQueueRef.current.clear()
      try {
        radioFxRef.current?.dispose()
      } catch {
        /* ignore */
      }
      radioFxRef.current = null
      rawMicRef.current?.getTracks().forEach((track) => track.stop())
      rawMicRef.current = null
      localStreamRef.current?.getTracks().forEach((track) => track.stop())
      localStreamRef.current = null
      stopAllLevelMeters()
    }
    setVoiceBusy(true)
    setVoiceError('')
    unlockVoiceCues()
    try {
      const stream = await navigator.mediaDevices.getUserMedia(VOICE_MIC_CONSTRAINTS)
      const radio = Boolean(voiceChannel.radioMode)
      radioModeRef.current = radio
      pttHeldRef.current = false
      stream.getAudioTracks().forEach((track) => {
        track.contentHint = 'speech'
        track.enabled = true
      })
      let outgoing = stream
      if (radio) {
        preloadRadioPttSound()
        rawMicRef.current = stream
        const fx = createRadioVoiceStream(stream)
        radioFxRef.current = fx
        fx.stream.getAudioTracks().forEach((track) => {
          track.contentHint = 'speech'
          track.enabled = false
        })
        outgoing = fx.stream
      } else {
        stream.getAudioTracks().forEach((track) => {
          track.enabled = true
        })
      }
      localStreamRef.current = outgoing
      inVoiceRef.current = true
      setInVoice(true)
      setSelectedVoiceChannelId(channelId)
      setVoiceMuted(radio)
      setPttHeld(false)
      attachLevelMeter('local', outgoing)
      audioCtxRef.current?.resume?.().catch(() => {})
      socket.emit('voice:join', { channelId })
    } catch {
      inVoiceRef.current = false
      setInVoice(false)
      radioModeRef.current = false
      setVoiceError('Не удалось включить микрофон. Разрешите доступ в браузере.')
    } finally {
      setVoiceBusy(false)
    }
  }

  function leaveVoice() {
    unlockVoiceCues()
    const socket = socketRef.current
    if (socket?.connected && inVoiceRef.current) {
      socket.emit('voice:leave')
    }
    inVoiceRef.current = false
    radioModeRef.current = false
    pttHeldRef.current = false
    setInVoice(false)
    setVoiceMuted(false)
    setPttHeld(false)
    for (const [peerId, pc] of peerConnectionsRef.current) {
      pc.close()
      remoteAudioBoxRef.current?.querySelector(`[data-peer="${peerId}"]`)?.remove()
    }
    peerConnectionsRef.current.clear()
    iceQueueRef.current.clear()
    try {
      radioFxRef.current?.dispose()
    } catch {
      /* ignore */
    }
    radioFxRef.current = null
    rawMicRef.current?.getTracks().forEach((track) => track.stop())
    rawMicRef.current = null
    localStreamRef.current?.getTracks().forEach((track) => track.stop())
    localStreamRef.current = null
    stopAllLevelMeters()
  }

  function startPtt() {
    if (!inVoiceRef.current || !radioModeRef.current || pttHeldRef.current) return
    pttHeldRef.current = true
    setPttHeld(true)
    unlockVoiceCues()
    playVoiceCue('radio-open')
    socketRef.current?.emit('voice:ptt', { open: true })
    setMicLive(true)
    setVoiceMuted(false)
  }

  function stopPtt() {
    if (!radioModeRef.current || !pttHeldRef.current) return
    pttHeldRef.current = false
    setPttHeld(false)
    setMicLive(false)
    setVoiceMuted(true)
    unlockVoiceCues()
    playVoiceCue('radio-close')
    socketRef.current?.emit('voice:ptt', { open: false })
  }

  startPttRef.current = startPtt
  stopPttRef.current = stopPtt

  function toggleVoiceMute() {
    if (radioModeRef.current) return
    const track = localStreamRef.current?.getAudioTracks()[0]
    if (!track) return
    unlockVoiceCues()
    track.enabled = !track.enabled
    const muted = !track.enabled
    setVoiceMuted(muted)
    socketRef.current?.emit('voice:mute', { muted })
    if (muted) {
      setSpeakingIds((prev) => {
        if (!prev.has('local')) return prev
        const next = new Set(prev)
        next.delete('local')
        return next
      })
    }
  }

  async function handleCreateChannel(event) {
    event.preventDefault()
    setVoiceError('')
    try {
      await postJson('/api/channels', channelDraft)
      setChannelDraft({ name: '', kind: channelDraft.kind, radioMode: false })
      await loadChannels()
    } catch (err) {
      setVoiceError(err.message)
    }
  }

  async function handleToggleRadioMode(channel) {
    try {
      await postJson(`/api/channels/${channel.id}`, { radioMode: !channel.radioMode }, 'PATCH')
      await loadChannels()
    } catch (err) {
      setVoiceError(err.message)
    }
  }

  async function handleDeleteChannel(channel) {
    const kindLabel = channel.kind === 'text' ? 'текстовый' : 'голосовой'
    if (!window.confirm(`Удалить ${kindLabel} канал «${channel.name}»?`)) return
    try {
      const response = await fetch(`/api/channels/${channel.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await readJson(response)
      if (!response.ok) throw new Error(data.error || 'Не удалось удалить канал')
      if (inVoiceRef.current && selectedVoiceChannelId === channel.id) leaveVoice()
      await loadChannels()
    } catch (err) {
      setVoiceError(err.message)
    }
  }

  async function handleAssignPttKey(code) {
    setCapturingPtt(false)
    try {
      const next = await postJson('/api/me/ptt-key', { pttKey: code }, 'PUT')
      const nextUser = { ...user, pttKey: next.pttKey ?? code }
      localStorage.setItem('portal_user', JSON.stringify(nextUser))
      setUser(nextUser)
    } catch (err) {
      setVoiceError(err.message)
    }
  }

  const canEditGibdd = isStaffRole(user?.role)
  const canFillReports = user?.role === 'chief'
  const canReviewReports = user?.role === 'admin' || user?.role === 'chief'
  const canAccessAdmin = user?.role === 'admin' || user?.role === 'chief'
  const canEditCards = canAccessAdmin
  const canManageRoles = user?.role === 'chief'
  const canPublishNews = user?.role === 'chief'
  const canDeleteDocs = user?.role === 'chief'
  const canPurgeWanted = user?.role === 'chief'
  const canManageChannels = user?.role === 'chief'
  const canCollapseTextChannels = isStaffRole(user?.role)
  const textChannels = channels.filter((item) => item.kind === 'text')
  const voiceChannels = channels.filter((item) => item.kind === 'voice')
  const activeVoiceChannel = voiceChannels.find((item) => item.id === selectedVoiceChannelId)
  const activeTextChannel = textChannels.find((item) => item.id === selectedTextChannelId)
  const voicePeers = voiceRoster[selectedVoiceChannelId] || []
  const radioModeOn = Boolean(activeVoiceChannel?.radioMode)
  const myPttKey = user?.pttKey || ''

  useEffect(() => {
    localStorage.setItem('gibdd_text_channels_collapsed', textChannelsCollapsed ? '1' : '0')
  }, [textChannelsCollapsed])

  useEffect(() => {
    if (!radioModeOn) {
      setPttMenuOpen(false)
      setCapturingPtt(false)
    }
  }, [radioModeOn])

  useEffect(() => {
    radioModeRef.current = radioModeOn
    if (inVoice && radioModeOn && !pttHeldRef.current) {
      localStreamRef.current?.getAudioTracks().forEach((track) => {
        track.enabled = false
      })
      setVoiceMuted(true)
    }
  }, [radioModeOn, inVoice])

  useEffect(() => {
    function onDown(event) {
      if (capturingPtt) {
        if (event.code === 'Escape') {
          setCapturingPtt(false)
          return
        }
        event.preventDefault()
        handleAssignPttKey(event.code)
        setPttMenuOpen(false)
        return
      }
      const tag = event.target?.tagName
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
      if (typing || event.repeat) return
      if (myPttKey && event.code === myPttKey) {
        event.preventDefault()
        startPtt()
      }
    }
    function onUp(event) {
      if (myPttKey && event.code === myPttKey) stopPtt()
    }
    window.addEventListener('keydown', onDown)
    window.addEventListener('keyup', onUp)
    return () => {
      window.removeEventListener('keydown', onDown)
      window.removeEventListener('keyup', onUp)
    }
  }, [capturingPtt, myPttKey])

  useEffect(() => {
    if (!myPttKey) {
      setPttHelperReady(false)
      return undefined
    }
    let closed = false
    let source
    let retry
    const connect = () => {
      if (closed) return
      source?.close()
      source = new EventSource(`${PTT_HELPER_ORIGIN}/events?code=${encodeURIComponent(myPttKey)}`)
      source.onopen = () => {
        if (!closed) setPttHelperReady(true)
      }
      source.onmessage = (event) => {
        if (event.data === 'down') startPttRef.current()
        if (event.data === 'up') stopPttRef.current()
      }
      source.onerror = () => {
        if (closed) return
        setPttHelperReady(false)
        source.close()
        retry = setTimeout(connect, 2500)
      }
    }
    connect()
    return () => {
      closed = true
      clearTimeout(retry)
      source?.close()
    }
  }, [myPttKey])

  useEffect(() => {
    if (!inVoice) return undefined
    const bump = () => {
      audioCtxRef.current?.resume?.().catch(() => {})
    }
    bump()
    const timer = setInterval(bump, 4000)
    document.addEventListener('visibilitychange', bump)
    window.addEventListener('focus', bump)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', bump)
      window.removeEventListener('focus', bump)
    }
  }, [inVoice])

  async function handleCreateVehicle(event) {
    event.preventDefault()
    setVehicleError('')
    try {
      const response = await fetch('/api/gibdd/vehicles', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(vehicleForm),
      })
      const data = await readJson(response)
      if (!response.ok) {
        setVehicleError(data.error || 'Не удалось внести ТС')
        return
      }
      setVehicleForm({ plateNumber: '', color: '', model: '' })
      await loadVehicles()
    } catch (err) {
      setVehicleError(err.message || 'Не удалось внести ТС')
    }
  }

  async function handleWanted(vehicle) {
    const reason = window.prompt(
      `Основание розыска для ${vehicle.plateNumber}:`,
      'Угон / ориентировка',
    )
    if (reason === null) return
    setVehicleError('')
    try {
      const response = await fetch(`/api/gibdd/vehicles/${vehicle.id}/wanted`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ reason: reason.trim() }),
      })
      const data = await readJson(response)
      if (!response.ok) {
        setVehicleError(data.error || 'Не удалось объявить розыск')
        return
      }
      await loadVehicles()
    } catch (err) {
      setVehicleError(err.message || 'Не удалось объявить розыск')
    }
  }

  async function handleClearWanted(vehicle) {
    if (!window.confirm(`Снять ${vehicle.plateNumber} с розыска?`)) return
    setVehicleError('')
    try {
      const response = await fetch(`/api/gibdd/vehicles/${vehicle.id}/clear-wanted`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await readJson(response)
      if (!response.ok) {
        setVehicleError(data.error || 'Не удалось снять с розыска')
        return
      }
      await loadVehicles()
    } catch (err) {
      setVehicleError(err.message || 'Не удалось снять с розыска')
    }
  }

  async function handleCreateProtocol(event) {
    event.preventDefault()
    setApError('')
    try {
      const response = await fetch('/api/gibdd/protocols', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(protocolForm),
      })
      const data = await readJson(response)
      if (!response.ok) {
        setApError(data.error || 'Не удалось внести протокол')
        return
      }
      setProtocolForm(emptyProtocolForm)
      setOpenApDoc({ kind: 'protocols', id: data.id })
      await handleClearDraft('protocols')
      await loadApDocs()
      await loadDesk()
    } catch (err) {
      setApError(err.message || 'Не удалось внести протокол')
    }
  }

  async function handleCreateReport(event) {
    event.preventDefault()
    setApError('')
    try {
      const saved = await postJson('/api/gibdd/reports', reportForm)
      setReportForm(emptyReportForm)
      setReports((prev) => [saved, ...prev.filter((item) => item.id !== saved.id)])
      await loadApDocs()
      await loadDesk()
    } catch (err) {
      setApError(err.message || 'Не удалось внести рапорт')
    }
  }

  async function handleReportStatus(item, status) {
    setApError('')
    try {
      const note =
        status === 'pending'
          ? ''
          : window.prompt('Резолюция (необязательно):', item.reviewerNote || '') ?? undefined
      if (note === undefined) return
      await postJson(`/api/gibdd/reports/${item.id}/status`, {
        status,
        reviewerNote: note,
      })
      await loadApDocs()
    } catch (err) {
      setApError(err.message)
    }
  }

  async function handleDeleteReport(item) {
    if (!window.confirm(`Удалить рапорт ${item.number}?`)) return
    setApError('')
    try {
      const response = await fetch(`/api/gibdd/reports/${item.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await readJson(response)
      if (!response.ok) throw new Error(data.error || 'Не удалось удалить рапорт')
      await loadApDocs()
    } catch (err) {
      setApError(err.message)
    }
  }

  async function handlePurgeWanted(vehicle) {
    if (!window.confirm(`Удалить ${vehicle.plateNumber} из базы розыска?`)) return
    setVehicleError('')
    try {
      const response = await fetch(`/api/gibdd/vehicles/${vehicle.id}/wanted`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await readJson(response)
      if (!response.ok) throw new Error(data.error || 'Не удалось удалить из розыска')
      await loadVehicles()
      if (typeof loadAdminWanted === 'function') await loadAdminWanted()
    } catch (err) {
      setVehicleError(err.message)
      setAdminError(err.message)
    }
  }

  const loadNews = useCallback(async () => {
    if (!token) return
    const response = await fetch('/api/news', { headers: { Authorization: `Bearer ${token}` } })
    if (response.status === 401) {
      logout()
      return
    }
    const data = await readJson(response)
    if (!response.ok) throw new Error(data.error || 'Не удалось загрузить новости')
    setNews(Array.isArray(data) ? data : [])
  }, [token, logout])

  useEffect(() => {
    if (!token || (mainTab !== 'news' && mainTab !== 'admin')) return undefined
    let cancelled = false
    loadNews()
      .then(() => {
        if (!cancelled) setNewsError('')
      })
      .catch((err) => {
        if (!cancelled) setNewsError(err.message)
      })
    return () => {
      cancelled = true
    }
  }, [token, mainTab, loadNews])

  async function handleNewsPhoto(event) {
    const file = event.target.files?.[0]
    if (!file) return
    if (!file.type.startsWith('image/')) {
      setNewsError('Прикрепите изображение')
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result || '')
      setNewsForm((s) => ({ ...s, photo: result }))
    }
    reader.readAsDataURL(file)
  }

  async function handlePublishNews(event) {
    event.preventDefault()
    setNewsError('')
    try {
      await postJson('/api/news', newsForm)
      setNewsForm({ title: '', body: '', photo: '' })
      await loadNews()
    } catch (err) {
      setNewsError(err.message)
    }
  }

  async function handleDeleteNews(id) {
    if (!window.confirm('Удалить новость?')) return
    try {
      const response = await fetch(`/api/news/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await readJson(response)
      if (!response.ok) throw new Error(data.error || 'Не удалось удалить новость')
      await loadNews()
    } catch (err) {
      setNewsError(err.message)
    }
  }

  const loadOfficers = useCallback(async () => {
    if (!token || !canEditCards) return
    const response = await fetch('/api/gibdd/officers', { headers: { Authorization: `Bearer ${token}` } })
    if (response.status === 401) {
      logout()
      return
    }
    const data = await readJson(response)
    if (!response.ok) throw new Error(data.error || 'Не удалось загрузить состав')
    setOfficers(Array.isArray(data) ? data : [])
  }, [token, logout, canEditCards])

  const loadAdminWanted = useCallback(async () => {
    if (!token || !canPurgeWanted) return
    const response = await fetch('/api/gibdd/vehicles?wanted=1', {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (response.status === 401) {
      logout()
      return
    }
    const data = await readJson(response)
    if (!response.ok) throw new Error(data.error || 'Не удалось загрузить розыск')
    setAdminWanted(Array.isArray(data) ? data : [])
  }, [token, logout, canPurgeWanted])

  useEffect(() => {
    if (!token || mainTab !== 'admin' || !canAccessAdmin) return undefined
    loadOfficers().catch((err) => setAdminError(err.message))
    return undefined
  }, [token, mainTab, canAccessAdmin, loadOfficers])

  useEffect(() => {
    if (!token || mainTab !== 'admin' || adminKind !== 'wanted' || !canPurgeWanted) return undefined
    loadAdminWanted().catch((err) => setAdminError(err.message))
    return undefined
  }, [token, mainTab, adminKind, canPurgeWanted, loadAdminWanted])

  async function handleSaveOfficerNick(event) {
    event.preventDefault()
    if (!officerEditId) return
    setAdminError('')
    try {
      await postJson(`/api/gibdd/officers/${officerEditId}/nick`, nickForm, 'PUT')
      await loadOfficers()
      await refreshUserAfterNick()
    } catch (err) {
      setAdminError(err.message)
    }
  }

  async function refreshUserAfterNick() {
    const response = await fetch('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } })
    const data = await readJson(response)
    if (response.ok) {
      localStorage.setItem('portal_user', JSON.stringify(data))
      setUser(data)
    }
  }

  async function handleSaveOfficerRole(event) {
    event.preventDefault()
    if (!officerEditId) return
    setAdminError('')
    try {
      await postJson(`/api/gibdd/officers/${officerEditId}/role`, { role: officerRole }, 'PUT')
      await loadOfficers()
    } catch (err) {
      setAdminError(err.message)
    }
  }

  async function handleSaveOfficerCard(event) {
    event.preventDefault()
    if (!officerEditId) return
    setAdminError('')
    try {
      await postJson(`/api/gibdd/officers/${officerEditId}/profile`, staffForm, 'PUT')
      await loadOfficers()
      if (Number(officerEditId) === user.id) await loadCabinet()
    } catch (err) {
      setAdminError(err.message)
    }
  }

  function selectOfficer(id) {
    setOfficerEditId(String(id || ''))
    const row = officers.find((item) => String(item.id) === String(id))
    if (!row) {
      setStaffForm(emptyCabinetProfile)
      setNickForm({ lastName: '', firstName: '', patronymic: '' })
      setOfficerRole('inspector')
      return
    }
    setNickForm({
      lastName: row.lastName || '',
      firstName: row.firstName || '',
      patronymic: row.patronymic || '',
    })
    setOfficerRole(row.role || 'inspector')
    setStaffForm({
      callsign: row.callsign || '',
      rank: row.rank || emptyCabinetProfile.rank,
      badge: row.badge || '',
      phone: row.phone || '',
      radio: row.radio || '',
      unit: row.unit || emptyCabinetProfile.unit,
      position: row.position || emptyCabinetProfile.position,
      notes: row.notes || '',
    })
  }

  async function handleLookup(event) {
    event.preventDefault()
    setDeskError('')
    try {
      const plate = lookupPlate.trim()
      if (!plate) {
        setDeskError('Введите госномер для проверки')
        return
      }
      const response = await fetch(`/api/gibdd/lookup?plate=${encodeURIComponent(plate)}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await readJson(response)
      if (!response.ok) {
        setDeskError(data.error || 'Проверка не удалась')
        return
      }
      setLookupResult(data)
      if (data.vehicle?.isWanted) {
        playAlertBeep()
        setAlertFlash(true)
      }
    } catch (err) {
      setDeskError(err.message || 'Проверка не удалась')
    }
  }

  async function handleDutyNote(event) {
    event.preventDefault()
    setDeskError('')
    try {
      const response = await fetch('/api/gibdd/duty-log', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ body: dutyText }),
      })
      const data = await readJson(response)
      if (!response.ok) {
        setDeskError(data.error || 'Не удалось записать в журнал')
        return
      }
      setDutyText('')
      await loadDesk()
    } catch (err) {
      setDeskError(err.message || 'Не удалось записать в журнал')
    }
  }

  async function postJson(url, body, method = 'POST') {
    const response = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: body == null ? undefined : JSON.stringify(body),
    })
    const data = await readJson(response)
    if (!response.ok) throw new Error(data.error || 'Ошибка запроса')
    return data
  }

  async function handleStartPatrol(event) {
    event.preventDefault()
    setDeskError('')
    try {
      await postJson('/api/gibdd/patrols', patrolForm)
      setPatrolForm({ vehicle: '', district: '', crew: '' })
      await postJson('/api/gibdd/status', { status: 'line' }, 'PUT')
      await loadDesk()
    } catch (err) {
      setDeskError(err.message)
    }
  }

  async function handleEndPatrol() {
    if (!ops?.myPatrol?.id) return
    setDeskError('')
    try {
      const report = await postJson(`/api/gibdd/patrols/${ops.myPatrol.id}/end`, {})
      setShiftReport(report)
      await loadDesk()
    } catch (err) {
      setDeskError(err.message)
    }
  }

  async function handleStatus(status) {
    setDeskError('')
    try {
      const current = ops?.statuses?.find((row) => Number(row.userId) === Number(user.id))?.status
      await postJson('/api/gibdd/status', { status: current === status ? 'off' : status }, 'PUT')
      await loadDesk()
    } catch (err) {
      setDeskError(err.message)
    }
  }

  async function handleBackup(event) {
    event.preventDefault()
    setDeskError('')
    try {
      await postJson('/api/gibdd/backup', backupForm)
      setBackupForm({ plate: '', location: '' })
      await loadDesk()
    } catch (err) {
      setDeskError(err.message)
    }
  }

  async function handleResolveBackup(id) {
    try {
      await postJson(`/api/gibdd/backup/${id}/resolve`, {})
      await loadDesk()
    } catch (err) {
      setDeskError(err.message)
    }
  }

  async function handleVehicleAction(event) {
    event.preventDefault()
    setDeskError('')
    try {
      await postJson('/api/gibdd/actions', actionForm)
      setActionForm({ plateNumber: '', kind: 'ban', reason: '' })
      await loadDesk()
    } catch (err) {
      setDeskError(err.message)
    }
  }

  async function handleClearAction(id) {
    try {
      await postJson(`/api/gibdd/actions/${id}/clear`, {})
      if (lookupResult) {
        await handleLookup({ preventDefault() {} })
      }
    } catch (err) {
      setDeskError(err.message)
    }
  }

  async function handleDriver(event) {
    event.preventDefault()
    setDeskError('')
    try {
      const response = await fetch(`/api/gibdd/driver?name=${encodeURIComponent(driverQuery.trim())}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await readJson(response)
      if (!response.ok) {
        setDeskError(data.error || 'Карточка не найдена')
        return
      }
      setDriverCard(data)
    } catch (err) {
      setDeskError(err.message)
    }
  }

  async function handlePinDuty(id) {
    try {
      await postJson(`/api/gibdd/duty-log/${id}/pin`, {})
      await loadDesk()
    } catch (err) {
      setDeskError(err.message)
    }
  }

  async function handlePinWanted(vehicle) {
    try {
      await postJson(`/api/gibdd/vehicles/${vehicle.id}/pin-wanted`, {})
      await loadVehicles()
      await loadDesk()
    } catch (err) {
      setDeskError(err.message)
    }
  }

  async function handlePaid(item, paid) {
    setApError('')
    try {
      await postJson(`/api/gibdd/resolutions/${item.id}/paid`, { paid })
      await loadApDocs()
      await loadDesk()
    } catch (err) {
      setApError(err.message)
    }
  }

  function handleMakeResolution(protocol) {
    setResolutionForm(fillResolutionFromProtocol(protocol, summary?.nextResolutionNumber || ''))
    setApKind('resolutions')
    setMainTab('ap')
  }

  async function handleSaveDraft(kind) {
    setApError('')
    try {
      await postJson('/api/gibdd/drafts', {
        kind,
        payload: kind === 'protocols' ? protocolForm : resolutionForm,
      }, 'PUT')
      await loadDesk()
    } catch (err) {
      setApError(err.message)
    }
  }

  function handleLoadDraft(kind) {
    const draft = ops?.drafts?.find((item) => item.kind === kind)
    if (!draft?.payload) return
    if (kind === 'protocols') setProtocolForm({ ...emptyProtocolForm, ...draft.payload })
    else setResolutionForm({ ...emptyResolutionForm, ...draft.payload })
  }

  async function handleClearDraft(kind) {
    try {
      await fetch(`/api/gibdd/drafts/${kind}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      })
      await loadDesk()
    } catch (err) {
      setApError(err.message)
    }
  }

  async function handleSaveProfile(event) {
    event.preventDefault()
    setCabinetError('')
    try {
      const saved = await postJson('/api/gibdd/cabinet/profile', cabinetForm, 'PUT')
      setCallsign(saved.callsign || '')
      await loadCabinet()
    } catch (err) {
      setCabinetError(err.message)
    }
  }

  async function handleAddReminder(event) {
    event.preventDefault()
    setCabinetError('')
    try {
      await postJson('/api/gibdd/cabinet/reminders', { body: reminderBody, dueAt: reminderDue })
      setReminderBody('')
      setReminderDue('')
      await loadCabinet()
    } catch (err) {
      setCabinetError(err.message)
    }
  }

  async function handleToggleReminder(id) {
    try {
      await postJson(`/api/gibdd/cabinet/reminders/${id}/done`, {})
      await loadCabinet()
    } catch (err) {
      setCabinetError(err.message)
    }
  }

  async function handleDeleteReminder(id) {
    try {
      await fetch(`/api/gibdd/cabinet/reminders/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      })
      await loadCabinet()
    } catch (err) {
      setCabinetError(err.message)
    }
  }

  async function handleChangePassword(event) {
    event.preventDefault()
    setCabinetError('')
    if (passwordForm.newPassword !== passwordForm.confirm) {
      setCabinetError('Новый пароль и подтверждение не совпадают')
      return
    }
    try {
      await postJson('/api/auth/password', {
        currentPassword: passwordForm.currentPassword,
        newPassword: passwordForm.newPassword,
      })
      setPasswordForm({ currentPassword: '', newPassword: '', confirm: '' })
      window.alert('Пароль изменён')
    } catch (err) {
      setCabinetError(err.message)
    }
  }

  function openMyProtocol(item) {
    setApSearch('')
    setPlateSearch('')
    setApKind('protocols')
    setOpenApDoc({ kind: 'protocols', id: item.id })
    setMainTab('ap')
  }

  function openMyResolution(item) {
    setApSearch('')
    setPlateSearch('')
    setApKind('resolutions')
    setOpenApDoc({ kind: 'resolutions', id: item.id })
    setMainTab('ap')
  }

  async function copyServiceCard() {
    const text = [
      cabinetForm.rank || 'инспектор ДПС',
      personLabel(user),
      cabinetForm.callsign ? `Позывной: ${cabinetForm.callsign}` : '',
      cabinetForm.badge ? `Жетон / нагрудный знак: ${cabinetForm.badge}` : '',
      cabinetForm.position,
      cabinetForm.unit,
      cabinetForm.phone ? `Телефон: ${cabinetForm.phone}` : '',
      cabinetForm.radio ? `Рация: ${cabinetForm.radio}` : '',
    ]
      .filter(Boolean)
      .join('\n')
    try {
      await navigator.clipboard.writeText(text)
      window.alert('Служебная карточка скопирована')
    } catch {
      window.alert(text)
    }
  }

  function applyKoap(hint, kind) {
    if (kind === 'protocols') {
      setProtocolForm((s) => ({
        ...s,
        article: hint.article,
        notes: hint.notes || hint.title,
      }))
      setApKind('protocols')
    } else {
      setResolutionForm((s) => ({
        ...s,
        article: hint.article,
        notes: hint.notes || hint.title,
        amount: hint.amount != null ? String(hint.amount) : s.amount,
        decision: hint.decision || 'штраф',
      }))
      setApKind('resolutions')
    }
    setMainTab('ap')
  }

  function takeNextProtocolNumber() {
    const number = summary?.nextProtocolNumber
    if (!number) return
    setProtocolForm((s) => ({ ...s, number, series: '35 АП' }))
    setApKind('protocols')
    setMainTab('ap')
  }

  function takeNextResolutionNumber() {
    const number = summary?.nextResolutionNumber
    if (!number) return
    setResolutionForm((s) => ({ ...s, number, uin: number }))
    setApKind('resolutions')
    setMainTab('ap')
  }

  async function handleCreateResolution(event) {
    event.preventDefault()
    setApError('')
    try {
      const response = await fetch('/api/gibdd/resolutions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(resolutionForm),
      })
      const data = await readJson(response)
      if (!response.ok) {
        setApError(data.error || 'Не удалось внести постановление')
        return
      }
      setResolutionForm(emptyResolutionForm)
      setOpenApDoc({ kind: 'resolutions', id: data.id })
      await handleClearDraft('resolutions')
      await loadApDocs()
      await loadDesk()
    } catch (err) {
      setApError(err.message || 'Не удалось внести постановление')
    }
  }

  async function handleDeleteResolution(item) {
    if (!window.confirm(`Удалить постановление № ${item.number}?`)) return
    setApError('')
    try {
      const response = await fetch(`/api/gibdd/resolutions/${item.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await readJson(response)
      if (!response.ok) {
        setApError(data.error || 'Не удалось удалить постановление')
        return
      }
      await loadApDocs()
      setOpenApDoc(null)
    } catch (err) {
      setApError(err.message || 'Не удалось удалить постановление')
    }
  }

  async function handleDeleteProtocol(item) {
    if (!window.confirm(`Удалить протокол № ${item.number}?`)) return
    setApError('')
    try {
      const response = await fetch(`/api/gibdd/protocols/${item.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await readJson(response)
      if (!response.ok) {
        setApError(data.error || 'Не удалось удалить протокол')
        return
      }
      await loadApDocs()
      setOpenApDoc(null)
    } catch (err) {
      setApError(err.message || 'Не удалось удалить протокол')
    }
  }

  async function handleSaveSignatures(kind, item, signatures) {
    setApError('')
    const response = await fetch(`/api/gibdd/${kind}/${item.id}/signatures`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(signatures),
    })
    const data = await readJson(response)
    if (!response.ok) {
      setApError(data.error || 'Не удалось сохранить подписи')
      throw new Error(data.error || 'Не удалось сохранить подписи')
    }
    await loadApDocs()
  }

  const openedProtocol =
    openApDoc?.kind === 'protocols' ? protocols.find((item) => item.id === openApDoc.id) : null
  const openedResolution =
    openApDoc?.kind === 'resolutions' ? resolutions.find((item) => item.id === openApDoc.id) : null

  if (!user) {
    const isLogin = authMode === 'login'
    return (
      <div className="auth-gate">
        <button type="button" className="auth-night" onClick={() => setNight((prev) => !prev)}>
          {night ? 'День' : 'Ночь'}
        </button>
        <img className="mvd-emblem" src="/mvd-emblem.png" alt="Эмблема МВД России" />
        <p className="auth-kicker">Министерство внутренних дел Российской Федерации</p>
        <h1>Госавтоинспекция</h1>
        <p className="auth-sub">Служебный портал ГИБДД · Moving Project</p>

        <article className="auth-card auth-card-solo">
          <h2>{isLogin ? 'Авторизация' : 'Регистрация'}</h2>
          <p className="muted">
            {isLogin
              ? 'Вход в портал ГИБДД'
              : 'Новая учётка получает доступ к новостям. Роль назначает начальник УГИБДД'}
          </p>
          {isLogin ? (
            <form className="auth-form" onSubmit={handleLogin}>
              <input
                type="text"
                placeholder="Игровой ник"
                value={loginForm.nickname}
                onChange={(e) => setLoginForm({ ...loginForm, nickname: e.target.value })}
                required
              />
              <div className="password-field">
                <input
                  type={showLoginPassword ? 'text' : 'password'}
                  placeholder="Пароль"
                  value={loginForm.password}
                  onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })}
                  required
                />
                <button
                  type="button"
                  className="toggle-password"
                  onClick={() => setShowLoginPassword((prev) => !prev)}
                >
                  {showLoginPassword ? 'Скрыть' : 'Показать'}
                </button>
              </div>
              <button type="submit" className="auth-submit">
                Войти
              </button>
            </form>
          ) : (
            <form className="auth-form" onSubmit={handleRegister}>
              <input
                type="text"
                placeholder="Игровой ник"
                value={registerForm.nickname}
                onChange={(e) => setRegisterForm({ ...registerForm, nickname: e.target.value })}
                required
              />
              <div className="password-field">
                <input
                  type={showRegisterPassword ? 'text' : 'password'}
                  placeholder="Пароль"
                  value={registerForm.password}
                  onChange={(e) => setRegisterForm({ ...registerForm, password: e.target.value })}
                  required
                />
                <button
                  type="button"
                  className="toggle-password"
                  onClick={() => setShowRegisterPassword((prev) => !prev)}
                >
                  {showRegisterPassword ? 'Скрыть' : 'Показать'}
                </button>
              </div>
              <input
                type={showRegisterPassword ? 'text' : 'password'}
                placeholder="Подтверждение пароля"
                value={registerForm.passwordConfirm}
                onChange={(e) =>
                  setRegisterForm({ ...registerForm, passwordConfirm: e.target.value })
                }
                required
              />
              <p className="muted">Регистрация открывает доступ к новостям портала. Роль назначает начальник УГИБДД.</p>
              <button type="submit" className="auth-submit">
                Создать аккаунт
              </button>
            </form>
          )}
          {authError && <p className="error">{authError}</p>}
          <button
            type="button"
            className="auth-switch-link"
            onClick={() => {
              setAuthError('')
              setAuthMode(isLogin ? 'register' : 'login')
            }}
          >
            {isLogin ? 'Нет учётки? Перейти к регистрации' : 'Уже есть учётка? Перейти ко входу'}
          </button>
        </article>
      </div>
    )
  }

  return (
    <div className={`page${alertFlash ? ' is-alerting' : ''}`}>
      {alertFlash ? <div className="alert-flash" /> : null}
      <header className="header portal-header">
        <div className="portal-header-main">
          <img className="portal-emblem" src="/mvd-emblem.png" alt="Эмблема МВД России" />
          <div>
            <p className="dept-kicker">МВД России</p>
            <h1>УГИБДД по Нижегородской области</h1>
            <p>Служебный портал ГИБДД · Moving Project</p>
          </div>
        </div>
        <div className="header-tools">
          {canEditGibdd ? (
            <input
              placeholder="Позывной / жетон"
              value={callsign}
              onChange={(e) => setCallsign(e.target.value)}
            />
          ) : null}
          <span className="muted">{ROLE_LABELS[user.role] || user.role}</span>
          <button type="button" className="danger-btn" onClick={logout}>
            Выйти из аккаунта
          </button>
          <button type="button" onClick={() => setNight((prev) => !prev)}>
            {night ? 'Дневной режим' : 'Ночной режим'}
          </button>
        </div>
      </header>

      <>
          <div className="auth-switch main-tabs">
            <button
              type="button"
              className={mainTab === 'news' ? 'active' : ''}
              onClick={() => setMainTab('news')}
            >
              Новости
            </button>
            {canEditGibdd ? (
              <>
            <button
              type="button"
              className={mainTab === 'desk' ? 'active' : ''}
              onClick={() => setMainTab('desk')}
            >
              Служебный стол
            </button>
            <button
              type="button"
              className={mainTab === 'gibdd' ? 'active' : ''}
              onClick={() => setMainTab('gibdd')}
            >
              Транспорт
            </button>
            <button
              type="button"
              className={mainTab === 'ap' ? 'active' : ''}
              onClick={() => setMainTab('ap')}
            >
              Материалы А/П
            </button>
            <button
              type="button"
              className={mainTab === 'chat' ? 'active' : ''}
              onClick={() => setMainTab('chat')}
            >
              Канал ДПС
            </button>
            <button
              type="button"
              className={mainTab === 'cabinet' ? 'active' : ''}
              onClick={() => setMainTab('cabinet')}
            >
              Личный кабинет
            </button>
            {canAccessAdmin ? (
              <button
                type="button"
                className={mainTab === 'admin' ? 'active' : ''}
                onClick={() => setMainTab('admin')}
              >
                Админ панель
              </button>
            ) : null}
              </>
            ) : null}
          </div>

          {mainTab === 'news' ? (
            <section className="chat-card">
              <div className="chat-head">
                <div>
                  <strong>{personLabel(user)}</strong>
                  <span>{ROLE_LABELS[user.role] || 'Пользователь'}</span>
                </div>
                <button type="button" onClick={logout}>
                  Выйти
                </button>
              </div>
              {newsError && <p className="error">{newsError}</p>}
              <div className="news-list">
                {news.length === 0 ? (
                  <p className="muted">Новостей пока нет</p>
                ) : (
                  news.map((item) => (
                    <article key={item.id} className="news-card">
                      <div className="message-meta">
                        <strong>{item.title}</strong>
                        <span>
                          {item.author} · {item.createdAt ? new Date(item.createdAt).toLocaleString('ru-RU') : ''}
                        </span>
                      </div>
                      {item.photo ? <img src={item.photo} alt="" className="news-photo" /> : null}
                      <p>{item.body}</p>
                    </article>
                  ))
                )}
              </div>
            </section>
          ) : mainTab === 'desk' ? (
            <section className="chat-card">
              <div className="chat-head">
                <div>
                  <strong>
                    {callsign ? `${callsign} · ` : ''}
                    {personLabel(user)}
                  </strong>
                  <span>Инспектор ДПС ГИБДД</span>
                  <p className="desk-clock">
                    {now.toLocaleString('ru-RU', {
                      weekday: 'long',
                      day: 'numeric',
                      month: 'long',
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </p>
                </div>
                <button type="button" onClick={logout}>
                  Выйти
                </button>
              </div>

              {deskError && <p className="error">{deskError}</p>}

              <div className="stat-grid">
                <div className="stat-card">
                  <b>{summary?.wanted ?? '—'}</b>
                  <span>в розыске</span>
                </div>
                <div className="stat-card">
                  <b>{summary?.vehicles ?? '—'}</b>
                  <span>ТС на учёте</span>
                </div>
                <div className="stat-card">
                  <b>{summary?.protocols ?? '—'}</b>
                  <span>протоколов</span>
                </div>
                <div className="stat-card">
                  <b>{summary?.resolutions ?? '—'}</b>
                  <span>постановлений</span>
                </div>
              </div>

              <form className="vehicle-toolbar ap-toolbar" onSubmit={handleLookup}>
                <input
                  ref={lookupRef}
                  placeholder="Проверка по госномеру · Ctrl+K или /"
                  value={lookupPlate}
                  onChange={(e) => setLookupPlate(e.target.value)}
                />
                <button type="submit">Проверить</button>
              </form>
              {lookupResult ? (
                <div className="desk-block" style={{ marginBottom: 12 }}>
                  <h3>Лента по {lookupResult.plate}</h3>
                  {lookupResult.vehicle ? (
                    <p>
                      {lookupResult.vehicle.plateNumber} · {lookupResult.vehicle.color}{' '}
                      {lookupResult.vehicle.model}
                      {lookupResult.vehicle.isWanted ? (
                        <span className="badge wanted"> В РОЗЫСКЕ</span>
                      ) : (
                        <span className="badge"> на учёте</span>
                      )}
                    </p>
                  ) : (
                    <p className="muted">ТС с таким номером в базе нет</p>
                  )}
                  {(lookupResult.feed || []).map((item, index) => (
                    <div key={`${item.type}-${index}`} className="wanted-row">
                      <span>{item.title}</span>
                      <span className="muted">{item.at ? new Date(item.at).toLocaleString('ru-RU') : ''}</span>
                    </div>
                  ))}
                  {(lookupResult.actions || [])
                    .filter((item) => !item.clearedAt)
                    .map((item) => (
                      <div key={item.id} className="wanted-row">
                        <span>
                          {item.kind === 'evac' ? 'Эвакуация' : 'Запрет эксплуатации'} · {item.reason}
                        </span>
                        <button type="button" onClick={() => handleClearAction(item.id)}>
                          Снять
                        </button>
                      </div>
                    ))}
                </div>
              ) : null}

              {ops?.backups?.length ? (
                <div className="backup-banner">
                  {ops.backups.map((item) => (
                    <p key={item.id}>
                      <strong>ПОДМОГА:</strong> {item.nickname} · {item.location}
                      {item.plateNumber ? ` · ${item.plateNumber}` : ''}
                      <button type="button" onClick={() => handleResolveBackup(item.id)}>
                        Закрыть
                      </button>
                    </p>
                  ))}
                </div>
              ) : null}

              <div className="status-bar">
                {STATUS_OPTIONS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={ops?.statuses?.find((row) => row.userId === user.id)?.status === item.id ? 'active' : ''}
                    onClick={() => handleStatus(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
                {ops?.statuses?.some((row) => Number(row.userId) === Number(user.id)) ? (
                  <button type="button" className="ghost-btn" onClick={() => handleStatus('off')}>
                    Уйти с линии
                  </button>
                ) : null}
              </div>
              <div className="line-board">
                <div className="line-board-head">
                  <h3>На линии</h3>
                  <span className="muted">
                    {lineRoster(ops).length
                      ? `${lineRoster(ops).length} ${lineRoster(ops).length === 1 ? 'экипаж' : 'на линии'}`
                      : 'никто не отметился'}
                  </span>
                </div>
                {lineRoster(ops).length === 0 ? (
                  <p className="muted">Отметьте статус или заступите в патруль — карточка появится здесь.</p>
                ) : (
                  <div className="line-cards">
                    {lineRoster(ops).map((row) => (
                      <article
                        key={row.userId}
                        className={`line-card${Number(row.userId) === Number(user.id) ? ' mine' : ''}${row.status === 'line' ? ' live' : ''}`}
                      >
                        <header>
                          <span className={`line-dot ${row.status}`} />
                          <div>
                            <strong>{row.nickname}</strong>
                            <span className="line-status">{statusLabel(row.status)}</span>
                          </div>
                        </header>
                        {row.patrol ? (
                          <dl>
                            <div>
                              <dt>Наряд</dt>
                              <dd>{row.patrol.vehicle}</dd>
                            </div>
                            <div>
                              <dt>Район / пост</dt>
                              <dd>{row.patrol.district}</dd>
                            </div>
                            <div>
                              <dt>Экипаж</dt>
                              <dd>{row.patrol.crew}</dd>
                            </div>
                          </dl>
                        ) : (
                          <p className="muted">Патруль не заступил</p>
                        )}
                      </article>
                    ))}
                  </div>
                )}
              </div>

              <div className="desk-grid">
                <div className="desk-block">
                  <h3>Патруль / экипаж</h3>
                  {ops?.myPatrol ? (
                    <>
                      <p>
                        {ops.myPatrol.vehicle} · {ops.myPatrol.district}
                      </p>
                      <p className="muted">Экипаж: {ops.myPatrol.crew}</p>
                      <button type="button" onClick={handleEndPatrol}>
                        Закончить смену и рапорт
                      </button>
                    </>
                  ) : (
                    <form className="auth-form" onSubmit={handleStartPatrol}>
                      <input
                        placeholder="Бортовой номер / машина ДПС"
                        value={patrolForm.vehicle}
                        onChange={(e) => setPatrolForm((s) => ({ ...s, vehicle: e.target.value }))}
                      />
                      <input
                        placeholder="Район / пост"
                        value={patrolForm.district}
                        onChange={(e) => setPatrolForm((s) => ({ ...s, district: e.target.value }))}
                      />
                      <input
                        placeholder="Экипаж (позывные)"
                        value={patrolForm.crew}
                        onChange={(e) => setPatrolForm((s) => ({ ...s, crew: e.target.value }))}
                      />
                      <button type="submit">Заступить</button>
                    </form>
                  )}
                  {shiftReport ? (
                    <p>
                      Рапорт: А/П {shiftReport.protocols}, постановлений {shiftReport.resolutions}, розыск{' '}
                      {shiftReport.wanted}, ограничений {shiftReport.actions}, ДТП {shiftReport.accidents}
                    </p>
                  ) : null}
                  {(ops?.patrols || []).map((item) => (
                    <div key={item.id} className="wanted-row">
                      <span>
                        {item.nickname}: {item.vehicle} / {item.district}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="desk-block">
                  <h3>Нужна подмога</h3>
                  <form className="auth-form" onSubmit={handleBackup}>
                    <input
                      placeholder="Место"
                      value={backupForm.location}
                      onChange={(e) => setBackupForm((s) => ({ ...s, location: e.target.value }))}
                    />
                    <input
                      placeholder="Госномер (если есть)"
                      value={backupForm.plate}
                      onChange={(e) => setBackupForm((s) => ({ ...s, plate: e.target.value }))}
                    />
                    <button type="submit" className="danger-btn">
                      Вызов
                    </button>
                  </form>
                </div>

                <div className="desk-block">
                  <h3>Карточка водителя</h3>
                  <form className="chat-form" onSubmit={handleDriver}>
                    <input
                      placeholder="ФИО / часть имени"
                      value={driverQuery}
                      onChange={(e) => setDriverQuery(e.target.value)}
                    />
                    <button type="submit">Открыть</button>
                  </form>
                  {driverCard ? (
                    <p>
                      Совпадений: {driverCard.hits}. Лишений: {driverCard.licenseRevoked}. Протоколов:{' '}
                      {driverCard.protocols.length}, постановлений: {driverCard.resolutions.length}
                    </p>
                  ) : null}
                </div>

                <div className="desk-block">
                  <h3>Запрет / эвакуация</h3>
                  <form className="auth-form" onSubmit={handleVehicleAction}>
                    <input
                      placeholder="Госномер"
                      value={actionForm.plateNumber}
                      onChange={(e) => setActionForm((s) => ({ ...s, plateNumber: e.target.value }))}
                    />
                    <select
                      value={actionForm.kind}
                      onChange={(e) => setActionForm((s) => ({ ...s, kind: e.target.value }))}
                    >
                      <option value="ban">Запрет эксплуатации</option>
                      <option value="evac">Эвакуация</option>
                    </select>
                    <input
                      placeholder="Основание"
                      value={actionForm.reason}
                      onChange={(e) => setActionForm((s) => ({ ...s, reason: e.target.value }))}
                    />
                    <button type="submit">Внести</button>
                  </form>
                </div>

                <div className="desk-block">
                  <h3>Закреплённые ориентировки</h3>
                  {!ops?.pinnedWanted?.length ? (
                    <p className="muted">Ничего не закреплено — закрепи из вкладки Транспорт</p>
                  ) : (
                    ops.pinnedWanted.map((item) => (
                      <div key={item.id} className="wanted-row">
                        <strong>{item.plateNumber}</strong>
                        <span>{item.wantedReason}</span>
                      </div>
                    ))
                  )}
                  <h3 style={{ marginTop: 12 }}>Штраф старше 60 дней</h3>
                  {!ops?.unpaid?.length ? (
                    <p className="muted">Просрочки нет</p>
                  ) : (
                    ops.unpaid.map((item) => (
                      <div key={item.id} className="wanted-row">
                        <span>
                          {item.number} · {item.offenderName} · {item.amount ?? '—'} ₽
                        </span>
                        <button type="button" onClick={() => handlePaid(item, true)}>
                          Оплачен
                        </button>
                      </div>
                    ))
                  )}
                </div>
                <div className="desk-block">
                  <h3>Ориентировки</h3>
                  {!summary?.wantedList?.length ? (
                    <p className="muted">Активного розыска нет</p>
                  ) : (
                    summary.wantedList.map((item) => (
                      <div key={item.id} className="wanted-row">
                        <strong>{item.plateNumber}</strong>
                        <span>
                          {item.model} · {item.wantedReason || 'розыск'}
                        </span>
                      </div>
                    ))
                  )}
                  <h3 style={{ marginTop: 16 }}>Последние протоколы</h3>
                  {!summary?.recentProtocols?.length ? (
                    <p className="muted">Ещё нет</p>
                  ) : (
                    summary.recentProtocols.map((item) => (
                      <div key={item.id} className="wanted-row">
                        <strong>{item.number}</strong>
                        <span>
                          {item.offenderName} · {item.article}
                        </span>
                      </div>
                    ))
                  )}
                  <button type="button" onClick={() => setMainTab('gibdd')} style={{ marginTop: 10 }}>
                    Открыть транспорт
                  </button>
                </div>

                <div className="desk-block">
                  <h3>Новые номера документов</h3>
                  <p className="muted">Следующий протокол: {summary?.nextProtocolNumber || '—'}</p>
                  <p className="muted">
                    Следующее постановление: {summary?.nextResolutionNumber || '—'}
                  </p>
                  <div className="header-tools" style={{ justifyContent: 'flex-start' }}>
                    <button type="button" onClick={takeNextProtocolNumber}>
                      Взять номер протокола
                    </button>
                    <button type="button" onClick={takeNextResolutionNumber}>
                      Взять номер постановления
                    </button>
                  </div>
                </div>

                <div className="desk-block">
                  <h3>Шпаргалка КоАП</h3>
                  <div className="koap-list">
                    {KOAP_HINTS.map((hint) => (
                      <div key={hint.article} className="koap-item">
                        <div>
                          <strong>{hint.article}</strong>
                          <small>{hint.title}</small>
                        </div>
                        <button type="button" onClick={() => applyKoap(hint, 'protocols')}>
                          В протокол
                        </button>
                        <button type="button" onClick={() => applyKoap(hint, 'resolutions')}>
                          В постановление
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="desk-block">
                  <h3>Рапорты смены</h3>
                  <p className="muted">
                    Служебные рапорты оформляются на бланке в разделе «Материалы А/П». При окончании
                    смены рапорт создаётся автоматически.
                  </p>
                  <button type="button" onClick={() => { setApKind('reports'); setMainTab('ap') }}>
                    Открыть рапорты
                  </button>
                  <div className="duty-list">
                    {dutyLog.length === 0 ? (
                      <p className="muted">Рапортов пока нет</p>
                    ) : (
                      dutyLog.map((item) => (
                        <article key={item.id} className="message">
                          <div className="message-meta">
                            <strong>{item.nickname}</strong>
                            <span>{item.number}</span>
                            <span>{reportStatusLabel(item.status)}</span>
                            <span>{new Date(item.createdAt).toLocaleString('ru-RU')}</span>
                          </div>
                          <p>
                            <b>{item.subject}</b> {item.body}
                          </p>
                        </article>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </section>
          ) : mainTab === 'gibdd' ? (
            <section className="chat-card">
              <div className="chat-head">
                <div>
                  <strong>
                    {callsign ? `${callsign} · ` : ''}
                    {personLabel(user)}
                  </strong>
                  <span>Инспектор ДПС ГИБДД</span>
                </div>
                <button type="button" onClick={logout}>
                  Выйти
                </button>
              </div>

              {canEditGibdd ? (
                <form className="vehicle-form" onSubmit={handleCreateVehicle}>
                  <input
                    required
                    placeholder="Госномер"
                    value={vehicleForm.plateNumber}
                    onChange={(e) =>
                      setVehicleForm((prev) => ({ ...prev, plateNumber: e.target.value }))
                    }
                  />
                  <input
                    required
                    placeholder="Цвет"
                    value={vehicleForm.color}
                    onChange={(e) => setVehicleForm((prev) => ({ ...prev, color: e.target.value }))}
                  />
                  <input
                    required
                    placeholder="Модель"
                    value={vehicleForm.model}
                    onChange={(e) => setVehicleForm((prev) => ({ ...prev, model: e.target.value }))}
                  />
                  <button type="submit">Внести ТС</button>
                </form>
              ) : (
                <p className="muted">Просмотр базы ГИБДД. Вносить ТС и розыск могут только сотрудники ГИБДД.</p>
              )}

              <div className="vehicle-toolbar">
                <input
                  placeholder="Поиск по номеру, модели, цвету"
                  value={vehicleSearch}
                  onChange={(e) => setVehicleSearch(e.target.value)}
                />
                <label className="wanted-filter">
                  <input
                    type="checkbox"
                    checked={wantedOnly}
                    onChange={(e) => setWantedOnly(e.target.checked)}
                  />
                  Только в розыске
                </label>
              </div>

              {vehicleError && <p className="error">{vehicleError}</p>}

              <div className="tableWrap">
                {vehicles.length === 0 ? (
                  <p className="muted">Транспорт пока не внесён</p>
                ) : (
                  <table className="vehicle-table">
                    <thead>
                      <tr>
                        <th>Номер</th>
                        <th>Цвет</th>
                        <th>Модель</th>
                        <th>Статус</th>
                        {canEditGibdd && <th />}
                      </tr>
                    </thead>
                    <tbody>
                      {vehicles.map((vehicle) => (
                        <tr key={vehicle.id} className={vehicle.isWanted ? 'is-wanted' : ''}>
                          <td>{vehicle.plateNumber}</td>
                          <td>{vehicle.color}</td>
                          <td>{vehicle.model}</td>
                          <td>
                            {vehicle.isWanted ? (
                              <span className="badge wanted">В розыске</span>
                            ) : (
                              <span className="badge">На учёте</span>
                            )}
                            {vehicle.isWanted && vehicle.wantedReason ? (
                              <div className="wanted-reason">{vehicle.wantedReason}</div>
                            ) : null}
                          </td>
                          {canEditGibdd && (
                            <td>
                                  {vehicle.isWanted ? (
                                <>
                                  <button type="button" onClick={() => handleClearWanted(vehicle)}>
                                    Снять розыск
                                  </button>
                                  <button type="button" onClick={() => handlePinWanted(vehicle)}>
                                    {vehicle.wantedPinned ? 'Открепить' : 'Закрепить'}
                                  </button>
                                  {canPurgeWanted ? (
                                    <button
                                      type="button"
                                      className="danger-btn"
                                      onClick={() => handlePurgeWanted(vehicle)}
                                    >
                                      Удалить из базы розыска
                                    </button>
                                  ) : null}
                                </>
                              ) : (
                                <button type="button" className="danger-btn" onClick={() => handleWanted(vehicle)}>
                                  В розыск
                                </button>
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </section>
          ) : mainTab === 'ap' ? (
            <section className="chat-card">
              <div className="chat-head">
                <div>
                  <strong>
                    {callsign ? `${callsign} · ` : ''}
                    {personLabel(user)}
                  </strong>
                  <span>Инспектор ДПС ГИБДД</span>
                </div>
                <button type="button" onClick={logout}>
                  Выйти
                </button>
              </div>

              <div className="auth-switch">
                <button
                  type="button"
                  className={apKind === 'protocols' ? 'active' : ''}
                  onClick={() => {
                    setApKind('protocols')
                    setOpenApDoc(null)
                  }}
                >
                  Протоколы об А/П
                </button>
                <button
                  type="button"
                  className={apKind === 'resolutions' ? 'active' : ''}
                  onClick={() => {
                    setApKind('resolutions')
                    setOpenApDoc(null)
                  }}
                >
                  Постановления об А/П
                </button>
                <button
                  type="button"
                  className={apKind === 'reports' ? 'active' : ''}
                  onClick={() => {
                    setApKind('reports')
                    setOpenApDoc(null)
                  }}
                >
                  Рапорты
                </button>
              </div>

              {!canEditGibdd && (
                <p className="muted">Просмотр материалов А/П. Вносить документы могут только сотрудники ГИБДД.</p>
              )}

              {canEditGibdd && apKind === 'protocols' && (
                <form className="ap-form blank-form" onSubmit={handleCreateProtocol}>
                  <p className="blank-section">Документ</p>
                  <button type="button" onClick={() => handleSaveDraft('protocols')}>
                    Сохранить черновик
                  </button>
                  <button type="button" onClick={() => handleLoadDraft('protocols')}>
                    Загрузить черновик
                  </button>
                  <input
                    placeholder="Серия (35 АП)"
                    value={protocolForm.series}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, series: e.target.value }))}
                  />
                  <input
                    required
                    placeholder="Номер протокола"
                    value={protocolForm.number}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, number: e.target.value }))}
                  />
                  <button type="button" onClick={takeNextProtocolNumber}>
                    Автономер {summary?.nextProtocolNumber || ''}
                  </button>
                  <input
                    type="date"
                    value={protocolForm.issuedAt}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, issuedAt: e.target.value }))}
                  />
                  <input
                    placeholder="Время составления (час, мин)"
                    value={protocolForm.composedTime}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, composedTime: e.target.value }))}
                  />
                  <input
                    className="full-field"
                    placeholder="Место составления"
                    value={protocolForm.composedPlace}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, composedPlace: e.target.value }))}
                  />

                  <p className="blank-section">Должностное лицо</p>
                  <input
                    placeholder="Должность"
                    value={protocolForm.officerTitle}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, officerTitle: e.target.value }))}
                  />
                  <input
                    placeholder="Звание"
                    value={protocolForm.officerRank}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, officerRank: e.target.value }))}
                  />
                  <input
                    className="full-field"
                    placeholder="Подразделение / орган"
                    value={protocolForm.officerUnit}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, officerUnit: e.target.value }))}
                  />

                  <p className="blank-section">Лицо, в отношении которого возбуждено дело</p>
                  <input
                    required
                    placeholder="Фамилия"
                    value={protocolForm.lastName}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, lastName: e.target.value }))}
                  />
                  <input
                    required
                    placeholder="Имя"
                    value={protocolForm.firstName}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, firstName: e.target.value }))}
                  />
                  <input
                    placeholder="Отчество"
                    value={protocolForm.patronymic}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, patronymic: e.target.value }))}
                  />
                  <input
                    placeholder="Дата рождения"
                    value={protocolForm.birthDate}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, birthDate: e.target.value }))}
                  />
                  <input
                    placeholder="Место рождения"
                    value={protocolForm.birthPlace}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, birthPlace: e.target.value }))}
                  />
                  <label className="wanted-filter">
                    <input
                      type="checkbox"
                      checked={protocolForm.speaksRussian}
                      onChange={(e) =>
                        setProtocolForm((s) => ({ ...s, speaksRussian: e.target.checked }))
                      }
                    />
                    Русским языком владеет
                  </label>
                  <input
                    className="full-field"
                    placeholder="Место жительства (регистрации)"
                    value={protocolForm.regAddress}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, regAddress: e.target.value }))}
                  />
                  <input
                    placeholder="Телефон"
                    value={protocolForm.phone}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, phone: e.target.value }))}
                  />
                  <input
                    className="full-field"
                    placeholder="Фактическое проживание"
                    value={protocolForm.factAddress}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, factAddress: e.target.value }))}
                  />
                  <input
                    placeholder="Телефон фактический"
                    value={protocolForm.factPhone}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, factPhone: e.target.value }))}
                  />
                  <input
                    placeholder="Место работы"
                    value={protocolForm.job}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, job: e.target.value }))}
                  />
                  <input
                    placeholder="Адрес работы"
                    value={protocolForm.jobAddress}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, jobAddress: e.target.value }))}
                  />
                  <input
                    placeholder="Телефон работы"
                    value={protocolForm.jobPhone}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, jobPhone: e.target.value }))}
                  />
                  <input
                    placeholder="Должность"
                    value={protocolForm.jobTitle}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, jobTitle: e.target.value }))}
                  />
                  <input
                    placeholder="Документ (ВУ / паспорт)"
                    value={protocolForm.idDocType}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, idDocType: e.target.value }))}
                  />
                  <input
                    placeholder="Серия и номер документа"
                    value={protocolForm.idDocNumber}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, idDocNumber: e.target.value }))}
                  />
                  <input
                    className="full-field"
                    placeholder="Кем и когда выдан"
                    value={protocolForm.idDocIssued}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, idDocIssued: e.target.value }))}
                  />

                  <p className="blank-section">Транспортное средство</p>
                  <input
                    placeholder="СТС серия и номер"
                    value={protocolForm.stsNumber}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, stsNumber: e.target.value }))}
                  />
                  <input
                    placeholder="СТС кем и когда выдано"
                    value={protocolForm.stsIssued}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, stsIssued: e.target.value }))}
                  />
                  <input
                    placeholder="Собственник"
                    value={protocolForm.ownerName}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, ownerName: e.target.value }))}
                  />
                  <input
                    placeholder="Адрес собственника"
                    value={protocolForm.ownerAddress}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, ownerAddress: e.target.value }))}
                  />
                  <input
                    placeholder="Марка, модель ТС"
                    value={protocolForm.vehicleModel}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, vehicleModel: e.target.value }))}
                  />
                  <input
                    placeholder="Госномер"
                    value={protocolForm.plateNumber}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, plateNumber: e.target.value }))}
                  />
                  <input
                    className="full-field"
                    placeholder="Зарегистрировано в"
                    value={protocolForm.vehicleRegPlace}
                    onChange={(e) =>
                      setProtocolForm((s) => ({ ...s, vehicleRegPlace: e.target.value }))
                    }
                  />

                  <p className="blank-section">Правонарушение</p>
                  <input
                    placeholder="Дата совершения"
                    value={protocolForm.offenseAt}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, offenseAt: e.target.value }))}
                  />
                  <input
                    placeholder="Время совершения"
                    value={protocolForm.offenseTime}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, offenseTime: e.target.value }))}
                  />
                  <input
                    className="full-field"
                    placeholder="Место совершения"
                    value={protocolForm.offensePlace}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, offensePlace: e.target.value }))}
                  />
                  <input
                    placeholder="Пункт ПДД РФ"
                    value={protocolForm.pddClause}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, pddClause: e.target.value }))}
                  />
                  <input
                    required
                    placeholder="Статья КоАП РФ"
                    value={protocolForm.article}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, article: e.target.value }))}
                  />
                  <input
                    placeholder="Часть статьи"
                    value={protocolForm.articlePart}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, articlePart: e.target.value }))}
                  />
                  <textarea
                    className="full-field"
                    rows="3"
                    placeholder="Существо правонарушения"
                    value={protocolForm.notes}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, notes: e.target.value }))}
                  />
                  <input
                    className="full-field"
                    placeholder="Специальные технические средства"
                    value={protocolForm.techDevice}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, techDevice: e.target.value }))}
                  />
                  <textarea
                    className="full-field"
                    rows="2"
                    placeholder="Свидетели, потерпевшие (ФИО, адрес, телефон)"
                    value={protocolForm.witnesses}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, witnesses: e.target.value }))}
                  />
                  <input
                    className="full-field"
                    placeholder="Приложения к протоколу"
                    value={protocolForm.attachments}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, attachments: e.target.value }))}
                  />
                  <input
                    placeholder="Место рассмотрения дела"
                    value={protocolForm.hearingPlace}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, hearingPlace: e.target.value }))}
                  />
                  <input
                    placeholder="Время рассмотрения"
                    value={protocolForm.hearingAt}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, hearingAt: e.target.value }))}
                  />
                  <textarea
                    className="full-field"
                    rows="3"
                    placeholder="Объяснения лица"
                    value={protocolForm.offenderExplanation}
                    onChange={(e) =>
                      setProtocolForm((s) => ({ ...s, offenderExplanation: e.target.value }))
                    }
                  />
                  <textarea
                    className="full-field"
                    rows="2"
                    placeholder="Замечания по содержанию протокола"
                    value={protocolForm.comments}
                    onChange={(e) => setProtocolForm((s) => ({ ...s, comments: e.target.value }))}
                  />
                  <label className="wanted-filter">
                    <input
                      type="checkbox"
                      checked={protocolForm.residencePetition}
                      onChange={(e) =>
                        setProtocolForm((s) => ({ ...s, residencePetition: e.target.checked }))
                      }
                    />
                    Ходатайство о рассмотрении по месту жительства
                  </label>
                  <label className="wanted-filter">
                    <input
                      type="checkbox"
                      checked={protocolForm.refusedToSign}
                      onChange={(e) =>
                        setProtocolForm((s) => ({ ...s, refusedToSign: e.target.checked }))
                      }
                    />
                    От подписи отказался
                  </label>

                  <p className="blank-section">Подписи</p>
                  <div className="sign-editor-grid sign-editor-grid-3 full-field">
                    <SignaturePad
                      label="Нарушитель"
                      value={protocolForm.offenderSignature}
                      onChange={(next) =>
                        setProtocolForm((s) => ({ ...s, offenderSignature: next }))
                      }
                    />
                    <SignaturePad
                      label="Должностное лицо"
                      value={protocolForm.officerSignature}
                      onChange={(next) =>
                        setProtocolForm((s) => ({ ...s, officerSignature: next }))
                      }
                    />
                    <SignaturePad
                      label="Копию получил"
                      value={protocolForm.copySignature}
                      onChange={(next) => setProtocolForm((s) => ({ ...s, copySignature: next }))}
                    />
                  </div>
                  <button type="submit">Внести протокол</button>
                </form>
              )}

              {canEditGibdd && apKind === 'resolutions' && (
                <form className="ap-form blank-form" onSubmit={handleCreateResolution}>
                  <p className="blank-section">Документ</p>
                  <button type="button" onClick={() => handleSaveDraft('resolutions')}>
                    Сохранить черновик
                  </button>
                  <button type="button" onClick={() => handleLoadDraft('resolutions')}>
                    Загрузить черновик
                  </button>
                  <input
                    required
                    placeholder="Номер постановления / УИН"
                    value={resolutionForm.number}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, number: e.target.value }))}
                  />
                  <button type="button" onClick={takeNextResolutionNumber}>
                    Автономер {summary?.nextResolutionNumber || ''}
                  </button>
                  <select
                    value={resolutionForm.protocolId}
                    onChange={(e) => {
                      const protocolId = e.target.value
                      const protocol = protocols.find((item) => String(item.id) === protocolId)
                      setResolutionForm((s) => ({
                        ...s,
                        protocolId,
                        offenderName: protocol?.offenderName || s.offenderName,
                        plateNumber: protocol?.plateNumber || s.plateNumber,
                        article: protocol?.article || s.article,
                        offensePlace:
                          protocol?.offensePlace || protocol?.location || s.offensePlace,
                        birthDate: protocol?.birthDate || s.birthDate,
                        birthPlace: protocol?.birthPlace || s.birthPlace,
                        regAddress: protocol?.regAddress || s.regAddress,
                        factAddress: protocol?.factAddress || s.factAddress,
                        phone: protocol?.phone || s.phone,
                        job: protocol?.job || s.job,
                        vehicleModel: protocol?.vehicleModel || s.vehicleModel,
                        pddClause: protocol?.pddClause || s.pddClause,
                        notes: protocol?.notes || s.notes,
                        officerTitle: protocol?.officerTitle || s.officerTitle,
                        officerRank: protocol?.officerRank || s.officerRank,
                      }))
                    }}
                  >
                    <option value="">Без протокола</option>
                    {protocols.map((item) => (
                      <option key={item.id} value={item.id}>
                        Протокол {item.number}
                      </option>
                    ))}
                  </select>
                  <input
                    type="date"
                    value={resolutionForm.issuedAt}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, issuedAt: e.target.value }))}
                  />
                  <input
                    placeholder="Место рассмотрения дела"
                    value={resolutionForm.hearingPlace}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, hearingPlace: e.target.value }))}
                  />

                  <p className="blank-section">Должностное лицо</p>
                  <input
                    placeholder="Должность"
                    value={resolutionForm.officerTitle}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, officerTitle: e.target.value }))}
                  />
                  <input
                    placeholder="Звание"
                    value={resolutionForm.officerRank}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, officerRank: e.target.value }))}
                  />
                  <input
                    className="full-field"
                    placeholder="Адрес органа ГИБДД"
                    value={resolutionForm.departmentAddress}
                    onChange={(e) =>
                      setResolutionForm((s) => ({ ...s, departmentAddress: e.target.value }))
                    }
                  />

                  <p className="blank-section">Лицо, в отношении которого возбуждено дело</p>
                  <input
                    required
                    placeholder="Фамилия имя отчество"
                    value={resolutionForm.offenderName}
                    onChange={(e) =>
                      setResolutionForm((s) => ({ ...s, offenderName: e.target.value }))
                    }
                  />
                  <input
                    placeholder="Дата рождения"
                    value={resolutionForm.birthDate}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, birthDate: e.target.value }))}
                  />
                  <input
                    placeholder="Место рождения"
                    value={resolutionForm.birthPlace}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, birthPlace: e.target.value }))}
                  />
                  <input
                    placeholder="Гражданство"
                    value={resolutionForm.citizenship}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, citizenship: e.target.value }))}
                  />
                  <label className="wanted-filter">
                    <input
                      type="checkbox"
                      checked={resolutionForm.speaksRussian}
                      onChange={(e) =>
                        setResolutionForm((s) => ({ ...s, speaksRussian: e.target.checked }))
                      }
                    />
                    Русским языком владеет
                  </label>
                  <input
                    placeholder="Документ (ВУ / паспорт)"
                    value={resolutionForm.idDocType}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, idDocType: e.target.value }))}
                  />
                  <input
                    placeholder="Серия и номер документа"
                    value={resolutionForm.idDocNumber}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, idDocNumber: e.target.value }))}
                  />
                  <input
                    placeholder="Кем и когда выдан"
                    value={resolutionForm.idDocIssued}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, idDocIssued: e.target.value }))}
                  />
                  <input
                    className="full-field"
                    placeholder="Адрес регистрации"
                    value={resolutionForm.regAddress}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, regAddress: e.target.value }))}
                  />
                  <input
                    className="full-field"
                    placeholder="Фактическое проживание"
                    value={resolutionForm.factAddress}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, factAddress: e.target.value }))}
                  />
                  <input
                    placeholder="Телефон"
                    value={resolutionForm.phone}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, phone: e.target.value }))}
                  />
                  <input
                    placeholder="Место работы / служба"
                    value={resolutionForm.job}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, job: e.target.value }))}
                  />

                  <p className="blank-section">Правонарушение и ТС</p>
                  <input
                    placeholder="Марка, модель ТС"
                    value={resolutionForm.vehicleModel}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, vehicleModel: e.target.value }))}
                  />
                  <input
                    placeholder="Госномер"
                    value={resolutionForm.plateNumber}
                    onChange={(e) =>
                      setResolutionForm((s) => ({ ...s, plateNumber: e.target.value }))
                    }
                  />
                  <input
                    placeholder="Дата и время совершения"
                    value={resolutionForm.offenseAt}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, offenseAt: e.target.value }))}
                  />
                  <input
                    placeholder="Место совершения"
                    value={resolutionForm.offensePlace}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, offensePlace: e.target.value }))}
                  />
                  <input
                    placeholder="Пункт ПДД РФ"
                    value={resolutionForm.pddClause}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, pddClause: e.target.value }))}
                  />
                  <input
                    required
                    placeholder="Статья КоАП РФ"
                    value={resolutionForm.article}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, article: e.target.value }))}
                  />
                  <textarea
                    className="full-field"
                    rows="3"
                    placeholder="Обстоятельства правонарушения"
                    value={resolutionForm.notes}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, notes: e.target.value }))}
                  />
                  <textarea
                    className="full-field"
                    rows="2"
                    placeholder="Повреждения / последствия"
                    value={resolutionForm.damages}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, damages: e.target.value }))}
                  />
                  <input
                    className="full-field"
                    placeholder="Страховой полис"
                    value={resolutionForm.insurance}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, insurance: e.target.value }))}
                  />

                  <p className="blank-section">Решение и оплата</p>
                  <select
                    value={resolutionForm.decision}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, decision: e.target.value }))}
                  >
                    <option value="штраф">Штраф</option>
                    <option value="предупреждение">Предупреждение</option>
                    <option value="лишение">Лишение права управления</option>
                  </select>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="Сумма штрафа цифрами"
                    value={resolutionForm.amount}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, amount: e.target.value }))}
                  />
                  <input
                    placeholder="Сумма прописью"
                    value={resolutionForm.amountWords}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, amountWords: e.target.value }))}
                  />
                  <input
                    placeholder="ИНН получателя"
                    value={resolutionForm.inn}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, inn: e.target.value }))}
                  />
                  <input
                    placeholder="КПП"
                    value={resolutionForm.kpp}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, kpp: e.target.value }))}
                  />
                  <input
                    placeholder="БИК"
                    value={resolutionForm.bik}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, bik: e.target.value }))}
                  />
                  <input
                    placeholder="Расчётный счёт"
                    value={resolutionForm.account}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, account: e.target.value }))}
                  />
                  <input
                    placeholder="КБК"
                    value={resolutionForm.kbk}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, kbk: e.target.value }))}
                  />
                  <input
                    placeholder="ОКТМО"
                    value={resolutionForm.oktmo}
                    onChange={(e) => setResolutionForm((s) => ({ ...s, oktmo: e.target.value }))}
                  />
                  <p className="blank-section">Подписи</p>
                  <div className="sign-editor-grid full-field">
                    <SignaturePad
                      label="Нарушитель"
                      value={resolutionForm.offenderSignature}
                      onChange={(next) =>
                        setResolutionForm((s) => ({ ...s, offenderSignature: next }))
                      }
                    />
                    <SignaturePad
                      label="Должностное лицо"
                      value={resolutionForm.officerSignature}
                      onChange={(next) =>
                        setResolutionForm((s) => ({ ...s, officerSignature: next }))
                      }
                    />
                  </div>
                  <button type="submit">Вынести постановление</button>
                </form>
              )}

              {canFillReports && apKind === 'reports' && (
                <form className="ap-form blank-form" onSubmit={handleCreateReport}>
                  <p className="blank-section">Служебный рапорт</p>
                  <input
                    placeholder="Номер (пусто — автономер)"
                    value={reportForm.number}
                    onChange={(e) => setReportForm((s) => ({ ...s, number: e.target.value }))}
                  />
                  <input
                    type="date"
                    value={reportForm.issuedAt}
                    onChange={(e) => setReportForm((s) => ({ ...s, issuedAt: e.target.value }))}
                  />
                  <input
                    className="full-field"
                    placeholder="Кому (адресат)"
                    value={reportForm.addressee}
                    onChange={(e) => setReportForm((s) => ({ ...s, addressee: e.target.value }))}
                  />
                  <input
                    className="full-field"
                    required
                    placeholder="Тема рапорта"
                    value={reportForm.subject}
                    onChange={(e) => setReportForm((s) => ({ ...s, subject: e.target.value }))}
                  />
                  <input
                    placeholder="Должность"
                    value={reportForm.officerTitle}
                    onChange={(e) => setReportForm((s) => ({ ...s, officerTitle: e.target.value }))}
                  />
                  <input
                    placeholder="Звание"
                    value={reportForm.officerRank}
                    onChange={(e) => setReportForm((s) => ({ ...s, officerRank: e.target.value }))}
                  />
                  <input
                    className="full-field"
                    placeholder="Подразделение"
                    value={reportForm.officerUnit}
                    onChange={(e) => setReportForm((s) => ({ ...s, officerUnit: e.target.value }))}
                  />
                  <input
                    placeholder="Место составления"
                    value={reportForm.city}
                    onChange={(e) => setReportForm((s) => ({ ...s, city: e.target.value }))}
                  />
                  <textarea
                    className="full-field"
                    rows="6"
                    required
                    placeholder="Текст: докладываю..."
                    value={reportForm.body}
                    onChange={(e) => setReportForm((s) => ({ ...s, body: e.target.value }))}
                  />
                  <input
                    className="full-field"
                    placeholder="Приложение"
                    value={reportForm.attachments}
                    onChange={(e) => setReportForm((s) => ({ ...s, attachments: e.target.value }))}
                  />
                  <div className="sign-editor-grid full-field">
                    <SignaturePad
                      label="Подпись докладчика"
                      value={reportForm.officerSignature}
                      onChange={(next) => setReportForm((s) => ({ ...s, officerSignature: next }))}
                    />
                  </div>
                  <p className="muted">
                    В бланке будет указан служебный ник (Ф.И.О.), а не логин.
                  </p>
                  <button type="submit">Подать рапорт</button>
                </form>
              )}

              {apKind === 'reports' && user?.role === 'inspector' ? (
                <p className="muted">
                  Заполнение рапорта инспектору недоступно. Бланк создаётся при окончании смены и
                  доступен для просмотра ниже.
                </p>
              ) : null}
              {apKind === 'reports' && user?.role === 'admin' ? (
                <p className="muted">
                  Просмотр служебных рапортов. Метки «одобрен» и «отказан» ставятся на бланке.
                </p>
              ) : null}

              <div className="vehicle-toolbar ap-toolbar">
                <input
                  placeholder="Поиск по номеру, нарушителю, статье"
                  value={apSearch}
                  onChange={(e) => setApSearch(e.target.value)}
                />
                <input
                  placeholder={
                    apKind === 'resolutions'
                      ? 'Поиск постановления по госномеру'
                      : 'Поиск протокола по госномеру'
                  }
                  value={plateSearch}
                  onChange={(e) => setPlateSearch(e.target.value)}
                />
              </div>

              {apError && <p className="error">{apError}</p>}

              <div className="tableWrap">
                {apKind === 'protocols' ? (
                  protocols.length === 0 ? (
                    <p className="muted">Протоколов пока нет</p>
                  ) : openedProtocol ? (
                    <div className="resolution-list">
                      <button type="button" className="ghost-btn" onClick={() => setOpenApDoc(null)}>
                        ← К списку протоколов
                      </button>
                      <ProtocolDocument
                        item={openedProtocol}
                        canDelete={canDeleteDocs}
                        canSign={canEditGibdd}
                        onDelete={handleDeleteProtocol}
                        onMakeResolution={handleMakeResolution}
                        onSaveSignatures={(doc, signatures) =>
                          handleSaveSignatures('protocols', doc, signatures)
                        }
                      />
                    </div>
                  ) : (
                    <table className="vehicle-table">
                      <thead>
                        <tr>
                          <th>Номер</th>
                          <th>Дата</th>
                          <th>Нарушитель</th>
                          <th>Госномер</th>
                          <th>Статья</th>
                          <th>Составил</th>
                        </tr>
                      </thead>
                      <tbody>
                        {protocols.map((item) => (
                          <tr
                            key={item.id}
                            className="doc-row"
                            onClick={() => setOpenApDoc({ kind: 'protocols', id: item.id })}
                          >
                            <td>{item.number}</td>
                            <td>{item.issuedAt ? formatDateRu(item.issuedAt) : '—'}</td>
                            <td>{item.offenderName}</td>
                            <td>{item.plateNumber || '—'}</td>
                            <td>{item.article}</td>
                            <td>{item.createdBy}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )
                ) : apKind === 'resolutions' ? (
                  resolutions.length === 0 ? (
                    <p className="muted">Постановлений пока нет</p>
                  ) : openedResolution ? (
                    <div className="resolution-list">
                      <button type="button" className="ghost-btn" onClick={() => setOpenApDoc(null)}>
                        ← К списку постановлений
                      </button>
                      <ResolutionDocument
                        item={openedResolution}
                        canDelete={canDeleteDocs}
                        canSign={canEditGibdd}
                        onDelete={handleDeleteResolution}
                        onPaid={handlePaid}
                        onSaveSignatures={(doc, signatures) =>
                          handleSaveSignatures('resolutions', doc, signatures)
                        }
                      />
                    </div>
                  ) : (
                    <table className="vehicle-table">
                      <thead>
                        <tr>
                          <th>Номер</th>
                          <th>Дата</th>
                          <th>Нарушитель</th>
                          <th>Госномер</th>
                          <th>Статья</th>
                          <th>Решение</th>
                          <th>Составил</th>
                        </tr>
                      </thead>
                      <tbody>
                        {resolutions.map((item) => (
                          <tr
                            key={item.id}
                            className="doc-row"
                            onClick={() => setOpenApDoc({ kind: 'resolutions', id: item.id })}
                          >
                            <td>{item.number}</td>
                            <td>{item.issuedAt ? formatDateRu(item.issuedAt) : '—'}</td>
                            <td>{item.offenderName}</td>
                            <td>{item.plateNumber || '—'}</td>
                            <td>{item.article}</td>
                            <td>{item.decision}</td>
                            <td>{item.createdBy}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )
                ) : reports.length === 0 ? (
                  <p className="muted">Рапортов пока нет</p>
                ) : (
                  <div className="resolution-list">
                    {reports.map((item) => (
                      <ReportDocument
                        key={item.id}
                        item={item}
                        canDelete={canDeleteDocs}
                        canSign={canEditGibdd}
                        canReview={canReviewReports}
                        onDelete={handleDeleteReport}
                        onStatus={handleReportStatus}
                        onSaveSignature={(doc, signatures) =>
                          handleSaveSignatures('reports', doc, signatures)
                        }
                      />
                    ))}
                  </div>
                )}
              </div>
            </section>
          ) : mainTab === 'admin' && canAccessAdmin ? (
            <section className="chat-card">
              <div className="chat-head">
                <div>
                  <strong>Админ панель</strong>
                  <span>{ROLE_LABELS[user.role]} · {personLabel(user)}</span>
                  <p className="desk-clock">
                    {now.toLocaleString('ru-RU', {
                      weekday: 'long',
                      day: 'numeric',
                      month: 'long',
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </p>
                </div>
              </div>
              {adminError && <p className="error">{adminError}</p>}
              <div className="auth-switch">
                <button
                  type="button"
                  className={adminKind === 'staff' ? 'active' : ''}
                  onClick={() => {
                    setAdminKind('staff')
                    setOpenApDoc(null)
                  }}
                >
                  Личный состав
                </button>
                <button
                  type="button"
                  className={adminKind === 'reports' ? 'active' : ''}
                  onClick={() => {
                    setAdminKind('reports')
                    setOpenApDoc(null)
                  }}
                >
                  Рапорты
                </button>
                {canPublishNews ? (
                  <button
                    type="button"
                    className={adminKind === 'news' ? 'active' : ''}
                    onClick={() => setAdminKind('news')}
                  >
                    Новости
                  </button>
                ) : null}
                {canAccessAdmin ? (
                  <button
                    type="button"
                    className={adminKind === 'documents' ? 'active' : ''}
                    onClick={() => {
                      setAdminKind('documents')
                      setOpenApDoc(null)
                    }}
                  >
                    Документы
                  </button>
                ) : null}
                {canPurgeWanted ? (
                  <button
                    type="button"
                    className={adminKind === 'wanted' ? 'active' : ''}
                    onClick={() => setAdminKind('wanted')}
                  >
                    База розыска
                  </button>
                ) : null}
              </div>

              {adminKind === 'staff' ? (
                <div className="desk-grid">
                  <div className="desk-block">
                    <h3>Сотрудник</h3>
                    <select value={officerEditId} onChange={(e) => selectOfficer(e.target.value)}>
                      <option value="">Выберите сотрудника</option>
                      {officers.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.officialName || item.nickname} · {ROLE_LABELS[item.role] || item.role} · {item.nickname}
                        </option>
                      ))}
                    </select>
                    {!officerEditId ? (
                      <p className="muted">Выберите сотрудника, чтобы назначить ник, роль и карточку.</p>
                    ) : null}
                  </div>
                  <div className="desk-block">
                    <h3>Служебный ник (Ф.И.О.)</h3>
                    <form className="auth-form" onSubmit={handleSaveOfficerNick}>
                      <input
                        placeholder="Фамилия"
                        value={nickForm.lastName}
                        onChange={(e) => setNickForm((s) => ({ ...s, lastName: e.target.value }))}
                        required
                      />
                      <input
                        placeholder="Имя"
                        value={nickForm.firstName}
                        onChange={(e) => setNickForm((s) => ({ ...s, firstName: e.target.value }))}
                        required
                      />
                      <input
                        placeholder="Отчество"
                        value={nickForm.patronymic}
                        onChange={(e) => setNickForm((s) => ({ ...s, patronymic: e.target.value }))}
                      />
                      <button type="submit" disabled={!officerEditId}>
                        Назначить ник
                      </button>
                    </form>
                    <p className="muted">Этот ник автоматически ставится в протокол и постановление.</p>
                  </div>
                  {canManageRoles ? (
                    <div className="desk-block">
                      <h3>Роль</h3>
                      <form className="auth-form" onSubmit={handleSaveOfficerRole}>
                        <select value={officerRole} onChange={(e) => setOfficerRole(e.target.value)}>
                          {Object.entries(ROLE_LABELS).map(([id, label]) => (
                            <option key={id} value={id}>
                              {label}
                            </option>
                          ))}
                        </select>
                        <button type="submit" disabled={!officerEditId}>
                          Сохранить роль
                        </button>
                      </form>
                    </div>
                  ) : null}
                  <div className="desk-block">
                    <h3>Карточка инспектора</h3>
                    <form className="auth-form" onSubmit={handleSaveOfficerCard}>
                      <input
                        placeholder="Позывной"
                        value={staffForm.callsign}
                        onChange={(e) => setStaffForm((s) => ({ ...s, callsign: e.target.value }))}
                      />
                      <select
                        value={staffForm.rank}
                        onChange={(e) => setStaffForm((s) => ({ ...s, rank: e.target.value }))}
                      >
                        {RANK_OPTIONS.map((rank) => (
                          <option key={rank} value={rank}>
                            {rank}
                          </option>
                        ))}
                      </select>
                      <input
                        placeholder="Должность"
                        value={staffForm.position}
                        onChange={(e) => setStaffForm((s) => ({ ...s, position: e.target.value }))}
                      />
                      <input
                        placeholder="Жетон / нагрудный знак"
                        value={staffForm.badge}
                        onChange={(e) => setStaffForm((s) => ({ ...s, badge: e.target.value }))}
                      />
                      <input
                        placeholder="Служебный телефон"
                        value={staffForm.phone}
                        onChange={(e) => setStaffForm((s) => ({ ...s, phone: e.target.value }))}
                      />
                      <input
                        placeholder="Канал рации"
                        value={staffForm.radio}
                        onChange={(e) => setStaffForm((s) => ({ ...s, radio: e.target.value }))}
                      />
                      <input
                        placeholder="Подразделение"
                        value={staffForm.unit}
                        onChange={(e) => setStaffForm((s) => ({ ...s, unit: e.target.value }))}
                      />
                      <textarea
                        rows="3"
                        placeholder="Служебные заметки"
                        value={staffForm.notes}
                        onChange={(e) => setStaffForm((s) => ({ ...s, notes: e.target.value }))}
                      />
                      <button type="submit" disabled={!officerEditId}>
                        Сохранить карточку
                      </button>
                    </form>
                  </div>
                </div>
              ) : null}

              {adminKind === 'reports' ? (
                <div className="tableWrap">
                  {reports.length === 0 ? (
                    <p className="muted">Рапортов пока нет</p>
                  ) : (
                    <div className="resolution-list">
                      {reports.map((item) => (
                        <ReportDocument
                          key={item.id}
                          item={item}
                          canDelete={canDeleteDocs}
                          canSign={false}
                          canReview={canReviewReports}
                          onDelete={handleDeleteReport}
                          onStatus={handleReportStatus}
                        />
                      ))}
                    </div>
                  )}
                </div>
              ) : null}

              {adminKind === 'news' && canPublishNews ? (
                <>
                  <form className="ap-form blank-form" onSubmit={handlePublishNews}>
                    <p className="blank-section">Публикация новости</p>
                    <input
                      required
                      placeholder="Заголовок"
                      value={newsForm.title}
                      onChange={(e) => setNewsForm((s) => ({ ...s, title: e.target.value }))}
                    />
                    <textarea
                      className="full-field"
                      rows="4"
                      required
                      placeholder="Текст новости"
                      value={newsForm.body}
                      onChange={(e) => setNewsForm((s) => ({ ...s, body: e.target.value }))}
                    />
                    <input type="file" accept="image/png,image/jpeg" onChange={handleNewsPhoto} />
                    {newsForm.photo ? <img src={newsForm.photo} alt="" className="news-preview" /> : null}
                    <button type="submit">Опубликовать</button>
                  </form>
                  <div className="news-list">
                    {news.length === 0 ? (
                      <p className="muted">Новостей пока нет</p>
                    ) : (
                      news.map((item) => (
                        <article key={item.id} className="news-card">
                          <div className="message-meta">
                            <strong>{item.title}</strong>
                            <span>
                              {item.author} ·{' '}
                              {item.createdAt ? new Date(item.createdAt).toLocaleString('ru-RU') : ''}
                            </span>
                          </div>
                          {item.photo ? <img src={item.photo} alt="" className="news-photo" /> : null}
                          <p>{item.body}</p>
                          <button type="button" className="danger-btn" onClick={() => handleDeleteNews(item.id)}>
                            Удалить
                          </button>
                        </article>
                      ))
                    )}
                  </div>
                </>
              ) : null}

              {adminKind === 'documents' ? (
                openedProtocol ? (
                  <div className="resolution-list">
                    <button type="button" className="ghost-btn" onClick={() => setOpenApDoc(null)}>
                      ← К списку документов
                    </button>
                    <ProtocolDocument
                      item={openedProtocol}
                      canDelete={canDeleteDocs}
                      canSign={canEditGibdd}
                      onDelete={handleDeleteProtocol}
                      onMakeResolution={handleMakeResolution}
                      onSaveSignatures={(doc, signatures) =>
                        handleSaveSignatures('protocols', doc, signatures)
                      }
                    />
                  </div>
                ) : openedResolution ? (
                  <div className="resolution-list">
                    <button type="button" className="ghost-btn" onClick={() => setOpenApDoc(null)}>
                      ← К списку документов
                    </button>
                    <ResolutionDocument
                      item={openedResolution}
                      canDelete={canDeleteDocs}
                      canSign={canEditGibdd}
                      onDelete={handleDeleteResolution}
                      onPaid={handlePaid}
                      onSaveSignatures={(doc, signatures) =>
                        handleSaveSignatures('resolutions', doc, signatures)
                      }
                    />
                  </div>
                ) : (
                <div className="desk-grid">
                  <div className="desk-block">
                    <h3>Протоколы</h3>
                    <p className="muted">Нажмите на запись, чтобы открыть бланк</p>
                    {protocols.length === 0 ? (
                      <p className="muted">Протоколов нет</p>
                    ) : (
                      <table className="vehicle-table">
                        <thead>
                          <tr>
                            <th>Номер</th>
                            <th>Нарушитель</th>
                            <th>Статья</th>
                            {canDeleteDocs ? <th /> : null}
                          </tr>
                        </thead>
                        <tbody>
                          {protocols.map((item) => (
                            <tr
                              key={item.id}
                              className="doc-row"
                              onClick={() => setOpenApDoc({ kind: 'protocols', id: item.id })}
                            >
                              <td>{item.number}</td>
                              <td>{item.offenderName}</td>
                              <td>{item.article}</td>
                              {canDeleteDocs ? (
                                <td>
                                  <button
                                    type="button"
                                    className="danger-btn"
                                    onClick={(event) => {
                                      event.stopPropagation()
                                      handleDeleteProtocol(item)
                                    }}
                                  >
                                    Удалить
                                  </button>
                                </td>
                              ) : null}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                  <div className="desk-block">
                    <h3>Постановления</h3>
                    <p className="muted">Нажмите на запись, чтобы открыть бланк</p>
                    {resolutions.length === 0 ? (
                      <p className="muted">Постановлений нет</p>
                    ) : (
                      <table className="vehicle-table">
                        <thead>
                          <tr>
                            <th>Номер</th>
                            <th>Нарушитель</th>
                            <th>Статья</th>
                            {canDeleteDocs ? <th /> : null}
                          </tr>
                        </thead>
                        <tbody>
                          {resolutions.map((item) => (
                            <tr
                              key={item.id}
                              className="doc-row"
                              onClick={() => setOpenApDoc({ kind: 'resolutions', id: item.id })}
                            >
                              <td>{item.number}</td>
                              <td>{item.offenderName}</td>
                              <td>{item.article}</td>
                              {canDeleteDocs ? (
                                <td>
                                  <button
                                    type="button"
                                    className="danger-btn"
                                    onClick={(event) => {
                                      event.stopPropagation()
                                      handleDeleteResolution(item)
                                    }}
                                  >
                                    Удалить
                                  </button>
                                </td>
                              ) : null}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>
                )
              ) : null}

              {adminKind === 'wanted' && canPurgeWanted ? (
                <div className="tableWrap">
                  {adminWanted.length === 0 ? (
                    <p className="muted">В розыске никого нет</p>
                  ) : (
                    <table className="vehicle-table">
                      <thead>
                        <tr>
                          <th>Номер</th>
                          <th>Цвет</th>
                          <th>Модель</th>
                          <th>Основание</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {adminWanted.map((vehicle) => (
                          <tr key={vehicle.id} className="is-wanted">
                            <td>{vehicle.plateNumber}</td>
                            <td>{vehicle.color}</td>
                            <td>{vehicle.model}</td>
                            <td>{vehicle.wantedReason}</td>
                            <td>
                              <button
                                type="button"
                                className="danger-btn"
                                onClick={() => handlePurgeWanted(vehicle)}
                              >
                                Удалить из базы розыска
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              ) : null}
            </section>
          ) : mainTab === 'cabinet' ? (
            <section className="chat-card">
              <div className="chat-head">
                <div>
                  <strong>
                    {cabinetForm.rank || 'Инспектор ДПС'} · {personLabel(user)}
                  </strong>
                  <span>{cabinetForm.unit}</span>
                  <p className="desk-clock">
                    {now.toLocaleString('ru-RU', {
                      weekday: 'long',
                      day: 'numeric',
                      month: 'long',
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </p>
                </div>
                <button type="button" onClick={copyServiceCard}>
                  Копировать карточку
                </button>
              </div>

              {cabinetError && <p className="error">{cabinetError}</p>}

              <div className="stat-grid">
                <div className="stat-card">
                  <b>{cabinet?.stats?.protocols ?? '—'}</b>
                  <span>моих протоколов</span>
                </div>
                <div className="stat-card">
                  <b>{cabinet?.stats?.resolutions ?? '—'}</b>
                  <span>моих постановлений</span>
                </div>
                <div className="stat-card">
                  <b>{cabinet?.stats?.wanted ?? '—'}</b>
                  <span>розысков</span>
                </div>
                <div className="stat-card">
                  <b>{cabinet?.stats?.unpaid ?? '—'}</b>
                  <span>моих просроченных штрафов</span>
                </div>
              </div>

              <div className="desk-grid">
                <div className="desk-block">
                  <h3>Служебная карточка</h3>
                  <p className="muted">
                    Изменение карточки и служебного ника выполняется в админ панели.
                  </p>
                  <form className="auth-form" onSubmit={(event) => event.preventDefault()}>
                    <input placeholder="Позывной" value={cabinetForm.callsign} readOnly />
                    <input placeholder="Звание" value={cabinetForm.rank} readOnly />
                    <input placeholder="Должность" value={cabinetForm.position} readOnly />
                    <input placeholder="Жетон / нагрудный знак" value={cabinetForm.badge} readOnly />
                    <input placeholder="Служебный телефон" value={cabinetForm.phone} readOnly />
                    <input placeholder="Канал рации" value={cabinetForm.radio} readOnly />
                    <input placeholder="Подразделение" value={cabinetForm.unit} readOnly />
                    <textarea rows="3" placeholder="Личные служебные заметки" value={cabinetForm.notes} readOnly />
                  </form>
                </div>

                <div className="desk-block">
                  <h3>Напоминания и задачи</h3>
                  <form className="auth-form" onSubmit={handleAddReminder}>
                    <input
                      placeholder="Проверить ориентировку, суд, рапорт..."
                      value={reminderBody}
                      onChange={(e) => setReminderBody(e.target.value)}
                    />
                    <input
                      type="datetime-local"
                      value={reminderDue}
                      onChange={(e) => setReminderDue(e.target.value)}
                    />
                    <button type="submit">Добавить</button>
                  </form>
                  <div className="header-tools" style={{ justifyContent: 'flex-start', marginTop: 8 }}>
                    {[
                      'Сверить ориентировки перед сменой',
                      'Сдать рапорт командиру',
                      'Проверить просроченные штрафы',
                    ].map((text) => (
                      <button
                        key={text}
                        type="button"
                        onClick={() => setReminderBody(text)}
                      >
                        {text}
                      </button>
                    ))}
                  </div>
                  <div className="duty-list">
                    {(cabinet?.reminders || []).length === 0 ? (
                      <p className="muted">Напоминаний нет</p>
                    ) : (
                      cabinet.reminders.map((item) => (
                        <article key={item.id} className="message">
                          <div className="message-meta">
                            <strong className={item.done ? 'muted' : ''}>{item.body}</strong>
                            <span>
                              {item.dueAt ? new Date(item.dueAt).toLocaleString('ru-RU') : 'без срока'}
                            </span>
                          </div>
                          <button type="button" onClick={() => handleToggleReminder(item.id)}>
                            {item.done ? 'Вернуть' : 'Выполнено'}
                          </button>
                          <button type="button" className="danger-btn" onClick={() => handleDeleteReminder(item.id)}>
                            Удалить
                          </button>
                        </article>
                      ))
                    )}
                  </div>
                </div>

                <div className="desk-block">
                  <h3>Мои протоколы</h3>
                  {(cabinet?.myProtocols || []).length === 0 ? (
                    <p className="muted">Вы ещё не составляли протоколы</p>
                  ) : (
                    cabinet.myProtocols.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="koap-item"
                        onClick={() => openMyProtocol(item)}
                      >
                        <span>
                          {item.number} · {item.offenderName}
                          <small>{item.article}</small>
                        </span>
                      </button>
                    ))
                  )}
                </div>

                <div className="desk-block">
                  <h3>Мои постановления</h3>
                  {(cabinet?.myResolutions || []).length === 0 ? (
                    <p className="muted">Постановлений пока нет</p>
                  ) : (
                    cabinet.myResolutions.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="koap-item"
                        onClick={() => openMyResolution(item)}
                      >
                        <span>
                          {item.number} · {item.offenderName}
                          <small>
                            {item.article}
                            {item.paid ? ' · оплачено' : ''}
                          </small>
                        </span>
                      </button>
                    ))
                  )}
                </div>

                <div className="desk-block">
                  <h3>История патрулей</h3>
                  <p className="muted">Всего смен: {cabinet?.stats?.patrols ?? 0}</p>
                  {(cabinet?.myPatrols || []).length === 0 ? (
                    <p className="muted">Смен ещё не было</p>
                  ) : (
                    cabinet.myPatrols.map((item) => (
                      <div key={item.id} className="wanted-row">
                        <span>
                          {item.vehicle} · {item.district}
                        </span>
                        <span className="muted">
                          {item.endedAt ? 'закрыта' : 'активна'}
                        </span>
                      </div>
                    ))
                  )}
                </div>

                <div className="desk-block">
                  <h3>Личный состав</h3>
                  {(cabinet?.colleagues || []).map((item) => (
                    <div key={item.id || item.nickname} className="wanted-row">
                      <span>
                        {item.callsign ? `${item.callsign} · ` : ''}
                        {item.officialName || item.nickname}
                      </span>
                      <span className="muted">
                        {item.rank}
                        {item.status ? ` · ${statusLabel(item.status)}` : ''}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="desk-block">
                  <h3>Смена пароля</h3>
                  <form className="auth-form" onSubmit={handleChangePassword}>
                    <input
                      type="password"
                      placeholder="Текущий пароль"
                      value={passwordForm.currentPassword}
                      onChange={(e) =>
                        setPasswordForm((s) => ({ ...s, currentPassword: e.target.value }))
                      }
                      required
                    />
                    <input
                      type="password"
                      placeholder="Новый пароль"
                      value={passwordForm.newPassword}
                      onChange={(e) =>
                        setPasswordForm((s) => ({ ...s, newPassword: e.target.value }))
                      }
                      required
                    />
                    <input
                      type="password"
                      placeholder="Повторите новый пароль"
                      value={passwordForm.confirm}
                      onChange={(e) => setPasswordForm((s) => ({ ...s, confirm: e.target.value }))}
                      required
                    />
                    <button type="submit">Сменить пароль</button>
                  </form>
                </div>
              </div>
            </section>
          ) : (
            <section className="chat-card">
          <div className="chat-head">
            <div>
              <strong>
                {callsign ? `${callsign} · ` : ''}
                {personLabel(user)}
              </strong>
              <span>Канал ДПС · {socketReady ? 'Онлайн' : 'Подключение...'}</span>
            </div>
            <button type="button" onClick={logout}>
              Выйти
            </button>
          </div>

          {canManageChannels ? (
            <form className="channel-admin" onSubmit={handleCreateChannel}>
              <input
                placeholder="Название канала"
                value={channelDraft.name}
                onChange={(e) => setChannelDraft((s) => ({ ...s, name: e.target.value }))}
                required
              />
              <select
                value={channelDraft.kind}
                onChange={(e) => setChannelDraft((s) => ({ ...s, kind: e.target.value, radioMode: false }))}
              >
                <option value="text">Текстовый</option>
                <option value="voice">Голосовой</option>
              </select>
              {channelDraft.kind === 'voice' ? (
                <label className="check-inline">
                  <input
                    type="checkbox"
                    checked={channelDraft.radioMode}
                    onChange={(e) => setChannelDraft((s) => ({ ...s, radioMode: e.target.checked }))}
                  />
                  Режим рации
                </label>
              ) : null}
              <button type="submit">Создать канал</button>
              {activeVoiceChannel ? (
                <button type="button" onClick={() => handleToggleRadioMode(activeVoiceChannel)}>
                  {activeVoiceChannel.radioMode ? 'Снять режим рации' : 'Включить режим рации'}
                </button>
              ) : null}
              {activeVoiceChannel ? (
                <button type="button" className="danger-btn" onClick={() => handleDeleteChannel(activeVoiceChannel)}>
                  Удалить голосовой
                </button>
              ) : null}
              {activeTextChannel ? (
                <button type="button" className="danger-btn" onClick={() => handleDeleteChannel(activeTextChannel)}>
                  Удалить текстовый
                </button>
              ) : null}
            </form>
          ) : null}

          <div className={`dps-layout${textChannelsCollapsed ? ' text-collapsed' : ''}`}>
          <div className="voice-panel">
            <div className="voice-panel-head">
              <div className="voice-title-row">
                <div>
                  <strong>{activeVoiceChannel?.name || 'Голосовой канал'}</strong>
                  <span className="muted">
                    {activeVoiceChannel?.radioMode ? 'режим рации' : 'открытый эфир'}
                    {' · '}
                    {inVoice ? 'вы в эфире' : 'не подключены'}
                    {voicePeers.length ? ` · в канале: ${voicePeers.length}` : ''}
                  </span>
                </div>
                {radioModeOn ? (
                  <div className="voice-gear-wrap">
                    <button
                      type="button"
                      className="voice-gear"
                      title="Настройки рации"
                      aria-label="Настройки рации"
                      onClick={() => setPttMenuOpen((open) => !open)}
                    >
                      ⚙
                    </button>
                    {pttMenuOpen ? (
                      <div className="ptt-menu">
                        <p className="ptt-menu-title">Клавиша рации</p>
                        <p className="muted">Только для вас. Удерживайте, чтобы говорить.</p>
                        <p>
                          Сейчас: <strong>{pttKeyLabel(myPttKey)}</strong>
                        </p>
                        <p className="muted">
                          {pttHelperReady
                            ? 'Фон: клавиша работает, даже если браузер свёрнут или вы в игре.'
                            : 'Фон: запустите «фоновая-рация.bat» на этом компьютере (или npm run ptt), не закрывайте чёрное окно.'}
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setCapturingPtt(true)
                            setPttMenuOpen(true)
                          }}
                        >
                          {capturingPtt ? 'Нажмите клавишу…' : 'Назначить клавишу'}
                        </button>
                        <button
                          type="button"
                          disabled={!myPttKey}
                          onClick={() => {
                            handleAssignPttKey('')
                            setPttMenuOpen(false)
                          }}
                        >
                          Сбросить
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
              <div className="voice-actions">
                {inVoice ? (
                  <>
                    {radioModeOn ? (
                      <button
                        type="button"
                        className={`ptt-btn${pttHeld ? ' live' : ''}`}
                        onMouseDown={startPtt}
                        onMouseUp={stopPtt}
                        onMouseLeave={stopPtt}
                        onTouchStart={(event) => {
                          event.preventDefault()
                          startPtt()
                        }}
                        onTouchEnd={(event) => {
                          event.preventDefault()
                          stopPtt()
                        }}
                      >
                        {pttHeld ? 'ГОВОРИТЕ' : 'Говорить'}
                      </button>
                    ) : (
                      <button type="button" onClick={toggleVoiceMute}>
                        {voiceMuted ? 'Включить микрофон' : 'Выключить микрофон'}
                      </button>
                    )}
                    <button type="button" className="danger-btn" onClick={leaveVoice}>
                      Отключиться
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => joinVoice(selectedVoiceChannelId)}
                    disabled={!socketReady || voiceBusy || !selectedVoiceChannelId}
                  >
                    {voiceBusy ? 'Подключение...' : 'Подключиться к эфиру'}
                  </button>
                )}
              </div>
            </div>
            {radioModeOn ? (
              <p className="muted">
                Рация: удерживайте «Говорить»
                {myPttKey
                  ? ` или клавишу ${pttKeyLabel(myPttKey)}${pttHelperReady ? ' — в том числе из игры' : ''}`
                  : '. Клавишу можно назначить в шестерёнке'}
                .
              </p>
            ) : null}
            <div className="channel-list">
              {voiceChannels.map((channel) => (
                <button
                  key={channel.id}
                  type="button"
                  className={selectedVoiceChannelId === channel.id ? 'active' : ''}
                  onClick={() => {
                    setSelectedVoiceChannelId(channel.id)
                    if (inVoice) joinVoice(channel.id)
                  }}
                >
                  {channel.name}
                  {channel.radioMode ? ' · рация' : ''}
                  {voiceRoster[channel.id]?.length ? ` · ${voiceRoster[channel.id].length}` : ''}
                </button>
              ))}
            </div>
            {voiceError ? <p className="error">{voiceError}</p> : null}
            <div className="voice-peers">
              {inVoice ? (
                <span className={`voice-peer live${speakingIds.has('local') && !voiceMuted ? ' speaking' : ''}${voiceMuted ? ' muted' : ''}`}>
                  <i className="voice-dot" />
                  <span className="voice-peer-name">{personLabel(user)} (вы)</span>
                  {voiceMuted ? <span className="voice-tag">микрофон выкл</span> : null}
                  {speakingIds.has('local') && !voiceMuted ? <span className="voice-tag talking">говорит</span> : null}
                  <span className="voice-bars" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                    <span />
                  </span>
                </span>
              ) : null}
              {voicePeers
                .filter((peer) => peer.userId !== user?.id)
                .map((peer) => (
                  <span
                    key={peer.socketId}
                    className={`voice-peer live${speakingIds.has(peer.socketId) ? ' speaking' : ''}`}
                  >
                    <i className="voice-dot" />
                    <span className="voice-peer-name">{peer.officialName || peer.nickname}</span>
                    <span className="muted"> · {ROLE_LABELS[peer.role] || peer.role}</span>
                    {speakingIds.has(peer.socketId) ? <span className="voice-tag talking">говорит</span> : null}
                    <span className="voice-bars" aria-hidden="true">
                      <span />
                      <span />
                      <span />
                      <span />
                    </span>
                  </span>
                ))}
              {!inVoice && voicePeers.length === 0 ? (
                <span className="muted">Сейчас в эфире никого нет</span>
              ) : null}
            </div>
            <div ref={remoteAudioBoxRef} className="voice-audio-sink" />
          </div>

          <div className={`dps-chat${textChannelsCollapsed ? ' is-collapsed' : ''}`}>
          <div className="text-channels-toolbar">
            {canCollapseTextChannels ? (
              <button
                type="button"
                className="text-channels-toggle"
                onClick={() => setTextChannelsCollapsed((prev) => !prev)}
              >
                {textChannelsCollapsed ? '▸' : '▾'} Текстовые каналы
              </button>
            ) : (
              <strong className="text-channels-title">Текстовые каналы</strong>
            )}
            {textChannelsCollapsed ? (
              <span className="muted">{activeTextChannel?.name || ''}</span>
            ) : null}
          </div>
          {textChannelsCollapsed ? null : (
            <>
          <div className="channel-list">
            {textChannels.map((channel) => (
              <div key={channel.id} className="channel-row">
                <button
                  type="button"
                  className={selectedTextChannelId === channel.id ? 'active' : ''}
                  onClick={() => setSelectedTextChannelId(channel.id)}
                >
                  {channel.name}
                </button>
                {canManageChannels ? (
                  <button
                    type="button"
                    className="channel-delete"
                    title="Удалить канал"
                    aria-label={`Удалить канал ${channel.name}`}
                    onClick={() => handleDeleteChannel(channel)}
                  >
                    ×
                  </button>
                ) : null}
              </div>
            ))}
          </div>
          <div className="messages">
            <div className="messages-crest" aria-hidden="true">
              <MvdCrestWatermark />
            </div>
            {messages.length === 0 && <p className="muted">Сообщений пока нет</p>}
            {messages.map((message) => (
              <article key={message.id} className="message">
                <div className="message-meta">
                  <strong>{message.nickname}</strong>
                  <span>{message.organization}</span>
                </div>
                <p>{message.body}</p>
              </article>
            ))}
          </div>

          <form className="chat-form" onSubmit={sendMessage}>
            <input
              type="text"
              placeholder="Введите сообщение..."
              value={chatText}
              onChange={(e) => setChatText(e.target.value)}
            />
            <button type="submit" disabled={!socketReady}>
              Отправить
            </button>
          </form>
            </>
          )}
          </div>
          </div>
        </section>
          )}
        </>
    </div>
  )
}

export default App
