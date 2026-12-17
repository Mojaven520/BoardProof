import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { newBoard } from '../src/eda.mjs';

const program = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
const exec = (...args)=>spawnSync(process.execPath,[program,...args],{encoding:'utf8'});
test('缺少输入、超出选型范围、覆盖已有输出时，调用 EDA 前拒绝',()=>{
  for(const [args,rx] of [
    [['audit'],/--from/],
    [['extend','--from','nothing','--r2','33'],/1000/],
    [['demo','--out','.'],/已存在/],
    [['draw','--r2','1000'],/双灯版/],
    [['demo','--from','unused'],/--from/]
  ]){
    const r=exec(...args);
    assert.equal(r.status,1);
    assert.match(r.stderr,rx);
  }
});
test('新建工程不覆盖同名目录，多页输入不交给编辑器',()=>{
  const root=fs.mkdtempSync(join(tmpdir(),'boardproof-test-'));
  try{
    const original=newBoard(root,'A');
    const content=fs.readFileSync(original,'utf8');
    assert.throws(()=>newBoard(root,'A'),/EEXIST/);
    assert.equal(fs.readFileSync(original,'utf8'),content);
    const data=JSON.parse(content);
    data.profile.sheets={a:{},b:{}};
    fs.writeFileSync(original,JSON.stringify(data));
    assert.throws(()=>newBoard(root,'B',original),/单板单页/);
  }finally{
    if (root.startsWith(join(tmpdir(),'boardproof-test-')) && !fs.lstatSync(root).isSymbolicLink())
      fs.rmSync(root,{recursive:true,force:true});
  }
});
