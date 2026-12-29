import {test,expect} from '@playwright/test';
const base='http://127.0.0.1:8080';
test.beforeEach(async({page})=>{await page.goto(base+'/work/');});
test('startup and unique DOM ids',async({page})=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.reload();
 await expect(page.locator('#calendarGrid')).toBeVisible();
 expect(await page.evaluate(()=>{const ids=[...document.querySelectorAll('[id]')].map(e=>e.id);return ids.length===new Set(ids).size})).toBe(true);
 expect(errors).toEqual([]);
});
test('exactly one today in month',async({page})=>{
 await page.evaluate(()=>goToday());await expect(page.locator('.daycell.today')).toHaveCount(1);
});
test('weekly layout and navigation',async({page})=>{
 await page.evaluate(()=>{setView('week');if(!state.compact)switchWeek()});
 await expect(page.locator('#columns .stackDay')).toHaveCount(7);
 await expect(page.locator('#columns .now')).toHaveCount(1);
 await page.evaluate(()=>moveDay(7));await expect(page.locator('#columns .now')).toHaveCount(0);
});
test('recurrence and isolated completion',async({page})=>{
 const result=await page.evaluate(()=>{const t={id:'qa',title:'QA',client:state.clients[0].id,date:'2026-12-01',time:'',minutes:0,deadline:'',done:false,moves:0,repeat:{unit:'day',interval:1,end:'count',count:3,days:[]},exceptions:{'2026-12-02':{done:true}}};return occurrencesBetween([t],'2026-12-01','2026-12-31').map(o=>[o.date,o.done])});
 expect(result).toEqual([['2026-12-01',false],['2026-12-02',true],['2026-12-03',false]]);
});
test('backup roundtrip',async({page})=>{
 expect(await page.evaluate(()=>JSON.stringify(normalizeState(JSON.parse(JSON.stringify(state))))===JSON.stringify(normalizeState(state)))).toBe(true);
});
test('ICS all-day and duplicates',async({page})=>{
 const result=await page.evaluate(()=>{const data=['BEGIN:VCALENDAR','VERSION:2.0','BEGIN:VEVENT','UID:qa-unique','DTSTART;VALUE=DATE:20261229','DTEND;VALUE=DATE:20261230','SUMMARY:QA test','END:VEVENT','END:VCALENDAR'].join('\r\n');const p=parseIcs(data);return {count:p.rows.length,date:p.rows[0]?.date,time:p.rows[0]?.time,unique:newIcs([...p.rows,...p.rows],state.clients[0].id).length}});
 expect(result).toEqual({count:1,date:'2026-12-29',time:'',unique:1});
});
test('mobile viewport',async({page})=>{
 await page.setViewportSize({width:390,height:844});await page.reload();
 await expect(page.locator('#calendarGrid')).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
});
test('personal startup',async({page})=>{const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(base+'/');expect(errors).toEqual([]);});

test('distinct ICS events with identical title and date must survive',async({page})=>{
 const n=await page.evaluate(()=>newIcs([{icsId:'qa-a',title:'QA same',date:'2026-12-29',time:''},{icsId:'qa-b',title:'QA same',date:'2026-12-29',time:''}],state.clients[0].id).length);
 expect(n).toBe(2);
});
test('moved recurrence enters target date',async({page})=>{
 const n=await page.evaluate(()=>{const t={id:'qa',title:'QA',client:state.clients[0].id,date:'2026-12-01',time:'',minutes:0,deadline:'',repeat:{unit:'day',interval:1,end:'count',count:2,days:[]},exceptions:{'2026-12-02':{date:'2026-12-10'}}};return occurrencesBetween([t],'2026-12-10','2026-12-10').length});expect(n).toBe(1);
});
test('invalid backup rejected',async({page})=>{expect(await page.evaluate(()=>{try{normalizeState({clients:[],tasks:[]});return false}catch{return true}})).toBe(true)});
test('calendar filtering',async({page})=>{await page.evaluate(()=>toggleAll(false));await expect(page.locator('.cal-event')).toHaveCount(0);await page.evaluate(()=>toggleAll(true));});
test('storage survives reload',async({page})=>{await page.evaluate(()=>{state.displayName='QA synthetic';update()});await page.reload();expect(await page.evaluate(()=>state.displayName)).toBe('QA synthetic')});
test('leap year date validation',async({page})=>{expect(await page.evaluate(()=>[validDate('2028-02-29'),validDate('2027-02-29')])).toEqual([true,false])});
test('ICS cancelled event excluded',async({page})=>{expect(await page.evaluate(()=>parseIcs(['BEGIN:VCALENDAR','VERSION:2.0','BEGIN:VEVENT','UID:qa-cancel','DTSTART;VALUE=DATE:20261229','SUMMARY:QA','STATUS:CANCELLED','END:VEVENT','END:VCALENDAR'].join('\r\n')).rows.length)).toBe(0)});
test('task text is escaped',async({page})=>{expect(await page.evaluate(()=>esc('<img src=x onerror=alert(1)>').includes('<img'))).toBe(false)});
