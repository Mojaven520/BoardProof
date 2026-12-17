import { isDeepStrictEqual } from 'node:util';

// Each row names the reference, catalogue number and networks of pins 1 and 2.
export function requirements(branches, r2 = 1000) {
  if (![1, 2].includes(branches) || ![1000, 5100].includes(r2))
    throw Error('仅支持一至两路指示灯，R2 可选 1000 或 5100 Ω');
  const rows = [
    ['J1', 'C3202445', 'VIN', 'GND'],
    ['R1', 'C21190', 'VIN', 'LED_A'],
    ['D1', 'C2286', 'LED_A', 'GND'],
  ];
  if (branches === 2) rows.push(
    ['R2', r2 === 5100 ? 'C23186' : 'C21190', 'VIN', 'LED_B'],
    ['D2', 'C2286', 'LED_B', 'GND']
  );
  return rows;
}

function components(rows, expected, source) {
  const found = new Map(), issues = [];
  for (const row of rows) {
    const [ref] = row;
    if (found.has(ref)) issues.push({ source, code: 'DUPLICATE', ref });
    if (!expected.some(r => r[0] === ref)) issues.push({ source, code: 'EXTRA', ref });
    found.set(ref, row);
  }
  for (const [ref, part] of expected) {
    const actual = found.get(ref)?.[1];
    if (!found.has(ref)) issues.push({ source, code: 'MISSING', ref });
    else if (part !== actual) issues.push({ source, code: 'PART_NUMBER', ref, expected: part, actual });
  }
  return { found, issues };
}

export function auditPins(rows, expected, source = 'schematic') {
  const { found, issues } = components(rows, expected, source);
  for (const [ref, , ...nets] of expected) {
    if (!found.has(ref)) continue;
    const actual = found.get(ref).slice(2);
    if (nets.length !== actual.length) issues.push({ source, code: 'PIN_COUNT', ref });
    nets.forEach((net, i) => {
      if (actual[i] !== net) issues.push({
        source, code: 'PIN_NET', ref, pin: i+1, expected: net, actual: actual[i] ?? null
      });
    });
  }
  return issues;
}

export function auditBoard({ sch, pcb }, expected) {
  const issues = [
    ...auditPins(sch.pins, expected),
    ...auditPins(pcb.pins, expected, 'pcb'),
    ...components(pcb.parts, expected, 'layout').issues
  ];
  if (!Array.isArray(sch.errors) || sch.errors.length)
    issues.push({ code: 'SCHEMATIC_DRC', details: sch.errors });
  if (pcb.drc !== 'passed' || pcb.violations !== 0 || pcb.failedItems !== 0)
    issues.push({ code: 'PCB_DRC', state: pcb.drc, count: pcb.violations });
  if (pcb.unrouted !== 0) issues.push({ code: 'UNROUTED', count: pcb.unrouted });
  if (pcb.outline.length !== 1 || pcb.outline[0][0] !== true)
    issues.push({ code: 'OUTLINE_LOCK' });
  if (pcb.parts.find(p => p[0] === 'J1')?.[5] !== true) issues.push({ code: 'J1_LOCK' });
  if (!pcb.top.length) issues.push({ code: 'NO_TRACKS' });
  return issues;
}

// Project collinear segments onto the original direction, then merge intervals.
// All lengths in this comparison are mil. Only straight top-layer tracks are read.
const eps = 1e-5;
export function covered([net, x, y, X, Y, width], lines) {
  const dx = X-x, dy = Y-y, length = Math.hypot(dx,dy);
  if (!(length > eps) || !(width > 0)) return false;
  const projection = (u,v) => ((u-x)*dx + (v-y)*dy)/length;
  const distance = (u,v) => Math.abs((u-x)*dy - (v-y)*dx)/length;
  const ranges = [];
  for (const [n,a,b,c,d,w] of lines) {
    if (![a,b,c,d,w].every(Number.isFinite) || n !== net || Math.abs(w-width) > eps) continue;
    if (distance(a,b) > eps || distance(c,d) > eps) continue;
    const p = projection(a,b), q = projection(c,d);
    ranges.push([Math.min(p,q), Math.max(p,q)]);
  }
  let end = 0;
  for (const [l,r] of ranges.sort((a,b) => a[0]-b[0])) {
    if (l > end+eps) break;
    end = Math.max(end,r);
  }
  return end >= length-eps;
}

export function compare(before, after) {
  const issues = [];
  if (!isDeepStrictEqual(before.outline,after.outline)) issues.push({code: 'OUTLINE_CHANGED'});
  for (const p of before.parts) {
    const q = after.parts.find(x => x[0] === p[0]);
    const unchanged = q && q[1] === p[1] && Math.hypot(q[2]-p[2], q[3]-p[3]) < eps &&
      Math.abs(Math.sin((q[4]-p[4])*Math.PI/360)) < 1e-8 && q[5] === p[5] && q[6] === p[6];
    if (!unchanged) issues.push({code: 'PART_CHANGED', ref: p[0], before: p, after: q});
  }
  let kept = 0;
  for (const line of before.top) {
    if (covered(line,after.top)) kept++;
    else issues.push({code: 'TRACK_CHANGED', line});
  }
  return { kept, total: before.top.length, issues };
}
