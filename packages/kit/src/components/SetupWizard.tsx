import { useState } from 'react'
import { useFacade } from '../facade/context'
import { FacadeError } from '../facade/http'
import type { ModelInfo, ProbeResult, SetupResult } from '../facade/types'
import { Panel, Stack, Cmd } from '../design/primitives'
import { ConnectionTest } from './ConnectionTest'
import { ModelPicker } from './ModelPicker'

/** pymaxim's console-token prefix (tunnel/keys.py CONSOLE_TOKEN_PREFIX); leader keys are generated without one. */
const CONSOLE_TOKEN_PREFIX = 'mxc_'
/** `http://name.local…` — mDNS names often also resolve to a public IPv6 address, which pymaxim refuses over http. */
const LOCAL_NAME_OVER_HTTP = /^http:\/\/[^/:]+\.local(?:[:/]|$)/i

/**
 * SetupWizard — first-run mesh↔cloud choice, test, save (reachy_mini_app.md
 * screen map; maxim_console.md inventory). Binds SETUP + PROBE + list_models;
 * writes config only through the facade (never hand-rolled JSON), and only
 * after a passing test. Consumer copy carries no Maxim jargon — one choice,
 * mesh vs cloud.
 *
 * The shell decides *when* to show this (first run = no resolvable placement,
 * or Settings → re-run); `onComplete` fires with the facade's SetupResult.
 * Both paths are test-before-save: mesh probes the leader URL, cloud runs the
 * cheap key probe (provider + key, no url) — Save unlocks on a passing test.
 */
export interface SetupWizardProps {
  onComplete?: (result: SetupResult) => void
}

type Screen = 'welcome' | 'mesh' | 'cloud' | 'done'

type SaveState =
  | { phase: 'idle' }
  | { phase: 'saving' }
  | { phase: 'unavailable'; detail: string }
  | { phase: 'error'; detail: string }

const DEFAULT_SESSION_BUDGET_USD = '5'

/**
 * The spend-cap field as a request value: `undefined` for an empty field (leave it out, so pymaxim
 * keeps its cap), `null` for anything that is not an amount above 0. A 0 would mean "no cap" (#73).
 */
function parseSpendCap(text: string): number | undefined | null {
  const trimmed = text.trim()
  if (trimmed === '') return undefined
  if (!/^(\d+\.?\d*|\.\d+)$/.test(trimmed)) return null
  const amount = Number(trimmed)
  return amount > 0 && Number.isFinite(amount) ? amount : null
}

export function SetupWizard({ onComplete }: SetupWizardProps) {
  const facade = useFacade()
  const [screen, setScreen] = useState<Screen>('welcome')
  const [save, setSave] = useState<SaveState>({ phase: 'idle' })
  const [result, setResult] = useState<SetupResult | null>(null)

  // mesh form
  const [leaderUrl, setLeaderUrl] = useState('')
  const [meshKey, setMeshKey] = useState('')
  const [probe, setProbe] = useState<ProbeResult | null>(null)

  // cloud form
  const [cloudModel, setCloudModel] = useState<ModelInfo | null>(null)
  const [cloudKey, setCloudKey] = useState('')
  const [budget, setBudget] = useState(DEFAULT_SESSION_BUDGET_USD)
  const [cloudProbe, setCloudProbe] = useState<ProbeResult | null>(null)
  const spendCap = parseSpendCap(budget)

  const finish = (setupResult: SetupResult) => {
    setResult(setupResult)
    setScreen('done')
    setSave({ phase: 'idle' })
    onComplete?.(setupResult)
  }

  const runSave = async (write: () => Promise<SetupResult>) => {
    setSave({ phase: 'saving' })
    try {
      finish(await write())
    } catch (error) {
      if (error instanceof FacadeError && error.status === 501) {
        setSave({ phase: 'unavailable', detail: error.detail })
      } else {
        setSave({ phase: 'error', detail: error instanceof Error ? error.message : String(error) })
      }
    }
  }

  if (screen === 'welcome') {
    return (
      <Stack>
        <h2 className="text-lg font-semibold text-scene-fg">Where should Maxim think?</h2>
        <button
          className="rounded-panel border border-edge bg-scene p-3 text-left text-scene-fg"
          onClick={() => setScreen('mesh')}
        >
          <span className="font-medium">Private &amp; free — use your own computer</span>
          <span className="block text-sm text-fg-muted">
            Run one command on a computer you own; Maxim connects to it.
          </span>
        </button>
        <button
          className="rounded-panel border border-edge bg-surface p-3 text-left text-fg"
          onClick={() => setScreen('cloud')}
        >
          <span className="font-medium">Easiest — connect a cloud key</span>
          <span className="block text-sm text-fg-muted">
            Paste an API key from a cloud provider. Costs per use.
          </span>
        </button>
      </Stack>
    )
  }

  if (screen === 'mesh') {
    return (
      <Stack>
        <h2 className="text-lg font-semibold text-scene-fg">Connect to your leader</h2>
        <p className="text-sm text-fg-muted">
          The leader is the computer that runs the model. You need two things from it: its address
          and its access key.
        </p>
        <label className="text-sm" htmlFor="setup-leader-url">
          Leader address
        </label>
        <input
          id="setup-leader-url"
          aria-describedby="setup-leader-url-help"
          className="w-80 rounded-panel border border-edge bg-bio px-2 py-1 text-sm text-fg"
          placeholder="http://192.168.1.20:8099/v1"
          value={leaderUrl}
          onChange={(e) => {
            setLeaderUrl(e.target.value)
            setProbe(null)
          }}
        />
        <div id="setup-leader-url-help" className="text-xs text-fg-muted">
          <p>
            <span className="font-medium">Same network:</span>{' '}
            <code className="font-mono">http://&lt;leader&apos;s IP&gt;:8099/v1</code>. Find the IP
            on the leader with <Cmd>ipconfig getifaddr en0</Cmd> (macOS) or <Cmd>hostname -I</Cmd>{' '}
            (Linux).
          </p>
          <p>
            <span className="font-medium">Over the internet:</span>{' '}
            <code className="font-mono">https://&lt;tunnel hostname&gt;/v1</code>. On the leader,{' '}
            <Cmd>maxim tunnel status</Cmd> lists the hostname.
          </p>
        </div>
        {LOCAL_NAME_OVER_HTTP.test(leaderUrl.trim()) && (
          <p role="status" className="text-xs text-warn">
            Use the leader&apos;s IP address instead of a <code className="font-mono">.local</code>{' '}
            name. On networks with IPv6, those names also resolve to a public address, which Maxim
            refuses over plain <code className="font-mono">http://</code>.
          </p>
        )}
        <label className="text-sm" htmlFor="setup-mesh-key">
          Leader access key
        </label>
        <input
          id="setup-mesh-key"
          type="password"
          aria-describedby="setup-mesh-key-help"
          className="w-80 rounded-panel border border-edge bg-bio px-2 py-1 text-sm text-fg"
          value={meshKey}
          onChange={(e) => {
            setMeshKey(e.target.value)
            setProbe(null)
          }}
        />
        <p id="setup-mesh-key-help" className="text-xs text-fg-muted">
          On the leader, run <Cmd>maxim tunnel key show</Cmd> and copy the value after{' '}
          <code className="font-mono">Key:</code>. Not the console token from{' '}
          <Cmd>maxim serve --show-token</Cmd>, which only signs a browser in.
        </p>
        {meshKey.trim().startsWith(CONSOLE_TOKEN_PREFIX) && (
          <p role="alert" className="text-xs text-err">
            That&apos;s a console token (from <Cmd>maxim serve --show-token</Cmd>
            ), not the leader&apos;s access key. On the leader, run <Cmd>
              maxim tunnel key show
            </Cmd>{' '}
            instead.
          </p>
        )}
        <ConnectionTest
          request={{ url: leaderUrl, api_key: meshKey === '' ? null : meshKey }}
          onResult={setProbe}
        />
        <SaveRow
          state={save}
          disabled={probe?.status !== 'ok'}
          disabledHint="Test the connection first — Save unlocks on a passing test."
          onSave={() =>
            void runSave(() => facade.setupMesh({ leader_url: leaderUrl, api_key: meshKey }))
          }
          onBack={() => setScreen('welcome')}
        />
      </Stack>
    )
  }

  if (screen === 'cloud') {
    return (
      <Stack>
        <h2 className="text-lg font-semibold text-scene-fg">Connect a cloud key</h2>
        <ModelPicker
          value={cloudModel?.name}
          onChange={(model) => {
            setCloudModel(model)
            setCloudProbe(null)
          }}
          filter={(model) => model.cloud}
        />
        <label className="text-sm" htmlFor="setup-cloud-key">
          API key
        </label>
        <input
          id="setup-cloud-key"
          type="password"
          className="w-80 rounded-panel border border-edge bg-bio px-2 py-1 text-sm text-fg"
          value={cloudKey}
          onChange={(e) => {
            setCloudKey(e.target.value)
            setCloudProbe(null)
          }}
        />
        <label className="text-sm" htmlFor="setup-budget">
          Spend cap per session (USD)
        </label>
        <input
          id="setup-budget"
          aria-describedby="setup-budget-help"
          aria-invalid={spendCap === null}
          // Not type="number": that reports text it cannot parse as '', the same as an empty field.
          type="text"
          inputMode="decimal"
          className="w-24 rounded-panel border border-edge bg-bio px-2 py-1 text-sm text-fg"
          value={budget}
          onChange={(e) => setBudget(e.target.value)}
        />
        <p id="setup-budget-help" className="text-xs text-fg-muted">
          Not a monthly limit: the count starts again with each new session. Set a monthly limit in
          your provider&apos;s billing settings. Leave this empty to keep the cap you already have,
          or $5 if you never set one.
        </p>
        {spendCap === null && (
          <p role="alert" className="text-xs text-err">
            Enter an amount above 0, such as 5 or 2.50, or leave it empty.
          </p>
        )}
        {cloudModel !== null && cloudKey !== '' && (
          <ConnectionTest
            request={{
              provider: cloudModel.backend,
              model: cloudModel.name,
              api_key: cloudKey,
            }}
            onResult={setCloudProbe}
          />
        )}
        <SaveRow
          state={save}
          // The cloud key probe returns 'warn' for an accepted-but-not-live-tested
          // key (outcome cloud_key_not_live_tested) — that unlocks Save; 'fail' locks.
          disabled={
            cloudModel === null ||
            cloudKey === '' ||
            spendCap === null ||
            (cloudProbe?.status !== 'ok' && cloudProbe?.status !== 'warn')
          }
          disabledHint={
            spendCap === null
              ? 'Fix the spend cap to save.'
              : 'Pick a model, paste your key, and test it — Save unlocks on a passing test.'
          }
          onSave={() =>
            void runSave(() =>
              facade.setupCloud({
                provider: cloudModel!.backend,
                profile: cloudModel!.name,
                api_key: cloudKey,
                // The contract's name; pymaxim stores it as `cloud.session_budget_usd`.
                ...(spendCap != null && { monthly_budget_usd: spendCap }),
              }),
            )
          }
          onBack={() => setScreen('welcome')}
        />
      </Stack>
    )
  }

  return (
    <Panel variant="scene">
      <p className="font-medium">
        {result?.ok ? '✓ Maxim is set up.' : 'Setup finished with a problem.'}
      </p>
      {result != null && <p className="text-sm text-fg-muted">{result.detail}</p>}
    </Panel>
  )
}

function SaveRow({
  state,
  disabled,
  disabledHint,
  onSave,
  onBack,
}: {
  state: SaveState
  disabled: boolean
  disabledHint: string
  onSave: () => void
  onBack: () => void
}) {
  return (
    <Stack className="gap-2">
      <div className="flex gap-2">
        <button className="text-sm text-fg-muted" onClick={onBack}>
          ← Back
        </button>
        <button
          className="rounded-panel border border-edge bg-scene px-3 py-1 text-sm text-scene-fg disabled:opacity-50"
          disabled={disabled || state.phase === 'saving'}
          onClick={onSave}
        >
          {state.phase === 'saving' ? 'Saving…' : 'Save'}
        </button>
      </div>
      {disabled && <p className="text-xs text-fg-muted">{disabledHint}</p>}
      {state.phase === 'unavailable' && (
        <p className="text-sm text-fg-muted">Saving isn’t available yet: {state.detail}</p>
      )}
      {state.phase === 'error' && <p className="text-sm text-err">Save failed: {state.detail}</p>}
    </Stack>
  )
}
