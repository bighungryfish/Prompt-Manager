import { randomUUID } from 'node:crypto';
import { z } from 'zod';

const id = z.string().min(1), name = z.string().trim().min(1), text = z.string();
const rating = z.number().min(0).max(100);
const scores = z.object({ goal: rating, instructions: rating, execution: rating, ambiguity: rating, robustness: rating }).strict();
const kind = z.enum(['project','module','prompt']);
function required(value, label) {
  if (!value) throw new Error(label + '不存在');
  return value;
}
function find(db,type,key) {
  for (const project of db.projects) {
    if (type === 'project' && project.id === key) return { project, item: project, siblings: db.projects };
    if (type === 'module') {
      const item = project.modules.find(m => m.id === key);
      if (item) return { project, item, siblings: project.modules };
    }
    if (type === 'prompt') {
      const item = project.prompts.find(p => p.id === key);
      if (item) return { project, item, siblings: project.prompts.filter(p => p.moduleId === item.moduleId) };
    }
  }
  throw new Error('未找到 ' + type + ' ' + key);
}
function unique(items, label, exclude) {
  if (items.some(x => x !== exclude && x.name === label)) throw new Error('此位置已有同名条目');
}
function current(p, expectedBody) {
  if (expectedBody !== undefined && p.body !== expectedBody) throw new Error('正文已更新，请重新读取提示词');
}
function review(p) { return p.review?.body === p.body ? p.review : null; }
function details(p) {
  return { id:p.id, moduleId:p.moduleId, name:p.name, body:p.body, review:review(p),
    versions:p.versions.map(v => ({id:v.id,title:v.title,time:v.time,note:v.note})) };
}
export function getPrompt(db,key) { return details(find(db,'prompt',key).item); }
function selectAfterRemoval(db) {
  const project = db.projects.find(x => x.id === db.projectId) || db.projects[0];
  const prompt = project?.prompts.find(p => p.id === db.promptId);
  const module = project?.modules.find(m => m.id === (prompt?.moduleId || db.moduleId)) || project?.modules[0];
  db.projectId = project?.id || '';
  db.moduleId = module?.id || '';
  db.promptId = (prompt || project?.prompts.find(p => p.moduleId === module?.id))?.id || '';
}
function bin(db) {
  return [
    ...db.deletedProjects.map(item => ({ kind:'project', key:item.id, item })),
    ...db.projects.flatMap(project => (project.trash || []).map(entry =>
      ({ kind:entry.type, key:entry.id, item:entry.mod || entry.item, project, entry }))),
  ];
}
export function registerManagement(register) {
  register('list_workspace','列出项目、模块和提示词 ID 与名称。',{ },false,db =>
    db.projects.map(p => ({id:p.id,name:p.name,modules:p.modules.map(m => ({id:m.id,name:m.name,
      prompts:p.prompts.filter(x => x.moduleId===m.id).map(x=>({id:x.id,name:x.name}))}))})));
  register('search_prompts','按名称和正文搜索当前工作区。',{ query:name, limit:z.number().int().min(1).max(200).default(30) },false,(db,a) =>
    db.projects.flatMap(project=>project.prompts.filter(p=>(p.name+'\n'+p.body).toLocaleLowerCase().includes(a.query.toLocaleLowerCase()))
      .map(p=>({projectId:project.id,moduleId:p.moduleId,id:p.id,name:p.name}))).slice(0,a.limit));
  register('get_prompt','读取草稿、匹配当前正文的评分和版本目录。',{ id },false,(db,a)=>getPrompt(db,a.id));
  register('create_project','新建项目。',{name},true,(db,a)=>{
    unique(db.projects,a.name);
    const item={id:randomUUID(),name:a.name,modules:[],prompts:[]};db.projects.push(item);
    if(!db.projectId)selectAfterRemoval(db);return {id:item.id};
  });
  register('create_module','在项目中新建模块。',{projectId:id,name},true,(db,a)=>{
    const {project}=find(db,'project',a.projectId);unique(project.modules,a.name);
    const item={id:randomUUID(),name:a.name};project.modules.push(item);
    if(db.projectId===project.id && !db.moduleId)db.moduleId=item.id;
    return item;
  });
  register('create_prompt','在模块中新建提示词。',{moduleId:id,name,body:text},true,(db,a)=>{
    const {project}=find(db,'module',a.moduleId);
    unique(project.prompts.filter(p=>p.moduleId===a.moduleId),a.name);
    const p={id:randomUUID(),...a,versions:[]};project.prompts.push(p);
    if(db.moduleId===a.moduleId && !db.promptId)db.promptId=p.id;
    return {id:p.id};
  });
  register('rename_item','重命名项目、模块或提示词。',{kind,id,name},true,(db,a)=>{
    const {item,siblings}=find(db,a.kind,a.id);unique(siblings,a.name,item);item.name=a.name;return {id:item.id,name:item.name};
  });
  register('update_prompt','更新草稿正文；expectedBody 必须等于读取时的原文。',{id,expectedBody:text,body:text},true,(db,a)=>{
    const {item}=find(db,'prompt',a.id);current(item,a.expectedBody);item.body=a.body;return {id:item.id};
  });
  register('move_prompt','将提示词移动到同一项目的其他模块。',{id,moduleId:id},true,(db,a)=>{
    const {project,item}=find(db,'prompt',a.id);
    required(project.modules.find(m=>m.id===a.moduleId),'目标模块');
    unique(project.prompts.filter(p=>p.moduleId===a.moduleId),item.name,item);
    item.moduleId=a.moduleId;if(db.promptId===item.id)db.moduleId=a.moduleId;return {id:item.id,moduleId:a.moduleId};
  });
  register('score_prompt','记录当前正文的五项评分（各 0–100，等权），及评分理由。',{id,expectedBody:text,scores,note:text},true,(db,a)=>{
    const {item}=find(db,'prompt',a.id);current(item,a.expectedBody);
    item.review={body:item.body,scale:100,scores:a.scores,note:a.note};
    for(const version of item.versions){
      if(!version.review && (version.body??version.run?.body)===item.body){
        version.review=structuredClone(item.review);
        version.reviewOrigin='matching-body';
      }
    }
    return {id:item.id,average:Number((Object.values(a.scores).reduce((x,y)=>x+y,0)/5).toFixed(2))};
  });
  register('save_version','保存草稿与对应评分快照，保留原有版本。',{id,title:name,note:text.default(''),expectedBody:text.optional()},true,(db,a)=>{
    const {item}=find(db,'prompt',a.id);current(item,a.expectedBody);
    if(!item.body.trim())throw new Error('请先填写提示词正文');
    const number=Math.max(item.lastVersionNumber || 0,...item.versions.map(v=>v.number || 0))+1;
    const v={id:randomUUID(),number,time:new Date().toISOString(),title:a.title,note:a.note,body:item.body,review:review(item)};
    item.lastVersionNumber=number;item.versions.unshift(v);return {id:v.id,time:v.time,title:v.title};
  });
  register('get_version','读取指定版本快照。',{id,versionId:id},false,(db,a)=>{
    const v=required(find(db,'prompt',a.id).item.versions.find(v=>v.id===a.versionId),'版本');
    return {...v,body:v.body??v.run?.body??''};
  });
  register('use_version','从存档载入草稿，expectedBody 为当前草稿原文。',{id,versionId:id,expectedBody:text},true,(db,a)=>{
    const {item}=find(db,'prompt',a.id);current(item,a.expectedBody);
    const v=required(item.versions.find(x=>x.id===a.versionId),'版本');
    item.body=v.body??v.run?.body??'';item.review=v.review??null;return {id:item.id};
  });
  register('delete_version','永久删除指定存档；仅在用户要求时使用，并提供该存档标题。',{id,versionId:id,confirmTitle:name},true,(db,a)=>{
    const {item}=find(db,'prompt',a.id),v=required(item.versions.find(x=>x.id===a.versionId),'版本');
    if((v.title||item.name)!==a.confirmTitle)throw new Error('存档标题不匹配');
    item.versions=item.versions.filter(x=>x!==v);return {deleted:v.id};
  });
  register('trash_item','将项目、模块或提示词移入回收站，可恢复。',{kind,id},true,(db,a)=>{
    const {project,item}=find(db,a.kind,a.id);
    let key=item.id;
    if(a.kind==='project'){db.projects=db.projects.filter(p=>p!==project);db.deletedProjects.unshift(project);}
    else {
      key=randomUUID();project.trash??=[];
      if(a.kind==='module'){
        const prompts=project.prompts.filter(p=>p.moduleId===item.id);
        project.modules=project.modules.filter(m=>m!==item);project.prompts=project.prompts.filter(p=>p.moduleId!==item.id);
        project.trash.unshift({id:key,type:'module',mod:item,prompts});
      } else {project.prompts=project.prompts.filter(p=>p!==item);project.trash.unshift({id:key,type:'prompt',item});}
    }
    selectAfterRemoval(db);return {trashId:key};
  });
  register('list_trash','列出可恢复的回收站条目。',{},false,db=>bin(db).map(x=>({
    trashId:x.key,kind:x.kind,name:x.item.name,projectId:x.project?.id||x.item.id,moduleId:x.item.moduleId
  })));
  register('restore_item','按回收站 ID 恢复条目，可指定新名称解决冲突。',{trashId:id,name:name.optional()},true,(db,a)=>{
    const x=required(bin(db).find(x=>x.key===a.trashId),'回收站条目'),label=a.name??x.item.name;
    if(!x.project){
      unique(db.projects,label);db.deletedProjects=db.deletedProjects.filter(p=>p!==x.item);db.projects.push(x.item);
    }else{
      const p=x.project;
      if(x.kind==='module'){unique(p.modules,label);p.modules.push(x.item);p.prompts=p.prompts.concat(x.entry.prompts);}
      else {required(p.modules.find(m=>m.id===x.item.moduleId),'所属模块（请先恢复）');
        unique(p.prompts.filter(t=>t.moduleId===x.item.moduleId),label);p.prompts.push(x.item);}
      p.trash=p.trash.filter(t=>t!==x.entry);
    }
    x.item.name=label;if(!db.projectId)selectAfterRemoval(db);return {id:x.item.id,name:label};
  });
  register('purge_item','永久清除回收站条目（含子项）；仅在用户明确要求彻底删除时使用。',{trashId:id,confirmName:name},true,(db,a)=>{
    const x=required(bin(db).find(x=>x.key===a.trashId),'回收站条目');
    if(x.item.name!==a.confirmName)throw new Error('回收站名称不匹配');
    if(x.project)x.project.trash=x.project.trash.filter(e=>e!==x.entry && !(x.kind==='module' && e.item?.moduleId===x.item.id));
    else db.deletedProjects=db.deletedProjects.filter(p=>p!==x.item);
    return {deleted:x.key};
  });
}
