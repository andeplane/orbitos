import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createCore } from '../web/core.mjs'

const cli = fileURLToPath(new URL('../tools/headless.mjs', import.meta.url))

function workspace(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'orbit-test-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const path = join(cwd, 'state.json')
  function call(args, input, status = 0) {
    const result = spawnSync(process.execPath, [cli, '--workspace', path, ...args], {
      cwd, encoding: 'utf8', timeout: 180000, input,
    })
    assert.ifError(result.error)
    assert.equal(result.status, status, result.stderr)
    return status ? JSON.parse(result.stderr) : result.stdout
  }
  function get(id) {
    return JSON.parse(call(['object.get', JSON.stringify({ id })]))
  }
  return { path, call, get }
}

test('snapshot interchange, guarded writes and invalid input across processes', t => {
  const { path, call, get } = workspace(t)
  const core = createCore()
  core.run('object.create', { id: 'demo', title: 'Demo', type: 'note', body: 'From desktop' })
  const source = core.run('snapshot.export')
  call(['snapshot.import', '-'], JSON.stringify(source))
  assert.equal(get('demo').body, 'From desktop')
  call(['object.update', '{"id":"demo","body":"From CLI"}'])
  const raw = call(['snapshot.export'])
  const desktop = createCore(JSON.parse(raw))
  assert.equal(desktop.run('object.get', { id: 'demo' }).body, 'From CLI')
  const stale = call(['object.update', '{"id":"demo","body":"stale","expectedRevision":0}'], '', 1)
  assert.match(stale.error, /Revision conflict/)
  assert.ok(call(['snapshot.import', '-'], '{"version":1,"objects":[{}]}', 1).error)
  assert.equal(readFileSync(path, 'utf8'), raw)
  writeFileSync(path, 'corrupt')
  assert.ok(call(['object.list'], '', 1).error)
  assert.equal(readFileSync(path, 'utf8'), 'corrupt')
})

test('one stdio guest runs a task, edits via orbit and returns a file to a later process', t => {
  const { call, get } = workspace(t)
  const requests = [
    { id: 1, name: 'task.run', args: { id: 'probe' } },
    { id: 2, name: 'unknown' },
    { id: 3, name: 'linux.run', args: { command: `orbit object.update '{"id":"outlook","body":"Guest"}'` } },
    { id: 4, name: 'linux.export', args: { id: 'outlook' } },
    { id: 5, name: 'linux.run', args: { command: 'echo " file" >> /orbit/outlook.txt' } },
    { id: 6, name: 'linux.import', args: { id: 'outlook' } },
  ]
  const lines = call(['--stdio'], requests.map(r => JSON.stringify(r)).join('\n') + '\n')
  const replies = lines.trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(replies.map(r => r.id), [1, 2, 3, 4, 5, 6])
  assert.equal(replies[0].value?.status, 'done', lines)
  assert.match(replies[1].error, /Unknown command/)
  assert.equal(JSON.parse(replies[2].value).body, 'Guest')
  assert.equal(replies[3].value, '/orbit/outlook.txt')
  assert.equal(replies[4].value, '')
  assert.equal(replies[5].value.body, 'Guest file\n')
  assert.equal(get('outlook').body, 'Guest file\n')
  assert.equal(get('probe').cursor, 2)
  assert.match(get('machine').body, /^Linux orbit .*i686 GNU\/Linux/)
})
