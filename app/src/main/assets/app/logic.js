/* 3x3 スコアシート 記録ロジック（純粋関数。ブラウザと Node テストで共用）
 *
 * 試合データの形:
 *   game = {
 *     id, sample, finished, period: 'reg'|'ot', firstPossession: ''|'A'|'B',
 *     info: { tournament, date(yyyy/mm/dd), time, category, gameNo, court,
 *             referee1, referee2, supervisor, scorer, timer, shotClock,
 *             protest: bool, protestTeam },
 *     teams: { A: { name, color, players: [{no, name} x5], onCourt: [idx...] },
 *              B: {...} },
 *     events: [ { id, type: 'score'|'foul'|'unsports'|'timeout',
 *                 team: 'A'|'B', player: idx|null,
 *                 points: 1|2, kind: 'field'|'ft', period: 'reg'|'ot' } ]
 *   }
 * ルール（河野さん承認済み 2026-12-27）:
 *   - 通常は21点先取、延長は先に2点を取ったチームの勝ち（2点差ではない）
 *   - アンスポーツマンライクは選手ごと2回で退場。チームファウルにも数える
 *   - タイムアウトは各チーム1回
 */
(function (global) {
  'use strict';

  var MAX_PLAYERS = 5;
  var ON_COURT = 3;
  var WIN_SCORE = 21;
  var OT_WIN_SCORE = 2;
  var UNSPORTS_LIMIT = 2;

  function emptyPlayers() {
    var arr = [];
    for (var i = 0; i < MAX_PLAYERS; i++) arr.push({ no: '', name: '' });
    return arr;
  }

  function emptyTeam() {
    return { name: '', color: '', players: emptyPlayers(), onCourt: [0, 1, 2] };
  }

  function newGame(id) {
    return {
      id: id || ('g' + Date.now()),
      sample: false,
      finished: false,
      period: 'reg',
      firstPossession: '',
      info: {
        tournament: '', date: '', time: '', category: '', gameNo: '', court: '',
        referee1: '', referee2: '', supervisor: '',
        scorer: '', timer: '', shotClock: '',
        protest: false, protestTeam: ''
      },
      teams: { A: emptyTeam(), B: emptyTeam() },
      events: []
    };
  }

  /* 欠けた項目を補って、古い保存データでも壊れないようにする */
  function normalizeGame(g) {
    var base = newGame(g && g.id);
    if (!g || typeof g !== 'object') return base;
    base.sample = !!g.sample;
    base.finished = !!g.finished;
    base.period = g.period === 'ot' ? 'ot' : 'reg';
    base.firstPossession = (g.firstPossession === 'A' || g.firstPossession === 'B')
      ? g.firstPossession : '';
    if (g.info) {
      for (var k in base.info) {
        if (g.info[k] !== undefined) base.info[k] = g.info[k];
      }
    }
    ['A', 'B'].forEach(function (t) {
      var src = g.teams && g.teams[t];
      if (!src) return;
      base.teams[t].name = src.name || '';
      base.teams[t].color = src.color || '';
      if (Array.isArray(src.players)) {
        for (var i = 0; i < MAX_PLAYERS; i++) {
          var p = src.players[i] || {};
          base.teams[t].players[i] = { no: String(p.no || ''), name: String(p.name || '') };
        }
      }
      if (Array.isArray(src.onCourt)) {
        var seen = {};
        base.teams[t].onCourt = src.onCourt.filter(function (idx) {
          if (typeof idx !== 'number' || idx < 0 || idx >= MAX_PLAYERS || seen[idx]) return false;
          seen[idx] = true;
          return true;
        }).slice(0, ON_COURT);
      }
    });
    if (Array.isArray(g.events)) {
      base.events = g.events.filter(function (e) {
        return e && (e.team === 'A' || e.team === 'B') &&
          ['score', 'foul', 'unsports', 'timeout'].indexOf(e.type) >= 0;
      }).map(function (e, i) {
        return {
          id: e.id || ('e' + i),
          type: e.type,
          team: e.team,
          player: (typeof e.player === 'number' && e.player >= 0 && e.player < MAX_PLAYERS)
            ? e.player : null,
          points: e.points === 2 ? 2 : 1,
          kind: e.kind === 'ft' ? 'ft' : 'field',
          period: e.period === 'ot' ? 'ot' : 'reg'
        };
      });
    }
    return base;
  }

  function teamLabel(game, t) {
    var name = game.teams[t].name;
    return name ? name : ('チーム' + t);
  }

  function playerLabel(game, t, idx) {
    if (idx === null || idx === undefined) return '';
    var p = game.teams[t].players[idx] || { no: '', name: '' };
    var parts = [];
    if (p.no) parts.push(p.no + '番');
    if (p.name) parts.push(p.name);
    return parts.join(' ') || ('選手' + (idx + 1));
  }

  /*
   * 記録一覧から集計する。
   * 戻り値:
   *   score:      { A, B } 合計
   *   regScore:   { A, B } 通常の得点
   *   otScore:    { A, B } 延長の得点
   *   teamFouls:  { A, B }（アンスポーツマンライク含む）
   *   unsports:   { A: [選手ごと回数], B: [...] }
   *   ejected:    { A: [bool], B: [bool] } U2回で退場
   *   timeoutUsed:{ A: bool, B: bool }
   *   winner:     'A'|'B'|null（21点先取／延長で先に2点／終了確定時のリード）
   *   decidedBy:  '21'|'ot'|'finished'|null
   *   running:    ランニングスコアの記入列
   *               [{ team, total, player, points, kind, period, crossed:[到達した合計...] }]
   */
  function computeState(game) {
    var st = {
      score: { A: 0, B: 0 },
      regScore: { A: 0, B: 0 },
      otScore: { A: 0, B: 0 },
      teamFouls: { A: 0, B: 0 },
      unsports: { A: [0, 0, 0, 0, 0], B: [0, 0, 0, 0, 0] },
      ejected: { A: [false, false, false, false, false], B: [false, false, false, false, false] },
      timeoutUsed: { A: false, B: false },
      winner: null,
      decidedBy: null,
      running: []
    };
    game.events.forEach(function (e) {
      if (e.type === 'score') {
        var before = st.score[e.team];
        st.score[e.team] += e.points;
        if (e.period === 'ot') st.otScore[e.team] += e.points;
        else st.regScore[e.team] += e.points;
        var crossed = [];
        for (var n = before + 1; n <= st.score[e.team]; n++) crossed.push(n);
        st.running.push({
          team: e.team, total: st.score[e.team], player: e.player,
          points: e.points, kind: e.kind, period: e.period, crossed: crossed
        });
      } else if (e.type === 'foul') {
        st.teamFouls[e.team] += 1;
      } else if (e.type === 'unsports') {
        st.teamFouls[e.team] += 1;
        if (e.player !== null && e.player !== undefined) {
          st.unsports[e.team][e.player] += 1;
          if (st.unsports[e.team][e.player] >= UNSPORTS_LIMIT) {
            st.ejected[e.team][e.player] = true;
          }
        }
      } else if (e.type === 'timeout') {
        st.timeoutUsed[e.team] = true;
      }
    });
    st.winner = decideWinner(game, st);
    if (st.winner) {
      if (st.regScore[st.winner] >= WIN_SCORE && st.otScore.A + st.otScore.B === 0) {
        st.decidedBy = '21';
      } else if (st.otScore[st.winner] >= OT_WIN_SCORE) {
        st.decidedBy = 'ot';
      } else {
        st.decidedBy = 'finished';
      }
    }
    return st;
  }

  function decideWinner(game, st) {
    /* 延長は先に2点を取ったチームの勝ち（2点差ではない）。
       修正で両チームとも2点以上になっている場合も、記録の順に
       先に2点へ到達したチームを勝ちとする（通常の合計は問わない） */
    var ot = { A: 0, B: 0 };
    for (var i = 0; i < game.events.length; i++) {
      var e = game.events[i];
      if (e.type === 'score' && e.period === 'ot') {
        ot[e.team] += e.points;
        if (ot[e.team] >= OT_WIN_SCORE) return e.team;
      }
    }
    /* 通常で21点先取（延長の記録が無いとき） */
    if (st.otScore.A + st.otScore.B === 0) {
      if (st.regScore.A >= WIN_SCORE && st.regScore.A > st.regScore.B) return 'A';
      if (st.regScore.B >= WIN_SCORE && st.regScore.B > st.regScore.A) return 'B';
    }
    /* 試合終了を確定していて点差がある場合（時間切れ等） */
    if (game.finished && st.score.A !== st.score.B) {
      return st.score.A > st.score.B ? 'A' : 'B';
    }
    return null;
  }

  /* 記録できる状態か（勝敗が決まったら追加記録は止める。修正・取り消しは可能） */
  function canRecord(game, st) {
    return !st.winner;
  }

  /*
   * チームファウルのシート記入位置。
   * 様式の区分: 1〜6（上段）、7・8・9（中段）、10+（下段）。
   * 戻り値: 斜線を入れる枠の番号リスト（10以上は '10+' を1つだけ）
   */
  function foulBoxMarks(count) {
    var marks = [];
    for (var i = 1; i <= Math.min(count, 9); i++) marks.push(i);
    if (count >= 10) marks.push('10+');
    return marks;
  }

  function eventLabel(game, e) {
    var team = teamLabel(game, e.team);
    var period = e.period === 'ot' ? '延長 ' : '';
    if (e.type === 'timeout') return period + team + ' タイムアウト';
    var who = team + ' ' + playerLabel(game, e.team, e.player);
    if (e.type === 'score') {
      return period + who + ' ' + (e.kind === 'ft' ? 'フリースロー1点' : e.points + '点');
    }
    if (e.type === 'foul') return period + who + ' ファウル';
    if (e.type === 'unsports') return period + who + ' アンスポーツマンライク';
    return period + who;
  }

  var api = {
    MAX_PLAYERS: MAX_PLAYERS,
    ON_COURT: ON_COURT,
    WIN_SCORE: WIN_SCORE,
    OT_WIN_SCORE: OT_WIN_SCORE,
    UNSPORTS_LIMIT: UNSPORTS_LIMIT,
    newGame: newGame,
    normalizeGame: normalizeGame,
    teamLabel: teamLabel,
    playerLabel: playerLabel,
    computeState: computeState,
    canRecord: canRecord,
    foulBoxMarks: foulBoxMarks,
    eventLabel: eventLabel
  };

  global.Sheet3x3Logic = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
