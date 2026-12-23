'use strict';
const DAY = 86400000;
const PROFILE_TIMEZONE = 'Asia/Kolkata';
const next = (date) => new Date(Date.parse(date+'T00:00:00Z')+DAY).toISOString().slice(0,10);
const dateOK = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s;

function assertContinuous(days, from, to) {
  if (!dateOK(from) || !dateOK(to) || from > to) throw new Error('Invalid calendar boundaries');
  let expected = from;
  for (const d of days) {
    if (d.date !== expected || !Number.isSafeInteger(d.count) || d.count < 0) throw new Error('Missing, duplicate or invalid contribution date: '+expected);
    expected = next(expected);
  }
  if (expected !== next(to)) throw new Error('Incomplete contribution calendar: expected through '+to);
}
const attributes = (tag) => Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*["']([^"']*)["']/g)].map(m=>[m[1],m[2]]));
const plain = (s) => s.replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/g,' ').replace(/\s+/g,' ').trim();

function parseCalendar(html, from, to) {
  const tips = new Map();
  for (const m of html.matchAll(/<tool-tip\b([^>]*)>([\s\S]*?)<\/tool-tip>/gi)) {
    const a=attributes(m[1]);
    if (a.for && a.for.startsWith('contribution-day')) tips.set(a.for,plain(m[2]));
  }
  const counts = new Map();
  for (const m of html.matchAll(/<td\b([^>]*)>/gi)) {
    const a=attributes(m[1]), date=a['data-date'];
    if (!a.class?.split(/\s+/).includes('ContributionCalendar-day') || !date || date < from || date > to) continue;
    if (!dateOK(date) || counts.has(date)) throw new Error('Invalid or duplicate date '+date);
    const tip=tips.get(a.id);
    const match=tip?.match(/^(No|[\d,]+) contribution(?:s)? on /i);
    if (!match) throw new Error('Missing or unrecognized count for '+date);
    const count=match[1].toLowerCase()==='no'?0:Number(match[1].replace(/,/g,''));
    if (!Number.isSafeInteger(count) || count<0 || (count===0)!==(a['data-level']==='0')) throw new Error('Invalid calendar count/level for '+date);
    counts.set(date,count);
  }
  const days=[...counts].sort(([a],[b])=>a.localeCompare(b)).map(([date,count])=>({date,count}));
  assertContinuous(days,from,to);
  const total=days.reduce((a,d)=>a+d.count,0);
  const headings=[...html.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi)].map(m=>plain(m[1]));
  const heading=headings.map(h=>h.match(/^([\d,]+) contributions? in (?:the last year|\d{4})$/i)).find(Boolean);
  if (!heading || Number(heading[1].replace(/,/g,''))!==total) throw new Error('Calendar total does not match GitHub profile heading for '+from+' to '+to);
  return {days,total};
}
async function get(url, fetchImpl) {
  for(let attempt=0;attempt<3;attempt++) {
    const headers={'User-Agent':'profile-contribution-calendar-audit','Accept-Language':'en-US,en;q=0.9'};
    // The job-scoped token is used only for account creation metadata, never sent to github.com HTML endpoints.
    if(new URL(url).origin==='https://api.github.com' && process.env.GITHUB_TOKEN) headers.Authorization='Bearer '+process.env.GITHUB_TOKEN;
    const r=await fetchImpl(url,{headers,redirect:'error',signal:AbortSignal.timeout(30000)});
    if(r.ok) return r;
    if(attempt<2 && (r.status===429 || r.status>=500)) { await new Promise(r=>setTimeout(r,1000*(attempt+1))); continue; }
    throw new Error('Public GitHub calendar request failed: HTTP '+r.status+' at '+new URL(url).hostname);
  }
}
// Independently observed in the signed-in profile on 2026-12-23.
 // Only reconcile exact, count-preserving adjacent date pairs; never invent counts.
const OWNER_CALENDAR_AUDIT = [
  [
    {
      "date": "2026-07-01",
      "publicCount": 2,
      "ownerCount": 1
    },
    {
      "date": "2026-07-02",
      "publicCount": 3,
      "ownerCount": 4
    }
  ],
  [
    {
      "date": "2026-07-14",
      "publicCount": 1,
      "ownerCount": 0
    },
    {
      "date": "2026-07-15",
      "publicCount": 2,
      "ownerCount": 3
    }
  ],
  [
    {
      "date": "2026-08-11",
      "publicCount": 2,
      "ownerCount": 1
    },
    {
      "date": "2026-08-12",
      "publicCount": 0,
      "ownerCount": 1
    }
  ],
  [
    {
      "date": "2026-12-02",
      "publicCount": 45,
      "ownerCount": 42
    },
    {
      "date": "2026-12-03",
      "publicCount": 0,
      "ownerCount": 3
    }
  ]
];
function reconcileOwnerCalendar(days, pairs = OWNER_CALENDAR_AUDIT) {
  const byDate=new Map(days.map(d=>[d.date,d.count]));
  const corrections=[];
  for(const pair of pairs){
    if(pair.length!==2 || next(pair[0].date)!==pair[1].date ||
       pair.reduce((s,x)=>s+x.publicCount-x.ownerCount,0)!==0) throw new Error('Invalid owner-calendar audit pair');
    if(pair.every(x=>byDate.get(x.date)===x.ownerCount)) continue;
    if(!pair.every(x=>byDate.get(x.date)===x.publicCount))
      throw new Error('Previously audited dates changed; recheck signed-in profile: '+pair.map(x=>x.date).join(', '));
    for(const x of pair){byDate.set(x.date,x.ownerCount);corrections.push(x);}
  }
  return {days:days.map(d=>({date:d.date,count:byDate.get(d.date)})),corrections};
}

async function fetchProfileCalendar(login,today,fetchImpl=globalThis.fetch) {
  if(!/^[a-z\d-]+$/i.test(login)||!dateOK(today)) throw new Error('Invalid profile or date');
  const user=await (await get('https://api.github.com/users/'+login,fetchImpl)).json();
  if(user.login?.toLowerCase()!==login.toLowerCase()||!dateOK(user.created_at?.slice(0,10))) throw new Error('Could not verify account age');
  const historyFrom=user.created_at.slice(0,4)+'-01-01';
  const days=[],yearly=[];
  for(let year=Number(historyFrom.slice(0,4));year<=Number(today.slice(0,4));year++){
    const from=year+'-01-01',to=year===Number(today.slice(0,4))?today:year+'-12-31';
    // This is the same calendar resource used by the GitHub profile year selector.
    const qs=new URLSearchParams({from,to});
    let result;
    try{
      const html=await (await get('https://github.com/users/'+login+'/contributions?'+qs,fetchImpl)).text();
      result=parseCalendar(html,from,to);
    }catch(first){
      // If the fragment format changes, try the full official year page; never use
      // zeros, token-limited GraphQL counts, or previously cached counts as a fallback.
      const month=to.slice(0,7)+'-01';
      const query=new URLSearchParams({tab:'overview',from:month,to});
      const html=await (await get('https://github.com/'+login+'?'+query,fetchImpl)).text();
      result=parseCalendar(html,from,to);
    }
    days.push(...result.days);
    yearly.push({year,from,to,total:result.total});
  }
  assertContinuous(days,historyFrom,today);
  const reconciled=reconcileOwnerCalendar(days);
  return {login:user.login,name:user.name||user.login,historyFrom,yearly,...reconciled};
}
module.exports={assertContinuous,parseCalendar,fetchProfileCalendar,PROFILE_TIMEZONE,reconcileOwnerCalendar,OWNER_CALENDAR_AUDIT};
