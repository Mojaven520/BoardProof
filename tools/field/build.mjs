import fs from 'node:fs';
import {resolve,dirname} from 'node:path';
import assert from 'node:assert/strict';
import {netGroups} from '../../src/checkup/netGroups.mjs';

const read=path=>fs.readFileSync(new URL(path,import.meta.url),'utf8');
const {samples,summary}=JSON.parse(read('../../test/data/public-cases.json'));
const {versions,format,editor}=JSON.parse(read('../../test/data/serial-replay.json'));
for(const version of versions){
  const m=netGroups(version.terminals);
  assert.equal(m.renamed.length,version.renamed);
  assert.equal(m.changes.length,version.changes);
  assert.ok(version.terminals.every(p=>p.pcb===p.pad));
  version.peers=m.changes.flatMap(c=>c.peer?[c.peer]:[]);
}
assert.deepEqual(versions[1].drc,versions[2].drc);
const local=process.argv.includes('--local-reports');
const output=resolve(local?'out/bp3/public.html':'out/boardproof-demo.html');
fs.mkdirSync(dirname(output),{recursive:true});
if(local)for(const id of [...samples.map(s=>s.id),'rename','swap']){
  assert.ok(fs.existsSync(resolve(dirname(output),id+'-run/report.html')));
}
const payload=JSON.stringify({samples,summary,versions,format,editor,local}).replaceAll('<','\\u003c');
const html=read('contrast.html').replace('/*DATA*/',()=>payload);
fs.writeFileSync(output,html);
console.log(output);
