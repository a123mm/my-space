/* games-extra.js — 扩展游戏包：simon 西蒙记忆 / target 极速打靶 / coin 硬币连胜 / bomb 数字炸弹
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
  var TIMERS = { simon: [], target: [], coin: [], bomb: [] };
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

  /* ---------- 注册进大厅 + 包装 openGame ---------- */
  GAMES.push(
    { id: 'simon',  icon: '🧠', name: '西蒙记忆', desc: '记住闪烁顺序，轮数×10' },
    { id: 'target', icon: '🎯', name: '极速打靶', desc: '30 秒点靶，击中+10' },
    { id: 'coin',   icon: '🪙', name: '硬币连胜', desc: '猜正反，连胜越高分越多' },
    { id: 'bomb',   icon: '💣', name: '数字炸弹', desc: '缩小范围，别踩炸弹' }
  );

  var EXTRA_INIT = { simon: simonInit, target: targetInit, coin: coinInit, bomb: bombInit };

  var _og = openGame;
  openGame = function (id) { _og(id); if (EXTRA_INIT[id]) EXTRA_INIT[id](); };

  // 返回大厅时中止计时中的游戏并清掉全部定时器（中途离开不报分）
  var _ogs = openGames;
  openGames = function () { TG.running = false; S.accept = false; stopAll(); _ogs(); };
})();