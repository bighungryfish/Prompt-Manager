const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = readFileSync(path.join(__dirname, '../dist/settings.js'), 'utf8');
const repo = 'bighungryfish/Prompt-Manager';
const name = 'Prompt-Manager-Windows-x64.zip';
const release = {tag_name:'v0.1.1', assets:[{name, state:'uploaded'}]};
class Control extends EventTarget {
  constructor(){ super(); this.value = ''; this.textContent = ''; }
  removeAttribute(name){ delete this[name]; }
}
function setup({native=true, installed='0.1.0', responses=[release]}={}) {
  const controls = new Map();
  const el = id => {
    if (!controls.has(id)) controls.set(id,new Control());
    return controls.get(id);
  };
  el('client-version').textContent = installed;
  const window = new EventTarget();
  const calls = [], urls = [];
  if(native) window.promptManagerUpdater = {
    prepare(tag){calls.push(tag);}, install(){calls.push('install');}
  };
  const context = {window,document:{getElementById:el,querySelector:()=>({content:repo})},
    navigator:{userAgent:'Windows'},AbortController,setTimeout,clearTimeout,pendingRecovery:null,
    async fetch(url){
      urls.push(url);
      const result=responses.shift();
      return typeof result==='number'?{status:result,ok:false}:{status:200,ok:true,json:async()=>result};
    }
  };
  vm.runInNewContext(source,context);
  const click = async id => {el(id).dispatchEvent(new Event('click'));await new Promise(r=>setImmediate(r));};
  const state = detail => window.dispatchEvent(new CustomEvent('pm-update',{detail}));
  return {el,window,context,click,state,calls,urls};
}

test('download, close settings, verify, guard unsaved draft, then install once',async()=>{
  const {el,context,click,state,calls,urls}=setup({responses:[403,release]});
  await click('check-update');
  assert.match(urls[1],/raw\.githubusercontent\.com/);
  assert.equal(el('apply-update').textContent,'下载更新');
  await click('apply-update');
  await click('apply-update');
  assert.deepEqual(calls,['v0.1.1']);
  state({state:'downloading',progress:42});
  assert.equal(el('update-download').value,42);
  el('settings-dialog').dispatchEvent(new Event('close'));
  state({state:'ready'});
  assert.equal(el('apply-update').textContent,'重启并更新');
  context.pendingRecovery={};
  await click('apply-update');
  assert.deepEqual(calls,['v0.1.1']);
  context.pendingRecovery=null;
  await click('apply-update');
  await click('apply-update');
  assert.deepEqual(calls,['v0.1.1','install']);
});

test('a failed download offers retry and an official manual link',async()=>{
  const {el,click,state,calls}=setup();
  await click('check-update');
  await click('apply-update');
  state({state:'error',message:'更新校验失败'});
  assert.equal(el('update-status').textContent,'更新校验失败');
  assert.equal(el('release-link').hidden,false);
  assert.equal(el('release-link').href,'https://github.com/'+repo+'/releases/download/v0.1.1/'+name);
  await click('apply-update');
  assert.deepEqual(calls,['v0.1.1','v0.1.1']);
});

test('browser, up-to-date client and pre-release have no native install action',async()=>{
  for (const options of [{native:false},{installed:'0.1.1'},{responses:[{...release,prerelease:true}]}]) {
    const {el,click,calls}=setup(options);
    await click('check-update');
    assert.equal(el('apply-update').hidden,true);
    assert.equal(calls.length,0);
    if(options.native===false) assert.equal(el('release-link').hidden,false);
  }
});

test('handoff to a system installer restores check controls',async()=>{
  const {el,click,state}=setup();
  await click('check-update');
  await click('apply-update');
  state({state:'ready',actionLabel:'打开系统安装器'});
  assert.equal(el('apply-update').textContent,'打开系统安装器');
  await click('apply-update');
  state({state:'handoff'});
  assert.equal(el('check-update').disabled,false);
  assert.equal(el('check-update').hidden,false);
  assert.equal(el('apply-update').hidden,true);
});
