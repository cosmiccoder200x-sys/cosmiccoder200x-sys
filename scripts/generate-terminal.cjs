'use strict';

const fs = require('node:fs');
const path = require('node:path');

const USER = 'cosmiccoder200x-sys';
const CHART_DAYS = 90;
const { fetchProfileCalendar, assertContinuous, PROFILE_TIMEZONE } = require('./profile-calendar.cjs');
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

function longestInterval(days) {
  let best = 0, run = 0, start = null, end = null;
  for (let i=0;i<days.length;i++) {
    run = days[i].count > 0 ? run + 1 : 0;
    if (run > best) { best = run; start = days[i-run+1].date; end = days[i].date; }
  }
  return { start, end };
}

function prepareTerminalData(days, today, analytics) {
  const { analyze, addDays } = analytics;
  assertContinuous(days, days[0]?.date, today);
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
  model.months = model.months.map((m) => ({ ...m, partial: m.key === today.slice(0,7), pct: m.key === today.slice(0,7) ? null : m.pct }));
  model.weekly = model.weekly.map((w) => ({ ...w, partial: addDays(w.start, 6) >= today }));
  return { model, chartDays, historicalLongest };
}

function clarifyLabels(svg) {
  return svg
    .replace('>LIVE</text>', '>AUTO</text>')
    .replace('90 SESSIONS  SRC GITHUB GRAPHQL', '90 CALENDAR DAYS  SRC GITHUB PROFILE')
    .replace('>LONGEST</text>', '>LONGEST ALL</text>')
    .replace('>TOTAL</text>', '>TOTAL 90D</text>')
    .replace('>ACTIVE DAYS</text>', '>ACTIVE 90D</text>')
    .replace('>MONTHLY CLOSE  6M</text>', '>MONTHLY ACTIVITY  6M</text>')
    .replace('>DEVX 1D</tspan>', '>ACTIVITY 1D</tspan>')
    .replaceAll('>SHARPE</text>', '>MEAN / SD</text>')
    .replaceAll('SHARPE ', 'MEAN/SD ');
}

function renderStreakCard(report) {const values=[report.lifetimeTotal,report.chart.currentStreak,report.longestStreak.days];const labels=["Total Contributions","Current Streak","Longest Streak"];const dates=[report.longestStreak.period.from+" to "+report.chart.to,"Through "+report.chart.to,report.longestStreak.start+" to "+report.longestStreak.end];return '<svg xmlns="http://www.w3.org/2000/svg" width="780" height="170" viewBox="0 0 780 170"><rect width="780" height="170" rx="12" fill="#1a1b27"/><path d="M260 25V145 M520 25V145" stroke="#414868"/>'+values.map((v,i)=>'<g text-anchor="middle" font-family="Arial,sans-serif" transform="translate('+(130+i*260)+',0)"><text y="62" font-size="32" font-weight="bold" fill="#7aa2f7">'+v+'</text><text y="91" font-size="16" fill="#c0caf5">'+labels[i]+'</text><text y="117" font-size="12" fill="#a9b1d6">'+dates[i]+'</text></g>').join("")+"</svg>";}

async function main() {
  const analytics = require(path.join(ENGINE, 'analytics.js'));
  const { render, DEFAULT_SHOW } = require(path.join(ENGINE, 'render.js'));
  const today = new Intl.DateTimeFormat('en-CA',{timeZone:PROFILE_TIMEZONE,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const { login, name, days, historyFrom, yearly, corrections } = await fetchProfileCalendar(USER, today);

  const { model, chartDays, historicalLongest } = prepareTerminalData(days, today, analytics);
  const generatedAt = new Date().toISOString().slice(0, 16).replace('T', ' ') + 'Z';
  const outputDir = path.resolve(__dirname, '../assets');
  fs.mkdirSync(outputDir, { recursive: true });
  const display = { ...model, user: { login, name }, generatedAt };
  for (const [filename, theme] of [['terminal-dark.svg', 'tradingview'], ['terminal-light.svg', 'light']]) {
    const svg = clarifyLabels(render(display, { theme, show: new Set(DEFAULT_SHOW), animate: true }));
    if (!svg.includes('LONGEST ALL') || !svg.includes(String(historicalLongest))) {
      throw new Error('Terminal render failed verification for ' + filename);
    }
    fs.writeFileSync(path.join(outputDir, filename), svg);
  }

  const report = {
    generatedAt,
    source: 'GitHub public profile calendar with verified signed-in date reconciliation',
    timezone: 'GitHub profile dates; refresh cutoff '+PROFILE_TIMEZONE,
    audit: { verifiedOn: '2026-12-23', corrections, scope: 'Exact date pairs compared with signed-in GitHub profile; new dates use public calendar until independently audited.' },
    note: 'GitHub contributions are not stock prices; OHLC and DEVX are calculated visualizations of daily activity.',
    dataVisibility: 'Public profile aggregates, including anonymized private activity when enabled, plus independently verified owner-calendar date corrections. The job token is used only for account metadata.',
    longestStreak: { days: historicalLongest, period: { from: historyFrom, to: today }, definition: 'Consecutive GitHub profile dates with at least one contribution', ...longestInterval(days) },
    lifetimeTotal: days.reduce((a,d) => a+d.count, 0),
    yearly,
    history: days,
    weekly: model.weekly,
    heatmap: model.heat,
    indicators: { stats: model.stats, devx: model.di, candles: model.candles, sma20: model.sma, bandUpper: model.bandU, bandLower: model.bandL },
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
  fs.writeFileSync(path.join(outputDir, 'streak.svg'), renderStreakCard(report));
  console.log(JSON.stringify({ generatedAt, chartTotal: actualTotal, activeDays: report.chart.activeDays, historicalLongest, latestDate: today }));
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Terminal generation failed:', err.message);
    process.exitCode = 1;
  });
}

module.exports = { longestRun, longestInterval, prepareTerminalData, clarifyLabels };
