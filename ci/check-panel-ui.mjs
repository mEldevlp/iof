// node ci/check-panel-ui.mjs <путь-к-playwright-core> [каталог-скриншотов]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const { chromium } = await import(pathToFileURL(path.resolve(process.argv[2], 'index.mjs')).href);
const base = process.env.PANEL_URL || 'http://127.0.0.1:3380';
const output = process.argv[3] || path.join(os.tmpdir(), 'iof-panel-previews');
fs.mkdirSync(output, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1600, height: 1100 }, colorScheme: 'dark', reducedMotion: 'reduce' });
const errors = [], checks = [], mutations = [];
await context.grantPermissions(['clipboard-read', 'clipboard-write']);
await context.route('**/*', route => {
  const url = new URL(route.request().url());
  if (url.origin !== base && url.protocol !== 'data:') return route.abort();
  if (!['GET','HEAD'].includes(route.request().method())) mutations.push(url.pathname);
  return route.continue();
});
const page = await context.newPage();
page.setDefaultTimeout(8000);
page.on('pageerror', e => errors.push(e.message));
async function check(condition, name) { assert.ok(condition, name); checks.push(name); console.log('PASS', name); }
async function go(file = '') { await page.goto(`${base}/${file}${file.includes('?') ? '' : '?demo'}`); await page.locator('.console-page-head h1').waitFor(); await page.waitForTimeout(650); assert.equal(await page.locator('[data-set-theme], footer.foot').count(), 0, 'Нет переключателей темы и авторского подвала'); }
async function overflow(name) { await check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + ': без горизонтального переполнения'); }
try {
  await go();
  await check(await page.locator('#show-issues svg, #operations-link svg').count()===2,
    'Стрелки в навигации сети рисуются SVG');
  await check(await page.locator('.p-incident .p-textButton svg').count()>0,
    'Стрелки в карточках проблем рисуются SVG');
  await go('bot.html');
  await check(await page.locator('#bot-state').evaluate(el=>getComputedStyle(el).margin==='16px'),
    'Статус бота имеет отступ 16 px со всех сторон');
  await check(await page.locator('ul.settings').evaluate(el=>getComputedStyle(el).padding==='16px'),
    'Настройки бота имеют внутренний отступ 16 px');
  await go();
  await check(await page.locator('#nodes tr').count() === 6, 'Сеть: шесть строк реальной демо-модели');
  await check(await page.locator('#incidents').innerText().then(s => s.includes('Нет связи по SSH')), 'SSH не смешивается с остановкой VPN');
  await page.locator('#q').fill('Германия'); await check(await page.locator('#nodes tr').count() === 1, 'Поиск по стране');
  await page.locator('#q').fill('нет-такого-узла'); await check(await page.locator('#nodes-empty').isVisible(), 'Пустой поиск');
  await page.locator('#reset-search').click();
  await page.locator('#pick-all').check();
  await check(await page.locator('#nodes input:disabled').count() === 1, 'Управляющий исключён из массового выбора');
  await check(await page.locator('#selection-count').innerText() === 'Выбрано: 5', 'Выбраны только VPN-узлы');
  await page.locator('#clear-selection').click();
  await page.screenshot({ path: path.join(output, 'network-desktop-dark.png'), fullPage: true });
  const fixture = await page.evaluate(() => demoDashboard());
  await go('node.html?demo#n=node-5');
  await check(await page.locator('#health').innerText().then(s => s.includes('Состояние VPN-служб неизвестно')), 'Недоступный SSH не означает остановку VPN');
  await check(await page.locator('[data-act="install_hy2"]').isDisabled(), 'Изменения без SSH недоступны');
  await go('node.html?demo#n=node-4');
  await page.getByRole('button', { name: 'Группы и маршруты', exact: true }).click();
  await check(await page.locator('#node-more').isVisible() && !await page.locator('#node-body').isVisible(), 'Вкладки узла');
  await page.getByRole('button', { name: 'Службы и ресурсы', exact: true }).click();
  await page.screenshot({ path: path.join(output, 'node-desktop-dark.png'), fullPage: true });
  await page.locator('[data-act="restart_hy2"]').click();
  let dialog = page.getByRole('dialog');
  await check(await dialog.getByRole('button', { name: 'Подтвердить', exact: true }).isDisabled(), 'Перезапуск требует явного подтверждения');
  for (let i=0;i<10;i++) await page.keyboard.press('Tab');
  await check(await page.evaluate(() => !!document.activeElement.closest('dialog')), 'Фокус удерживается в диалоге');
  await page.screenshot({ path: path.join(output, 'confirmation-dark.png') });
  await page.keyboard.press('Escape');
  await check(await page.locator('[data-act="restart_hy2"]').evaluate(el => el === document.activeElement), 'Escape возвращает фокус');
  await page.locator('#danger details > summary').click();
  await page.locator('#delete').click(); dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: 'Подтверждение цели' }).fill('не тот узел');
  await check(await dialog.getByRole('button', { name: 'Подтвердить', exact: true }).isDisabled(), 'Удаление: точная фраза обязательна');
  await dialog.getByRole('textbox', { name: 'Подтверждение цели' }).fill('node-4');
  await check(!await dialog.getByRole('button', { name: 'Подтвердить', exact: true }).isDisabled(), 'Удаление: точная цель распознана');
  await page.keyboard.press('Escape');
  await go('operations.html');
  await page.locator('[data-job]').first().click(); await check(await page.locator('#operation-log').isVisible(), 'Операции: журнал раскрывается'); await page.keyboard.press('Escape');
  await go('relays.html'); await page.locator('#new-relay').click(); dialog=page.getByRole('dialog');
  await dialog.locator('[name=node]').selectOption('node-1'); await dialog.locator('[name=via]').selectOption('node-1'); await dialog.getByRole('button',{name:'Продолжить'}).click();
  await check(await dialog.locator('#relay-error').isVisible(), 'Маршрут не может вести через себя'); await page.keyboard.press('Escape');
  const files=['','node.html?demo#n=node-4','hy2.html','awg.html','relays.html','security.html','operations.html','service.html','bot.html','migrate.html','settings.html','add.html'];
  for (const width of [320,375,768,1024,1440]) {
    await page.setViewportSize({width,height:1000});
    for(const file of files) { await go(file); await overflow(`${width}px ${file||'Сеть'}`); }
  }
  await page.setViewportSize({width:375,height:900}); await go();
  await page.locator('#menu-btn').click();
  for(let i=0;i<20;i++) await page.keyboard.press('Tab');
  await check(await page.evaluate(()=>!!document.activeElement.closest('#sidebar')), 'Меню: удержание фокуса');
  await page.keyboard.press('Escape'); await check(await page.locator('#menu-btn').evaluate(el=>el===document.activeElement),'Меню: возврат фокуса');
  await page.evaluate(()=>prefs.set('theme','light'));
  await page.emulateMedia({colorScheme:'light'}); await go();
  await page.screenshot({path:path.join(output,'network-mobile-dark.png'),fullPage:true});
  await check(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--page').trim())==='#131517','Тёмная тема сохраняется при светлой ОС и старой настройке браузера');
  await check(await page.locator('.theme, [data-set-theme]').count()===0,'Выбор темы удалён');
  await page.emulateMedia({colorScheme:'dark'});
  await check(await page.evaluate(()=>getComputedStyle(document.querySelector('.btn')).transitionDuration.split(',').every(v=>parseFloat(v)===0)),'Reduced motion');
  await check(mutations.length===0,'Демо не посылает запросы изменения');
  await page.setViewportSize({width:1600,height:1100});
  const [nodeFixture, hy2Fixture, awgFixture, serviceFixture, scheduleFixture] = await page.evaluate(() =>
    Promise.all([demoNode('node-4'), demoHy2(), demoAwg(), demoService(false), demoSchedule()]));
  const gates = new Map();
  let failingPath = '';
  function holdApi(pathname) {
    let release;
    const wait = new Promise(resolve => { release = resolve; });
    gates.set(pathname, wait);
    return () => { gates.delete(pathname); release(); };
  }
  let sentCheck, sentRelay;
  const savedNotes = new Map();
  const apiJobs = [{id:'qa-check',kind:'check',title:'Проверка выбранных узлов',state:'ok',started:Date.now()/1000,finished:Date.now()/1000,log:['Проверка тестового API']}];
  await page.route('**/api/**', async route => {
    const request=route.request(), pathname=new URL(request.url()).pathname;
    await gates.get(pathname);
    if (pathname === failingPath) return route.fulfill({status:503,contentType:'application/json',body:'{"error":"Тестовая ошибка"}'});
    let data={};
    if(pathname==='/api/dashboard') data=fixture;
    if(pathname==='/api/hy2') data=hy2Fixture;
    if(pathname==='/api/awg') data=awgFixture;
    if(pathname==='/api/awg/keys') data={links:[]};
    if(pathname==='/api/service') data=serviceFixture;
    if(pathname==='/api/service/schedule') data=scheduleFixture;
    if(pathname==='/api/setup') data={template:true,nodes:6,state:{},busy:false};
    if(pathname==='/api/nodes/countries') data={countries:{},pending:false};
    if(pathname==='/api/jobs') data={jobs:apiJobs};
    if(pathname==='/api/node') {
      const name = new URL(request.url()).searchParams.get('n');
      data={...nodeFixture,name,note:savedNotes.get(name)||'',status_at:Date.now()/1000-1200};
    }
    if(pathname==='/api/node/note') {
      const {name,note}=request.postDataJSON();
      savedNotes.set(name,note);
      data={note};
    }
    if(pathname==='/api/check') {sentCheck=request.postDataJSON();data={job:'qa-check'};}
    if(pathname==='/api/relays') {sentRelay=request.postDataJSON();data={job:'qa-check'};}
    await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
  });
  await page.route('**/status/data.json', async route => {
    await gates.get('/status/data.json');
    await route.fulfill({json:{state:'unknown',updated_at:null,nodes:[],events:[]}});
  });
  const skeletonCases = [
    ['', '/api/dashboard', '.p-tableWrap', '#nodes tr'],
    ['hy2.html', '/api/hy2', '#nodes', '#nodes .p-protocolRow:not(.skeleton-part)'],
    ['awg.html', '/api/awg', '#nodes', '#nodes .p-protocolRow:not(.skeleton-part)'],
    ['node.html#n=node-4', '/api/node', '#vpn-services .p-cardBody', '#hy2-actions button'],
    ['operations.html', '/api/jobs', '#operation-list', '[data-job]'],
    ['relays.html', '/api/dashboard', '#relay-list', '[data-delete-relay]'],
    ['service.html', '/api/service/schedule', '#cron-tasks', '#schedule-nightly-time:not(:disabled)'],
    ['status', '/status/data.json', '#status-nodes', '#status-nodes .status-empty']
  ];
  for (const [file, api, region, ready] of skeletonCases) {
    const release = holdApi(api);
    await page.goto(base+'/'+file);
    await page.locator(region+'.skeleton-active').waitFor();
    await check(await page.locator(region).getAttribute('aria-busy')==='true','Skeleton обозначает загрузку: '+(file||'Сеть'));
    await check(await page.locator(region+' > .skeleton-part[aria-hidden="true"]').count()>0,'Декоративный skeleton скрыт от скринридера: '+(file||'Сеть'));
    await overflow('Skeleton '+(file||'Сеть'));
    if (!file || file==='hy2.html') {
      await page.screenshot({path:path.join(output,(file?'hy2':'network')+'-skeleton-desktop.png'),fullPage:true});
      await page.setViewportSize({width:375,height:900}); await overflow('375px skeleton '+(file||'Сеть'));
      await page.screenshot({path:path.join(output,(file?'hy2':'network')+'-skeleton-mobile.png'),fullPage:true});
      await page.setViewportSize({width:1600,height:1100});
    }
    release();
    await page.locator(ready).first().waitFor();
    await page.waitForFunction(selector=>!document.querySelector(selector).classList.contains('skeleton-active'),region);
    await check(await page.locator(region).getAttribute('aria-busy')===null,'Skeleton снят после ответа: '+(file||'Сеть'));
  }
  // Ошибка загрузки не оставляет вечную заглушку, повторный запрос восстанавливает данные.
  failingPath='/api/dashboard';
  let release=holdApi('/api/dashboard');
  await page.goto(base+'/'); await page.locator('.p-tableWrap.skeleton-active').waitFor(); release();
  await page.locator('#alert:not([hidden])').waitFor();
  await check(await page.locator('.p-tableWrap.skeleton-active').count()===0,'Skeleton снимается при ошибке API');
  failingPath=''; release=holdApi('/api/dashboard'); await page.locator('#refresh').click();
  await page.locator('.p-tableWrap.skeleton-active').waitFor(); release();
  await page.locator('#nodes tr').first().waitFor();
  await check(await page.locator('#alert').isHidden(),'Повторное обновление восстанавливает экран');
  const address=page.locator('[data-copy-address]').first(), value=await address.getAttribute('data-copy-address');
  const beforeCopy=page.url();
  await address.click();
  await page.waitForFunction(()=>document.querySelector('#toast')?.textContent==='Адрес скопирован');
  await check(await page.evaluate(()=>navigator.clipboard.readText())===value,'Клик копирует только адрес, без навигации');
  await check(page.url()===beforeCopy && await address.locator('svg').count()===1,'У адреса есть значок копирования, переход не выполняется');
  await page.evaluate(()=>navigator.clipboard.writeText(''));
  await address.focus(); await page.keyboard.press('Enter');
  await page.waitForFunction(async expected=>await navigator.clipboard.readText()===expected,value);
  await check(true,'Адрес копируется с клавиатуры');
  await page.evaluate(()=>{Object.defineProperty(navigator.clipboard,'writeText',{value:async()=>{throw new Error('Тестовый отказ');},configurable:true});document.execCommand=()=>false;});
  await address.click(); await page.waitForFunction(()=>document.querySelector('#toast')?.textContent==='Не удалось скопировать адрес');
  await check(true,'Отказ буфера обмена показан без ложного успеха');
  await page.goto(base+'/'); await page.locator('#nodes tr').first().waitFor();
  await page.locator('#pick-all').check(); await page.locator('#check-selected').click();
  await page.waitForURL('**/operations.html#job=qa-check');
  await check(sentCheck.nodes.length===5 && !sentCheck.nodes.includes('main'),'Рабочая кнопка отправляет выбранные имена без управляющего');
  await page.locator('#operation-log').waitFor(); await page.keyboard.press('Escape');
  await page.goto(base+'/relays.html'); await page.locator('#relay-list .p-relayRow').first().waitFor(); await page.locator('#new-relay').click();
  dialog=page.getByRole('dialog'); await dialog.locator('[name=node]').selectOption('node-1'); await dialog.locator('[name=via]').selectOption('node-2'); await dialog.getByRole('button',{name:'Продолжить'}).click();
  dialog=page.getByRole('dialog'); await dialog.getByRole('checkbox').check(); await dialog.getByRole('button',{name:'Подтвердить',exact:true}).click();
  await page.waitForURL('**/operations.html#job=qa-check');
  await check(sentRelay.action==='add'&&sentRelay.node==='node-1'&&sentRelay.via==='node-2','Рабочая форма маршрута отправляет подтверждённую цель');
  await page.goto(base+'/node.html#n=node-4'); await page.locator('#hy2-status').waitFor();
  await check(await page.locator('#hy2-actions button').first().isDisabled(),'Устаревший снимок блокирует изменение службы');
  const note = page.locator('#node-note');
  const save = page.locator('#node-note-save');
  await page.waitForFunction(()=>!document.querySelector('#node-note').disabled);
  const text = 'Хостинг <b>текст</b>\nОплачен до 31 декабря';
  await note.fill(text);
  await page.locator('#refresh').click();
  await page.waitForFunction(()=>!document.querySelector('#node-note-form').hasAttribute('aria-busy'));
  await check(await note.inputValue()===text,'Черновик заметки остаётся после обновления узла');
  await save.click();
  await page.getByText('Заметка сохранена',{exact:true}).waitFor();
  await check(savedNotes.get('node-4')===text,'Сервер получает многострочную заметку с именем узла');
  await page.reload();
  await page.waitForFunction(expected=>document.querySelector('#node-note').value===expected,text);
  await check(await save.isDisabled(),'Сохранённая заметка загружается после перезагрузки');
  await page.screenshot({path:path.join(output,'node-note-desktop.png'),fullPage:true});
  await page.setViewportSize({width:375,height:900});
  await overflow('375px заметка');
  await page.screenshot({path:path.join(output,'node-note-mobile.png'),fullPage:true});
  await page.evaluate(()=>{location.hash='n=node-1';});
  await page.waitForFunction(()=>!document.querySelector('#node-note').disabled && !document.querySelector('#node-note').value);
  await check(await note.inputValue()==='','Другой узел открывается со своей заметкой');
  await check(errors.length===0,'Нет ошибок JavaScript: '+errors.join('; '));
  fs.writeFileSync(path.join(output,'checks.json'),JSON.stringify({checks,errors,mutations},null,2));
  fs.writeFileSync(path.join(output,'fixture.json'),JSON.stringify(fixture,null,2));
  console.log(`Скриншоты: ${output}`);
} finally { await browser.close(); }
