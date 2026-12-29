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
 *     events: [ { id, type: 'score'|'foul'|'unsports'|'technical'|'disqualifying'|'timeout',
 *                 team: 'A'|'B', player: idx|null,
 *                 points: 1|2, kind: 'field'|'ft', period: 'reg'|'ot' } ]
 *   }
 * ルール（河野さん承認済み 2026-12-27）:
 *   - 通常は21点先取、延長は先に2点を取ったチームの勝ち（2点差ではない）
 *   - アンスポーツマンライク（U）・ディスクォリファイイング（D）は
 *     チームファウル2つ分。U2回・D1回で退場（FIBA 3x3公式ルール）
 *   - テクニカル（T）はチームファウル1つ分、相手にフリースロー1本
 *   - チームファウル7〜9は相手フリースロー2本、10以上は2本＋ボール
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
      /* プロテストは初期値OFF。保存値が真偽値の true のときだけONとし、
         文字列 "false" 等でチェックが入って見える経路を断つ */
      base.info.protest = g.info.protest === true;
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
          ['score', 'foul', 'unsports', 'technical', 'disqualifying', 'timeout'].indexOf(e.type) >= 0;
      }).map(function (e, i) {
        return {
          id: e.id || ('e' + i),
          type: e.type,
          team: e.team,
          player: (typeof e.player === 'number' && e.player >= 0 && e.player < MAX_PLAYERS)
            ? e.player : null,
          points: e.points === 2 ? 2 : 1,
          kind: e.kind === 'ft' ? 'ft' : 'field',
          /* 通常ファウルの区分 P/P1/P2。旧データ（区分なし）は null のまま */
          foulKind: (e.type === 'foul' && ['P', 'P1', 'P2'].indexOf(e.foulKind) >= 0)
            ? e.foulKind : null,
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
  /* チームファウルを加算し、シートの枠マークを記録する。
     通常・Tは次の枠にX。U・Dは1枠空けて、その次の枠に丸付きX（公式記入法）。
     10以上の枠は '10+' 1つに集約する。 */
  function addTeamFoul(st, team, count, circled) {
    st.teamFouls[team] += count;
    var box = st.teamFouls[team] >= 10 ? '10+' : st.teamFouls[team];
    var existing = null;
    st.foulMarks[team].forEach(function (m) { if (m.box === box) existing = m; });
    if (existing) { if (circled) existing.circled = true; }
    else st.foulMarks[team].push({ box: box, circled: !!circled });
  }

  /* ファウル記録直後の案内文（相手への罰則）。teamFoulsAfterは記録後の数。
     通常ファウルは公式の区分 foulKind で罰則が変わる:
       P = フリースローなし（オフェンスファウル等）
       P1 = アーク内シュートへのファウル、フリースロー1本
       P2 = アーク外シュートへのファウル、フリースロー2本
     チームファウル7〜9はフリースロー2本、10以上は2本＋ボール。
     ただし攻撃側ファウルはチームファウル加算のみでチェックボール
     （10以上でもフリースローなし）。Pは攻撃側と守備側の両方を含むため、
     7以上では両方の場合を案内する */
  function foulPenaltyText(type, teamFoulsAfter, unsportsCount, foulKind) {
    if (type === 'technical') return '相手にフリースロー1本（ポゼッションは移りません）';
    if (type === 'disqualifying') return '相手にフリースロー2本＋ボール';
    if (type === 'unsports') {
      if (unsportsCount >= UNSPORTS_LIMIT || teamFoulsAfter >= 10) {
        return '相手にフリースロー2本＋ボール';
      }
      return '相手にフリースロー2本';
    }
    if (teamFoulsAfter >= 10) {
      if (foulKind === 'P') return 'チームファウル10以上：攻撃側ファウルならチェックボールのみ、守備側なら相手にフリースロー2本＋ボール';
      return 'チームファウル10以上：相手にフリースロー2本＋ボール';
    }
    if (teamFoulsAfter === 9) {
      if (foulKind === 'P') return 'チームファウル9：攻撃側ファウルならチェックボールのみ、守備側なら相手にフリースロー2本。次（10個目）から相手にフリースロー2本＋ボール';
      return 'チームファウル9：相手にフリースロー2本。次（10個目）から相手にフリースロー2本＋ボール';
    }
    if (teamFoulsAfter >= 7) {
      if (foulKind === 'P') return 'チームファウル7以上：攻撃側ファウルならチェックボールのみ、守備側なら相手にフリースロー2本';
      return 'チームファウル7以上：相手にフリースロー2本';
    }
    var base = '';
    if (foulKind === 'P1') base = '相手にフリースロー1本';
    else if (foulKind === 'P2') base = '相手にフリースロー2本';
    if (teamFoulsAfter === 6) {
      return (base ? base + '。' : '') + 'チームファウル6：次から相手にフリースロー2本（攻撃側ファウルを除く）';
    }
    return base;
  }

  function computeState(game) {
    var st = {
      score: { A: 0, B: 0 },
      regScore: { A: 0, B: 0 },
      otScore: { A: 0, B: 0 },
      teamFouls: { A: 0, B: 0 },
      unsports: { A: [0, 0, 0, 0, 0], B: [0, 0, 0, 0, 0] },
      disqualified: { A: [false, false, false, false, false], B: [false, false, false, false, false] },
      foulMarks: { A: [], B: [] },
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
      } else if (e.type === 'foul' || e.type === 'technical') {
        addTeamFoul(st, e.team, 1, false);
      } else if (e.type === 'unsports' || e.type === 'disqualifying') {
        /* U・Dはチームファウル2つ分。シートは1枠空けて次の枠に丸付きX */
        addTeamFoul(st, e.team, 2, true);
        if (e.player !== null && e.player !== undefined) {
          if (e.type === 'unsports') {
            st.unsports[e.team][e.player] += 1;
            if (st.unsports[e.team][e.player] >= UNSPORTS_LIMIT) {
              st.ejected[e.team][e.player] = true;
            }
          } else {
            st.disqualified[e.team][e.player] = true;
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
    /* 通常で21点先取（延長の記録が無いとき）。修正で両チーム21点以上に
       なっていても、記録の順に先に21点へ到達したチームを勝ちとする */
    if (st.otScore.A + st.otScore.B === 0) {
      var reg = { A: 0, B: 0 };
      for (var j = 0; j < game.events.length; j++) {
        var ev = game.events[j];
        if (ev.type === 'score' && ev.period !== 'ot') {
          reg[ev.team] += ev.points;
          if (reg[ev.team] >= WIN_SCORE) return ev.team;
        }
      }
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

  function eventLabel(game, e) {
    var team = teamLabel(game, e.team);
    var period = e.period === 'ot' ? '延長 ' : '';
    if (e.type === 'timeout') return period + team + ' タイムアウト';
    var who = team + ' ' + playerLabel(game, e.team, e.player);
    if (e.type === 'score') {
      return period + who + ' ' + (e.kind === 'ft' ? 'フリースロー1点' : e.points + '点');
    }
    if (e.type === 'foul') {
      /* 区分のある記録は P/P1/P2 を表示。旧データは従来どおり「ファウル」 */
      return period + who + ' ファウル' + (e.foulKind ? '（' + e.foulKind + '）' : '');
    }
    if (e.type === 'unsports') return period + who + ' アンスポーツマンライク';
    if (e.type === 'technical') return period + who + ' テクニカルファウル';
    if (e.type === 'disqualifying') return period + who + ' ディスクォリファイイングファウル（退場）';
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
    foulPenaltyText: foulPenaltyText,
    eventLabel: eventLabel
  };

  global.Sheet3x3Logic = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
