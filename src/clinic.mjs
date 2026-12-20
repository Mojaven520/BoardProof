import fs from 'node:fs'
import {requirements,auditBoard,auditPins} from './audit.mjs'
const load=name=>JSON.parse(fs.readFileSync(new URL('../docs/runs/'+name+'.json',import.meta.url)))
const demo=load('demo')
const cases=[demo.boards['LED-B'].observed,{sch:demo.fault.observed},load('wrong').boards.input.observed]
const evidence=cases.map(({sch,pcb})=>({
  sch,pcb:pcb&&{pins:pcb.pins,drc:pcb.drc,unrouted:pcb.unrouted},
  checks:[1000,5100].map(r=>pcb?auditBoard({sch,pcb},requirements(2,r)):auditPins(sch.pins,requirements(2,r)))
}))
const html=fs.readFileSync(new URL('clinic.html',import.meta.url),'utf8')
fs.writeFileSync(process.argv[2]||'clinic.html',html.replace('/*DATA*/',JSON.stringify(evidence).replaceAll('<','\\u003c')),{flag:'wx'})
