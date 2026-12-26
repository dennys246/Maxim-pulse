import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import { FacadeProvider, MockFacade } from '../facade'
import { FacadeError } from '../facade/http'
import type { ModelInfo } from '../facade/types'
import { SetupWizard } from './SetupWizard'

const cloudModel: ModelInfo = {
  name: 'claude-sonnet-5',
  backend: 'anthropic',
  cloud: true,
  curated: true,
  downloaded: false,
  ready: true,
}

function renderWizard(facade: MockFacade, onComplete = vi.fn()) {
  render(
    <FacadeProvider facade={facade}>
      <SetupWizard onComplete={onComplete} />
    </FacadeProvider>,
  )
  return onComplete
}

test('welcome offers one jargon-free choice: mesh vs cloud', () => {
  renderWizard(new MockFacade())
  expect(screen.getByText(/Private & free/)).toBeInTheDocument()
  expect(screen.getByText(/connect a cloud key/i)).toBeInTheDocument()
  for (const jargon of ['lane', 'placement', 'profile', 'tier']) {
    expect(screen.queryByText(new RegExp(jargon, 'i'))).not.toBeInTheDocument()
  }
})

test('mesh path: Save is gated on a passing test, then writes through SETUP', async () => {
  const facade = new MockFacade()
  facade.probeResult = { status: 'ok', outcome: 'ok', message: 'leader reachable' }
  const onComplete = renderWizard(facade)

  await userEvent.click(screen.getByText(/Private & free/))
  await userEvent.type(screen.getByLabelText('Leader address'), 'http://leader:8099')
  await userEvent.type(screen.getByLabelText('Leader access key'), 'sekrit')
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()

  await userEvent.click(screen.getByRole('button', { name: 'Test connection' }))
  await screen.findByText(/leader reachable/)
  expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()

  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(await screen.findByText(/Maxim is set up/)).toBeInTheDocument()
  expect(facade.requests).toContainEqual({
    endpoint: '/api/setup/mesh',
    body: { leader_url: 'http://leader:8099', api_key: 'sekrit' },
  })
  expect(onComplete).toHaveBeenCalledWith(expect.objectContaining({ placement: 'mesh' }))
})

test('mesh path: says exactly where the address and the key come from', async () => {
  renderWizard(new MockFacade())
  await userEvent.click(screen.getByText(/Private & free/))
  const address = screen.getByLabelText('Leader address')
  expect(address).toHaveAccessibleDescription(/:8099\/v1.*maxim tunnel status/s)
  const key = screen.getByLabelText('Leader access key')
  expect(key).toHaveAccessibleDescription(/maxim tunnel key show.*Key:.*Not the console token/s)
})

test('mesh path: a pasted console token is called out before any test', async () => {
  renderWizard(new MockFacade())
  await userEvent.click(screen.getByText(/Private & free/))
  await userEvent.type(screen.getByLabelText('Leader access key'), 'sekrit-leader-key')
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  await userEvent.clear(screen.getByLabelText('Leader access key'))
  await userEvent.type(screen.getByLabelText('Leader access key'), 'mxc_' + 'a'.repeat(43))
  expect(screen.getByRole('alert')).toHaveTextContent(/console token.*maxim tunnel key show/s)
})

test('mesh path: an http .local address gets the use-the-IP hint', async () => {
  renderWizard(new MockFacade())
  await userEvent.click(screen.getByText(/Private & free/))
  const address = screen.getByLabelText('Leader address')
  await userEvent.type(address, 'http://big-mac-mini.local:8099/v1')
  expect(screen.getByRole('status')).toHaveTextContent(/IP address instead of a \.local/)
  await userEvent.clear(address)
  await userEvent.type(address, 'http://10.6.0.33:8099/v1')
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
  await userEvent.clear(address)
  await userEvent.type(address, 'https://leader.local/v1') // https is allowed to a public host
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
})

test('mesh path: a failing test keeps Save locked', async () => {
  const facade = new MockFacade()
  facade.probeResult = { status: 'fail', outcome: 'unreachable', message: 'no route' }
  renderWizard(facade)
  await userEvent.click(screen.getByText(/Private & free/))
  await userEvent.type(screen.getByLabelText('Leader address'), 'http://leader:8099')
  await userEvent.click(screen.getByRole('button', { name: 'Test connection' }))
  await screen.findByText(/no route/)
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
})

test('cloud path: key probe gates Save, then writes through SETUP with defaults', async () => {
  const facade = new MockFacade()
  facade.models = { groups: { cloud: [cloudModel] } }
  facade.probeResult = { status: 'ok', outcome: 'ok', message: 'key accepted' }
  const onComplete = renderWizard(facade)

  await userEvent.click(screen.getByText(/connect a cloud key/i))
  await userEvent.click(await screen.findByText('claude-sonnet-5'))
  await userEvent.type(screen.getByLabelText('API key'), 'sk-test')
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()

  await userEvent.click(screen.getByRole('button', { name: 'Test connection' }))
  await screen.findByText(/key accepted/)
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))

  expect(await screen.findByText(/Maxim is set up/)).toBeInTheDocument()
  expect(facade.requests).toContainEqual({
    endpoint: '/api/probe',
    body: { provider: 'anthropic', model: 'claude-sonnet-5', api_key: 'sk-test' },
  })
  expect(facade.requests).toContainEqual({
    endpoint: '/api/setup/cloud',
    body: {
      provider: 'anthropic',
      profile: 'claude-sonnet-5',
      api_key: 'sk-test',
      monthly_budget_usd: 5,
    },
  })
  expect(onComplete).toHaveBeenCalledWith(expect.objectContaining({ placement: 'cloud' }))
})

test('cloud path: warn (key accepted, not live-tested) unlocks Save; fail locks it', async () => {
  const facade = new MockFacade()
  facade.models = { groups: { cloud: [cloudModel] } }
  facade.probeResult = {
    status: 'warn',
    outcome: 'cloud_key_not_live_tested',
    message: 'Key accepted; live test pending.',
  }
  renderWizard(facade)
  await userEvent.click(screen.getByText(/connect a cloud key/i))
  await userEvent.click(await screen.findByText('claude-sonnet-5'))
  await userEvent.type(screen.getByLabelText('API key'), 'sk-test')
  await userEvent.click(screen.getByRole('button', { name: 'Test connection' }))
  await screen.findByText(/Key accepted/)
  expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()

  facade.probeResult = { status: 'fail', outcome: 'bad_key', message: 'key rejected' }
  await userEvent.click(screen.getByRole('button', { name: 'Test connection' }))
  await screen.findByText(/key rejected/)
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
})

test('SETUP 501 renders as pending, not an error', async () => {
  const facade = new MockFacade()
  facade.probeResult = { status: 'ok', outcome: 'ok', message: 'ok' }
  facade.setupMesh = vi
    .fn()
    .mockRejectedValue(new FacadeError(501, 'SETUP seam not landed', '/api/setup/mesh'))
  renderWizard(facade)
  await userEvent.click(screen.getByText(/Private & free/))
  await userEvent.type(screen.getByLabelText('Leader address'), 'http://leader:8099')
  await userEvent.click(screen.getByRole('button', { name: 'Test connection' }))
  await screen.findByText(/△|✓/)
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(await screen.findByText(/isn’t available yet/)).toBeInTheDocument()
  expect(screen.queryByText(/Save failed/)).not.toBeInTheDocument()
})

test('cloud path: the spend cap says it is per session, not monthly', async () => {
  renderWizard(new MockFacade())
  await userEvent.click(screen.getByText(/connect a cloud key/i))
  expect(screen.getByLabelText('Spend cap per session (USD)')).toHaveAccessibleDescription(
    /Not a monthly limit/,
  )
})

/** The cloud form with a model, a key and a passing test: only the spend cap decides Save. */
async function renderReadyCloudForm() {
  const facade = new MockFacade()
  facade.models = { groups: { cloud: [cloudModel] } }
  facade.probeResult = { status: 'ok', outcome: 'ok', message: 'key accepted' }
  renderWizard(facade)
  await userEvent.click(screen.getByText(/connect a cloud key/i))
  await userEvent.click(await screen.findByText('claude-sonnet-5'))
  await userEvent.type(screen.getByLabelText('API key'), 'sk-test')
  await userEvent.click(screen.getByRole('button', { name: 'Test connection' }))
  await screen.findByText(/key accepted/)
  return { facade, cap: screen.getByLabelText('Spend cap per session (USD)') }
}

const cloudSetupBody = (facade: MockFacade) =>
  facade.requests.find((request) => request.endpoint === '/api/setup/cloud')?.body

test('cloud path: an empty spend cap is left out of the request, never sent as 0 (#73)', async () => {
  const { facade, cap } = await renderReadyCloudForm()
  expect(cap).toHaveAccessibleDescription(/Leave this empty to keep the cap you already have/)
  await userEvent.clear(cap)
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  await screen.findByText(/Maxim is set up/)
  expect(cloudSetupBody(facade)).toStrictEqual({
    provider: 'anthropic',
    profile: 'claude-sonnet-5',
    api_key: 'sk-test',
  })
})

test.each([
  ['0', '0'],
  ['0.00', '0.00'],
  ['-1', '-1'],
  ['abc', 'abc'],
  ['2,50', '2,50'],
  ['1e', '1e'],
  ['400 digits', '9'.repeat(400)],
])('cloud path: a spend cap of %s locks Save and says why (#73)', async (_name, typed) => {
  const { cap } = await renderReadyCloudForm()
  await userEvent.clear(cap)
  await userEvent.click(cap)
  await userEvent.paste(typed)
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  expect(cap).toBeInvalid()
  expect(screen.getByRole('alert')).toHaveTextContent(/amount above 0/)
})

test.each([
  ['2.50', 2.5],
  ['.5', 0.5],
  [' 12 ', 12],
])('cloud path: a spend cap of %s is sent as %d (#73)', async (typed, sent) => {
  const { facade, cap } = await renderReadyCloudForm()
  await userEvent.clear(cap)
  await userEvent.type(cap, typed)
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  await screen.findByText(/Maxim is set up/)
  expect(cloudSetupBody(facade)).toHaveProperty('monthly_budget_usd', sent)
})
