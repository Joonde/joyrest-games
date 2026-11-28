// Скриншоты, короткое видео и замер скорости макета.
// Запуск: из .dance3d-proto: python3 -m http.server 8765 &  затем  node web/tools/shoot.mjs [http://127.0.0.1:8765/web/]
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
const BASE = process.argv[2] || 'http://127.0.0.1:8765/web/';
const OUT = new URL('../../shots/', import.meta.url).pathname; fs.mkdirSync(OUT, { recursive: true });
const FF = '/opt/homebrew/bin/ffmpeg';
const ONLY = process.env.ONLY || 'shots,video,bench';
// Google Chrome (нужен для H.264 в видео). В этой среде headless Chrome закрывается примерно через 30 с после запуска,
// поэтому браузер перезапускается на каждую порцию работы.
let browser = null, page = null; const problems = [];
async function relaunch() {
  if (browser) await browser.close().catch(() => {});
  browser = await chromium.launch({ dumpio: !!process.env.DUMPIO, executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true,
    args: ['--use-angle=metal', '--autoplay-policy=no-user-gesture-required'] });
  page = await browser.newPage({ viewport: { width: 1600, height: 820 } });
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.type() + ': ' + m.text()); });
  page.on('pageerror', e => problems.push('pageerror: ' + e.message));
}
async function open(q) { await page.goto(BASE + '?' + q); await page.waitForFunction(() => window.__ready || (window.app && window.app.errors.length), null, { timeout: 120000 }); }
async function shot(name, q, t) { await relaunch(); await open(q); await page.evaluate(t => app.seek(t), t); await page.waitForTimeout(150); await page.screenshot({ path: OUT + name }); console.log('снимок', name); }

if (ONLY.includes('shots')) {
  await shot('01-bailar-model-video-31s.png', 'dance=bailar&mode=model&view=front&video=side&neon=0', 31);
  await shot('02-bailar-model-video-63s.png', 'dance=bailar&mode=model&view=front&video=side&neon=0', 63);
  await shot('03-bailar-model-video-118s.png', 'dance=bailar&mode=model&view=front&video=side&neon=0', 118);
  await shot('04-bailar-model-plus-mannequin-34.png', 'dance=bailar&mode=both&view=34&video=corner&neon=0', 47);
  await shot('05-bailar-neon-video.png', 'dance=bailar&mode=model&view=front&video=side&neon=1', 75);
  await shot('06-scream-4-dancers.png', 'dance=scream&mode=model&view=front&neon=0', 60);
  await shot('07-scream-4-dancers-neon-34.png', 'dance=scream&mode=model&view=34&neon=1', 95);
}
if (ONLY.includes('video')) {
  const T0 = Number(process.env.T0 || 28), SEC = 10, FPS = 30, dir = '/tmp/d3-frames'; fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir);
  for (let i = 0; i < SEC * FPS; i++) {
    if (i % 40 === 0) { await relaunch(); await open('dance=bailar&mode=model&view=front&video=side&neon=0'); }
    await page.evaluate(t => app.seek(t), T0 + i / FPS); await page.screenshot({ path: `${dir}/f${String(i).padStart(4, '0')}.jpg`, quality: 92, type: 'jpeg' }); }
  const out = OUT + 'bailar-10s-model-video.mp4';
  execFileSync(FF, ['-v', 'error', '-y', '-framerate', String(FPS), '-i', dir + '/f%04d.jpg', '-ss', String(T0), '-t', String(SEC), '-i', new URL('../../src/video/bailar.mp4', import.meta.url).pathname,
    '-map', '0:v', '-map', '1:a?', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', '-vf', 'scale=1600:-2', '-c:a', 'aac', '-shortest', out]);
  console.log('видео', out);
}
if (ONLY.includes('bench')) {
  for (const [q, label] of [['dance=bailar&video=off&neon=0', '1 танцор'], ['dance=bailar&video=off&neon=1', '1 танцор, неон'],
    ['dance=scream&neon=0', '4 танцора'], ['dance=scream&neon=1', '4 танцора, неон']]) {
    await relaunch(); await open(q); await page.evaluate(() => app.seek(60));
    const b = await page.evaluate(() => app.bench(240));
    // реальное проигрывание 4 с: сколько кадров страница успела нарисовать
    const real = await page.evaluate(async () => { app.play(true); let n = 0, t0 = performance.now(); await new Promise(r => { const f = () => { n++; performance.now() - t0 < 4000 ? requestAnimationFrame(f) : r(); }; requestAnimationFrame(f); }); app.play(false); return Math.round(n / ((performance.now() - t0) / 1000)); });
    console.log(`скорость ${label}: перенос ${b.poseMs.toFixed(2)} мс, отрисовка ${b.drawMs.toFixed(2)} мс, потолок ~${b.fpsCap} к/с; при проигрывании ${real} к/с (холст ${await page.evaluate(() => innerWidth + '×' + innerHeight)})`);
  }
}
console.log(problems.length ? 'ОШИБКИ В КОНСОЛИ:\n' + problems.join('\n') : 'консоль без ошибок');
await browser.close();