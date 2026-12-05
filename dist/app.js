'use strict';
const key = 'promptbench.workspace.1';
const $ = id => document.getElementById(id);
const uid = () => crypto.randomUUID();
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const now = () => new Date().toISOString();
const noteText = version => `备注：${version.note||'未填写'}`;
function stamp(time){
  const date=new Date(time);
  if(!time||Number.isNaN(date.getTime()))return '时间未知';
  const pad=value=>String(value).padStart(2,'0');
  return `${date.getFullYear()}年${pad(date.getMonth()+1)}月${pad(date.getDate())}日 ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}
const rubric=[
  ['goal','目标清晰度','看任务和交付物','目标缺失','知道要做什么，交付物仍需猜测','明确要交付什么、怎样算完成'],
  ['instructions','指令完备度','看完成任务所需的信息','缺少必要输入，无法开始','可以开始，仍需补问关键条件','输入、约束和输出要求齐全'],
  ['execution','结构可执行性','看指令能否照做','要求冲突，无法执行','常规步骤可行，遇到冲突难以取舍','指令可直接执行，优先级清楚'],
  ['ambiguity','歧义控制','看关键术语和判断条件','核心要求有多种矛盾解读','个别模糊用词会影响结果','术语和条件明确，相似情形可一致判断'],
  ['robustness','稳健性','看异常输入如何处理','遇到缺失信息就无法继续','能识别异常，后续处理不清楚','明确何时追问、标记未知或跳过']
];
const rubricSource='https://github.com/linshenkx/prompt-optimizer/blob/ac64d661d8dc21d1e9e2685203e45315b430f140/packages/core/src/services/template/default-templates/evaluation/content.ts#L867-L876';
function promptItem(name,body=''){return {id:uid(),name,body,versions:[]};}
function seed(){
  const classify=promptItem('客服工单分类','你是一名客服质检员。阅读用户工单，判断问题类型与优先级。\n\n以 JSON 输出「问题类型」「优先级」和「判断依据」。依据只引用工单中的事实。');
  classify.review={body:classify.body,scale:100,scores:{goal:90,instructions:70,execution:80,ambiguity:50,robustness:40},note:'先补充高优先级的判定条件，再写清资料缺失时如何标记。',example:true};
  classify.versions.push({id:uid(),number:1,time:now(),title:classify.name,note:'初稿 · 确定分类字段',body:classify.body,review:structuredClone(classify.review)});
  const reply=promptItem('客服回复草稿','根据客户问题写一段简洁、礼貌的回复。明确下一步，避免承诺具体到账时间。');
  reply.versions.push({id:uid(),number:1,time:now(),title:reply.name,note:'客服回复的基础写法',body:reply.body,review:null});
  const writing=promptItem('会议行动项提取','提取会议记录中的行动项，列出任务、负责人和截止日期。缺失信息标为待确认。');
  const service={id:uid(),name:'工单处理'}, support={id:uid(),name:'客户沟通'}, meetings={id:uid(),name:'会议记录'};
  classify.moduleId=service.id;reply.moduleId=support.id;writing.moduleId=meetings.id;
  const projects=[{id:uid(),name:'客户体验',modules:[service,support],prompts:[classify,reply]},{id:uid(),name:'团队协作',modules:[meetings],prompts:[writing]}];
  return {projects,projectId:projects[0].id,promptId:classify.id};
}
const sharedStore=window.promptManagerStore;
const recoveryKey=key+'.pending';
let db, revision=0, savedJSON='', pendingRecovery=null;
if(sharedStore){
  try {
    const snapshot=JSON.parse(sharedStore.read());
    revision=snapshot.revision;
    if(revision){
      if(!Array.isArray(snapshot.data?.projects))throw new Error('工作区格式不正确');
      db=snapshot.data;savedJSON=JSON.stringify(db);
    }else{
      const legacy=localStorage.getItem(key);
      if(legacy!==null){
        db=JSON.parse(legacy);
        if(!Array.isArray(db?.projects))throw new Error('原有工作区无法迁移');
      }
    }
    pendingRecovery=JSON.parse(localStorage.getItem(recoveryKey));
  }catch(error){
    $('workspace').textContent='工作区读取失败：'+error.message;
    throw error;
  }
}else{
  try {db=JSON.parse(localStorage.getItem(key));}catch{}
}
if(!Array.isArray(db?.projects))db=seed();
db.deletedProjects??=[];
if(!db.sampleNamesUpdated){
  for(const proj of [...db.projects,...db.deletedProjects]){
    const sample=proj.prompts.find(p=>p.name==='会议行动项提取'&&p.cases?.some(c=>c.name==='设计评审'&&c.input==='小周周五前提交设计稿，测试时间另定。'));
    const module=proj.modules?.find(m=>m.id===sample?.moduleId&&m.name==='会议管理');
    if(module&&!proj.modules.some(m=>m.name==='会议记录'))module.name='会议记录';
  }
  db.sampleNamesUpdated=true;
}
for(const proj of db.projects){
  if(proj.modules)continue;
  proj.modules=[];
  if(proj.prompts.length){
    const migrated={id:uid(),name:'默认模块'};
    proj.modules.push(migrated);
    for(const item of proj.prompts)item.moduleId=migrated.id;
  }
}
db.branches??={};
for(const id of Object.keys(db.branches)){
  if(id.startsWith('archive-'))delete db.branches[id];
}
for(const proj of [...db.projects,...db.deletedProjects]){
  const prompts=proj.prompts.concat((proj.trash??[]).flatMap(entry=>entry.type==='module'?entry.prompts:[entry.item]));
  for(const p of prompts){
    delete p.archived;
    // Freeze names on older snapshots before a draft or its project tree is renamed.
    for(const v of p.versions){v.id??=uid();v.title??=p.name;}
    p.lastVersionNumber=Math.max(p.lastVersionNumber||0,...p.versions.map(v=>v.number));
  }
}
let tab='desk', timer, onSubmit;
const project=()=>db.projects.find(x=>x.id===db.projectId);
const prompt=()=>project()?.prompts.find(x=>x.id===db.promptId);
function save(){
  const json=JSON.stringify(db);
  if(!sharedStore){
    try{localStorage.setItem(key,json);}catch{$('storage-state').textContent='存储不可用 · 仅本次会话';}
    return;
  }
  if(pendingRecovery || json===savedJSON)return;
  try{
    const next=sharedStore.write(revision,json);
    if(next===-1)throw new Error('工作区已被其他客户端更新');
    if(next!==revision+1)throw new Error('工作区未能确认保存');
    revision=next;savedJSON=json;
  }catch(error){
    pendingRecovery={revision,json};
    try{localStorage.setItem(recoveryKey,JSON.stringify(pendingRecovery));}catch{}
    showRecovery(error.message);
  }
}
function showRecovery(reason){
  $('storage-state').textContent='有待处理的本地修改';
  $('sync-reason').textContent=reason+'。你可以复制本地修改，再加载最新工作区。';
  const local=JSON.parse(pendingRecovery.json);
  const item=local.projects.find(p=>p.id===local.projectId)?.prompts.find(p=>p.id===local.promptId);
  $('sync-draft').value=item?.body??'';
  $('sync-json').value=pendingRecovery.json;
  if(!$('sync-dialog').open)$('sync-dialog').showModal();
}
function loadShared(){
  const snapshot=JSON.parse(sharedStore.read());
  if(!Array.isArray(snapshot.data?.projects))throw new Error('共享工作区尚未初始化');
  const caret=activeEditor?.position();
  const samePrompt=db.promptId===snapshot.data.promptId;
  db=snapshot.data;revision=snapshot.revision;savedJSON=JSON.stringify(db);
  render();
  if(samePrompt && caret)activeEditor?.restorePosition(caret);
}
$('sync-dialog').addEventListener('cancel',e=>e.preventDefault());
function resolveRecovery(retry){
  try{
    if(retry && sharedStore.write(pendingRecovery.revision,pendingRecovery.json)===-1){
      $('sync-reason').textContent='共享工作区已更新。请复制要保留的修改，再加载最新工作区。';return;
    }
    // Other open dialogs can hold references to the previous revision.
    for(const dialog of document.querySelectorAll('dialog[open]'))if(dialog.id!=='sync-dialog')dialog.close();
    loadShared();localStorage.removeItem(recoveryKey);pendingRecovery=null;
    $('sync-dialog').close();$('storage-state').textContent='';
  }catch(error){$('sync-reason').textContent=error.message;}
}
$('sync-latest').onclick=()=>resolveRecovery(false);
$('sync-retry').onclick=()=>resolveRecovery(true);
function notify(message){$('notice').textContent=message;$('notice').hidden=false;clearTimeout(timer);timer=setTimeout(()=>$('notice').hidden=true,2600);}
function button(label,action,cls='secondary',extra=''){return `<button class="${cls}" data-do="${action}" ${extra}>${label}</button>`;}

function formField(label,name,value='',multiline=false,required=true){
  const attr=`name="${name}" ${required?'required':''}`;
  return `<label class="field">${label}${multiline?`<textarea ${attr}>${escape(value)}</textarea>`:`<input ${attr} value="${escape(value)}">`}</label>`;
}
function modal(title,fields,submit,handler,readonly=false){
  $('dialog-title').textContent=title;$('dialog-fields').innerHTML=fields;$('submit').textContent=submit;$('cancel').hidden=readonly;onSubmit=handler;$('dialog').showModal();
  $('dialog-fields').querySelector('input,textarea,select')?.focus();
}
$('cancel').onclick=()=>$('dialog').close();
$('dialog-form').onsubmit=e=>{
  e.preventDefault();const data=Object.fromEntries(new FormData(e.target));for(const k of Object.keys(data))data[k]=data[k].trim();
  if([...e.target.querySelectorAll('[required]')].some(x=>!x.value.trim())){notify('请填写必填内容');return;}
  if(onSubmit?.(data)===false)return;
  $('dialog').close();save();render();
};
function reviewFor(p){return p.review?.body===p.body?p.review:null;}
function percentage(review,key){
  const value=review?.scores?.[key],scale=review?.scale??10;
  return Number.isFinite(value)&&value>=0&&value<=scale?(scale===100?value:value*10):null;
}
function editReview(p){
  if(!reviewFor(p))p.review={body:p.body,scale:100,scores:{},note:''};
  else if(p.review.scale!==100){
    const scores={};
    for(const [key] of rubric){const value=percentage(p.review,key);if(value!==null)scores[key]=value;}
    p.review.scores=scores;p.review.scale=100;
  }
  delete p.review.example;
  return p.review;
}
function grade(review){
  const values=rubric.map(([key])=>percentage(review,key)).filter(n=>n!==null);
  const total=values.length===rubric.length?Number((values.reduce((a,b)=>a+b,0)/values.length).toFixed(2)):null;
  return {count:values.length,total};
}
function gradeText(review){
  const g=grade(review);
  return g.total===null?(g.count?`已评 ${g.count} / 5 项`:'未评分'):`${g.total} / 100`;
}
function panel(p){
  const r=reviewFor(p),g=grade(r);
  const rows=rubric.map(([key,title,basis,low,mid,high])=>{
    return `<div class="rubric-row"><div><label for="score-${key}">${title}</label><small id="basis-${key}">${basis}。<strong>0 分</strong> ${low}。<strong>50 分</strong> ${mid}。<strong>100 分</strong> ${high}。</small></div><input id="score-${key}" type="number" inputmode="decimal" min="0" max="100" step="any" placeholder="待评" aria-describedby="basis-${key}" data-dimension="${key}" value="${percentage(r,key)??''}"></div>`;
  }).join('');
  return `<div class="score-overview"><div><small>总分 · 五项平均</small><strong id="total">${g.total??'—'} <small>/ 100</small></strong></div><small id="progress" role="status">${r?.example?'示例评分 · ':''}已评 ${g.count} / 5 项</small></div><div class="rubric-list">${rows}</div>
  <div class="field review-note"><label for="review-note">修改建议</label><textarea id="review-note" rows="2" placeholder="写下下一版要改的句子和改法…">${escape(r?.note||'')}</textarea></div>`;
}
let activeEditor=null,selectedSnapshot=null;
function snapshotOptions(p){
  const groups=[],available=new Map();
  for(const proj of db.projects){
    for(const item of proj.prompts){
      if(!item.versions.length)continue;
      const path=pbComparePath(proj,item);
      const options=item.versions.map(version=>{
        const key=JSON.stringify([proj.id,item.id,version.id]);
        const snapshot={key,version,path,name:version.title||item.name};
        available.set(key,snapshot);
        return snapshot;
      });
      groups.push({path,options});
    }
  }
  const remembered=p.compare?.source,latest=p.versions[0];
  const fallback=latest?JSON.stringify([db.projectId,p.id,latest.id]):'';
  const current=available.has(remembered)?remembered:remembered==null?fallback:'';
  const html=groups.map(({path,options})=>`<optgroup label="${escape(path)}">${options.map(({key,version,name})=>`<option value="${escape(key)}" ${key===current?'selected':''}>${escape(name)} · ${escape(stamp(version.time))}</option>`).join('')}</optgroup>`).join('');
  return {available,current,html};
}
let sources=new Map();
function desk(p){
  const {available,current,html}=snapshotOptions(p);sources=available;selectedSnapshot=available.get(current)??null;
  const expanded=p.compare?.expanded===true;
  return `<div class="studio"><section class="panel writing-pane ${expanded?'':'is-solo'}">
    <div class="panelhead"><h2>正文编辑器</h2><div class="editor-switches">
      <button type="button" id="copy-prompt" title="复制正文" aria-label="复制正文"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="8" width="12" height="13" rx="2"/><path d="M15 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg></button>
      <label class="markdown-option"><input type="checkbox" id="toggle-markdown" aria-controls="merge-editor">Markdown 预览</label>
      <label><input type="checkbox" data-compare-highlight ${p.compare?.highlight!==false?'checked':''}>高亮差异</label>
      <label><input type="checkbox" data-collapse ${p.compare?.collapse?'checked':''}>折叠相同行</label>
      <button type="button" data-toggle-compare aria-expanded="${expanded}" aria-controls="merge-editor">${expanded?'收起对照':'展开对照'}</button></div></div>
    <div class="compare-region"><div class="editor-labels"><div><label class="editor-role">当前草稿 <small>可编辑</small></label><strong>${escape(p.name)}</strong></div>
    <div><label class="editor-role" for="source-select">对照版本 <small>只读</small></label><select id="source-select" data-compare-source ${html?'':'disabled'}><option value="" ${current?'':'selected'}>${html?'选择已保存版本':'暂无已保存版本'}</option>${html}</select></div></div>
    <div class="editor-surface"><div id="merge-editor" class="merge-host" aria-label="正文与已保存版本"></div></div>
    <div id="compare-divider" role="separator" tabindex="0" aria-label="当前草稿栏宽度" aria-orientation="vertical" aria-controls="merge-editor" aria-valuemin="20" aria-valuemax="80" aria-valuenow="50" title="左右拖动调整栏宽"></div></div>
    <div class="editor-footer"><div><span id="chars"></span> · 草稿自动保存</div><span id="fold-status" role="status"></span><span data-compare-status id="diff-stat"></span></div>
    <details class="source-info" id="source-info"><summary>对照版本信息</summary><div id="source-path"></div><p id="source-note"></p></details>
  </section></div>`;
}
function openReview(p) {
  $('review-name').textContent = p.name;
  $('review-body').textContent = p.body || '当前草稿为空';
  $('evaluation').innerHTML = panel(p);
  $('rubric-source').href = rubricSource;
  $('review-dialog').showModal();
  $('review-body').scrollTop = 0;
  document.querySelector('.review-scoring').scrollTop = 0;
}
$('review-done').onclick = () => {
  const invalid = $('evaluation').querySelector('input:invalid');
  if (invalid) { invalid.reportValidity(); invalid.focus(); return; }
  $('review-dialog').close();
};
$('review-dialog').addEventListener('close', () => {
  $('evaluation').replaceChildren();
  $('review-body').textContent = '';
});
function referenceText(){return selectedSnapshot?versionBody(selectedSnapshot.version):'';}
function updateEditorFooter(p){
  $('chars').textContent=`${Array.from(p.body).length} 字`;
  if(!p.compare?.expanded)return;
  if(!selectedSnapshot){$('diff-stat').textContent='尚未选择对照版本';return;}
  const {added,deleted}=gitLineRows(referenceText(),p.body);
  $('diff-stat').innerHTML=added||deleted?`<span class="add-stat">+${added} 行</span>　<span class="del-stat">−${deleted} 行</span>`:'两份正文完全相同';
}
function updateReferenceControls(){
  const exists=!!selectedSnapshot;
  document.querySelector('[data-compare-highlight]').disabled=!exists;
  document.querySelector('[data-collapse]').disabled=!exists;
  $('source-info').hidden=!exists;
  $('source-path').textContent=exists?`${selectedSnapshot.path} · ${stamp(selectedSnapshot.version.time)}`:'';
  $('source-note').textContent=exists?noteText(selectedSnapshot.version):'';
}
async function copyDraft(text){
  if(navigator.clipboard){
    await navigator.clipboard.writeText(text);
    return;
  }
  // Local HTTP deployments may lack the Async Clipboard API.
  const previous=document.activeElement;
  const field=document.createElement('textarea');
  field.value=text;
  field.readOnly=true;
  field.style.cssText='position:fixed;left:0;top:0;opacity:0';
  document.body.append(field);
  try {
    field.select();
    if(!document.execCommand('copy')) throw new Error('Clipboard unavailable');
  } finally {field.remove();previous?.focus({preventScroll:true});}
}
function mountDivider(){
  const divider=$('compare-divider'), region=divider.parentElement;
  let percent=50, grabOffset=0;
  function resize(value){
    percent=Math.max(20,Math.min(80,value));
    region.style.setProperty('--draft-width',percent+'cqi');
    divider.setAttribute('aria-valuenow',String(Math.round(percent)));
  }
  function remember(){db.compareSplit=percent;save();}
  resize(Number.isFinite(db.compareSplit)?db.compareSplit:50);
  divider.onpointerdown=e=>{
    if(!e.isPrimary || e.button!==0)return;
    grabOffset=e.clientX-region.getBoundingClientRect().left-region.clientWidth*percent/100;
    divider.setPointerCapture(e.pointerId);
    divider.focus({preventScroll:true});e.preventDefault();
  };
  divider.onpointermove=e=>{
    if(!divider.hasPointerCapture(e.pointerId))return;
    const rect=region.getBoundingClientRect();
    resize(100*(e.clientX-rect.left-grabOffset)/rect.width);
  };
  divider.onlostpointercapture=remember;
  divider.onkeydown=e=>{
    const targets={ArrowLeft:percent-2,ArrowRight:percent+2,Home:20,End:80};
    if(!Object.hasOwn(targets,e.key))return;
    e.preventDefault();resize(targets[e.key]);remember();
  };
}
function mountDesk(p){
  mountDivider();
  updateReferenceControls();updateEditorFooter(p);
  const toggle = $('toggle-markdown');
  const copy = $('copy-prompt');
  function syncToggle(){
    toggle.disabled=!!p.compare?.expanded;
    toggle.checked=!toggle.disabled && !!p.markdownPreview;
  }
  toggle.onchange=()=>{
    p.markdownPreview=toggle.checked;
    activeEditor.setFormatted(toggle.checked);
    save();
  };
  copy.disabled=!p.body;
  copy.onclick=async ()=>{
    try {await copyDraft(p.body);notify('已复制提示词正文');}
    catch {notify('复制失败，请检查剪贴板权限');}
  };
  syncToggle();
  activeEditor=window.PromptMerge.mount($('merge-editor'),{
    formatted:toggle.checked,
    draft:p.body,reference:referenceText(),hasReference:!!selectedSnapshot,expanded:p.compare?.expanded===true,
    highlight:p.compare?.highlight!==false,collapse:!!p.compare?.collapse,
    onFoldStatus(message){$('fold-status').textContent=message;},
    onChange(text){
      if(p.body===text)return;
      p.body=text;
      copy.disabled=!text;
      updateEditorFooter(p);save();
    }
  });
  document.querySelector('[data-toggle-compare]').onclick=event=>{
    const button=event.currentTarget;
    p.compare??={};
    const expanded=p.compare.expanded=!p.compare.expanded;
    button.closest('.writing-pane').classList.toggle('is-solo',!expanded);
    button.setAttribute('aria-expanded',String(expanded));
    button.textContent=expanded?'收起对照':'展开对照';
    syncToggle();
    activeEditor.setFormatted(toggle.checked);
    activeEditor.setExpanded(expanded);
    updateEditorFooter(p);save();
  };
}
document.addEventListener('change',event=>{
  const field=event.target;
  if(!field.matches('[data-compare-source],[data-compare-highlight],[data-collapse]')||!activeEditor)return;
  const p=prompt();p.compare??={};
  if(field.matches('[data-compare-source]')){
    p.compare.source=field.value;selectedSnapshot=sources.get(field.value)??null;
    activeEditor.setReference(referenceText(),!!selectedSnapshot);
    updateReferenceControls();updateEditorFooter(p);
  }else if(field.matches('[data-collapse]'))p.compare.collapse=field.checked;
  else p.compare.highlight=field.checked;
  activeEditor.setDisplay(p.compare.highlight!==false,!!p.compare.collapse);save();
});

function pbComparePath(project, prompt) {
  const module = project.modules?.find(item => item.id === prompt.moduleId);
  return [project.name, module?.name || '未分组', prompt.name].join(' / ');
}

function gitLineRows(before, after) {
  function splitLines(source) {
    const lines = [];
    let start = 0;
    while (start < source.length) {
      const lf = source.indexOf('\n', start);
      const hasLF = lf !== -1;
      const end = hasLF ? lf : source.length;
      lines.push({ number: lines.length + 1, text: source.slice(start, end), hasLF });
      start = end + 1;
    }
    return lines;
  }

  const left = splitLines(before);
  const right = splitLines(after);
  function equal(i, j) {
    return left[i].hasLF === right[j].hasLF && left[i].text === right[j].text;
  }

  let start = 0;
  let leftEnd = left.length;
  let rightEnd = right.length;
  while (start < leftEnd && start < rightEnd && equal(start, start)) start++;
  while (start < leftEnd && start < rightEnd && equal(leftEnd - 1, rightEnd - 1)) {
    leftEnd--;
    rightEnd--;
  }

  // At edit distance d, slot s represents diagonal x - y = 2*s - d.
  // An insertion comes from slot s, a deletion from slot s - 1.
  function fromInsertion(previous, slot) {
    return slot === 0 ||
      (slot < previous.length && previous[slot - 1] < previous[slot]);
  }

  function middleMatches() {
    const n = leftEnd - start;
    const m = rightEnd - start;
    if (!n || !m) return [];

    // Limit trace storage to about 2 MiB and cap repeated line comparisons.
    const maxDistance = 1000;
    let comparisonsLeft = 2000000;
    if (Math.abs(n - m) > maxDistance) return null;

    // Prefix trimming guarantees no initial diagonal run in the middle.
    const trace = [Int32Array.of(0)];
    for (let d = 1; d <= Math.min(n + m, maxDistance); d++) {
      const previous = trace[d - 1];
      const frontier = new Int32Array(d + 1);
      trace.push(frontier);
      for (let slot = 0; slot <= d; slot++) {
        let x = fromInsertion(previous, slot) ? previous[slot] : previous[slot - 1] + 1;
        let y = x - (2 * slot - d);
        while (x < n && y < m) {
          if (comparisonsLeft-- === 0) return null;
          if (!equal(start + x, start + y)) break;
          x++;
          y++;
        }
        frontier[slot] = x;
        if (x !== n || y !== m) continue;

        // Walk the same predecessor choices backward, recording diagonal runs.
        const runs = [];
        for (let depth = d; depth > 0; depth--) {
          const prior = trace[depth - 1];
          const insertion = fromInsertion(prior, slot);
          const priorSlot = insertion ? slot : slot - 1;
          const priorX = prior[priorSlot];
          const priorY = priorX - (2 * priorSlot - (depth - 1));
          const runX = priorX + (insertion ? 0 : 1);
          const runY = priorY + (insertion ? 1 : 0);
          if (x > runX) runs.push({ i: start + runX, j: start + runY, length: x - runX });
          x = priorX;
          slot = priorSlot;
        }
        return runs.reverse();
      }
    }
    return null;
  }

  const rows = [];
  let added = 0;
  let deleted = 0;
  let i = 0;
  let j = 0;

  function emitSame(count) {
    for (let k = 0; k < count; k++) {
      rows.push({ left: left[i++], right: right[j++], kind: 'same' });
    }
  }

  function emitHunk(toLeft, toRight) {
    deleted += toLeft - i;
    added += toRight - j;
    while (i < toLeft && j < toRight) {
      rows.push({ left: left[i++], right: right[j++], kind: 'change' });
    }
    while (i < toLeft) rows.push({ left: left[i++], right: null, kind: 'delete' });
    while (j < toRight) rows.push({ left: null, right: right[j++], kind: 'add' });
  }

  const runs = middleMatches();
  emitSame(start);
  if (runs) {
    for (const run of runs) {
      emitHunk(run.i, run.j);
      emitSame(run.length);
    }
  }
  // On budget exhaustion, display the unresolved middle as a single hunk.
  emitHunk(leftEnd, rightEnd);
  emitSame(left.length - leftEnd);
  return { rows, added, deleted, coarse: runs === null };
}

function versionBody(v){return v.body??v.run?.body??'';}
function records(p){
  const rows=p.versions.map(v=>{
    const title=v.title||p.name,attrs=`data-version="${escape(v.id)}"`;
    return `<div class="record version-row"><div class="version-heading"><strong>${escape(title)}</strong>${nodeActions('version','version-'+v.id,title+'（'+stamp(v.time)+'）',attrs)}</div><div class="saved-note">${escape(noteText(v))}</div><div class="muted">保存于 ${escape(stamp(v.time))} · ${gradeText(v.review)}</div><div class="version-tools">${button('查看版本','viewVersion','secondary',attrs)}${button('用于新草稿','reuseVersion','quiet',attrs)}</div></div>`;
  }).join('');
  return `<section class="panel"><div class="panelhead"><h2>版本存档</h2><small>${p.versions.length} 个版本</small></div>${rows||'<div class="empty">保存第一个版本后，可在这里回看正文、评分和修改说明。</div>'}</section>`;
}
function versionDetail(v){
  const r=v.review;
  return `<p class="muted">${escape(stamp(v.time))} · ${gradeText(r)}</p><p class="saved-note">${escape(noteText(v))}</p><div class="snapshot"><b>提示词正文</b><pre class="version-copy">${escape(versionBody(v))}</pre></div>`+
    (r?`<div class="snapshot"><b>${r.example?'示例评分':'分项评分'}</b>${rubric.map(([key,title])=>`<div class="grade-line">${title}<span>${percentage(r,key)??'—'} / 100</span></div>`).join('')}</div><p>修改建议 · ${escape(r.note||'未填写')}</p>`:v.run?`<p class="muted">旧版存档，尚无五维评分。${v.run.score?'原回答评分为 '+escape(v.run.score)+' / 5。':''}</p>`:'');
}
function branch(id,label,children,type,attrs=''){
  const open=db.branches[id]??true;
  const controls=nodeActions(type,id,label,attrs);
  return `<div class="branch branch-${type}"><details data-branch="${id}" ${open?'open':''}><summary><span class="branch-icon" aria-hidden="true"></span><span>${escape(label)}</span></summary><div class="children">${children}</div></details>${controls}</div>`;
}
const nativeMenuKeys='focusGroup' in HTMLElement.prototype;
const menuCommands={
  version:[['deleteVersion','删除此版本','trash']],
  project:[['newModule','新建模块','folder'],['renameProject','重命名','edit'],['deleteProject','删除项目','trash']],
  module:[['newPrompt','新建提示词','doc'],['renameModule','重命名','edit'],['deleteModule','删除模块','trash']],
  prompt:[['renamePrompt','重命名','edit'],['movePrompt','移动到其他模块','move'],['deletePrompt','删除提示词','trash']]
};
function nodeActions(type,id,name,attrs){
  const trigger='more-'+id,menu='actions-'+id;
  const items=menuCommands[type].map(([action,label,icon])=>`<button type="button" role="menuitem" data-do="${action}" ${attrs} ${nativeMenuKeys?'':'tabindex="-1"'}><span class="cmd-icon icon-${icon}" aria-hidden="true"></span>${label}</button>`).join('');
  return `<button type="button" id="${trigger}" class="project-more" popovertarget="${menu}" aria-haspopup="menu" aria-expanded="false" title="更多操作" aria-label="${escape(name)}的更多操作"><span aria-hidden="true">⋯</span></button><div class="action-pop" id="${menu}" popover="auto"><div role="menu" focusgroup="menu nomemory" aria-labelledby="${trigger}">${items}</div></div>`;
}
document.addEventListener('toggle',e=>{
  const menu=e.target;
  if(!menu.classList.contains('action-pop'))return;
  const trigger=menu.previousElementSibling,open=e.newState==='open';
  trigger.setAttribute('aria-expanded',String(open));
  if(!open)return;
  if(!CSS.supports('position-area: bottom')){
    const rect=trigger.getBoundingClientRect(),box=menu.getBoundingClientRect();
    menu.style.left=Math.max(6,Math.min(rect.right-box.width,innerWidth-box.width-6))+'px';
    menu.style.top=(rect.bottom+box.height+6>innerHeight?Math.max(6,rect.top-box.height-4):rect.bottom+4)+'px';
  }
  menu.querySelector('button').focus({preventScroll:true});
},true);
document.addEventListener('keydown',e=>{
  if(e.target.matches('.project-more')&&e.key==='ArrowDown'){
    e.preventDefault();e.target.nextElementSibling.showPopover({source:e.target});return;
  }
  const menu=e.target.closest('.action-pop');
  if(!menu)return;
  if(e.key==='Tab'||e.key==='Escape'){
    if(e.key==='Escape')e.preventDefault();
    menu.hidePopover();menu.previousElementSibling.focus();return;
  }
  if(nativeMenuKeys||!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
  e.preventDefault();
  const items=Array.from(menu.querySelectorAll('button')),i=items.indexOf(e.target);
  const next={Home:0,End:items.length-1,ArrowDown:(i+1)%items.length,ArrowUp:(i+items.length-1)%items.length};
  items[next[e.key]].focus();
});
function leaf(proj,item){
  const active=item.id===db.promptId&&proj.id===db.projectId;
  const attrs=`data-project="${proj.id}" data-module="${item.moduleId}" data-id="${item.id}"`;
  const pick=button(`<span class="leaf-icon" aria-hidden="true"></span><span>${escape(item.name)}</span>`,'pick','leaf'+(active?' selected':''),`${attrs} ${active?'aria-current="page"':''}`);
  return `<div class="prompt-row">${pick}${nodeActions('prompt',item.id,item.name,attrs)}</div>`;
}
function projectTree(proj){
  const attrs=`data-project="${proj.id}"`;
  const modules=proj.modules.map(mod=>{
    const prompts=proj.prompts.filter(item=>item.moduleId===mod.id);
    const children=prompts.map(item=>leaf(proj,item)).join('');
    const location=`${attrs} data-module="${mod.id}"`;
    return branch(mod.id,mod.name,children||button('新建第一条提示词','newPrompt','empty-action',location),'module',location);
  }).join('');
  return branch(proj.id,proj.name,modules||button('新建第一个模块','newModule','empty-action',attrs),'project',attrs);
}
$('tree').addEventListener('toggle',e=>{
  const el=e.target;
  if(el.tagName==='DETAILS'&&el.isConnected&&db.branches[el.dataset.branch]!==el.open){db.branches[el.dataset.branch]=el.open;save();}
},true);
function renderProjects(){
  const query=$('project-search').value.trim().toLocaleLowerCase();
  const list=db.projects.filter(x=>x.name.toLocaleLowerCase().includes(query));
  $('tree').innerHTML=list.map(projectTree).join('')||(query?'<p class="muted">没有匹配的项目。</p>':'');
  $('search-count').textContent=`共 ${list.length} 个匹配项目`;
  renderBin();
}
$('project-search').addEventListener('input',renderProjects);
function selectProject(proj){
  const item=proj?.prompts[0];
  db.projectId=proj?.id??'';db.promptId=item?.id??'';db.moduleId=item?.moduleId??proj?.modules[0]?.id??'';
  tab='desk';
}
function render(){
  activeEditor?.destroy();activeEditor=null;
  renderProjects();
  const proj=project(),p=prompt();
  if(!proj){
    $('workspace').innerHTML='<section class="workspace-empty"><h1>暂无项目</h1><p>新建项目，或从左侧回收站恢复项目。</p>'+button('新建项目','newProject','primary')+'</section>';
    return;
  }
  const mod=proj.modules.find(m=>m.id===(p?.moduleId||db.moduleId));
  const crumb=`<div class="crumb">${[proj.name,mod?.name].filter(Boolean).map(escape).join(' &nbsp;/&nbsp; ')}</div>`;
  if(!p){
    const attrs=`data-project="${proj.id}" ${mod?`data-module="${mod.id}"`:''}`;
    $('workspace').innerHTML=crumb+`<section class="workspace-empty"><h1>${escape(mod?.name||proj.name)}</h1><p>${mod?'在此模块下创建第一条提示词。':'在此项目下创建模块，再添加提示词。'}</p>${button(mod?'新建提示词':'新建模块',mod?'newPrompt':'newModule','primary',attrs)}</section>`;
    return;
  }
  const tabs=[['desk','提示词'],['versions','版本存档',p.versions.length]];
  $('workspace').innerHTML=crumb+`<div class="titlebar"><div><h1>${escape(p.name)}</h1></div><div class="actions">${tab==='desk'?button('提示词评估','review','secondary','aria-haspopup="dialog"'):''}${button('保存版本','version','primary')}</div></div>
    <nav class="tabs" aria-label="提示词视图">${tabs.map(([id,label,n])=>button(label+(n!==undefined?` <small>${n}</small>`:''),'tab',tab===id?'active':'',`data-tab="${id}"`)).join('')}</nav>${tab==='desk'?desk(p):records(p)}`;
  if(tab==='desk')mountDesk(p);
}

function availableName(name,items,exceptId){
  if(!items.some(x=>x.id!==exceptId&&x.name===name))return true;
  const input=$('dialog-fields').querySelector('input[name=name]');
  input.setCustomValidity('此位置已使用该名称');input.reportValidity();
  input.oninput=()=>input.setCustomValidity('');
  return false;
}
function renameNode(label,target,siblings){
  modal('重命名'+label,formField(label+'名称','name',target.name),'保存名称',d=>{
    if(!availableName(d.name,siblings,target.id))return false;
    target.name=d.name;
    if(label==='项目'&&!target.name.toLocaleLowerCase().includes($('project-search').value.trim().toLocaleLowerCase()))$('project-search').value='';
    notify(label+'名称已保存');
  });
  $('dialog-fields').querySelector('input').select();
}
function movePrompt(source,item){
  const destinations=db.projects.flatMap(proj=>proj.modules.filter(mod=>mod.id!==item.moduleId).map(mod=>({proj,mod})));
  if(!destinations.length){
    modal('移动提示词','<p>先在项目下新建另一个模块，再移动这条提示词。</p>','知道了',null,true);
    return;
  }
  const options=destinations.map(({proj,mod})=>`<option value="${mod.id}">${escape(proj.name)} / ${escape(mod.name)}</option>`).join('');
  const current=source.modules.find(mod=>mod.id===item.moduleId);
  const fields=`<p class="muted">当前位置 · ${escape(source.name)} / ${escape(current.name)}</p>
    <label class="field">目标模块<select name="destination" required><option value="">选择项目和模块</option>${options}</select></label>`+formField('提示词名称','name',item.name);
  modal('移动提示词',fields,'确认移动',data=>{
    const {proj,mod}=destinations.find(x=>x.mod.id===data.destination);
    if(!availableName(data.name,proj.prompts.filter(p=>p.moduleId===mod.id)))return false;
    if(proj!==source){
      source.prompts=source.prompts.filter(p=>p.id!==item.id);
      proj.prompts.push(item);
    }
    item.name=data.name;item.moduleId=mod.id;
    $('project-search').value='';selectLocation(proj,mod,item);
    notify(`已移到 ${proj.name} / ${mod.name}`);
  });
  $('dialog-fields').querySelector('select').onchange=()=>$('dialog-fields').querySelector('[name=name]').setCustomValidity('');
}

function selectLocation(proj, mod, item) {
  db.projectId = proj.id;
  db.moduleId = mod?.id ?? '';
  db.promptId = item?.id ?? '';
  db.branches[proj.id] = true;
  if (mod) db.branches[mod.id] = true;
  tab = 'desk';
}

function deleteChild(proj, mod, item) {
  if (!db.projects.includes(proj) || !proj.modules.includes(mod)) return;
  if (item && (!proj.prompts.includes(item) || item.moduleId !== mod.id)) return;

  const label = item ? '提示词' : '模块';
  const target = item || mod;
  const detail = item ? '正文、分项评分和存档版本都会保留。' : `其中的 ${proj.prompts.filter(p=>p.moduleId===mod.id).length} 条提示词及其评分、版本会一起移入回收站。`;
  modal('删除' + label, `<p>将「${escape(target.name)}」移到回收站？${detail}</p>`, '移到回收站', () => {
    if (!db.projects.includes(proj) || !proj.modules.includes(mod)) return;
    const active = proj.prompts.find(p => p.id === db.promptId);
    const selected = db.projectId === proj.id && (item
      ? db.promptId === item.id
      : (active?.moduleId || db.moduleId) === mod.id);
    const trash = proj.trash ??= [];
    if (item) {
      if (!proj.prompts.includes(item)) return;
      trash.unshift({id: uid(), type: 'prompt', item});
      proj.prompts = proj.prompts.filter(p => p !== item);
    } else {
      const prompts = proj.prompts.filter(p => p.moduleId === mod.id);
      trash.unshift({id: uid(), type: 'module', mod, prompts});
      proj.modules = proj.modules.filter(m => m !== mod);
      proj.prompts = proj.prompts.filter(p => p.moduleId !== mod.id);
    }
    if (selected) {
      if (item) {
        const next = proj.prompts.find(p => p.moduleId === mod.id);
        selectLocation(proj, mod, next);
      } else {
        selectProject(proj);
        db.branches[proj.id] = true;
        if (db.moduleId) db.branches[db.moduleId] = true;
      }
    }
    notify(label + '已移到回收站');
  });
  $('cancel').focus();
}

function restoreChild(proj, entryId) {
  if (!db.projects.includes(proj)) return;
  const entry = proj.trash?.find(e => e.id === entryId);
  if (!entry) return;
  const isModule = entry.type === 'module';
  const mod = isModule ? entry.mod : proj.modules.find(m => m.id === entry.item.moduleId);
  if (!mod) {
    notify('请先恢复所属模块，再恢复此提示词');
    return;
  }
  const label = isModule ? '模块' : '提示词';
  const target = isModule ? mod : entry.item;
  modal('恢复' + label, formField('恢复后的' + label + '名称', 'name', target.name), '恢复' + label, data => {
    if (!db.projects.includes(proj) || !proj.trash.includes(entry)) return;
    if (!isModule && !proj.modules.includes(mod)) {
      notify('请先恢复所属模块，再恢复此提示词');
      return;
    }
    const siblings = isModule ? proj.modules : proj.prompts.filter(p => p.moduleId === mod.id);
    if (!availableName(data.name, siblings)) return false;
    restoreBinItem(proj,entry,data.name);
    const selected = isModule ? entry.prompts[0] : target;
    $('project-search').value = '';
    selectLocation(proj, mod, selected);
    notify(label + '已恢复');
  });
}

const binIconPaths={
  restore:'<path d="M3 9h10a6 6 0 0 1 0 12H9M8 4 3 9l5 5"/>',
  trash:'<path d="M3 6h18M9 6V4h6v2M6 6l1 14h10l1-14M10 10v6m4-6v6"/>',
  project:'<path d="M3 7V5a1 1 0 0 1 1-1h6l2 3h8a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7Z"/><path d="M3 9h18"/>',
  module:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  prompt:'<path d="M5 3h9l5 5v13H5zM14 3v6h5M8 13h8M8 17h6"/>'
};
function binIcon(type){
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${binIconPaths[type]}</svg>`;
}
function binActions(proj,label,name,entry){
  const attrs=`data-project="${escape(proj.id)}"`+(entry?` data-id="${escape(entry.id)}"`:'');
  const suffix=entry?'Child':'Project';
  return `<div class="bin-actions">${button(binIcon('restore'),'restore'+suffix,'bin-icon-button',attrs+` title="恢复" aria-label="恢复${label}：${escape(name)}"`)}${button(binIcon('trash'),'purge'+suffix,'bin-icon-button',attrs+` title="彻底删除" aria-label="彻底删除${label}：${escape(name)}"`)}</div>`;
}
function purgeFromBin(proj,entryId){
  if(!proj)return;
  const entry=entryId?proj.trash?.find(e=>e.id===entryId):null;
  if(entryId?!entry:!db.deletedProjects.includes(proj))return;
  const module=entry?.type==='module'?entry.mod:null;
  const target=entry?(module||entry.item):proj;
  const label=entry?(module?'模块':'提示词'):'项目';
  const detail=!entry?'项目内的模块、提示词及回收站记录都会一起删除。':
    module?'模块内的提示词（含已移入回收站的提示词）及其版本和评分都会一起删除。':'正文、版本和评分都会一起删除。';
  modal('彻底删除'+label,`<p>彻底删除${label}「${escape(target.name)}」？${detail}此操作无法撤销。</p>`,'彻底删除',()=>{
    removeBinItem(proj,entry);
    notify(label+'已彻底删除');
  });
  $('cancel').focus();
}
function removeBinItem(proj,entry){
  if(!entry){db.deletedProjects=db.deletedProjects.filter(x=>x!==proj);return;}
  proj.trash=proj.trash.filter(e=>e!==entry && !(entry.mod && e.item?.moduleId===entry.mod.id));
}
function restoreBinItem(proj,entry,name){
  if(!entry){
    proj.name=name;
    db.deletedProjects=db.deletedProjects.filter(x=>x!==proj);
    db.projects.push(proj);
    return;
  }
  if(entry.mod){
    entry.mod.name=name;proj.modules.push(entry.mod);
    proj.prompts=proj.prompts.concat(entry.prompts);
  }else{
    entry.item.name=name;proj.prompts.push(entry.item);
  }
  proj.trash=proj.trash.filter(e=>e!==entry);
}
function binItems() {
  const projects=db.deletedProjects.map(proj=>({id:proj.id,proj,label:'项目',name:proj.name,path:proj.name}));
  return projects.concat(db.projects.flatMap(proj => (proj.trash ?? []).map(entry => {
    const isModule = entry.type === 'module';
    const target = isModule ? entry.mod : entry.item;
    const parent = isModule ? null : proj.modules.find(m => m.id === target.moduleId);
    const deletedParent = !isModule && !parent
      ? proj.trash.find(e => e.type === 'module' && e.mod.id === target.moduleId)?.mod
      : null;
    const path = [proj.name];
    if (!isModule) path.push((parent || deletedParent)?.name ?? '原模块');
    path.push(target.name);
    const label = isModule ? '模块' : '提示词';
    const hint = !isModule && !parent ? '先恢复所属模块' : '';
    return {id:entry.id,proj,entry,label,name:target.name,path:path.join(' / '),parentPath:path.slice(0,-1).join(' / '),hint};
  })));
}

let batchMode=false;
const binSelection=new Set();
function renderBin(){
  const items=binItems(),available=new Set(items.map(item=>item.id));
  for(const id of binSelection)if(!available.has(id))binSelection.delete(id);
  $('bin-total').textContent=items.length;
  $('bin-mode').hidden=!items.length;
  $('bin-mode').textContent=batchMode?'退出批量':'批量操作';
  if(!items.length){batchMode=false;$('bin-items').innerHTML='<p>回收站为空</p>';return;}
  const rows=items.map(({id,proj,entry,name,label,path,parentPath,hint})=>{
    const title=`<span class="bin-description" title="${escape(path)}"><strong class="bin-project-name">${escape(name)}</strong>${entry?`<small>${escape(parentPath)}</small>`:''}${hint?`<small class="bin-hint">${hint}</small>`:''}</span>`;
    const icon=`<span class="bin-kind" title="${label}">${binIcon(entry?.type||'project')}</span>`;
    const content=batchMode?`<label class="bin-choice"><input type="checkbox" data-bin-id="${escape(id)}" ${binSelection.has(id)?'checked':''}>${title}</label>`:
      icon+title+binActions(proj,label,name,entry);
    return `<div class="bin-row">${content}</div>`;
  }).join('');
  const selectAll=batchMode?'<label class="bin-choice"><input type="checkbox" id="bin-all">全选</label>':'';
  const selection=batchMode?`<div class="bin-toolbar">${selectAll}<small id="bin-count" role="status"></small></div>`:'';
  const actions=batchMode?`<div class="bin-bulk-actions">${button('批量恢复','batchRestore','bin-action')}${button('彻底删除','batchPurge','bin-action')}</div>`:'';
  $('bin-items').innerHTML=`${selection}<div class="bin-list">${rows}</div>${actions}`;
  if(batchMode)syncBinSelection();
}
function syncBinSelection(){
  const boxes=$('bin-items').querySelectorAll('[data-bin-id]');
  for(const box of boxes)box.checked=binSelection.has(box.dataset.binId);
  const count=binSelection.size;
  $('bin-all').checked=count===boxes.length;
  $('bin-all').indeterminate=count>0 && count<boxes.length;
  $('bin-count').textContent=`已选 ${count} 项`;
  for(const b of $('bin-items').querySelectorAll('.bin-bulk-actions button'))b.disabled=!count;
}
$('bin-items').addEventListener('change',e=>{
  const box=e.target;
  if(box.id==='bin-all'){
    binSelection.clear();
    if(box.checked)for(const item of binItems())binSelection.add(item.id);
  }else if(box.dataset.binId){
    if(box.checked)binSelection.add(box.dataset.binId);else binSelection.delete(box.dataset.binId);
  }else return;
  syncBinSelection();
});
function batchBin(restore){
  const selected=binItems().filter(item=>binSelection.has(item.id));
  if(!selected.length)return;
  // A separately deleted prompt may depend on a module in this same selection.
  selected.sort((a,b)=>Number(!!a.entry?.item)-Number(!!b.entry?.item));
  const modules=new Map(selected.filter(x=>x.entry?.mod).map(x=>[x.entry.mod.id,x.entry]));
  const names=new Map();
  for(const item of selected){
    item.restoreName=item.name;
    if(!restore)continue;
    const {proj,entry}=item;
    const parentId=entry?.item?.moduleId;
    if(parentId && !proj.modules.some(m=>m.id===parentId) && !modules.has(parentId)){
      notify(`请同时勾选「${item.name}」的所属模块，再批量恢复`);return;
    }
    const scope=!entry?'projects':parentId?'module:'+parentId:'project:'+proj.id;
    if(!names.has(scope)){
      let siblings=entry?proj.modules:db.projects;
      if(parentId)siblings=proj.prompts.filter(p=>p.moduleId===parentId).concat(modules.get(parentId)?.prompts??[]);
      names.set(scope,new Set(siblings.map(x=>x.name)));
    }
    const used=names.get(scope);
    for(let n=2;used.has(item.restoreName);n++)item.restoreName=`${item.name}（${n}）`;
    used.add(item.restoreName);
  }
  const title=restore?'批量恢复':'批量彻底删除';
  const list=selected.map(x=>`<li>${escape(x.path)}${x.name!==x.restoreName?' → '+escape(x.restoreName):''}</li>`).join('');
  const detail=restore?'同名条目会按下方显示的名称恢复。':'所选项目和模块内的内容（含回收站记录）、提示词版本及评分也会删除。此操作无法撤销。';
  modal(title,`<p>${title}以下 ${selected.length} 项？</p><ul class="bin-confirm-list">${list}</ul><p>${detail}</p>`,restore?'恢复所选':'彻底删除',()=>{
    for(const item of selected){
      if(restore)restoreBinItem(item.proj,item.entry,item.restoreName);
      else removeBinItem(item.proj,item.entry);
    }
    if(restore && !project())selectProject(selected[0].proj);
    binSelection.clear();batchMode=false;notify(`已${restore?'恢复':'彻底删除'} ${selected.length} 项`);
  });
  if(!restore)$('cancel').focus();
}
function deleteProject(target){
  modal('删除项目',`<p>将「${escape(target.name)}」移到项目回收站？其中的 ${target.modules.length} 个模块、${target.prompts.length} 条提示词以及评分和存档版本都可以一起恢复。</p>`,'移到回收站',()=>{
    db.projects=db.projects.filter(x=>x.id!==target.id);db.deletedProjects.unshift(target);
    if(db.projectId===target.id)selectProject(db.projects[0]);
    notify('项目已移到回收站');
  });
  $('cancel').focus();
}
function restoreProject(target){
  modal('恢复项目',formField('恢复后的项目名称','name',target.name),'恢复项目',d=>{
    if(!availableName(d.name,db.projects))return false;
    restoreBinItem(target,null,d.name);
    $('project-search').value='';selectProject(target);db.branches[target.id]=true;
    if(db.moduleId)db.branches[db.moduleId]=true;
    notify('项目和记录已恢复');
  });
}
document.addEventListener('click',e=>{
  const b=e.target.closest('[data-do]');if(!b)return;
  const a=b.dataset.do,p=prompt(),proj=project();
  const menu=b.closest('.action-pop');
  if(menu){
    const trigger=menu.previousElementSibling;
    menu.hidePopover();trigger.focus();
    $('dialog').addEventListener('close',()=>($(trigger.id)||(b.dataset.version&&document.querySelector('[data-tab="versions"]'))||$('project-search')).focus(),{once:true});
  }
  const owner=db.projects.find(x=>x.id===b.dataset.project);
  const module=owner?.modules.find(x=>x.id===b.dataset.module);
  const entry=owner?.prompts.find(x=>x.id===b.dataset.id);
  switch(a){
    case 'batchMode':batchMode=!batchMode;binSelection.clear();renderBin();$('bin-mode').focus();return;
    case 'batchRestore':return batchBin(true);
    case 'batchPurge':return batchBin(false);
    case 'review':return openReview(p);
    case 'renameProject':return renameNode('项目',owner,db.projects);
    case 'renameModule':return renameNode('模块',module,owner.modules);
    case 'renamePrompt':return renameNode('提示词',entry,owner.prompts.filter(x=>x.moduleId===module.id));
    case 'movePrompt':return movePrompt(owner,entry);
    case 'deleteProject':return deleteProject(owner);
    case 'deleteModule':return deleteChild(owner,module,null);
    case 'deletePrompt':return deleteChild(owner,module,entry);
    case 'restoreChild':return restoreChild(owner,b.dataset.id);
    case 'purgeChild':return purgeFromBin(owner,b.dataset.id);
    case 'purgeProject':return purgeFromBin(db.deletedProjects.find(x=>x.id===b.dataset.project));
  }
  if(a==='restoreProject'){restoreProject(db.deletedProjects.find(x=>x.id===b.dataset.project));return;}
  if(['newProject','newModule','newPrompt'].includes(a)){
    const parent=owner,mod=module;
    const label={newProject:'项目',newModule:'模块',newPrompt:'提示词'}[a];
    const path=[parent?.name,mod?.name].filter(Boolean).map(escape).join(' / ');
    modal('新建'+label,(path?`<p class="muted">存放位置 · ${path}</p>`:'')+formField(label+'名称','name'),'创建',d=>{
      const siblings=a==='newProject'?db.projects:a==='newModule'?parent.modules:parent.prompts.filter(x=>x.moduleId===mod.id);
      if(!availableName(d.name,siblings))return false;
      if(a==='newProject'){
        $('project-search').value='';
        const created={id:uid(),name:d.name,modules:[],prompts:[]};db.projects.push(created);
        db.projectId=created.id;db.moduleId='';db.promptId='';
      }else if(a==='newModule'){
        const created={id:uid(),name:d.name};parent.modules.push(created);
        db.projectId=parent.id;db.moduleId=created.id;db.promptId='';
      }else{
        const created=promptItem(d.name);
        created.moduleId=mod.id;parent.prompts.push(created);
        db.projectId=parent.id;db.moduleId=mod.id;db.promptId=created.id;
      }
      db.branches[db.projectId]=true;if(db.moduleId)db.branches[db.moduleId]=true;tab='desk';
    });return;
  }
  if(a==='pick'){
    db.projectId=b.dataset.project;db.promptId=b.dataset.id;db.moduleId=prompt().moduleId;tab='desk';
  }
  if(a==='tab')tab=b.dataset.tab;

  if(a==='version'){
    const invalid=document.querySelector('[data-dimension]:invalid');
    if(invalid){invalid.reportValidity();invalid.focus();return;}
    if(!p.body.trim()){notify('请先填写提示词正文');activeEditor?.focus();return;}
    const review=reviewFor(p);
    modal('保存版本',formField('提示词名','name',p.name)+formField('备注：','note','',true,false)+`<p class="muted">当前评估 · ${gradeText(review)}</p>`,'保存版本',d=>{
      p.lastVersionNumber=(p.lastVersionNumber||0)+1;
      p.versions.unshift({id:uid(),number:p.lastVersionNumber,time:now(),title:d.name,note:d.note,body:p.body,review:structuredClone(review)});
      tab='versions';notify('版本已保存');
    });return;
  }
  if(['viewVersion','reuseVersion','deleteVersion'].includes(a)){
    const v=p.versions.find(version=>version.id===b.dataset.version);
    if(!v)return;
    const title=v.title||p.name;
    const savedAt=escape(stamp(v.time));
    if(a==='deleteVersion'){
      modal('删除存档版本',`<p>永久删除「${escape(title)}」（保存于 ${savedAt}）？此操作无法撤销。</p>`,'确认删除',()=>{
        p.versions=p.versions.filter(version=>version.id!==v.id);
        notify(`已删除存档「${title}」`);
      });
      $('cancel').focus();return;
    }
    if(a==='viewVersion'){modal(title,versionDetail(v),'关闭',null,true);return;}
    modal('从此版本继续编辑',`<p>用「${escape(title)}」（保存于 ${savedAt}）的正文和评估替换当前草稿？当前草稿中尚未存为版本的修改将被覆盖。</p>`,'使用此版本',()=>{
      p.body=versionBody(v);p.review=structuredClone(v.review??null);tab='desk';notify('已载入工作草稿');
    });$('cancel').focus();return;
  }
  save();render();
});
function updateGrade(p){
  const review=reviewFor(p),g=grade(review);
  $('total').innerHTML=`${g.total??'—'} <small>/ 100</small>`;
  $('progress').textContent=(review?.example?'示例评分 · ':'')+`已评 ${g.count} / 5 项`;
}

document.addEventListener('input',e=>{
  const p=prompt();if(!p)return;
  if(e.target.dataset.dimension){
    const input=e.target,field=input.dataset.dimension;
    input.setAttribute('aria-invalid',String(!input.validity.valid));
    if (!input.validity.valid) return;
    const review=editReview(p);
    if(input.value==='')delete review.scores[field];
    else review.scores[field]=input.valueAsNumber;
    updateGrade(p);save();return;
  }
  if(e.target.id==='review-note'){editReview(p).note=e.target.value;updateGrade(p);}
  else return;
  save();
});
render();save();
if(sharedStore){
  if(pendingRecovery)showRecovery('有尚未同步的本地修改');
  let composing=false;
  document.addEventListener('compositionstart',()=>{composing=true;});
  document.addEventListener('compositionend',()=>{composing=false;});
  function refreshShared(){
    if(document.hidden || composing || pendingRecovery || document.querySelector('dialog[open]'))return;
    try{
      if(sharedStore.revision()!==revision)loadShared();
    }catch(error){$('storage-state').textContent='同步失败：'+error.message;}
  }
  window.addEventListener('focus',refreshShared);
  setInterval(refreshShared,1000);
}
