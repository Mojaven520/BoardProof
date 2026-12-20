import fs from 'node:fs';
import {resolve,dirname} from 'node:path';
import {renderReview} from '../../src/checkup/review.mjs';
import {decide} from '../../src/checkup/intent.mjs';

const data=name=>JSON.parse(fs.readFileSync(new URL('../../test/data/'+name+'.json',import.meta.url)));
const {cases}=data('intent-replay'),goals=data('intent-goals');
for(const item of cases){
  item.exampleSwap=goals.swap;
  item.result=decide(item.facts,item.intent);
}
const output=resolve('out/boardproof-intent.html');
fs.mkdirSync(dirname(output),{recursive:true});
fs.writeFileSync(output,renderReview(cases,{demo:true}));
console.log(output);
