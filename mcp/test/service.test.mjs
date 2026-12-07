import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

test('stdio client manages the shared workspace and loads both offline skills', async () => {
  const temp=await mkdtemp(path.join(tmpdir(),'prompt-manager-test-'));
  const file=path.join(temp,'test.sqlite3');
  const service=fileURLToPath(new URL('../build/server.cjs',import.meta.url));
  const client=new Client({name:'acceptance',version:'1'});
  const transport=new StdioClientTransport({command:process.execPath,args:[service],env:{PROMPT_MANAGER_DB:file}});
  const call=(name,args={})=>client.callTool({name,arguments:args});
  async function ok(name,args={}) {
    const r=await call(name,args);
    assert.ok(!r.isError,r.content[0].text);
    return JSON.parse(r.content[0].text);
  }
  let db;
  try {
    await client.connect(transport);
    const desktop=await readFile(new URL('../../dist/index.html',import.meta.url),'utf8');
    const version=desktop.match(/id="client-version">([0-9]+\.[0-9]+\.[0-9]+)</)?.[1];
    assert.ok(version,'Expected desktop version in the Settings panel');
    assert.equal(client.getServerVersion().version,version,'App and MCP must ship with the same version');
    assert.ok((await client.listTools()).tools.some(t=>t.name==='score_prompt'));
    db=new DatabaseSync(file,{readOnly:true});
    assert.deepEqual(JSON.parse(db.prepare('SELECT data FROM workspace WHERE id=1').get().data).projects,[]);
    assert.deepEqual(await ok('list_workspace'),[]);
    const project=await ok('create_project',{name:'测试'});
    const mod=await ok('create_module',{projectId:project.id,name:'模块'});
    const draft={moduleId:mod.id,name:'摘要',body:'  总结 {{input}}。\n'};
    const {id}=await ok('create_prompt',draft);
    const firstDraft=JSON.parse(db.prepare('SELECT data FROM workspace WHERE id=1').get().data);
    assert.deepEqual([firstDraft.projectId,firstDraft.moduleId,firstDraft.promptId],[project.id,mod.id,id]);
    assert.equal((await ok('search_prompts',{query:'{{input}}'}))[0].id,id);
    const unchanged=db.prepare('SELECT revision FROM workspace').get().revision;
    for(const [skill,name] of [['optimize','optimize_prompt'],['evaluate','evaluate_prompt']]){
      const text=await readFile(new URL('../skills/'+skill+'/SKILL.md',import.meta.url),'utf8');
      const uri='prompt-manager://skills/'+skill;
      assert.equal((await client.readResource({uri})).contents[0].text,text);
      assert.equal((await client.getPrompt({name,arguments:{id}})).messages[0].content.text,text);
      assert.equal((await call(name,{id})).content[0].text,text);
    }
    assert.equal(db.prepare('SELECT revision FROM workspace').get().revision,unchanged);
    const body='按三条要点总结 {{input}}。\n';
    await ok('update_prompt',{id,expectedBody:draft.body,body});
    assert.ok((await call('update_prompt',{id,expectedBody:draft.body,body:'stale'})).isError);
    const scores={goal:90,instructions:80,execution:85,ambiguity:75,robustness:70};
    const initial=await ok('save_version',{id,title:'先存档再评分',expectedBody:body});
    assert.ok((await call('score_prompt',{id,expectedBody:draft.body,scores,note:''})).isError);
    assert.equal((await ok('score_prompt',{id,expectedBody:body,scores,note:'缺少空输入约定。'})).average,80);
    const matched=await ok('get_version',{id,versionId:initial.id});
    assert.deepEqual(matched.review.scores,scores);
    assert.equal(matched.reviewOrigin,'matching-body');
    const v=await ok('save_version',{id,title:'已评分',note:'验收',expectedBody:body});
    const saved=db.prepare('SELECT revision,data FROM workspace WHERE id=1').get();
    const peer=new Client({name:'second-agent',version:'1'});
    try {
      await peer.connect(new StdioClientTransport({command:process.execPath,args:[service],env:{PROMPT_MANAGER_DB:file}}));
      const response=await peer.callTool({name:'get_prompt',arguments:{id}});
      const reopened=JSON.parse(response.content[0].text);
      assert.equal(reopened.body,body);
      assert.deepEqual(reopened.review.scores,scores);
      assert.equal(reopened.versions[0].id,v.id);
      assert.deepEqual(db.prepare('SELECT revision,data FROM workspace WHERE id=1').get(),saved);
    } finally {await peer.close();}
    await ok('update_prompt',{id,expectedBody:body,body:'下一稿'});
    assert.equal((await ok('get_prompt',{id})).review,null);
    assert.deepEqual((await ok('get_version',{id,versionId:v.id})).review.scores,scores);
    await ok('use_version',{id,versionId:v.id,expectedBody:'下一稿'});
    assert.deepEqual((await ok('get_prompt',{id})).review.scores,scores);
    const moved=await ok('create_module',{projectId:project.id,name:'新模块'});
    await ok('move_prompt',{id,moduleId:moved.id});
    const trash=await ok('trash_item',{id,kind:'prompt'});
    assert.equal((await ok('list_trash'))[0].trashId,trash.trashId);
    await ok('restore_item',{...trash,name:'已恢复'});
    assert.equal((await ok('get_prompt',{id})).name,'已恢复');
    const projectTrash=await ok('trash_item',{kind:'project',id:project.id});
    assert.ok((await call('purge_item',{...projectTrash,confirmName:'其他项目'})).isError);
    await ok('purge_item',{...projectTrash,confirmName:'测试'});
    assert.deepEqual(await ok('list_workspace'),[]);
  }finally{
    await client.close();db?.close();await rm(temp,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  }
});
