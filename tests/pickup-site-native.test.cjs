// Offline DOM regression. Requires React 19, TypeScript and jsdom on the test runner's module path.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const { JSDOM } = require('jsdom')
const dom = new JSDOM('<form></form>')
global.window = dom.window
global.document = window.document
global.IS_REACT_ACT_ENVIRONMENT = true
const { act, createElement } = require('react')
const { createRoot } = require('react-dom/client')
const form = document.querySelector('form')
const root = createRoot(form)
test.after(() => { act(() => root.unmount()); dom.window.close() })

const read = file => fs.readFileSync('features/platform/' + file, 'utf8')
const source = read('lib/forms.tsx')
const jobs = read('collect/screens/JobsPage.tsx')
const specs = jobs.split('\n').filter(line => ['organizationId', 'siteId', 'type', 'facilityId'].some(k => line.includes(`{ name: '${k}',`)))
assert.equal(specs.length, 4)
const start = source.indexOf('export async function collect(')
const end = source.indexOf('function useSubmit(', start)
assert.ok(start >= 0 && end > start)
// Keep native select elements, React events, hooks, Field, Inputs and collect intact.
const js = ts.transpileModule(`
  import { createContext, useContext, useState } from 'react'
  const ZoneContext = createContext(null), zoneAbbr = () => '', Label = 'label', cn = () => '', selectClass = ''
  export function request(forOrg, orgs) { return [${specs.join('\n')}] }
  ${source.slice(start, end)}
`, { fileName: 'forms.tsx', compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
} }).outputText
const api = {}
Function('exports', 'require', js)(api, require)
const clients = ['a', 'b', 'c'].map(id => ({ id, name: id, sites: id === 'c' ? [] : [{ id: id + '1', city: id }] }))
let instance = 0
function mount(forOrg) {
  const fields = api.request(forOrg, {data: {clientOrganizations: clients, facilities: [{id: 'f', name: 'Facility'}]}})
  act(() => root.render(createElement(api.Inputs, {key: ++instance, fields, prefix: 'staffRequestJob'})))
  return () => api.collect(new window.FormData(form), fields)
}
const control = name => form.elements.namedItem(name)
const sites = () => Array.from(control('siteId').options, o => o.value)
const raw = () => Object.fromEntries(new window.FormData(form))
function select(name, value) {
  act(() => {
    const el = control(name)
    el.value = value
    assert.equal(el.value, value)
    el.dispatchEvent(new window.Event('change', {bubbles: true}))
  })
}
const reset = async () => act(async () => { form.reset(); await Promise.resolve() })

test('unknown client cannot silently submit the first organization, including after reset', async () => {
  const submit = mount('missing')
  assert.equal(raw().organizationId, '')
  assert.equal(form.checkValidity(), false)
  assert.deepEqual(sites(), [''])
  await assert.rejects(submit(), /client/i)
  select('organizationId', 'b')
  select('siteId', 'b1')
  assert.equal((await submit()).siteId, 'b1')
  await reset()
  assert.equal(raw().organizationId, '')
  assert.equal(form.checkValidity(), false)
  assert.deepEqual(sites(), [''])
})

test('native reset restores the original client and its own options, not the last client’s', async () => {
  const submit = mount('b')
  select('siteId', 'b1')
  select('organizationId', 'a')
  select('siteId', 'a1')
  await reset()
  assert.deepEqual(raw(), {organizationId: 'b', siteId: '', type: 'pickup', facilityId: ''})
  assert.deepEqual(sites(), ['', 'b1'])
  select('siteId', 'b1')
  assert.deepEqual(await submit(), raw())
})

test('switch clears only the site; normal default, no-site client and blank remain usable', async () => {
  const submit = mount('')
  assert.equal(raw().organizationId, 'a')
  select('siteId', 'a1')
  select('type', 'drop_off')
  select('facilityId', 'f')
  select('organizationId', 'b')
  assert.deepEqual(await submit(), {organizationId: 'b', siteId: '', type: 'drop_off', facilityId: 'f'})
  select('siteId', 'b1')
  select('organizationId', 'c')
  assert.deepEqual(sites(), [''])
  assert.deepEqual(await submit(), {organizationId: 'c', siteId: '', type: 'drop_off', facilityId: 'f'})
  await reset()
  assert.deepEqual(sites(), ['', 'a1'])
  assert.deepEqual(await submit(), {organizationId: 'a', siteId: '', type: 'pickup', facilityId: ''})
})

test('collect rejects a mismatched native pair even before React resynchronizes', async () => {
  const submit = mount('b')
  select('siteId', 'b1')
  control('organizationId').value = 'a'
  assert.equal(raw().siteId, 'b1')
  await assert.rejects(submit(), /saved site/i)
})
