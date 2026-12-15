import fs from 'node:fs';
import http from 'node:http';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';

// Actual components and coaching logic, synthetic model outputs; no camera/DB/AI.
const outputDir = '/tmp/review-live-facial-observations';
fs.mkdirSync(outputDir, { recursive: true });
const bundle = await build({
  stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client';
    import Overlay from './app/record/live/_components/LiveCoachOverlay';
    import Details from './app/components/nonverbal/FacialObservationDetails';
    import Calibration from './app/record/live/_components/SmileCalibrationControl';
    import {evaluateResponsiveLiveCoach} from './lib/nonverbal/live-coach';
    import {summarizeFacialObservations} from './lib/nonverbal/facial-observation';
    function CalibrationDemo() {
      const [status,setStatus]=React.useState('idle');
      window.finishCalibration=()=>setStatus('success');
      return <div className="mb-4 rounded-xl border border-[#D8E8E0] bg-[#F6FAF8] p-4"><Calibration status={status}
        message={status==='capturing'?'지금 정한 표정을 잠깐 유지해주세요. 기준을 저장하고 있어요.':status==='success'?'지금 표정을 내 미소 기준으로 저장했어요.':''}
        onCalibrate={()=>{window.calibrationClicks=(window.calibrationClicks||0)+1;setStatus('capturing')}}/></div>;
    }
    function App() {
      const [mode, setMode] = React.useState('center');
      const samples = Array.from({length:24}, (_,i)=>({timestampMs:i*100,faceDetected:true,poseDetected:true,handDetected:false,
        forwardFacing:true,headYaw:0,headTilt:0,shoulderTilt:0,bodyOffset:0,slouching:false,
        tensionLevel:0,smileLevel:0,handMovement:0,faceTouching:false,
        facialObservation:{eyeDirection:mode==='missing'?'unknown':mode==='away'?'down':'center',
          expression:mode==='missing'?'unknown':mode==='press'?'lip_press':mode==='open'?'mouth_open':mode==='smile'?'smile':'neutral',eyesClosed:mode==='missing'?null:false}}));
      const state=evaluateResponsiveLiveCoach(samples);
      return <main className="mx-auto max-w-3xl p-4"><h1 className="mb-4 text-xl font-bold">실시간 시선·표정 관측 검증</h1>
        <nav className="mb-4 flex flex-wrap gap-2">{['center','away','press','open','smile','missing'].map(value=><button className="rounded border px-3 py-2" key={value} onClick={()=>setMode(value)}>{value}</button>)}</nav>
        <CalibrationDemo/>
        <div className="relative aspect-video rounded-[18px] bg-[#22382e]">
          <div className="absolute left-2 top-2 text-[10px] text-white">카메라 연결 완료</div>
          <div className="absolute right-2 top-2 text-[10px] text-white">녹화 중</div><Overlay state={state}/>
        </div><Details summary={summarizeFacialObservations(samples)}/></main>;
    } createRoot(document.getElementById('root')).render(<App/>);`, resolveDir: process.cwd(), loader: 'tsx' },
  bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic',
});
const stylesheet = await postcss([tailwind()]).process('@import "tailwindcss";', { from: `${process.cwd()}/facial-qa.css` });
const server = http.createServer((req, res) => {
  if (req.url === '/client.js') { res.setHeader('content-type', 'text/javascript'); return res.end(bundle.outputFiles[0].text); }
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${stylesheet.css}</style><div id="root"></div><script src="/client.js"></script>`);
});
let browser;
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  const page = await browser.newPage();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.getByRole('button', { name: '지금 표정을 내 미소로 설정', exact: true }).click();
    const saving = page.getByRole('button', { name: '기준 저장 중…', exact: true });
    await saving.waitFor();
    assert.equal(await saving.isDisabled(), true);
    assert.equal(await saving.getAttribute('aria-busy'), 'true');
    await saving.evaluate(button => button.click());
    assert.equal(await page.evaluate(() => window.calibrationClicks), 1);
    await page.evaluate(() => window.finishCalibration());
    await page.getByRole('button', { name: '저장됨 · 다시 설정', exact: true }).waitFor();
    const status = page.getByLabel('실시간 시선과 표정 관측', { exact: true });
    await status.getByText('눈 방향 · 화면·카메라 근처', { exact: true }).waitFor();
    await status.getByText('표정 · 중립', { exact: true }).waitFor();
    assert.equal(await status.getByText('최근 구간 관측', { exact: false }).count(), 0);
    await page.getByRole('button', { name: 'away', exact: true }).click();
    await status.getByText('눈 방향 · 아래쪽 방향 추정', { exact: true }).waitFor();
    await page.getByText('눈 방향 확인', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.screenshot({ path: `${outputDir}/away-${width}.png`, fullPage: true });
    await page.getByRole('button', { name: 'press', exact: true }).click();
    await page.getByText('입술 움직임 확인', { exact: true }).waitFor();
    await status.getByText('표정 · 입술 누르기', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'open', exact: true }).click();
    await status.getByText('표정 · 중립', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'smile', exact: true }).click();
    await status.getByText('표정 · 미소', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'missing', exact: true }).click();
    await status.getByText('눈 방향 · 눈 관측 부족', { exact: true }).waitFor();
    assert.match(await page.getByLabel('실시간 시선과 표정 관측 결과').innerText(), /화면·카메라 근처 추정 미측정/);
    assert.equal(await page.getByText('눈 방향 확인', { exact: true }).count(), 0);
    await page.screenshot({ path: `${outputDir}/missing-${width}.png`, fullPage: true });
  }
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ actualComponents: true, syntheticModelOutputs: true, widths: [390, 768, 1440], sustainedEyeDirection: true, lipPress: true, unavailable: true, overflow: false, outputDir }));
} finally {
  await browser?.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
}
