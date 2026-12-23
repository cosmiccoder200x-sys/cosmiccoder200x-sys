'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { longestRun, prepareTerminalData, clarifyLabels } = require('./generate-terminal.cjs');
const analytics = require('../.terminal-engine/src/analytics.js');

const makeDays = (count, from = '2026-01-01') => Array.from({ length: count }, (_, i) => ({
  date: analytics.addDays(from, i),
  count: 0,
}));

test('longest streak includes runs outside the chart window', () => {
  const days = makeDays(730);
  for (let i = 400; i < 425; i++) days[i].count = 2;
  for (let i = 720; i < 731 && i < 730; i++) days[i].count = 1;
  const { model, historicalLongest } = prepareTerminalData(days, days.at(-1).date, analytics);
  assert.equal(historicalLongest, 25);
  assert.equal(model.stats.longestStreak, 25);
  assert.equal(model.stats.total, 10);
});

test('current streak can cross the 90-day chart boundary', () => {
  const days = makeDays(730);
  for (let i = 630; i < 730; i++) days[i].count = 1;
  const { model, historicalLongest } = prepareTerminalData(days, days.at(-1).date, analytics);
  assert.equal(historicalLongest, 100);
  assert.equal(model.stats.currentStreak, 100);
  assert.equal(model.stats.total, 90);
});

test('unfinished month does not receive misleading month-over-month percent', () => {
  const days = makeDays(730, '2024-12-24');
  for (const d of days) d.count = 1;
  const { model } = prepareTerminalData(days, days.at(-1).date, analytics);
  assert.equal(model.months.at(-1).pct, null);
});

test('label fixes keep period definitions explicit', () => {
  assert.equal(clarifyLabels('>LONGEST</text> >TOTAL</text> >LIVE</text>'), '>LONGEST ALL</text> >TOTAL 90D</text> >AUTO</text>');
});

test('rejects incomplete chart history', () => {
  const days = makeDays(20);
  assert.throws(() => prepareTerminalData(days, days.at(-1).date, analytics), /Incomplete 90-day/);
});

const { parseCalendar, assertContinuous } = require('./profile-calendar.cjs');
const { longestInterval } = require('./generate-terminal.cjs');
function markup(days, total = days.reduce((a,d)=>a+d.count,0)) {
  return '<h2>'+total+' contributions in 2026</h2>'+days.map((d,i)=>
    '<td class="ContributionCalendar-day" id="contribution-day-'+i+'" data-date="'+d.date+'" data-level="'+(d.count?1:0)+'"></td>'+
    '<tool-tip for="contribution-day-'+i+'">'+(d.count||'No')+' contributions on December 3rd.</tool-tip>').join('');
}
test('profile calendar preserves explicit zero and positive counts', () => {
  const d=[{date:'2026-12-02',count:42},{date:'2026-12-03',count:3},{date:'2026-12-04',count:0}];
  assert.deepEqual(parseCalendar(markup(d),d[0].date,d.at(-1).date).days,d);
  assert.throws(()=>parseCalendar(markup(d,44),d[0].date,d.at(-1).date),/does not match/);
  assert.throws(()=>parseCalendar(markup([d[0],d[2]]),d[0].date,d.at(-1).date),/Missing/);
  assert.throws(()=>parseCalendar(markup([d[0],d[0],d[1],d[2]]),d[0].date,d.at(-1).date),/duplicate/);
  assert.throws(()=>parseCalendar(markup(d).replace('3 contributions','unknown'),d[0].date,d.at(-1).date),/unrecognized/);
});
test('official November–December dates form an 18-day streak, not 11', () => {
  const d=makeDays(19,'2026-11-22');
  for(let i=0;i<18;i++)d[i].count=1;
  assert.equal(longestRun(d),18);
  assert.deepEqual(longestInterval(d),{start:'2026-11-22',end:'2026-12-09'});
});
test('current partial day does not reset streak; weekly and monthly totals match dates',()=>{
  const d=makeDays(365,'2026-01-01');
  for(const x of d)x.count=1;
  d.at(-1).count=0;
  const {model}=prepareTerminalData(d,d.at(-1).date,analytics);
  assert.equal(model.stats.currentStreak,364);
  assert.equal(model.months.at(-1).partial,true);
  assert.equal(model.months.at(-1).total,30);
  assert.equal(model.weekly.at(-1).partial,true);
  assert.equal(model.heat.flat().filter(Boolean).at(-1).count,0);
});
test('missing date cannot be silently counted as zero',()=>{
  const d=makeDays(100);
  d.splice(12,1);
  assert.throws(()=>assertContinuous(d,d[0].date,d.at(-1).date),/Missing/);
});

const {reconcileOwnerCalendar,OWNER_CALENDAR_AUDIT}=require('./profile-calendar.cjs');
test('verified owner date pairs reconcile without changing totals or silently overwriting changed data',()=>{
 const raw=OWNER_CALENDAR_AUDIT.flat().map(x=>({date:x.date,count:x.publicCount}));
 const fixed=reconcileOwnerCalendar(raw);
 assert.deepEqual(fixed.days,OWNER_CALENDAR_AUDIT.flat().map(x=>({date:x.date,count:x.ownerCount})));
 assert.equal(raw.reduce((a,x)=>a+x.count,0),fixed.days.reduce((a,x)=>a+x.count,0));
 assert.equal(reconcileOwnerCalendar(fixed.days).corrections.length,0);
 raw[0].count++;
 assert.throws(()=>reconcileOwnerCalendar(raw),/recheck signed-in profile/);
});
