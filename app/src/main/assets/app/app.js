/* バスケ スコアシート - 3x3用 本体
 * 単一ページ + タブ構成（既存スコアシートアプリと同じ方式）。
 * データは localStorage に自動保存。記録ロジックは logic.js（純粋関数）。
 * シートは scoresheet.html の様式（A4・mm座標）を canvas に描き、
 * 記録から自動記入する。保存・共有は Android ブリッジ（無ければダウンロード）。 */
'use strict';

var APP_VERSION = '1.16';
var APP_VERSION_CODE = 17;
var HELP_URL = 'https://k3286.github.io/3x3-scoresheet/help.html';
var PRIVACY_URL = 'https://k3286.github.io/3x3-scoresheet/privacy-policy.html';
var FEEDBACK_URL = 'https://docs.google.com/forms/d/e/1FAIpQLSdjpb5M2tBvlSvaW4_9JNNCQXbIRAhSEvvzs9u5tfqqeKmGqQ/viewform';
var UPDATE_INFO_URL = 'https://k3286.github.io/3x3-scoresheet/version.json';
var UPDATE_DISMISS_KEY = 'scoresheet3x3-update-dismissed';
var DB_KEY = 'scoresheet3x3-db-v1';
var PRACTICE_DB_KEY = 'scoresheet3x3-practice-db-v1';
var MODE_KEY = 'scoresheet3x3-mode-v1';
var SETTINGS_KEY = 'scoresheet3x3-settings-v1';
var MAX_ARCHIVE = 200;
var L = window.Sheet3x3Logic;

function byId(id) { return document.getElementById(id); }
function esc(s) {
  return String(s === null || s === undefined ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
function pad2(n) { return (n < 10 ? '0' : '') + n; }
function todayText() {
  var d = new Date();
  return d.getFullYear() + '/' + pad2(d.getMonth() + 1) + '/' + pad2(d.getDate());
}
function bridgeHas(obj, method) {
  try { return !!(obj && typeof obj[method] === 'function'); } catch (e) { return false; }
}
var toastTimer = null;
function toast(msg) {
  var el = byId('toast');
  el.textContent = msg;
  el.style.display = 'block';
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { el.style.display = 'none'; }, 2600);
}

/* ================= データ ================= */
var db = { current: null, archive: [] };       // 表示中モードのデータ
var prodDb = null;                              // 本番データ
var practiceDb = null;                          // 練習モードのデータ（完全分離）
var practiceMode = false;
var firstLaunch = false;
var settings = { keepScreenOn: false, guideSeen: false, voiceVibrate: true };
var ui = {
  tab: 'info',
  selected: null,        // { team, idx }
  swapPending: null,     // { team, idx } 交代で入るベンチ選手
  editingEventId: null,
  gameListOpen: false,
  guideStep: -1
};

function sampleGame() {
  var g = L.newGame('sample');
  g.sample = true;
  g.info = {
    tournament: 'さくらカップ', date: todayText(), time: '14:30',
    category: '女子', gameNo: '12', court: 'Bコート',
    referee1: '審判 はなこ', referee2: '審判 たろう', supervisor: '監督 みどり',
    scorer: '記録 あおい', timer: '時計 そら', shotClock: '計時 かぜ',
    protest: false, protestTeam: ''
  };
  g.firstPossession = 'A';
  g.teams.A = {
    name: 'さくら', color: '白', onCourt: [0, 1, 2],
    players: [
      { no: '4', name: 'さくら' }, { no: '5', name: 'はな' }, { no: '7', name: 'ゆきの' },
      { no: '9', name: 'つむぎ' }, { no: '10', name: 'かえで' }
    ]
  };
  g.teams.B = {
    name: 'ひまわり', color: '青', onCourt: [0, 1, 2],
    players: [
      { no: '4', name: 'ひまわり' }, { no: '5', name: 'なつみ' }, { no: '7', name: 'ゆうか' },
      { no: '9', name: 'めい' }, { no: '10', name: 'しおり' }
    ]
  };
  g.events = [
    { id: 's1', type: 'score', team: 'A', player: 0, points: 1, kind: 'field', period: 'reg' },
    { id: 's2', type: 'score', team: 'B', player: 1, points: 2, kind: 'field', period: 'reg' },
    { id: 's3', type: 'foul', team: 'B', player: 2, points: 1, kind: 'field', period: 'reg' },
    { id: 's4', type: 'score', team: 'A', player: 2, points: 1, kind: 'ft', period: 'reg' }
  ];
  return g;
}

function readDb(key) {
  try {
    var raw = localStorage.getItem(key);
    if (!raw) return null;
    var parsed = JSON.parse(raw);
    if (!parsed || !parsed.current) return null;
    return {
      current: L.normalizeGame(parsed.current),
      archive: (Array.isArray(parsed.archive) ? parsed.archive : [])
        .map(L.normalizeGame).slice(0, MAX_ARCHIVE)
    };
  } catch (e) { return null; }
}
function writeDb(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* 容量不足でも画面は続ける */ }
}
function emptyProdDb() {
  var g = L.newGame();
  g.info.date = todayText();
  return { current: g, archive: [] };
}
function loadDb() {
  prodDb = readDb(DB_KEY);
  practiceDb = readDb(PRACTICE_DB_KEY);
  firstLaunch = !prodDb && !practiceDb;
  if (firstLaunch) {
    /* 初回は練習モードの見本（初回案内）から始める。本番は空の試合 */
    prodDb = emptyProdDb();
    practiceDb = { current: sampleGame(), archive: [] };
    practiceMode = true;
  } else {
    if (!prodDb) prodDb = emptyProdDb();
    if (!practiceDb) {
      /* v1.12以前はサンプル試合が本番データ側にあった。練習側へ移し、
         本番にはサンプルを残さない（本番の試合は消さない） */
      var samples = prodDb.archive.filter(function (g) { return g.sample; });
      var currentSample = prodDb.current.sample ? prodDb.current : null;
      practiceDb = {
        current: currentSample || samples[0] || sampleGame(),
        archive: samples.filter(function (g) { return g !== practiceDbCurrent(samples, currentSample); })
      };
      prodDb.archive = prodDb.archive.filter(function (g) { return !g.sample; });
      if (currentSample) prodDb.current = emptyProdDb().current;
    }
    try { practiceMode = localStorage.getItem(MODE_KEY) === 'practice'; } catch (e) { practiceMode = false; }
  }
  db = practiceMode ? practiceDb : prodDb;
  saveDb();
  writeDb(practiceMode ? DB_KEY : PRACTICE_DB_KEY, practiceMode ? prodDb : practiceDb);
  try { localStorage.setItem(MODE_KEY, practiceMode ? 'practice' : 'prod'); } catch (e) {}
}
function practiceDbCurrent(samples, currentSample) {
  return currentSample || samples[0] || null;
}
function isPractice() { return practiceMode; }
function updatePracticeUI() {
  var banner = byId('practiceBanner');
  /* 初回案内中は案内バナーが知らせを兼ねるので帯は出さない（既存一般用と同じ） */
  if (banner) banner.style.display = (practiceMode && ui.guideStep < 0) ? 'flex' : 'none';
  var sec = byId('practiceSection');
  if (sec) sec.style.display = practiceMode ? 'none' : '';
}
function setMode(practice) {
  saveDb();
  practiceMode = !!practice;
  db = practiceMode ? practiceDb : prodDb;
  ui.selected = null;
  ui.swapPending = null;
  ui.editingEventId = null;
  try { localStorage.setItem(MODE_KEY, practiceMode ? 'practice' : 'prod'); } catch (e) {}
  updatePracticeUI();
  renderAll();
}
function enterPractice() {
  if (practiceMode) return;
  /* 練習データが空っぽなら見本を入れ直す（既存一般用と同じ） */
  if (!gameHasContent(practiceDb.current) && !practiceDb.current.sample) {
    practiceDb.current = sampleGame();
  }
  setMode(true);
  toast('練習モードです。本番のデータには影響しません');
}
function exitPractice() {
  if (!practiceMode) return;
  if (ui.guideStep >= 0) endGuide();
  setMode(false);
  toast('本番に戻りました');
}
function loadSettings() {
  try {
    var raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      var p = JSON.parse(raw);
      settings.keepScreenOn = !!p.keepScreenOn;
      settings.guideSeen = !!p.guideSeen;
      settings.voiceVibrate = p.voiceVibrate !== false;
    }
  } catch (e) { /* 既定値のまま */ }
}
function saveDb() {
  writeDb(practiceMode ? PRACTICE_DB_KEY : DB_KEY, db);
}
function saveSettings() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) {}
}
function game() { return db.current; }
function state() { return L.computeState(db.current); }
function gameHasContent(g) {
  return !!(g.events.length || g.teams.A.name || g.teams.B.name || g.info.tournament);
}
function archiveCurrent() {
  if (gameHasContent(db.current)) {
    db.archive.unshift(db.current);
    db.archive = db.archive.slice(0, MAX_ARCHIVE);
  }
}

/* ================= タブ・広告表示 ================= */
/* 広告は試合情報・試合一覧・設定の下だけ（記録・修正・シート・選手登録には出さない） */
function adVisibleForTab(tab) {
  return tab === 'info' || tab === 'settings';
}
function notifyAdVisibility() {
  if (bridgeHas(window.AndroidAd, 'setBannerVisible')) {
    try { window.AndroidAd.setBannerVisible(adVisibleForTab(ui.tab)); } catch (e) {}
  }
}
function switchTab(tab) {
  ui.tab = tab;
  var buttons = document.querySelectorAll('#tabs button');
  buttons.forEach(function (b) { b.classList.toggle('active', b.dataset.tab === tab); });
  document.querySelectorAll('.tabpage').forEach(function (p) {
    p.classList.toggle('active', p.id === 'tab-' + tab);
  });
  byId('btnGameListTop').style.display = tab === 'info' ? '' : 'none';
  window.scrollTo(0, 0);
  notifyAdVisibility();
  if (tab === 'record') renderRecord();
  if (tab === 'fix') renderFix();
  if (tab === 'sheet') drawSheet();
  if (tab === 'roster') renderRoster();
}

/* ================= 音声入力（欄横のマイク） =================
   既存一般用アプリの dictation と同じ形：マイクをタップするとひと言だけ
   聞き取り、結果をその欄へ入れて保存ハンドラ（input イベント）を発火させる。
   対象は試合情報タブの各欄と、選手登録タブのチーム名・選手名だけ。
   ネイティブ側（MainActivity の VoiceBridge）が SpeechRecognizer で取得し、
   window.onVoiceResult / window.onVoiceError で返す。押しても無反応に
   ならないよう、開始・結果・エラーは必ずトーストで知らせる。 */
var voiceFieldEl = null;   // 入力先の欄
var voiceBtnEl = null;     // 聞き取り中のマイクボタン
var voiceTimer = null;     // 結果が返らないときの安全タイマー
function voiceErrorMessage(code) {
  if (code === -1 || code === 9) return 'マイクの使用が許可されていません。端末の設定で許可してください';
  if (code === -2) return '音声認識サービスが利用できません';
  return '音声認識できませんでした';
}
function voiceReset() {
  if (voiceTimer) { clearTimeout(voiceTimer); voiceTimer = null; }
  if (voiceBtnEl) voiceBtnEl.classList.remove('listening');
  document.querySelectorAll('.mic-btn').forEach(function (b) { b.disabled = false; });
  voiceFieldEl = null;
  voiceBtnEl = null;
}
function startVoiceDictation(btn, input) {
  if (voiceBtnEl) { toast('音声入力中です。話してください'); return; }
  if (!bridgeHas(window.AndroidVoice, 'startRecognition')) {
    toast('音声入力はこの環境では使えません（Androidアプリで開いてください）');
    return;
  }
  voiceFieldEl = input;
  voiceBtnEl = btn;
  btn.classList.add('listening');
  document.querySelectorAll('.mic-btn').forEach(function (b) { b.disabled = b !== btn; });
  toast('音声入力中…話してください');
  if (settings.voiceVibrate && bridgeHas(window.AndroidVoice, 'vibrate')) {
    try { window.AndroidVoice.vibrate(50); } catch (e) {}
  }
  try {
    window.AndroidVoice.startRecognition();
  } catch (e) {
    voiceReset();
    toast('音声入力を開始できませんでした');
    return;
  }
  /* 権限ダイアログ等で結果が返らないまま固まらないための安全策 */
  voiceTimer = setTimeout(function () {
    if (!voiceBtnEl) return;
    if (bridgeHas(window.AndroidVoice, 'stopRecognition')) {
      try { window.AndroidVoice.stopRecognition(); } catch (e) {}
    }
    voiceReset();
    toast('音声認識できませんでした。もう一度お試しください');
  }, 20000);
}
window.onVoiceResult = function (text) {
  var el = voiceFieldEl;
  voiceReset();
  if (el && document.contains(el) && text) {
    el.value = text;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    toast('音声:『' + text + '』を入力しました');
  } else {
    toast('音声認識できませんでした');
  }
};
window.onVoiceError = function (code) {
  if (!voiceBtnEl) return; // 停止に伴う遅延エラーは表示しない
  voiceReset();
  toast(voiceErrorMessage(code) + '（エラー ' + code + '）');
};
document.addEventListener('click', function (e) {
  var b = e.target.closest ? e.target.closest('.mic-btn') : null;
  if (!b || b.disabled) return;
  e.preventDefault();
  var scope = b.closest('label, td') || b.parentElement;
  var input = scope ? scope.querySelector('input[type="text"]') : null;
  if (!input) { toast('入力先の欄が見つかりませんでした'); return; }
  startVoiceDictation(b, input);
});

/* ================= 試合情報 ================= */
var INFO_FIELDS = [
  ['gTournament', 'tournament'], ['gTime', 'time'], ['gCourt', 'court'],
  ['gCategory', 'category'], ['gGameNo', 'gameNo'],
  ['gReferee1', 'referee1'], ['gReferee2', 'referee2'], ['gSupervisor', 'supervisor'],
  ['gScorer', 'scorer'], ['gTimer', 'timer'], ['gShotClock', 'shotClock'],
  ['gProtestTeam', 'protestTeam']
];
function renderInfo() {
  var g = game();
  INFO_FIELDS.forEach(function (pair) { byId(pair[0]).value = g.info[pair[1]] || ''; });
  byId('gDateText').value = g.info.date || '';
  byId('gDate').value = (g.info.date || '').replace(/\//g, '-');
  byId('gFirstPossession').value = g.firstPossession || '';
  byId('gFinished').checked = !!g.finished;
  byId('gProtest').checked = !!g.info.protest;
  byId('sFinished').checked = !!g.finished;
  renderArchiveList();
}
function wireInfo() {
  INFO_FIELDS.forEach(function (pair) {
    byId(pair[0]).addEventListener('input', function (e) {
      game().info[pair[1]] = e.target.value;
      saveDb();
    });
  });
  byId('gDate').addEventListener('change', function (e) {
    var v = e.target.value; // yyyy-mm-dd
    game().info.date = v ? v.replace(/-/g, '/') : '';
    byId('gDateText').value = game().info.date;
    saveDb();
  });
  byId('gFirstPossession').addEventListener('change', function (e) {
    game().firstPossession = e.target.value;
    saveDb();
  });
  byId('gFinished').addEventListener('change', function (e) { setFinished(e.target.checked); });
  byId('sFinished').addEventListener('change', function (e) { setFinished(e.target.checked); });
  byId('gProtest').addEventListener('change', function (e) {
    game().info.protest = e.target.checked;
    saveDb();
  });
  byId('btnNewGame').addEventListener('click', function () {
    if (gameHasContent(game()) &&
        !window.confirm('新しい試合を始めますか？\n今の試合は「過去の試合」に自動で保存されます。')) return;
    archiveCurrent();
    if (practiceMode) {
      db.current = sampleGame();
    } else {
      db.current = L.newGame();
      db.current.info.date = todayText();
    }
    ui.selected = null;
    ui.swapPending = null;
    saveDb();
    renderAll();
    toast(practiceMode ? '見本のサンプル試合から始めました' : '新しい試合を始めました');
  });
}
function setFinished(on) {
  game().finished = !!on;
  byId('gFinished').checked = !!on;
  byId('sFinished').checked = !!on;
  saveDb();
  renderRecord();
  if (ui.tab === 'sheet') drawSheet();
}

function gameRowHtml(g, idx, source, thin) {
  var st = L.computeState(g);
  var title = (g.info.tournament || '（大会名なし）') + '　' +
    L.teamLabel(g, 'A') + ' 対 ' + L.teamLabel(g, 'B');
  var sub = [g.info.date, g.info.gameNo ? '試合No.' + g.info.gameNo : '',
    g.sample ? 'サンプル試合' : ''].filter(Boolean).join('　');
  var btns = '<span class="archive-btns">' +
    '<button type="button" data-open-game="' + source + ':' + idx + '">開く</button>' +
    '<button type="button" data-delete-game="' + source + ':' + idx + '">削除</button></span>';
  if (thin) {
    return '<div class="game-row"><div class="game-row-main">' +
      '<span class="game-row-date">' + esc(g.info.date || '') + '</span>' +
      '<span class="game-row-title">' + esc(g.info.tournament || '（大会名なし）') + '</span>' +
      '<span class="game-row-vs">' + esc(L.teamLabel(g, 'A') + ' 対 ' + L.teamLabel(g, 'B')) + '</span>' +
      '<span class="game-row-score">' + st.score.A + ' - ' + st.score.B + '</span></div>' + btns + '</div>';
  }
  return '<div class="archive-item"><div class="game-main">' +
    '<div class="game-title">' + esc(title) + '</div>' +
    '<div class="game-sub">' + esc(sub) + '</div></div>' +
    '<div class="game-score">' + st.score.A + ' - ' + st.score.B + '</div>' + btns + '</div>';
}
function renderArchiveList() {
  var el = byId('archiveList');
  if (!db.archive.length) {
    el.innerHTML = '<p class="empty-note">過去の試合はまだありません。</p>';
    return;
  }
  el.innerHTML = db.archive.slice(0, 10).map(function (g, i) {
    return gameRowHtml(g, i, 'archive');
  }).join('');
}
function openArchivedGame(idx) {
  var target = db.archive[idx];
  if (!target) return;
  db.archive.splice(idx, 1);
  archiveCurrent();
  db.current = target;
  ui.selected = null;
  ui.swapPending = null;
  saveDb();
  renderAll();
  switchTab('info');
  toast('試合を開きました');
}
function deleteArchivedGame(idx) {
  var target = db.archive[idx];
  if (!target) return;
  if (!window.confirm('この試合を削除しますか？\n' +
      L.teamLabel(target, 'A') + ' 対 ' + L.teamLabel(target, 'B'))) return;
  db.archive.splice(idx, 1);
  saveDb();
  renderArchiveList();
  renderGameList();
}

/* ================= 選手登録 ================= */
function placeLabel(g, st, team, idx) {
  if (st.ejected[team][idx]) return '<span class="place-ejected">退場（U2回）</span>';
  if (g.teams[team].onCourt.indexOf(idx) >= 0) return '<span class="place-court">コート内</span>';
  return 'ベンチ';
}
function renderRoster() {
  var g = game();
  var st = state();
  byId('rosterEditors').innerHTML = ['A', 'B'].map(function (t) {
    var team = g.teams[t];
    var rows = team.players.map(function (p, i) {
      return '<tr><td>' + (i + 1) + '</td><td class="no-cell"><input type="text" inputmode="numeric" placeholder="No." ' +
        'data-roster="' + t + ':' + i + ':no" value="' + esc(p.no) + '" aria-label="背番号"></td>' +
        '<td><span class="input-row"><input type="text" placeholder="選手氏名" data-roster="' + t + ':' + i + ':name" value="' + esc(p.name) + '" aria-label="名前">' +
        '<button type="button" class="mic-btn" title="音声入力" aria-label="音声入力">🎤</button></span></td>' +
        '<td class="place-cell">' + placeLabel(g, st, t, i) + '</td></tr>';
    }).join('');
    return '<div class="team-editor team-editor-' + t.toLowerCase() + '">' +
      '<h3>チーム' + t + '</h3>' +
      '<div class="row">' +
      '<input class="tname" type="text" placeholder="チーム名" data-team="' + t + ':name" value="' + esc(team.name) + '">' +
      '<button type="button" class="mic-btn" title="音声入力" aria-label="音声入力">🎤</button>' +
      '<input class="tcolor" type="text" placeholder="ユニフォーム色（例：白）" data-team="' + t + ':color" value="' + esc(team.color) + '">' +
      '</div>' +
      '<table class="roster"><thead><tr><th style="width:8%">#</th><th style="width:16%">背番号</th><th>選手氏名</th><th style="width:18%">出場</th></tr></thead><tbody>' + rows + '</tbody></table>' +
      '</div>';
  }).join('');
}
function wireRoster() {
  byId('rosterEditors').addEventListener('input', function (e) {
    var el = e.target;
    if (el.dataset.roster) {
      var parts = el.dataset.roster.split(':');
      game().teams[parts[0]].players[Number(parts[1])][parts[2]] = el.value;
      saveDb();
    } else if (el.dataset.team) {
      var p2 = el.dataset.team.split(':');
      game().teams[p2[0]][p2[1]] = el.value;
      saveDb();
    }
  });
}

/* ================= 記録 ================= */
function playerPoints(st, team, idx) {
  var pts = 0;
  st.running.forEach(function (r) {
    if (r.team === team && r.player === idx) pts += r.points;
  });
  return pts;
}
function foulZoneText(n) {
  if (n >= 10) return '（相手FT2本＋ボール）';
  if (n === 9) return '（相手FT2本・次から＋ボール）';
  if (n >= 7) return '（相手FT2本）';
  if (n === 6) return '（次から相手FT2本）';
  return '';
}
function renderRecord() {
  var g = game();
  var st = state();
  var winnerText = '';
  if (st.winner) {
    var why = st.decidedBy === '21' ? '21点先取' :
      st.decidedBy === 'ot' ? '延長で先に2点' : '試合終了';
    winnerText = '<div class="board-winner">🏆 ' + esc(L.teamLabel(g, st.winner)) +
      ' の勝ち（' + why + '）</div>';
  }
  byId('scoreBoard').innerHTML =
    '<div class="board-row">' +
    '<div class="tname">' + esc(L.teamLabel(g, 'A')) + '</div>' +
    '<div class="score">' + st.score.A + '</div><div class="dash">−</div>' +
    '<div class="score b">' + st.score.B + '</div>' +
    '<div class="tname r">' + esc(L.teamLabel(g, 'B')) + '</div></div>' +
    '<div class="board-meta"><span>チームファウル <b>' + st.teamFouls.A + '</b>' +
    foulZoneText(st.teamFouls.A) + '</span>' +
    '<span>' + (g.period === 'ot' ? '延長（先に2点）' : '21点先取') + '</span>' +
    '<span>チームファウル <b>' + st.teamFouls.B + '</b>' +
    foulZoneText(st.teamFouls.B) + '</span></div>' + winnerText;
  byId('periodReg').classList.toggle('on', g.period === 'reg');
  byId('periodOt').classList.toggle('on', g.period === 'ot');

  var hint = byId('swapHint');
  if (ui.swapPending) {
    hint.style.display = '';
    hint.textContent = '交代：' + L.teamLabel(g, ui.swapPending.team) + ' ' +
      L.playerLabel(g, ui.swapPending.team, ui.swapPending.idx) +
      ' と交代するコート内の選手をタップしてください（もう一度ベンチの選手をタップで取消）。';
  } else {
    hint.style.display = 'none';
  }

  byId('recordPanels').innerHTML = ['A', 'B'].map(function (t) {
    var team = g.teams[t];
    var title = 'チーム' + t + '：' + L.teamLabel(g, t) +
      (team.color ? '（' + team.color + '）' : '');
    var order = team.players.map(function (_, i) { return i; }).sort(function (a, b) {
      var ca = team.onCourt.indexOf(a) >= 0 ? 0 : 1;
      var cb = team.onCourt.indexOf(b) >= 0 ? 0 : 1;
      return ca - cb || a - b;
    });
    var cards = order.map(function (i) {
      var p = team.players[i];
      var onCourt = team.onCourt.indexOf(i) >= 0;
      var ejected = st.ejected[t][i];
      var cls = 'player-card' + (onCourt ? ' court' : '') + (ejected ? ' ejected' : '') +
        (ui.selected && ui.selected.team === t && ui.selected.idx === i ? ' selected' : '') +
        (ui.swapPending && ui.swapPending.team === t && ui.swapPending.idx === i ? ' swap-pending' : '');
      var place = ejected ? (st.disqualified[t][i] ? '退場（失格）' : '退場（アンスポ2回）') : onCourt ? 'コート内' : 'ベンチ';
      var u = st.disqualified[t][i] ? '<span class="u-badge">D</span>' :
        st.unsports[t][i] ? '<span class="u-badge">U' + st.unsports[t][i] + '</span>' : '';
      var pts = playerPoints(st, t, i);
      return '<button type="button" class="' + cls + '" data-player="' + t + ':' + i + '">' +
        '<span class="pno">' + esc(p.no || '−') + '</span>' +
        '<span class="pname">' + esc(p.name || '（名前なし）') + '</span>' + u +
        '<span class="place">' + place + '</span>' +
        (pts ? '<span class="pts-badge">' + pts + '点</span>' : '') + '</button>';
    }).join('');
    var toUsed = st.timeoutUsed[t];
    return '<div class="team-panel panel-' + t.toLowerCase() + '">' +
      '<h3>' + esc(title) + '</h3>' +
      '<button type="button" class="btn-timeout" data-timeout="' + t + '"' +
      (toUsed ? ' disabled' : '') + '>' + (toUsed ? 'タイムアウト済み' : 'タイムアウト') + '</button>' +
      cards + '</div>';
  }).join('');

  renderDock(st);
  byId('btnUndo').disabled = !g.events.length;
  drawSheetPreview();
}

function renderDock(st) {
  var g = game();
  var last = g.events[g.events.length - 1];
  var lastHtml = '<div class="dock-last"><span class="last-text">直前の記録：' +
    (last ? esc(L.eventLabel(g, last)) : 'なし') + '</span>' +
    '<button type="button" class="btn-undo-last" id="btnUndoLast"' +
    (last ? '' : ' disabled') + '>取り消す</button></div>';
  var body;
  if (st.winner) {
    body = '<div class="dock-empty">勝敗が決まりました。間違えた記録は「取り消す」か「修正」タブで直せます。シートは「スコアシート」タブから保存できます。</div>';
  } else if (ui.selected) {
    var t = ui.selected.team;
    var idx = ui.selected.idx;
    body = '<div class="dock-selected"><span class="sel-team-' + t.toLowerCase() + '">' +
      esc(L.teamLabel(g, t)) + '</span> ' + esc(L.playerLabel(g, t, idx)) + '</div>' +
      '<div class="dock-actions">' +
      '<button type="button" class="act-score" data-record="score1">1点</button>' +
      '<button type="button" class="act-score" data-record="score2">2点</button>' +
      '<button type="button" class="act-ft" data-record="ft">フリースロー<br>1点</button>' +
      '<button type="button" class="act-foul" data-record="foulP">ファウル P<br>FTなし</button>' +
      '<button type="button" class="act-foul" data-record="foulP1">ファウル P1<br>FT1本</button>' +
      '<button type="button" class="act-foul" data-record="foulP2">ファウル P2<br>FT2本</button>' +
      '<button type="button" class="act-unsports" data-record="unsports">アンスポーツ<br>マンライク</button>' +
      '<button type="button" class="act-technical" data-record="technical">テクニカル</button>' +
      '<button type="button" class="act-disqualifying" data-record="disqualifying">失格（D）</button>' +
      '</div>';
  } else {
    body = '<div class="dock-empty">コート内の選手をタップすると、得点・ファウルのボタンが出ます。交代はベンチの選手をタップしてください（デッドボールでチェックボール／フリースローの前のみ。ショット成功後は交代できません）。</div>';
  }
  byId('recordDock').innerHTML = lastHtml + body;
  var undoBtn = byId('btnUndoLast');
  if (undoBtn) undoBtn.addEventListener('click', undoLast);
}

function addEvent(ev) {
  ev.id = 'e' + Date.now() + '-' + Math.floor(Math.random() * 100000);
  game().events.push(ev);
  saveDb();
  renderRecord();
}
function undoLast() {
  if (!game().events.length) return;
  var removed = game().events.pop();
  saveDb();
  renderRecord();
  if (ui.tab === 'fix') renderFix();
  toast('取り消しました：' + L.eventLabel(game(), removed));
}

function onPlayerTap(team, idx) {
  var g = game();
  var st = state();
  var onCourt = g.teams[team].onCourt.indexOf(idx) >= 0;
  if (st.ejected[team][idx]) {
    toast(L.playerLabel(g, team, idx) + ' は退場しています');
    return;
  }
  /* 交代待ち中：同じチームのコート内選手タップで入れ替え */
  if (ui.swapPending && ui.swapPending.team === team) {
    if (ui.swapPending.idx === idx) { ui.swapPending = null; renderRecord(); return; }
    if (onCourt) {
      var court = g.teams[team].onCourt;
      court[court.indexOf(idx)] = ui.swapPending.idx;
      ui.selected = { team: team, idx: ui.swapPending.idx };
      ui.swapPending = null;
      saveDb();
      renderRecord();
      toast('交代しました');
      return;
    }
  }
  if (onCourt) {
    ui.selected = { team: team, idx: idx };
    ui.swapPending = null;
    renderRecord();
    return;
  }
  /* ベンチ：コート内が3人未満（退場直後など）ならそのまま入る */
  if (g.teams[team].onCourt.length < L.ON_COURT) {
    g.teams[team].onCourt.push(idx);
    ui.selected = { team: team, idx: idx };
    ui.swapPending = null;
    saveDb();
    renderRecord();
    toast('コートに入りました');
    return;
  }
  ui.swapPending = { team: team, idx: idx };
  ui.selected = null;
  renderRecord();
}

function onRecordAction(action) {
  if (!ui.selected) return;
  var g = game();
  var st = state();
  if (!L.canRecord(g, st)) {
    toast('勝敗が決まっているため記録できません。修正タブで直してください');
    return;
  }
  var t = ui.selected.team;
  var idx = ui.selected.idx;
  if (g.teams[t].onCourt.indexOf(idx) < 0) {
    toast('コート内の選手だけ記録できます');
    return;
  }
  var base = { team: t, player: idx, period: g.period, points: 1, kind: 'field' };
  if (action === 'score1') addEvent(Object.assign({}, base, { type: 'score' }));
  else if (action === 'score2') addEvent(Object.assign({}, base, { type: 'score', points: 2 }));
  else if (action === 'ft') addEvent(Object.assign({}, base, { type: 'score', kind: 'ft' }));
  else if (['foulP', 'foulP1', 'foulP2', 'unsports', 'technical', 'disqualifying'].indexOf(action) >= 0) {
    if (action === 'disqualifying' &&
        !window.confirm(L.playerLabel(g, t, idx) + ' のディスクォリファイイングファウル（即退場）として記録しますか？')) return;
    var foulKind = action === 'foulP' ? 'P' : (action === 'foulP1' ? 'P1' : (action === 'foulP2' ? 'P2' : null));
    addEvent(Object.assign({}, base, {
      type: foulKind ? 'foul' : action, foulKind: foulKind
    }));
    var st2 = state();
    var penalty = L.foulPenaltyText(foulKind ? 'foul' : action, st2.teamFouls[t], st2.unsports[t][idx], foulKind);
    if (st2.ejected[t][idx]) {
      /* 退場した選手はコートから外す（交代で補充する） */
      var court = g.teams[t].onCourt;
      if (court.indexOf(idx) >= 0) court.splice(court.indexOf(idx), 1);
      if (ui.selected && ui.selected.team === t && ui.selected.idx === idx) ui.selected = null;
      saveDb();
      renderRecord();
      toast(L.playerLabel(g, t, idx) + ' は退場です。ベンチの選手をタップして交代してください' +
        (penalty ? '。' + penalty : ''));
    } else if (penalty) {
      toast('チームファウル' + st2.teamFouls[t] + '。' + penalty);
    }
  }
}

function wireRecord() {
  byId('recordPanels').addEventListener('click', function (e) {
    var toBtn = e.target.closest('button[data-timeout]');
    if (toBtn && !toBtn.disabled) {
      var t = toBtn.dataset.timeout;
      var st = state();
      if (!L.canRecord(game(), st)) { toast('勝敗が決まっているため記録できません'); return; }
      if (st.timeoutUsed[t]) { toast('タイムアウトは各チーム1回までです'); return; }
      if (!window.confirm(L.teamLabel(game(), t) + ' のタイムアウト（各チーム1回・30秒）を記録しますか？')) return;
      addEvent({ type: 'timeout', team: t, player: null, points: 1, kind: 'field', period: game().period });
      toast(L.teamLabel(game(), t) + ' タイムアウト');
      return;
    }
    var pBtn = e.target.closest('button[data-player]');
    if (pBtn) {
      var parts = pBtn.dataset.player.split(':');
      onPlayerTap(parts[0], Number(parts[1]));
    }
  });
  byId('recordDock').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-record]');
    if (b) onRecordAction(b.dataset.record);
  });
  byId('periodReg').addEventListener('click', function () { setPeriod('reg'); });
  byId('periodOt').addEventListener('click', function () { setPeriod('ot'); });
  byId('btnTimeUp').addEventListener('click', onTimeUp);
  byId('btnUndo').addEventListener('click', undoLast);
}
function setPeriod(period) {
  var g = game();
  if (g.period === period) return;
  var st = state();
  if (period === 'ot' && st.score.A !== st.score.B && !st.winner) {
    if (!window.confirm('同点ではありません（' + st.score.A + ' - ' + st.score.B + '）。\n延長に切り替えますか？')) return;
  }
  g.period = period;
  saveDb();
  renderRecord();
}

/* 時間切れの案内（タイマー表示はなし。記録者が時間切れを伝える操作）。
   通常で同点なら延長へ、点差があれば試合終了の確定へ案内する。
   どちらも確認を挟み、間違えたら「通常」ボタン／試合終了チェックで戻れる */
function onTimeUp() {
  var g = game();
  var st = state();
  if (st.winner) {
    toast('勝敗が決まっています');
    return;
  }
  if (g.period === 'ot') {
    toast('延長中です。先に2点を取ったチームの勝ちです');
    return;
  }
  if (st.score.A === st.score.B) {
    if (!window.confirm('時間切れで同点です（' + st.score.A + ' - ' + st.score.B + '）。\n' +
        '延長に切り替えますか？（先に2点を取ったチームの勝ち）')) return;
    g.period = 'ot';
    saveDb();
    renderRecord();
    toast('延長に切り替えました。間違えたら「通常」で戻れます');
    return;
  }
  var leader = st.score.A > st.score.B ? 'A' : 'B';
  if (!window.confirm('時間切れです（' + st.score.A + ' - ' + st.score.B + '）。\n' +
      L.teamLabel(g, leader) + ' の勝ちとして試合終了を確定しますか？')) return;
  setFinished(true);
  toast('試合終了を確定しました。間違えたら試合情報の「試合終了」チェックを外してください');
}

/* ================= 修正 ================= */
var EVENT_TYPE_OPTIONS = [
  ['score1', '1点'], ['score2', '2点'], ['ft', 'フリースロー1点'],
  ['foulP', 'ファウル P（FTなし）'], ['foulP1', 'ファウル P1（FT1本）'],
  ['foulP2', 'ファウル P2（FT2本）'], ['unsports', 'アンスポーツマンライク'],
  ['technical', 'テクニカルファウル'], ['disqualifying', 'ディスクォリファイイング（退場）'],
  ['timeout', 'タイムアウト']
];
function eventTypeKey(e) {
  if (e.type === 'score') return e.kind === 'ft' ? 'ft' : (e.points === 2 ? 'score2' : 'score1');
  if (e.type === 'foul') return 'foul' + (e.foulKind || 'P');
  return e.type;
}
function applyEventType(e, key) {
  if (key === 'score1') { e.type = 'score'; e.points = 1; e.kind = 'field';  e.foulKind = null; }
  else if (key === 'score2') { e.type = 'score'; e.points = 2; e.kind = 'field';  e.foulKind = null; }
  else if (key === 'ft') { e.type = 'score'; e.points = 1; e.kind = 'ft';  e.foulKind = null; }
  else if (key === 'timeout') { e.type = 'timeout'; e.player = null; e.foulKind = null; }
  else if (key === 'foulP' || key === 'foulP1' || key === 'foulP2') {
    e.type = 'foul'; e.foulKind = key.slice(4);
  }
  else { e.type = key; e.foulKind = null; }
}
function renderFix() {
  var g = game();
  var el = byId('fixList');
  if (!g.events.length) {
    el.innerHTML = '<p class="empty-note">記録はまだありません。「記録」タブで入力してください。</p>';
    return;
  }
  var runningScore = { A: 0, B: 0 };
  var html = g.events.map(function (e, i) {
    if (e.type === 'score') runningScore[e.team] += e.points;
    var scoreText = runningScore.A + ' - ' + runningScore.B;
    var row = '<button type="button" class="fix-row fix-' + e.team.toLowerCase() + ' ' +
      (ui.editingEventId === e.id ? ' editing' : '') + '" data-fix-row="' + e.id + '">' +
      '<span class="fix-no">' + (i + 1) + '</span>' +
      '<span class="fix-label">' + esc(L.eventLabel(g, e)) + '</span>' +
      '<span class="fix-score">' + scoreText + '</span></button>';
    if (ui.editingEventId === e.id) row += fixEditorHtml(g, e);
    return row;
  }).join('');
  el.innerHTML = html;
}
function fixEditorHtml(g, e) {
  var typeOpts = EVENT_TYPE_OPTIONS.map(function (o) {
    return '<option value="' + o[0] + '"' + (eventTypeKey(e) === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
  }).join('');
  var playerOpts = '';
  ['A', 'B'].forEach(function (t) {
    g.teams[t].players.forEach(function (p, i) {
      var val = t + ':' + i;
      playerOpts += '<option value="' + val + '"' +
        (e.team === t && e.player === i ? ' selected' : '') + '>' +
        esc(L.teamLabel(g, t) + ' ' + L.playerLabel(g, t, i)) + '</option>';
    });
  });
  return '<div class="fix-editor" data-fix-editor="' + e.id + '">' +
    '<div class="form-grid">' +
    '<label>種別<select data-fix-field="type">' + typeOpts + '</select></label>' +
    '<label>選手<select data-fix-field="player">' + playerOpts + '</select></label>' +
    '<label>時間<select data-fix-field="period">' +
    '<option value="reg"' + (e.period === 'reg' ? ' selected' : '') + '>通常</option>' +
    '<option value="ot"' + (e.period === 'ot' ? ' selected' : '') + '>延長</option>' +
    '</select></label></div>' +
    '<button type="button" class="btn-primary btn-small" data-fix-save="' + e.id + '">この内容で修正</button> ' +
    '<button type="button" class="btn-line btn-small btn-danger-line" data-fix-delete="' + e.id + '">この記録を削除</button> ' +
    '<button type="button" class="btn-line btn-small" data-fix-cancel="1">閉じる</button>' +
    '</div>';
}
function wireFix() {
  byId('fixList').addEventListener('click', function (e) {
    var row = e.target.closest('button[data-fix-row]');
    if (row) {
      ui.editingEventId = ui.editingEventId === row.dataset.fixRow ? null : row.dataset.fixRow;
      renderFix();
      return;
    }
    var save = e.target.closest('button[data-fix-save]');
    if (save) {
      var editor = save.closest('[data-fix-editor]');
      var ev = game().events.filter(function (x) { return x.id === save.dataset.fixSave; })[0];
      if (!ev || !editor) return;
      var typeKey = editor.querySelector('[data-fix-field="type"]').value;
      var playerVal = editor.querySelector('[data-fix-field="player"]').value.split(':');
      ev.period = editor.querySelector('[data-fix-field="period"]').value;
      applyEventType(ev, typeKey);
      if (ev.type !== 'timeout') {
        ev.team = playerVal[0];
        ev.player = Number(playerVal[1]);
      } else {
        ev.team = playerVal[0];
      }
      ui.editingEventId = null;
      saveDb();
      renderFix();
      renderRecord();
      toast('修正しました');
      return;
    }
    var del = e.target.closest('button[data-fix-delete]');
    if (del) {
      if (!window.confirm('この記録を削除しますか？')) return;
      game().events = game().events.filter(function (x) { return x.id !== del.dataset.fixDelete; });
      ui.editingEventId = null;
      saveDb();
      renderFix();
      renderRecord();
      toast('削除しました');
      return;
    }
    if (e.target.closest('button[data-fix-cancel]')) {
      ui.editingEventId = null;
      renderFix();
    }
  });
}

/* ================= スコアシート描画 =================
 * 様式は ~/workspace/3x3-scoresheet/scoresheet.html の mm 座標そのまま。
 * canvas は 2100x2970（10px = 1mm）。記入は青ペン色で重ねる。 */
var SHEET = {
  W: 210, H: 297,
  headerBox: { x: 4.8, y: 19, w: 202.3, h: 27 },
  leftBox: { x: 4.8, y: 48, w: 99.7, h: 239 },
  rightBox: { x: 107.4, y: 48, w: 99.7, h: 239 }
};
var PEN = '#123a8f';
var sheetMarks = []; // テスト・確認用に記入位置（mm）を残す

function drawSheet() {
  var canvas = byId('sheetCanvas');
  if (!canvas) return;
  drawSheetInto(canvas);
}
function drawSheetPreview() {
  var preview = byId('sheetPreview');
  if (!preview || window.innerWidth < 820) return;
  /* タブレット並列表示用。全面再描画はせず、シートcanvasから複写する */
  var canvas = byId('sheetCanvas');
  drawSheetInto(canvas);
  var ctx = preview.getContext('2d');
  ctx.drawImage(canvas, 0, 0, preview.width, preview.height);
}

function drawSheetInto(canvas) {
  var g = game();
  var st = state();
  sheetMarks = [];
  var ctx = canvas.getContext('2d');
  var S = canvas.width / SHEET.W; // px per mm
  ctx.setTransform(S, 0, 0, S, 0, 0);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, SHEET.W, SHEET.H);
  ctx.fillStyle = '#000';
  ctx.strokeStyle = '#000';
  ctx.textBaseline = 'alphabetic';

  function line(x1, y1, x2, y2, w) {
    ctx.lineWidth = w || 0.25;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  }
  function rect(x, y, w, h, lw) {
    ctx.lineWidth = lw || 0.25;
    ctx.strokeRect(x, y, w, h);
  }
  function text(str, x, y, size, bold, align, font) {
    ctx.font = (bold ? '700 ' : '') + size + 'px ' + (font || '"Liberation Serif","Times New Roman",serif');
    ctx.textAlign = align || 'left';
    ctx.fillText(str, x, y);
  }
  function textFit(str, x, y, size, bold, align, maxW) {
    var s = size;
    ctx.font = (bold ? '700 ' : '') + s + 'px "Liberation Serif","Times New Roman",serif';
    while (ctx.measureText(str).width > maxW && s > 1.6) {
      s -= 0.1;
      ctx.font = (bold ? '700 ' : '') + s + 'px "Liberation Serif","Times New Roman",serif';
    }
    ctx.textAlign = align || 'left';
    ctx.fillText(str, x, y);
  }
  function penText(str, x, y, size, align, maxW) {
    if (!str) return;
    ctx.save();
    ctx.fillStyle = PEN;
    var s = size;
    ctx.font = '700 ' + s + 'px "Hiragino Kaku Gothic ProN","Noto Sans JP",sans-serif';
    if (maxW) {
      while (ctx.measureText(str).width > maxW && s > 3.0) {
        s -= 0.2;
        ctx.font = '700 ' + s + 'px "Hiragino Kaku Gothic ProN","Noto Sans JP",sans-serif';
      }
    }
    ctx.textAlign = align || 'left';
    var tw = ctx.measureText(str).width;
    if (maxW && tw > maxW) {
      /* 高さは保ったまま横だけ詰める（日付などが小さくなりすぎない） */
      var ax = align === 'center' ? x : (align === 'right' ? x - maxW : x);
      ctx.translate(ax, 0);
      ctx.scale(maxW / tw, 1);
      ctx.fillText(str, align === 'center' ? maxW / 2 : (align === 'right' ? maxW : 0), y);
    } else {
      ctx.fillText(str, x, y);
    }
    ctx.restore();
  }
  /* 締めの二重線（未使用欄）。x,yは欄の左上、w,hは欄の大きさ */
  function penDoubleLine(x, y, w, h) {
    ctx.save();
    ctx.strokeStyle = PEN;
    line(x + 0.5, y + h / 2 - 0.7, x + w - 0.5, y + h / 2 - 0.7, 0.45);
    line(x + 0.5, y + h / 2 + 0.7, x + w - 0.5, y + h / 2 + 0.7, 0.45);
    ctx.restore();
  }
  function penX(x, y, w, h) {
    ctx.save();
    ctx.strokeStyle = PEN;
    line(x + 1, y + 1, x + w - 1, y + h - 1, 0.45);
    line(x + 1, y + h - 1, x + w - 1, y + 1, 0.45);
    ctx.restore();
  }

  /* タイトルと Team A/B */
  text('3X3 SCORESHEET', 105, 10.6, 4.9, true, 'center');
  text('Team A', 5.0, 17.6, 3.5, true);
  line(20.3, 18.1, 100.3, 18.1);
  penText(g.teams.A.name, 21.3, 17.3, 4.2, 'left', 77);
  text('Team B', 106.0, 17.6, 3.5, true);
  line(126.2, 18.1, 206.1, 18.1);
  penText(g.teams.B.name, 127.2, 17.3, 4.2, 'left', 77);

  /* ヘッダーボックス */
  var hb = SHEET.headerBox;
  rect(hb.x, hb.y, hb.w, hb.h, 0.5);
  /* 公式オリジナルの並び：左 Competition/Category/Game No.（長い記入線）、
     中央 Date/Time/Court、右 Referees #1/#2・Supervisor */
  var fields = [
    ['Competition', 7.1, 27.8, 96.5, 0, g.info.tournament],
    ['Date', 102.5, 113.5, 132.5, 0, g.info.date],
    ['Referees', 139.5, null, null, 0, ''],
    ['#1', 155.5, 162.5, 204.9, 0, g.info.referee1],
    ['Category', 7.1, 27.8, 96.5, 1, g.info.category],
    ['Time', 102.5, 113.5, 132.5, 1, g.info.time],
    ['#2', 155.5, 162.5, 204.9, 1, g.info.referee2],
    ['Game No.', 7.1, 27.8, 96.5, 2, g.info.gameNo],
    ['Court', 102.5, 113.5, 132.5, 2, g.info.court],
    ['Supervisor', 139.5, 162.5, 204.9, 2, g.info.supervisor]
  ];
  fields.forEach(function (f) {
    var y = hb.y + 2.6 + f[4] * 8;
    textFit(f[0], f[1], y + 3.4, 3.5, true, 'left', (f[2] ? f[2] - f[1] - 0.6 : 17));
    if (f[2]) {
      line(f[2], y + 3.7, f[3], y + 3.7);
      penText(f[5], f[2] + 0.8, y + 3.0, 3.8, 'left', f[3] - f[2] - 1.6);
    }
  });

  /* 左ボックス：Team A / Team B / 審判・TO */
  var lb = SHEET.leftBox;
  rect(lb.x, lb.y, lb.w, lb.h, 0.5);
  line(lb.x, lb.y + 96, lb.x + lb.w, lb.y + 96, 0.5);
  line(lb.x, lb.y + 192, lb.x + lb.w, lb.y + 192, 0.5);

  function teamSection(teamKey, top) {
    var ox = lb.x, oy = lb.y + top;
    var team = g.teams[teamKey];
    text('Team ' + teamKey, ox + 2.3, oy + 6.2, 3.9, true);
    line(ox + 19.1, oy + 6.9, ox + 97.3, oy + 6.9);
    penText(team.name, ox + 20.1, oy + 6.1, 4.2, 'left', 76);
    text('Time out', ox + 8.5, oy + 12.7, 3.3);
    rect(ox + 11.1, oy + 13.5, 8, 5.6);
    var closing = g.finished || !!st.winner;
    if (closing && !st.timeoutUsed[teamKey]) {
      /* 締め：未使用のタイムアウト欄に二重線（公式記入法） */
      penDoubleLine(ox + 11.1, oy + 13.5, 8, 5.6);
      sheetMarks.push({ kind: 'timeoutClose', team: teamKey, x: ox + 15.1, y: oy + 16.3 });
    }
    if (st.timeoutUsed[teamKey]) {
      penX(ox + 11.1, oy + 13.5, 8, 5.6);
      sheetMarks.push({ kind: 'timeout', team: teamKey, x: ox + 15.1, y: oy + 16.3 });
    }
    text('Team fouls', ox + 52, oy + 12.7, 3.3);
    var foulBoxes = [];
    var i;
    for (i = 0; i < 6; i++) foulBoxes.push({ n: i + 1, x: ox + 36.7 + i * 8.76, y: oy + 13.5 });
    for (i = 0; i < 3; i++) foulBoxes.push({ n: 7 + i, x: ox + 49.84 + i * 8.76, y: oy + 20.6 });
    foulBoxes.push({ n: '10+', x: ox + 58.6, y: oy + 27.8 });
    /* 公式記入法：通常・TはX、U・Dは1枠空けて丸付きX（foulMarksに記録済み） */
    var marks = st.foulMarks[teamKey];
    foulBoxes.forEach(function (b) {
      rect(b.x, b.y, 8, 5.6);
      text(String(b.n), b.x + 4, b.y + 4.2, 3.3, false, 'center');
      var mark = null;
      marks.forEach(function (m) { if (m.box === b.n) mark = m; });
      if (mark) {
        penX(b.x, b.y, 8, 5.6);
        if (mark.circled) {
          ctx.save();
          ctx.strokeStyle = PEN; ctx.lineWidth = 0.45;
          ctx.beginPath();
          ctx.ellipse(b.x + 4, b.y + 2.8, 4.6, 3.3, 0, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
        sheetMarks.push({ kind: 'teamFoul', team: teamKey, box: b.n, circled: !!mark.circled, x: b.x + 4, y: b.y + 2.8 });
      } else if (closing) {
        /* 締め：未使用のチームファウル欄に二重線（公式記入法） */
        penDoubleLine(b.x, b.y, 8, 5.6);
        sheetMarks.push({ kind: 'teamFoulClose', team: teamKey, box: b.n, x: b.x + 4, y: b.y + 2.8 });
      }
    });
    /* 選手表 */
    var tx = ox + 2.3, ty = oy + 39.5, tw = 95;
    var colNo = 60.4, colUns = 68.1; // 左端からの累積
    rect(tx, ty, tw, 9 + 8.6 * 5);
    line(tx, ty + 9, tx + tw, ty + 9);
    line(tx + colNo, ty, tx + colNo, ty + 9 + 8.6 * 5);
    line(tx + colUns, ty, tx + colUns, ty + 9 + 8.6 * 5);
    line(tx + colUns + 13.45, ty + 4.5, tx + colUns + 13.45, ty + 9 + 8.6 * 5);
    line(tx + colUns, ty + 4.5, tx + tw, ty + 4.5);
    for (i = 1; i < 5; i++) line(tx, ty + 9 + 8.6 * i, tx + tw, ty + 9 + 8.6 * i);
    textFit('Players', tx + 1.2, ty + 6.2, 3.3, true, 'left', colNo - 2.4);
    text('No.', tx + colNo + 3.85, ty + 6.2, 3.3, true, 'center');
    textFit('Unsportsmanlike', tx + colUns + 13.45, ty + 3.6, 3.1, true, 'center', 25.9);
    text('1', tx + colUns + 6.7, ty + 8.1, 3.5, true, 'center');
    text('2', tx + colUns + 20.2, ty + 8.1, 3.5, true, 'center');
    team.players.forEach(function (p, idx) {
      var ry = ty + 9 + 8.6 * idx;
      penText(p.name, tx + 1.5, ry + 6.0, 4.0, 'left', colNo - 3);
      penText(p.no, tx + colNo + 3.85, ry + 6.0, 4.0, 'center', 7);
      var u = st.unsports[teamKey][idx];
      for (var k = 0; k < Math.min(u, 2); k++) {
        var ux = tx + colUns + 6.7 + k * 13.45;
        penText('U', ux, ry + 6.2, 4.4, 'center');
        sheetMarks.push({ kind: 'unsports', team: teamKey, player: idx, nth: k + 1, x: ux, y: ry + 4.3 });
      }
      if (closing && u === 1 && !st.disqualified[teamKey][idx]) {
        /* 締め：アンスポーツマンライク使用枠と未使用枠の間に線 */
        ctx.save(); ctx.strokeStyle = PEN;
        line(tx + colUns + 13.45, ry + 0.6, tx + colUns + 13.45, ry + 8.0, 0.45);
        ctx.restore();
        sheetMarks.push({ kind: 'unsportsClose', team: teamKey, player: idx, x: tx + colUns + 13.45, y: ry + 4.3 });
      }
      if (st.disqualified[teamKey][idx]) {
        var dx = tx + colUns + 6.7 + Math.min(u, 1) * 13.45;
        penText('D', dx, ry + 6.2, 4.4, 'center');
        sheetMarks.push({ kind: 'disqualifying', team: teamKey, player: idx, x: dx, y: ry + 4.3 });
      }
    });
    /* 未登録の選手行の締め（既存スコアシート一般用と同じ形・試合前から）:
       最後の登録選手の次の行は名前〜背番号を横線で消し、空行が複数あれば
       アンスポーツマンライク欄に達してから斜線を最下行まで引いて、
       後から選手を追記できないようにする。登録の合間の空行も横線で消す。
       登録選手が1人もいないときは引かない（空欄シートとして使える） */
    var nReg = 0;
    team.players.forEach(function (p, idx) {
      if ((p.name || '').trim() !== '' || (p.no || '').trim() !== '') nReg = idx + 1;
    });
    if (nReg > 0) {
      ctx.save();
      ctx.strokeStyle = '#000';
      team.players.forEach(function (p, idx) {
        if (idx >= nReg) return;
        if ((p.name || '').trim() !== '' || (p.no || '').trim() !== '') return;
        var cyGap = ty + 9 + 8.6 * idx + 4.3;
        line(tx, cyGap, tx + colUns, cyGap, 0.45);
        sheetMarks.push({ kind: 'rosterClose', team: teamKey, row: idx, diagonal: false, x: tx, y: cyGap });
      });
      if (nReg < team.players.length) {
        var cyClose = ty + 9 + 8.6 * nReg + 4.3;
        line(tx, cyClose, tx + colUns, cyClose, 0.45);
        var diagonal = nReg + 1 < team.players.length;
        if (diagonal) {
          line(tx + colUns, cyClose, tx + tw, ty + 9 + 8.6 * team.players.length - 0.5, 0.45);
        }
        sheetMarks.push({ kind: 'rosterClose', team: teamKey, row: nReg, diagonal: diagonal, x: tx, y: cyClose });
      }
      ctx.restore();
    }
  }
  teamSection('A', 0);
  teamSection('B', 96);

  var officials = [
    ['Scorer', g.info.scorer], ['Timer', g.info.timer], ['Shot Clock', g.info.shotClock]
  ];
  officials.forEach(function (o, i) {
    var y = lb.y + 198 + i * 10.5;
    text(o[0], lb.x + 2.3, y + 3.6, 3.5, true);
    if (i === 2) text('Operator', lb.x + 2.3, y + 7.4, 3.5, true);
    line(lb.x + 29.1, lb.y + 203 + i * 10.5, lb.x + 97.3, lb.y + 203 + i * 10.5);
    penText(o[1], lb.x + 30.1, lb.y + 202.2 + i * 10.5, 3.9, 'left', 66);
  });

  /* 右ボックス：ランニングスコア */
  var rb = SHEET.rightBox;
  rect(rb.x, rb.y, rb.w, rb.h, 0.5);
  text('Running score', rb.x + rb.w / 2, rb.y + 7.6, 3.9, true, 'center');
  var runCols = [11, 11.4, 11.3, 11.8];
  function runGrid(left, start) {
    var x = rb.x + left, y = rb.y + 10;
    rect(x, y, 45.5, 7 + 8.2 * 12);
    line(x, y + 7, x + 45.5, y + 7);
    var cx = x;
    runCols.slice(0, 3).forEach(function (w, ci) {
      cx += w;
      /* 見出し行は A/B の2列結合。内側の縦線は見出しの下から引く */
      line(cx, ci === 1 ? y : y + 7, cx, y + 7 + 8.2 * 12);
    });
    for (var i = 1; i < 12; i++) line(x, y + 7 + 8.2 * i, x + 45.5, y + 7 + 8.2 * i);
    text('A', x + 11.2, y + 5.2, 3.5, true, 'center');
    text('B', x + 33.9, y + 5.2, 3.5, true, 'center');
    for (var r = 0; r < 12; r++) {
      var n = start + r;
      if (n > 23) continue;
      var cy = y + 7 + 8.2 * r + 5.9;
      text(String(n), x + 16.7, cy, 3.7, false, 'center');
      text(String(n), x + 28.05, cy, 3.7, false, 'center');
    }
    return { x: x, y: y };
  }
  var grid1 = runGrid(2.4, 1);
  var grid2 = runGrid(51.8, 13);
  function runningCell(team, total) {
    var grid = total <= 12 ? grid1 : grid2;
    var row = total <= 12 ? total - 1 : total - 13;
    if (row < 0 || row > 11) return null;
    var cy = grid.y + 7 + 8.2 * row + 4.1;
    if (team === 'A') {
      return { numX: grid.x + 16.7, playerX: grid.x + 5.5, y: cy, cellX: grid.x + 11, cellW: 11.4, rowY: grid.y + 7 + 8.2 * row };
    }
    return { numX: grid.x + 28.05, playerX: grid.x + 39.6, y: cy, cellX: grid.x + 22.4, cellW: 11.3, rowY: grid.y + 7 + 8.2 * row };
  }
  st.running.forEach(function (r) {
    r.crossed.forEach(function (total) {
      var cell = runningCell(r.team, total);
      if (!cell) return;
      ctx.save();
      ctx.strokeStyle = PEN;
      ctx.fillStyle = PEN;
      if (r.kind === 'ft') {
        /* フリースロー：数字の上に黒丸（公式記入法） */
        ctx.beginPath();
        ctx.arc(cell.numX, cell.y, 1.5, 0, Math.PI * 2);
        ctx.fill();
      } else if (r.points === 2) {
        /* 2点：数字を丸で囲む */
        ctx.lineWidth = 0.45;
        ctx.beginPath();
        ctx.ellipse(cell.numX, cell.y, 4.4, 3.4, 0, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        /* 1点：斜線 */
        line(cell.cellX + 1, cell.rowY + 7.2, cell.cellX + cell.cellW - 1, cell.rowY + 1, 0.45);
      }
      ctx.restore();
      sheetMarks.push({
        kind: 'running', team: r.team, total: total,
        style: r.kind === 'ft' ? 'ft' : (r.points === 2 ? 'circle' : 'slash'),
        x: cell.numX, y: cell.y
      });
    });
    var lastCell = runningCell(r.team, r.total);
    if (lastCell && r.player !== null && r.player !== undefined) {
      var no = g.teams[r.team].players[r.player].no;
      penText(no || String(r.player + 1), lastCell.playerX, lastCell.y + 1.8, 4.0, 'center', 10);
      sheetMarks.push({
        kind: 'runningPlayer', team: r.team, total: r.total,
        player: r.player, x: lastCell.playerX, y: lastCell.y
      });
    }
  });

  /* 最終スコア・勝者・署名欄 */
  function scoreLine(label, top, aVal, bVal) {
    text(label, rb.x + 2.5, rb.y + top + 3.6, 3.5);
    text('A', rb.x + 57.4, rb.y + top + 3.6, 3.5, true);
    line(rb.x + 62.6, rb.y + top + 3.6, rb.x + 76.3, rb.y + top + 3.6);
    text('B', rb.x + 78.6, rb.y + top + 3.6, 3.5, true);
    line(rb.x + 83.6, rb.y + top + 3.6, rb.x + 97.3, rb.y + top + 3.6);
    if (aVal !== null) penText(String(aVal), rb.x + 69.4, rb.y + top + 2.9, 4.4, 'center');
    if (bVal !== null) penText(String(bVal), rb.x + 90.4, rb.y + top + 2.9, 4.4, 'center');
  }
  var hasOt = st.otScore.A + st.otScore.B > 0 || g.period === 'ot';
  var showFinal = g.finished || !!st.winner;
  scoreLine('Score  (after regular time)', 119,
    showFinal ? st.regScore.A : null, showFinal ? st.regScore.B : null);
  scoreLine('Score  (after overtime)', 124.5,
    hasOt && showFinal ? st.score.A : null, hasOt && showFinal ? st.score.B : null);
  if (showFinal) {
    sheetMarks.push({ kind: 'regScore', a: st.regScore.A, b: st.regScore.B, x: rb.x + 69.4, y: rb.y + 122.5 });
    if (hasOt) sheetMarks.push({ kind: 'otScore', a: st.score.A, b: st.score.B, x: rb.x + 69.4, y: rb.y + 128 });
  }
  line(rb.x, rb.y + 130, rb.x + rb.w, rb.y + 130, 0.5);
  text("Referee's Signature", rb.x + 2.5, rb.y + 137.2, 3.5, true);
  line(rb.x + 2.5, rb.y + 143.5, rb.x + 97.3, rb.y + 143.5);
  line(rb.x, rb.y + 146.5, rb.x + rb.w, rb.y + 146.5, 0.5);
  text("Sports Supervisor's Signature", rb.x + 2.5, rb.y + 153.7, 3.5, true);
  line(rb.x + 2.5, rb.y + 160, rb.x + 97.3, rb.y + 160);
  line(rb.x, rb.y + 163, rb.x + rb.w, rb.y + 163, 0.5);
  text('Game protest requested:', rb.x + 2.5, rb.y + 171.1, 3.5);
  rect(rb.x + 72, rb.y + 166, 8.3, 5.9);
  if (g.info.protest) {
    penX(rb.x + 72, rb.y + 166, 8.3, 5.9);
    sheetMarks.push({ kind: 'protest', x: rb.x + 76.1, y: rb.y + 168.9 });
  }
  text('Yes', rb.x + 84, rb.y + 171.1, 3.5);
  text("Team's Name:", rb.x + 2.5, rb.y + 183.6, 3.5);
  line(rb.x + 27.2, rb.y + 183.5, rb.x + 97.3, rb.y + 183.5);
  penText(g.info.protestTeam, rb.x + 28.2, rb.y + 182.8, 3.9, 'left', 68);
  line(rb.x + 2.5, rb.y + 228.5, rb.x + 97.3, rb.y + 228.5);
  text("(Player's signature)", rb.x + rb.w / 2, rb.y + 234.5, 3.5, false, 'center');

  window.__lastSheetMarks = sheetMarks;
}

/* ================= 保存・共有（既存スコアシートと同じブリッジ方式） ================= */
var pendingSaveDone = null;
window.onSaveResult = function (ok, reason) {
  window.__lastSaveResult = { ok: !!ok, reason: reason || '' };
  var done = pendingSaveDone;
  pendingSaveDone = null;
  if (done) done();
};
function blobToBase64(blob, cb) {
  if (!blob || !blob.size) { cb(null, '保存するデータが空でした'); return; }
  var reader = new FileReader();
  reader.onload = function () {
    var str = String(reader.result || '');
    var i = str.indexOf(',');
    var b64 = i >= 0 ? str.slice(i + 1) : '';
    if (b64) cb(b64); else cb(null, '保存するデータの読み取りに失敗しました');
  };
  reader.onerror = function () { cb(null, '保存するデータの読み取りに失敗しました'); };
  try { reader.readAsDataURL(blob); }
  catch (e) { cb(null, '保存するデータの読み取りに失敗しました'); }
}
function saveBlobAsFile(blob, fileName, mimeType, onError, onDone) {
  var hasDone = !!onDone;
  onDone = onDone || function () {};
  function fail(reason) {
    if (pendingSaveDone === onDone) pendingSaveDone = null;
    if (onError) onError(reason);
    onDone();
  }
  if (!blob || !blob.size) { fail('保存するデータが空でした'); return; }
  if (bridgeHas(window.AndroidSave, 'saveFile')) {
    if (hasDone) pendingSaveDone = onDone;
    blobToBase64(blob, function (b64, reason) {
      if (!b64) { fail(reason || '保存するデータの読み取りに失敗しました'); return; }
      try { window.AndroidSave.saveFile(b64, fileName, mimeType); }
      catch (e) { fail('保存の画面を開けませんでした'); }
    });
    return;
  }
  try {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    if (a.parentNode) a.parentNode.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    onDone();
  } catch (e) {
    fail('ダウンロードを開始できませんでした');
  }
}
function shareBlobAsFile(blob, fileName, mimeType, onDone) {
  onDone = onDone || function () {};
  if (!blob || !blob.size) { alert('共有の準備に失敗しました（共有するデータが空でした）。'); onDone(); return; }
  if (bridgeHas(window.AndroidShare, 'shareFile')) {
    blobToBase64(blob, function (b64, reason) {
      if (!b64) {
        alert('共有の準備に失敗しました（' + (reason || '理由不明') + '）。');
        onDone();
        return;
      }
      try { window.AndroidShare.shareFile(b64, fileName, mimeType); }
      catch (e) { alert('共有の画面を開けませんでした。'); }
      onDone();
    });
    return;
  }
  if (navigator.share && typeof File === 'function') {
    var f = new File([blob], fileName, { type: mimeType });
    if (navigator.canShare && navigator.canShare({ files: [f] })) {
      navigator.share({ files: [f] }).then(onDone, onDone);
      return;
    }
  }
  alert('この環境では共有できません。保存してから送ってください。');
  onDone();
}
function sanitizeFileName(name) {
  return String(name).replace(/[\\\/:*?"<>|]/g, '').replace(/[\u0000-\u001f]/g, '').trim();
}
function sheetFileName(ext) {
  var now = new Date();
  var g = game();
  var date = (g.info.date || '').replace(/\//g, '-') ||
    (now.getFullYear() + '-' + pad2(now.getMonth() + 1) + '-' + pad2(now.getDate()));
  function part(v, maxLen) {
    var t = sanitizeFileName(String(v || '')).replace(/\s+/g, '');
    return t.length > maxLen ? t.slice(0, maxLen) : t;
  }
  var vs = (g.teams.A.name || g.teams.B.name)
    ? ((part(g.teams.A.name, 20) || 'チームA') + '対' + (part(g.teams.B.name, 20) || 'チームB')) : '';
  var time = pad2(now.getHours()) + pad2(now.getMinutes()) + pad2(now.getSeconds());
  var parts = [date, part(g.info.tournament, 30), vs, '3x3スコアシート', time]
    .filter(function (x) { return !!x; });
  return sanitizeFileName(parts.join('_')) + '.' + ext;
}
function canvasBlob(canvas, type, quality, cb, onFail) {
  function fromDataUrl() {
    try {
      var url = canvas.toDataURL(type, quality);
      var b64 = url.slice(url.indexOf(',') + 1);
      var bin = atob(b64);
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      if (!bytes.length) throw new Error('empty');
      cb(new Blob([bytes], { type: type }));
    } catch (e) { onFail(); }
  }
  if (typeof canvas.toBlob === 'function') {
    try {
      canvas.toBlob(function (blob) {
        if (blob && blob.size) cb(blob); else fromDataUrl();
      }, type, quality);
    } catch (e) { fromDataUrl(); }
  } else {
    fromDataUrl();
  }
}
function withSheetPngBlob(cb, onFail) {
  drawSheet();
  var canvas = byId('sheetCanvas');
  canvasBlob(canvas, 'image/png', undefined, cb, function () {
    alert('画像の作成に失敗しました（シート画像を取り出せませんでした）。');
    onFail();
  });
}
/* JPEGバイト列からA4 1ページのPDFを組み立てる（外部ライブラリなし・既存方式） */
function buildSheetPdf(jpegBytes, imgW, imgH) {
  var PAGE_W = 595.28, PAGE_H = 841.89;
  var enc = new TextEncoder();
  var parts = [], offsets = [], pos = 0;
  function pushStr(s) { var b = enc.encode(s); parts.push(b); pos += b.length; }
  function pushBytes(b) { parts.push(b); pos += b.length; }
  function beginObj(n) { offsets[n] = pos; pushStr(n + ' 0 obj\n'); }
  pushStr('%PDF-1.4\n');
  beginObj(1);
  pushStr('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  beginObj(2);
  pushStr('<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');
  beginObj(3);
  pushStr('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + PAGE_W + ' ' + PAGE_H + '] ' +
    '/Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>\nendobj\n');
  var content = 'q\n' + PAGE_W + ' 0 0 ' + PAGE_H + ' 0 0 cm\n/Im0 Do\nQ\n';
  beginObj(4);
  pushStr('<< /Length ' + enc.encode(content).length + ' >>\nstream\n');
  pushStr(content);
  pushStr('endstream\nendobj\n');
  beginObj(5);
  pushStr('<< /Type /XObject /Subtype /Image /Width ' + imgW + ' /Height ' + imgH +
    ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' +
    jpegBytes.length + ' >>\nstream\n');
  pushBytes(jpegBytes);
  pushStr('\nendstream\nendobj\n');
  var xrefPos = pos, size = 6;
  var xref = 'xref\n0 ' + size + '\n0000000000 65535 f \n';
  for (var i = 1; i < size; i++) {
    var off = String(offsets[i]);
    while (off.length < 10) off = '0' + off;
    xref += off + ' 00000 n \n';
  }
  pushStr(xref);
  pushStr('trailer\n<< /Size ' + size + ' /Root 1 0 R >>\nstartxref\n' + xrefPos + '\n%%EOF\n');
  var total = 0;
  parts.forEach(function (p) { total += p.length; });
  var out = new Uint8Array(total), p0 = 0;
  parts.forEach(function (p) { out.set(p, p0); p0 += p.length; });
  return out;
}
function withSheetPdfBlob(cb, onFail) {
  drawSheet();
  var canvas = byId('sheetCanvas');
  canvasBlob(canvas, 'image/jpeg', 0.92, function (blob) {
    blob.arrayBuffer().then(function (buf) {
      var pdf = buildSheetPdf(new Uint8Array(buf), canvas.width, canvas.height);
      cb(new Blob([pdf], { type: 'application/pdf' }));
    }, function () {
      alert('PDFの作成に失敗しました。');
      onFail();
    });
  }, function () {
    alert('PDFの作成に失敗しました。');
    onFail();
  });
}
var sheetActionBusy = false;
function wireSheetActions() {
  byId('tab-sheet').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-act]');
    if (!b || sheetActionBusy) return;
    sheetActionBusy = true;
    var label = b.textContent;
    b.disabled = true;
    b.textContent = '作成中…';
    function finish() {
      sheetActionBusy = false;
      b.disabled = false;
      b.textContent = label;
    }
    var act = b.dataset.act;
    if (act === 'saveImage') {
      withSheetPngBlob(function (blob) {
        saveBlobAsFile(blob, sheetFileName('png'), 'image/png', function (reason) {
          alert('画像の保存に失敗しました（' + (reason || '理由不明') + '）。');
        }, finish);
      }, finish);
    } else if (act === 'shareImage') {
      withSheetPngBlob(function (blob) {
        shareBlobAsFile(blob, sheetFileName('png'), 'image/png', finish);
      }, finish);
    } else if (act === 'savePdf') {
      withSheetPdfBlob(function (blob) {
        saveBlobAsFile(blob, sheetFileName('pdf'), 'application/pdf', function (reason) {
          alert('PDFの保存に失敗しました（' + (reason || '理由不明') + '）。');
        }, finish);
      }, finish);
    } else if (act === 'sharePdf') {
      withSheetPdfBlob(function (blob) {
        shareBlobAsFile(blob, sheetFileName('pdf'), 'application/pdf', finish);
      }, finish);
    } else {
      finish();
    }
  });
  var zoom = 100;
  function applyZoom() {
    var c = byId('sheetCanvas');
    c.style.width = zoom + '%';
    c.style.maxWidth = zoom === 100 ? '' : 'none';
    byId('zoomLabel').textContent = zoom + '%';
  }
  byId('btnZoomIn').addEventListener('click', function () {
    zoom = Math.min(300, zoom + 50); applyZoom();
  });
  byId('btnZoomOut').addEventListener('click', function () {
    zoom = Math.max(50, zoom - 50); applyZoom();
  });
  byId('btnZoomFit').addEventListener('click', function () {
    zoom = 100; applyZoom();
    byId('sheetScroll').scrollTop = 0;
  });
}

/* ================= 設定・試合一覧・バックアップ ================= */
function renderGameList() {
  var search = (byId('gameListSearch').value || '').trim();
  var month = byId('gameListMonth').value || '';
  var months = {};
  db.archive.forEach(function (g) {
    var m = (g.info.date || '').slice(0, 7);
    if (/^\d{4}\/\d{2}$/.test(m)) months[m] = true;
  });
  var monthSel = byId('gameListMonth');
  var current = monthSel.value;
  monthSel.innerHTML = '<option value="">すべての月</option>' +
    Object.keys(months).sort().reverse().map(function (m) {
      return '<option value="' + m + '">' + m + '</option>';
    }).join('');
  monthSel.value = months[current] ? current : '';
  month = monthSel.value;

  var filtered = db.archive.map(function (g, i) { return { g: g, i: i }; })
    .filter(function (x) {
      if (month && (x.g.info.date || '').slice(0, 7) !== month) return false;
      if (search) {
        var hay = [x.g.info.tournament, x.g.teams.A.name, x.g.teams.B.name].join(' ');
        if (hay.indexOf(search) < 0) return false;
      }
      return true;
    });
  byId('gameListCount').textContent =
    '保存 ' + db.archive.length + '件中 ' + filtered.length + '件（最新20件まで表示）';
  byId('gameList').innerHTML = filtered.length
    ? filtered.slice(0, 20).map(function (x) { return gameRowHtml(x.g, x.i, 'archive', true); }).join('')
    : '<p class="empty-note">該当する試合はありません。</p>';
}
function openGameList() {
  ui.gameListOpen = true;
  byId('gameListPanel').style.display = '';
  byId('settingsMain').style.display = 'none';
  renderGameList();
  window.scrollTo(0, 0);
}
function closeGameList() {
  ui.gameListOpen = false;
  byId('gameListPanel').style.display = 'none';
  byId('settingsMain').style.display = '';
}

function exportBackup() {
  saveDb();
  var data = JSON.stringify({ app: 'scoresheet3x3', version: 2, db: prodDb, practiceDb: practiceDb }, null, 2);
  var blob = new Blob([data], { type: 'application/json' });
  var now = new Date();
  var name = '3x3スコアシート_バックアップ_' + now.getFullYear() +
    pad2(now.getMonth() + 1) + pad2(now.getDate()) + '.json';
  saveBlobAsFile(blob, name, 'application/json', function (reason) {
    byId('backupStatus').textContent = 'バックアップの書き出しに失敗しました（' + reason + '）。';
  });
}
function importBackupText(text) {
  try {
    var parsed = JSON.parse(text);
    var src = parsed && parsed.db ? parsed.db : parsed;
    if (!src || !src.current) throw new Error('形式が違います');
    if (!window.confirm('バックアップから戻しますか？\n本番と練習モードの試合データは、バックアップの内容に置き換わります。')) return;
    prodDb = {
      current: L.normalizeGame(src.current),
      archive: (Array.isArray(src.archive) ? src.archive : [])
        .map(L.normalizeGame).slice(0, MAX_ARCHIVE)
    };
    /* 旧形式（version 1、練習データなし）の場合は練習側を消さない */
    if (parsed.practiceDb && parsed.practiceDb.current) {
      practiceDb = {
        current: L.normalizeGame(parsed.practiceDb.current),
        archive: (Array.isArray(parsed.practiceDb.archive) ? parsed.practiceDb.archive : [])
          .map(L.normalizeGame).slice(0, MAX_ARCHIVE)
      };
      writeDb(PRACTICE_DB_KEY, practiceDb);
    }
    db = practiceMode ? practiceDb : prodDb;
    writeDb(DB_KEY, prodDb);
    ui.selected = null;
    ui.swapPending = null;
    saveDb();
    renderAll();
    byId('backupStatus').textContent = 'バックアップから戻しました。';
    toast('バックアップから戻しました');
  } catch (e) {
    byId('backupStatus').textContent = 'バックアップを読み取れませんでした。ファイルをご確認ください。';
  }
}
window.onBackupFile = function (text) { importBackupText(text); };
window.onBackupError = function (code) {
  if (code !== 1) byId('backupStatus').textContent = 'バックアップファイルを開けませんでした。';
};

function openExternal(url) {
  if (bridgeHas(window.AndroidUpdate, 'openUrl')) {
    try { window.AndroidUpdate.openUrl(url); return; } catch (e) {}
  }
  window.open(url, '_blank');
}

/* 広告を消す買い切り（結果は必ず表示する） */
var adsRemoved = false;
window.__onAdsRemoved = function (removed) {
  adsRemoved = !!removed;
  byId('removeAdsStatus').textContent = removed
    ? '購入済みです。広告は表示されません。'
    : '';
  byId('btnRemoveAds').disabled = !!removed;
  notifyAdVisibility();
};
window.__onRemoveAdsPrice = function (price) {
  if (!adsRemoved) {
    byId('btnRemoveAds').textContent = '🚫 広告を消す（買い切り ' + price + '）';
  }
};
window.__onBillingMessage = function (msg) {
  byId('removeAdsStatus').textContent = msg;
  byId('btnRemoveAds').disabled = adsRemoved;
  byId('btnRestorePurchase').disabled = false;
  toast(msg);
};

function wireSettings() {
  byId('btnOpenGameList').addEventListener('click', openGameList);
  byId('btnCloseGameList').addEventListener('click', closeGameList);
  byId('btnGameListTop').addEventListener('click', function () {
    switchTab('settings');
    openGameList();
  });
  byId('gameListSearch').addEventListener('input', renderGameList);
  byId('gameListMonth').addEventListener('change', renderGameList);
  document.addEventListener('click', function (e) {
    var open = e.target.closest('button[data-open-game]');
    if (open) { openArchivedGame(Number(open.dataset.openGame.split(':')[1])); return; }
    var del = e.target.closest('button[data-delete-game]');
    if (del) deleteArchivedGame(Number(del.dataset.deleteGame.split(':')[1]));
  });
  byId('btnGuideRestart').addEventListener('click', function () { startGuide(true); });
  byId('btnPractice').addEventListener('click', enterPractice);
  byId('btnExitPractice').addEventListener('click', exitPractice);
  byId('btnSampleDelete').addEventListener('click', function () {
    if (!window.confirm('サンプル試合を削除しますか？\n練習モードのデータ（進行中の練習試合と過去の練習試合）が消えます。本番のデータは消えません。')) return;
    practiceDb = { current: sampleGame(), archive: [] };
    writeDb(PRACTICE_DB_KEY, practiceDb);
    if (practiceMode) db = practiceDb;
    ui.selected = null;
    ui.swapPending = null;
    renderAll();
    toast('サンプル試合を削除しました');
  });
  byId('btnBackupExport').addEventListener('click', exportBackup);
  byId('btnBackupImport').addEventListener('click', function () {
    if (bridgeHas(window.AndroidBackup, 'pickBackup')) {
      try { window.AndroidBackup.pickBackup(); return; } catch (e) {}
    }
    byId('backupFileInput').click();
  });
  byId('backupFileInput').addEventListener('change', function (e) {
    var file = e.target.files && e.target.files[0];
    if (!file) return;
    file.text().then(importBackupText, function () {
      byId('backupStatus').textContent = 'バックアップファイルを読み取れませんでした。';
    });
    e.target.value = '';
  });
  byId('chkVoiceVibrate').addEventListener('change', function (e) {
    settings.voiceVibrate = e.target.checked;
    saveSettings();
  });
  byId('chkKeepScreenOn').addEventListener('change', function (e) {
    settings.keepScreenOn = e.target.checked;
    saveSettings();
    applyKeepScreenOn();
  });
  byId('btnRemoveAds').addEventListener('click', function () {
    if (bridgeHas(window.AndroidBilling, 'buyRemoveAds')) {
      byId('removeAdsStatus').textContent = '購入画面を開いています…';
      try { window.AndroidBilling.buyRemoveAds(); }
      catch (e) { byId('removeAdsStatus').textContent = '現在購入できません。時間をおいてお試しください。'; }
    } else {
      byId('removeAdsStatus').textContent = 'この環境では購入できません。アプリ版でお試しください。';
    }
  });
  byId('btnRestorePurchase').addEventListener('click', function () {
    if (bridgeHas(window.AndroidBilling, 'restorePurchases')) {
      byId('btnRestorePurchase').disabled = true;
      byId('removeAdsStatus').textContent = '購入状態を確認しています…';
      try { window.AndroidBilling.restorePurchases(); }
      catch (e) {
        byId('btnRestorePurchase').disabled = false;
        byId('removeAdsStatus').textContent = '購入状態を確認できませんでした。';
      }
    } else {
      byId('removeAdsStatus').textContent = 'この環境では購入状態を確認できません。アプリ版でお試しください。';
    }
  });
  byId('linkHelp').addEventListener('click', function () { openExternal(HELP_URL); });
  byId('linkPrivacy').addEventListener('click', function () { openExternal(PRIVACY_URL); });
  byId('linkFeedback').addEventListener('click', function () { openExternal(FEEDBACK_URL); });
  byId('btnCheckUpdate').addEventListener('click', function () { checkForUpdate(true); });
}
function applyKeepScreenOn() {
  byId('chkKeepScreenOn').checked = !!settings.keepScreenOn;
  byId('chkVoiceVibrate').checked = settings.voiceVibrate !== false;
  if (bridgeHas(window.AndroidScreen, 'setKeepScreenOn')) {
    try { window.AndroidScreen.setKeepScreenOn(!!settings.keepScreenOn); } catch (e) {}
  }
}

/* ================= 初回案内（サンプル試合） ================= */
var GUIDE_STEPS = [
  { tab: 'info', text: 'サンプル試合「さくら対ひまわり」です。試合情報タブで大会名・日付・審判などを入力します。' },
  { tab: 'roster', text: '選手登録タブで、各チーム5人まで背番号と名前を登録します。' },
  { tab: 'record', text: '記録タブでコート内の選手をタップすると、1点・2点・フリースロー・各種ファウルのボタンが出ます。' },
  { tab: 'record', text: '交代はベンチの選手をタップしてから、交代するコート内の選手をタップします。タイムアウトは各チーム1回です。' },
  { tab: 'sheet', text: 'スコアシートタブでは、記録が様式に自動で入ります。画像・PDFで保存したり、共有したりできます。' }
];
function startGuide(restart) {
  /* 初回案内は練習モードの見本を使う（既存一般用と同じ） */
  if (!practiceMode) setMode(true);
  if (restart) {
    if (gameHasContent(game()) && !game().sample) archiveCurrent();
    db.current = sampleGame();
    ui.selected = null;
    ui.swapPending = null;
    saveDb();
    renderAll();
  }
  ui.guideStep = 0;
  updatePracticeUI();
  showGuideStep();
}
function showGuideStep() {
  var step = GUIDE_STEPS[ui.guideStep];
  if (!step) { endGuide(); return; }
  byId('guideBanner').style.display = '';
  byId('guideProgress').textContent = (ui.guideStep + 1) + ' / ' + GUIDE_STEPS.length;
  document.querySelectorAll('#guideBars span').forEach(function (s, i) {
    s.classList.toggle('on', i <= ui.guideStep);
  });
  byId('guideTitle').textContent = step.text;
  byId('btnGuidePrev').disabled = ui.guideStep === 0;
  byId('btnGuideNext').textContent = ui.guideStep === GUIDE_STEPS.length - 1 ? 'おわる' : '次へ →';
  switchTab(step.tab);
}
function endGuide() {
  ui.guideStep = -1;
  byId('guideBanner').style.display = 'none';
  settings.guideSeen = true;
  saveSettings();
  updatePracticeUI();
}
function wireGuide() {
  byId('btnGuideClose').addEventListener('click', endGuide);
  byId('btnGuidePrev').addEventListener('click', function () {
    if (ui.guideStep > 0) { ui.guideStep--; showGuideStep(); }
  });
  byId('btnGuideNext').addEventListener('click', function () {
    if (ui.guideStep >= GUIDE_STEPS.length - 1) endGuide();
    else { ui.guideStep++; showGuideStep(); }
  });
}

/* ================= 更新のお知らせ ================= */
function checkForUpdate(manual) {
  function status(msg) {
    if (manual) byId('updateCheckStatus').textContent = msg;
  }
  if (!window.fetch) { status('更新を確認できませんでした。'); return; }
  if (manual) status('更新を確認しています…');
  fetch(UPDATE_INFO_URL + '?t=' + Date.now(), { cache: 'no-store' })
    .then(function (r) { return r.json(); })
    .then(function (info) {
      if (!info || typeof info.versionCode !== 'number') {
        status('更新を確認できませんでした。');
        return;
      }
      if (info.versionCode <= APP_VERSION_CODE) {
        status('最新版です（バージョン ' + APP_VERSION + '）。');
        return;
      }
      status('新しい版 ' + (info.versionName || '') + ' があります。');
      var dismissed = 0;
      try { dismissed = parseInt(localStorage.getItem(UPDATE_DISMISS_KEY) || '0', 10) || 0; } catch (e) {}
      if (!manual && dismissed >= info.versionCode) return;
      showUpdateBanner(info);
    })
    .catch(function () {
      status('更新を確認できませんでした。通信環境をご確認ください。');
    });
}
function showUpdateBanner(info) {
  if (byId('updateBanner')) return;
  var bar = document.createElement('div');
  bar.id = 'updateBanner';
  bar.className = 'update-banner';
  var msg = document.createElement('span');
  msg.className = 'update-banner-msg';
  msg.textContent = '新しい版 ' + (info.versionName || '') + ' があります';
  var btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'update-banner-btn';
  btn.textContent = 'Playで更新';
  btn.addEventListener('click', function () {
    if (bridgeHas(window.AndroidUpdate, 'openStorePage')) {
      try { window.AndroidUpdate.openStorePage(); } catch (e) {}
    }
  });
  var close = document.createElement('button');
  close.type = 'button';
  close.className = 'update-banner-close';
  close.setAttribute('aria-label', '閉じる');
  close.textContent = '×';
  close.addEventListener('click', function () {
    try { localStorage.setItem(UPDATE_DISMISS_KEY, String(info.versionCode)); } catch (e) {}
    bar.remove();
  });
  bar.appendChild(msg);
  bar.appendChild(btn);
  bar.appendChild(close);
  var header = byId('appbar');
  header.parentNode.insertBefore(bar, header.nextSibling);
}


/* ================= テーマカラー・背景（既存スコアシートと同じ） =================
   テーマは CSS 変数（--accent など）で切り替え、柄は #appbar だけに付く。
   背景は body の一番後ろだけを変え、シート様式・白いカードには触れない。
   写真は白かぶせ（60〜97%・初期値85%）を重ねる。どちらも localStorage に
   端末ごとに保存し、バックアップの対象には含めない。 */
var THEME_KEY = 'scoresheet3x3-theme-v1';
var THEME_NAMES = ['asanoha', 'ichimatsu', 'shippou', 'kikkou', 'stripe', 'dot', 'argyle', 'chevron'];
var themeName = '';
try {
  var themeRaw = localStorage.getItem(THEME_KEY);
  if (themeRaw && THEME_NAMES.indexOf(themeRaw) >= 0) themeName = themeRaw;
} catch (e) {}
function applyTheme() {
  if (!document.body) return;
  if (themeName) document.body.setAttribute('data-theme', themeName);
  else document.body.removeAttribute('data-theme');
  document.querySelectorAll('.theme-swatch').forEach(function (sw) {
    var v = sw.getAttribute('data-theme');
    var on = (themeName === '' && v === 'default') || v === themeName;
    sw.classList.toggle('selected', on);
  });
}
var BG_KEY = 'scoresheet3x3-bg-v1';
var bgSetting = { kind: 'default', color: '', data: '', overlay: 85 };
try {
  var bgRaw = localStorage.getItem(BG_KEY);
  if (bgRaw) {
    var bgParsed = JSON.parse(bgRaw);
    if (bgParsed && (bgParsed.kind === 'color' || bgParsed.kind === 'image')) {
      bgSetting = {
        kind: bgParsed.kind,
        color: bgParsed.color || '',
        data: bgParsed.data || '',
        overlay: Math.min(97, Math.max(60, Number(bgParsed.overlay) || 85))
      };
    }
  }
} catch (e) {}
function saveBgSetting() {
  try { localStorage.setItem(BG_KEY, JSON.stringify(bgSetting)); } catch (e) {}
}
function applyBg() {
  var b = document.body;
  if (!b) return;
  b.style.backgroundImage = '';
  b.style.backgroundColor = '';
  b.style.backgroundSize = '';
  b.style.backgroundPosition = '';
  b.style.backgroundRepeat = '';
  b.style.backgroundAttachment = '';
  if (bgSetting.kind === 'color' && bgSetting.color) {
    b.style.backgroundColor = bgSetting.color;
  } else if (bgSetting.kind === 'image' && bgSetting.data) {
    var a = bgSetting.overlay / 100;
    b.style.backgroundColor = '#f4f6f8';
    b.style.backgroundImage = 'linear-gradient(rgba(255,255,255,' + a + '), rgba(255,255,255,' + a + ')), url("' + bgSetting.data + '")';
    b.style.backgroundSize = 'cover';
    b.style.backgroundPosition = 'center center';
    b.style.backgroundRepeat = 'no-repeat';
    b.style.backgroundAttachment = 'fixed';
  }
  document.querySelectorAll('.bg-swatch').forEach(function (sw) {
    var v = sw.getAttribute('data-bg');
    var on = (bgSetting.kind === 'default' && v === 'default') ||
             (bgSetting.kind === 'color' && v === bgSetting.color);
    sw.classList.toggle('selected', on);
  });
  var ov = byId('bgOverlay');
  if (ov) ov.value = bgSetting.overlay;
  var ovv = byId('bgOverlayVal');
  if (ovv) ovv.textContent = bgSetting.overlay + '%';
  var st = byId('bgStatus');
  if (st) {
    st.textContent = '現在の背景：' + (bgSetting.kind === 'image' ? '写真（白かぶせ ' + bgSetting.overlay + '%）'
      : bgSetting.kind === 'color' ? '色（' + bgSetting.color + '）' : 'デフォルト');
  }
}
function setBgBusy(busy) {
  ['btnBgPick', 'btnBgReset'].forEach(function (id) {
    var el = byId(id);
    if (el) el.disabled = busy;
  });
  var pick = byId('btnBgPick');
  if (pick) pick.textContent = busy ? '写真を読み込んでいます…' : '🖼 写真から選ぶ';
}
window.__bgPicked = function (dataUrl) {
  setBgBusy(false);
  if (!dataUrl) return;
  bgSetting = { kind: 'image', color: '', data: dataUrl, overlay: bgSetting.overlay || 85 };
  saveBgSetting();
  applyBg();
};
function wireThemeBg() {
  var tw = byId('themeSwatches');
  if (tw) {
    tw.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('.theme-swatch') : null;
      if (!btn) return;
      var v = btn.getAttribute('data-theme');
      themeName = (v && THEME_NAMES.indexOf(v) >= 0) ? v : '';
      try { localStorage.setItem(THEME_KEY, themeName); } catch (e) {}
      applyTheme();
    });
  }
  var sw = byId('bgSwatches');
  if (sw) {
    sw.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('.bg-swatch') : null;
      if (!btn) return;
      var v = btn.getAttribute('data-bg');
      bgSetting = v === 'default'
        ? { kind: 'default', color: '', data: '', overlay: bgSetting.overlay || 85 }
        : { kind: 'color', color: v, data: '', overlay: bgSetting.overlay || 85 };
      saveBgSetting();
      applyBg();
    });
  }
  var pick = byId('btnBgPick');
  var fileInput = byId('bgFileInput');
  if (pick) {
    pick.addEventListener('click', function () {
      setBgBusy(true);
      if (bridgeHas(window.AndroidBg, 'pickImage')) {
        try { window.AndroidBg.pickImage(); return; } catch (e) {}
      }
      if (fileInput) fileInput.click();
      else setBgBusy(false);
    });
  }
  if (fileInput) {
    fileInput.addEventListener('change', function () {
      var f = fileInput.files && fileInput.files[0];
      fileInput.value = '';
      if (!f) { setBgBusy(false); return; }
      var url = URL.createObjectURL(f);
      var img = new Image();
      img.onload = function () {
        var maxDim = 1080;
        var scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        var c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.width * scale));
        c.height = Math.max(1, Math.round(img.height * scale));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        window.__bgPicked(c.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = function () { URL.revokeObjectURL(url); setBgBusy(false); };
      img.src = url;
    });
  }
  var reset = byId('btnBgReset');
  if (reset) {
    reset.addEventListener('click', function () {
      bgSetting = { kind: 'default', color: '', data: '', overlay: 85 };
      saveBgSetting();
      applyBg();
    });
  }
  var ov = byId('bgOverlay');
  if (ov) {
    ov.addEventListener('input', function () {
      bgSetting.overlay = Math.min(97, Math.max(60, Number(ov.value) || 85));
      saveBgSetting();
      if (bgSetting.kind === 'image') applyBg();
      else {
        var ovv = byId('bgOverlayVal');
        if (ovv) ovv.textContent = bgSetting.overlay + '%';
      }
    });
  }
  applyTheme();
  applyBg();
}

/* ================= 初期化 ================= */
function renderAll() {
  renderInfo();
  renderRoster();
  renderRecord();
  renderFix();
  drawSheet();
}
function init() {
  loadDb();
  loadSettings();
  byId('settingsVersion').textContent = APP_VERSION;
  document.querySelectorAll('#tabs button').forEach(function (b) {
    b.addEventListener('click', function () { switchTab(b.dataset.tab); });
  });
  wireInfo();
  wireRoster();
  wireRecord();
  wireFix();
  wireSheetActions();
  wireSettings();
  wireThemeBg();
  wireGuide();
  renderAll();
  applyKeepScreenOn();
  switchTab('info');
  updatePracticeUI();
  if (!settings.guideSeen && practiceMode && game().sample) startGuide(false);
  setTimeout(function () { checkForUpdate(false); }, 1500);
}
document.addEventListener('DOMContentLoaded', init);

/* テスト・確認用 */
window.__app3x3 = {
  getDb: function () { return db; },
  getState: state,
  switchTab: switchTab,
  adVisibleForTab: adVisibleForTab,
  sheetFileName: sheetFileName,
  APP_VERSION: APP_VERSION,
  APP_VERSION_CODE: APP_VERSION_CODE,
  isPractice: isPractice,
  enterPractice: enterPractice,
  exitPractice: exitPractice,
  getProdDb: function () { return prodDb; },
  getPracticeDb: function () { return practiceDb; },
  getTheme: function () { return themeName; },
  getBg: function () { return bgSetting; }
};
