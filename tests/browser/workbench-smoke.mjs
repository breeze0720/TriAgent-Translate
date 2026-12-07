#!/usr/bin/env node
// Opt-in browser regression. Run from the repository using Node 22+ and Chrome or Edge.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { setTimeout as pause } from 'node:timers/promises';

async function waitFor(check, label, timeout = 12000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await pause(50);
  }
  throw new Error(`Timed out: ${label}`);
}

async function browserExecutable() {
  if (process.env.BROWSER_BIN) return process.env.BROWSER_BIN;
  for (const base of [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)) {
    for (const name of ['Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe']) {
      const path = join(base, name);
      try { await access(path); return path; } catch { /* try the next location */ }
    }
  }
  throw new Error('Set BROWSER_BIN to a local Chrome or Edge executable.');
}

function launch(command, args) {
  const process = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] });
  let output = '';
  let failure;
  process.on('error', (error) => { failure = error; });
  process.stdout.setEncoding('utf8').on('data', (chunk) => { output += chunk; });
  return { process, output: () => {
    if (failure) throw failure;
    if (process.exitCode != null) throw new Error(`${command} exited (${process.exitCode}): ${output}`);
    return output;
  } };
}

async function connect(port) {
  const response = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' });
  assert.ok(response.ok);
  const { webSocketDebuggerUrl } = await response.json();
  const socket = new WebSocket(webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let sequence = 0;
  const pending = new Map();
  const errors = [];
  socket.onmessage = ({ data }) => {
    const { id, result, error, method, params } = JSON.parse(data);
    if (pending.has(id)) {
      const [resolve, reject] = pending.get(id);
      pending.delete(id);
      if (error) reject(new Error(error.message)); else resolve(result);
    }
    if (method === 'Runtime.exceptionThrown') errors.push(params.exceptionDetails.exception?.description || params.exceptionDetails.text);
  };
  socket.onclose = () => {
    for (const [, reject] of pending.values()) reject(new Error('Browser debugging connection closed.'));
    pending.clear();
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    if (socket.readyState !== WebSocket.OPEN) { reject(new Error('Browser is not connected.')); return; }
    pending.set(++sequence, [resolve, reject]);
    socket.send(JSON.stringify({ id: sequence, method, params }));
  });
  await send('Page.enable');
  await send('Runtime.enable');
  const evaluation = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  return { socket, errors, send, evaluation, until: (expr) => waitFor(() => evaluation(expr), expr) };
}

const dist = fileURLToPath(new URL('../../frontend/dist/', import.meta.url));
const recent = '2026-11-26T14:00:00+08:00';
const title = '人工智能正在深刻改变医疗行业的面貌。在过去十年里，机器学习算法已经能够从医学影像中识别出早期肿瘤';
const source = Array.from({ length: 36 }, (_, i) => `${i + 1}. ${title}。`).join('\n\n');
const target = 'AI has changed healthcare.\n\n'.repeat(45).trim();
const history = [
  { stage: 'terminology', at: recent, version: 2, note: '已抽取术语。', model_attempts: [
    { provider: 'glm', model: 'demo-primary', outcome: 'failed', reason: 'TimeoutError', count: 1 },
    { provider: 'qwen', model: 'demo-backup', outcome: 'returned', reason: 'TimeoutError', fallback: true, count: 1 },
  ] },
  { stage: 'translate', at: recent, version: 3, note: '初译完成。' },
  { stage: 'review', at: recent, version: 4, note: '审校未达标。' },
  { stage: 'supervisor', at: recent, version: 5, note: '审校未达标。', from_stage: 'reviewed', next_stage: 'translate' },
  { stage: 'translate', at: recent, version: 6, note: '重译完成。' },
  { stage: 'review', at: recent, version: 7, note: '审校通过。' },
  { stage: 'supervisor', at: recent, version: 8, note: '审校通过，无需润色。', from_stage: 'reviewed', next_stage: 'finalize' },
];
const example = { title, source_text: source, source_lang: '中文', target_lang: 'English', translation: target,
  updated_at: recent, stage: 'final', status: 'done', version: 8, retry_count: 2, max_retries: 3, translation_revision: 6, progress: 100,
  review: { overall: 93, issues: [] }, glossary: [], history, events: [], enable_human_review: false };
const tasks = new Map(Array.from({ length: 22 }, (_, i) => [i + 2, { ...example, task_id: i + 2 }]));
const submissions = [];
const approvals = [];
const streams = new Map();
let nextId = 50;
const server = createServer(async (request, response) => {
  try {
    const path = new URL(request.url, 'http://localhost').pathname;
    function json(data) { response.writeHead(200, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(data)); }
    async function body() { const chunks = []; for await (const chunk of request) chunks.push(chunk); return Buffer.concat(chunks).toString('utf8'); }
    if (path === '/api/health') return json({ ok: true });
    if (path === '/api/tasks' && request.method === 'GET') return json({ tasks: Array.from(tasks, ([id, task]) => ({ ...task, id })) });
    if (path === '/api/tasks' && request.method === 'POST') {
      const form = new URLSearchParams(await body());
      const id = nextId++;
      const human = form.get('enable_human_review') === 'true';
      submissions.push(form.get('enable_human_review'));
      tasks.set(id, { ...example, task_id: id, source_text: form.get('source_text'), enable_human_review: human,
        stage: human ? 'human_review' : 'final', status: human ? 'waiting_human' : 'done' });
      return json({ task_id: id });
    }
    const route = path.match(/^\/api\/tasks\/(\d+)(?:\/(events|resume))?$/);
    if (route) {
      const id = Number(route[1]);
      const task = tasks.get(id);
      if (route[2] === 'resume') {
        const decision = JSON.parse(await body());
        approvals.push(decision);
        tasks.set(id, { ...task, status: 'done', stage: 'final', version: task.version + 2, translation: decision.edited_translation || task.translation });
        return json({ status: 'running' });
      }
      if (route[2] === 'events') {
        response.writeHead(200, { 'Content-Type': 'text/event-stream' });
        response.write(`event: progress\ndata: ${JSON.stringify(task)}\n\n`);
        streams.set(id, response);
        response.on('close', () => streams.delete(id));
        return;
      }
      return json(task);
    }
    const relative = /^\/assets\/[\w.-]+$/.test(path) ? path.slice(1) : 'index.html';
    const type = relative.endsWith('.js') ? 'text/javascript' : relative.endsWith('.css') ? 'text/css' : 'text/html';
    const asset = await readFile(join(dist, relative));
    response.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` });
    response.end(asset);
  } catch (error) {
    response.writeHead(500);
    response.end(String(error));
  }
});

const browser = await browserExecutable();
const profile = await mkdtemp(join(tmpdir(), 'translation-desktop-regression-'));
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const edge = launch(browser, ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank']);
let pc;
try {
  const edgePort = await waitFor(async () => {
    edge.output();
    return readFile(join(profile, 'DevToolsActivePort'), 'utf8').then(text => text.split('\n')[0].trim()).catch(() => '');
  }, 'browser startup');
  pc = await connect(edgePort);
  const { send, evaluation, until } = pc;
  const url = `http://127.0.0.1:${server.address().port}/app/`;
  await send('Page.navigate', { url });
  const click = selector => evaluation(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const setText = (selector, text) => evaluation(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.value = ${JSON.stringify(text)}; el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const screenshot = async name => {
    if (!process.env.QA_SCREENSHOTS) return;
    await mkdir(process.env.QA_SCREENSHOTS, { recursive: true });
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(process.env.QA_SCREENSHOTS, name), Buffer.from(data, 'base64'));
  };
  await until(`document.querySelector('.workspace h1')?.textContent === '任务 2' && document.querySelector('.document-paper')?.textContent.includes('人工智能正在')`);
  for (const width of [1440, 1280, 1024]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: width === 1024 ? 768 : 900, deviceScaleFactor: 1, mobile: false });
    await evaluation('scrollTo(0, 0)');
    await pause(100);
    const layout = await evaluation(`(() => {
      const box = s => document.querySelector(s).getBoundingClientRect();
      const rail = document.querySelector('.rail-content');
      return { width: innerWidth, overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        aligned: Math.abs(box('.task-rail').top - box('.workspace').top) < 2,
        gap: box('.workspace').left - box('.task-rail').right,
        paper: box('.document-paper').top, railScroll: rail.scrollHeight > rail.clientHeight };
    })()`);
    assert.equal(layout.width, width);
    assert.ok(!layout.overflow && layout.aligned && layout.gap < 32 && layout.paper < 425 && layout.railScroll, JSON.stringify(layout));
    await screenshot(`Translation-workflow-${width}.png`);
    await evaluation('scrollTo(0, 650)');
    await until(`scrollY >= 600 && Math.abs(document.querySelector('.task-rail').getBoundingClientRect().top - 16) < 2`);
    await evaluation('scrollTo(0, 0)');
  }
  await click('.run-log summary');
  assert.ok(await evaluation(`document.querySelector('.run-log').innerText.includes('不调用大模型') && document.querySelector('.run-log').innerText.includes('切换后返回') && document.querySelector('.run-log').innerText.includes('调用超时') && document.querySelector('.run-log').innerText.includes('未记录实际模型') && document.querySelector('.run-log').innerText.includes('下一步：重译')`));
  await click('.run-log summary');
  await click('.rail-create');
  await until(`document.querySelector('.handoff-option input')?.checked`);
  assert.ok(await evaluation(`document.querySelector('.handoff-option:last-child').textContent.includes('人工确认后定稿') && document.querySelector('.handoff-choice').getBoundingClientRect().bottom < document.querySelector('.mode-tabs').getBoundingClientRect().top`));
  await screenshot('Translation-handoff.png');
  await setText('#source-text', '默认自动定稿。');
  await click('.create-form button[type=submit]');
  await until(`document.querySelector('.workspace h1')?.textContent === '任务 50' && document.querySelector('.workspace-actions')?.textContent.includes('导出译文')`);
  await click('.rail-create');
  await click('.handoff-option:last-child input');
  await setText('#source-text', '请人工确认。');
  await click('.create-form button[type=submit]');
  await until(`document.querySelector('.review-banner')?.textContent.includes('等待人工审核') && document.querySelector('.document-paper textarea')`);
  await screenshot('Translation-human-review.png');
  await setText('.document-paper textarea', 'Edited and approved by a person.');
  await click('.review-banner .btn');
  await click('.modal-foot .btn-primary');
  await until(`document.querySelector('.workspace-actions')?.textContent.includes('导出译文') && document.querySelector('.document-paper').textContent.includes('Edited and approved by a person.')`);
  assert.deepEqual(submissions, ['false', 'true']);
  assert.deepEqual(approvals, [{ approved: true, translation_revision: 6, edited_translation: 'Edited and approved by a person.' }]);
  assert.deepEqual(pc.errors, []);
  console.log('PASS: 1440/1280/1024 PC layout, sticky rail, actual recorded model fallback, both delivery modes, and editing then approving via /resume.');
} finally {
  if (pc) {
    await Promise.race([pc.send('Browser.close').catch(() => {}), pause(1000)]);
    pc.socket.close();
  }
  if (edge.process.exitCode == null) edge.process.kill();
  for (const stream of streams.values()) stream.end();
  server.closeAllConnections();
  server.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
}
