'use strict';

const fs = require('node:fs');
const path = require('node:path');

const USER = 'cosmiccoder200x-sys';
const CHART_DAYS = 90;
const STREAK_DAYS = 730;
const ENGINE = path.resolve(__dirname, '../.terminal-engine/src');

function longestRun(days) {
  let run = 0;
  let best = 0;
  for (const d of days) {
    run = d.count > 0 ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return best;
}

function prepareTerminalData(days, today, analytics) {
  const { analyze, addDays } = analytics;
  const chartFrom = addDays(today, 1 - CHART_DAYS);
  const model = analyze(days, { from: chartFrom, today });
  const chartDays = days.filter((d) => d.date >= chartFrom && d.date <= today);
  if (chartDays.length !== CHART_DAYS) {
    throw new Error('Incomplete 90-day contribution history: refusing to render misleading totals');
  }
  const historicalLongest = longestRun(days);
  // The upstream renderer calculates the longest streak only inside the 90-day chart.
  // Override it with the full fetched history, without modifying the chart's 90-day metrics.
  model.stats.longestStreak = historicalLongest;
  // Never calculate a month-over-month comparison for a month that is still in progress.
  model.months = model.months.map((m) => ({ ...m, pct: m.partial ? null : m.pct }));
  return { model, chartDays, historicalLongest };
}

function clarifyLabels(svg) {
  return svg
    .replace('>LIVE</text>', '>AUTO</text>')
    .replace('90 SESSIONS  SRC GITHUB GRAPHQL', '90 CALENDAR DAYS  SRC GITHUB GRAPHQL')
    .replace('>LONGEST</text>', '>LONGEST 730D</text>')
    .replace('>TOTAL</text>', '>TOTAL 90D</text>')
    .replace('>ACTIVE DAYS</text>', '>ACTIVE 90D</text>')
    .replace('>MONTHLY CLOSE  6M</text>', '>MONTHLY ACTIVITY  6M</text>');
}

async function main() {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error('Missing GITHUB_TOKEN for contribution GraphQL API');
  const { fetchCalendar } = require(path.join(ENGINE, 'github.js'));
  const analytics = require(path.join(ENGINE, 'analytics.js'));
  const { render, DEFAULT_SHOW } = require(path.join(ENGINE, 'render.js'));
  const today = analytics.iso(new Date());
  const historyFrom = analytics.addDays(today, 1 - STREAK_DAYS);
  const { login, name, days } = await fetchCalendar({ login: USER, from: historyFrom, to: today, token });
  if (days.length !== STREAK_DAYS) {
    throw new Error('Incomplete historical contribution calendar: refusing to render');
  }

  const { model, chartDays, historicalLongest } = prepareTerminalData(days, today, analytics);
  const generatedAt = new Date().toISOString().slice(0, 16).replace('T', ' ') + 'Z';
  const outputDir = path.resolve(__dirname, '../assets');
  fs.mkdirSync(outputDir, { recursive: true });
  const display = { ...model, user: { login, name }, generatedAt };
  for (const [filename, theme] of [['terminal-dark.svg', 'tradingview'], ['terminal-light.svg', 'light']]) {
    const svg = clarifyLabels(render(display, { theme, show: new Set(DEFAULT_SHOW), animate: true }));
    if (!svg.includes('LONGEST 730D') || !svg.includes(String(historicalLongest))) {
      throw new Error('Terminal render failed verification for ' + filename);
    }
    fs.writeFileSync(path.join(outputDir, filename), svg);
  }

  const report = {
    generatedAt,
    source: 'GitHub GraphQL contributionsCollection.contributionCalendar',
    timezone: 'UTC',
    note: 'GitHub contributions are not stock prices; OHLC and DEVX are calculated visualizations of daily activity.',
    dataVisibility: 'Counts reflect only activity visible to the supplied GitHub token and GitHub account visibility settings.',
    longestStreak: { days: historicalLongest, period: { from: historyFrom, to: today }, definition: 'Consecutive UTC calendar days with at least one contribution' },
    chart: {
      from: chartDays[0].date,
      to: chartDays[chartDays.length - 1].date,
      days: CHART_DAYS,
      totalContributions: model.stats.total,
      activeDays: model.stats.activeDays,
      currentStreak: model.stats.currentStreak,
      averagePerDay: Number(model.stats.avg.toFixed(2)),
      bestDay: model.stats.best,
      dailyCounts: chartDays,
    },
    monthly: model.months.map(({ key, total, partial, pct }) => ({
      month: key,
      contributions: total,
      incomplete: partial,
      percentVsPreviousCompletedMonth: partial || pct == null ? null : Number(pct.toFixed(2)),
    })),
  };
  const actualTotal = report.chart.dailyCounts.reduce((sum, d) => sum + d.count, 0);
  if (actualTotal !== report.chart.totalContributions) {
    throw new Error('Chart total and underlying daily contribution counts disagree');
  }
  fs.writeFileSync(path.join(outputDir, 'terminal-data.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ generatedAt, chartTotal: actualTotal, activeDays: report.chart.activeDays, historicalLongest, latestDate: today }));
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Terminal generation failed:', err.message);
    process.exitCode = 1;
  });
}

module.exports = { longestRun, prepareTerminalData, clarifyLabels };
