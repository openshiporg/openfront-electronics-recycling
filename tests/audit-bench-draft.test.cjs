// Audit bench: what a technician typed survives a lost reply, a refusal or oversized photos, and pulled drives can be saved again.
// The real bench, inputs, pills and dashboard error page on React and jsdom. The server action is an in-memory job that refuses a
// repeated serial the way features/keystone/domain/process.ts does. No network or database.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const { JSDOM } = require('jsdom')
const dom = new JSDOM('<main></main>', { url: 'https://check.invalid/' })
const { window } = dom
Object.assign(global, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
const React = require('react')
const { createRoot } = require('react-dom/client')
const h = React.createElement
test.after(() => window.close())

const root = path.join(__dirname, '..')
function load(file, ports) {
  const { outputText } = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  })
  const out = {}
  Function('exports', 'require', outputText)(out, (id) => {
    if (/^react(\/|$)/.test(id)) return require(id)
    assert.ok(id in ports, `Unexpected import ${id}`)
    return ports[id]
  })
  return out
}
const utils = { '@/lib/utils': { cn: (...names) => names.filter((n) => typeof n === 'string').join(' ') } }
const plain = (tag) => ({ children, onClick, role }) => h(tag, { onClick, role }, children)
const server = {}
const { AuditBench } = load('features/platform/process/screens/AuditBench.tsx', {
  'next/navigation': { useRouter: () => ({ refresh: () => { server.refreshed++ } }) },
  '../../lib/actions': { runOperation: async (name, input) => server.run(name, input) },
  '@/components/ui/input': load('components/ui/input.tsx', utils),
  '@/components/ui/textarea': load('components/ui/textarea.tsx', utils),
  '../../lib/ui': load('features/platform/lib/ui.tsx', { ...utils, 'next/link': { __esModule: true, default: 'a' }, '../actions': {}, 'lucide-react': {} }),
})
const { ErrorBoundary } = load('features/dashboard/components/ErrorBoundary.tsx', {
  '@/components/ui/alert': { Alert: plain('div'), AlertTitle: plain('h1'), AlertDescription: plain('div') },
  '@/components/ui/button': { Button: plain('button') }, 'lucide-react': { AlertTriangle: () => null },
  '../lib/security': { safeErrorSummary: () => '' }, '@/features/dashboard/lib/security': { safeErrorSummary: () => '' },
})

/** `lose` drops the reply for a serial: 'before' the server saw it or 'after' it saved. `refuse` answers with a refusal. */
async function bench(t) {
  const job = { assets: [], sent: [], lose: {}, refuse: {}, confirm: true }
  Object.assign(server, { refreshed: 0, run: async (name, input) => {
    assert.equal(name, 'auditAsset')
    job.sent.push(input)
    const { serialNumber } = input
    if (job.lose[serialNumber] === 'before') throw new TypeError('Failed to fetch')
    if (job.refuse[serialNumber]) return { success: false, error: job.refuse[serialNumber] }
    const taken = serialNumber.trim() && job.assets.find((a) => a.serialNumber === serialNumber.trim())
    if (taken) return { success: false, error: `Serial ${serialNumber} is already recorded on this job as ${taken.assetNumber}.` }
    const asset = { ...input, serialNumber: serialNumber.trim(), id: `id-${job.assets.length + 1}`, assetNumber: `A-${job.assets.length + 1}` }
    job.assets.push(asset)
    if (job.lose[serialNumber] === 'after') throw new TypeError('Failed to fetch')
    return { success: true, error: null, data: asset }
  } })
  window.confirm = () => job.confirm
  t.mock.method(console, 'error', () => {})
  const mounted = createRoot(document.querySelector('main'), { onUncaughtError() {}, onCaughtError() {} })
  const act = (work) => React.act(async () => { work(); for (let i = 0; i < 12; i++) await new Promise((done) => setImmediate(done)) })
  t.after(() => act(() => mounted.unmount()))
  await act(() => mounted.render(h(ErrorBoundary, null, h(AuditBench, {
    jobId: 'job', containers: [{ id: 'pallet', label: 'Pallet' }], categories: [{ id: 'laptop', name: 'Laptop', dataBearingDefault: true }], cosmetic: [{ id: 'c1', label: 'C1' }], functional: [],
  }))))
  const text = () => document.body.textContent
  const fields = (label) => [...document.querySelectorAll('label')].filter((l) => l.textContent.trim().startsWith(label)).map((l) => l.querySelector('input, select, textarea'))
  const set = (node, value) => act(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), 'value').set.call(node, value)
    node.dispatchEvent(new window.Event(node.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })
  const button = (label) => [...document.querySelectorAll('button')].find((b) => b.textContent === label)
  const ui = {
    job, text, fields, button,
    value: (label) => fields(label)[0]?.value,
    fill: async (values) => { for (const [label, value] of Object.entries(values)) await set(fields(label)[0], value) },
    press: async (label) => { assert.ok(button(label), `no "${label}" in: ${text().slice(0, 200)}`); assert.equal(button(label).disabled, false, label); await act(() => button(label).click()) },
    drives: async (...serials) => {
      await act(() => fields('Storage pulled out')[0].click())
      for (const [i, serial] of serials.entries()) { await ui.press('Add pulled drive'); await set(document.querySelector(`[placeholder="Drive ${i + 1} serial"]`), serial) }
    },
    photos: (files) => act(() => {
      Object.defineProperty(fields('Photos')[0], 'files', { configurable: true, value: files })
      fields('Photos')[0].dispatchEvent(new window.Event('change', { bubbles: true }))
    }),
    kept: () => fields('Pulled drive for').map((f) => f.value),
    saved: () => job.assets.map((a) => a.serialNumber),
  }
  return ui
}
const LAPTOP = { Category: 'laptop', 'Serial number': 'LT-1', Manufacturer: 'Dell', Model: '5420', 'Client asset tag': 'TAG', 'Weight (lb)': '3.5', Cosmetic: 'c1', Specs: 'RAM: 16 GB', Location: 'R1', 'Test notes': 'Boots' }
const photo = (size) => ({ name: 'a.jpg', type: 'image/jpeg', size, arrayBuffer: async () => new ArrayBuffer(3) })

for (const when of ['before', 'after']) test(`reply lost ${when} the asset was saved: nothing typed is lost and saving again never records it twice`, async (t) => {
  const ui = await bench(t)
  await ui.fill(LAPTOP)
  await ui.drives('SSD-1')
  ui.job.lose['LT-1'] = when
  await ui.press('Save and next')
  assert.doesNotMatch(ui.text(), /Something went wrong/)
  assert.match(ui.text(), /may already be saved\. What you entered is still here/)
  for (const [label, value] of Object.entries(LAPTOP)) assert.equal(ui.value(label), value, label)
  assert.equal(document.querySelector('[placeholder="Drive 1 serial"]').value, 'SSD-1')
  assert.equal(document.querySelector('a[target=_blank]').getAttribute('href'), '/dashboard/platform/assets?job=job')
  assert.equal(server.refreshed, 0, 'a refresh with no connection reloads the page')
  delete ui.job.lose['LT-1']
  await ui.press('Save and next')
  assert.equal(ui.saved().filter((s) => s === 'LT-1').length, 1)
  if (when === 'before') assert.deepEqual(ui.saved(), ['LT-1', 'SSD-1'])
  else assert.match(ui.text(), /already recorded on this job as A-1/)
})

test('an asset without a serial asks for a check first, because the server cannot recognise a repeat', async (t) => {
  const ui = await bench(t)
  await ui.fill({ Model: 'Dock' })
  ui.job.lose[''] = 'after'
  await ui.press('Save and next')
  assert.match(ui.text(), /no serial number, so check the job’s assets before saving again/)
  assert.equal(ui.value('Model'), 'Dock')
})

test('a refused pulled drive is kept, corrected and saved with its original asset, job and location', async (t) => {
  const ui = await bench(t)
  await ui.fill(LAPTOP)
  await ui.drives('SSD-1', ' ', 'BAD')
  ui.job.refuse.BAD = 'Serial rejected.'
  await ui.press('Save and next')
  assert.match(ui.text(), /A-1 saved\. 1 of 2 pulled drive\(s\) not confirmed/)
  assert.match(ui.text(), /Serial rejected\./)
  assert.deepEqual(ui.kept(), ['BAD'])
  assert.equal(ui.value('Serial number'), '', 'the bench is ready for the next asset')
  await ui.fill({ Location: 'R2', Container: '', 'Pulled drive for': ' SSD-2 ' })
  await ui.press('Save pulled drives')
  assert.deepEqual(ui.job.sent.at(-1), { jobId: 'job', containerId: 'pallet', parentId: 'id-1', serialNumber: 'SSD-2', isDataBearing: true, model: 'Pulled drive', locationCode: 'R1' })
  assert.deepEqual(ui.kept(), [])
  assert.match(ui.text(), /1 pulled drive\(s\) saved/)
  assert.deepEqual(ui.saved(), ['LT-1', 'SSD-1', 'SSD-2'])
})

test('a connection lost among the drives keeps only the unconfirmed ones, through the next asset', async (t) => {
  const ui = await bench(t)
  await ui.fill(LAPTOP)
  await ui.drives('SSD-1', 'SSD-2', 'SSD-3')
  Object.assign(ui.job.lose, { 'SSD-2': 'after', 'SSD-3': 'before' })
  await ui.press('Save and next')
  assert.doesNotMatch(ui.text(), /Something went wrong/)
  assert.deepEqual(ui.kept(), ['SSD-2', 'SSD-3'])
  assert.equal(server.refreshed, 0)
  ui.job.lose = {}
  await ui.fill({ 'Serial number': 'LT-2' })
  await ui.press('Save and next')
  assert.deepEqual(ui.kept(), ['SSD-2', 'SSD-3'])
  await ui.press('Save pulled drives')
  assert.deepEqual(ui.saved().sort(), ['LT-1', 'LT-2', 'SSD-1', 'SSD-2', 'SSD-3'])
  assert.deepEqual(ui.kept(), ['SSD-2'])
  assert.match(ui.text(), /SSD-2 is already recorded on this job as A-3/)
  ui.job.confirm = false
  await ui.press('Remove from list')
  assert.deepEqual(ui.kept(), ['SSD-2'])
  ui.job.confirm = true
  await ui.press('Remove from list')
  assert.deepEqual(ui.kept(), [])
})

test('a kept drive with its serial cleared is not sent and does not hold back the others', async (t) => {
  const ui = await bench(t)
  await ui.fill(LAPTOP)
  await ui.drives('X-1', 'X-2')
  ui.job.refuse = { 'X-1': 'No.', 'X-2': 'No.' }
  await ui.press('Save and next')
  ui.job.refuse = {}
  await ui.fill({ 'Pulled drive for': ' ' })
  await ui.press('Save pulled drives')
  assert.deepEqual(ui.saved(), ['LT-1', 'X-2'])
  assert.equal(ui.kept().length, 1)
  assert.equal(ui.button('Save pulled drives').disabled, true)
})

test('photos over the request limit or unreadable are explained before anything is sent', async (t) => {
  const ui = await bench(t)
  await ui.fill(LAPTOP)
  await ui.photos(Array.from({ length: 4 }, () => photo(4 * 1024 * 1024)))
  await ui.press('Save and next')
  assert.match(ui.text(), /too large to send together/)
  await ui.photos([{ ...photo(3), arrayBuffer: async () => { throw new Error('gone') } }])
  await ui.press('Save and next')
  assert.match(ui.text(), /A photo could not be read/)
  assert.equal(ui.job.sent.length, 0)
  assert.equal(ui.value('Serial number'), 'LT-1')
  await ui.photos([photo(4 * 1024 * 1024), photo(4 * 1024 * 1024)])
  await ui.press('Save and next')
  assert.equal(ui.job.sent[0].photos.length, 2)
  assert.deepEqual(ui.saved(), ['LT-1'])
})

test('a normal save sends the same requests, clears for the next asset and refreshes; a refusal keeps the form', async (t) => {
  const ui = await bench(t)
  await ui.fill(LAPTOP)
  await ui.drives('SSD-1')
  ui.job.refuse['LT-1'] = 'JOB-1 is completed.'
  await ui.press('Save and next')
  assert.match(ui.text(), /JOB-1 is completed\./)
  assert.equal(ui.value('Serial number'), 'LT-1')
  assert.equal(ui.job.sent.length, 1)
  ui.job.refuse = {}
  await ui.press('Save and next')
  assert.deepEqual(ui.job.sent.slice(1), [
    { jobId: 'job', containerId: 'pallet', categoryId: 'laptop', serialNumber: 'LT-1', manufacturer: 'Dell', model: '5420', clientAssetTag: 'TAG', specs: { RAM: '16 GB' }, isDataBearing: true, storageRemoved: true, cosmeticGradeId: 'c1', functionalGradeId: null, testNotes: 'Boots', weight: 3.5, locationCode: 'R1', disposition: 'undecided', photos: [] },
    { jobId: 'job', containerId: 'pallet', parentId: 'id-1', serialNumber: 'SSD-1', isDataBearing: true, model: 'Pulled drive', locationCode: 'R1' },
  ])
  assert.match(ui.text(), /A-1 saved with 1 pulled drive\(s\)\./)
  assert.deepEqual([ui.value('Serial number'), ui.value('Location'), ui.value('Model'), server.refreshed, ui.kept().length], ['', 'R1', '5420', 1, 0])
})
