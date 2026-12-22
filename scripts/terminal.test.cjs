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
  assert.equal(clarifyLabels('>LONGEST</text> >TOTAL</text> >LIVE</text>'), '>LONGEST 730D</text> >TOTAL 90D</text> >AUTO</text>');
});

test('rejects incomplete chart history', () => {
  const days = makeDays(20);
  assert.throws(() => prepareTerminalData(days, days.at(-1).date, analytics), /Incomplete 90-day/);
});
