// Actual client pages + shared navigation + compiled Tailwind. HTTP data is isolated.
// Never touches accounts, DB, storage, AI or production.
import fs from 'node:fs';
import http from 'node:http';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import Module from 'node:module';
import { build } from 'esbuild';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import { chromium } from 'playwright';
const require = createRequire(import.meta.url);
const { render } = require('../tests/result-page-usability.test.js');
const { reportFixture } = require('../tests/helpers/pdf-fixtures');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const originalLoad = Module._load;
const listRecord = { ...reportFixture(), batchId:'fixture-batch', fileName:'긴 면접 기록 이름과 원본 파일명을 포함한 결과.webm', createdAt:'2026-11-18' };
Module._load = function(request, ...args) {
  if (request === 'next/link') return function Link({children,...props}) { return React.createElement('a',props,children); };
  if (request === 'next/navigation') return {usePathname:()=>'/interview-results',redirect(){throw Error('unexpected redirect');}};
  if (request.includes('DashboardLayout')) return function Layout({children}) { return React.createElement('div',null,children); };
  if (request.includes('DeleteRecordButton')) return ()=>null;
  if (request === '@/lib/mongodb') return async()=>{};
  if (request === '@/lib/record-ownership') return {getCurrentRecordOwner:async()=>({userId:'fixture-owner'}),getRecordOwnerFilter:()=>({userId:'fixture-owner'})};
  if (request === '@/models/Transcript') return {
    aggregate:async()=>[{stats:[{totalCount:1,questionCount:2}],items:[{batchId:'fixture-batch',recordIds:[listRecord._id]}],meta:[{count:1}],roles:[],modes:[{_id:'UPLOAD',count:1}]}],
    find:()=>({sort(){return this;},select(){return this;},lean:async()=>[listRecord]}),
  };
  return originalLoad.call(this,request,...args);
};
const ResultList = require('../app/interview-results/page.tsx').default;
Module._load = originalLoad;
const output = 'artifacts/site-responsive';
fs.mkdirSync(output, { recursive: true });
const globalCss = (await postcss([tailwind()]).process(fs.readFileSync('app/globals.css', 'utf8'), { from: 'app/globals.css' })).css;
const bundle = await build({
  stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client';
    import Resume from './app/resume/page'; import Jobs from './app/jobs/page'; import Home from './app/main/page';
    import Profile from './app/profile-setup/ProfileEditor'; import Shell from './app/components/DashboardLayout'; import Upload from './app/record/upload/step1/page'; import Live from './app/record/live/page';
    const path=location.pathname; createRoot(document.getElementById('root')).render(path==='/resume'?<Resume/>:path==='/jobs'?<Jobs/>:path==='/main'?<Home/>:path==='/profile-setup'?<Profile/>:path==='/record/upload'?<Upload/>:path==='/record/live'?<Live/>:<Shell active="record"><div dangerouslySetInnerHTML={{__html:JSON.parse(document.getElementById('server-content').textContent)}}/></Shell>);`, resolveDir: process.cwd(), loader: 'tsx' },
  bundle: true, write: false, outfile: 'fixture.js', format: 'iife', platform: 'browser', loader: { '.png': 'dataurl' }, define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
  plugins: [{ name: 'isolated-platform', setup(b) {
    b.onResolve({ filter: /^(next\/link|next\/image|next\/navigation|next-auth\/react)$/ }, args => ({ path: args.path, namespace: 'fixture' }));
    b.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ loader: 'jsx', resolveDir: process.cwd(), contents: args.path === 'next/navigation'
      ? `export const usePathname=()=>location.pathname; export const useRouter=()=>({push:p=>location.assign(p),replace:p=>location.assign(p),refresh:()=>{}}); export const useSearchParams=()=>new URLSearchParams(location.search);`
      : args.path === 'next-auth/react' ? `const session={user:{id:'fixture-owner',name:'레이아웃 검증 사용자',email:'layout@example.invalid'}};export const useSession=()=>({data:session,status:'authenticated',update:async()=>session});export const signOut=()=>{};`
      : `import React from 'react'; export default function Fixture({children,href,src,alt,prefetch,priority,fill,...p}){return ${args.path === 'next/link' ? '<a href={href} {...p}>{children}</a>' : '<img src={typeof src==="string"?src:src?.src} alt={alt} {...p}/>'};}` }));
  } }],
});
const js = bundle.outputFiles.find(f => f.path.endsWith('.js')).text;
const css = bundle.outputFiles.find(f => f.path.endsWith('.css'))?.text || '';
const detailCss = ['detail-layout', 'score-summary'].map(name => fs.readFileSync(`app/interview-results/[id]/${name}.module.css`, 'utf8')).join('\n');
const record = reportFixture();
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://fixture');
  if (url.pathname === '/fixture.js') { res.setHeader('content-type', 'text/javascript'); res.end(js); return; }
  if (url.pathname === '/fixture.css') { res.setHeader('content-type', 'text/css'); res.end(globalCss + css + detailCss); return; }
  const content = url.pathname === '/detail' ? await render(url.searchParams.get('tab') || 'summary', record) : url.pathname === '/interview-results' ? renderToStaticMarkup(await ResultList({searchParams:Promise.resolve({})})) : '';
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script id="server-content" type="application/json">${JSON.stringify(content).replace(/</g, '\\u003c')}</script><script src="/fixture.js"></script></html>`);
});
let browser;
const checks = [], errors = [], requests = [];
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  await context.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('Isolated UI test: no hardware access', 'NotAllowedError'); };
  });
  await context.route('**/api/**', async route => {
    const url = new URL(route.request().url()); requests.push(url.pathname + url.search);
    const payload = url.pathname === '/api/users/resume' ? { ok: true, resumes: [{ id:'507f1f77bcf86cd799439011', fileName:'긴 이력서 파일 이름과 공백을 포함한 검증용 이력서.pdf', uploadedAt:'2026-11-18', size:100, mimeType:'application/pdf' }] }
      : url.pathname === '/api/jobs' ? { jobs:[{ id:'fixture-job',provider:'company',source:'company',organization:'RE:VIEW 검증 기업',title:'매우 긴 채용 공고명과 백엔드 개발 및 서비스 운영 담당자 모집 안내',category:'IT',employmentType:'정규직',location:'서울',experienceLevel:'신입',status:'진행중',detailUrl:'https://example.invalid/job' }],totalCount:1 }
      : url.pathname === '/api/users/profile' ? { ok:true,profile:{job:'developer',level:'new',concerns:[]} }
      : url.pathname === '/api/records' ? (route.request().headers().referer?.includes('filled=1') ? Array.from({length:6},(_,i)=>({ ...record, _id:`fixture-${i}`, fileName:'저장된 긴 면접 제목 · 백엔드 개발 직무 연습.webm', createdAt:`2026-11-${10+i}T03:00:00Z`, resultAnalysis:{...record.resultAnalysis,overallScore:60+i*5},feedback:{...record.feedback,scoreBreakdown:{overallScore:60+i*5,contentScore:62+i,voiceScore:70+i,nonverbalScore:65+i}} })) : [])
      : url.pathname === '/api/dashboard/stats' ? { totalSeconds:0,weeklySeconds:0,totalCount:0,scoreDelta:null }
      : url.pathname === '/api/profile/stats' ? {ok:true,totalCount:3,avgScore:68,measuredCount:3}
      : {ok:true,data:null};
    return route.fulfill({json:payload});
  });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  const widths = [1920,1440,1280,1200,1024,1023,1025,1119,1120,1121,768,390,360];
  for (const path of ['/main','/main?filled=1','/resume','/jobs','/profile-setup','/interview-results','/record/upload','/record/live','/detail','/detail?tab=questions']) {
    for (const width of widths) {
      await page.setViewportSize({width,height:1000});
      await page.goto(origin + path);
      await page.locator('.desktop-navigation').waitFor({state:'attached'}).catch(error=>{throw new Error(`${path}: ${error.message}; browser errors: ${JSON.stringify(errors)}`);});
      await page.waitForTimeout(200);
      const layout = await page.evaluate(() => ({ scroll:document.documentElement.scrollWidth, width:innerWidth,
        nav: [...document.querySelectorAll('.desktop-navigation')].some(e=>getComputedStyle(e).display!=='none'),
        mobile:[...document.querySelectorAll('.mobile-navigation')].some(e=>getComputedStyle(e).display!=='none'),
        overflowing:[...document.querySelectorAll('body *')].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&(r.right>innerWidth+1||r.left< -1)}).slice(0,6).map(e=>({tag:e.tagName,cls:e.className})) }));
      assert.ok(layout.scroll <= width + 1, `${path} ${width}: ${JSON.stringify(layout)}`);
      assert.equal(layout.nav, width>=1024, `${path} desktop ${width}`);
      assert.equal(layout.mobile, width<1024, `${path} mobile ${width}`);
      if (width>=1024) {
        const links=await page.locator('.desktop-navigation a').evaluateAll(es=>es.map(e=>({left:e.getBoundingClientRect().left,right:e.getBoundingClientRect().right})));
        assert.equal(links.length,7); for(let i=1;i<links.length;i++) assert.ok(links[i].left>=links[i-1].right-1,`overlapping menu ${width}`);
        const edges = await page.locator('header').first().evaluate(e=>({logo:e.querySelector('a').getBoundingClientRect().right, account:e.querySelector('details').getBoundingClientRect().left}));
        assert.ok(links[0].left>=edges.logo && links.at(-1).right<=edges.account,`logo/account overlap ${path} ${width}`);
      }
      if ([1440,1200,1024,390].includes(width)) await page.screenshot({path:`${output}/${path.replace(/\W/g,'_')}-${width}.png`,fullPage:true});
      checks.push({path,width,...layout});
    }
  }
  await page.setViewportSize({width:1200,height:900}); await page.goto(origin+'/jobs');
  const details=page.locator('details').filter({has:page.getByText('상세 필터',{exact:true})});
  assert.equal(await details.getAttribute('open'),null);
  await details.locator('summary').click(); await page.getByLabel('회사/기관',{exact:true}).fill('조건 유지 검증');
  await details.locator('summary').click(); await details.locator('summary').click();
  assert.equal(await page.getByLabel('회사/기관',{exact:true}).inputValue(),'조건 유지 검증');
  await page.getByRole('button',{name:'회사/기관 조건 유지 검증 조건 해제'}).click();
  assert.equal(await page.getByLabel('회사/기관',{exact:true}).inputValue(),'');
  await page.goto(origin+'/profile-setup'); await page.getByRole('button',{name:'준비 정보 수정'}).click(); await page.waitForTimeout(600);
  const focus=await page.locator('#profile-job').evaluate(e=>({focused:document.activeElement===e,top:e.getBoundingClientRect().top}));
  assert.ok(focus.focused && focus.top>=56,JSON.stringify(focus));
  await page.goto(origin+'/detail'); await page.evaluate(()=>scrollTo(0,750));
  const sticky=await page.locator('.tabs').evaluate(e=>e.getBoundingClientRect().top); assert.ok(sticky>=55&&sticky<=58,`sticky ${sticky}`);
  await page.setViewportSize({width:360,height:900}); await page.goto(origin+'/resume');
  const account = page.locator('header details'); await account.locator('summary').focus(); await page.keyboard.press('Enter');
  assert.equal(await account.getAttribute('open'),'');
  assert.ok(await account.getByRole('button',{name:'로그아웃'}).isVisible());
  const more=page.locator('.mobile-navigation details'); await more.locator('summary').focus(); await page.keyboard.press('Enter');
  assert.ok(await more.getByRole('link',{name:'이력서 관리'}).isVisible());
  assert.equal(errors.length,0,JSON.stringify(errors));
  fs.writeFileSync(`${output}/report.json`,JSON.stringify({checks,interactions:['filter collapse preserves values','individual filter removal','profile offset and focus','result sticky below header','keyboard account menu','keyboard mobile more menu'],errors,requests},null,2));
  console.log(JSON.stringify({layoutCases:checks.length,interactions:6,errors}));
} finally { await browser?.close(); server.close(); }
