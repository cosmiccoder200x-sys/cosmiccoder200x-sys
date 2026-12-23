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
    // Use the same non-authentication timezone preference as the profile owner.
    if(new URL(url).origin==='https://github.com') headers.Cookie='tz='+encodeURIComponent(PROFILE_TIMEZONE);
    // The job-scoped token is used only for account creation metadata, never sent to github.com HTML endpoints.
    if(new URL(url).origin==='https://api.github.com' && process.env.GITHUB_TOKEN) headers.Authorization='Bearer '+process.env.GITHUB_TOKEN;
    const r=await fetchImpl(url,{headers,redirect:'error',signal:AbortSignal.timeout(30000)});
    if(r.ok) return r;
    if(attempt<2 && (r.status===429 || r.status>=500)) { await new Promise(r=>setTimeout(r,1000*(attempt+1))); continue; }
    throw new Error('Public GitHub calendar request failed: HTTP '+r.status+' at '+new URL(url).hostname);
  }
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
  return {login:user.login,name:user.name||user.login,historyFrom,days,yearly};
}
module.exports={assertContinuous,parseCalendar,fetchProfileCalendar,PROFILE_TIMEZONE};
