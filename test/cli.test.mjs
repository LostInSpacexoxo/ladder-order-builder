import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync, fork } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const args = [
  '--fixture',
  '--side',
  'buy',
  '--rungs',
  '3',
  '--qty',
  '0.003001',
  '--low',
  '59400',
  '--high',
  '60000',
  '--tif',
  'POST_ONLY',
]
const cli = (...args) =>
  spawnSync(process.execPath, ['--import', './test/offline.mjs', 'dist/cli.js', ...args], {
    encoding: 'utf8',
  })
test('CLI usage, fixture table, JSON and error codes', () => {
  assert.match(cli('--help').stdout, /--max-open-orders/)
  assert.equal(cli('--version').stdout, '0.1.0\n')
  const result = cli(...args)
  assert.equal(result.status, 0)
  assert.match(result.stdout, /Estimated total USD 179\.1/)
  assert.equal(JSON.parse(cli(...args, '--format', 'json').stdout).plan.dust, '0.000001')
  assert.equal(cli(...args, '--live').status, 1)
  assert.equal(cli(...args, '--qty', '1').status, 2)
  assert.equal(cli('--typo').status, 2)
  assert.equal(cli(...args, '--format', 'csv').status, 2)
  assert.equal(cli('cancel', '--symbol', 'BTC/USD').status, 2)
  assert.equal(cli('cancel', '--ledger', 'missing-test-ledger').status, 1)
  const offline = cli(...args.slice(1), '--exchange', 'gate', '--symbol', 'BTC/USDT')
  assert.equal(offline.status, 1)
  assert.match(offline.stderr, /Market data unavailable/)
})
for (const [signal, code] of [
  ['SIGINT', 130],
  ['SIGTERM', 143],
]) {
  test('CLI drains in-flight request after ' + signal, { timeout: 10000 }, async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'ladder-cli-')),
      ledger = join(dir, 'orders.json')
    t.after(() => rm(dir, { recursive: true, force: true }))
    const child = fork(
      'dist/cli.js',
      [
        '--exchange',
        'gate',
        '--symbol',
        'BTC/USDT',
        '--side',
        'buy',
        '--rungs',
        '3',
        '--qty',
        '0.3',
        '--low',
        '90',
        '--high',
        '92',
        '--live',
        '--ledger',
        ledger,
        '--format',
        'json',
      ],
      {
        execArgv: ['--import', './test/inflight.mjs'],
        silent: true,
        env: {
          ...process.env,
          GATE_API_KEY: 'test-placeholder',
          GATE_API_SECRET: 'test-placeholder',
        },
      },
    )
    t.after(() => child.kill())
    let stdout = ''
    child.stdout.on('data', (data) => {
      stdout += data
    })
    const closed = once(child, 'close')
    assert.deepEqual((await once(child, 'message'))[0], 'submitting')
    child.kill(signal)
    assert.equal((await closed)[0], code)
    assert.equal(JSON.parse(stdout).interrupted, true)
    const list = cli('cancel', '--ledger', ledger, '--format', 'json')
    assert.equal(list.status, 0)
    const { tracked } = JSON.parse(list.stdout)
    assert.equal(tracked.length, 1)
    assert.equal(tracked[0].orderId, 'in-flight')
    assert.equal(JSON.parse(await readFile(ledger)).orders[0].status, 'accepted')
  })
}
test('public smoke runner prints twelve JSON previews keylessly', () => {
  const run = spawnSync(
    process.execPath,
    ['--import', './test/smoke-mocks.mjs', 'scripts/smoke.mjs'],
    { encoding: 'utf8', env: {} },
  )
  assert.equal(run.status, 0, run.stderr)
  const rows = run.stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.equal(new Set(rows.map((r) => r.plan.exchange + '/' + r.plan.market)).size, 12)
  assert.ok(rows.every((r) => r.mode === 'dry-run' && r.tracked.length === 0))
})
test('README contains verbatim fixture output', async () => {
  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8')
  const result = cli(...args)
  assert.equal(result.status, 0)
  assert.ok(readme.includes('```text\n' + result.stdout + '```'))
})
