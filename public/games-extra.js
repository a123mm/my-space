/* games-extra.js — 扩展游戏包：simon 西蒙记忆 / target 极速打靶 / coin 硬币连胜 / bomb 数字炸弹
 *                 + react 反应速度 / higher 猜大小 / flashgrid 闪记方块 / cps 十秒点击
 * 经典 <script>（非 module），在主 inline 脚本之后加载。
 * 依赖全局：GAMES / openGame / openGames / setMsg(msgElId,text,cls) / reportScore(game,score)
 * 约定：每个游戏一个 <section id="{id}Page" class="screen">，消息元素 {id}Msg，返回按钮 openGames()。
 */
(function () {
  'use strict';
  if (typeof GAMES === 'undefined' || typeof openGame !== 'function') return; // 主脚本未就绪时静默退出

  /* ---------- 通用工具 ---------- */
  var $ = function (id) { return document.getElementById(id); };
  var rand = function (n) { return Math.floor(Math.random() * n); };

  // 定时器按游戏登记：重开 / 结束 / 返回大厅时统一清理，防止泄漏
  var TIMERS = { simon: [], target: [], coin: [], bomb: [], react: [], higher: [], flashgrid: [], cps: [] };
  function later(g, fn, ms) { var t = setTimeout(fn, ms); TIMERS[g].push(t); return t; }
  function every(g, fn, ms) { var t = setInterval(fn, ms); TIMERS[g].push(t); return t; }
  function stop(g) { TIMERS[g].forEach(function (t) { clearTimeout(t); clearInterval(t); }); TIMERS[g] = []; }
  function stopAll() { for (var g in TIMERS) stop(g); }

  /* ---------- 注入 4 个游戏页面 ---------- */
  document.querySelector('.app').insertAdjacentHTML('beforeend', `
  <!-- 西蒙记忆 -->
  <section id="simonPage" class="screen">
    <button class="back" onclick="openGames()">← 返回大厅</button>
    <div class="card" style="text-align:center">
      <div class="info">第 <b id="simonRound">1</b> 轮 · 先看闪烁顺序，再按顺序点</div>
      <div class="simon-grid">
        <button class="simon-btn" id="simonB0" style="background:#dc2626" aria-label="红"></button>
        <button class="simon-btn" id="simonB1" style="background:#2563eb" aria-label="蓝"></button>
        <button class="simon-btn" id="simonB2" style="background:#16a34a" aria-label="绿"></button>
        <button class="simon-btn" id="simonB3" style="background:#eab308" aria-label="黄"></button>
      </div>
      <div id="simonMsg" class="msg"></div>
      <button class="btn ghost" id="simonRestart">重新开始</button>
    </div>
  </section>
  <!-- 极速打靶 -->
  <section id="targetPage" class="screen">
    <button class="back" onclick="openGames()">← 返回大厅</button>
    <div class="card" style="text-align:center">
      <div class="info">得分 <b id="targetScore">0</b> · 剩余 <b id="targetTime">30</b> 秒 · 点中 🎯 +10</div>
      <div class="target-field" id="targetField"></div>
      <div id="targetMsg" class="msg"></div>
      <button class="btn ghost" id="targetRestart">重新开始</button>
    </div>
  </section>
  <!-- 硬币连胜 -->
  <section id="coinPage" class="screen">
    <button class="back" onclick="openGames()">← 返回大厅</button>
    <div class="card" style="text-align:center">
      <div class="info">连胜 <b id="coinStreak">0</b> · 得分 <b id="coinScore">0</b> · 历史最高连胜 <b id="coinBest">0</b></div>
      <div class="big" id="coinFace">🪙</div>
      <div class="info" id="coinResult">猜正面或反面</div>
      <div class="chips">
        <button class="chip" id="coinHeads">猜正面</button>
        <button class="chip" id="coinTails">猜反面</button>
      </div>
      <div id="coinMsg" class="msg"></div>
      <button class="btn ghost" id="coinRestart">重新开始</button>
    </div>
  </section>
  <!-- 数字炸弹 -->
  <section id="bombPage" class="screen">
    <button class="back" onclick="openGames()">← 返回大厅</button>
    <div class="card">
      <div class="info">安全范围 <b id="bombRange">1 ~ 100</b> · 已安全猜 <b id="bombSafe">0</b> 次 · 猜中炸弹即输</div>
      <input id="bombInput" type="number" inputmode="numeric" min="1" max="100" placeholder="1 ~ 100">
      <button class="btn" id="bombGuess">猜！</button>
      <button class="btn ghost" id="bombRestart">重新开始</button>
      <div id="bombMsg" class="msg"></div>
    </div>
  </section>`);

  // 少量专属样式（其余复用主页面 card/btn/chips/big/info/msg 等）
  var styleEl = document.createElement('style');
  styleEl.textContent = `
.simon-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;max-width:280px;margin:12px auto}
.simon-btn{height:96px;border:none;border-radius:16px;cursor:pointer;opacity:.75;transition:opacity .1s,box-shadow .1s}
.simon-btn.lit{opacity:1;box-shadow:0 0 18px 4px rgba(255,255,255,.55)}
.simon-btn:disabled{cursor:default}
.target-field{position:relative;height:280px;border-radius:14px;background:rgba(0,0,0,.25);border:1px solid rgba(255,255,255,.12);overflow:hidden;margin:10px 0}
.target-dot{position:absolute;width:48px;height:48px;font-size:32px;line-height:48px;padding:0;border:none;background:transparent;cursor:pointer;text-align:center}
#coinFace.spin{animation:coinSpin .8s linear infinite}
@keyframes coinSpin{from{transform:rotateY(0)}to{transform:rotateY(360deg)}}`;
  document.head.appendChild(styleEl);

  /* ---------- 1. 西蒙记忆：序列每轮 +1，先演示后复述，点错结束 ---------- */
  var S = { seq: [], pos: 0, accept: false };
  var simonBtns = [0, 1, 2, 3].map(function (i) { return $('simonB' + i); });

  function simonFlash(i, ms) {
    simonBtns[i].classList.add('lit');
    later('simon', function () { simonBtns[i].classList.remove('lit'); }, ms);
  }
  function simonAccept(on) { // 演示期间禁用点击
    S.accept = on;
    simonBtns.forEach(function (b) { b.disabled = !on; });
  }
  function simonNext() {
    S.seq.push(rand(4));
    S.pos = 0;
    $('simonRound').textContent = S.seq.length;
    simonAccept(false);
    setMsg('simonMsg', '第 ' + S.seq.length + ' 轮，看好了…', '');
    var i = 0;
    function step() {
      if (i >= S.seq.length) { simonAccept(true); setMsg('simonMsg', '该你了！按顺序点击', ''); return; }
      simonFlash(S.seq[i], 420);
      i++;
      later('simon', step, 650);
    }
    later('simon', step, 500);
  }
  function simonPress(i) {
    if (!S.accept) return;
    simonFlash(i, 200);
    if (i !== S.seq[S.pos]) { simonEnd(); return; }
    S.pos++;
    if (S.pos >= S.seq.length) {
      simonAccept(false);
      setMsg('simonMsg', '✅ 正确！准备下一轮', 'win');
      later('simon', simonNext, 900);
    }
  }
  function simonEnd() {
    var round = S.seq.length; // 到达轮数
    simonAccept(false);
    stop('simon');
    simonBtns.forEach(function (b) { b.classList.remove('lit'); });
    setMsg('simonMsg', '❌ 记错了！到达第 ' + round + ' 轮，得分 ' + round * 10, 'high');
    reportScore('simon', round * 10);
  }
  function simonInit() {
    stop('simon');
    S.seq = []; S.pos = 0;
    simonBtns.forEach(function (b) { b.classList.remove('lit'); });
    simonNext();
  }
  simonBtns.forEach(function (b, i) { b.addEventListener('click', function () { simonPress(i); }); });
  $('simonRestart').addEventListener('click', simonInit);

  /* ---------- 2. 极速打靶：30 秒，随机冒靶，点中 +10，2 秒未点消失 ---------- */
  var TG = { score: 0, left: 30, running: false };
  var targetField = $('targetField');

  function targetInfo() {
    $('targetScore').textContent = TG.score;
    $('targetTime').textContent = TG.left;
  }
  function targetRespawn() { later('target', targetSpawn, 300); }
  function targetSpawn() {
    if (!TG.running) return;
    var el = document.createElement('button');
    el.className = 'target-dot';
    el.textContent = '🎯';
    var size = 48;
    var w = targetField.clientWidth || 300, h = targetField.clientHeight || 280;
    el.style.left = rand(Math.max(1, w - size)) + 'px';
    el.style.top = rand(Math.max(1, h - size)) + 'px';
    var expire = later('target', function () { // 2 秒未点自动消失
      if (el.parentNode) el.parentNode.removeChild(el);
      targetRespawn();
    }, 2000);
    el.addEventListener('click', function () {
      if (!TG.running || !el.parentNode) return;
      clearTimeout(expire);
      el.parentNode.removeChild(el);
      TG.score += 10;
      targetInfo();
      targetRespawn();
    });
    targetField.appendChild(el);
  }
  function targetEnd() {
    TG.running = false;
    stop('target');
    targetField.innerHTML = '';
    targetInfo();
    setMsg('targetMsg', '⏰ 时间到！最终得分 ' + TG.score, 'win');
    reportScore('target', TG.score);
  }
  function targetInit() {
    stop('target');
    targetField.innerHTML = '';
    TG.score = 0; TG.left = 30; TG.running = true;
    targetInfo();
    setMsg('targetMsg', '点中 🎯 +10 分，2 秒不点会消失！', '');
    every('target', function () {
      TG.left--;
      targetInfo();
      if (TG.left <= 0) targetEnd();
    }, 1000);
    targetSpawn();
  }
  $('targetRestart').addEventListener('click', targetInit);

  /* ---------- 3. 硬币连胜：猜对连胜 +1、得分 += 连胜×10，猜错结束 ---------- */
  var COIN_KEY = 'extraCoinBest';
  var C = { streak: 0, score: 0, best: 0, busy: false, over: false };
  try { C.best = parseInt(localStorage.getItem(COIN_KEY) || '0', 10) || 0; } catch (e) {}

  function coinInfo() {
    $('coinStreak').textContent = C.streak;
    $('coinScore').textContent = C.score;
    $('coinBest').textContent = C.best;
  }
  function coinGuess(g) { // g: 0=正面 1=反面
    if (C.busy || C.over) return;
    C.busy = true;
    $('coinFace').classList.add('spin');
    $('coinResult').textContent = '抛硬币中…';
    setMsg('coinMsg', '🪙 旋转中……', '');
    later('coin', function () {
      $('coinFace').classList.remove('spin');
      var r = rand(2);
      var name = r === 0 ? '正面' : '反面';
      $('coinResult').textContent = '开出：' + name;
      if (r === g) {
        C.streak++;
        C.score += C.streak * 10;
        if (C.streak > C.best) {
          C.best = C.streak;
          try { localStorage.setItem(COIN_KEY, String(C.best)); } catch (e) {}
        }
        coinInfo();
        setMsg('coinMsg', '✅ 猜对了！连胜 ' + C.streak + '，+' + C.streak * 10 + ' 分', 'win');
        C.busy = false;
      } else {
        C.over = true;
        C.busy = false;
        stop('coin');
        coinInfo();
        setMsg('coinMsg', '❌ 开出' + name + '！连胜终止，本局得分 ' + C.score, 'high');
        reportScore('coin', C.score);
      }
    }, 800);
  }
  function coinInit() {
    stop('coin');
    C.streak = 0; C.score = 0; C.busy = false; C.over = false;
    $('coinFace').classList.remove('spin');
    $('coinResult').textContent = '猜正面或反面';
    coinInfo();
    setMsg('coinMsg', '猜对连胜 +1，得分 += 连胜×10；猜错即结束', '');
  }
  $('coinHeads').addEventListener('click', function () { coinGuess(0); });
  $('coinTails').addEventListener('click', function () { coinGuess(1); });
  $('coinRestart').addEventListener('click', coinInit);

  /* ---------- 4. 数字炸弹：1-100 秘密炸弹，猜中即输，安全猜缩小范围 ---------- */
  var B = { bomb: 0, low: 1, high: 100, safe: 0, over: false };

  function bombInfo() {
    $('bombRange').textContent = B.low + ' ~ ' + B.high;
    $('bombSafe').textContent = B.safe;
    var inp = $('bombInput');
    inp.min = B.low; inp.max = B.high;
    inp.placeholder = B.low + ' ~ ' + B.high;
  }
  function bombGuess() {
    if (B.over) return;
    var inp = $('bombInput');
    var n = parseInt(inp.value, 10);
    if (isNaN(n) || n < B.low || n > B.high) {
      setMsg('bombMsg', '请输入 ' + B.low + ' ~ ' + B.high + ' 之间的整数', 'high');
      return;
    }
    inp.value = '';
    if (n === B.bomb) {
      B.over = true;
      inp.disabled = true;
      $('bombGuess').disabled = true;
      setMsg('bombMsg', '💥 踩中炸弹 ' + n + '！安全猜了 ' + B.safe + ' 次，得分 ' + B.safe * 5, 'high');
      reportScore('bomb', B.safe * 5);
      return;
    }
    B.safe++;
    if (n < B.bomb) B.low = n + 1; else B.high = n - 1;
    bombInfo();
    setMsg('bombMsg', '✅ 安全！范围缩小到 ' + B.low + ' ~ ' + B.high, 'win');
  }
  function bombInit() {
    stop('bomb');
    B.bomb = rand(100) + 1; B.low = 1; B.high = 100; B.safe = 0; B.over = false;
    var inp = $('bombInput');
    inp.disabled = false; inp.value = '';
    $('bombGuess').disabled = false;
    bombInfo();
    setMsg('bombMsg', '炸弹藏在 1~100，别猜中它！', '');
  }
  $('bombGuess').addEventListener('click', bombGuess);
  $('bombInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') bombGuess(); });
  $('bombRestart').addEventListener('click', bombInit);

  /* ---------- Ultra 扩展：注入 4 个新游戏页面 ---------- */
  document.querySelector('.app').insertAdjacentHTML('beforeend', `
  <!-- 反应速度 -->
  <section id="reactPage" class="screen">
    <button class="back" onclick="openGames()">← 返回大厅</button>
    <div class="card" style="text-align:center">
      <div class="info">变绿瞬间点击 · 得分 = max(0, 1000 - 毫秒) · 抢跑判失败</div>
      <button class="react-pad" id="reactPad">点击开始</button>
      <div id="reactMsg" class="msg"></div>
      <button class="btn ghost" id="reactRestart">重新开始</button>
    </div>
  </section>
  <!-- 猜大小 -->
  <section id="higherPage" class="screen">
    <button class="back" onclick="openGames()">← 返回大厅</button>
    <div class="card" style="text-align:center">
      <div class="info">连胜 <b id="higherStreak">0</b> · 得分 <b id="higherScore">0</b> · 平局不算断</div>
      <div class="big" id="higherCard">?</div>
      <div class="chips">
        <button class="chip" id="higherHigh">更大 ⬆</button>
        <button class="chip" id="higherLow">更小 ⬇</button>
      </div>
      <div id="higherMsg" class="msg"></div>
      <button class="btn ghost" id="higherRestart">重新开始</button>
    </div>
  </section>
  <!-- 闪记方块 -->
  <section id="flashgridPage" class="screen">
    <button class="back" onclick="openGames()">← 返回大厅</button>
    <div class="card" style="text-align:center">
      <div class="info">第 <b id="fgLevel">1</b> 关 · 记住 <b id="fgCount">3</b> 个亮格</div>
      <div class="fg-grid" id="fgGrid"></div>
      <div id="flashgridMsg" class="msg"></div>
      <button class="btn ghost" id="fgRestart">重新开始</button>
    </div>
  </section>
  <!-- 十秒点击 -->
  <section id="cpsPage" class="screen">
    <button class="back" onclick="openGames()">← 返回大厅</button>
    <div class="card" style="text-align:center">
      <div class="info">点击 <b id="cpsCount">0</b> 次 · 剩余 <b id="cpsTime">10</b> 秒</div>
      <button class="btn green" id="cpsBtn" style="height:120px;font-size:24px">点击开始</button>
      <div id="cpsMsg" class="msg"></div>
      <button class="btn ghost" id="cpsRestart">重新开始</button>
    </div>
  </section>`);

  var styleEl2 = document.createElement('style');
  styleEl2.textContent = `
.react-pad{display:block;width:100%;height:160px;border:none;border-radius:16px;font-size:20px;font-weight:700;font-family:inherit;color:#fff;cursor:pointer;background:rgba(255,255,255,.12);margin:10px 0}
.fg-grid{display:grid;grid-template-columns:repeat(5,1fr);gap:6px;max-width:300px;margin:12px auto}
.fg-cell{aspect-ratio:1/1;min-height:44px;border:none;border-radius:8px;background:rgba(255,255,255,.1);cursor:pointer}
.fg-cell.on{background:#818cf8;box-shadow:0 0 10px rgba(129,140,248,.8)}
.fg-cell.hit{background:#16a34a}
.fg-cell.miss{background:#dc2626}`;
  document.head.appendChild(styleEl2);

  /* ---------- 5. 反应速度：随机 1-3 秒变绿，越快分越高，抢跑判失败 ---------- */
  var R = { state: 'idle', greenAt: 0 }; // idle / wait / go / over
  var reactPad = $('reactPad');

  function reactPaint(bg, text) { reactPad.style.background = bg; reactPad.textContent = text; }
  function reactStart() {
    stop('react');
    R.state = 'wait';
    reactPaint('#dc2626', '等变绿…');
    setMsg('reactMsg', '别抢跑，等变绿！', '');
    later('react', function () {
      R.state = 'go';
      R.greenAt = Date.now();
      reactPaint('#16a34a', '快点击！');
    }, 1000 + rand(2001)); // 随机 1~3 秒
  }
  function reactFail() {
    R.state = 'over';
    stop('react');
    reactPaint('#7f1d1d', '抢跑了！点击重来');
    setMsg('reactMsg', '❌ 抢跑！得分 0', 'high');
    reportScore('react', 0);
  }
  function reactHit() {
    var ms = Date.now() - R.greenAt;
    var score = Math.max(0, 1000 - ms);
    R.state = 'over';
    stop('react');
    reactPaint('rgba(255,255,255,.12)', ms + ' ms！点击再来');
    setMsg('reactMsg', '⚡ 反应 ' + ms + ' ms，得分 ' + score, 'win');
    reportScore('react', score);
  }
  function reactInit() {
    stop('react');
    R.state = 'idle';
    reactPaint('rgba(255,255,255,.12)', '点击开始');
    setMsg('reactMsg', '开始后随机 1~3 秒变绿，变绿瞬间点击', '');
  }
  reactPad.addEventListener('click', function () {
    if (R.state === 'wait') reactFail();
    else if (R.state === 'go') reactHit();
    else reactStart(); // idle / over：开始新一轮
  });
  $('reactRestart').addEventListener('click', reactInit);

  /* ---------- 6. 猜大小：猜下一张更大/更小，连胜计分，平局保留连胜 ---------- */
  var H = { card: 0, streak: 0, score: 0, over: false };
  var SUITS = ['♠', '♥', '♣', '♦'];

  function higherInfo() {
    $('higherStreak').textContent = H.streak;
    $('higherScore').textContent = H.score;
  }
  function higherShow() {
    var suit = SUITS[rand(4)];
    var c = $('higherCard');
    c.textContent = H.card + suit;
    c.style.color = (suit === '♥' || suit === '♦') ? '#f87171' : '#e2e8f0';
  }
  function higherGuess(dir) { // dir: 'high' | 'low'
    if (H.over) return;
    var next = rand(13) + 1;
    if (next === H.card) { // 平局：不算错，保留连胜继续
      H.card = next; higherShow();
      setMsg('higherMsg', '🤝 平局（' + next + '）！连胜保留，继续猜', '');
      return;
    }
    var win = (dir === 'high' && next > H.card) || (dir === 'low' && next < H.card);
    H.card = next; higherShow();
    if (win) {
      H.streak++; H.score += H.streak * 10;
      higherInfo();
      setMsg('higherMsg', '✅ 猜对！连胜 ' + H.streak + '，+' + H.streak * 10 + ' 分', 'win');
    } else {
      H.over = true;
      stop('higher');
      higherInfo();
      setMsg('higherMsg', '❌ 猜错了！本局得分 ' + H.score, 'high');
      reportScore('higher', H.score);
    }
  }
  function higherInit() {
    stop('higher');
    H.card = rand(13) + 1; H.streak = 0; H.score = 0; H.over = false;
    higherInfo(); higherShow();
    setMsg('higherMsg', '猜下一张牌比当前更大还是更小（1-13）', '');
  }
  $('higherHigh').addEventListener('click', function () { higherGuess('high'); });
  $('higherLow').addEventListener('click', function () { higherGuess('low'); });
  $('higherRestart').addEventListener('click', higherInit);

  /* ---------- 7. 闪记方块：5x5 亮 N 格 1.5 秒，凭记忆点出，全对进下一关 ---------- */
  var FG = { level: 1, n: 3, targets: [], picked: 0, accept: false };
  var fgCells = [];
  (function buildGrid() {
    var grid = $('fgGrid');
    for (var i = 0; i < 25; i++) {
      var c = document.createElement('button');
      c.className = 'fg-cell';
      (function (idx) { c.addEventListener('click', function () { fgPick(idx); }); })(i);
      grid.appendChild(c);
      fgCells.push(c);
    }
  })();

  function fgClearMarks() {
    fgCells.forEach(function (c) { c.classList.remove('on'); c.classList.remove('hit'); c.classList.remove('miss'); });
  }
  function fgRound() {
    fgClearMarks();
    FG.picked = 0; FG.accept = false;
    FG.n = Math.min(25, FG.level + 2); // 第 1 关 3 格，每关 +1
    $('fgLevel').textContent = FG.level;
    $('fgCount').textContent = FG.n;
    var pool = [], i, j, t;
    for (i = 0; i < 25; i++) pool.push(i);
    for (i = 0; i < FG.n; i++) { j = i + rand(25 - i); t = pool[i]; pool[i] = pool[j]; pool[j] = t; } // 部分洗牌取不重复格
    FG.targets = pool.slice(0, FG.n);
    FG.targets.forEach(function (idx) { fgCells[idx].classList.add('on'); });
    setMsg('flashgridMsg', '记住亮起的方块…', '');
    later('flashgrid', function () {
      fgClearMarks();
      FG.accept = true;
      setMsg('flashgridMsg', '点出你记住的 ' + FG.n + ' 个方块', '');
    }, 1500);
  }
  function fgPick(idx) {
    if (!FG.accept) return;
    if (FG.targets.indexOf(idx) === -1) { // 点错：结束并揭示答案
      FG.accept = false;
      stop('flashgrid');
      fgCells[idx].classList.add('miss');
      FG.targets.forEach(function (t) { fgCells[t].classList.add('on'); });
      setMsg('flashgridMsg', '❌ 记错了！到达第 ' + FG.level + ' 关，得分 ' + FG.level * 10, 'high');
      reportScore('flashgrid', FG.level * 10);
      return;
    }
    var c = fgCells[idx];
    if (c.classList.contains('hit')) return; // 重复点已选格忽略
    c.classList.add('hit');
    FG.picked++;
    if (FG.picked >= FG.n) {
      FG.accept = false;
      setMsg('flashgridMsg', '✅ 全对！进入第 ' + (FG.level + 1) + ' 关', 'win');
      FG.level++;
      later('flashgrid', fgRound, 900);
    }
  }
  function fgInit() {
    stop('flashgrid');
    FG.level = 1; FG.accept = false;
    fgRound();
  }
  $('fgRestart').addEventListener('click', fgInit);

  /* ---------- 8. 十秒点击：10 秒狂点计数，得分 = 点击数 ---------- */
  var CP = { count: 0, left: 10, running: false };

  function cpsInfo() {
    $('cpsCount').textContent = CP.count;
    $('cpsTime').textContent = CP.left;
  }
  function cpsEnd() {
    CP.running = false;
    stop('cps');
    cpsInfo();
    $('cpsBtn').textContent = '点击再来一局';
    setMsg('cpsMsg', '⏰ 时间到！10 秒点了 ' + CP.count + ' 次', 'win');
    reportScore('cps', CP.count);
  }
  function cpsClick() {
    if (!CP.running) { // 开新一局，这一下算第 1 次
      stop('cps');
      CP.count = 1; CP.left = 10; CP.running = true;
      $('cpsBtn').textContent = '点我！';
      setMsg('cpsMsg', '冲冲冲！使劲点！', '');
      every('cps', function () {
        CP.left--;
        cpsInfo();
        if (CP.left <= 0) cpsEnd();
      }, 1000);
    } else {
      CP.count++;
    }
    cpsInfo();
  }
  function cpsInit() {
    stop('cps');
    CP.count = 0; CP.left = 10; CP.running = false;
    cpsInfo();
    $('cpsBtn').textContent = '点击开始';
    setMsg('cpsMsg', '10 秒内尽量多点，得分 = 点击数', '');
  }
  $('cpsBtn').addEventListener('click', cpsClick);
  $('cpsRestart').addEventListener('click', cpsInit);

  GAMES.push(
    { id: 'react',    icon: '⚡', name: '反应速度', desc: '变绿瞬间点，越快分越高' },
    { id: 'higher',   icon: '🃏', name: '猜大小', desc: '猜更大更小，连胜计分' },
    { id: 'flashgrid', icon: '🧠', name: '闪记方块', desc: '记住亮格，关数×10' },
    { id: 'cps',      icon: '👆', name: '十秒点击', desc: '10 秒能点多少下' }
  );

  /* ---------- 注册进大厅 + 包装 openGame ---------- */
  GAMES.push(
    { id: 'simon',  icon: '🧠', name: '西蒙记忆', desc: '记住闪烁顺序，轮数×10' },
    { id: 'target', icon: '🎯', name: '极速打靶', desc: '30 秒点靶，击中+10' },
    { id: 'coin',   icon: '🪙', name: '硬币连胜', desc: '猜正反，连胜越高分越多' },
    { id: 'bomb',   icon: '💣', name: '数字炸弹', desc: '缩小范围，别踩炸弹' }
  );

  var EXTRA_INIT = {
    simon: simonInit, target: targetInit, coin: coinInit, bomb: bombInit,
    react: reactInit, higher: higherInit, flashgrid: fgInit, cps: cpsInit
  };

  var _og = openGame;
  openGame = function (id) { _og(id); if (EXTRA_INIT[id]) EXTRA_INIT[id](); };

  // 返回大厅时中止计时中的游戏并清掉全部定时器（中途离开不报分）
  var _ogs = openGames;
  openGames = function () { TG.running = false; S.accept = false; CP.running = false; FG.accept = false; R.state = 'idle'; stopAll(); _ogs(); };
})();
