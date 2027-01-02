const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const ts = require('typescript');
const React = require('react');
const h = React.createElement;
const children = ({ children }) => h('div', null, children);
const link = ({ href, children }) => h('a', { href }, children);
function screen(path, ports) {
  const fileName = join(__dirname, '..', path);
  const { outputText } = ts.transpileModule(readFileSync(fileName, 'utf8'), {
    fileName, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  const exports = {};
  new Function('exports', 'require', outputText)(exports, id => {
    if (id === 'react/jsx-runtime' || id === 'react') return require(id);
    if (id === 'next/link') return { default: link, __esModule: true };
    assert.ok(Object.hasOwn(ports, id), 'unexpected port ' + id);
    return ports[id];
  });
  return exports.default ?? exports;
}

const { JSDOM } = require('jsdom');
test('pickup choices fail separately from the job table, with the same role guard', async t => {
  const dom = new JSDOM('<main></main>', { url: 'https://unit.invalid/dashboard/platform/jobs?organization=org' });
  Object.assign(global, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = require('react-dom/client');
  const host = document.querySelector('main');
  const root = createRoot(host);
  t.after(() => { React.act(() => root.unmount()); dom.window.close(); });
  let choices, table, reads = 0;
  const Screen = screen('features/platform/collect/screens/JobsPage.tsx', {
    '../../lib/page': { PlatformPage: children, can: (role,...keys) => keys.some(k=>role[k]), label: String, day: String, term: String },
    '../../lib/platformRequest': { listQuery: async () => { reads++; return choices; } },
    '../../lib/forms': { OpDrawer: ({ fields, trigger }) => h('button', { 'data-org': fields[0].defaultValue }, trigger) },
    '../../lib/ui': screen('features/platform/lib/ui.tsx', {'@/lib/utils':{cn:()=>''}}),
    '../../lib/view': { param:(sp,k)=>sp[k]||'', readTabbedList:async ({where,current,page}) => {
        assert.equal(current,'scheduled'); assert.equal(page,2);
        assert.deepEqual(where.OR.map(x=>(x.jobNumber||x.contactName||x.organization.name).contains), Array(3).fill('A & B'));
        return table;
      },
      TabbedTable: ({ data, row, params }) => {
        assert.deepEqual(params,{status:'scheduled',q:'A & B'});
        return data.ok ? h('table',null,h('tbody',null,data.items.map(row))) : h('span',null,'Table unavailable') },
      Td:'td', RowLink:link, Status:()=>null },
  });
  async function render(role, ok, listOK = true) {
    choices = ok ? {ok:true,data:{clientOrganizations:[{id:'org',name:'Example',sites:[]}],facilities:[]}} : {ok:false,error:'raw upstream text'};
    table = listOK ? {ok:true,items:(ok?['item','other']:['other','item']).map(id=>({id,jobNumber:id}))} : {ok:false};
    const page = await Screen({searchParams:Promise.resolve({organization:'org',q:'A & B',status:'scheduled',page:'2'})});
    const tree = await page.props.children(role);
    React.act(() => root.render(tree));
  }
  const manager = { canManageJobs:true };
  await render(manager,true);
  assert.equal(host.querySelector('[data-org]').dataset.org,'org');
  const field=host.querySelector('input[name=q]'), detail=host.querySelector('a');
  field.focus(); field.value='not submitted';
  await render(manager,false);
  const alert = host.querySelector('[role=alert]')?.textContent ?? '';
  assert.match(alert, /pickup request/i);
  assert.match(alert, /reload/i);
  assert.doesNotMatch(host.textContent,/raw upstream text/);
  assert.equal(host.querySelector('[data-org]'),null);
  assert.ok(host.querySelectorAll('a')[1]===detail,'row identity lost on reorder');
  assert.equal(host.querySelector('input[name=status]').value,'scheduled');
  assert.equal(detail.getAttribute('href'),'/dashboard/platform/jobs/item');
  assert.equal(document.activeElement,field); assert.equal(field.value,'not submitted');
  await render({},false);assert.equal(host.querySelector('[role=alert]'),null);
  await render({},true);assert.equal(host.querySelector('[data-org]'),null);
  await render({canManageClients:true},false,false);
  assert.ok(host.querySelector('[role=alert]'));assert.match(host.textContent,/Table unavailable/);
  await render({canManageClients:true},true,false);
  assert.equal(host.querySelector('[role=alert]'),null);
  assert.match(host.textContent,/Table unavailable/);
  assert.equal(host.querySelector('[data-org]').dataset.org,'org');
  await render(manager,true);
  assert.equal(host.querySelector('[role=alert]'),null);
  assert.equal(host.querySelector('[data-org]').dataset.org,'org');
  assert.equal(host.querySelector('input[name=q]'),field);assert.equal(reads,7);assert.equal(field.value,'not submitted');
});
