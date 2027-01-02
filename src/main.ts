import './styles/main.css'
import { Audio } from './engine/audio'
import { I18n } from './engine/i18n'
import { CAMERA_VIEWS } from './game/cameraViews'
import { Input } from './engine/input'
import { GameLoop } from './engine/loop'
import { SAVE_KEY, SaveStore, type SaveData } from './engine/save'
import type { Game } from './game/game'
import type { CarInput } from './game/localCar'
import { AccountClient, type AccountError, type AccountRecord } from './net/account'
import { bootstrapUrl, Connection } from './net/connection'
import { BUILD, decode, generateRoom, parseEnvelope } from './net/protocol'
import { inviteUrl, loadResume, openedByInvite, resolveRoom, socketUrl, storeResume, writeRoom } from './net/session'
import { Ui, type NetStatus } from './ui/ui'
import { toggleFullscreen } from './engine/fullscreen'
import { DEFAULT_TRACK } from './game/track'
import { getTimeAttackTrack, ONLINE_COURSES, TIME_ATTACK_TRACKS } from './game/tracks'
import { readBestSplits, readBestTotal, recordBestSplits, recordBestTotal } from './game/timeAttackRecord'
import { readGhost, recordGhost, type Ghost } from './game/ghost'
import { readDriverPreference, writeDriverPreference, type DriverId } from './game/drivers'
import { readPaints, writePaints, type VehiclePaints } from './game/paint'
import { buyVehicle, COINS_PER_SECOND, emptyWallet, MAX_REPORT_SECONDS, readWallet, REPORT_SECONDS, STARTER_VEHICLE, writeWallet, type Wallet } from './game/shop'
import { readVehiclePreference, writeVehiclePreference, type VehicleId } from './game/vehicles'

/** The own car is published at 30 Hz, and at most every 16 ms after a lap line or a wall hit. */
const POSE_INTERVAL_MS = 33
const POSE_URGENT_MS = 16
/** 색 고르기를 끄는 동안에는 저장하지 않고 멈춘 뒤 이만큼 지나면 저장한다. */
const PAINT_SAVE_DELAY_MS = 400
/** A ping per second measures latency and keeps a quiet room's connection active. */
const PING_INTERVAL_MS = 1000
const MAX_LATENCY_MS = 1000
/** 이보다 느리면(km/h) 멈춰 있는 것으로 보고 코인을 주지 않는다. */
const COIN_MIN_SPEED = 5

async function boot(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>('#game')!
  const firstRun = safeGet(SAVE_KEY) === null
  const save = new SaveStore()

  const i18n = new I18n()
  const input = new Input()
  const audio = new Audio()
  let selectedVehicle = readVehiclePreference()
  let selectedDriver = readDriverPreference()
  let paints: VehiclePaints = readPaints()
  const paintTimers = new Map<VehicleId, number>()
  const account = new AccountClient()
  let game: Game | undefined
  const invited = openedByInvite()
  let room = resolveRoom()
  let status: NetStatus = 'connecting'
  // From Play Online until Leave. The HUD, menu and pause depend on this, not on `welcome`,
  // so connection failures before the first welcome still show their status and an exit.
  let active = false
  let welcomed = false
  /** 이번 play()에서 한 번이라도 입장했는지. 재접속 중에도 유지된다. */
  let joined = false
  let timeAttackTrackId = DEFAULT_TRACK.id
  /** 계정에 저장된 코스별 최고 기록. 로그인하지 않았으면 비어 있다. */
  let accountRecords = new Map<string, AccountRecord>()
  /** 결승 장면이 끝나면 띄울 결과 화면. */
  let showResults: (() => void) | null = null
  /** 지금 주행의 서버 표. 완주했을 때 기록과 함께 낸다. */
  let runTicket: Promise<string | null> = Promise.resolve(null)
  /** 아직 1초가 안 된 주행 시간. */
  let playTime = 0
  /** 회원이 달렸지만 서버가 아직 코인으로 바꾸지 않은 시간(초). */
  let unpaidSeconds = 0
  let paying = false
  /** `unpaidSeconds`를 모은 회원. 비회원은 null. */
  let coinOwner: string | null = null
  /** 이번 경주에서 얻은 코인. */
  let runCoins = 0
  let wasRacing = false
  let lastSeq = -1
  let poseSeq = 0
  let lastPoseAt = 0
  let lastPingAt = 0
  /** Smoothed one-way latency to the server, in seconds (half the ping round trip). */
  let latency = -1
  let clockOffsetMs = 0
  let packetGapMs = -1
  let packetsReceived = 0
  let lastSnapshotAt = 0

  const applySettings = (d: SaveData) => {
    audio.setVolumes(d.musicVolume, d.sfxVolume, d.muted)
    if (game) game.reducedMotion = d.reducedMotion
  }

  const connection = new Connection({
    state: state => {
      if (state === 'unavailable') status = 'unavailable'
      else if ((state === 'discovering' || state === 'connecting') && status !== 'reconnecting') status = 'connecting'
    },
    text: text => receive(text),
    lost: code => {
      welcomed = false
      // 4001: this seat was resumed in another tab. Retrying would steal it back.
      if (code === 4001) {
        connection.stop()
        status = 'replaced'
        return
      }
      // 1013: the room already has its maximum number of spectators.
      if (code === 1013) {
        connection.stop()
        status = 'full'
        return
      }
      status = 'reconnecting'
    },
  })

  const reject = (value: NetStatus) => {
    connection.stop()
    welcomed = false
    status = value
  }

  const receive = (text: string) => {
    const g = game
    if (!g) return
    const envelope = parseEnvelope(text)
    if (envelope?.room === room && typeof envelope.marker === 'string' && envelope.marker !== BUILD) {
      reject('update')
      return
    }
    const message = decode(text, room, lastSeq)
    if (!message) return
    if (message.type === 'error') {
      // 방에 들어갈 수 없는 오류만 연결을 끊는다. 준비나 시작이 거절된 것은 안내만 한다.
      if (message.code !== 'room_not_found' && message.code !== 'room_exists') {
        if (message.code === 'invalid_message') console.warn('server rejected a message')
        else ui.notify(message.code)
        return
      }
      reject(message.code === 'room_not_found' ? 'room-not-found' : 'room-exists')
      return
    }
    connection.confirmActivity()
    if (message.type === 'welcome') {
      welcomed = true
      joined = true
      lastSeq = -1
      lastPingAt = 0
      latency = -1
      storeResume(room, connection.endpoint, message.resume_token)
      g.welcome(message)
      status = 'online'
      audio.play('join')
      sendName()
    } else if (!welcomed) {
      return
    } else if (message.type === 'course') {
      g.course(message)
    } else if (message.type === 'room') {
      lastSeq = message.seq
      g.room(message, performance.now())
    } else if (message.type === 'race:collision') {
      g.collision(message, clockOffsetMs, Date.now())
    } else if (message.type === 'pong') {
      const rtt = performance.now() - message.t
      const sample = rtt / 2000
      if (sample >= 0 && sample <= MAX_LATENCY_MS / 1000) {
        const offset = message.server_time_ms - Date.now() + rtt / 2
        // 시계 오차가 핑마다 튀면 상대 차 위치도 튀므로 지연처럼 평활화한다.
        clockOffsetMs = latency < 0 || Math.abs(offset - clockOffsetMs) > 250 ? offset : clockOffsetMs + (offset - clockOffsetMs) * 0.2
        latency = latency < 0 ? sample : latency + (sample - latency) * 0.2
      }
    } else if (message.type === 'snapshot') {
      const receivedAt = Date.now()
      if (lastSnapshotAt > 0) packetGapMs = receivedAt - lastSnapshotAt
      lastSnapshotAt = receivedAt
      packetsReceived += 1
      g.snapshot(message, clockOffsetMs, receivedAt)
    }
  }

  /** 로그인한 회원이면 방에 닉네임을 알린다. 이름은 서버가 표로 확인한다. */
  const sendName = () => {
    const target = room
    if (!welcomed || game?.role === 'spectator') return
    void account.raceTicket().then(ticket => {
      if (ticket && welcomed && room === target) connection.send(JSON.stringify({ type: 'room:name', marker: BUILD, room, ticket }))
    })
  }

  const publish = (nowMs: number) => {
    const g = game
    if (!g || !welcomed) return
    if (nowMs - lastPingAt >= PING_INTERVAL_MS && connection.send(JSON.stringify({ type: 'ping', marker: BUILD, room, t: Math.floor(nowMs) }))) lastPingAt = nowMs
    const pose = g.ownPose()
    if (!pose || nowMs - lastPoseAt < (pose.urgent ? POSE_URGENT_MS : POSE_INTERVAL_MS)) return
    const seq = poseSeq + 1
    const lat = Math.min(Math.round(Math.max(latency, 0) * 1000), MAX_LATENCY_MS)
    const { round, x, z, vx, vz, yaw, lap, cp, steer, throttle, brake, drifting, boosting, vehicle } = pose
    if (!connection.send(JSON.stringify({ type: 'pose', marker: BUILD, room, seq, round, x, z, vx, vz, yaw, lap, cp, steer, throttle, brake, drifting, boosting, vehicle, lat }))) return
    poseSeq = seq
    lastPoseAt = nowMs
    g.posted()
  }

  const play = (requested: string, action: 'auto' | 'room:create' | 'room:join' = 'auto') => {
    if (!game) return
    room = requested || generateRoom()
    writeRoom(room)
    ui.setRoom(room)
    audio.unlock()
    audio.startMusic()
    welcomed = false
    joined = false
    lastSeq = -1
    status = 'connecting'
    active = true
    ui.show('hud')
    connection.discover(bootstrapUrl(location.href), BUILD, endpoint => {
      // 한 번 입장한 뒤의 재접속은 auto로 보낸다. room:create를 반복하면 자기 방에서 room_exists로 거절된다.
      return socketUrl(endpoint, room, loadResume(room, endpoint), joined ? 'auto' : action)
    })
  }

  const applyVehicle = (id: VehicleId) => {
    if (id === selectedVehicle) return
    selectedVehicle = id
    writeVehiclePreference(id)
    game?.setVehicle(id)
    ui.setVehicle(id)
  }
  const applyDriver = (id: DriverId) => {
    selectedDriver = id
    writeDriverPreference(id)
    game?.setDriver(id)
    ui.setDriver(id)
  }
  const applyPaints = (next: VehiclePaints) => {
    paints = next
    writePaints(next)
    game?.setPaints(next)
    ui.setPaints(next)
  }
  /** 지금 쓸 수 있는 코인과 차량. 회원은 계정, 비회원은 이 브라우저의 것이다. */
  const wallet = (): Wallet => {
    const { user } = account.state
    return user ? { coins: user.coins + unpaidSeconds * COINS_PER_SECOND, vehicles: user.vehicles } : readWallet()
  }
  const showWallet = () => {
    const current = wallet()
    ui.setWallet(current)
    ui.setRunCoins(runCoins, current.coins)
  }
  /** 아직 사지 않은 차를 고른 상태라면 기본 차로 바꾼다. 경주 중에는 바꾸지 않는다. */
  const keepOwnedVehicle = () => {
    if (!active && !wallet().vehicles.includes(selectedVehicle)) applyVehicle(STARTER_VEHICLE)
  }
  const showAccount = () => {
    const owner = account.state.user?.username ?? null
    if (owner !== coinOwner) unpaidSeconds = 0
    coinOwner = owner
    ui.setAccount(account.state)
    showWallet()
    keepOwnedVehicle()
  }
  // 저장 요청이 겹치면 늦게 도착한 옛 색이 남을 수 있어 차례로 보낸다.
  let garageSave: Promise<unknown> = Promise.resolve()
  const saveGarage = (send: () => Promise<AccountError | null>) => {
    const owner = account.state.user?.username
    if (!owner) return
    garageSave = garageSave.then(async () => {
      if (account.state.user?.username !== owner) return
      const error = await send()
      if (!error) return
      showAccount()
      ui.toast(error.code === 'login_required' ? 'account.expired' : 'garage.saveFailed')
    })
  }
  /** 달린 시간을 서버에 알려 코인으로 바꾼다. 실패하면 남겨 두었다가 다음에 함께 보낸다. */
  const sendPlay = () => {
    const owner = account.state.user?.username
    if (!owner || unpaidSeconds === 0 || paying) return
    paying = true
    garageSave = garageSave.then(async () => {
      if (account.state.user?.username === owner) {
        const seconds = Math.min(unpaidSeconds, MAX_REPORT_SECONDS)
        const result = await account.addPlay(seconds)
        if (result === 'ok' && account.state.user?.username === owner) unpaidSeconds -= seconds
        if (result === 'login_required') {
          showAccount()
          ui.toast('account.expired')
        }
      }
      paying = false
      showWallet()
    })
  }
  const countPlay = (seconds: number) => {
    const racing = active && ui.screen === 'hud' && game!.racing
    if (racing && game!.speedKmh >= COIN_MIN_SPEED) playTime += seconds
    if (playTime >= 1) {
      playTime -= 1
      runCoins += COINS_PER_SECOND
      if (account.state.user) {
        unpaidSeconds += 1
        if (unpaidSeconds % REPORT_SECONDS === 0) sendPlay()
      } else {
        const saved = readWallet()
        writeWallet({ ...saved, coins: saved.coins + COINS_PER_SECOND })
      }
    }
    // 완주하거나 멈추거나 나가면 남은 시간을 바로 정산한다.
    if (wasRacing && !racing) {
      sendPlay()
      showWallet()
    }
    wasRacing = racing
  }
  const buy = async (id: VehicleId) => {
    const owner = account.state.user?.username
    if (owner) {
      sendPlay()
      let error: AccountError | null = { code: 'login_required' }
      garageSave = garageSave.then(async () => { if (account.state.user?.username === owner) error = await account.buyVehicle(id) })
      await garageSave
      showAccount()
      if (error) {
        ui.toast(`account.error.${error.code}`)
        return
      }
    } else {
      const next = buyVehicle(readWallet(), id)
      if (!next) return
      writeWallet(next)
      showWallet()
    }
    ui.toast('garage.bought', { name: i18n.t(`vehicle.${id}`) })
  }
  const cancelPaintSaves = () => {
    for (const timer of paintTimers.values()) window.clearTimeout(timer)
    paintTimers.clear()
  }
  const setRecords = (records: Map<string, AccountRecord>) => {
    accountRecords = records
    ui.setAccountRecords(new Map([...records].map(([course, { totalMs }]) => [course, totalMs])))
  }
  /** 로그인한 회원의 기록을 받아 온다. 그 사이 로그아웃했으면 버린다. */
  const syncRecords = () => {
    const owner = account.state.user?.username
    setRecords(new Map())
    if (owner) void account.records().then(records => { if (account.state.user?.username === owner) setRecords(records) })
  }
  const startSolo = (): boolean => {
    if (!game) return false
    showResults = null
    runCoins = 0
    // 출발 버튼을 누른 입력이 코스 소개를 곧바로 건너뛰지 않게 한다.
    input.endFrame()
    connection.stop()
    welcomed = false
    active = true
    room = 'TIME ATTACK'
    status = 'online'
    audio.unlock()
    audio.startMusic()
    return true
  }
  /** 완주 기록을 계정에 올리고 결과 화면에 순위를 알린다. */
  const submitRun = async (trackId: string, ghost: Ghost | null, totalMs: number, splits: readonly number[]) => {
    const owner = account.state.user?.username
    if (!owner) {
      ui.setRecordStatus(account.state.available ? 'record.guest' : 'record.off')
      return
    }
    const best = accountRecords.get(trackId)?.totalMs ?? Infinity
    if (Math.round(totalMs) >= best) {
      ui.setRecordStatus('record.kept')
      return
    }
    ui.setRecordStatus('record.sending')
    // 그 사이 다시 출발했으면 결과 화면이 닫혀 문구는 보이지 않는다.
    const ticket = await runTicket
    const board = ticket && ghost ? await account.submitRun(ticket, ghost, splits) : null
    if (account.state.user?.username !== owner) return
    if (board === null || board === 'rejected') {
      ui.setRecordStatus(board === null ? 'record.failed' : 'record.rejected')
      return
    }
    setRecords(new Map(accountRecords).set(trackId, { totalMs: Math.round(totalMs), splits: [...splits] }))
    ui.setRecordStatus('record.saved', { rank: board.mine?.rank ?? 0 })
  }

  /** 로그인 상태가 바뀌면 화면에 알리고, 회원이면 서버에 저장된 차로 바꾼다. */
  const syncAccount = () => {
    showAccount()
    syncRecords()
    if (!account.state.user) return
    applyPaints(account.state.user.paints)
    applyVehicle(account.state.user.selectedVehicle)
    applyDriver(account.state.user.selectedDriver)
  }
  const afterAuth = (error: AccountError | null) => {
    if (!error) {
      cancelPaintSaves()
      syncAccount()
      ui.toast('account.welcome', { name: account.state.user?.nickname ?? '' })
    }
    return error
  }

  const afterMember = (error: AccountError | null) => {
    showAccount()
    return error
  }

  const ui = new Ui(i18n, save, audio, input, {
    play,
    ready: ready => connection.send(JSON.stringify({ type: 'room:ready', marker: BUILD, room, ready, vehicle: selectedVehicle, paint: paints[selectedVehicle] ?? null, driver: selectedDriver })),
    course: id => connection.send(JSON.stringify({ type: 'room:course', marker: BUILD, room, course: id })),
    startRace: () => connection.send(JSON.stringify({ type: 'room:start', marker: BUILD, room })),
    vehicle: id => {
      applyVehicle(id)
      saveGarage(() => account.selectVehicle(id))
    },
    buy,
    driver: id => {
      applyDriver(id)
      saveGarage(() => account.selectDriver(id))
    },
    paint: (id, color) => {
      const { [id]: _, ...rest } = paints
      applyPaints(color ? { ...rest, [id]: color } : rest)
      window.clearTimeout(paintTimers.get(id))
      paintTimers.set(id, window.setTimeout(() => {
        paintTimers.delete(id)
        saveGarage(() => account.paintVehicle(id, paints[id] ?? null))
      }, PAINT_SAVE_DELAY_MS))
    },
    signup: async form => {
      const error = await account.signup(form, selectedVehicle, paints, selectedDriver, readWallet())
      // 계정으로 옮겼으므로 비운다. 남겨 두면 다른 계정을 만들 때 또 옮겨진다.
      if (!error) writeWallet(emptyWallet())
      return afterAuth(error)
    },
    login: (username, password) => account.login(username, password).then(afterAuth),
    logout: () => {
      cancelPaintSaves()
      void account.logout().then(error => {
        showAccount()
        syncRecords()
        ui.toast(error ? 'account.error.unavailable' : 'account.loggedOut')
      })
    },
    forgotPassword: email => account.forgotPassword(email),
    resetPassword: form => account.resetPassword(form).then(afterAuth),
    changeEmail: (email, password) => account.changeEmail(email, password).then(afterMember),
    confirmEmail: code => account.confirmEmail(code).then(afterMember),
    deleteAccount: async password => {
      cancelPaintSaves()
      const error = await account.deleteAccount(password)
      showAccount()
      if (!error) syncRecords()
      if (!error) ui.toast('member.deleted')
      return error
    },
    timeAttack: (trackId, intro) => {
      if (!startSolo()) return
      const track = getTimeAttackTrack(trackId)
      timeAttackTrackId = track.id
      runTicket = account.startRun(track.id)
      const local = readBestTotal(track.id)
      const saved = accountRecords.get(track.id)
      // 계정의 기록이 이 브라우저의 기록보다 빠르면 그 기록과 겨룬다.
      const remote = saved && (local === 0 || saved.totalMs < local) ? saved : null
      const showGhost = save.data.ghost
      game!.startTimeAttack(track, remote?.totalMs ?? local, remote?.splits ?? readBestSplits(track.id), showGhost && !remote ? readGhost(track.id) : null, intro)
      const run = runTicket
      if (showGhost && remote) void account.recordGhost(track.id).then(ghost => {
        if (ghost && run === runTicket && active && room === 'TIME ATTACK') game?.setGhost(ghost)
      })
      ui.show('hud')
    },
    aiRace: (trackId, intro) => {
      if (!startSolo()) return
      const track = getTimeAttackTrack(trackId)
      timeAttackTrackId = track.id
      runTicket = Promise.resolve(null)
      game!.startAiRace(track, save.data.aiLevel, intro)
      ui.show('hud')
    },
    replay: open => {
      if (!active || !game) return
      if (open) {
        if (game.openReplay()) ui.openReplay()
      } else {
        game.closeReplay()
        ui.show('results')
      }
    },
    replayControl: patch => game?.controlReplay(patch),
    leaderboard: trackId => account.leaderboard(trackId),
    menu: open => {
      if (!active) return
      if (open && game?.cinematic) {
        game.skipCinematic()
        return
      }
      ui.show(open ? 'menu' : 'hud')
    },
    leave: () => {
      // 연결만 끊으면 재접속 유예 60초 동안 좌석과 경주가 묶이므로, 퇴장을 알리고 토큰도 버린다.
      if (connection.send(JSON.stringify({ type: 'room:leave', marker: BUILD, room }))) storeResume(room, connection.endpoint, '')
      connection.stop()
      active = false
      welcomed = false
      showResults = null
      game?.leave()
      keepOwnedVehicle()
      audio.stopEngine()
      ui.show('title')
    },
    invite: () => {
      const url = inviteUrl(room)
      navigator.clipboard?.writeText(url).then(() => ui.copied(), () => window.prompt(i18n.t('hud.invite'), url))
        ?? window.prompt(i18n.t('hud.invite'), url)
    },
    settings: patch => {
      const qualityChanged = patch.quality !== undefined && patch.quality !== save.data.quality
      save.update(patch)
      applySettings(save.data)
      if (patch.cameraView) game?.setCameraView(patch.cameraView)
      if (qualityChanged) game?.setQuality(save.data.quality)
    },
  }, TIME_ATTACK_TRACKS, ONLINE_COURSES, selectedVehicle, paints, selectedDriver, wallet())
  ui.show('boot')
  ui.setRoom(room)
  if (invited) ui.openOnline(true)
  applySettings(save.data)

  // Boot: the UI above is already on screen; three.js and the game load as a separate chunk
  // behind the progress bar.
  let loaded = 0
  const track = <T>(p: Promise<T>): Promise<T> => p.then(v => (ui.setBootProgress(0.1 + (++loaded / 4) * 0.9), v))
  ui.setBootProgress(0.1)
  const [{ Game }, { Renderer, suggestQuality }, { Garage }] = await Promise.all([
    track(import('./game/game')),
    track(import('./engine/renderer')),
    track(import('./game/garage')),
    track(document.fonts.ready),
  ])
  if (firstRun) {
    save.update({ quality: suggestQuality() })
    ui.refreshSettings()
  }

  const renderer = new Renderer(canvas, save.data.quality)
  game = new Game(renderer, audio, {
    event: (kind, state) => {
      if (kind === 'start') {
        runCoins = 0
        ui.go()
      }
      if (kind === 'race' && active && state.phase === 'finished') ui.show('hud')
    },
    contact: (round, target) => { connection.send(JSON.stringify({ type: 'contact', marker: BUILD, room, round, target })) },
    launchBoost: () => ui.launchBoost(),
    timeAttackStart: () => ui.go(),
    timeAttackSplit: deltaMs => ui.split(deltaMs),
    aiRaceFinish: () => { showResults = () => ui.showAiResults(timeAttackTrackId, game!.raceState!) },
    finishSceneEnd: () => {
      showResults?.()
      showResults = null
    },
    timeAttackFinish: (totalMs, splits, lapTimes, ghost) => {
      const previousMs = readBestTotal(timeAttackTrackId)
      const bestTotalMs = recordBestTotal(timeAttackTrackId, totalMs)
      if (bestTotalMs !== previousMs) {
        recordBestSplits(timeAttackTrackId, splits)
        if (ghost) recordGhost(timeAttackTrackId, ghost)
      }
      ui.refreshTrackRecords()
      const best = ui.bestTotal(timeAttackTrackId)
      game?.setTimeAttackBestTotal(best)
      showResults = () => ui.showTimeAttackResults(timeAttackTrackId, totalMs, best, lapTimes)
      void submitRun(timeAttackTrackId, ghost, totalMs, splits)
    },
  }, selectedVehicle)
  game.setPaints(paints)
  game.reducedMotion = save.data.reducedMotion
  game.setCameraView(save.data.cameraView)
  if (import.meta.env.DEV) {
    const [{ registerGameTuning }, { tuning }] = await Promise.all([
      import('../scripts/manus-tuning/adapter.js'), import('./game/tuning'),
    ])
    await registerGameTuning(tuning)
  }
  const g = game
  const garage = new Garage(renderer)

  const driving = (): CarInput => {
    if (ui.screen !== 'hud') return { throttle: 0, brake: 0, steer: 0, handbrake: false, handbrakeStrength: 0, boost: false }
    const y = input.move.y
    return {
      throttle: Math.max(0, y),
      brake: Math.max(0, -y),
      steer: input.move.x,
      handbrake: input.held('handbrake'),
      handbrakeStrength: input.handbrakeStrength,
      boost: input.held('boost'),
      brakeLightOverride: input.brakeLightOverride,
      digitalSteer: input.method === 'keyboard',
      autoInstant: input.method === 'touch' && save.data.autoThrottle,
    }
  }

  // 부스터(Ctrl)를 쓴 채 W를 누르면 탭이 닫히므로, 경주 중에는 브라우저가 먼저 물어보게 한다.
  window.addEventListener('beforeunload', event => {
    if (active && ui.screen !== 'results' && ui.screen !== 'replay') event.preventDefault()
  })

  window.addEventListener('pagehide', sendPlay)

  let stepped = false
  const loop = new GameLoop({
    begin: () => {
      input.driving = active && ui.screen === 'hud'
      input.autoThrottle = input.driving && save.data.autoThrottle && !g.cinematic && g.phaseSeconds() <= 0
      input.update()
    },
    step: dt => {
      stepped = true
      if (input.consume('reset')) g.resetCar()
      g.setTimeAttackPaused(active && (ui.screen !== 'hud' || ui.needsRotation))
      g.setInput(driving())
      g.step(dt)
      countPlay(dt)
    },
    render: (alpha, frameSeconds) => {
      if (g.cinematic && ui.screen === 'hud' && (g.cinematic === 'intro' ? input.anyPressed : input.pressed('confirm') || input.pressed('pause') || input.pointerPressed)) {
        g.skipCinematic()
        input.endFrame()
      }
      // Pause toggles only between the HUD and the menu; Settings owns its own Back.
      if (input.consume('fullscreen') && active && ui.screen === 'hud') void toggleFullscreen()
      if (input.consume('camera') && active && ui.screen === 'hud') {
        const view = CAMERA_VIEWS[(CAMERA_VIEWS.indexOf(save.data.cameraView) + 1) % CAMERA_VIEWS.length]
        save.update({ cameraView: view })
        g.setCameraView(view)
        ui.refreshSettings()
        ui.toast(`camera.changed.${view}`)
      }
      g.setLookBack(active && ui.screen === 'hud' && input.held('lookBack'))
      if (input.consume('guide') && active && ui.screen === 'hud') ui.toggleGuide()
      if (input.consume('pause') && active && (ui.screen === 'hud' || ui.screen === 'menu')) ui.show(ui.screen === 'hud' ? 'menu' : 'hud')
      ui.frame(frameSeconds)
      const replay = g.replayState
      audio.setPaused(active && ui.screen !== 'hud' && !(ui.screen === 'replay' && replay?.playing))
      if (replay) ui.updateReplay(replay)
      connection.poll(frameSeconds)
      if (ui.garageVehicle) garage.render(ui.garageVehicle, selectedDriver, paints[ui.garageVehicle], frameSeconds, save.data.reducedMotion)
      else {
        garage.close()
        g.render(frameSeconds, alpha)
      }
      publish(performance.now())
      if (active) {
        if (ui.screen === 'results' && g.aiRace) ui.updateAiResults(g.raceState!)
        ui.updateHud({
          mode: g.aiRace ? 'ai' : g.mode === 'time-attack' ? 'time-attack' : 'online',
          room,
          role: g.role,
          status,
          state: g.raceState,
          phaseSeconds: g.phaseSeconds(),
          speed: g.speedKmh,
          topSpeed: g.topSpeedKmh,
          gear: g.gear,
          rpm: g.rpm,
          corner: g.nextCorner,
          lap: g.lapNumber,
          laps: g.totalLaps,
          place: g.place,
          timeMs: g.raceTimeMs,
          lapTimes: g.lapTimesMs,
          lapStartMs: g.lapStartMs,
          bestTotalMs: g.timeAttackBestTotalMs,
          driftCharge: g.driftCharge,
          driftStrength: g.driftStrength,
          boostCharge: g.boostCharge,
          boostSlots: g.boostSlots,
          drifting: g.drifting,
          redrift: g.redrift,
          links: g.links,
          boosting: g.boosting,
          cut: g.cut,
          technique: g.technique,
          jumpCall: g.jumpCall,
          instantReady: g.instantReady,
          turbo: g.turbo,
          draft: g.draft,
          wrongWay: g.wrongWay,
          stuck: g.stuck,
          resumeCount: g.resumeCount,
          gapTo: seat => g.gapTo(seat),
          cinematic: g.cinematic,
          net: { rttMs: latency < 0 ? -1 : latency * 2000, packetGapMs, packets: packetsReceived },
          map: g.hudMapData,
        })
      }
      // 60Hz를 넘는 화면에서는 스텝 없는 프레임이 있으므로, 스텝이 읽기 전에는 입력을 지우지 않는다.
      if (stepped) input.endFrame()
      stepped = false
    },
  })
  loop.start()

  window.setTimeout(() => ui.show('title'), 250)
  // 회원 서버를 기다리지 않고 시작한다. 그 사이 경주에 들어갔다면 타고 있는 차는 바꾸지 않는다.
  void account.refresh().then(() => {
    if (active) {
      showAccount()
      syncRecords()
      sendName()
    }
    else syncAccount()
  })
  // Debug/test hook (read-only use): smoke tests inspect race state through it.
  ;(window as unknown as { __game: unknown }).__game = { game: g, ui, input, save, connection, garage }
}

function safeGet(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

boot().catch(err => {
  console.error(err)
  const el = document.getElementById('ui')
  if (el) el.innerHTML = `<div class="fatal">Failed to start: ${String((err as Error)?.message ?? err).replace(/[<>&]/g, '')}</div>`
})
