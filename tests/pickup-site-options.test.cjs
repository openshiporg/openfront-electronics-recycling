// From repo root: node --test tests/pickup-site-options.test.cjs
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const read = path => fs.readFileSync(path, 'utf8')
function compile(source) {
  const result = ts.transpileModule(source, {
    fileName: 'fixture.tsx', reportDiagnostics: true,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  })
  assert.equal(result.diagnostics.length, 0)
  return result.outputText
}
const jsx = require('react/jsx-runtime')
const jobs = read('features/platform/collect/screens/JobsPage.tsx')
const forms = read('features/platform/lib/forms.tsx')
const specs = jobs.split('\n').filter(line => ['organizationId', 'siteId', 'type'].some(name => line.includes("{ name: '" + name + "',")))
assert.equal(specs.length, 3)
const start = forms.indexOf('function initialValue(')
const end = forms.indexOf('function useSubmit(', start)
assert.ok(start >= 0 && end > start)
const js = compile(forms.slice(start, end))
const clients = ['a', 'b', 'c'].map(id => ({ id, name: id, sites: id === 'c' ? [] : [{ id: id + '1', city: id }] }))

function request(forOrg = '') {
  const fields = vm.runInNewContext(compile('const fields = [' + specs.join('\n') + ']; fields'), {
    forOrg, orgs: { data: { clientOrganizations: clients } },
  })
  const exports = {}
  let selected = {}
  vm.runInNewContext(js, {
    exports, require(name) { assert.equal(name, 'react/jsx-runtime'); return jsx },
    useContext: () => null, ZoneContext: {}, zoneAbbr: () => '', selectClass: '',
    useState: () => [selected, update => { selected = update(selected) }],
  })
  return () => {
    const tree = exports.Inputs({ fields, prefix: 'staffRequestJob' })
    const [client, site, type] = tree.props.children.map(field => field.props.children)
    const values = element => element.props.children.flat().filter(Boolean).map(option => option.props.value)
    return {
      sites: Array.from(values(site)), types: Array.from(values(type)), key: site.key,
      choose: value => client.props.onChange?.({ target: { value } }),
    }
  }
}

test('initial client gets only its own sites plus the blank option', () => {
  assert.deepEqual(request()().sites, ['', 'a1'])
})
test('switching away from a preselected client refreshes the options and remounts the site control', () => {
  const render = request('b')
  const before = render()
  assert.deepEqual(before.sites, ['', 'b1'])
  before.choose('a')
  const after = render()
  assert.deepEqual(after.sites, ['', 'a1'])
  assert.notEqual(before.key, after.key)
})
test('a client without saved sites can still enter an address', () => {
  const render = request()
  render().choose('c')
  assert.deepEqual(render().sites, [''])
})
test('unrelated pickup types remain unchanged', () => {
  const render = request()
  render().choose('b')
  assert.deepEqual(render().types, ['pickup', 'drop_off'])
})
