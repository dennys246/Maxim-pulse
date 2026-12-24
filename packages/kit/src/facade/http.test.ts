import { vi } from 'vitest'
import { AuthSession, MemoryTokenStore, WS_APP_SUBPROTOCOL } from './auth'
import { WsEventSource, browserWakeSource, type WakeSource, type WsLike } from './events'
import { wireEvent } from './mock'
import { AuthError, FacadeError, HttpFacade } from './http'
import type { ConsoleEvent } from './types'

const TOKEN = 'mxc_' + 't'.repeat(43)

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

class FakeWs implements WsLike {
  static instances: FakeWs[] = []
  sent: string[] = []
  onopen: (() => void) | null = null
  send(data: string) {
    this.sent.push(data)
  }
  onmessage: ((event: { data: unknown }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  closed = false
  constructor(
    readonly url: string,
    readonly protocols: string[],
  ) {
    FakeWs.instances.push(this)
  }
  close() {
    this.closed = true
  }
  open() {
    this.onopen?.()
  }
  receive(event: ConsoleEvent) {
    this.onmessage?.({ data: JSON.stringify(event) })
  }
  drop() {
    this.onclose?.()
  }
}

const fakeWsFactory = (url: string, protocols: string[]) => new FakeWs(url, protocols)

/** A session past the hello step, as the AuthGate leaves it. */
function bearerSession(token: string | null = TOKEN) {
  const store = new MemoryTokenStore()
  if (token !== null) store.set(token)
  return new AuthSession({ store, mode: 'bearer' })
}

beforeEach(() => {
  FakeWs.instances = []
})

test('GET endpoints hit the pinned paths and return typed JSON', async () => {
  const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ platform: 'test', sections: [] }))
  const facade = new HttpFacade({ baseUrl: 'http://127.0.0.1:8765', fetchImpl })
  const report = await facade.diagnose()
  expect(report.platform).toBe('test')
  expect(fetchImpl).toHaveBeenCalledWith(
    'http://127.0.0.1:8765/api/diagnose',
    expect.objectContaining({ method: 'GET' }),
  )
})

test('POST sends a JSON body with content-type', async () => {
  const fetchImpl = vi
    .fn()
    .mockResolvedValue(jsonResponse({ status: 'ok', outcome: 'ok', message: 'fine' }))
  const facade = new HttpFacade({ baseUrl: 'http://127.0.0.1:8765', fetchImpl })
  await facade.probe({ url: 'http://leader:8099' })
  expect(fetchImpl).toHaveBeenCalledWith(
    'http://127.0.0.1:8765/api/probe',
    expect.objectContaining({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'http://leader:8099' }),
    }),
  )
})

test('non-2xx maps to FacadeError with the FastAPI detail (501 = seam not landed)', async () => {
  const fetchImpl = vi
    .fn()
    .mockResolvedValue(jsonResponse({ detail: 'PROBE seam not implemented yet' }, 501))
  const facade = new HttpFacade({ baseUrl: 'http://127.0.0.1:8765', fetchImpl })
  const error = await facade.probe({ url: 'x' }).catch((e: unknown) => e)
  expect(error).toBeInstanceOf(FacadeError)
  expect((error as FacadeError).status).toBe(501)
  expect((error as FacadeError).detail).toBe('PROBE seam not implemented yet')
  expect((error as FacadeError).path).toBe('/api/probe')
})

// ── the bearer transport (contract 0.4.0) ────────────────────────────────────

test('a held token rides every request as Authorization: Bearer — hello included', async () => {
  const fetchImpl = vi
    .fn()
    .mockImplementation(async () =>
      jsonResponse({ contract_version: '0.5.0', auth: 'bearer', pairing: 'none' }),
    )
  const facade = new HttpFacade({
    baseUrl: 'http://127.0.0.1:8765',
    fetchImpl,
    auth: bearerSession(),
  })
  await facade.hello()
  await facade.run({ mode: 'talk', input: 'hi' })
  expect(fetchImpl).toHaveBeenNthCalledWith(
    1,
    'http://127.0.0.1:8765/api/hello',
    expect.objectContaining({ headers: { Authorization: `Bearer ${TOKEN}` } }),
  )
  expect(fetchImpl).toHaveBeenNthCalledWith(
    2,
    'http://127.0.0.1:8765/api/run',
    expect.objectContaining({
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
    }),
  )
})

test('no token → no Authorization header (never an empty Bearer)', async () => {
  const fetchImpl = vi
    .fn()
    .mockResolvedValue(jsonResponse({ contract_version: '0.5.0', auth: 'bearer', pairing: 'none' }))
  const facade = new HttpFacade({ baseUrl: 'http://x', fetchImpl, auth: bearerSession(null) })
  await facade.hello()
  expect(fetchImpl).toHaveBeenCalledWith(
    'http://x/api/hello',
    expect.objectContaining({ headers: {} }),
  )
})

test('a 401 with a held token is AUTH STATE: the token is dropped and the error is an AuthError', async () => {
  const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ detail: 'Refused: token' }, 401))
  const auth = bearerSession()
  const facade = new HttpFacade({ baseUrl: 'http://x', fetchImpl, auth })
  const error = await facade.identity().catch((e: unknown) => e)
  expect(error).toBeInstanceOf(AuthError)
  expect(error).toBeInstanceOf(FacadeError) // generic catches still work
  expect((error as AuthError).status).toBe(401)
  expect(auth.token()).toBeNull()
  expect(auth.snapshot().rejected).toBe(true)
})

test('a tokenless 401 is not a rotation: nothing to reject, still an AuthError', async () => {
  const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ detail: 'Refused' }, 401))
  const auth = bearerSession(null)
  const facade = new HttpFacade({ baseUrl: 'http://x', fetchImpl, auth })
  await expect(facade.identity()).rejects.toBeInstanceOf(AuthError)
  expect(auth.snapshot().rejected).toBe(false)
})

test('/ws offers ["maxim-console-v1", "maxim.bearer.<token>"] and holds until a token exists', () => {
  const auth = bearerSession(null)
  const facade = new HttpFacade({
    baseUrl: 'http://127.0.0.1:8765',
    wsFactory: fakeWsFactory,
    auth,
  })
  const seen: string[] = []
  facade.on('*', (e) => seen.push(e.kind))
  expect(FakeWs.instances).toHaveLength(0) // bearer server, no token: nothing to offer

  auth.setToken(TOKEN) // the paste screen (or the fragment) delivered one
  expect(FakeWs.instances).toHaveLength(1)
  const ws = FakeWs.instances[0]!
  expect(ws.url).toBe('ws://127.0.0.1:8765/ws')
  expect(ws.protocols).toEqual([WS_APP_SUBPROTOCOL, `maxim.bearer.${TOKEN}`])
  ws.open()
  ws.receive(wireEvent('identity', { tier: 'clean' }))
  expect(seen).toEqual(['identity'])
})

test('sandbox (auth none) offers only the app subprotocol — the server refuses an offer without it', () => {
  const auth = new AuthSession({ store: new MemoryTokenStore(), mode: 'none' })
  const facade = new HttpFacade({ baseUrl: 'http://x', wsFactory: fakeWsFactory, auth })
  facade.on('*', () => {})
  expect(FakeWs.instances[0]!.protocols).toEqual([WS_APP_SUBPROTOCOL])
})

test('a refused handshake with a held token is confirmed over HTTP: 401 → re-login, stream suspended', async () => {
  vi.useFakeTimers()
  try {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ detail: 'Refused' }, 401))
    const auth = bearerSession()
    const facade = new HttpFacade({
      baseUrl: 'http://x',
      fetchImpl,
      wsFactory: fakeWsFactory,
      auth,
    })
    facade.on('*', () => {})
    const ws = FakeWs.instances[0]!
    ws.drop() // closed before it ever opened: the handshake was refused
    await vi.runOnlyPendingTimersAsync() // let the identity probe settle
    expect(fetchImpl).toHaveBeenCalledWith('http://x/api/identity', expect.anything())
    expect(auth.snapshot().rejected).toBe(true)
    // no reconnect loop with a dead token
    vi.advanceTimersByTime(20_000)
    expect(FakeWs.instances).toHaveLength(1)

    // a fresh token resumes the stream with the new offer
    const fresh = 'mxc_' + 'f'.repeat(43)
    auth.setToken(fresh)
    expect(FakeWs.instances).toHaveLength(2)
    expect(FakeWs.instances[1]!.protocols).toEqual([WS_APP_SUBPROTOCOL, `maxim.bearer.${fresh}`])
  } finally {
    vi.useRealTimers()
  }
})

test('a refused handshake that is NOT an auth problem keeps the normal backoff', async () => {
  vi.useFakeTimers()
  try {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(jsonResponse({ package_version: '1', contract_version: '0.4.0' }))
    const auth = bearerSession()
    const facade = new HttpFacade({
      baseUrl: 'http://x',
      fetchImpl,
      wsFactory: fakeWsFactory,
      auth,
    })
    facade.on('*', () => {})
    FakeWs.instances[0]!.drop()
    await vi.advanceTimersByTimeAsync(500)
    expect(auth.token()).toBe(TOKEN)
    expect(FakeWs.instances).toHaveLength(2)
  } finally {
    vi.useRealTimers()
  }
})

// ── WsEventSource on its own ─────────────────────────────────────────────────

test('WsEventSource dispatches by kind and to "*", and closes on last unsubscribe', () => {
  const source = new WsEventSource({ resolveUrl: () => 'ws://test/ws', wsFactory: fakeWsFactory })
  const byKind: string[] = []
  const all: string[] = []
  const offKind = source.on('heartbeat', (e) => byKind.push(e.kind))
  const offAll = source.on('*', (e) => all.push(e.kind))
  const ws = FakeWs.instances[0]!
  ws.open()
  ws.receive(wireEvent('heartbeat', { tier: 'clean' }))
  ws.receive(wireEvent('sim_log'))
  expect(byKind).toEqual(['heartbeat'])
  expect(all).toEqual(['heartbeat', 'sim_log'])
  offKind()
  expect(ws.closed).toBe(false)
  offAll()
  expect(ws.closed).toBe(true)
  expect(FakeWs.instances).toHaveLength(1) // no reconnect after deliberate close
})

test('WsEventSource reconnects with backoff while subscribed', () => {
  vi.useFakeTimers()
  try {
    const source = new WsEventSource({ resolveUrl: () => 'ws://test/ws', wsFactory: fakeWsFactory })
    const seen: number[] = []
    source.on('heartbeat', (e) => seen.push(e.ts))
    FakeWs.instances[0]!.open()
    FakeWs.instances[0]!.drop() // connection lost
    expect(FakeWs.instances).toHaveLength(1)
    vi.advanceTimersByTime(500) // first backoff step
    expect(FakeWs.instances).toHaveLength(2)
    FakeWs.instances[1]!.open()
    FakeWs.instances[1]!.receive(wireEvent('heartbeat', { tier: 'clean', ts: 42 }))
    expect(seen).toEqual([42])
  } finally {
    vi.useRealTimers()
  }
})

test('a subscribe frame is sent on connect — and again on every reconnect', () => {
  vi.useFakeTimers()
  try {
    const source = new WsEventSource({
      resolveUrl: () => 'ws://test/ws',
      wsFactory: fakeWsFactory,
      subscribe: { tier: 'clean' },
    })
    source.on('heartbeat', () => {})
    const first = FakeWs.instances[0]!
    first.open()
    expect(first.sent).toEqual(['{"tier":"clean"}'])

    // each connection filters independently, so a reconnect must re-send
    first.drop()
    vi.advanceTimersByTime(500)
    const second = FakeWs.instances[1]!
    second.open()
    expect(second.sent).toEqual(['{"tier":"clean"}'])
  } finally {
    vi.useRealTimers()
  }
})

test('no frame is sent when no filter is configured (the Console needs everything)', () => {
  const source = new WsEventSource({ resolveUrl: () => 'ws://test/ws', wsFactory: fakeWsFactory })
  source.on('heartbeat', () => {})
  const ws = FakeWs.instances[0]!
  ws.open()
  expect(ws.sent).toEqual([])
})

test('onHandshakeRefused fires only for a close BEFORE open; suspend() stops the retry, resume() reconnects', () => {
  vi.useFakeTimers()
  try {
    const refused = vi.fn()
    const source = new WsEventSource({
      resolveUrl: () => 'ws://test/ws',
      wsFactory: fakeWsFactory,
      onHandshakeRefused: refused,
    })
    source.on('heartbeat', () => {})
    FakeWs.instances[0]!.open()
    FakeWs.instances[0]!.drop() // an OPENED socket dropping is not a refusal
    expect(refused).not.toHaveBeenCalled()
    vi.advanceTimersByTime(500)
    FakeWs.instances[1]!.drop() // never opened → refused
    expect(refused).toHaveBeenCalledTimes(1)

    source.suspend()
    vi.advanceTimersByTime(20_000)
    expect(FakeWs.instances).toHaveLength(2)
    source.resume()
    expect(FakeWs.instances).toHaveLength(3)
  } finally {
    vi.useRealTimers()
  }
})

// ── the live-health opt-in (contract 0.6.0) ─────────────────────────────────

function identityFrame(seams: Array<{ name: string; live: boolean }>) {
  return wireEvent('identity', { tier: 'clean', data: { contract_version: '0.6.0', seams } })
}

test('live health is requested ONLY after the identity frame declares the health seam live', () => {
  const auth = bearerSession()
  const facade = new HttpFacade({
    baseUrl: 'http://x',
    wsFactory: fakeWsFactory,
    auth,
    liveHealth: true,
  })
  facade.on('*', () => {})
  const ws = FakeWs.instances[0]!
  ws.open()
  expect(ws.sent).toEqual([]) // nothing before identity: no base frame, and no blind opt-in
  ws.receive(identityFrame([{ name: 'health', live: true }]))
  expect(ws.sent).toEqual(['{"kinds":["health","health_stall"]}'])
})

test('a 0.5.0 backend never receives the opt-in — it would read `kinds` as a filter and starve the stream', () => {
  const auth = bearerSession()
  const facade = new HttpFacade({
    baseUrl: 'http://x',
    wsFactory: fakeWsFactory,
    auth,
    liveHealth: true,
  })
  facade.on('*', () => {})
  const ws = FakeWs.instances[0]!
  ws.open()
  ws.receive(identityFrame([{ name: 'talk', live: true }])) // no health seam
  ws.receive(identityFrame([{ name: 'health', live: true }])) // only the FIRST identity counts
  expect(ws.sent).toEqual([])
})

test('the opt-in keeps the base filter: the robot asks for the clean tier PLUS health', () => {
  const auth = bearerSession()
  const facade = new HttpFacade({
    baseUrl: 'http://x',
    wsFactory: fakeWsFactory,
    auth,
    subscribe: { tier: 'clean' },
    liveHealth: true,
  })
  facade.on('*', () => {})
  const ws = FakeWs.instances[0]!
  ws.open()
  ws.receive(identityFrame([{ name: 'health', live: true }]))
  expect(ws.sent).toEqual([
    '{"tier":"clean"}',
    '{"tier":"clean","kinds":["health","health_stall"]}',
  ])
})

test('health samples are remembered, never buffered as history', async () => {
  const { EventHub } = await import('./eventClient')
  const hub = new EventHub()
  hub.ingest(wireEvent('health', { tier: 'clean', data: { cpu: { usage_pct: 5 } } }))
  hub.ingest(wireEvent('nac'))
  expect(hub.buffer().map((e) => e.kind)).toEqual(['nac'])
  expect(hub.health?.data).toEqual({ cpu: { usage_pct: 5 } })
})

/** A wake source the test fires by hand, recording whether anyone is listening. */
function manualWake() {
  const state = { fire: null as (() => void) | null, subscriptions: 0 }
  const source: WakeSource = (wake) => {
    state.fire = wake
    state.subscriptions += 1
    return () => {
      state.fire = null
    }
  }
  return { state, source }
}

describe('waking the stream (tab visible again, back online)', () => {
  test('a pending backoff is skipped: wake reconnects at once', () => {
    vi.useFakeTimers()
    try {
      const { state, source: wakeSource } = manualWake()
      const source = new WsEventSource({
        resolveUrl: () => 'ws://t/ws',
        wsFactory: fakeWsFactory,
        wakeSource,
      })
      source.on('*', () => {})
      FakeWs.instances[0]!.open()
      FakeWs.instances[0]!.drop()
      expect(FakeWs.instances).toHaveLength(1) // waiting out the backoff
      state.fire!()
      expect(FakeWs.instances).toHaveLength(2)
      vi.advanceTimersByTime(10_000)
      expect(FakeWs.instances).toHaveLength(2) // the cancelled timer never fires a second socket
    } finally {
      vi.useRealTimers()
    }
  })

  test('a healthy socket is left alone; one silent past two heartbeats is replaced', () => {
    let now = 0
    const { state, source: wakeSource } = manualWake()
    const source = new WsEventSource({
      resolveUrl: () => 'ws://t/ws',
      wsFactory: fakeWsFactory,
      wakeSource,
      now: () => now,
    })
    source.on('*', () => {})
    const first = FakeWs.instances[0]!
    first.open()
    now = 20_000
    first.receive(wireEvent('heartbeat', { tier: 'clean' }))
    now = 40_000
    state.fire!()
    expect(FakeWs.instances).toHaveLength(1) // heard from 20 s ago: healthy
    now = 60_000
    state.fire!()
    expect(first.closed).toBe(true) // 40 s of silence: a laptop that slept
    expect(FakeWs.instances).toHaveLength(2)
  })

  test('a handshake in flight, or held credentials, are not disturbed', () => {
    const { state, source: wakeSource } = manualWake()
    const facade = new HttpFacade({
      wsFactory: fakeWsFactory,
      auth: bearerSession(null),
      wakeSource,
    })
    facade.on('*', () => {})
    expect(FakeWs.instances).toHaveLength(0)
    state.fire!()
    expect(FakeWs.instances).toHaveLength(0) // no token: still nothing to offer

    const source = new WsEventSource({
      resolveUrl: () => 'ws://t/ws',
      wsFactory: fakeWsFactory,
      wakeSource,
    })
    source.on('*', () => {})
    state.fire!()
    expect(FakeWs.instances).toHaveLength(1) // not yet open: let it finish
  })

  test('the wake source is subscribed while anyone listens, and released after', () => {
    const { state, source: wakeSource } = manualWake()
    const source = new WsEventSource({
      resolveUrl: () => 'ws://t/ws',
      wsFactory: fakeWsFactory,
      wakeSource,
    })
    const off = source.on('*', () => {})
    expect(state.fire).not.toBeNull()
    off()
    expect(state.fire).toBeNull()
  })
})

describe('stream gaps', () => {
  test('a reconnect after a loss is a gap; the first connection is not', () => {
    vi.useFakeTimers()
    try {
      const source = new WsEventSource({ resolveUrl: () => 'ws://t/ws', wsFactory: fakeWsFactory })
      let gaps = 0
      source.onGap(() => (gaps += 1))
      const off = source.on('*', () => {})
      FakeWs.instances[0]!.open()
      expect(gaps).toBe(0)
      FakeWs.instances[0]!.drop()
      vi.advanceTimersByTime(500)
      FakeWs.instances[1]!.open()
      expect(gaps).toBe(1)

      // the last subscriber leaving ends the stream; a new one starts fresh
      off()
      source.on('*', () => {})
      FakeWs.instances[2]!.open()
      expect(gaps).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })

  test('HttpFacade reports the gap to its consumers', () => {
    vi.useFakeTimers()
    try {
      const facade = new HttpFacade({ wsFactory: fakeWsFactory, auth: bearerSession() })
      let gaps = 0
      facade.onStreamGap(() => (gaps += 1))
      facade.on('*', () => {})
      FakeWs.instances[0]!.open()
      FakeWs.instances[0]!.drop()
      vi.advanceTimersByTime(500)
      FakeWs.instances[1]!.open()
      expect(gaps).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })
})

test('the browser wake source fires on becoming visible and on coming back online, not on hiding', () => {
  let woke = 0
  const off = browserWakeSource(() => (woke += 1))
  const visibility = vi.spyOn(document, 'visibilityState', 'get')
  try {
    visibility.mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(woke).toBe(0)
    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(woke).toBe(1)
    window.dispatchEvent(new Event('online'))
    expect(woke).toBe(2)
    off()
    window.dispatchEvent(new Event('online'))
    expect(woke).toBe(2)
  } finally {
    visibility.mockRestore()
  }
})

describe('the silence watchdog (a visible tab gets no wake signal)', () => {
  const quietWake: WakeSource = () => () => {}

  test('an open socket gone silent is replaced, and the reconnect counts as a gap', () => {
    vi.useFakeTimers()
    try {
      const source = new WsEventSource({
        resolveUrl: () => 'ws://t/ws',
        wsFactory: fakeWsFactory,
        wakeSource: quietWake,
      })
      let gaps = 0
      source.onGap(() => (gaps += 1))
      const off = source.on('*', () => {})
      const first = FakeWs.instances[0]!
      first.open()
      vi.advanceTimersByTime(30_000)
      first.receive(wireEvent('heartbeat', { tier: 'clean' }))
      vi.advanceTimersByTime(30_000)
      expect(FakeWs.instances).toHaveLength(1) // heard from 30 s ago: healthy
      vi.advanceTimersByTime(15_000)
      expect(first.closed).toBe(true)
      expect(FakeWs.instances).toHaveLength(2)
      FakeWs.instances[1]!.open()
      expect(gaps).toBe(1)

      off()
      expect(vi.getTimerCount()).toBe(0) // the watchdog leaves with the last subscriber
    } finally {
      vi.useRealTimers()
    }
  })

  test('it never cuts a reconnect backoff short', () => {
    vi.useFakeTimers()
    try {
      const source = new WsEventSource({
        resolveUrl: () => 'ws://t/ws',
        wsFactory: fakeWsFactory,
        wakeSource: quietWake,
      })
      source.on('*', () => {})
      // The server stays down: 0.5 + 1 + 2 + 4 s, then every 8 s.
      for (const delay of [500, 1_000, 2_000, 4_000, 8_000, 8_000, 8_000, 8_000]) {
        const count = FakeWs.instances.length
        FakeWs.instances[count - 1]!.drop()
        vi.advanceTimersByTime(delay - 1)
        expect(FakeWs.instances).toHaveLength(count)
        vi.advanceTimersByTime(1)
        expect(FakeWs.instances).toHaveLength(count + 1)
      }
    } finally {
      vi.useRealTimers()
    }
  })
})
