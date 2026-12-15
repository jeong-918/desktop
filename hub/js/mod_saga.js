/* ============================================================================
 * EduHub 2028 — [워크스페이스 2] 5과목 860문항 통합 정밀진단 모듈 (국·영·수·통사·통과)
 * 경로: desktop/hub/js/mod_saga.js
 * ----------------------------------------------------------------------------
 * - 5과목 통합 DB: 통사·통과(500문항) + 고2 국·영·수(360문항) + 사용자 커스텀 문항
 * - 채점 UX 고도화: 수학 22~30번 단답형 자동채점, 영어 독해만(18~45) 부분응시,
 *   키보드 빠른 OMR 입력(1~5/O·X), 선택형 Mogo 자동연동(부분응시 시 자동 OFF)
 * - 평가·시각화 4대 고도화: OMR 히트맵 스트립, 난이도 2×2 유형 판정,
 *   실점(-N점) ROI Top 3, 3단계 기대점수 스펙트럼 & 오답 원인 도넛 차트
 * - Curri:Fit 5과목 취약점 + 근거 배지 자동 브릿지 제공
 * ============================================================================ */

(function (global) {
  'use strict';

  const DIAG_SUBJECTS = ['국어', '수학', '영어', '통합사회', '통합과학'];
  const SUBJECT_META = {
    '국어': { maxScore: 100, highPts: 3, qCount: 45, color: '#ef4444' },
    '수학': { maxScore: 100, highPts: 4, qCount: 30, color: '#3b82f6' },
    '영어': { maxScore: 100, highPts: 3, qCount: 45, color: '#f59e0b' },
    '통합사회': { maxScore: 50, highPts: 2.5, qCount: 25, color: '#10b981' },
    '통합과학': { maxScore: 50, highPts: 2.5, qCount: 25, color: '#8b5cf6' }
  };

  const WRONG_REASONS = ['', '개념 부족', '자료 해석 오류', '선지 함정/실수', '미학습 단원', '시간 부족'];
  const CHOICE_SYMBOLS = { 1: '①', 2: '②', 3: '③', 4: '④', 5: '⑤' };

  const state = {
    mounted: false,
    subTab: 'grading',          // 'grading' | 'session' | 'cumulative' | 'report' | 'db'
    gradingSubject: '국어',
    gradingExamCode: '2026-G2-06',
    gradingMode: 'choice',      // 'choice' | 'ox'
    gradingDraft: {},           // { [no]: { selectedChoice, isCorrect, wrongReason } }
    activeQNo: 1,               // 키보드 빠른 입력용 활성 문항 번호
    syncToMogo: true,           // Mogo 자동 누적 체크 여부
    userToggledSync: false,     // 사용자가 직접 Mogo 연동 체크를 바꿨는지 여부
    selectedSessionId: '',
    cumSubject: '국어',
    excludeUnlearned: false,
    reportSubject: 'ALL',
    charts: {
      sessionDomain: null,
      sessionQtype: null,
      sessionReason: null,
      cumTrend: null,
      cumQtype: null,
      cumReason: null
    }
  };

  // ==========================================================================
  // 1. 통합 860문항 정적 DB + 사용자 커스텀 DB 조회 헬퍼
  // ==========================================================================
  function getMeta(subj) {
    return SUBJECT_META[subj] || { maxScore: 100, highPts: 3, qCount: 25, color: '#4f46e5' };
  }

  function getAllExams() {
    const map = new Map();
    const sagaExams = (global.SAGA_BUILTIN_DB && global.SAGA_BUILTIN_DB.exams) ? global.SAGA_BUILTIN_DB.exams : [];
    const kmeExams = (global.KME_BUILTIN_DB && global.KME_BUILTIN_DB.exams) ? global.KME_BUILTIN_DB.exams : [];
    [...kmeExams, ...sagaExams, ...(HubStore.state.sagaCustomExams || [])].forEach(e => {
      if (e && e.code) map.set(e.code, e);
    });
    return Array.from(map.values()).sort((a, b) => (a.code > b.code ? 1 : -1));
  }

  function getAllQuestions() {
    const sagaQs = (global.SAGA_BUILTIN_DB && global.SAGA_BUILTIN_DB.questions) ? global.SAGA_BUILTIN_DB.questions : [];
    const kmeQs = (global.KME_BUILTIN_DB && global.KME_BUILTIN_DB.questions) ? global.KME_BUILTIN_DB.questions : [];
    return [...kmeQs, ...sagaQs, ...(HubStore.state.sagaCustomQuestions || [])];
  }

  function getExamsForSubject(subject) {
    const codes = new Set(getAllQuestions().filter(q => q.subject === subject).map(q => q.examCode));
    return getAllExams().filter(e => codes.has(e.code));
  }

  function getQuestionsForExam(subject, examCode) {
    return getAllQuestions()
      .filter(q => q.subject === subject && q.examCode === examCode)
      .sort((a, b) => a.no - b.no);
  }

  function getExamLabel(examCode) {
    const found = getAllExams().find(e => e.code === examCode);
    return found ? `${found.label} (${found.code})` : examCode;
  }

  function getStudentRecords(studentId, subject = null) {
    if (!studentId) return [];
    return (HubStore.state.sagaRecords || [])
      .filter(r => r.studentId === studentId && (!subject || r.subject === subject))
      .sort((a, b) => (a.date !== b.date ? (a.date > b.date ? 1 : -1) : (a.examCode > b.examCode ? 1 : -1)));
  }

  function destroyChart(key) {
    if (state.charts[key]) {
      state.charts[key].destroy();
      state.charts[key] = null;
    }
  }

  function isShortAnswer(q) {
    return q.answerType === 'short' || (q.subject === '수학' && q.no >= 22);
  }

  // 난이도 2×2 유형 판정
  function classify2x2(basicRate, highRate) {
    if (basicRate >= 90 && highRate >= 80) {
      return { code: 'TOP', icon: '👑', label: '최상위 안정형', color: 'bg-emerald-100 text-emerald-800 border-emerald-200', desc: '기본·변별 문항 모두 탄탄합니다. 실전 시간 관리와 신유형 감각 유지에 집중하세요.' };
    }
    if (basicRate >= 85 && highRate < 65) {
      return { code: 'WALL', icon: '🧱', label: '변별력 벽형 (상위 정체)', color: 'bg-indigo-100 text-indigo-800 border-indigo-200', desc: '기본 문항은 안정적이나 고배점(변별) 문항에서 집중 실점이 발생합니다. 고난도 N제·자료추론 훈련이 최우선입니다.' };
    }
    if (basicRate < 85 && highRate >= 55) {
      return { code: 'LEAK', icon: '⚠️', label: '기초 누수형 (실수·구멍)', color: 'bg-amber-100 text-amber-800 border-amber-200', desc: '어려운 문제는 풀지만 기본 배점에서 실점 누수가 큽니다. 실수 루틴 교정과 기본 개념 빈틈 점검으로 즉각 점수 상승이 가능합니다.' };
    }
    return { code: 'BASE', icon: '🌱', label: '기초 구축형', color: 'bg-rose-100 text-rose-800 border-rose-200', desc: '기본·변별 문항 전반의 개념 체화가 필요합니다. 필수 개념어와 기출 대표 유형 1회독을 최우선 목표로 잡으세요.' };
  }

  // 회차 1건 정밀 분석 엔진
  function analyzeSessionRecord(rec) {
    const qs = getQuestionsForExam(rec.subject, rec.examCode);
    const meta = getMeta(rec.subject);
    const highThreshold = meta.highPts;

    let attemptedCount = 0, attemptedMaxScore = 0, earnedScore = 0, correctCount = 0;
    let basicTotal = 0, basicCorrect = 0, highTotal = 0, highCorrect = 0;
    let mistakeRecoveryPts = 0;   // 실수/함정/시간부족 교정 시 회복 가능 점수
    let unlearnedRecoveryPts = 0; // 미학습 단원 완료 시 회복 가능 점수

    const domainStat = {};  // { name: { total, correct, lossPts, highTotal, highCorrect } }
    const qtypeStat = {};
    const reasonStat = {};
    const wrongItems = [];
    const heatmap = [];

    // 과목 전용 렌즈 집계
    const lens = {
      engListening: { total: 0, correct: 0, score: 0, max: 0 },
      engReading: { total: 0, correct: 0, score: 0, max: 0 },
      mathBasic: { total: 0, correct: 0, loss: 0 },     // 1~11
      mathSemi: { total: 0, correct: 0, loss: 0 },      // 12~21
      mathShort: { total: 0, correct: 0, loss: 0 },     // 22~30
      mathChoice: { total: 0, correct: 0 },
      korArea: {}
    };

    qs.forEach(q => {
      const ans = rec.answers ? rec.answers[q.no] : null;
      const isAttempted = ans && ans.isCorrect !== null && ans.isCorrect !== undefined;

      if (!isAttempted) {
        heatmap.push({ no: q.no, status: 'unattempted', q, reason: '미응시' });
        return;
      }

      attemptedCount++;
      attemptedMaxScore += q.pts;
      const ok = ans.isCorrect === true;
      const isHigh = q.pts >= highThreshold;

      if (isHigh) { highTotal++; if (ok) highCorrect++; }
      else { basicTotal++; if (ok) basicCorrect++; }

      if (ok) {
        correctCount++;
        earnedScore += q.pts;
        heatmap.push({ no: q.no, status: 'correct', q, reason: '' });
      } else {
        const rsn = ans.wrongReason || '미분류';
        reasonStat[rsn] = (reasonStat[rsn] || 0) + 1;
        if (rsn === '선지 함정/실수' || rsn === '시간 부족') {
          mistakeRecoveryPts += q.pts;
          heatmap.push({ no: q.no, status: 'mistake', q, reason: rsn });
        } else if (rsn === '미학습 단원') {
          unlearnedRecoveryPts += q.pts;
          heatmap.push({ no: q.no, status: 'unlearned', q, reason: rsn });
        } else {
          heatmap.push({ no: q.no, status: 'wrong', q, reason: rsn });
        }
        wrongItems.push({ q, ans });
      }

      // 영역 키 (과목별 최적 분류)
      let dKey = q.unit1;
      if (rec.subject === '통합과학') dKey = q.branch;
      else if (rec.subject === '국어') dKey = q.branch || q.unit1;
      else if (rec.subject === '수학') dKey = `${q.branch} · ${q.unit1}`;
      else if (rec.subject === '영어') dKey = q.unit1;

      if (!domainStat[dKey]) domainStat[dKey] = { total: 0, correct: 0, lossPts: 0, highTotal: 0, highCorrect: 0 };
      domainStat[dKey].total++;
      if (ok) domainStat[dKey].correct++;
      else domainStat[dKey].lossPts = +(domainStat[dKey].lossPts + q.pts).toFixed(1);
      if (isHigh) { domainStat[dKey].highTotal++; if (ok) domainStat[dKey].highCorrect++; }

      if (!qtypeStat[q.qType]) qtypeStat[q.qType] = { total: 0, correct: 0, lossPts: 0 };
      qtypeStat[q.qType].total++;
      if (ok) qtypeStat[q.qType].correct++;
      else qtypeStat[q.qType].lossPts = +(qtypeStat[q.qType].lossPts + q.pts).toFixed(1);

      // 전용 렌즈 집계
      if (rec.subject === '영어') {
        const bucket = q.no <= 17 ? lens.engListening : lens.engReading;
        bucket.total++; bucket.max += q.pts;
        if (ok) { bucket.correct++; bucket.score += q.pts; }
      } else if (rec.subject === '수학') {
        if (q.no <= 11) { lens.mathBasic.total++; if (ok) lens.mathBasic.correct++; else lens.mathBasic.loss += q.pts; }
        else if (q.no <= 21) { lens.mathSemi.total++; if (ok) lens.mathSemi.correct++; else lens.mathSemi.loss += q.pts; }
        else { lens.mathShort.total++; if (ok) lens.mathShort.correct++; else lens.mathShort.loss += q.pts; }
        if (q.no <= 21) { lens.mathChoice.total++; if (ok) lens.mathChoice.correct++; }
      } else if (rec.subject === '국어') {
        const ka = q.branch || '기타';
        if (!lens.korArea[ka]) lens.korArea[ka] = { total: 0, correct: 0, loss: 0 };
        lens.korArea[ka].total++;
        if (ok) lens.korArea[ka].correct++; else lens.korArea[ka].loss += q.pts;
      }
    });

    const isPartial = attemptedCount > 0 && attemptedCount < qs.length;
    const scoreRate = attemptedMaxScore > 0 ? +((earnedScore / attemptedMaxScore) * 100).toFixed(1) : 0;
    const basicRate = basicTotal ? Math.round((basicCorrect / basicTotal) * 100) : 100;
    const highRate = highTotal ? Math.round((highCorrect / highTotal) * 100) : 100;
    const type2x2 = classify2x2(basicRate, highRate);

    const domains = Object.entries(domainStat).map(([name, v]) => ({
      name,
      total: v.total,
      correct: v.correct,
      lossPts: v.lossPts,
      rate: v.total ? Math.round((v.correct / v.total) * 100) : 0,
      highRate: v.highTotal ? Math.round((v.highCorrect / v.highTotal) * 100) : null
    }));

    const roiTop3 = [...domains].filter(d => d.lossPts > 0).sort((a, b) => b.lossPts - a.lossPts).slice(0, 3);
    const qtypes = Object.entries(qtypeStat).map(([name, v]) => ({
      name,
      total: v.total,
      correct: v.correct,
      lossPts: v.lossPts,
      rate: v.total ? Math.round((v.correct / v.total) * 100) : 0
    }));

    return {
      qs, meta, isPartial,
      attemptedCount, attemptedMaxScore: +attemptedMaxScore.toFixed(1),
      earnedScore: +earnedScore.toFixed(1),
      correctCount, scoreRate,
      basicTotal, basicCorrect, basicRate,
      highTotal, highCorrect, highRate,
      type2x2,
      mistakeRecoveryPts: +mistakeRecoveryPts.toFixed(1),
      unlearnedRecoveryPts: +unlearnedRecoveryPts.toFixed(1),
      expectedScore: +(earnedScore + mistakeRecoveryPts).toFixed(1),
      potentialScore: +(earnedScore + mistakeRecoveryPts + unlearnedRecoveryPts).toFixed(1),
      domains, roiTop3, qtypes, reasonStat, wrongItems, heatmap, lens
    };
  }

  // ==========================================================================
  // 2. 워크스페이스 마운트
  // ==========================================================================
  function mount() {
    const root = document.getElementById('ws-saga');
    if (!root) return;

    root.innerHTML = `
      <!-- 서브 탭 바 (.no-print) -->
      <div class="no-print mb-5 flex flex-wrap items-center justify-between gap-3">
        <div class="inline-flex items-center gap-1 bg-slate-200/70 p-1 rounded-xl overflow-x-auto max-w-full">
          <button type="button" data-saga-tab="grading" onclick="SagaMod.switchSubTab('grading')"
            class="saga-sub-tab sub-tab-btn active px-3.5 py-2 rounded-lg text-xs font-bold text-slate-600 whitespace-nowrap transition flex items-center gap-1.5">
            <i class="fa-solid fa-pen-to-square"></i><span>1. 5과목 채점 입력</span>
          </button>
          <button type="button" data-saga-tab="session" onclick="SagaMod.switchSubTab('session')"
            class="saga-sub-tab sub-tab-btn px-3.5 py-2 rounded-lg text-xs font-bold text-slate-600 whitespace-nowrap transition flex items-center gap-1.5">
            <i class="fa-solid fa-magnifying-glass-chart"></i><span>2. 회차 정밀 진단</span>
          </button>
          <button type="button" data-saga-tab="cumulative" onclick="SagaMod.switchSubTab('cumulative')"
            class="saga-sub-tab sub-tab-btn px-3.5 py-2 rounded-lg text-xs font-bold text-slate-600 whitespace-nowrap transition flex items-center gap-1.5">
            <i class="fa-solid fa-layer-group"></i><span>3. 과목 누적 분석</span>
          </button>
          <button type="button" data-saga-tab="report" onclick="SagaMod.switchSubTab('report')"
            class="saga-sub-tab sub-tab-btn px-3.5 py-2 rounded-lg text-xs font-bold text-slate-600 whitespace-nowrap transition flex items-center gap-1.5">
            <i class="fa-solid fa-file-lines"></i><span>4. 상담 리포트</span>
          </button>
          <button type="button" data-saga-tab="db" onclick="SagaMod.switchSubTab('db')"
            class="saga-sub-tab sub-tab-btn px-3.5 py-2 rounded-lg text-xs font-bold text-slate-600 whitespace-nowrap transition flex items-center gap-1.5">
            <i class="fa-solid fa-database"></i><span>5. 860문항 DB</span>
          </button>
        </div>

        <button type="button" onclick="SagaMod.printReport()"
          class="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-sm transition flex items-center gap-1.5">
          <i class="fa-solid fa-print"></i><span>A4 세로 리포트 인쇄</span>
        </button>
      </div>

      <!-- 학생 미선택 알림 -->
      <div id="saga-no-student-alert" class="hidden no-print mb-4 p-4 rounded-2xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div class="flex items-center gap-2 text-amber-900 font-bold">
          <i class="fa-solid fa-circle-info text-amber-600 text-base"></i>
          <span>현재 [임시 상담 모드]입니다. 채점 저장 및 누적 진단을 위해 상단에서 정식 학생을 선택하거나 등록해 주세요.</span>
        </div>
        <button type="button" onclick="HubApp.openStudentModal(null)" class="px-3 py-1.5 rounded-xl bg-amber-600 text-white font-bold">+ 학생 등록</button>
      </div>

      <!-- ==================== [SUB TAB 1] 5과목 채점 입력 ==================== -->
      <div id="saga-pane-grading" class="saga-pane no-print space-y-4">
        <div class="hub-card p-4 space-y-4">
          <!-- 5과목 선택 바 -->
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="flex flex-wrap items-center gap-1.5 bg-slate-100 p-1 rounded-xl">
              ${DIAG_SUBJECTS.map(s => `
                <button type="button" data-saga-subj="${s}" onclick="SagaMod.setGradingSubject('${s}')"
                  class="saga-subj-btn px-3.5 py-1.5 rounded-lg text-xs font-bold transition ${s === '국어' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'}">${s}</button>
              `).join('')}
            </div>

            <div class="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200">
              <button type="button" id="saga-mode-choice" onclick="SagaMod.setGradingMode('choice')"
                class="px-3 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 text-white shadow-sm transition">
                <i class="fa-solid fa-list-ol mr-1"></i>선지·단답 입력
              </button>
              <button type="button" id="saga-mode-ox" onclick="SagaMod.setGradingMode('ox')"
                class="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:text-slate-900 transition">
                <i class="fa-solid fa-check-double mr-1"></i>O / X 직접 체크
              </button>
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label for="saga-exam-select" class="block text-xs font-bold text-slate-600 mb-1">진행 회차 선택</label>
              <select id="saga-exam-select" onchange="SagaMod.setGradingExam(this.value)"
                class="w-full px-3 py-2 text-xs font-bold border border-slate-300 rounded-xl bg-white outline-none focus:border-indigo-600"></select>
            </div>
            <div>
              <label for="saga-date-input" class="block text-xs font-bold text-slate-600 mb-1">실제 응시 일자 (Mogo 타임라인 기준)</label>
              <input id="saga-date-input" type="date"
                class="w-full px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-xl bg-white outline-none focus:border-indigo-600" />
            </div>
            <div class="flex flex-col justify-end">
              <div class="px-3 py-2 rounded-xl bg-indigo-50/70 border border-indigo-100 text-[11px] text-indigo-900 font-semibold flex items-center gap-1.5">
                <i class="fa-solid fa-keyboard text-indigo-600"></i>
                <span>꿀팁: 행 클릭 후 키보드 <b>1~5</b> (또는 <b>O/X</b>) 누르면 자동 다음 문항 이동!</span>
              </div>
            </div>
          </div>

          <!-- 실시간 점수 + 부분응시/Mogo연동 액션 바 -->
          <div class="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
            <div class="flex flex-wrap items-center gap-2 text-xs">
              <div class="px-3 py-1.5 rounded-xl bg-indigo-50 border border-indigo-100">
                <span class="text-indigo-600 font-semibold">득점</span>
                <span id="saga-live-score" class="ml-1.5 text-base font-black text-indigo-900 tabular-nums">0</span>
                <span id="saga-live-max" class="text-indigo-600">/ 100점</span>
                <span id="saga-live-rate" class="ml-1 text-[11px] font-bold text-indigo-700"></span>
              </div>
              <div class="px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-100">
                <span class="text-emerald-700 font-semibold">정답</span>
                <span id="saga-live-correct" class="ml-1 text-base font-black text-emerald-900 tabular-nums">0</span>
                <span id="saga-live-filled" class="ml-1 text-slate-600 font-bold tabular-nums">(입력 0/45)</span>
              </div>
              <span id="saga-partial-badge" class="hidden px-2.5 py-1 rounded-xl bg-amber-100 text-amber-800 font-extrabold text-[11px]">부분응시 모드</span>
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <button type="button" id="saga-btn-eng-reading" onclick="SagaMod.presetEnglishReadingOnly()"
                class="hidden px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-bold transition">
                <i class="fa-solid fa-book-open mr-1"></i>독해만 응시 (18~45번)
              </button>
              <button type="button" onclick="SagaMod.markAllCorrect()"
                class="px-3 py-1.5 rounded-xl bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 text-xs font-bold transition">
                <i class="fa-solid fa-check mr-1"></i>전체 O 채우기
              </button>
              <button type="button" onclick="SagaMod.resetDraft()"
                class="px-3 py-1.5 rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200 text-xs font-bold transition">
                <i class="fa-solid fa-rotate-left mr-1"></i>초기화
              </button>
              <label class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-700 cursor-pointer select-none"
                title="체크 시 전과목 성적관리(Mogo)에 '진단(기출)' 구분으로 자동 누적됩니다.">
                <input type="checkbox" id="saga-sync-mogo" checked onchange="SagaMod.onToggleSyncMogo(this.checked)" class="accent-indigo-600" />
                <span>Mogo 자동 누적</span>
              </label>
              <button type="button" onclick="SagaMod.saveGrading()"
                class="px-4 py-1.5 rounded-xl bg-indigo-600 text-white hover:bg-indigo-700 text-xs font-extrabold shadow-sm transition">
                <i class="fa-solid fa-floppy-disk mr-1"></i>진단 기록 저장
              </button>
            </div>
          </div>
        </div>

        <div class="hub-card overflow-hidden">
          <div class="overflow-x-auto">
            <table class="w-full text-left border-collapse">
              <thead>
                <tr class="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-600">
                  <th class="py-2.5 px-2.5 w-12 text-center">번호</th>
                  <th class="py-2.5 px-2 w-12 text-center">배점</th>
                  <th class="py-2.5 px-2 w-14 text-center">정답</th>
                  <th class="py-2.5 px-3 min-w-[190px]">학생 응답 / 채점</th>
                  <th class="py-2.5 px-2 w-14 text-center">결과</th>
                  <th class="py-2.5 px-2.5 min-w-[140px]">오답 사유</th>
                  <th class="py-2.5 px-3 min-w-[260px]">문항 DB 메타 (영역·단원·출제형태·키워드)</th>
                  <th class="py-2.5 px-2 w-24 text-center">원문 링크</th>
                </tr>
              </thead>
              <tbody id="saga-grading-tbody" class="divide-y divide-slate-100 text-xs"></tbody>
            </table>
          </div>
        </div>
      </div>

      <!-- ==================== [SUB TAB 2] 회차 정밀 진단 ==================== -->
      <div id="saga-pane-session" class="saga-pane hidden no-print space-y-5">
        <div class="hub-card p-4 flex flex-wrap items-center justify-between gap-3">
          <div class="flex flex-wrap items-center gap-2.5">
            <label for="saga-session-select" class="text-xs font-extrabold text-slate-800">진단 회차 선택:</label>
            <select id="saga-session-select" onchange="SagaMod.setSelectedSession(this.value)"
              class="px-3 py-2 text-xs font-bold border border-slate-300 rounded-xl bg-white min-w-[280px] outline-none focus:border-indigo-600"></select>
          </div>
          <div class="flex items-center gap-2">
            <button type="button" onclick="SagaMod.goToCurriWithBridge()"
              class="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-extrabold transition">
              <i class="fa-solid fa-wand-magic-sparkles mr-1"></i>Curri:Fit 인강 처방 연동 →
            </button>
            <button type="button" onclick="SagaMod.deleteSelectedSession()"
              class="px-3 py-1.5 rounded-xl bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200 text-xs font-bold transition">
              <i class="fa-solid fa-trash-can mr-1"></i>기록 삭제
            </button>
          </div>
        </div>

        <div id="saga-session-empty" class="hidden hub-card p-10 text-center text-slate-500">
          <i class="fa-regular fa-folder-open text-3xl mb-2 text-slate-400"></i>
          <p class="text-sm font-bold text-slate-700">선택한 학생의 5과목 정밀 채점 기록이 없습니다.</p>
          <p class="text-xs mt-1">[1. 5과목 채점 입력] 탭에서 국·영·수·통사·통과 중 회차를 선택해 저장해 주세요.</p>
        </div>

        <div id="saga-session-content" class="space-y-5">
          <!-- 2×2 유형 판정 배너 + 4 KPI -->
          <div id="saga-2x2-banner" class="hub-card p-4 flex flex-wrap items-center justify-between gap-3"></div>

          <div class="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div class="hub-card p-4">
              <p class="text-[11px] font-bold text-slate-500">원점수 / 득점률</p>
              <p id="saga-kpi-score" class="text-2xl font-black text-indigo-700 mt-1 tabular-nums">-</p>
              <p id="saga-kpi-rate" class="text-[11px] text-slate-500 mt-0.5">-</p>
            </div>
            <div class="hub-card p-4">
              <p class="text-[11px] font-bold text-slate-500">기본 vs 변별(고배점) 정답률</p>
              <div id="saga-kpi-pts" class="text-xs font-bold text-slate-800 mt-1.5 space-y-1">-</div>
            </div>
            <div class="hub-card p-4">
              <p class="text-[11px] font-bold text-slate-500">✨ 실수 교정 기대점수</p>
              <p id="saga-kpi-expected" class="text-2xl font-black text-emerald-700 mt-1 tabular-nums">-</p>
              <p id="saga-kpi-expected-sub" class="text-[11px] text-slate-500 mt-0.5">-</p>
            </div>
            <div class="hub-card p-4">
              <p class="text-[11px] font-bold text-slate-500">🔥 최우선 공략 영역 (최대 실점)</p>
              <p id="saga-kpi-roi1" class="text-sm font-extrabold text-rose-700 mt-1.5">-</p>
              <p id="saga-kpi-roi1-sub" class="text-[11px] text-slate-500 mt-0.5">-</p>
            </div>
          </div>

          <!-- 3단계 기대점수 스펙트럼 + OMR 번호 히트맵 스트립 -->
          <div class="hub-card p-4 space-y-4">
            <div>
              <div class="flex flex-wrap items-center justify-between gap-2 mb-2">
                <h3 class="text-xs sm:text-sm font-extrabold text-slate-800"><i class="fa-solid fa-table-cells text-indigo-600 mr-1.5"></i>OMR 문항 흐름 히트맵 (후반부 시간부족 · 세트 오답 1초 파악)</h3>
                <div class="flex flex-wrap items-center gap-2 text-[11px] font-bold text-slate-600">
                  <span><span class="inline-block w-2.5 h-2.5 rounded bg-emerald-500 mr-1"></span>정답</span>
                  <span><span class="inline-block w-2.5 h-2.5 rounded bg-rose-500 mr-1"></span>개념·자료 오답</span>
                  <span><span class="inline-block w-2.5 h-2.5 rounded bg-amber-400 mr-1"></span>실수·시간부족</span>
                  <span><span class="inline-block w-2.5 h-2.5 rounded bg-slate-200 mr-1"></span>미응시·미학습</span>
                </div>
              </div>
              <div id="saga-omr-heatmap" class="flex flex-wrap gap-1.5"></div>
            </div>

            <div class="pt-3 border-t border-slate-100">
              <div class="flex items-center justify-between text-xs font-bold text-slate-700 mb-1.5">
                <span>📈 3단계 점수 회복 스펙트럼 (현재 → 실수 교정 → 미학습 완료)</span>
                <span id="saga-spectrum-label" class="text-indigo-700 tabular-nums"></span>
              </div>
              <div id="saga-spectrum-bar" class="w-full h-3.5 rounded-full bg-slate-100 overflow-hidden flex"></div>
            </div>
          </div>

          <!-- 과목별 전용 정밀 렌즈 + 최우선 공략 ROI Top 3 -->
          <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div class="hub-card p-4 space-y-2.5">
              <h3 id="saga-lens-title" class="text-xs sm:text-sm font-extrabold text-slate-800">과목 전용 정밀 렌즈</h3>
              <div id="saga-lens-body" class="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs"></div>
            </div>
            <div class="hub-card p-4 space-y-2.5">
              <h3 class="text-xs sm:text-sm font-extrabold text-slate-800"><i class="fa-solid fa-fire text-rose-500 mr-1.5"></i>점수 상승 최우선 공략 영역 (실점 ROI Top 3)</h3>
              <div id="saga-roi-top3" class="space-y-2 text-xs"></div>
            </div>
          </div>

          <!-- 3종 차트 (영역별 + 출제형태별 + 오답원인 도넛) -->
          <div class="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div class="hub-card p-4">
              <h3 id="saga-s-chart1-title" class="text-xs sm:text-sm font-extrabold text-slate-800 mb-3">영역별 정답률 (%)</h3>
              <div class="relative h-60"><canvas id="saga-chart-s-domain"></canvas></div>
            </div>
            <div class="hub-card p-4">
              <h3 class="text-xs sm:text-sm font-extrabold text-slate-800 mb-3">출제형태별 정답률 (%)</h3>
              <div class="relative h-60"><canvas id="saga-chart-s-qtype"></canvas></div>
            </div>
            <div class="hub-card p-4">
              <h3 class="text-xs sm:text-sm font-extrabold text-slate-800 mb-3">오답 원인 분포</h3>
              <div class="relative h-60"><canvas id="saga-chart-s-reason"></canvas></div>
            </div>
          </div>

          <!-- 오답 문항 정밀 리스트 -->
          <div class="hub-card p-4">
            <div class="flex items-center justify-between mb-3">
              <h3 class="text-sm font-extrabold text-slate-800"><i class="fa-solid fa-circle-xmark text-rose-500 mr-1.5"></i>회차 오답 문항 정밀 분석</h3>
              <span id="saga-s-wrong-badge" class="text-xs font-bold px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-700"></span>
            </div>
            <div id="saga-s-wrong-list" class="space-y-2.5"></div>
          </div>
        </div>
      </div>

      <!-- ==================== [SUB TAB 3] 과목 누적 분석 ==================== -->
      <div id="saga-pane-cumulative" class="saga-pane hidden no-print space-y-5">
        <div class="hub-card p-4 flex flex-wrap items-center justify-between gap-3">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="text-xs font-extrabold text-slate-800 mr-1">과목:</span>
            ${DIAG_SUBJECTS.map(s => `
              <button type="button" data-saga-cum="${s}" onclick="SagaMod.setCumSubject('${s}')"
                class="saga-cum-btn px-3 py-1.5 rounded-xl text-xs font-bold transition ${s === '국어' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}">${s}</button>
            `).join('')}
          </div>
          <label class="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer select-none">
            <input id="saga-exclude-unlearned" type="checkbox" onchange="SagaMod.setExcludeUnlearned(this.checked)" class="rounded accent-indigo-600" />
            <span>'미학습 단원' 오답 제외하고 실력 진단</span>
          </label>
        </div>

        <div id="saga-cum-empty" class="hidden hub-card p-10 text-center text-slate-500">
          <i class="fa-solid fa-chart-area text-3xl mb-2 text-slate-400"></i>
          <p class="text-sm font-bold text-slate-700">해당 과목의 누적 진단 기록이 없습니다.</p>
        </div>

        <div id="saga-cum-content" class="space-y-5">
          <div class="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div class="hub-card p-4">
              <p class="text-[11px] font-bold text-slate-500">누적 응시 회차 / 문항</p>
              <p id="saga-cum-exams" class="text-xl font-black text-slate-900 mt-1">-</p>
            </div>
            <div class="hub-card p-4">
              <p class="text-[11px] font-bold text-slate-500">누적 평균 득점률 (원점수)</p>
              <p id="saga-cum-avg" class="text-xl font-black text-indigo-700 mt-1">-</p>
            </div>
            <div class="hub-card p-4">
              <p class="text-[11px] font-bold text-slate-500">최근 득점률 변화</p>
              <p id="saga-cum-trend" class="text-xl font-black mt-1">-</p>
            </div>
            <div class="hub-card p-4">
              <p class="text-[11px] font-bold text-slate-500">최다 오답 사유</p>
              <p id="saga-cum-reason" class="text-sm font-extrabold text-amber-700 mt-1.5">-</p>
            </div>
          </div>

          <div class="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div class="hub-card p-4">
              <h3 class="text-xs sm:text-sm font-extrabold text-slate-800 mb-3">회차별 득점률(%) 추이</h3>
              <div class="relative h-56"><canvas id="saga-chart-c-trend"></canvas></div>
            </div>
            <div class="hub-card p-4">
              <h3 class="text-xs sm:text-sm font-extrabold text-slate-800 mb-3">누적 출제형태별 정답률 (%)</h3>
              <div class="relative h-56"><canvas id="saga-chart-c-qtype"></canvas></div>
            </div>
            <div class="hub-card p-4">
              <h3 class="text-xs sm:text-sm font-extrabold text-slate-800 mb-3">누적 오답 사유 비율</h3>
              <div class="relative h-56"><canvas id="saga-chart-c-reason"></canvas></div>
            </div>
          </div>

          <div class="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div class="lg:col-span-2 hub-card p-4">
              <h3 class="text-sm font-extrabold text-slate-800 mb-3">누적 영역별 숙달도 &amp; 총 실점(-N점)</h3>
              <div class="overflow-x-auto">
                <table class="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr class="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                      <th class="py-2 px-3">영역</th>
                      <th class="py-2 px-2 text-center">풀이</th>
                      <th class="py-2 px-2 text-center">정답</th>
                      <th class="py-2 px-2 text-center">정답률</th>
                      <th class="py-2 px-2 text-right text-rose-600">누적 실점</th>
                      <th class="py-2 px-3 text-center">신호등 판정</th>
                    </tr>
                  </thead>
                  <tbody id="saga-cum-mastery-tbody" class="divide-y divide-slate-100"></tbody>
                </table>
              </div>
            </div>
            <div class="hub-card p-4">
              <h3 class="text-sm font-extrabold text-slate-800 mb-3"><i class="fa-solid fa-fire text-rose-500 mr-1.5"></i>반복 오답 핵심 키워드 Top 10</h3>
              <div id="saga-cum-keywords" class="space-y-2"></div>
            </div>
          </div>
        </div>
      </div>

      <!-- ==================== [SUB TAB 4] 학습 상담 리포트 (A4 세로 인쇄) ==================== -->
      <div id="saga-pane-report" class="saga-pane hidden space-y-4">
        <div class="no-print hub-card p-4 flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2.5">
            <label for="saga-rpt-subject" class="text-xs font-extrabold text-slate-800">리포트 대상:</label>
            <select id="saga-rpt-subject" onchange="SagaMod.setReportSubject(this.value)"
              class="px-3 py-1.5 text-xs font-bold border border-slate-300 rounded-xl bg-white">
              <option value="ALL">5과목 종합 진단 리포트</option>
              ${DIAG_SUBJECTS.map(s => `<option value="${s}">${s} 중심</option>`).join('')}
            </select>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <button type="button" onclick="SagaMod.goToCurriWithBridge()"
              class="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-sm transition">
              <i class="fa-solid fa-wand-magic-sparkles mr-1"></i>Curri:Fit 인강 처방 연동 →
            </button>
            <button type="button" onclick="SagaMod.copyKakaoReport()"
              class="px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-900 text-xs font-extrabold shadow-sm transition">
              <i class="fa-solid fa-comment-dots mr-1"></i>카톡·문자 복사
            </button>
            <button type="button" onclick="SagaMod.printReport()"
              class="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold shadow-sm transition">
              <i class="fa-solid fa-print mr-1"></i>A4 인쇄 / PDF
            </button>
          </div>
        </div>

        <div id="saga-printable-report" class="print-root hub-card p-6 sm:p-8 space-y-5 bg-white">
          <div class="border-b-2 border-slate-900 pb-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p class="text-[11px] font-extrabold text-indigo-600 tracking-wider uppercase">EduHub 5-Subject Diagnostic Report</p>
              <h2 class="text-xl sm:text-2xl font-black text-slate-900 mt-0.5">5과목 모의고사 정밀 진단 &amp; 약점 공략 리포트</h2>
            </div>
            <div class="text-right text-xs text-slate-600 space-y-0.5">
              <p id="saga-rpt-student" class="font-extrabold text-slate-900 text-sm"></p>
              <p id="saga-rpt-date"></p>
            </div>
          </div>

          <div id="saga-rpt-body" class="space-y-4"></div>

          <div class="print-block pt-3 border-t border-slate-200">
            <label for="saga-counselor-note" class="block text-xs sm:text-sm font-extrabold text-slate-800 mb-2">
              <i class="fa-solid fa-pen-nib text-indigo-600 mr-1.5"></i>담당 컨설턴트 종합 소견 및 차기 과제
            </label>
            <textarea id="saga-counselor-note" rows="4" oninput="SagaMod.saveCounselorNote(this.value)"
              placeholder="상담 내용, 최우선 보완 단원 및 주간 학습 과제를 입력하세요. (인쇄 시 그대로 반영됩니다)"
              class="w-full p-3 text-xs sm:text-sm border border-slate-300 rounded-xl focus:outline-none focus:border-indigo-600"></textarea>
          </div>
        </div>
      </div>

      <!-- ==================== [SUB TAB 5] 860문항 DB 열람 및 확장 ==================== -->
      <div id="saga-pane-db" class="saga-pane hidden no-print space-y-4">
        <div class="hub-card p-5 space-y-3.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 class="text-sm sm:text-base font-black text-slate-900">
                <i class="fa-solid fa-table-list text-indigo-600 mr-1.5"></i>통합 출제유형 DB 열람 (통사·통과 500 + 고2 국영수 360 = 860문항+)
              </h3>
              <p class="text-xs text-slate-500">키워드, 대단원, 출제형태로 검색하거나 신규 모의고사 문항을 추가할 수 있습니다.</p>
            </div>
            <button type="button" onclick="SagaMod.openAddQuestionModal()"
              class="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-sm">
              <i class="fa-solid fa-plus mr-1"></i>신규 문항 추가
            </button>
          </div>

          <div class="flex flex-wrap gap-2">
            <select id="saga-db-subj" onchange="SagaMod.renderDBViewer()" class="px-2.5 py-1.5 text-xs font-bold border border-slate-300 rounded-xl bg-white">
              <option value="ALL">전체 5과목 (860+)</option>
              ${DIAG_SUBJECTS.map(s => `<option value="${s}">${s}</option>`).join('')}
            </select>
            <select id="saga-db-exam" onchange="SagaMod.renderDBViewer()" class="px-2.5 py-1.5 text-xs font-bold border border-slate-300 rounded-xl bg-white">
              <option value="ALL">전체 회차</option>
            </select>
            <input id="saga-db-search" type="text" oninput="SagaMod.renderDBViewer()" placeholder="키워드, 단원, 출제의도 검색..."
              class="flex-1 min-w-[200px] px-3 py-1.5 text-xs border border-slate-300 rounded-xl outline-none focus:border-indigo-600" />
          </div>

          <div id="saga-db-count" class="text-[11px] font-bold text-slate-500"></div>

          <div class="overflow-x-auto max-h-[460px] overflow-y-auto border border-slate-200 rounded-xl">
            <table class="w-full text-left border-collapse text-xs">
              <thead class="bg-slate-50 sticky top-0 border-b border-slate-200 text-slate-600 font-bold">
                <tr>
                  <th class="py-2 px-2">과목</th>
                  <th class="py-2 px-2">회차</th>
                  <th class="py-2 px-2 text-center">번호</th>
                  <th class="py-2 px-2 text-center">배점</th>
                  <th class="py-2 px-2 text-center">정답</th>
                  <th class="py-2 px-2">영역/분과</th>
                  <th class="py-2 px-2">대단원 · 중단원</th>
                  <th class="py-2 px-2">출제형태</th>
                  <th class="py-2 px-2">핵심 키워드</th>
                </tr>
              </thead>
              <tbody id="saga-db-tbody" class="divide-y divide-slate-100"></tbody>
            </table>
          </div>
        </div>
      </div>

      <!-- 신규 문항 추가 모달 -->
      <div id="saga-addq-modal" class="no-print fixed inset-0 z-50 hidden items-center justify-center p-4 bg-slate-900/55 backdrop-blur-sm">
        <div class="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 max-h-[90vh] overflow-y-auto animate-fade-in space-y-4">
          <div class="flex items-center justify-between pb-3 border-b border-slate-100">
            <h3 class="text-base font-black text-slate-900">신규 문항 / 회차 추가</h3>
            <button type="button" onclick="SagaMod.closeAddQuestionModal()" class="w-8 h-8 rounded-full bg-slate-100 text-slate-500 flex items-center justify-center"><i class="fa-solid fa-xmark"></i></button>
          </div>
          <form id="saga-addq-form" class="space-y-3 text-xs">
            <div class="grid grid-cols-2 gap-3">
              <div>
                <label class="block font-bold text-slate-600 mb-1">과목 *</label>
                <select id="saga-nq-subject" class="w-full px-2.5 py-2 border border-slate-300 rounded-xl bg-white font-bold">
                  ${DIAG_SUBJECTS.map(s => `<option value="${s}">${s}</option>`).join('')}
                </select>
              </div>
              <div>
                <label class="block font-bold text-slate-600 mb-1">회차코드 *</label>
                <input id="saga-nq-code" type="text" required placeholder="예: 2027-G2-06" class="w-full px-2.5 py-2 border border-slate-300 rounded-xl" />
              </div>
              <div>
                <label class="block font-bold text-slate-600 mb-1">회차 표시명 *</label>
                <input id="saga-nq-label" type="text" required placeholder="예: 2027년 6월 고2" class="w-full px-2.5 py-2 border border-slate-300 rounded-xl" />
              </div>
              <div>
                <label class="block font-bold text-slate-600 mb-1">문항 번호 *</label>
                <input id="saga-nq-no" type="number" min="1" max="50" required value="1" class="w-full px-2.5 py-2 border border-slate-300 rounded-xl" />
              </div>
              <div>
                <label class="block font-bold text-slate-600 mb-1">배점 *</label>
                <input id="saga-nq-pts" type="number" step="0.5" min="1" max="5" required value="2" class="w-full px-2.5 py-2 border border-slate-300 rounded-xl" />
              </div>
              <div>
                <label class="block font-bold text-slate-600 mb-1">정답 (선지 1~5 또는 단답 정수) *</label>
                <input id="saga-nq-ans" type="number" required value="1" class="w-full px-2.5 py-2 border border-slate-300 rounded-xl" />
              </div>
              <div>
                <label class="block font-bold text-slate-600 mb-1">영역 / 분과</label>
                <input id="saga-nq-branch" type="text" placeholder="예: 독서와 작문, 대수, 물리학" class="w-full px-2.5 py-2 border border-slate-300 rounded-xl" />
              </div>
              <div>
                <label class="block font-bold text-slate-600 mb-1">출제형태</label>
                <input id="saga-nq-qtype" type="text" placeholder="예: 자료 분석형, 빈칸 추론형" class="w-full px-2.5 py-2 border border-slate-300 rounded-xl" />
              </div>
            </div>
            <div class="grid grid-cols-2 gap-3">
              <div><label class="block font-bold text-slate-600 mb-1">대단원 *</label><input id="saga-nq-unit1" type="text" required class="w-full px-2.5 py-2 border border-slate-300 rounded-xl" /></div>
              <div><label class="block font-bold text-slate-600 mb-1">중단원</label><input id="saga-nq-unit2" type="text" class="w-full px-2.5 py-2 border border-slate-300 rounded-xl" /></div>
            </div>
            <div><label class="block font-bold text-slate-600 mb-1">핵심개념 키워드 (쉼표 구분)</label><input id="saga-nq-kw" type="text" class="w-full px-2.5 py-2 border border-slate-300 rounded-xl" /></div>
            <div class="flex justify-end gap-2 pt-2">
              <button type="button" onclick="SagaMod.closeAddQuestionModal()" class="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 font-bold">취소</button>
              <button type="submit" class="px-4 py-2 rounded-xl bg-indigo-600 text-white font-bold">문항 추가</button>
            </div>
          </form>
        </div>
      </div>
    `;

    document.getElementById('saga-date-input').value = new Date().toISOString().slice(0, 10);

    // 채점 테이블 클릭/입력 위임
    const tbody = document.getElementById('saga-grading-tbody');
    tbody.addEventListener('click', e => {
      const tr = e.target.closest('tr[data-qno]');
      if (tr) {
        state.activeQNo = parseInt(tr.dataset.qno, 10);
      }
      const btn = e.target.closest('button[data-sact]');
      if (!btn) {
        highlightActiveRow();
        return;
      }
      const act = btn.dataset.sact;
      const no = parseInt(btn.dataset.no, 10);
      applyAnswerAction(no, act, btn.dataset.val, false);
    });

    tbody.addEventListener('input', e => {
      const inp = e.target.closest('input[data-sact="short"]');
      if (!inp) return;
      const no = parseInt(inp.dataset.no, 10);
      applyShortAnswer(no, inp.value);
    });

    tbody.addEventListener('keydown', e => {
      const inp = e.target.closest('input[data-sact="short"]');
      if (inp && e.key === 'Enter') {
        e.preventDefault();
        const no = parseInt(inp.dataset.no, 10);
        advanceToNextQuestion(no, true);
      }
    });

    tbody.addEventListener('change', e => {
      const sel = e.target.closest('select[data-sact="reason"]');
      if (!sel) return;
      const no = parseInt(sel.dataset.no, 10);
      if (!state.gradingDraft[no]) state.gradingDraft[no] = { selectedChoice: null, isCorrect: false, wrongReason: '' };
      state.gradingDraft[no].wrongReason = sel.value;
    });

    // 키보드 빠른 OMR 입력 (1~5 또는 O/X)
    document.addEventListener('keydown', e => {
      if (HubStore.activeWorkspace !== 'saga' || state.subTab !== 'grading') return;
      const tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const qs = getQuestionsForExam(state.gradingSubject, state.gradingExamCode);
      const q = qs.find(x => x.no === state.activeQNo);
      if (!q) return;

      if (state.gradingMode === 'choice' && !isShortAnswer(q) && ['1', '2', '3', '4', '5'].includes(e.key)) {
        e.preventDefault();
        applyAnswerAction(q.no, 'choice', e.key, true);
      } else if (state.gradingMode === 'ox') {
        const k = e.key.toLowerCase();
        if (k === 'o' || k === '1') { e.preventDefault(); applyAnswerAction(q.no, 'ox', 'true', true); }
        else if (k === 'x' || k === '2') { e.preventDefault(); applyAnswerAction(q.no, 'ox', 'false', true); }
      }
    });

    document.getElementById('saga-addq-form').addEventListener('submit', handleAddQuestionSubmit);
    state.mounted = true;
  }

  // ==========================================================================
  // 3. 채점 입력 로직 (단답형 + 부분응시 + 키보드 OMR)
  // ==========================================================================
  function applyAnswerAction(no, act, val, autoAdvance) {
    const qs = getQuestionsForExam(state.gradingSubject, state.gradingExamCode);
    const q = qs.find(x => x.no === no);
    if (!q) return;
    if (!state.gradingDraft[no]) state.gradingDraft[no] = { selectedChoice: null, isCorrect: null, wrongReason: '' };

    if (act === 'choice') {
      const num = parseInt(val, 10);
      state.gradingDraft[no].selectedChoice = num;
      state.gradingDraft[no].isCorrect = (num === q.ans);
      if (num === q.ans) state.gradingDraft[no].wrongReason = '';
    } else if (act === 'ox') {
      const ok = val === 'true';
      state.gradingDraft[no].isCorrect = ok;
      state.gradingDraft[no].selectedChoice = ok ? q.ans : null;
      if (ok) state.gradingDraft[no].wrongReason = '';
    }
    state.activeQNo = no;
    if (autoAdvance) advanceToNextQuestion(no, false);
    renderGradingTable();
  }

  function applyShortAnswer(no, rawVal) {
    const q = getQuestionsForExam(state.gradingSubject, state.gradingExamCode).find(x => x.no === no);
    if (!q) return;
    const trimmed = String(rawVal).trim();
    if (trimmed === '') {
      delete state.gradingDraft[no];
    } else {
      const ok = trimmed === String(q.ans).trim();
      state.gradingDraft[no] = {
        selectedChoice: trimmed,
        isCorrect: ok,
        wrongReason: ok ? '' : (state.gradingDraft[no]?.wrongReason || '')
      };
    }
    // 입력창 포커스를 유지하면서 해당 행 결과 배지와 상단 KPI만 갱신
    const row = document.querySelector(`tr[data-qno="${no}"]`);
    if (row) {
      const e = state.gradingDraft[no];
      row.className = e ? (e.isCorrect ? 'bg-emerald-50/25' : 'bg-rose-50/40') : '';
      const resCell = row.querySelector('.saga-res-cell');
      if (resCell) {
        resCell.innerHTML = !e ? '<span class="text-slate-400">-</span>'
          : (e.isCorrect ? '<span class="inline-flex items-center justify-center w-6 h-6 rounded-full bg-emerald-100 text-emerald-700 font-bold">O</span>'
            : '<span class="inline-flex items-center justify-center w-6 h-6 rounded-full bg-rose-100 text-rose-700 font-bold">X</span>');
      }
      const rSel = row.querySelector('select[data-sact="reason"]');
      if (rSel) rSel.disabled = !(e && e.isCorrect === false);
    }
    updateGradingLiveKPIs();
  }

  function advanceToNextQuestion(currentNo, focusInput) {
    const qs = getQuestionsForExam(state.gradingSubject, state.gradingExamCode);
    const idx = qs.findIndex(x => x.no === currentNo);
    if (idx >= 0 && idx + 1 < qs.length) {
      state.activeQNo = qs[idx + 1].no;
      if (focusInput) {
        setTimeout(() => {
          const nextInp = document.querySelector(`input[data-sact="short"][data-no="${state.activeQNo}"]`);
          if (nextInp) nextInp.focus();
        }, 20);
      }
    }
  }

  function highlightActiveRow() {
    document.querySelectorAll('#saga-grading-tbody tr[data-qno]').forEach(tr => {
      const isAct = parseInt(tr.dataset.qno, 10) === state.activeQNo;
      tr.classList.toggle('ring-2', isAct);
      tr.classList.toggle('ring-indigo-400', isAct);
      tr.classList.toggle('ring-inset', isAct);
    });
  }

  function switchSubTab(tab) {
    state.subTab = tab;
    document.querySelectorAll('.saga-sub-tab').forEach(b => b.classList.toggle('active', b.dataset.sagaTab === tab));
    document.querySelectorAll('.saga-pane').forEach(p => p.classList.toggle('hidden', p.id !== `saga-pane-${tab}`));
    render();
  }

  function populateExamDropdowns() {
    const subjExams = getExamsForSubject(state.gradingSubject);
    if (subjExams.length && !subjExams.some(e => e.code === state.gradingExamCode)) {
      state.gradingExamCode = subjExams[0].code;
    }
    const gSel = document.getElementById('saga-exam-select');
    if (gSel) {
      gSel.innerHTML = subjExams.map(e => `<option value="${e.code}" ${e.code === state.gradingExamCode ? 'selected' : ''}>${HubUI.escapeHtml(e.label)} (${e.code})</option>`).join('');
    }
    const allExams = getAllExams();
    const dbSel = document.getElementById('saga-db-exam');
    if (dbSel) {
      const prev = dbSel.value || 'ALL';
      dbSel.innerHTML = `<option value="ALL">전체 회차</option>` + allExams.map(e => `<option value="${e.code}">${HubUI.escapeHtml(e.label)} (${e.code})</option>`).join('');
      if (prev === 'ALL' || allExams.some(e => e.code === prev)) dbSel.value = prev;
    }
  }

  function loadDraftFromExisting() {
    state.gradingDraft = {};
    state.userToggledSync = false;
    const stu = HubStore.getActiveStudent();
    if (!stu) return;
    const found = (HubStore.state.sagaRecords || []).find(
      r => r.studentId === stu.id && r.subject === state.gradingSubject && r.examCode === state.gradingExamCode
    );
    if (found && found.answers) {
      state.gradingDraft = JSON.parse(JSON.stringify(found.answers));
      if (found.date) document.getElementById('saga-date-input').value = found.date;
    }
    state.activeQNo = 1;
  }

  function setGradingSubject(subj) {
    state.gradingSubject = subj;
    document.querySelectorAll('.saga-subj-btn').forEach(b => {
      b.className = b.dataset.sagaSubj === subj
        ? 'saga-subj-btn px-3.5 py-1.5 rounded-lg text-xs font-bold bg-white text-indigo-700 shadow-sm transition'
        : 'saga-subj-btn px-3.5 py-1.5 rounded-lg text-xs font-bold text-slate-600 hover:text-slate-900 transition';
    });
    const engBtn = document.getElementById('saga-btn-eng-reading');
    if (engBtn) engBtn.classList.toggle('hidden', subj !== '영어');
    populateExamDropdowns();
    loadDraftFromExisting();
    renderGradingTable();
  }

  function setGradingExam(code) {
    state.gradingExamCode = code;
    loadDraftFromExisting();
    renderGradingTable();
  }

  function setGradingMode(mode) {
    state.gradingMode = mode;
    document.getElementById('saga-mode-choice').className = mode === 'choice'
      ? 'px-3 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 text-white shadow-sm transition'
      : 'px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:text-slate-900 transition';
    document.getElementById('saga-mode-ox').className = mode === 'ox'
      ? 'px-3 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 text-white shadow-sm transition'
      : 'px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:text-slate-900 transition';
    renderGradingTable();
  }

  function onToggleSyncMogo(checked) {
    state.syncToMogo = Boolean(checked);
    state.userToggledSync = true;
  }

  function presetEnglishReadingOnly() {
    if (state.gradingSubject !== '영어') return;
    for (let i = 1; i <= 17; i++) delete state.gradingDraft[i];
    state.activeQNo = 18;
    state.syncToMogo = false;
    state.userToggledSync = true;
    const chk = document.getElementById('saga-sync-mogo');
    if (chk) chk.checked = false;
    renderGradingTable();
    const row18 = document.querySelector('tr[data-qno="18"]');
    if (row18) row18.scrollIntoView({ behavior: 'smooth', block: 'center' });
    HubUI.toast('영어 독해 전용(18~45번) 부분응시 모드로 전환했습니다. (Mogo 자동 누적 OFF)', 'info');
  }

  function updateGradingLiveKPIs() {
    const qs = getQuestionsForExam(state.gradingSubject, state.gradingExamCode);
    const meta = getMeta(state.gradingSubject);
    let score = 0, correct = 0, filled = 0, attemptedMax = 0;
    qs.forEach(q => {
      const e = state.gradingDraft[q.no];
      if (e && e.isCorrect !== null && e.isCorrect !== undefined) {
        filled++;
        attemptedMax += q.pts;
        if (e.isCorrect) { correct++; score += q.pts; }
      }
    });
    const isPartial = filled > 0 && filled < qs.length;
    const denom = isPartial ? attemptedMax : meta.maxScore;
    const rate = denom > 0 ? Math.round((score / denom) * 100) : 0;

    document.getElementById('saga-live-score').textContent = score.toFixed(1).replace(/\.0$/, '');
    document.getElementById('saga-live-max').textContent = `/ ${denom.toFixed(1).replace(/\.0$/, '')}점`;
    document.getElementById('saga-live-rate').textContent = filled > 0 ? `(${rate}%)` : '';
    document.getElementById('saga-live-correct').textContent = correct;
    document.getElementById('saga-live-filled').textContent = `(응시 ${filled}/${qs.length})`;

    const pBadge = document.getElementById('saga-partial-badge');
    if (pBadge) pBadge.classList.toggle('hidden', !isPartial);

    // 부분응시 감지 시 사용자가 수동 조작하지 않았다면 Mogo 자동연동 OFF로 보호
    if (!state.userToggledSync) {
      state.syncToMogo = !isPartial;
      const chk = document.getElementById('saga-sync-mogo');
      if (chk) chk.checked = state.syncToMogo;
    }
  }

  function renderGradingTable() {
    const tbody = document.getElementById('saga-grading-tbody');
    if (!tbody) return;
    const qs = getQuestionsForExam(state.gradingSubject, state.gradingExamCode);
    if (!qs.length) {
      tbody.innerHTML = `<tr><td colspan="8" class="py-8 text-center text-slate-400">해당 과목·회차의 문항이 DB에 없습니다.</td></tr>`;
      updateGradingLiveKPIs();
      return;
    }

    tbody.innerHTML = qs.map(q => {
      const e = state.gradingDraft[q.no] || { selectedChoice: null, isCorrect: null, wrongReason: '' };
      const rowBg = e.isCorrect === false ? 'bg-rose-50/40' : (e.isCorrect === true ? 'bg-emerald-50/20' : '');
      const shortQ = isShortAnswer(q);

      let inputHtml = '';
      if (state.gradingMode === 'choice') {
        if (shortQ) {
          const val = (e.selectedChoice !== null && e.selectedChoice !== undefined) ? e.selectedChoice : '';
          inputHtml = `<div class="flex items-center gap-1.5">
            <span class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-bold">단답</span>
            <input type="number" data-sact="short" data-no="${q.no}" value="${HubUI.escapeHtml(val)}" placeholder="정수 입력"
              class="w-24 px-2.5 py-1 rounded-lg border border-slate-300 text-xs font-bold text-right bg-white focus:border-indigo-600 outline-none" />
          </div>`;
        } else {
          inputHtml = `<div class="flex items-center gap-1">` + [1, 2, 3, 4, 5].map(num => {
            let cls = 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100';
            if (e.selectedChoice === num) cls = num === q.ans ? 'selected-correct' : 'selected-wrong';
            return `<button type="button" data-sact="choice" data-no="${q.no}" data-val="${num}" class="choice-btn w-7 h-7 rounded-md border text-xs font-semibold ${cls}">${CHOICE_SYMBOLS[num]}</button>`;
          }).join('') + `</div>`;
        }
      } else {
        const oCls = e.isCorrect === true ? 'bg-emerald-600 text-white border-emerald-700 font-bold' : 'bg-white text-slate-600 border-slate-300 hover:bg-emerald-50';
        const xCls = e.isCorrect === false ? 'bg-rose-600 text-white border-rose-700 font-bold' : 'bg-white text-slate-600 border-slate-300 hover:bg-rose-50';
        inputHtml = `<div class="flex items-center gap-1.5">
          <button type="button" data-sact="ox" data-no="${q.no}" data-val="true" class="px-2.5 py-1 rounded-md border text-xs ${oCls}">O 정답</button>
          <button type="button" data-sact="ox" data-no="${q.no}" data-val="false" class="px-2.5 py-1 rounded-md border text-xs ${xCls}">X 오답</button>
        </div>`;
      }

      const resBadge = e.isCorrect === true
        ? `<span class="inline-flex items-center justify-center w-6 h-6 rounded-full bg-emerald-100 text-emerald-700 font-bold">O</span>`
        : (e.isCorrect === false ? `<span class="inline-flex items-center justify-center w-6 h-6 rounded-full bg-rose-100 text-rose-700 font-bold">X</span>` : `<span class="text-slate-400">-</span>`);

      const reasonSel = `<select data-sact="reason" data-no="${q.no}" ${e.isCorrect === false ? '' : 'disabled'}
        class="w-full px-2 py-1 text-xs border border-slate-300 rounded-lg bg-white disabled:bg-slate-100 disabled:text-slate-400">
        ${WRONG_REASONS.map(r => `<option value="${r}" ${e.wrongReason === r ? 'selected' : ''}>${r || '사유(선택)'}</option>`).join('')}
      </select>`;

      const links = `<div class="flex items-center justify-center gap-1">
        ${q.qUrl ? `<a href="${HubUI.escapeHtml(q.qUrl)}" target="_blank" rel="noopener noreferrer" class="px-1.5 py-1 rounded bg-slate-100 hover:bg-indigo-100 text-slate-700 hover:text-indigo-700 text-[11px] font-bold">문제</a>` : ''}
        ${q.aUrl ? `<a href="${HubUI.escapeHtml(q.aUrl)}" target="_blank" rel="noopener noreferrer" class="px-1.5 py-1 rounded bg-slate-100 hover:bg-emerald-100 text-slate-700 hover:text-emerald-700 text-[11px] font-bold">해설</a>` : ''}
      </div>`;

      return `
        <tr data-qno="${q.no}" class="${rowBg} cursor-pointer">
          <td class="py-2 px-2.5 text-center font-bold text-slate-800">${q.no}</td>
          <td class="py-2 px-2 text-center text-slate-600">${q.pts}</td>
          <td class="py-2 px-2 text-center font-bold text-indigo-700">${q.ansSymbol || q.ans}</td>
          <td class="py-2 px-3">${inputHtml}</td>
          <td class="saga-res-cell py-2 px-2 text-center">${resBadge}</td>
          <td class="py-2 px-2.5">${reasonSel}</td>
          <td class="py-2 px-3 leading-relaxed">
            <div class="flex flex-wrap items-center gap-1 mb-0.5">
              <span class="px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 font-bold">${HubUI.escapeHtml(q.branch || q.course)}</span>
              <span class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">${HubUI.escapeHtml(q.qType)}</span>
              <span class="font-bold text-slate-700">${HubUI.escapeHtml(q.unit1)}</span>
            </div>
            <div class="text-slate-500 text-[11px] truncate max-w-xs" title="${HubUI.escapeHtml(q.keywords)}">${HubUI.escapeHtml(q.unit2)} · ${HubUI.escapeHtml(q.keywords)}</div>
          </td>
          <td class="py-2 px-2 text-center">${links}</td>
        </tr>
      `;
    }).join('');

    highlightActiveRow();
    updateGradingLiveKPIs();
  }

  function markAllCorrect() {
    const qs = getQuestionsForExam(state.gradingSubject, state.gradingExamCode);
    qs.forEach(q => { state.gradingDraft[q.no] = { selectedChoice: q.ans, isCorrect: true, wrongReason: '' }; });
    renderGradingTable();
    HubUI.toast('전체 문항을 정답(O)으로 채웠습니다. 틀린 문항만 X로 변경하세요.', 'info');
  }

  function resetDraft() {
    state.gradingDraft = {};
    state.userToggledSync = false;
    renderGradingTable();
  }

  function saveGrading() {
    const stu = HubStore.getActiveStudent();
    if (!stu) {
      HubUI.toast('먼저 정식 학생을 선택하거나 등록해 주세요.', 'error');
      HubApp.openStudentModal(null);
      return;
    }

    const qs = getQuestionsForExam(state.gradingSubject, state.gradingExamCode);
    let filled = 0, totalScore = 0, correctCount = 0, attemptedMaxScore = 0;
    qs.forEach(q => {
      const e = state.gradingDraft[q.no];
      if (e && e.isCorrect !== null && e.isCorrect !== undefined) {
        filled++;
        attemptedMaxScore += q.pts;
        if (e.isCorrect) { correctCount++; totalScore += q.pts; }
      }
    });
    if (!filled) {
      HubUI.toast('최소 1문항 이상 채점 결과를 입력해 주세요.', 'error');
      return;
    }

    const isPartial = filled < qs.length;
    const dateVal = document.getElementById('saga-date-input').value || new Date().toISOString().slice(0, 10);
    const list = HubStore.state.sagaRecords || [];
    const existingIdx = list.findIndex(r => r.studentId === stu.id && r.subject === state.gradingSubject && r.examCode === state.gradingExamCode);
    const examObj = getAllExams().find(e => e.code === state.gradingExamCode);

    const recObj = {
      id: existingIdx >= 0 ? list[existingIdx].id : `DIAG-${Date.now()}`,
      studentId: stu.id,
      subject: state.gradingSubject,
      examCode: state.gradingExamCode,
      examLabel: examObj ? examObj.label : state.gradingExamCode,
      date: dateVal,
      mode: state.gradingMode,
      answers: JSON.parse(JSON.stringify(state.gradingDraft)),
      totalScore: +totalScore.toFixed(1),
      attemptedMaxScore: +attemptedMaxScore.toFixed(1),
      correctCount,
      attemptedCount: filled,
      totalCount: qs.length,
      isPartial
    };

    if (existingIdx >= 0) list[existingIdx] = recObj;
    else list.push(recObj);
    HubStore.state.sagaRecords = list;
    state.selectedSessionId = recObj.id;

    // 분석 요약 생성 후 선택형 Mogo 연동
    const analysis = analyzeSessionRecord(recObj);
    const syncChk = document.getElementById('saga-sync-mogo')?.checked;
    if (syncChk) {
      const roiStr = analysis.roiTop3.length ? ` · 최우선보완: ${analysis.roiTop3[0].name}(-${analysis.roiTop3[0].lossPts}점)` : '';
      const partialStr = isPartial ? ` [부분응시 ${filled}/${qs.length}문항]` : '';
      const memo = `[정밀진단 자동연동] ${analysis.type2x2.label} · 정답 ${correctCount}/${filled} (${analysis.scoreRate}%)${roiStr}${partialStr}`;
      HubStore.upsertMogoFromDiag(recObj, memo);
    }

    HubStore.save();
    HubApp.renderGlobalStudentBar();
    HubUI.toast(`[${recObj.subject} ${recObj.examCode}] ${recObj.totalScore}점 저장 완료!${syncChk ? ' (Mogo 진단구분 연동됨)' : ' (진단 전용 저장)'}`);
  }

  // ==========================================================================
  // 4. [SUB TAB 2] 회차 정밀 진단 (히트맵 + 2×2 + ROI Top 3 + 전용렌즈 + 도넛)
  // ==========================================================================
  function setSelectedSession(id) {
    state.selectedSessionId = id;
    renderSessionTab();
  }

  function deleteSelectedSession() {
    const id = state.selectedSessionId;
    if (!id) return;
    HubUI.confirm('진단 기록 삭제', '선택한 회차의 정밀 진단 기록과 Mogo 연동 성적을 함께 삭제할까요?', () => {
      HubStore.state.sagaRecords = (HubStore.state.sagaRecords || []).filter(r => r.id !== id);
      HubStore.removeMogoBySagaId(id);
      state.selectedSessionId = '';
      HubStore.save();
      HubApp.renderGlobalStudentBar();
      renderSessionTab();
      HubUI.toast('진단 기록이 삭제되었습니다.');
    });
  }

  function renderSessionTab() {
    const stu = HubStore.getActiveStudent();
    const sel = document.getElementById('saga-session-select');
    const emptyEl = document.getElementById('saga-session-empty');
    const contentEl = document.getElementById('saga-session-content');
    if (!sel) return;

    const recs = stu ? getStudentRecords(stu.id) : [];
    if (!recs.length) {
      sel.innerHTML = '';
      emptyEl.classList.remove('hidden');
      contentEl.classList.add('hidden');
      return;
    }

    emptyEl.classList.add('hidden');
    contentEl.classList.remove('hidden');
    if (!recs.some(r => r.id === state.selectedSessionId)) {
      state.selectedSessionId = recs[recs.length - 1].id;
    }
    sel.innerHTML = recs.map(r => {
      const part = r.isPartial ? ' [부분]' : '';
      return `<option value="${r.id}" ${r.id === state.selectedSessionId ? 'selected' : ''}>[${r.subject}] ${HubUI.escapeHtml(getExamLabel(r.examCode))} — ${r.totalScore}점${part} (${r.date})</option>`;
    }).join('');

    const rec = recs.find(r => r.id === state.selectedSessionId);
    const an = analyzeSessionRecord(rec);

    // 1) 2×2 유형 판정 배너
    document.getElementById('saga-2x2-banner').innerHTML = `
      <div class="flex items-center gap-3">
        <span class="px-3 py-1.5 rounded-xl border text-sm font-black ${an.type2x2.color}">${an.type2x2.icon} ${an.type2x2.label}</span>
        <div class="text-xs text-slate-700 font-semibold">${HubUI.escapeHtml(an.type2x2.desc)}</div>
      </div>
      <span class="text-[11px] font-bold text-slate-400">응시일 ${rec.date}${an.isPartial ? ` · 부분응시(${an.attemptedCount}/${an.qs.length})` : ''}</span>
    `;

    // 2) 4 KPI
    document.getElementById('saga-kpi-score').textContent = `${an.earnedScore} / ${an.attemptedMaxScore}점`;
    document.getElementById('saga-kpi-rate').textContent = `득점률 ${an.scoreRate}% · 정답 ${an.correctCount}/${an.attemptedCount}문항`;

    document.getElementById('saga-kpi-pts').innerHTML = `
      <div><span class="text-slate-500">기본 배점:</span> <b class="text-indigo-700">${an.basicRate}%</b> (${an.basicCorrect}/${an.basicTotal})</div>
      <div><span class="text-slate-500">변별(${an.meta.highPts}점+):</span> <b class="${an.highRate < 60 ? 'text-rose-600' : 'text-emerald-700'}">${an.highRate}%</b> (${an.highCorrect}/${an.highTotal})</div>
    `;

    document.getElementById('saga-kpi-expected').textContent = `${an.expectedScore}점`;
    document.getElementById('saga-kpi-expected-sub').textContent = an.mistakeRecoveryPts > 0
      ? `실수·시간부족 교정 시 +${an.mistakeRecoveryPts}점 즉시 회복`
      : '실수·시간부족 태그 오답 없음';

    if (an.roiTop3.length) {
      document.getElementById('saga-kpi-roi1').textContent = `${an.roiTop3[0].name}`;
      document.getElementById('saga-kpi-roi1-sub').textContent = `총 -${an.roiTop3[0].lossPts}점 실점 (정답률 ${an.roiTop3[0].rate}%)`;
    } else {
      document.getElementById('saga-kpi-roi1').textContent = '실점 없음 (만점)';
      document.getElementById('saga-kpi-roi1-sub').textContent = '완벽한 성취입니다!';
    }

    // 3) OMR 문항 흐름 히트맵 스트립
    const hmEl = document.getElementById('saga-omr-heatmap');
    hmEl.innerHTML = an.heatmap.map(item => {
      const cls = item.status === 'correct' ? 'bg-emerald-500 text-white'
        : (item.status === 'mistake' ? 'bg-amber-400 text-slate-900'
          : (item.status === 'wrong' ? 'bg-rose-500 text-white' : 'bg-slate-200 text-slate-500'));
      const tip = `${item.no}번 (${item.q.pts}점 · ${item.q.branch}) ${item.q.qType} — ${item.status === 'correct' ? '정답' : item.reason}`;
      return `<div title="${HubUI.escapeHtml(tip)}" class="w-7 h-7 rounded-lg text-[11px] font-extrabold flex items-center justify-center tabular-nums cursor-default ${cls}">${item.no}</div>`;
    }).join('');

    // 4) 3단계 점수 스펙트럼 바
    const denom = an.attemptedMaxScore || an.meta.maxScore;
    const pCurr = Math.round((an.earnedScore / denom) * 100);
    const pMist = Math.round((an.mistakeRecoveryPts / denom) * 100);
    const pUnl = Math.round((an.unlearnedRecoveryPts / denom) * 100);
    document.getElementById('saga-spectrum-label').textContent = `현재 ${an.earnedScore}점 → 실수교정 ${an.expectedScore}점 → 잠재 ${an.potentialScore}점 (/${denom}점)`;
    document.getElementById('saga-spectrum-bar').innerHTML = `
      <div style="width:${pCurr}%" class="bg-indigo-600 h-full transition-all" title="현재 득점 ${an.earnedScore}점"></div>
      <div style="width:${pMist}%" class="bg-amber-400 h-full transition-all" title="실수·시간부족 회복 +${an.mistakeRecoveryPts}점"></div>
      <div style="width:${pUnl}%" class="bg-emerald-400 h-full transition-all" title="미학습 완료 회복 +${an.unlearnedRecoveryPts}점"></div>
    `;

    // 5) 과목 전용 정밀 렌즈
    renderSubjectLens(rec.subject, an);

    // 6) 실점 ROI Top 3
    const roiEl = document.getElementById('saga-roi-top3');
    roiEl.innerHTML = !an.roiTop3.length
      ? `<div class="p-4 text-center text-emerald-700 font-bold bg-emerald-50 rounded-xl">실점한 영역이 없습니다!</div>`
      : an.roiTop3.map((d, i) => `
        <div class="p-3 rounded-xl bg-rose-50/60 border border-rose-200 flex items-center justify-between gap-2">
          <div>
            <span class="px-1.5 py-0.5 rounded bg-rose-600 text-white font-extrabold text-[10px] mr-1.5">${i + 1}순위</span>
            <strong class="text-slate-900">${HubUI.escapeHtml(d.name)}</strong>
            <span class="text-slate-500 ml-1">(정답 ${d.correct}/${d.total}, ${d.rate}%)</span>
          </div>
          <span class="font-black text-rose-700 tabular-nums">-${d.lossPts}점</span>
        </div>
      `).join('');

    // 7) 3종 차트
    document.getElementById('saga-s-chart1-title').textContent = `${rec.subject} 영역별 정답률 (%)`;
    const sortedDom = [...an.domains].sort((a, b) => a.rate - b.rate);
    destroyChart('sessionDomain');
    state.charts.sessionDomain = new Chart(document.getElementById('saga-chart-s-domain'), {
      type: 'bar',
      data: {
        labels: sortedDom.map(d => d.name.length > 11 ? d.name.slice(0, 11) + '…' : d.name),
        datasets: [{ label: '정답률(%)', data: sortedDom.map(d => d.rate), backgroundColor: sortedDom.map(d => d.rate >= 80 ? '#10b981' : (d.rate >= 60 ? '#4f46e5' : '#ef4444')), borderRadius: 6 }]
      },
      options: { responsive: true, maintainAspectRatio: false, scales: { y: { beginAtZero: true, max: 100 } }, plugins: { legend: { display: false } } }
    });

    destroyChart('sessionQtype');
    state.charts.sessionQtype = new Chart(document.getElementById('saga-chart-s-qtype'), {
      type: 'bar',
      data: {
        labels: an.qtypes.map(d => d.name.length > 12 ? d.name.slice(0, 12) + '…' : d.name),
        datasets: [{ label: '정답률(%)', data: an.qtypes.map(d => d.rate), backgroundColor: '#6366f1', borderRadius: 6 }]
      },
      options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, scales: { x: { beginAtZero: true, max: 100 } }, plugins: { legend: { display: false } } }
    });

    destroyChart('sessionReason');
    const rEntries = Object.entries(an.reasonStat);
    state.charts.sessionReason = new Chart(document.getElementById('saga-chart-s-reason'), {
      type: 'doughnut',
      data: {
        labels: rEntries.length ? rEntries.map(x => x[0]) : ['오답 없음'],
        datasets: [{ data: rEntries.length ? rEntries.map(x => x[1]) : [1], backgroundColor: rEntries.length ? ['#ef4444', '#f59e0b', '#6366f1', '#10b981', '#64748b', '#ec4899'] : ['#10b981'] }]
      },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, font: { size: 10 } } } } }
    });

    // 8) 오답 문항 정밀 리스트
    document.getElementById('saga-s-wrong-badge').textContent = `오답 ${an.wrongItems.length}문항`;
    document.getElementById('saga-s-wrong-list').innerHTML = !an.wrongItems.length
      ? `<p class="text-sm text-emerald-700 font-bold py-4 text-center">만점입니다! 오답 문항이 없습니다.</p>`
      : an.wrongItems.map(({ q, ans }) => `
        <div class="p-3 rounded-xl border border-rose-200 bg-rose-50/40 flex flex-wrap items-start justify-between gap-2 text-xs">
          <div class="space-y-1 flex-1 min-w-[240px]">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="px-2 py-0.5 rounded bg-rose-600 text-white font-bold">${q.no}번 (-${q.pts}점)</span>
              <span class="px-2 py-0.5 rounded bg-sky-100 text-sky-800 font-bold">${HubUI.escapeHtml(q.branch || q.course)}</span>
              <span class="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700 font-semibold">${HubUI.escapeHtml(q.qType)}</span>
              <span class="font-bold text-slate-800">${HubUI.escapeHtml(q.unit1)} · ${HubUI.escapeHtml(q.unit2)}</span>
              ${ans.wrongReason ? `<span class="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-bold">${HubUI.escapeHtml(ans.wrongReason)}</span>` : ''}
            </div>
            <p class="text-slate-700"><b>출제의도:</b> ${HubUI.escapeHtml(q.intent)}</p>
            <p class="text-indigo-700 font-semibold"><i class="fa-solid fa-key mr-1"></i>${HubUI.escapeHtml(q.keywords)}</p>
          </div>
          <div class="flex items-center gap-1.5">
            <span class="text-slate-500">정답 ${q.ansSymbol || q.ans}${ans.selectedChoice !== null && ans.selectedChoice !== undefined ? ` (입력 ${isShortAnswer(q) ? ans.selectedChoice : (CHOICE_SYMBOLS[ans.selectedChoice] || ans.selectedChoice)})` : ''}</span>
            ${q.qUrl ? `<a href="${HubUI.escapeHtml(q.qUrl)}" target="_blank" rel="noopener noreferrer" class="px-2 py-1 rounded bg-white border border-slate-300 font-bold">문제지</a>` : ''}
            ${q.aUrl ? `<a href="${HubUI.escapeHtml(q.aUrl)}" target="_blank" rel="noopener noreferrer" class="px-2 py-1 rounded bg-white border border-slate-300 font-bold">해설지</a>` : ''}
          </div>
        </div>
      `).join('');
  }

  function renderSubjectLens(subject, an) {
    const titleEl = document.getElementById('saga-lens-title');
    const bodyEl = document.getElementById('saga-lens-body');
    const card = (title, main, sub, tone = 'bg-slate-50 border-slate-200') =>
      `<div class="p-3 rounded-xl border ${tone}"><div class="text-[11px] font-bold text-slate-500">${title}</div><div class="text-base font-black text-slate-900 mt-1 tabular-nums">${main}</div><div class="text-[11px] text-slate-500 mt-0.5">${sub}</div></div>`;

    if (subject === '영어') {
      titleEl.textContent = '🎧 영어 전용 렌즈 (듣기 1~17 vs 독해 18~45 분리)';
      const L = an.lens.engListening, R = an.lens.engReading;
      const lr = L.total ? Math.round((L.correct / L.total) * 100) : null;
      const rr = R.total ? Math.round((R.correct / R.total) * 100) : null;
      const bk = an.qtypes.find(q => q.name.includes('빈칸')) || { rate: '-', lossPts: 0 };
      bodyEl.innerHTML =
        card('듣기·말하기 (1~17)', lr !== null ? `${lr}% (${L.score}/${L.max}점)` : '미응시', L.total ? `정답 ${L.correct}/${L.total}` : '독해 전용 응시', lr !== null && lr < 90 ? 'bg-amber-50 border-amber-200' : 'bg-emerald-50/50 border-emerald-200') +
        card('읽기·쓰기 (18~45)', rr !== null ? `${rr}% (${R.score}/${R.max}점)` : '미응시', R.total ? `정답 ${R.correct}/${R.total}` : '-', 'bg-indigo-50/50 border-indigo-200') +
        card('핵심 변별 (빈칸 추론)', bk.rate !== '-' ? `${bk.rate}%` : '-', bk.lossPts ? `실점 -${bk.lossPts}점` : '실점 없음', bk.lossPts > 0 ? 'bg-rose-50 border-rose-200' : 'bg-slate-50 border-slate-200');
    } else if (subject === '수학') {
      titleEl.textContent = '📐 수학 전용 렌즈 (번호 구간별 · 객관식 vs 단답형)';
      const b = an.lens.mathBasic, s = an.lens.mathSemi, sh = an.lens.mathShort;
      bodyEl.innerHTML =
        card('1~11번 (기본)', b.total ? `${Math.round((b.correct / b.total) * 100)}%` : '-', `정답 ${b.correct}/${b.total} · -${b.loss}점`, b.loss > 0 ? 'bg-amber-50 border-amber-200' : 'bg-emerald-50/50 border-emerald-200') +
        card('12~21번 (중·준킬러)', s.total ? `${Math.round((s.correct / s.total) * 100)}%` : '-', `정답 ${s.correct}/${s.total} · -${s.loss}점`, 'bg-indigo-50/50 border-indigo-200') +
        card('22~30번 (단답형)', sh.total ? `${Math.round((sh.correct / sh.total) * 100)}%` : '-', `정답 ${sh.correct}/${sh.total} · -${sh.loss}점`, sh.loss >= 8 ? 'bg-rose-50 border-rose-200' : 'bg-slate-50 border-slate-200');
    } else if (subject === '국어') {
      titleEl.textContent = '📖 국어 전용 렌즈 (화법과 언어 · 독서와 작문 · 문학)';
      const areas = ['화법과 언어', '독서와 작문', '문학'];
      bodyEl.innerHTML = areas.map(a => {
        const v = an.lens.korArea[a] || { total: 0, correct: 0, loss: 0 };
        const rt = v.total ? Math.round((v.correct / v.total) * 100) : '-';
        return card(a, rt !== '-' ? `${rt}%` : '-', `정답 ${v.correct}/${v.total} · -${v.loss}점`, v.loss >= 6 ? 'bg-rose-50 border-rose-200' : 'bg-slate-50 border-slate-200');
      }).join('');
    } else {
      titleEl.textContent = `🔬 ${subject} 전용 렌즈 (기본 vs 2.5점 변별 · 자료분석)`;
      const qtData = an.qtypes.find(q => q.name === '자료 분석형') || { rate: '-', lossPts: 0 };
      bodyEl.innerHTML =
        card('1.5 / 2.0점 기본', `${an.basicRate}%`, `정답 ${an.basicCorrect}/${an.basicTotal}`, 'bg-emerald-50/50 border-emerald-200') +
        card('2.5점 고배점 변별', `${an.highRate}%`, `정답 ${an.highCorrect}/${an.highTotal}`, an.highRate < 65 ? 'bg-rose-50 border-rose-200' : 'bg-indigo-50/50 border-indigo-200') +
        card('자료 분석형', qtData.rate !== '-' ? `${qtData.rate}%` : '-', qtData.lossPts ? `실점 -${qtData.lossPts}점` : '실점 없음', 'bg-slate-50 border-slate-200');
    }
  }

  // ==========================================================================
  // 5. [SUB TAB 3] 과목 누적 분석 + Curri:Fit 5과목 근거 배지 브릿지
  // ==========================================================================
  function computeCumulative(studentId, subject, excludeUnlearned = false) {
    const recs = getStudentRecords(studentId, subject);
    if (!recs.length) return null;

    const meta = getMeta(subject);
    const domainMap = {}, qtypeMap = {}, reasonMap = {}, keywordMap = {}, branchMap = {};
    const trend = [];
    let totalQ = 0, totalCorrect = 0, sumRate = 0, sumScore = 0;

    recs.forEach(r => {
      const qs = getQuestionsForExam(r.subject, r.examCode);
      let recScore = 0, recMax = 0;
      qs.forEach(q => {
        const ans = r.answers ? r.answers[q.no] : null;
        if (!ans || ans.isCorrect === null || ans.isCorrect === undefined) return;
        const ok = ans.isCorrect === true;
        if (!ok && excludeUnlearned && ans.wrongReason === '미학습 단원') return;

        totalQ++;
        recMax += q.pts;
        if (ok) {
          totalCorrect++;
          recScore += q.pts;
        } else {
          const rsn = ans.wrongReason || '미분류';
          reasonMap[rsn] = (reasonMap[rsn] || 0) + 1;
          if (q.keywords) {
            q.keywords.split(',').map(k => k.trim()).filter(Boolean).forEach(kw => {
              keywordMap[kw] = (keywordMap[kw] || 0) + 1;
            });
          }
        }

        let dKey = subject === '통합과학' ? `${q.branch} (${q.unit1})` : (subject === '국어' ? `${q.branch} · ${q.unit1}` : q.unit1);
        if (!domainMap[dKey]) domainMap[dKey] = { total: 0, correct: 0, lossPts: 0 };
        domainMap[dKey].total++;
        if (ok) domainMap[dKey].correct++; else domainMap[dKey].lossPts = +(domainMap[dKey].lossPts + q.pts).toFixed(1);

        const bKey = q.branch || q.course || q.unit1;
        if (!branchMap[bKey]) branchMap[bKey] = { total: 0, correct: 0, lossPts: 0 };
        branchMap[bKey].total++;
        if (ok) branchMap[bKey].correct++; else branchMap[bKey].lossPts = +(branchMap[bKey].lossPts + q.pts).toFixed(1);

        if (!qtypeMap[q.qType]) qtypeMap[q.qType] = { total: 0, correct: 0, lossPts: 0 };
        qtypeMap[q.qType].total++;
        if (ok) qtypeMap[q.qType].correct++; else qtypeMap[q.qType].lossPts = +(qtypeMap[q.qType].lossPts + q.pts).toFixed(1);
      });

      const rate = recMax > 0 ? +((recScore / recMax) * 100).toFixed(1) : 0;
      sumRate += rate;
      sumScore += recScore;
      trend.push({ label: `${r.examCode}${r.isPartial ? '(부)' : ''}`, rate, score: +recScore.toFixed(1) });
    });

    const domains = Object.entries(domainMap).map(([name, v]) => ({
      name, total: v.total, correct: v.correct, lossPts: v.lossPts,
      rate: v.total ? Math.round((v.correct / v.total) * 100) : 0
    })).sort((a, b) => b.lossPts - a.lossPts);

    const qtypes = Object.entries(qtypeMap).map(([name, v]) => ({
      name, total: v.total, correct: v.correct, lossPts: v.lossPts,
      rate: v.total ? Math.round((v.correct / v.total) * 100) : 0
    }));

    const topKeywords = Object.entries(keywordMap).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([kw, cnt]) => ({ kw, cnt }));
    const topReason = Object.entries(reasonMap).sort((a, b) => b[1] - a[1])[0];

    return {
      meta, examCount: recs.length, totalQ, totalCorrect,
      avgRate: +(sumRate / recs.length).toFixed(1),
      avgScore: +(sumScore / recs.length).toFixed(1),
      trend, domains, branchMap, qtypes, reasonMap, topKeywords,
      topReason: topReason ? `${topReason[0]} (${topReason[1]}회)` : '오답 없음'
    };
  }

  // [허브 시너지] Curri:Fit 2028용 5과목 취약점 + 근거 배지 자동 추출
  function getDetailedSignalsForCurri(studentId) {
    const signals = { '공통국어': [], '공통수학': [], '영어': [], '통합사회': [], '통합과학': [] };
    const evidence = { '공통국어': {}, '공통수학': {}, '영어': {}, '통합사회': {}, '통합과학': {} };
    const gradeHints = {};
    if (!studentId) return { signals, evidence, gradeHints };

    const addSig = (cSubj, tag, reason) => {
      if (!signals[cSubj].includes(tag)) signals[cSubj].push(tag);
      evidence[cSubj][tag] = reason;
    };

    // 1) 국어
    const kor = computeCumulative(studentId, '국어', true);
    if (kor) {
      gradeHints['공통국어'] = { grade5: HubStore.scoreToGrade5(kor.avgRate, '국어'), note: `진단 ${kor.examCount}회 평균 ${kor.avgRate}%` };
      const b = kor.branchMap;
      if (b['독서와 작문'] && b['독서와 작문'].lossPts >= 6) addSig('공통국어', '독서·구조독해', `독서·작문 누적 -${b['독서와 작문'].lossPts}점`);
      if (b['문학'] && b['문학'].lossPts >= 6) addSig('공통국어', '문학선지판별', `문학 누적 -${b['문학'].lossPts}점`);
      if (b['화법과 언어'] && b['화법과 언어'].lossPts >= 4) addSig('공통국어', '화법과언어(문법)', `화법과 언어 누적 -${b['화법과 언어'].lossPts}점`);
      if (kor.reasonMap['시간 부족'] >= 2) addSig('공통국어', '시간부족·실전풀이', `시간 부족 오답 ${kor.reasonMap['시간 부족']}문항`);
      if (kor.avgRate < 65) addSig('공통국어', '개념·입문부족', `국어 누적 득점률 ${kor.avgRate}%`);
    }

    // 2) 수학
    const mat = computeCumulative(studentId, '수학', true);
    if (mat) {
      gradeHints['공통수학'] = { grade5: HubStore.scoreToGrade5(mat.avgRate, '수학'), note: `진단 ${mat.examCount}회 평균 ${mat.avgRate}%` };
      const hiQt = mat.qtypes.filter(q => q.name.includes('고난도'));
      const hiLoss = hiQt.reduce((a, b) => a + b.lossPts, 0);
      if (hiLoss >= 12) addSig('공통수학', '4점·준킬러돌파', `4점 고난도 누적 -${hiLoss}점`);
      if (mat.avgRate < 60) addSig('공통수학', '기초·노베이스', `수학 누적 득점률 ${mat.avgRate}%`);
      else if (mat.avgRate < 80) addSig('공통수학', '실전개념정립', `수학 누적 득점률 ${mat.avgRate}%`);
    }

    // 3) 영어
    const eng = computeCumulative(studentId, '영어', true);
    if (eng) {
      gradeHints['영어'] = { grade5: HubStore.scoreToGrade5(eng.avgRate, '영어'), note: `진단 ${eng.examCount}회 평균 ${eng.avgRate}%` };
      if (eng.branchMap['듣기·말하기'] && eng.branchMap['듣기·말하기'].lossPts >= 4) {
        addSig('영어', '듣기실수', `듣기 누적 -${eng.branchMap['듣기·말하기'].lossPts}점`);
      }
      const blankQt = eng.qtypes.find(q => q.name.includes('빈칸'));
      const structQt = eng.qtypes.find(q => q.name.includes('간접쓰기'));
      const logicLoss = (blankQt?.lossPts || 0) + (structQt?.lossPts || 0);
      if (logicLoss >= 6) addSig('영어', '논리독해·빈순삽', `빈칸·순삽 누적 -${logicLoss}점`);
      const gramQt = eng.qtypes.find(q => q.name.includes('어법'));
      if (gramQt && gramQt.lossPts >= 3) addSig('영어', '구문·긴문장해석', `어법·어휘 누적 -${gramQt.lossPts}점`);
      if (eng.avgRate < 65) addSig('영어', '노베기초·문법', `영어 누적 득점률 ${eng.avgRate}%`);
    }

    // 4) 통합사회
    const soc = computeCumulative(studentId, '통합사회', true);
    if (soc) {
      gradeHints['통합사회'] = { grade5: HubStore.scoreToGrade5(soc.avgRate, '국어'), note: `진단 ${soc.examCount}회 평균 ${soc.avgRate}%` };
      const qtData = soc.qtypes.find(q => q.name === '자료 분석형');
      if (qtData && qtData.rate < 75) addSig('통합사회', '경제·도표자료분석', `자료분석 정답률 ${qtData.rate}% (-${qtData.lossPts}점)`);
      if (soc.domains.some(d => (d.name.includes('정의') || d.name.includes('문화')) && d.rate < 75)) {
        addSig('통합사회', '윤리·심화선지', '정의·문화 영역 정답률 75% 미만');
      }
      if (soc.avgRate < 70) addSig('통합사회', '기초개념·암기부담', `통사 누적 득점률 ${soc.avgRate}%`);
    }

    // 5) 통합과학
    const sci = computeCumulative(studentId, '통합과학', true);
    if (sci) {
      gradeHints['통합과학'] = { grade5: HubStore.scoreToGrade5(sci.avgRate, '국어'), note: `진단 ${sci.examCount}회 평균 ${sci.avgRate}%` };
      const phy = sci.branchMap['물리학'], chm = sci.branchMap['화학'];
      const pcLoss = (phy?.lossPts || 0) + (chm?.lossPts || 0);
      if (pcLoss >= 4) addSig('통합과학', '물화·역학화학취약', `물리·화학 누적 -${pcLoss}점`);
      const qtData = sci.qtypes.find(q => q.name === '자료 분석형');
      if (qtData && qtData.rate < 75) addSig('통합과학', '자료해석·실험탐구', `자료분석 정답률 ${qtData.rate}%`);
      if (sci.avgRate < 70) addSig('통합과학', '노베기초·용어독해', `통과 누적 득점률 ${sci.avgRate}%`);
    }

    return { signals, evidence, gradeHints };
  }

  // 기존 호환 래퍼
  function getWeaknessSignalsForCurri(studentId) {
    return getDetailedSignalsForCurri(studentId).signals;
  }

  function goToCurriWithBridge() {
    HubApp.switchWorkspace('curri');
    if (global.CurriMod && typeof global.CurriMod.autoPrefillFromHub === 'function') {
      global.CurriMod.autoPrefillFromHub();
    }
  }

  function setCumSubject(subj) {
    state.cumSubject = subj;
    document.querySelectorAll('.saga-cum-btn').forEach(b => {
      b.className = b.dataset.sagaCum === subj
        ? 'saga-cum-btn px-3 py-1.5 rounded-xl text-xs font-bold bg-indigo-600 text-white transition'
        : 'saga-cum-btn px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 text-slate-700 hover:bg-slate-200 transition';
    });
    renderCumulativeTab();
  }

  function setExcludeUnlearned(checked) {
    state.excludeUnlearned = Boolean(checked);
    renderCumulativeTab();
  }

  function renderCumulativeTab() {
    const stu = HubStore.getActiveStudent();
    const data = stu ? computeCumulative(stu.id, state.cumSubject, state.excludeUnlearned) : null;
    const emptyEl = document.getElementById('saga-cum-empty');
    const contentEl = document.getElementById('saga-cum-content');
    if (!emptyEl || !contentEl) return;

    if (!data) {
      emptyEl.classList.remove('hidden');
      contentEl.classList.add('hidden');
      return;
    }
    emptyEl.classList.add('hidden');
    contentEl.classList.remove('hidden');

    document.getElementById('saga-cum-exams').textContent = `${data.examCount}회차 · ${data.totalQ}문항`;
    document.getElementById('saga-cum-avg').textContent = `${data.avgRate}% (${data.avgScore}점)`;
    document.getElementById('saga-cum-reason').textContent = data.topReason;

    const trEl = document.getElementById('saga-cum-trend');
    if (data.trend.length >= 2) {
      const diff = +(data.trend[data.trend.length - 1].rate - data.trend[data.trend.length - 2].rate).toFixed(1);
      trEl.textContent = diff > 0 ? `+${diff}%p 상승` : (diff < 0 ? `${diff}%p 하락` : '변동 없음');
      trEl.className = `text-xl font-black mt-1 ${diff > 0 ? 'text-emerald-600' : (diff < 0 ? 'text-rose-600' : 'text-slate-700')}`;
    } else {
      trEl.textContent = '2회 이상 응시 시 표시';
      trEl.className = 'text-xs font-bold text-slate-400 mt-2';
    }

    destroyChart('cumTrend');
    state.charts.cumTrend = new Chart(document.getElementById('saga-chart-c-trend'), {
      type: 'line',
      data: {
        labels: data.trend.map(t => t.label),
        datasets: [{ label: '득점률 (%)', data: data.trend.map(t => t.rate), borderColor: '#4f46e5', backgroundColor: 'rgba(79,70,229,0.12)', fill: true, tension: 0.25, pointRadius: 4.5 }]
      },
      options: { responsive: true, maintainAspectRatio: false, scales: { y: { beginAtZero: true, max: 100 } } }
    });

    destroyChart('cumQtype');
    state.charts.cumQtype = new Chart(document.getElementById('saga-chart-c-qtype'), {
      type: 'bar',
      data: {
        labels: data.qtypes.map(q => q.name.length > 11 ? q.name.slice(0, 11) + '…' : q.name),
        datasets: [{ label: '정답률 (%)', data: data.qtypes.map(q => q.rate), backgroundColor: data.qtypes.map(q => q.rate >= 80 ? '#10b981' : (q.rate >= 60 ? '#6366f1' : '#ef4444')), borderRadius: 6 }]
      },
      options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, scales: { x: { beginAtZero: true, max: 100 } }, plugins: { legend: { display: false } } }
    });

    destroyChart('cumReason');
    const rEnt = Object.entries(data.reasonMap);
    state.charts.cumReason = new Chart(document.getElementById('saga-chart-c-reason'), {
      type: 'doughnut',
      data: {
        labels: rEnt.length ? rEnt.map(x => x[0]) : ['오답 없음'],
        datasets: [{ data: rEnt.length ? rEnt.map(x => x[1]) : [1], backgroundColor: rEnt.length ? ['#ef4444', '#f59e0b', '#6366f1', '#10b981', '#64748b'] : ['#10b981'] }]
      },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, font: { size: 10 } } } } }
    });

    document.getElementById('saga-cum-mastery-tbody').innerHTML = data.domains.map(d => {
      const badge = d.rate >= 80
        ? `<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-[11px]">🟢 안정</span>`
        : (d.rate >= 60 ? `<span class="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold text-[11px]">🟡 주의</span>` : `<span class="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 font-bold text-[11px]">🔴 집중보완</span>`);
      return `<tr>
        <td class="py-2 px-3 font-semibold text-slate-800">${HubUI.escapeHtml(d.name)}</td>
        <td class="py-2 px-2 text-center text-slate-600">${d.total}</td>
        <td class="py-2 px-2 text-center font-bold">${d.correct}</td>
        <td class="py-2 px-2 text-center font-black ${d.rate < 60 ? 'text-rose-600' : 'text-indigo-700'}">${d.rate}%</td>
        <td class="py-2 px-2 text-right font-bold text-rose-600 tabular-nums">${d.lossPts > 0 ? `-${d.lossPts}점` : '0'}</td>
        <td class="py-2 px-3 text-center">${badge}</td>
      </tr>`;
    }).join('');

    const kwEl = document.getElementById('saga-cum-keywords');
    kwEl.innerHTML = !data.topKeywords.length
      ? `<p class="text-xs text-slate-400 py-4 text-center">반복 오답 키워드가 없습니다.</p>`
      : data.topKeywords.map((it, idx) => `
        <div class="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs">
          <span class="font-bold text-slate-800"><span class="text-rose-600 mr-1.5">${idx + 1}.</span>${HubUI.escapeHtml(it.kw)}</span>
          <span class="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 font-bold">${it.cnt}회</span>
        </div>
      `).join('');
  }

  // ==========================================================================
  // 6. [SUB TAB 4] 학습 상담 리포트 (A4 세로 정밀 인쇄 & 카톡 요약)
  // ==========================================================================
  function setReportSubject(val) {
    state.reportSubject = val;
    renderReportTab();
  }

  function saveCounselorNote(val) {
    const stu = HubStore.getActiveStudent();
    if (!stu) return;
    stu.saga = stu.saga || { targetScore: 45, counselorNote: '' };
    stu.saga.counselorNote = val;
    HubStore.save();
  }

  function buildReportSections(stu) {
    const subjects = state.reportSubject === 'ALL' ? DIAG_SUBJECTS : [state.reportSubject];
    const sections = [];
    subjects.forEach(subj => {
      const data = computeCumulative(stu.id, subj, false);
      if (!data) return;
      const roiTop3 = data.domains.filter(d => d.lossPts > 0).slice(0, 3);
      const strongest = [...data.domains].sort((a, b) => b.rate - a.rate)[0];
      const weakQtype = [...data.qtypes].sort((a, b) => a.rate - b.rate)[0];
      sections.push({ subj, data, roiTop3, strongest, weakQtype });
    });
    return sections;
  }

  function renderReportTab() {
    const stu = HubStore.getActiveStudent();
    const bodyEl = document.getElementById('saga-rpt-body');
    const noteEl = document.getElementById('saga-counselor-note');
    if (!bodyEl) return;

    if (!stu) {
      document.getElementById('saga-rpt-student').textContent = '선택된 학생 없음';
      document.getElementById('saga-rpt-date').textContent = '';
      bodyEl.innerHTML = `<p class="text-sm text-slate-500 py-6 text-center">상단에서 정식 학생을 선택해 주세요.</p>`;
      return;
    }

    document.getElementById('saga-rpt-student').textContent = `${stu.name} (${stu.grade} · ${stu.track})`;
    document.getElementById('saga-rpt-date').textContent = `리포트 발행일: ${new Date().toISOString().slice(0, 10)}`;
    if (noteEl) noteEl.value = stu.saga?.counselorNote || '';

    const sections = buildReportSections(stu);
    if (!sections.length) {
      bodyEl.innerHTML = `<p class="text-sm text-slate-500 py-6 text-center">분석할 진단 기록이 없습니다. [1. 5과목 채점 입력]에서 기록을 저장해 주세요.</p>`;
      return;
    }

    bodyEl.innerHTML = sections.map(sec => {
      const kws = sec.data.topKeywords.slice(0, 5).map(k => k.kw).join(', ') || '없음';
      const roiText = sec.roiTop3.length
        ? sec.roiTop3.map((d, i) => `${i + 1}) ${d.name} (-${d.lossPts}점, ${d.rate}%)`).join(' / ')
        : '실점 영역 없음';
      return `
        <div class="print-block border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3 bg-slate-50/40">
          <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
            <h3 class="text-base font-black text-slate-900">${sec.subj} 누적 정밀진단 (${sec.data.examCount}회 · 평균 득점률 ${sec.data.avgRate}%)</h3>
            <span class="text-xs font-bold px-2.5 py-0.5 rounded-full bg-indigo-100 text-indigo-800">평균 ${sec.data.avgScore}점 / ${sec.data.meta.maxScore}점</span>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div class="bg-white p-3 rounded-xl border border-slate-200">
              <p class="font-extrabold text-emerald-700 mb-1"><i class="fa-solid fa-thumbs-up mr-1"></i>강점 영역</p>
              <p class="text-slate-700 font-semibold">${sec.strongest ? `${HubUI.escapeHtml(sec.strongest.name)} (${sec.strongest.rate}%)` : '-'}</p>
            </div>
            <div class="bg-white p-3 rounded-xl border border-slate-200">
              <p class="font-extrabold text-rose-700 mb-1"><i class="fa-solid fa-fire mr-1"></i>최우선 공략 영역 (실점 ROI)</p>
              <p class="text-slate-700 font-semibold">${HubUI.escapeHtml(roiText)}</p>
            </div>
          </div>
          <div class="text-xs text-slate-700 space-y-1.5 leading-relaxed bg-white p-3.5 rounded-xl border border-slate-200">
            <p><b>1. 취약 출제형태:</b> <span class="font-bold text-indigo-700">${sec.weakQtype ? HubUI.escapeHtml(sec.weakQtype.name) : '-'}</span> (정답률 ${sec.weakQtype ? sec.weakQtype.rate : 0}%, 누적 -${sec.weakQtype ? sec.weakQtype.lossPts : 0}점)</p>
            <p><b>2. 최다 오답 원인:</b> ${HubUI.escapeHtml(sec.data.topReason)}</p>
            <p><b>3. 최우선 복습 키워드:</b> <span class="font-bold text-rose-700">${HubUI.escapeHtml(kws)}</span></p>
          </div>
        </div>
      `;
    }).join('');
  }

  function copyKakaoReport() {
    const stu = HubStore.getActiveStudent();
    if (!stu) { HubUI.toast('학생을 먼저 선택해 주세요.', 'error'); return; }
    const sections = buildReportSections(stu);
    if (!sections.length) { HubUI.toast('복사할 진단 기록이 없습니다.', 'error'); return; }

    const lines = [`[5과목 모의고사 정밀진단 리포트] ${stu.name} (${stu.grade} · ${stu.track})`];
    sections.forEach(sec => {
      const kws = sec.data.topKeywords.slice(0, 5).map(k => k.kw).join(', ') || '없음';
      lines.push('', `▶ ${sec.subj} (${sec.data.examCount}회 누적 평균 득점률 ${sec.data.avgRate}% · ${sec.data.avgScore}점)`);
      if (sec.roiTop3.length) lines.push(`- 최우선 보완(실점): ${sec.roiTop3[0].name} (-${sec.roiTop3[0].lossPts}점)`);
      if (sec.weakQtype) lines.push(`- 취약 출제형태: ${sec.weakQtype.name} (${sec.weakQtype.rate}%)`);
      lines.push(`- 핵심 복습 키워드: ${kws}`);
    });
    const note = (stu.saga?.counselorNote || '').trim();
    if (note) lines.push('', '▶ 상담 종합 소견', note);
    HubUI.copyText(lines.join('\n'), '카톡·문자용 5과목 진단 요약이 복사되었습니다.');
  }

  function printReport() {
    if (state.subTab !== 'report') switchSubTab('report');
    setTimeout(() => HubPrint.printWorkspace('saga', 'portrait'), 100);
  }

  // ==========================================================================
  // 7. [SUB TAB 5] 860문항 DB 열람 및 신규 문항 추가
  // ==========================================================================
  function renderDBViewer() {
    const tbody = document.getElementById('saga-db-tbody');
    const cntEl = document.getElementById('saga-db-count');
    if (!tbody) return;
    const subj = document.getElementById('saga-db-subj')?.value || 'ALL';
    const exam = document.getElementById('saga-db-exam')?.value || 'ALL';
    const q = (document.getElementById('saga-db-search')?.value || '').trim().toLowerCase();

    let items = getAllQuestions();
    if (subj !== 'ALL') items = items.filter(x => x.subject === subj);
    if (exam !== 'ALL') items = items.filter(x => x.examCode === exam);
    if (q) {
      items = items.filter(x =>
        (x.keywords || '').toLowerCase().includes(q) ||
        (x.unit1 || '').toLowerCase().includes(q) ||
        (x.unit2 || '').toLowerCase().includes(q) ||
        (x.branch || '').toLowerCase().includes(q) ||
        (x.qType || '').toLowerCase().includes(q)
      );
    }

    if (cntEl) cntEl.textContent = `검색 결과: ${items.length}문항 (상위 150문항 표시)`;
    tbody.innerHTML = items.slice(0, 150).map(item => `
      <tr class="hover:bg-slate-50">
        <td class="py-1.5 px-2 font-bold">${HubUI.escapeHtml(item.subject)}</td>
        <td class="py-1.5 px-2 text-slate-600">${HubUI.escapeHtml(item.examCode)}</td>
        <td class="py-1.5 px-2 text-center font-bold">${item.no}</td>
        <td class="py-1.5 px-2 text-center">${item.pts}</td>
        <td class="py-1.5 px-2 text-center font-bold text-indigo-700">${item.ansSymbol || item.ans}</td>
        <td class="py-1.5 px-2">${HubUI.escapeHtml(item.branch || item.course)}</td>
        <td class="py-1.5 px-2">${HubUI.escapeHtml(item.unit1)} · <span class="text-slate-500">${HubUI.escapeHtml(item.unit2)}</span></td>
        <td class="py-1.5 px-2">${HubUI.escapeHtml(item.qType)}</td>
        <td class="py-1.5 px-2 text-slate-600">${HubUI.escapeHtml(item.keywords)}</td>
      </tr>
    `).join('');
  }

  function openAddQuestionModal() {
    const m = document.getElementById('saga-addq-modal');
    if (m) { m.classList.remove('hidden'); m.classList.add('flex'); }
  }

  function closeAddQuestionModal() {
    const m = document.getElementById('saga-addq-modal');
    if (m) { m.classList.add('hidden'); m.classList.remove('flex'); }
  }

  function handleAddQuestionSubmit(e) {
    e.preventDefault();
    const subject = document.getElementById('saga-nq-subject').value;
    const examCode = document.getElementById('saga-nq-code').value.trim();
    const examLabel = document.getElementById('saga-nq-label').value.trim();
    const no = parseInt(document.getElementById('saga-nq-no').value, 10);
    const pts = parseFloat(document.getElementById('saga-nq-pts').value);
    const ans = parseInt(document.getElementById('saga-nq-ans').value, 10);
    const branch = document.getElementById('saga-nq-branch').value.trim() || subject;
    const qType = document.getElementById('saga-nq-qtype').value.trim() || '기타';
    const unit1 = document.getElementById('saga-nq-unit1').value.trim();
    const unit2 = document.getElementById('saga-nq-unit2').value.trim() || '-';
    const keywords = document.getElementById('saga-nq-kw').value.trim() || '-';
    const shortQ = subject === '수학' && no >= 22;

    if (!getAllExams().some(x => x.code === examCode)) {
      HubStore.state.sagaCustomExams.push({ code: examCode, label: examLabel, year: 2027, grade: '고2', month: '' });
    }
    HubStore.state.sagaCustomQuestions.push({
      id: `CUSTOM-${subject}-${examCode}-${no}-${Date.now()}`,
      subject, examCode, no, pts, ans,
      ansSymbol: shortQ ? String(ans) : (CHOICE_SYMBOLS[ans] || String(ans)),
      answerType: shortQ ? 'short' : 'choice',
      branch, qType, matType: '-', course: branch,
      unit1, unit2, intent: `[출제의도] ${keywords}`, keywords, qUrl: '', aUrl: ''
    });

    HubStore.save();
    closeAddQuestionModal();
    populateExamDropdowns();
    renderDBViewer();
    HubUI.toast(`[${subject} ${examCode}] ${no}번 문항이 DB에 추가되었습니다.`);
  }

  // ==========================================================================
  // 8. 메인 렌더 엔트리 & 외부 인터페이스
  // ==========================================================================
  function render() {
    if (!state.mounted) mount();
    const stu = HubStore.getActiveStudent();
    const alertEl = document.getElementById('saga-no-student-alert');
    if (alertEl) alertEl.classList.toggle('hidden', Boolean(stu) || state.subTab === 'db');

    const engBtn = document.getElementById('saga-btn-eng-reading');
    if (engBtn) engBtn.classList.toggle('hidden', state.gradingSubject !== '영어');

    populateExamDropdowns();
    if (state.subTab === 'grading') { loadDraftFromExisting(); renderGradingTable(); }
    else if (state.subTab === 'session') renderSessionTab();
    else if (state.subTab === 'cumulative') renderCumulativeTab();
    else if (state.subTab === 'report') renderReportTab();
    else if (state.subTab === 'db') renderDBViewer();
  }

  global.SagaMod = {
    render,
    switchSubTab,
    setGradingSubject,
    setGradingExam,
    setGradingMode,
    onToggleSyncMogo,
    presetEnglishReadingOnly,
    markAllCorrect,
    resetDraft,
    saveGrading,
    setSelectedSession,
    deleteSelectedSession,
    setCumSubject,
    setExcludeUnlearned,
    setReportSubject,
    saveCounselorNote,
    copyKakaoReport,
    printReport,
    renderDBViewer,
    openAddQuestionModal,
    closeAddQuestionModal,
    goToCurriWithBridge,
    getWeaknessSignalsForCurri,
    getDetailedSignalsForCurri
  };
})(window);