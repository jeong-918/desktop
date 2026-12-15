/* ============================================================================
 * EduHub 2028 — [워크스페이스 1] 전과목 모의고사 성적관리 모듈 (Mogo)
 * 경로: desktop/hub/js/mod_mogo.js
 * ----------------------------------------------------------------------------
 * - 4종 차트(회차추이·과목누적·월별누적·시험구분) + 6과목 밸런스 레이더 차트
 * - 판단축(학생성적·초기성적선·목표점수선·전체평균·범례) 개별 ON/OFF
 * - 비정기 성적 입력(다과목/단일과목, 0.5점 단위 호환, 등급/표점/백분위 보조)
 * - CSV 양식 다운로드 / 일괄 업로드 / 전체 원장 내보내기
 * - A4 가로 정밀 벡터 인쇄 (1페이지 요약+차트 / 2페이지 성취표+이력+코멘트)
 * ============================================================================ */

(function (global) {
  'use strict';

  const state = {
    mounted: false,
    subTab: 'analytics',         // 'analytics' | 'entry' | 'students' | 'ledger'
    cohortMode: false,           // true면 전체 응시자 평균 종합 분석
    examTypeFilter: 'ALL',       // 'ALL' | 'REGULAR_ONLY' | '진단(기출)' | '교육청' | '평가원' | '사설' | '기타'
    reportMode: 'ROUND_TREND',   // 'ROUND_TREND' | 'SUBJECT_ACC' | 'MONTHLY_ACC' | 'EXAM_TYPE'
    chartSubject: 'AVG',         // 'AVG' | 'ALL_LINES' | '국어' ...
    entryMode: 'MULTI',          // 'MULTI' | 'SINGLE'
    vis: {
      student: true,
      initial: true,
      goal: true,
      cohort: true,
      legend: true
    },
    charts: {
      main: null,
      radar: null
    }
  };

  // ==========================================================================
  // 1. 도메인 계산 헬퍼
  // ==========================================================================
  function getExamSessionKey(rec) {
    return `${rec.date}|${rec.examType}|${rec.examTitle || rec.examType + ' 모의고사'}`;
  }

  function getExamTypeBadge(type) {
    const map = {
      '교육청': 'bg-blue-50 text-blue-700 border-blue-200',
      '평가원': 'bg-rose-50 text-rose-700 border-rose-200',
      '사설': 'bg-violet-50 text-violet-700 border-violet-200',
      '진단(기출)': 'bg-emerald-50 text-emerald-700 border-emerald-200',
      '기타': 'bg-slate-100 text-slate-700 border-slate-200'
    };
    return `<span class="px-2 py-0.5 rounded-md text-[11px] font-bold border ${map[type] || map['기타']}">${HubUI.escapeHtml(type)}</span>`;
  }

  function getStudentGoal(stu, subj) {
    const goals = (stu && stu.mogo && stu.mogo.goals) ? stu.mogo.goals : HubStore.DEFAULT_GOALS;
    if (subj === 'AVG') {
      const sum = HubStore.SUBJECTS_6.reduce((a, s) => a + Number(goals[s] ?? HubStore.DEFAULT_GOALS[s]), 0);
      return +(sum / HubStore.SUBJECTS_6.length).toFixed(1);
    }
    return Number(goals[subj] ?? HubStore.DEFAULT_GOALS[subj]);
  }

  function hasValidInitial(stu) {
    if (!stu || !stu.mogo || !stu.mogo.initialRecord || !stu.mogo.initialRecord.scores) return false;
    return HubStore.SUBJECTS_6.some(s => {
      const e = stu.mogo.initialRecord.scores[s];
      return e && e.score !== null && e.score !== undefined && e.score !== '';
    });
  }

  function getStudentInitialScore(stu, subj) {
    if (!hasValidInitial(stu)) return null;
    const scObj = stu.mogo.initialRecord.scores;
    if (subj === 'AVG') {
      const vals = HubStore.SUBJECTS_6.map(s => scObj[s]?.score).filter(v => v !== null && v !== undefined && v !== '');
      if (!vals.length) return null;
      return +(vals.reduce((a, b) => a + Number(b), 0) / vals.length).toFixed(1);
    }
    const e = scObj[subj];
    if (!e || e.score === null || e.score === undefined || e.score === '') return null;
    return Number(e.score);
  }

  function getStudentInitialGrade(stu, subj) {
    if (!hasValidInitial(stu)) return null;
    const e = stu.mogo.initialRecord.scores[subj];
    return e && e.grade ? Number(e.grade) : null;
  }

  function getFilteredRecords() {
    const all = HubStore.state.mogoScores || [];
    if (!state.examTypeFilter || state.examTypeFilter === 'ALL') return all;
    if (state.examTypeFilter === 'REGULAR_ONLY') return all.filter(r => r.examType !== '진단(기출)');
    return all.filter(r => r.examType === state.examTypeFilter);
  }

  function getCohortAvgForSession(sessionKey, subjFilter, allFiltered) {
    const sRecs = allFiltered.filter(r => getExamSessionKey(r) === sessionKey);
    const list = subjFilter === 'AVG' ? sRecs : sRecs.filter(r => r.subject === subjFilter);
    if (!list.length) return null;
    return +(list.reduce((a, b) => a + Number(b.score), 0) / list.length).toFixed(1);
  }

  function destroyCharts() {
    if (state.charts.main) {
      state.charts.main.destroy();
      state.charts.main = null;
    }
    if (state.charts.radar) {
      state.charts.radar.destroy();
      state.charts.radar = null;
    }
  }

  // ==========================================================================
  // 2. 워크스페이스 마운트 (HTML 스켈레톤 1회 생성)
  // ==========================================================================
  function mount() {
    const root = document.getElementById('ws-mogo');
    if (!root) return;

    root.innerHTML = `
      <!-- 서브 탭 바 (.no-print) -->
      <div class="no-print mb-5 flex flex-wrap items-center justify-between gap-3">
        <div class="inline-flex items-center gap-1 bg-slate-200/70 p-1 rounded-xl overflow-x-auto max-w-full">
          <button type="button" data-mogo-tab="analytics" onclick="MogoMod.switchSubTab('analytics')"
            class="mogo-sub-tab sub-tab-btn active px-3.5 py-2 rounded-lg text-xs font-bold text-slate-600 whitespace-nowrap transition flex items-center gap-1.5">
            <i class="fa-solid fa-chart-pie"></i><span>성적 분석 &amp; 리포트</span>
          </button>
          <button type="button" data-mogo-tab="entry" onclick="MogoMod.switchSubTab('entry')"
            class="mogo-sub-tab sub-tab-btn px-3.5 py-2 rounded-lg text-xs font-bold text-slate-600 whitespace-nowrap transition flex items-center gap-1.5">
            <i class="fa-solid fa-pen-to-square"></i><span>비정기 성적 입력</span>
          </button>
          <button type="button" data-mogo-tab="students" onclick="MogoMod.switchSubTab('students')"
            class="mogo-sub-tab sub-tab-btn px-3.5 py-2 rounded-lg text-xs font-bold text-slate-600 whitespace-nowrap transition flex items-center gap-1.5">
            <i class="fa-solid fa-users"></i><span>학생 명부 &amp; 성장현황</span>
          </button>
          <button type="button" data-mogo-tab="ledger" onclick="MogoMod.switchSubTab('ledger')"
            class="mogo-sub-tab sub-tab-btn px-3.5 py-2 rounded-lg text-xs font-bold text-slate-600 whitespace-nowrap transition flex items-center gap-1.5">
            <i class="fa-solid fa-table-list"></i><span>전체 성적 원장</span>
          </button>
        </div>

        <div class="flex items-center gap-2">
          <button type="button" onclick="MogoMod.printReport()"
            class="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-sm transition flex items-center gap-1.5">
            <i class="fa-solid fa-print"></i><span>A4 가로 리포트 인쇄 / PDF</span>
          </button>
        </div>
      </div>

      <!-- ==================== [SUB TAB 1] 성적 분석 & 리포트 ==================== -->
      <div id="mogo-pane-analytics" class="mogo-pane space-y-5">
        <!-- 상단 필터 & 판단축 ON/OFF 컨트롤 바 (.no-print) -->
        <div class="no-print hub-card p-4 space-y-3.5">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="flex flex-wrap items-center gap-2.5">
              <div class="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs font-bold">
                <button type="button" id="mogo-scope-student" onclick="MogoMod.setCohortMode(false)"
                  class="px-3 py-1.5 rounded-lg bg-white text-indigo-700 shadow-sm transition">👤 선택 학생 분석</button>
                <button type="button" id="mogo-scope-cohort" onclick="MogoMod.setCohortMode(true)"
                  class="px-3 py-1.5 rounded-lg text-slate-600 hover:text-slate-900 transition">📊 응시자 전체 평균</button>
              </div>

              <select id="mogo-exam-type-filter" onchange="MogoMod.setExamTypeFilter(this.value)"
                class="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 outline-none focus:border-indigo-600">
                <option value="ALL">전체 시험 (정기 + 진단기출 포함)</option>
                <option value="REGULAR_ONLY">정기 모의고사만 (진단기출 제외)</option>
                <option value="진단(기출)">정밀진단(기출) 기록만</option>
                <option value="교육청">교육청 모의고사만</option>
                <option value="평가원">평가원 모의고사만</option>
                <option value="사설">사설 모의고사만</option>
                <option value="기타">기타 시험만</option>
              </select>
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <button type="button" onclick="HubApp.openStudentModal(HubStore.getActiveStudent())" id="mogo-btn-edit-goal"
                class="px-3 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold transition flex items-center gap-1.5">
                <i class="fa-solid fa-sliders text-indigo-600"></i><span>목표·초기성적 수정</span>
              </button>
              <button type="button" onclick="MogoMod.switchSubTab('entry')"
                class="px-3 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold transition flex items-center gap-1.5">
                <i class="fa-solid fa-plus"></i><span>성적 빠른 추가</span>
              </button>
            </div>
          </div>

          <!-- 시각화 판단축 ON/OFF -->
          <div class="pt-3 border-t border-slate-100 flex flex-wrap items-center gap-2 text-xs">
            <span class="font-bold text-slate-500 mr-1"><i class="fa-solid fa-eye text-indigo-600 mr-1"></i>판단축 ON·OFF:</span>
            <label class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-indigo-50 border border-indigo-200 cursor-pointer select-none font-bold text-indigo-900">
              <input type="checkbox" id="mogo-vis-student" checked onchange="MogoMod.onVisChange()" class="accent-indigo-600" />
              <span>📊 학생 성적</span>
            </label>
            <label id="mogo-vis-initial-wrap" class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-emerald-50 border border-emerald-200 cursor-pointer select-none font-bold text-emerald-800">
              <input type="checkbox" id="mogo-vis-initial" checked onchange="MogoMod.onVisChange()" class="accent-emerald-600" />
              <span>🌱 최초 기준선</span>
              <span id="mogo-vis-initial-badge" class="text-[10px] px-1.5 rounded bg-emerald-200/80 text-emerald-900"></span>
            </label>
            <label class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-rose-50 border border-rose-200 cursor-pointer select-none font-bold text-rose-700">
              <input type="checkbox" id="mogo-vis-goal" checked onchange="MogoMod.onVisChange()" class="accent-rose-600" />
              <span>🎯 목표 점수선</span>
            </label>
            <label class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-slate-100 border border-slate-200 cursor-pointer select-none font-bold text-slate-700">
              <input type="checkbox" id="mogo-vis-cohort" checked onchange="MogoMod.onVisChange()" class="accent-slate-600" />
              <span>👥 응시자 평균</span>
            </label>
            <label class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-amber-50 border border-amber-200 cursor-pointer select-none font-bold text-amber-800">
              <input type="checkbox" id="mogo-vis-legend" checked onchange="MogoMod.onVisChange()" class="accent-amber-600" />
              <span>🏷️ 차트 범례</span>
            </label>
          </div>
        </div>

        <!-- ===== 정밀 벡터 인쇄 대상 컨테이너 시작 ===== -->
        <div id="mogo-printable-area" class="print-root space-y-5">

          <!-- [인쇄 1페이지] 리포트 헤더 + 4대 KPI -->
          <div class="hub-card p-5 print-block">
            <div class="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
              <div class="flex items-center gap-3.5">
                <div id="mogo-rpt-avatar" class="w-12 h-12 rounded-2xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white flex items-center justify-center text-lg font-black shadow-sm">김</div>
                <div>
                  <div class="flex flex-wrap items-center gap-2">
                    <h2 id="mogo-rpt-title" class="text-lg sm:text-xl font-black text-slate-900">누적 모의고사 리포트</h2>
                    <span id="mogo-rpt-badge" class="px-2.5 py-0.5 rounded-full text-xs font-bold bg-indigo-100 text-indigo-700"></span>
                  </div>
                  <p id="mogo-rpt-sub" class="text-xs text-slate-500 mt-0.5"></p>
                </div>
              </div>
              <div class="text-right text-xs text-slate-400">
                <div class="font-bold text-slate-600">발행일: <span id="mogo-rpt-date"></span></div>
                <div>EduHub 2028 모의고사 통합 관리</div>
              </div>
            </div>

            <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-4">
              <div class="p-3.5 rounded-2xl bg-slate-50 border border-slate-100">
                <div class="text-[11px] font-bold text-slate-400">총 응시 회차 (누적 과목)</div>
                <div id="mogo-kpi-exams" class="text-xl font-black text-slate-800 mt-1 tabular-nums">-</div>
                <div id="mogo-kpi-exams-sub" class="text-[11px] text-slate-500 mt-0.5">-</div>
              </div>
              <div class="p-3.5 rounded-2xl bg-slate-50 border border-slate-100">
                <div class="text-[11px] font-bold text-slate-400">국·수·영·탐 누적 평균</div>
                <div class="flex items-baseline gap-2 mt-1">
                  <span id="mogo-kpi-avg" class="text-xl font-black text-slate-800 tabular-nums">-</span>
                  <span id="mogo-kpi-avg-diff" class="text-[11px] font-bold px-1.5 py-0.5 rounded-md"></span>
                </div>
                <div id="mogo-kpi-avg-sub" class="text-[11px] text-slate-500 mt-0.5">-</div>
              </div>
              <div class="p-3.5 rounded-2xl bg-emerald-50/50 border border-emerald-100">
                <div class="text-[11px] font-bold text-emerald-700">🌱 최초 성적 대비 성장폭</div>
                <div id="mogo-kpi-growth" class="text-xl font-black text-emerald-700 mt-1 tabular-nums">-</div>
                <div id="mogo-kpi-growth-sub" class="text-[11px] text-slate-500 mt-0.5 truncate">-</div>
              </div>
              <div class="p-3.5 rounded-2xl bg-slate-50 border border-slate-100">
                <div class="text-[11px] font-bold text-slate-400">강점 / 보완 과목 (환산 기준)</div>
                <div id="mogo-kpi-bw" class="text-sm sm:text-base font-black text-slate-800 mt-1.5 truncate">-</div>
                <div id="mogo-kpi-trend" class="text-[11px] font-bold text-indigo-600 mt-0.5">-</div>
              </div>
            </div>
          </div>

          <!-- [인쇄 1페이지] 다각도 성적 시각화 차트 + 레이더 -->
          <div class="hub-card p-5 print-block">
            <div class="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div>
                <h3 class="text-sm sm:text-base font-extrabold text-slate-800 flex items-center gap-1.5">
                  <i class="fa-solid fa-chart-line text-indigo-600"></i>
                  <span id="mogo-main-chart-title">회차별 성적 추이</span>
                </h3>
                <p class="text-[11px] text-slate-400 no-print">리포트 방식을 전환해 회차별·과목별·월별·시험구분별 추이를 분석하세요.</p>
              </div>
              <div class="no-print flex flex-wrap gap-1 bg-slate-100 p-1 rounded-xl text-xs font-bold">
                <button type="button" data-rmode="ROUND_TREND" onclick="MogoMod.setReportMode('ROUND_TREND')" class="mogo-rmode-btn px-2.5 py-1 rounded-lg bg-white text-indigo-600 shadow-sm">1. 회차추이</button>
                <button type="button" data-rmode="SUBJECT_ACC" onclick="MogoMod.setReportMode('SUBJECT_ACC')" class="mogo-rmode-btn px-2.5 py-1 rounded-lg text-slate-600">2. 과목누적</button>
                <button type="button" data-rmode="MONTHLY_ACC" onclick="MogoMod.setReportMode('MONTHLY_ACC')" class="mogo-rmode-btn px-2.5 py-1 rounded-lg text-slate-600">3. 월별누적</button>
                <button type="button" data-rmode="EXAM_TYPE" onclick="MogoMod.setReportMode('EXAM_TYPE')" class="mogo-rmode-btn px-2.5 py-1 rounded-lg text-slate-600">4. 시험구분</button>
              </div>
            </div>

            <!-- 과목 칩 필터 (.no-print) -->
            <div id="mogo-subject-chips" class="no-print flex flex-wrap items-center gap-1.5 py-3 text-xs">
              <span class="font-bold text-slate-400 mr-1"><i class="fa-solid fa-filter mr-1"></i>과목:</span>
              <button type="button" data-csubj="AVG" onclick="MogoMod.setChartSubject('AVG')" class="mogo-subj-chip px-2.5 py-1 rounded-full font-bold bg-indigo-600 text-white">전체 평균</button>
              <button type="button" data-csubj="ALL_LINES" onclick="MogoMod.setChartSubject('ALL_LINES')" class="mogo-subj-chip px-2.5 py-1 rounded-full font-bold bg-slate-100 text-slate-600">전 과목 동시</button>
              ${HubStore.SUBJECTS_6.map(s => `<button type="button" data-csubj="${s}" onclick="MogoMod.setChartSubject('${s}')" class="mogo-subj-chip px-2.5 py-1 rounded-full font-bold bg-slate-100 text-slate-600">${s}</button>`).join('')}
            </div>

            <div class="grid grid-cols-1 lg:grid-cols-3 gap-5 mt-2 items-center">
              <div class="lg:col-span-2 bg-slate-50/70 rounded-2xl p-3.5 border border-slate-100">
                <div class="relative h-72 w-full">
                  <canvas id="mogo-main-chart"></canvas>
                </div>
              </div>
              <div class="bg-slate-50/70 rounded-2xl p-3.5 border border-slate-100">
                <div class="text-xs font-bold text-slate-700 mb-1">6과목 누적 밸런스 (50점 과목 ×2 환산)</div>
                <div class="relative h-64 w-full">
                  <canvas id="mogo-radar-chart"></canvas>
                </div>
              </div>
            </div>
          </div>

          <!-- [인쇄 2페이지] 과목별 누적 성취도 & 초기성적 대비 성장 요약표 -->
          <div class="hub-card p-5 print-block print-page-break">
            <div class="flex items-center justify-between mb-3">
              <h3 class="text-sm sm:text-base font-extrabold text-slate-800 flex items-center gap-1.5">
                <i class="fa-solid fa-layer-group text-indigo-600"></i>
                <span>과목별 누적 성취도 &amp; 초기 성적 대비 성장 요약표</span>
              </h3>
              <span class="text-[11px] text-slate-400">목표달성 / 우수(평균이상) / 보통(-3점이내) / 집중보완</span>
            </div>
            <div class="overflow-x-auto print-table-wrap">
              <table class="w-full text-left border-collapse text-xs">
                <thead>
                  <tr class="bg-slate-50 text-slate-500 border-y border-slate-200 font-bold">
                    <th class="py-2.5 px-2.5">과목명</th>
                    <th class="py-2.5 px-2 text-center">응시</th>
                    <th class="py-2.5 px-2.5 text-right text-emerald-700">🌱 최초 성적</th>
                    <th class="py-2.5 px-2.5 text-right">누적 평균</th>
                    <th class="py-2.5 px-2.5 text-right text-emerald-700">초기 대비</th>
                    <th class="py-2.5 px-2.5 text-right text-rose-600">🎯 목표 (차이)</th>
                    <th class="py-2.5 px-2.5 text-right">전체평균 (격차)</th>
                    <th class="py-2.5 px-2.5 text-right">최고/최저</th>
                    <th class="py-2.5 px-2.5 text-center">성취 판정</th>
                  </tr>
                </thead>
                <tbody id="mogo-subject-summary-tbody" class="divide-y divide-slate-100"></tbody>
              </table>
            </div>
          </div>

          <!-- 회차별 상세 모의고사 이력표 -->
          <div class="hub-card p-5">
            <div class="flex items-center justify-between mb-3">
              <div>
                <h3 class="text-sm sm:text-base font-extrabold text-slate-800 flex items-center gap-1.5">
                  <i class="fa-solid fa-list-check text-indigo-600"></i>
                  <span>회차별 상세 모의고사 이력</span>
                  <span class="no-print text-[11px] font-semibold text-indigo-600">(행 클릭 시 등급·표점·메모 전문 보기)</span>
                </h3>
              </div>
            </div>
            <div class="overflow-x-auto print-table-wrap">
              <table class="w-full text-left border-collapse text-xs">
                <thead>
                  <tr class="bg-slate-50 text-slate-500 border-y border-slate-200 font-bold">
                    <th class="py-2.5 px-2.5">시행일</th>
                    <th class="py-2.5 px-2">구분</th>
                    <th class="py-2.5 px-2.5">시험명</th>
                    <th class="py-2.5 px-2 text-right">국어</th>
                    <th class="py-2.5 px-2 text-right">수학</th>
                    <th class="py-2.5 px-2 text-right">영어</th>
                    <th class="py-2.5 px-2 text-right">통사</th>
                    <th class="py-2.5 px-2 text-right">통과</th>
                    <th class="py-2.5 px-2 text-right">한국사</th>
                    <th class="py-2.5 px-2.5 text-right bg-indigo-50/50 text-indigo-900">평균(전체)</th>
                    <th class="py-2.5 px-2 text-center no-print">상세</th>
                  </tr>
                </thead>
                <tbody id="mogo-history-tbody" class="divide-y divide-slate-100"></tbody>
              </table>
            </div>
          </div>

          <!-- 담당 교사 종합 분석 코멘트 -->
          <div class="hub-card p-5 print-block">
            <div class="flex items-center justify-between mb-2">
              <h3 class="text-xs sm:text-sm font-extrabold text-slate-800">
                <i class="fa-solid fa-comment-dots text-indigo-600 mr-1.5"></i>담당 교사 종합 분석 코멘트 (인쇄 리포트 반영)
              </h3>
              <span class="no-print text-[11px] text-slate-400">입력 즉시 자동 저장됩니다</span>
            </div>
            <textarea id="mogo-teacher-comment" rows="3" oninput="MogoMod.saveComment(this.value)"
              placeholder="학생 상담용 종합 피드백과 차기 목표를 입력하세요."
              class="w-full p-3 rounded-xl border border-slate-200 bg-slate-50/50 text-xs sm:text-sm text-slate-700 focus:bg-white focus:border-indigo-600 outline-none resize-none"></textarea>
          </div>

        </div>
      </div>

      <!-- ==================== [SUB TAB 2] 비정기 성적 입력 ==================== -->
      <div id="mogo-pane-entry" class="mogo-pane hidden no-print">
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div class="lg:col-span-7 hub-card p-5 space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div>
                <h2 class="text-base font-black text-slate-900">비정기 모의고사 성적 기입</h2>
                <p class="text-xs text-slate-500">응시한 과목만 입력 가능하며 0.5점 단위 점수도 정확히 지원합니다.</p>
              </div>
              <div class="inline-flex bg-slate-100 p-1 rounded-xl text-xs font-bold">
                <button type="button" id="mogo-emode-multi" onclick="MogoMod.setEntryMode('MULTI')" class="px-3 py-1 rounded-lg bg-white text-indigo-600 shadow-sm">다과목 일괄</button>
                <button type="button" id="mogo-emode-single" onclick="MogoMod.setEntryMode('SINGLE')" class="px-3 py-1 rounded-lg text-slate-600">단일 과목</button>
              </div>
            </div>

            <form id="mogo-entry-form" class="space-y-4 text-xs">
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label class="block font-bold text-slate-700 mb-1">1. 응시 학생 *</label>
                  <select id="mogo-entry-student" required class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-bold text-sm"></select>
                </div>
                <div>
                  <label class="block font-bold text-slate-700 mb-1">2. 시험 시행 날짜 *</label>
                  <input type="date" id="mogo-entry-date" required class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-semibold text-sm" />
                </div>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label class="block font-bold text-slate-700 mb-1">3. 시험 구분 *</label>
                  <div class="grid grid-cols-5 gap-1.5">
                    ${['교육청', '평가원', '사설', '진단(기출)', '기타'].map((t, i) => `
                      <label class="cursor-pointer">
                        <input type="radio" name="mogo-entry-type" value="${t}" ${i === 0 ? 'checked' : ''} class="peer sr-only" />
                        <div class="py-2 text-center rounded-xl border border-slate-200 font-bold text-[11px] text-slate-600 peer-checked:bg-indigo-600 peer-checked:text-white peer-checked:border-indigo-600 transition">${t === '진단(기출)' ? '진단' : t}</div>
                      </label>
                    `).join('')}
                  </div>
                </div>
                <div>
                  <label class="block font-bold text-slate-700 mb-1">4. 시험명 / 회차 (선택)</label>
                  <input type="text" id="mogo-entry-title" placeholder="예: 6월 모의평가, 더프 모의"
                    class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-sm focus:bg-white focus:border-indigo-600 outline-none" />
                </div>
              </div>

              <!-- 다과목 입력 -->
              <div id="mogo-multi-box" class="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
                <div class="flex items-center justify-between">
                  <span class="font-bold text-slate-700">5. 과목별 원점수 (미응시는 공란, 0.5점 단위 허용)</span>
                  <span class="text-[11px] text-indigo-600 font-semibold">국수영 100점 / 통사·통과·한 50점</span>
                </div>
                <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  ${HubStore.SUBJECTS_6.map(s => {
                    const max = HubStore.is50Pt(s) ? 50 : 100;
                    return `
                      <div class="bg-white p-2.5 rounded-xl border border-slate-200">
                        <div class="flex justify-between font-bold text-slate-700 mb-1">
                          <span>${s}</span><span class="text-[10px] text-slate-400">/ ${max}점</span>
                        </div>
                        <input type="number" step="0.5" min="0" max="${max}" id="mogo-in-${s}" placeholder="공란"
                          class="mogo-multi-in w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-right font-bold text-sm focus:border-indigo-600 outline-none" />
                      </div>
                    `;
                  }).join('')}
                </div>
              </div>

              <!-- 단일 과목 입력 -->
              <div id="mogo-single-box" class="hidden p-3.5 rounded-2xl bg-indigo-50/50 border border-indigo-100 space-y-2.5">
                <span class="block font-bold text-indigo-900">5. 단일 과목 선택 및 원점수</span>
                <div class="grid grid-cols-2 gap-3">
                  <select id="mogo-single-subj" class="px-3 py-2 rounded-xl border border-slate-200 bg-white font-bold text-sm">
                    ${HubStore.SUBJECTS_6.map(s => `<option value="${s}">${s} (${HubStore.is50Pt(s) ? 50 : 100}점 만점)</option>`).join('')}
                  </select>
                  <input type="number" step="0.5" min="0" max="100" id="mogo-single-score" placeholder="원점수 입력"
                    class="px-3 py-2 rounded-xl border border-slate-200 bg-white font-bold text-sm text-right" />
                </div>
              </div>

              <!-- 선택 입력: 등급 / 표점 / 백분위 -->
              <details class="border border-slate-200 rounded-2xl overflow-hidden bg-white">
                <summary class="px-3.5 py-2.5 bg-slate-50 cursor-pointer font-bold text-slate-600 select-none">
                  <i class="fa-solid fa-sliders text-indigo-500 mr-1.5"></i>[선택 입력] 상대평가 등급 · 표준점수 · 백분위/등급컷 보조 기록
                </summary>
                <div class="p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-2.5 border-t border-slate-100">
                  <input type="text" id="mogo-opt-grade" placeholder="등급 (예: 국2/수1/탐1)" class="px-3 py-2 rounded-xl border border-slate-200 text-xs" />
                  <input type="text" id="mogo-opt-std" placeholder="표준점수 (예: 국134 수142)" class="px-3 py-2 rounded-xl border border-slate-200 text-xs" />
                  <input type="text" id="mogo-opt-pct" placeholder="백분위/1컷 (예: 백분위 97)" class="px-3 py-2 rounded-xl border border-slate-200 text-xs" />
                </div>
              </details>

              <div>
                <label class="block font-bold text-slate-700 mb-1">6. 시험 비고 및 오답 메모 (선택)</label>
                <textarea id="mogo-entry-memo" rows="2" placeholder="취약 단원, 시간 안배 이슈 등을 기록하면 상세 모달에 표시됩니다."
                  class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-indigo-600 outline-none resize-none"></textarea>
              </div>

              <div class="flex justify-end gap-2 pt-1">
                <button type="button" onclick="MogoMod.resetEntryForm()" class="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold">초기화</button>
                <button type="submit" class="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold shadow-sm">
                  <i class="fa-solid fa-floppy-disk mr-1"></i>성적 누적 기입
                </button>
              </div>
            </form>
          </div>

          <!-- 우측: 최근 기입 내역 + CSV 도구 -->
          <div class="lg:col-span-5 space-y-5">
            <div class="hub-card p-5">
              <div class="flex items-center justify-between pb-3 mb-3 border-b border-slate-100">
                <h3 class="text-sm font-extrabold text-slate-800">최근 기입된 성적 내역</h3>
                <span id="mogo-recent-count" class="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-bold text-[11px]">0건</span>
              </div>
              <div id="mogo-recent-list" class="space-y-2 max-h-80 overflow-y-auto pr-1"></div>
            </div>

            <div class="hub-card p-5 space-y-3">
              <div class="flex items-center gap-2.5">
                <div class="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center text-base">
                  <i class="fa-solid fa-file-csv"></i>
                </div>
                <div>
                  <h3 class="text-sm font-extrabold text-slate-800">엑셀(CSV) 성적 일괄 업로드 / 백업</h3>
                  <p class="text-[11px] text-slate-500">UTF-8 BOM 적용으로 엑셀에서 한글이 깨지지 않습니다.</p>
                </div>
              </div>
              <div class="flex flex-wrap gap-2">
                <button type="button" onclick="MogoMod.downloadCSVTemplate()" class="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs">
                  <i class="fa-solid fa-download mr-1"></i>양식 다운로드
                </button>
                <label class="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs cursor-pointer">
                  <i class="fa-solid fa-upload mr-1"></i>CSV 업로드
                  <input type="file" accept=".csv" onchange="MogoMod.handleCSVUpload(event)" class="hidden" />
                </label>
                <button type="button" onclick="MogoMod.exportAllCSV()" class="px-3 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 font-bold text-xs">
                  <i class="fa-solid fa-file-export text-indigo-600 mr-1"></i>전체 CSV 내보내기
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- ==================== [SUB TAB 3] 학생 명부 & 성장현황 ==================== -->
      <div id="mogo-pane-students" class="mogo-pane hidden no-print">
        <div class="hub-card p-5 space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <div>
              <h2 class="text-base font-black text-slate-900">등록 학생 명부 &amp; 초기 성적 대비 성장 현황</h2>
              <p class="text-xs text-slate-500">학생 등록·초기성적·목표점수는 통합 마스터 DB로 3개 워크스페이스에 실시간 공유됩니다.</p>
            </div>
            <div class="flex items-center gap-2">
              <input type="text" id="mogo-stu-search" oninput="MogoMod.renderStudentsTable()" placeholder="학생 이름 검색..."
                class="px-3 py-1.5 rounded-xl border border-slate-200 text-xs outline-none focus:border-indigo-600" />
              <button type="button" onclick="HubApp.openStudentModal(null)" class="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold">
                + 신규 학생 등록
              </button>
            </div>
          </div>
          <div class="overflow-x-auto">
            <table class="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr class="bg-slate-50 text-slate-500 border-y border-slate-200 font-bold">
                  <th class="py-2.5 px-3">이름 (학년/계열)</th>
                  <th class="py-2.5 px-3">🌱 최초 기준</th>
                  <th class="py-2.5 px-3 text-right">최초 평균</th>
                  <th class="py-2.5 px-3 text-right">누적 평균 (성장폭)</th>
                  <th class="py-2.5 px-3 text-center">응시 회차</th>
                  <th class="py-2.5 px-3 text-right">관리</th>
                </tr>
              </thead>
              <tbody id="mogo-students-tbody" class="divide-y divide-slate-100"></tbody>
            </table>
          </div>
        </div>
      </div>

      <!-- ==================== [SUB TAB 4] 전체 성적 원장 ==================== -->
      <div id="mogo-pane-ledger" class="mogo-pane hidden no-print">
        <div class="hub-card p-5 space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <div>
              <h2 class="text-base font-black text-slate-900">전체 모의고사 성적 원장 (Raw Data)</h2>
              <p class="text-xs text-slate-500">5과목 정밀진단에서 자동 연동된 기록은 <span class="text-emerald-700 font-bold">[진단연동]</span> 배지로 표시됩니다.</p>
            </div>
            <div class="flex flex-wrap items-center gap-2 text-xs">
              <select id="mogo-led-stu" onchange="MogoMod.renderLedgerTable()" class="px-2.5 py-1.5 rounded-xl border border-slate-200 font-bold"></select>
              <select id="mogo-led-type" onchange="MogoMod.renderLedgerTable()" class="px-2.5 py-1.5 rounded-xl border border-slate-200 font-bold">
                <option value="ALL">전체 구분</option>
                <option value="REGULAR_ONLY">정기 모고만</option>
                <option value="진단(기출)">진단(기출)</option>
                <option value="교육청">교육청</option>
                <option value="평가원">평가원</option>
                <option value="사설">사설</option>
                <option value="기타">기타</option>
              </select>
              <select id="mogo-led-subj" onchange="MogoMod.renderLedgerTable()" class="px-2.5 py-1.5 rounded-xl border border-slate-200 font-bold">
                <option value="ALL">전체 과목</option>
                ${HubStore.SUBJECTS_6.map(s => `<option value="${s}">${s}</option>`).join('')}
              </select>
              <button type="button" onclick="MogoMod.exportAllCSV()" class="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold">CSV 다운로드</button>
            </div>
          </div>
          <div class="overflow-x-auto">
            <table class="w-full text-left border-collapse text-xs">
              <thead>
                <tr class="bg-slate-50 text-slate-500 border-y border-slate-200 font-bold">
                  <th class="py-2.5 px-3">시행일</th>
                  <th class="py-2.5 px-3">학생명</th>
                  <th class="py-2.5 px-3">구분</th>
                  <th class="py-2.5 px-3">시험명</th>
                  <th class="py-2.5 px-3">과목</th>
                  <th class="py-2.5 px-3 text-right">원점수</th>
                  <th class="py-2.5 px-3">상세 메모 (클릭)</th>
                  <th class="py-2.5 px-3 text-right">삭제</th>
                </tr>
              </thead>
              <tbody id="mogo-ledger-tbody" class="divide-y divide-slate-100"></tbody>
            </table>
          </div>
        </div>
      </div>

      <!-- ==================== 시험 상세 정보 모달 ==================== -->
      <div id="mogo-detail-modal" class="no-print fixed inset-0 z-50 hidden items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
        <div class="bg-white rounded-3xl max-w-2xl w-full p-6 shadow-2xl border border-slate-200 max-h-[90vh] overflow-y-auto animate-fade-in">
          <div class="flex items-start justify-between pb-3 border-b border-slate-100 mb-4">
            <div>
              <div class="flex items-center gap-2">
                <span id="mogo-dm-badge" class="px-2 py-0.5 rounded-md text-[11px] font-bold bg-indigo-50 text-indigo-700"></span>
                <span id="mogo-dm-date" class="text-xs font-mono text-slate-400"></span>
              </div>
              <h3 id="mogo-dm-title" class="text-base sm:text-lg font-black text-slate-900 mt-1"></h3>
            </div>
            <button type="button" onclick="MogoMod.closeDetailModal()" class="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center">
              <i class="fa-solid fa-xmark"></i>
            </button>
          </div>
          <div id="mogo-dm-body" class="space-y-4 text-xs sm:text-sm"></div>
          <div class="mt-5 pt-3 border-t border-slate-100 flex justify-end">
            <button type="button" onclick="MogoMod.closeDetailModal()" class="px-5 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold">닫기</button>
          </div>
        </div>
      </div>
    `;

    // 성적 입력 폼 제출 바인딩
    document.getElementById('mogo-entry-date').value = new Date().toISOString().slice(0, 10);
    document.getElementById('mogo-entry-form').addEventListener('submit', handleEntrySubmit);
    state.mounted = true;
  }

  // ==========================================================================
  // 3. 서브 탭 & 필터 제어
  // ==========================================================================
  function switchSubTab(tab) {
    state.subTab = tab;
    document.querySelectorAll('.mogo-sub-tab').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.mogoTab === tab);
    });
    document.querySelectorAll('.mogo-pane').forEach(p => {
      p.classList.toggle('hidden', p.id !== `mogo-pane-${tab}`);
    });
    render();
  }

  function setCohortMode(isCohort) {
    state.cohortMode = Boolean(isCohort);
    renderAnalytics();
  }

  function setExamTypeFilter(val) {
    state.examTypeFilter = val;
    renderAnalytics();
  }

  function setReportMode(mode) {
    state.reportMode = mode;
    document.querySelectorAll('.mogo-rmode-btn').forEach(b => {
      const active = b.dataset.rmode === mode;
      b.className = active
        ? 'mogo-rmode-btn px-2.5 py-1 rounded-lg bg-white text-indigo-600 shadow-sm'
        : 'mogo-rmode-btn px-2.5 py-1 rounded-lg text-slate-600 hover:text-slate-900';
    });
    renderAnalytics();
  }

  function setChartSubject(subj) {
    state.chartSubject = subj;
    document.querySelectorAll('.mogo-subj-chip').forEach(b => {
      const active = b.dataset.csubj === subj;
      b.className = active
        ? 'mogo-subj-chip px-2.5 py-1 rounded-full font-bold bg-indigo-600 text-white'
        : 'mogo-subj-chip px-2.5 py-1 rounded-full font-bold bg-slate-100 text-slate-600 hover:bg-slate-200';
    });
    renderAnalytics();
  }

  function onVisChange() {
    state.vis.student = document.getElementById('mogo-vis-student')?.checked ?? true;
    state.vis.initial = document.getElementById('mogo-vis-initial')?.checked ?? true;
    state.vis.goal = document.getElementById('mogo-vis-goal')?.checked ?? true;
    state.vis.cohort = document.getElementById('mogo-vis-cohort')?.checked ?? true;
    state.vis.legend = document.getElementById('mogo-vis-legend')?.checked ?? true;
    renderAnalytics();
  }

  function setEntryMode(mode) {
    state.entryMode = mode;
    document.getElementById('mogo-multi-box').classList.toggle('hidden', mode !== 'MULTI');
    document.getElementById('mogo-single-box').classList.toggle('hidden', mode !== 'SINGLE');
    document.getElementById('mogo-emode-multi').className = mode === 'MULTI' ? 'px-3 py-1 rounded-lg bg-white text-indigo-600 shadow-sm' : 'px-3 py-1 rounded-lg text-slate-600';
    document.getElementById('mogo-emode-single').className = mode === 'SINGLE' ? 'px-3 py-1 rounded-lg bg-white text-indigo-600 shadow-sm' : 'px-3 py-1 rounded-lg text-slate-600';
    // 성장폭 KPI (원점수·득점률 중심)
    const gEl = document.getElementById('mogo-kpi-growth');
    const gSub = document.getElementById('mogo-kpi-growth-sub');
    if (!isCohort && hasInit && targetRecs.length) {
      const initAvg = getStudentInitialScore(stu, 'AVG');
      const currAvg = +(targetRecs.reduce((a, b) => a + Number(b.score), 0) / targetRecs.length).toFixed(1);
      const gd = +(currAvg - initAvg).toFixed(1);
      gEl.textContent = gd >= 0 ? `+${gd}점 ▲` : `${gd}점 ▼`;
      gEl.className = `text-xl font-black mt-1 tabular-nums ${gd >= 0 ? 'text-emerald-700' : 'text-rose-600'}`;
      gSub.textContent = `${initAvg}점 → 현재 ${currAvg}점`;
    } else {
      const rates = targetRecs.map(r => HubStore.getScoreRate(r.score, r.subject)).filter(v => v !== null);
      const avgRate = rates.length ? +(rates.reduce((a, b) => a + b, 0) / rates.length).toFixed(1) : null;
      gEl.textContent = avgRate !== null ? `${avgRate}%` : '-';
      gEl.className = 'text-xl font-black mt-1 text-slate-800 tabular-nums';
      gSub.textContent = isCohort ? '전체 응시자 평균 득점률(만점 기준)' : '초기성적 미입력 (평균 득점률 표시)';
    }
    const editGoalBtn = document.getElementById('mogo-btn-edit-goal');
    if (editGoalBtn) editGoalBtn.classList.toggle('hidden', isCohort);

    // 최초 성적 배지 상태
    const hasInit = hasValidInitial(stu);
    const initWrap = document.getElementById('mogo-vis-initial-wrap');
    const initBadge = document.getElementById('mogo-vis-initial-badge');
    if (initWrap && initBadge) {
      if (isCohort) {
        initBadge.textContent = '전체제외';
        initWrap.classList.add('opacity-50');
      } else if (hasInit) {
        initBadge.textContent = stu.mogo.initialRecord.basis || '입력됨';
        initWrap.classList.remove('opacity-50');
      } else {
        initBadge.textContent = '미입력';
        initWrap.classList.add('opacity-50');
      }
    }

    const vis = {
      student: state.vis.student,
      initial: !isCohort && hasInit && state.vis.initial,
      goal: state.vis.goal,
      cohort: state.vis.cohort,
      legend: state.vis.legend
    };

    const allRecs = getFilteredRecords();
    const targetRecs = isCohort ? allRecs : allRecs.filter(r => r.studentId === stu.id);

    // 1) 리포트 헤더 & KPI
    document.getElementById('mogo-rpt-date').textContent = new Date().toISOString().slice(0, 10);
    if (isCohort) {
      document.getElementById('mogo-rpt-avatar').textContent = '전체';
      document.getElementById('mogo-rpt-title').textContent = '응시자 전체 평균 종합 성적 리포트';
      document.getElementById('mogo-rpt-badge').textContent = `등록 학생 ${HubStore.state.students.length}명 통합`;
      document.getElementById('mogo-rpt-sub').textContent = '전체 응시자의 회차별·과목별 누적 평균 통계';
    } else {
      document.getElementById('mogo-rpt-avatar').textContent = stu.name.charAt(0);
      document.getElementById('mogo-rpt-title').textContent = `${stu.name} 학생 누적 모의고사 리포트`;
      document.getElementById('mogo-rpt-badge').textContent = `${stu.grade} · ${stu.track}`;
      document.getElementById('mogo-rpt-sub').textContent = hasInit
        ? `최초 기준: ${stu.mogo.initialRecord.basis || '초기성적'} · 누적 추이 및 전체 평균 대비 성취 분석`
        : '최초 기준 성적 미입력 · 누적 추이 및 전체 평균 대비 성취 분석';
    }

    const sessions = [...new Set(targetRecs.map(r => getExamSessionKey(r)))].sort();
    document.getElementById('mogo-kpi-exams').innerHTML = `${sessions.length}회 <span class="text-xs font-medium text-slate-400">(${targetRecs.length}과목)</span>`;
    document.getElementById('mogo-kpi-exams-sub').textContent = `최근 응시일: ${sessions.length ? sessions[sessions.length - 1].split('|')[0] : '-'}`;

    const mainT = targetRecs.filter(r => r.subject !== '한국사');
    const mainA = allRecs.filter(r => r.subject !== '한국사');
    const tAvg = mainT.length ? +(mainT.reduce((a, b) => a + Number(b.score), 0) / mainT.length).toFixed(1) : 0;
    const cAvg = mainA.length ? +(mainA.reduce((a, b) => a + Number(b.score), 0) / mainA.length).toFixed(1) : 0;
    const diff = +(tAvg - cAvg).toFixed(1);

    document.getElementById('mogo-kpi-avg').textContent = `${tAvg}점`;
    const diffEl = document.getElementById('mogo-kpi-avg-diff');
    if (isCohort) {
      diffEl.textContent = '전체 기준';
      diffEl.className = 'text-[11px] font-bold px-1.5 py-0.5 rounded-md bg-indigo-50 text-indigo-700';
    } else if (diff >= 0) {
      diffEl.textContent = `+${diff}점`;
      diffEl.className = 'text-[11px] font-bold px-1.5 py-0.5 rounded-md bg-emerald-50 text-emerald-700';
    } else {
      diffEl.textContent = `${diff}점`;
      diffEl.className = 'text-[11px] font-bold px-1.5 py-0.5 rounded-md bg-rose-50 text-rose-700';
    }
    document.getElementById('mogo-kpi-avg-sub').textContent = `응시자 전체 평균: ${cAvg}점`;

    // 성장폭 KPI
    const gEl = document.getElementById('mogo-kpi-growth');
    const gSub = document.getElementById('mogo-kpi-growth-sub');
    if (!isCohort && hasInit && targetRecs.length) {
      const initAvg = getStudentInitialScore(stu, 'AVG');
      const currAvg = +(targetRecs.reduce((a, b) => a + Number(b.score), 0) / targetRecs.length).toFixed(1);
      const gd = +(currAvg - initAvg).toFixed(1);
      gEl.textContent = gd >= 0 ? `+${gd}점 ▲` : `${gd}점 ▼`;
      gEl.className = `text-xl font-black mt-1 tabular-nums ${gd >= 0 ? 'text-emerald-700' : 'text-rose-600'}`;
      gSub.textContent = `${initAvg}점 → 현재 ${currAvg}점`;
    } else {
      const eng = targetRecs.filter(r => r.subject === '영어');
      const his = targetRecs.filter(r => r.subject === '한국사');
      const eg = eng.length ? (eng.reduce((a, b) => a + HubStore.getEnglishGrade(Number(b.score)), 0) / eng.length).toFixed(1) : '-';
      const hg = his.length ? (his.reduce((a, b) => a + HubStore.getHistoryGrade(Number(b.score)), 0) / his.length).toFixed(1) : '-';
      gEl.textContent = `영 ${eg} | 한 ${hg}`;
      gEl.className = 'text-xl font-black mt-1 text-slate-800 tabular-nums';
      gSub.textContent = isCohort ? '전체 영어·한국사 평균 등급' : '초기성적 미입력 (절대평가 등급)';
    }

    // 강점/보완 과목 KPI
    const sAvgs = ['국어', '수학', '영어', '통합사회', '통합과학'].map(subj => {
      const list = targetRecs.filter(r => r.subject === subj);
      const avg = list.length ? +(list.reduce((a, b) => a + Number(b.score), 0) / list.length).toFixed(1) : null;
      return { subj, avg, norm: avg !== null ? (HubStore.is50Pt(subj) ? avg * 2 : avg) : null };
    }).filter(x => x.avg !== null).sort((a, b) => b.norm - a.norm);

    document.getElementById('mogo-kpi-bw').textContent = sAvgs.length
      ? `강점: ${sAvgs[0].subj}(${sAvgs[0].avg}) / 보완: ${sAvgs[sAvgs.length - 1].subj}(${sAvgs[sAvgs.length - 1].avg})`
      : '데이터 없음';

    const trEl = document.getElementById('mogo-kpi-trend');
    if (sessions.length >= 2) {
      const lRecs = targetRecs.filter(r => getExamSessionKey(r) === sessions[sessions.length - 1] && r.subject !== '한국사');
      const pRecs = targetRecs.filter(r => getExamSessionKey(r) === sessions[sessions.length - 2] && r.subject !== '한국사');
      if (lRecs.length && pRecs.length) {
        const d = +((lRecs.reduce((a, b) => a + Number(b.score), 0) / lRecs.length) - (pRecs.reduce((a, b) => a + Number(b.score), 0) / pRecs.length)).toFixed(1);
        trEl.textContent = d >= 0 ? `직전 회차 대비 +${d}점 상승 ▲` : `직전 회차 대비 ${d}점 하락 ▼`;
        trEl.className = `text-[11px] font-bold mt-0.5 ${d >= 0 ? 'text-emerald-600' : 'text-rose-600'}`;
      }
    } else {
      trEl.textContent = '2회 이상 응시 시 추이 표시';
      trEl.className = 'text-[11px] font-semibold text-slate-400 mt-0.5';
    }

    // 2) 차트 렌더링
    renderMainChart(isCohort, stu, targetRecs, allRecs, vis);
    renderRadarChart(isCohort, stu, targetRecs, allRecs, vis);

    // 3) 요약표 & 이력표 & 코멘트
    renderSubjectSummaryTable(isCohort, stu, targetRecs, allRecs);
    renderHistoryTable(isCohort, stu, targetRecs, allRecs);

    const cBox = document.getElementById('mogo-teacher-comment');
    if (cBox) {
      cBox.disabled = isCohort;
      cBox.value = isCohort
        ? '전체 응시자 평균 분석 모드입니다. 개별 학생을 선택하면 학생별 상담 코멘트를 작성할 수 있습니다.'
        : (stu.mogo?.comment || '');
    }
  }

  function commonChartOpts(maxY, showLegend) {
    return {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 250 },
      interaction: { mode: 'index', intersect: false },
      scales: {
        y: { beginAtZero: false, suggestedMin: maxY === 50 ? 20 : 40, suggestedMax: maxY, grid: { color: '#f1f5f9' } },
        x: { grid: { display: false } }
      },
      plugins: {
        legend: { display: showLegend, position: 'top', labels: { usePointStyle: true, boxWidth: 8, font: { size: 11, weight: 'bold' } } }
      }
    };
  }

  function renderMainChart(isCohort, stu, targetRecs, allRecs, vis) {
    const canvas = document.getElementById('mogo-main-chart');
    if (!canvas) return;
    if (state.charts.main) state.charts.main.destroy();

    const titleEl = document.getElementById('mogo-main-chart-title');
    const chipsBar = document.getElementById('mogo-subject-chips');

    if (state.reportMode === 'ROUND_TREND') {
      chipsBar.classList.remove('hidden');
      const sessions = [...new Set(allRecs.map(r => getExamSessionKey(r)))].sort();
      const labels = sessions.map(s => { const [d, t] = s.split('|'); return `${d.slice(5)}(${t})`; });
      const datasets = [];

      if (state.chartSubject === 'ALL_LINES') {
        titleEl.textContent = '회차별 전 과목 원점수 동시 추이 비교';
        HubStore.SUBJECTS_6.forEach(subj => {
          datasets.push({
            label: subj,
            data: sessions.map(sk => {
              const rs = targetRecs.filter(r => getExamSessionKey(r) === sk && r.subject === subj);
              return rs.length ? +(rs.reduce((a, b) => a + Number(b.score), 0) / rs.length).toFixed(1) : null;
            }),
            borderColor: HubStore.SUBJECT_COLORS[subj],
            backgroundColor: HubStore.SUBJECT_COLORS[subj],
            tension: 0.3,
            borderWidth: 2,
            pointRadius: 3.5,
            spanGaps: true
          });
        });
      } else {
        const subjLbl = state.chartSubject === 'AVG' ? '전 과목 평균' : `${state.chartSubject} 원점수`;
        const goalVal = getStudentGoal(stu, state.chartSubject);
        const initVal = getStudentInitialScore(stu, state.chartSubject);
        titleEl.textContent = `회차별 [${subjLbl}] 추이 (🎯목표 ${goalVal}점${vis.initial && initVal !== null ? ` · 🌱초기 ${initVal}점` : ''})`;

        if (vis.student) {
          datasets.push({
            label: isCohort ? `응시자 전체 (${subjLbl})` : `${stu.name} (${subjLbl})`,
            data: sessions.map(sk => {
              const rs = state.chartSubject === 'AVG'
                ? targetRecs.filter(r => getExamSessionKey(r) === sk)
                : targetRecs.filter(r => getExamSessionKey(r) === sk && r.subject === state.chartSubject);
              return rs.length ? +(rs.reduce((a, b) => a + Number(b.score), 0) / rs.length).toFixed(1) : null;
            }),
            borderColor: '#4f46e5',
            backgroundColor: 'rgba(79,70,229,0.12)',
            fill: true,
            tension: 0.35,
            borderWidth: 3,
            pointRadius: 4.5,
            spanGaps: true
          });
        }
        if (vis.initial && initVal !== null) {
          datasets.push({
            label: `🌱 최초 기준 (${initVal}점)`,
            data: sessions.map(() => initVal),
            borderColor: '#10b981',
            borderDash: [6, 4],
            borderWidth: 2,
            pointRadius: 0
          });
        }
        if (vis.goal) {
          datasets.push({
            label: `🎯 목표선 (${goalVal}점)`,
            data: sessions.map(() => goalVal),
            borderColor: '#e11d48',
            borderDash: [4, 4],
            borderWidth: 2,
            pointRadius: 0
          });
        }
        if (vis.cohort && !isCohort) {
          datasets.push({
            label: `👥 응시자 전체 평균`,
            data: sessions.map(sk => getCohortAvgForSession(sk, state.chartSubject, allRecs)),
            borderColor: '#94a3b8',
            borderDash: [6, 6],
            tension: 0.35,
            borderWidth: 2,
            pointRadius: 3,
            spanGaps: true
          });
        }
      }

      state.charts.main = new Chart(canvas, {
        type: 'line',
        data: { labels, datasets },
        options: commonChartOpts(HubStore.is50Pt(state.chartSubject) ? 50 : 100, vis.legend)
      });
    } else if (state.reportMode === 'SUBJECT_ACC') {
      chipsBar.classList.add('hidden');
      titleEl.textContent = '과목별 누적 평균 vs 🌱 최초 성적 vs 🎯 목표점수';
      const datasets = [];
      if (vis.student) {
        datasets.push({
          type: 'bar',
          label: isCohort ? '전체 누적 평균' : `${stu.name} 누적 평균`,
          data: HubStore.SUBJECTS_6.map(s => {
            const rs = targetRecs.filter(r => r.subject === s);
            return rs.length ? +(rs.reduce((a, b) => a + Number(b.score), 0) / rs.length).toFixed(1) : 0;
          }),
          backgroundColor: '#4f46e5',
          borderRadius: 6
        });
      }
      if (vis.initial) {
        datasets.push({
          type: 'bar',
          label: '🌱 최초 기준 성적',
          data: HubStore.SUBJECTS_6.map(s => getStudentInitialScore(stu, s)),
          backgroundColor: '#10b981',
          borderRadius: 6
        });
      }
      if (vis.goal) {
        datasets.push({
          type: 'line',
          label: '🎯 목표 점수선',
          data: HubStore.SUBJECTS_6.map(s => getStudentGoal(stu, s)),
          borderColor: '#e11d48',
          backgroundColor: '#e11d48',
          borderDash: [4, 4],
          borderWidth: 2.5,
          pointRadius: 4
        });
      }
      if (vis.cohort && !isCohort) {
        datasets.push({
          type: 'bar',
          label: '👥 응시자 전체 평균',
          data: HubStore.SUBJECTS_6.map(s => {
            const rs = allRecs.filter(r => r.subject === s);
            return rs.length ? +(rs.reduce((a, b) => a + Number(b.score), 0) / rs.length).toFixed(1) : 0;
          }),
          backgroundColor: '#cbd5e1',
          borderRadius: 6
        });
      }
      state.charts.main = new Chart(canvas, {
        data: { labels: HubStore.SUBJECTS_6, datasets },
        options: commonChartOpts(100, vis.legend)
      });
    } else if (state.reportMode === 'MONTHLY_ACC') {
      chipsBar.classList.remove('hidden');
      const subjKey = state.chartSubject === 'ALL_LINES' ? 'AVG' : state.chartSubject;
      const goalVal = getStudentGoal(stu, subjKey);
      const initVal = getStudentInitialScore(stu, subjKey);
      titleEl.textContent = `월별(Month) 모의고사 누적 성취도 (${subjKey === 'AVG' ? '전체 평균' : subjKey})`;
      const months = [...new Set(allRecs.map(r => r.date.slice(0, 7)))].sort();
      const labels = months.map(m => `${m}월`);
      const datasets = [];

      if (vis.student) {
        datasets.push({
          type: 'bar',
          label: isCohort ? '월별 전체 평균' : `${stu.name} 월별 평균`,
          data: months.map(m => {
            const rs = subjKey === 'AVG'
              ? targetRecs.filter(r => r.date.startsWith(m))
              : targetRecs.filter(r => r.date.startsWith(m) && r.subject === subjKey);
            return rs.length ? +(rs.reduce((a, b) => a + Number(b.score), 0) / rs.length).toFixed(1) : null;
          }),
          backgroundColor: 'rgba(79,70,229,0.85)',
          borderRadius: 8,
          maxBarThickness: 42
        });
      }
      if (vis.initial && initVal !== null) {
        datasets.push({ type: 'line', label: `🌱 최초 기준 (${initVal}점)`, data: months.map(() => initVal), borderColor: '#10b981', borderDash: [6, 4], borderWidth: 2, pointRadius: 0 });
      }
      if (vis.goal) {
        datasets.push({ type: 'line', label: `🎯 목표선 (${goalVal}점)`, data: months.map(() => goalVal), borderColor: '#e11d48', borderDash: [4, 4], borderWidth: 2, pointRadius: 0 });
      }
      if (vis.cohort && !isCohort) {
        datasets.push({
          type: 'line',
          label: '👥 응시자 월별 평균',
          data: months.map(m => {
            const rs = subjKey === 'AVG'
              ? allRecs.filter(r => r.date.startsWith(m))
              : allRecs.filter(r => r.date.startsWith(m) && r.subject === subjKey);
            return rs.length ? +(rs.reduce((a, b) => a + Number(b.score), 0) / rs.length).toFixed(1) : null;
          }),
          borderColor: '#f59e0b',
          backgroundColor: '#f59e0b',
          borderWidth: 2.5,
          tension: 0.3,
          pointRadius: 4
        });
      }
      state.charts.main = new Chart(canvas, {
        data: { labels, datasets },
        options: commonChartOpts(HubStore.is50Pt(subjKey) ? 50 : 100, vis.legend)
      });
    } else if (state.reportMode === 'EXAM_TYPE') {
      chipsBar.classList.add('hidden');
      titleEl.textContent = '시험 구분별 (교육청 · 평가원 · 사설 · 진단기출 · 기타) 평균 성취도';
      const types = ['교육청', '평가원', '사설', '진단(기출)', '기타'];
      const datasets = [];
      if (vis.student) {
        datasets.push({
          type: 'bar',
          label: isCohort ? '전체 평균 (국수영탐)' : `${stu.name} 평균 (국수영탐)`,
          data: types.map(t => {
            const rs = targetRecs.filter(r => r.examType === t && r.subject !== '한국사');
            return rs.length ? +(rs.reduce((a, b) => a + Number(b.score), 0) / rs.length).toFixed(1) : 0;
          }),
          backgroundColor: ['#3b82f6', '#f43f5e', '#8b5cf6', '#10b981', '#64748b'],
          borderRadius: 8,
          maxBarThickness: 44
        });
      }
      if (vis.cohort && !isCohort) {
        datasets.push({
          type: 'bar',
          label: '👥 응시자 전체 평균',
          data: types.map(t => {
            const rs = allRecs.filter(r => r.examType === t && r.subject !== '한국사');
            return rs.length ? +(rs.reduce((a, b) => a + Number(b.score), 0) / rs.length).toFixed(1) : 0;
          }),
          backgroundColor: '#e2e8f0',
          borderRadius: 8,
          maxBarThickness: 48
        });
      }
      state.charts.main = new Chart(canvas, {
        data: { labels: types, datasets },
        options: commonChartOpts(100, vis.legend)
      });
    }
  }

  function renderRadarChart(isCohort, stu, targetRecs, allRecs, vis) {
    const canvas = document.getElementById('mogo-radar-chart');
    if (!canvas) return;
    if (state.charts.radar) state.charts.radar.destroy();

    const calcNorm = recs => HubStore.SUBJECTS_6.map(s => {
      const list = recs.filter(r => r.subject === s);
      if (!list.length) return 0;
      const avg = list.reduce((a, b) => a + Number(b.score), 0) / list.length;
      return HubStore.is50Pt(s) ? +(avg * 2).toFixed(1) : +avg.toFixed(1);
    });

    const datasets = [];
    if (vis.student) {
      datasets.push({
        label: isCohort ? '전체 밸런스' : `${stu.name} 밸런스`,
        data: calcNorm(targetRecs),
        backgroundColor: 'rgba(79,70,229,0.2)',
        borderColor: '#4f46e5',
        borderWidth: 2
      });
    }
    if (vis.initial) {
      datasets.push({
        label: '🌱 최초 기준',
        data: HubStore.SUBJECTS_6.map(s => {
          const v = getStudentInitialScore(stu, s);
          return v === null ? 0 : (HubStore.is50Pt(s) ? v * 2 : v);
        }),
        backgroundColor: 'rgba(16,185,129,0.12)',
        borderColor: '#10b981',
        borderDash: [4, 3],
        borderWidth: 2
      });
    }
    if (vis.goal) {
      datasets.push({
        label: '🎯 목표',
        data: HubStore.SUBJECTS_6.map(s => {
          const g = getStudentGoal(stu, s);
          return HubStore.is50Pt(s) ? g * 2 : g;
        }),
        backgroundColor: 'transparent',
        borderColor: '#e11d48',
        borderDash: [3, 3],
        borderWidth: 1.5
      });
    }
    if (vis.cohort && !isCohort) {
      datasets.push({
        label: '👥 전체 평균',
        data: calcNorm(allRecs),
        backgroundColor: 'rgba(148,163,184,0.12)',
        borderColor: '#94a3b8',
        borderDash: [4, 4],
        borderWidth: 1.5
      });
    }

    state.charts.radar = new Chart(canvas, {
      type: 'radar',
      data: { labels: ['국어', '수학', '영어', '통사(×2)', '통과(×2)', '한국사(×2)'], datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 250 },
        scales: { r: { min: 40, max: 100, ticks: { stepSize: 20, font: { size: 9 } }, pointLabels: { font: { size: 10, weight: 'bold' } } } },
        plugins: { legend: { display: vis.legend, position: 'bottom', labels: { boxWidth: 9, font: { size: 10 } } } }
      }
    });
  }

  function renderSubjectSummaryTable(isCohort, stu, targetRecs, allRecs) {
    const tbody = document.getElementById('mogo-subject-summary-tbody');
    if (!tbody) return;
    tbody.innerHTML = HubStore.SUBJECTS_6.map(subj => {
      const sRecs = targetRecs.filter(r => r.subject === subj);
      const cRecs = allRecs.filter(r => r.subject === subj);
      const cnt = sRecs.length;
      const stuAvg = cnt ? +(sRecs.reduce((a, b) => a + Number(b.score), 0) / cnt).toFixed(1) : null;
      const cohAvg = cRecs.length ? +(cRecs.reduce((a, b) => a + Number(b.score), 0) / cRecs.length).toFixed(1) : null;
      const goal = getStudentGoal(stu, subj);
      const initSc = getStudentInitialScore(stu, subj);
      const initGr = getStudentInitialGrade(stu, subj);
      const maxSc = cnt ? Math.max(...sRecs.map(r => Number(r.score))) : '-';
      const minSc = cnt ? Math.min(...sRecs.map(r => Number(r.score))) : '-';

      let initHtml = '<span class="text-slate-300">미입력</span>';
      let growthHtml = '<span class="text-slate-300">-</span>';
      if (!isCohort && initSc !== null) {
        initHtml = `<span class="font-bold text-slate-800">${initSc}점</span>`;
        if (stuAvg !== null) {
          const gd = +(stuAvg - initSc).toFixed(1);
          growthHtml = gd > 0
            ? `<span class="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-black">+${gd} ▲</span>`
            : (gd < 0 ? `<span class="px-1.5 py-0.5 rounded bg-rose-50 text-rose-600 font-bold">${gd} ▼</span>` : '<span class="text-slate-500">0.0</span>');
        }
      }

      let goalHtml = `<span class="font-bold text-rose-600">${goal}점</span>`;
      let cohHtml = '-';
      let statusHtml = `<span class="px-2 py-0.5 rounded text-[11px] bg-slate-100 text-slate-400">미응시</span>`;

      if (stuAvg !== null && cohAvg !== null) {
        const gd = +(stuAvg - goal).toFixed(1);
        const cd = +(stuAvg - cohAvg).toFixed(1);
        goalHtml = `<span class="font-bold text-rose-600">${goal}</span> <span class="text-[10px] font-bold ${gd >= 0 ? 'text-emerald-600' : 'text-rose-500'}">(${gd >= 0 ? '+' : ''}${gd})</span>`;
        cohHtml = `<span class="font-semibold text-slate-600">${cohAvg}</span> <span class="text-[10px] font-bold ${cd >= 0 ? 'text-indigo-600' : 'text-rose-500'}">(${cd >= 0 ? '+' : ''}${cd})</span>`;
        if (isCohort) statusHtml = `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-indigo-50 text-indigo-700">전체 기준</span>`;
        else if (stuAvg >= goal) statusHtml = `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800">👑 목표달성</span>`;
        else if (cd >= 0) statusHtml = `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-blue-100 text-blue-700">우수</span>`;
        else if (cd >= -3) statusHtml = `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-700">보통</span>`;
        else statusHtml = `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-700">집중보완</span>`;
      }

      let extra = '';
      const ratePct = stuAvg !== null ? HubStore.getScoreRate(stuAvg, subj) : null;
      const rateTag = ratePct !== null ? ` <span class="text-[10px] text-slate-400 font-semibold">(${ratePct}%)</span>` : '';

      return `
        <tr class="hover:bg-slate-50/80">
          <td class="py-2.5 px-2.5 font-bold text-slate-800 whitespace-nowrap">
            <span class="inline-block w-2 h-2 rounded-full mr-1.5" style="background:${HubStore.SUBJECT_COLORS[subj]}"></span>${subj}${HubStore.is50Pt(subj) ? '<span class="text-[10px] text-slate-400 ml-0.5">(50)</span>' : ''}
          </td>
          <td class="py-2.5 px-2 text-center text-slate-600">${cnt}회</td>
          <td class="py-2.5 px-2.5 text-right bg-emerald-50/25 whitespace-nowrap">${initHtml}</td>
          <td class="py-2.5 px-2.5 text-right font-black text-slate-900 whitespace-nowrap">${stuAvg !== null ? stuAvg + '점' : '-'}${rateTag}</td>
          <td class="py-2.5 px-2.5 text-right bg-emerald-50/25 whitespace-nowrap">${growthHtml}</td>
          <td class="py-2.5 px-2.5 text-right whitespace-nowrap">${goalHtml}</td>
          <td class="py-2.5 px-2.5 text-right whitespace-nowrap">${cohHtml}</td>
          <td class="py-2.5 px-2.5 text-right text-slate-600 whitespace-nowrap"><span class="text-indigo-600 font-bold">${maxSc}</span> / ${minSc}</td>
          <td class="py-2.5 px-2.5 text-center whitespace-nowrap">${statusHtml}</td>
        </tr>
      `;
    }).join('');
  }

  function renderHistoryTable(isCohort, stu, targetRecs, allRecs) {
    const tbody = document.getElementById('mogo-history-tbody');
    if (!tbody) return;
    const sessions = [...new Set(targetRecs.map(r => getExamSessionKey(r)))].sort().reverse();
    if (!sessions.length) {
      tbody.innerHTML = `<tr><td colspan="11" class="py-8 text-center text-slate-400">해당 조건에 등록된 모의고사 기록이 없습니다.</td></tr>`;
      return;
    }

    tbody.innerHTML = sessions.map(sk => {
      const [date, type, title] = sk.split('|');
      const sRecs = targetRecs.filter(r => getExamSessionKey(r) === sk);
      const disp = subj => {
        const rs = sRecs.filter(r => r.subject === subj);
        if (!rs.length) return '<span class="text-slate-300">-</span>';
        const v = +(rs.reduce((a, b) => a + Number(b.score), 0) / rs.length).toFixed(1);
        const partial = rs.some(r => r.isPartial);
        return `<span class="font-bold">${v}</span>${partial ? '<span class="text-[9px] text-amber-600 font-bold ml-0.5">(부분)</span>' : ''}`;
      };
      const avg = +(sRecs.reduce((a, b) => a + Number(b.score), 0) / sRecs.length).toFixed(1);
      const cAvg = getCohortAvgForSession(sk, 'AVG', allRecs);
      const hasDiag = sRecs.some(r => r.sourceSagaId);
      const encKey = encodeURIComponent(sk);
      const stuParam = isCohort ? 'ALL_AVG' : stu.id;

      return `
        <tr onclick="MogoMod.openDetailModal('${encKey}','${stuParam}')" class="hover:bg-indigo-50/50 cursor-pointer transition">
          <td class="py-2.5 px-2.5 font-mono text-[11px] text-slate-600 whitespace-nowrap">${date}</td>
          <td class="py-2.5 px-2 whitespace-nowrap">${getExamTypeBadge(type)}</td>
          <td class="py-2.5 px-2.5 font-bold text-slate-800">
            ${HubUI.escapeHtml(title)}
            ${hasDiag ? `<span class="ml-1 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-bold border border-emerald-200">진단연동</span>` : ''}
          </td>
          <td class="py-2.5 px-2 text-right">${disp('국어')}</td>
          <td class="py-2.5 px-2 text-right">${disp('수학')}</td>
          <td class="py-2.5 px-2 text-right whitespace-nowrap">${disp('영어')}</td>
          <td class="py-2.5 px-2 text-right">${disp('통합사회')}</td>
          <td class="py-2.5 px-2 text-right">${disp('통합과학')}</td>
          <td class="py-2.5 px-2 text-right whitespace-nowrap">${disp('한국사')}</td>
          <td class="py-2.5 px-2.5 text-right bg-indigo-50/40 font-black text-indigo-700 whitespace-nowrap">${avg} <span class="text-[10px] font-normal text-slate-500">(${cAvg})</span></td>
          <td class="py-2.5 px-2 text-center no-print"><span class="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 font-bold text-[10px]">상세</span></td>
        </tr>
      `;
    }).join('');
  }

  function openDetailModal(encodedKey, studentId) {
    const sk = decodeURIComponent(encodedKey);
    const [date, type, title] = sk.split('|');
    const isAll = studentId === 'ALL_AVG';
    const stu = isAll ? null : HubStore.getStudentById(studentId);
    const allRecs = HubStore.state.mogoScores || [];
    const sRecs = isAll ? allRecs.filter(r => getExamSessionKey(r) === sk) : allRecs.filter(r => getExamSessionKey(r) === sk && r.studentId === studentId);
    const cohRecs = allRecs.filter(r => getExamSessionKey(r) === sk);

    document.getElementById('mogo-dm-badge').textContent = type;
    document.getElementById('mogo-dm-date').textContent = date;
    document.getElementById('mogo-dm-title').textContent = stu ? `${stu.name} (${stu.grade}·${stu.track}) — ${title}` : `[전체 평균] ${title}`;

    const rawMemos = [...new Set(sRecs.map(r => r.memo).filter(Boolean))].join('\n');
    const gradeMatch = rawMemos.match(/\[등급:\s*([^\]]+)\]/);
    const stdMatch = rawMemos.match(/\[표점:\s*([^\]]+)\]/);
    const pctMatch = rawMemos.match(/\[백분위\/컷:\s*([^\]]+)\]/);
    const cleanMemo = rawMemos.replace(/\[등급:\s*[^\]]+\]/g, '').replace(/\[표점:\s*[^\]]+\]/g, '').replace(/\[백분위\/컷:\s*[^\]]+\]/g, '').trim();

    const rows = HubStore.SUBJECTS_6.map(subj => {
      const sr = sRecs.filter(r => r.subject === subj);
      const cr = cohRecs.filter(r => r.subject === subj);
      const sv = sr.length ? +(sr.reduce((a, b) => a + Number(b.score), 0) / sr.length).toFixed(1) : null;
      const cv = cr.length ? +(cr.reduce((a, b) => a + Number(b.score), 0) / cr.length).toFixed(1) : null;
      const iv = getStudentInitialScore(stu, subj);
      const gv = getStudentGoal(stu, subj);
      let initDisp = '-';
      if (sv !== null && iv !== null) {
        const d = +(sv - iv).toFixed(1);
        initDisp = `<span class="${d >= 0 ? 'text-emerald-600' : 'text-rose-500'} font-bold">${iv}점 (${d >= 0 ? '+' : ''}${d})</span>`;
      }
      return `
        <tr class="border-b border-slate-100">
          <td class="py-2 px-3 font-bold text-slate-800">${subj}</td>
          <td class="py-2 px-3 text-right font-black text-indigo-700">${sv !== null ? sv + '점' : '미응시'}</td>
          <td class="py-2 px-3 text-right text-xs">${initDisp}</td>
          <td class="py-2 px-3 text-right text-xs font-bold text-rose-600">${gv}점</td>
          <td class="py-2 px-3 text-right text-xs text-slate-500">${cv !== null ? cv + '점' : '-'}</td>
        </tr>
      `;
    }).join('');

    document.getElementById('mogo-dm-body').innerHTML = `
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
        <div class="p-3 rounded-2xl bg-indigo-50/70 border border-indigo-100"><div class="text-[11px] font-bold text-indigo-500">상대평가 등급</div><div class="font-black text-indigo-950 mt-0.5">${HubUI.escapeHtml(gradeMatch ? gradeMatch[1] : '기록 없음')}</div></div>
        <div class="p-3 rounded-2xl bg-violet-50/70 border border-violet-100"><div class="text-[11px] font-bold text-violet-500">표준점수</div><div class="font-black text-violet-950 mt-0.5">${HubUI.escapeHtml(stdMatch ? stdMatch[1] : '기록 없음')}</div></div>
        <div class="p-3 rounded-2xl bg-emerald-50/70 border border-emerald-100"><div class="text-[11px] font-bold text-emerald-600">백분위 / 등급컷</div><div class="font-black text-emerald-950 mt-0.5">${HubUI.escapeHtml(pctMatch ? pctMatch[1] : '기록 없음')}</div></div>
      </div>
      <div class="p-3.5 rounded-2xl bg-amber-50/60 border border-amber-200 text-xs">
        <div class="font-bold text-amber-900 mb-1"><i class="fa-solid fa-note-sticky mr-1"></i>시험 비고 및 오답 피드백 전문</div>
        <p class="text-slate-700 whitespace-pre-wrap leading-relaxed">${HubUI.escapeHtml(cleanMemo || rawMemos || '등록된 메모가 없습니다.')}</p>
      </div>
      <div class="border border-slate-200 rounded-2xl overflow-hidden">
        <table class="w-full text-left border-collapse text-xs">
          <thead><tr class="bg-slate-50 text-slate-500 border-b border-slate-200 font-bold"><th class="py-2 px-3">과목</th><th class="py-2 px-3 text-right">원점수</th><th class="py-2 px-3 text-right">초기 대비</th><th class="py-2 px-3 text-right">목표</th><th class="py-2 px-3 text-right">전체평균</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;
    const modal = document.getElementById('mogo-detail-modal');
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }

  function closeDetailModal() {
    const modal = document.getElementById('mogo-detail-modal');
    if (modal) { modal.classList.add('hidden'); modal.classList.remove('flex'); }
  }

  function saveComment(val) {
    const stu = HubStore.getActiveStudent();
    if (!stu || state.cohortMode) return;
    stu.mogo = stu.mogo || { goals: { ...HubStore.DEFAULT_GOALS }, initialRecord: null, comment: '' };
    stu.mogo.comment = val;
    HubStore.save();
  }

  // ==========================================================================
  // 5. [SUB TAB 2] 비정기 성적 입력 & CSV
  // ==========================================================================
  function populateEntrySelectors() {
    const sel = document.getElementById('mogo-entry-student');
    if (!sel) return;
    const students = HubStore.state.students;
    if (!students.length) {
      sel.innerHTML = `<option value="">등록된 학생 없음 (먼저 학생 등록)</option>`;
      return;
    }
    sel.innerHTML = students.map(s => `<option value="${s.id}">${HubUI.escapeHtml(s.name)} (${s.grade}·${s.track})</option>`).join('');
    const active = HubStore.getActiveStudent();
    if (active) sel.value = active.id;
  }

  function resetEntryForm() {
    ['mogo-entry-title', 'mogo-entry-memo', 'mogo-opt-grade', 'mogo-opt-std', 'mogo-opt-pct', 'mogo-single-score'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    document.querySelectorAll('.mogo-multi-in').forEach(el => { el.value = ''; });
  }

  function handleEntrySubmit(e) {
    e.preventDefault();
    const studentId = document.getElementById('mogo-entry-student').value;
    if (!studentId) {
      HubUI.toast('먼저 상단 [학생 등록] 버튼으로 학생을 등록해 주세요.', 'error');
      return;
    }
    const date = document.getElementById('mogo-entry-date').value;
    const typeRadio = document.querySelector('input[name="mogo-entry-type"]:checked');
    const examType = typeRadio ? typeRadio.value : '교육청';
    const rawTitle = document.getElementById('mogo-entry-title').value.trim();
    const examTitle = rawTitle || `${date.slice(5, 7)}월 ${examType} 모의고사`;

    const parts = [];
    const og = document.getElementById('mogo-opt-grade').value.trim();
    const os = document.getElementById('mogo-opt-std').value.trim();
    const op = document.getElementById('mogo-opt-pct').value.trim();
    const bm = document.getElementById('mogo-entry-memo').value.trim();
    if (og) parts.push(`[등급: ${og}]`);
    if (os) parts.push(`[표점: ${os}]`);
    if (op) parts.push(`[백분위/컷: ${op}]`);
    if (bm) parts.push(bm);
    const memo = parts.join(' ');

    const toAdd = [];
    if (state.entryMode === 'MULTI') {
      HubStore.SUBJECTS_6.forEach(s => {
        const v = document.getElementById(`mogo-in-${s}`).value.trim();
        if (v !== '') {
          const max = HubStore.is50Pt(s) ? 50 : 100;
          toAdd.push({ subject: s, score: Math.max(0, Math.min(max, Number(v))) });
        }
      });
    } else {
      const s = document.getElementById('mogo-single-subj').value;
      const v = document.getElementById('mogo-single-score').value.trim();
      if (v !== '') {
        const max = HubStore.is50Pt(s) ? 50 : 100;
        toAdd.push({ subject: s, score: Math.max(0, Math.min(max, Number(v))) });
      }
    }

    if (!toAdd.length) {
      HubUI.toast('최소 1개 이상의 과목 원점수를 입력해 주세요.', 'error');
      return;
    }

    toAdd.forEach(item => {
      const idx = HubStore.state.mogoScores.findIndex(r =>
        r.studentId === studentId && r.date === date && r.examType === examType && r.examTitle === examTitle && r.subject === item.subject
      );
      if (idx >= 0) {
        HubStore.state.mogoScores[idx].score = item.score;
        if (memo) HubStore.state.mogoScores[idx].memo = memo;
      } else {
        HubStore.state.mogoScores.push({
          id: `MOGO-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          studentId, date, examType, examTitle,
          subject: item.subject,
          score: item.score,
          memo,
          sourceSagaId: null
        });
      }
    });

    HubStore.save();
    HubApp.renderGlobalStudentBar();
    resetEntryForm();
    renderRecentList();
    HubUI.toast(`[${examTitle}] ${toAdd.length}개 과목 성적이 저장되었습니다.`);
  }

  function renderRecentList() {
    const listEl = document.getElementById('mogo-recent-list');
    const cntEl = document.getElementById('mogo-recent-count');
    if (!listEl) return;
    const all = HubStore.state.mogoScores || [];
    if (cntEl) cntEl.textContent = `총 ${all.length}건`;
    const recent = [...all].slice(-12).reverse();
    if (!recent.length) {
      listEl.innerHTML = `<div class="py-6 text-center text-xs text-slate-400">기입된 성적이 없습니다.</div>`;
      return;
    }
    listEl.innerHTML = recent.map(r => {
      const stu = HubStore.getStudentById(r.studentId);
      return `
        <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-between gap-2 text-xs">
          <div class="min-w-0">
            <div class="font-bold text-slate-800 flex items-center gap-1.5">
              <span>${HubUI.escapeHtml(stu ? stu.name : r.studentId)}</span>
              <span style="color:${HubStore.SUBJECT_COLORS[r.subject]}">${r.subject} ${r.score}점</span>
              ${getExamTypeBadge(r.examType)}
            </div>
            <div class="text-[11px] text-slate-400 truncate mt-0.5">${r.date} · ${HubUI.escapeHtml(r.examTitle)}</div>
          </div>
          <button type="button" onclick="MogoMod.deleteRecord('${r.id}')" class="px-2 py-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 font-bold shrink-0">삭제</button>
        </div>
      `;
    }).join('');
  }

  function deleteRecord(recId) {
    HubStore.state.mogoScores = HubStore.state.mogoScores.filter(r => r.id !== recId);
    HubStore.save();
    HubApp.renderGlobalStudentBar();
    render();
    HubUI.toast('성적 기록이 삭제되었습니다.');
  }

  function downloadCSVTemplate() {
    const headers = ['학생ID', '학생이름', '시행일자', '시험구분', '시험명', '과목', '원점수', '메모'];
    const sample = [
      ['STU-101', '김민준', '2026-10-20', '교육청', '10월 학력평가', '국어', '92', '[등급: 국1/수1]'],
      ['STU-101', '김민준', '2026-10-20', '교육청', '10월 학력평가', '통합과학', '47.5', 'SAGA 0.5점 호환']
    ];
    const csv = '\uFEFF' + [headers, ...sample].map(row => row.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'EduHub_성적일괄업로드_양식.csv';
    a.click();
    URL.revokeObjectURL(a.href);
    HubUI.toast('CSV 업로드 양식이 다운로드되었습니다.');
  }

  function exportAllCSV() {
    const headers = ['학생ID', '학생이름', '학년', '계열', '시행일자', '시험구분', '시험명', '과목', '원점수', '메모'];
    const rows = HubStore.state.mogoScores.map(r => {
      const stu = HubStore.getStudentById(r.studentId);
      return [r.studentId, stu ? stu.name : '', stu ? stu.grade : '', stu ? stu.track : '', r.date, r.examType, r.examTitle, r.subject, r.score, r.memo || ''];
    });
    const csv = '\uFEFF' + [headers, ...rows].map(row => row.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `EduHub_전체성적원장_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
    HubUI.toast('전체 성적 원장 CSV가 다운로드되었습니다.');
  }

  function handleCSVUpload(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const lines = String(reader.result || '').split(/\r?\n/).filter(l => l.trim());
      if (lines.length <= 1) { HubUI.toast('CSV 파일에 유효한 데이터가 없습니다.', 'error'); return; }
      let added = 0;
      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(',').map(c => c.replace(/^"|"$/g, '').trim());
        if (cols.length < 7) continue;
        const [sid, sname, date, examType, examTitle, subject, scoreStr, memo] = cols;
        if (!HubStore.SUBJECTS_6.includes(subject)) continue;
        let stu = HubStore.state.students.find(s => s.id === sid || s.name === sname);
        if (!stu && sname) {
          const nid = sid && sid.startsWith('STU-') ? sid : `STU-${Date.now().toString().slice(-4)}${i}`;
          stu = { id: nid, name: sname, grade: '고2', track: '이과', memo: 'CSV 자동등록', mogo: { goals: { ...HubStore.DEFAULT_GOALS }, initialRecord: null, comment: '' }, saga: { targetScore: 45, counselorNote: '' }, curri: HubStore.createDefaultCurriProfile(sname, '고2', '이과') };
          HubStore.state.students.push(stu);
        }
        const scoreNum = Number(scoreStr);
        if (!stu || isNaN(scoreNum)) continue;
        HubStore.state.mogoScores.push({
          id: `MOGO-CSV-${Date.now()}-${i}`,
          studentId: stu.id,
          date: date || new Date().toISOString().slice(0, 10),
          examType: ['교육청', '평가원', '사설', '진단(기출)', '기타'].includes(examType) ? examType : '기타',
          examTitle: examTitle || 'CSV 일괄 업로드',
          subject,
          score: scoreNum,
          memo: memo || '',
          sourceSagaId: null
        });
        added++;
      }
      HubStore.save();
      HubApp.refreshAll();
      HubUI.toast(`CSV에서 총 ${added}건의 성적이 반영되었습니다.`);
    };
    reader.readAsText(file, 'UTF-8');
    event.target.value = '';
  }

  // ==========================================================================
  // 6. [SUB TAB 3 & 4] 학생 명부 & 전체 원장 렌더링
  // ==========================================================================
  function renderStudentsTable() {
    const tbody = document.getElementById('mogo-students-tbody');
    if (!tbody) return;
    const q = (document.getElementById('mogo-stu-search')?.value || '').trim().toLowerCase();
    const list = HubStore.state.students.filter(s => !q || s.name.toLowerCase().includes(q) || s.grade.includes(q) || s.track.includes(q));
    if (!list.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="py-8 text-center text-slate-400">등록된 학생이 없습니다.</td></tr>`;
      return;
    }
    tbody.innerHTML = list.map(s => {
      const sRecs = HubStore.state.mogoScores.filter(r => r.studentId === s.id);
      const sessCnt = new Set(sRecs.map(r => getExamSessionKey(r))).size;
      const currAvg = sRecs.length ? +(sRecs.reduce((a, b) => a + Number(b.score), 0) / sRecs.length).toFixed(1) : null;
      const initAvg = getStudentInitialScore(s, 'AVG');
      let growth = '';
      if (currAvg !== null && initAvg !== null) {
        const d = +(currAvg - initAvg).toFixed(1);
        growth = `<span class="ml-1 text-xs font-black ${d >= 0 ? 'text-emerald-600' : 'text-rose-500'}">(${d >= 0 ? '+' : ''}${d}${d >= 0 ? '▲' : '▼'})</span>`;
      }
      return `
        <tr class="hover:bg-slate-50">
          <td class="py-3 px-3 font-bold text-slate-900">
            <button type="button" onclick="MogoMod.jumpToStudent('${s.id}')" class="hover:text-indigo-600 hover:underline">${HubUI.escapeHtml(s.name)}</button>
            <span class="ml-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600">${s.grade}·${s.track}</span>
          </td>
          <td class="py-3 px-3 text-xs">${hasValidInitial(s) ? `<span class="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-bold">🌱 ${HubUI.escapeHtml(s.mogo.initialRecord.basis || '초기성적')}</span>` : '<span class="text-slate-400">미입력</span>'}</td>
          <td class="py-3 px-3 text-right font-bold text-emerald-700">${initAvg !== null ? initAvg + '점' : '-'}</td>
          <td class="py-3 px-3 text-right font-black text-slate-800">${currAvg !== null ? currAvg + '점' : '-'}${growth}</td>
          <td class="py-3 px-3 text-center text-xs font-semibold text-slate-600">${sessCnt}회 (${sRecs.length}과목)</td>
          <td class="py-3 px-3 text-right space-x-1 whitespace-nowrap">
            <button type="button" onclick="MogoMod.jumpToStudent('${s.id}')" class="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 font-bold text-xs">리포트</button>
            <button type="button" onclick="HubApp.openStudentModal(HubStore.getStudentById('${s.id}'))" class="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 font-bold text-xs">수정</button>
          </td>
        </tr>
      `;
    }).join('');
  }

  function jumpToStudent(id) {
    state.cohortMode = false;
    HubApp.setActiveStudent(id);
    switchSubTab('analytics');
  }

  function renderLedgerTable() {
    const stuSel = document.getElementById('mogo-led-stu');
    if (stuSel) {
      const prev = stuSel.value || 'ALL';
      stuSel.innerHTML = `<option value="ALL">전체 학생</option>` + HubStore.state.students.map(s => `<option value="${s.id}">${HubUI.escapeHtml(s.name)}</option>`).join('');
      if (prev === 'ALL' || HubStore.state.students.some(s => s.id === prev)) stuSel.value = prev;
    }

    const tbody = document.getElementById('mogo-ledger-tbody');
    if (!tbody) return;
    const fStu = stuSel?.value || 'ALL';
    const fType = document.getElementById('mogo-led-type')?.value || 'ALL';
    const fSubj = document.getElementById('mogo-led-subj')?.value || 'ALL';

    let list = [...(HubStore.state.mogoScores || [])];
    if (fStu !== 'ALL') list = list.filter(r => r.studentId === fStu);
    if (fType === 'REGULAR_ONLY') list = list.filter(r => r.examType !== '진단(기출)');
    else if (fType !== 'ALL') list = list.filter(r => r.examType === fType);
    if (fSubj !== 'ALL') list = list.filter(r => r.subject === fSubj);
    list.sort((a, b) => b.date.localeCompare(a.date));

    if (!list.length) {
      tbody.innerHTML = `<tr><td colspan="8" class="py-8 text-center text-slate-400">조회된 성적 원장 데이터가 없습니다.</td></tr>`;
      return;
    }

    tbody.innerHTML = list.map(r => {
      const stu = HubStore.getStudentById(r.studentId);
      const encKey = encodeURIComponent(getExamSessionKey(r));
      return `
        <tr class="hover:bg-indigo-50/40">
          <td class="py-2.5 px-3 font-mono text-[11px] text-slate-600">${r.date}</td>
          <td class="py-2.5 px-3 font-bold text-slate-800">${HubUI.escapeHtml(stu ? stu.name : r.studentId)}</td>
          <td class="py-2.5 px-3">${getExamTypeBadge(r.examType)}</td>
          <td class="py-2.5 px-3 font-bold text-slate-700 cursor-pointer hover:text-indigo-600" onclick="MogoMod.openDetailModal('${encKey}','${r.studentId}')">
            ${HubUI.escapeHtml(r.examTitle)}
            ${r.sourceSagaId ? '<span class="ml-1 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-bold">진단</span>' : ''}
            ${r.isPartial ? '<span class="ml-1 px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 text-[10px] font-bold">부분</span>' : ''}
          </td>
          <td class="py-2.5 px-3 font-bold" style="color:${HubStore.SUBJECT_COLORS[r.subject]}">${r.subject}</td>
          <td class="py-2.5 px-3 text-right font-black text-slate-900">${r.score}점</td>
          <td class="py-2.5 px-3 text-slate-500 max-w-[220px] truncate cursor-pointer hover:text-indigo-600" onclick="MogoMod.openDetailModal('${encKey}','${r.studentId}')">${HubUI.escapeHtml(r.memo || '-')}</td>
          <td class="py-2.5 px-3 text-right"><button type="button" onclick="MogoMod.deleteRecord('${r.id}')" class="text-slate-400 hover:text-rose-600 font-bold">삭제</button></td>
        </tr>
      `;
    }).join('');
  }

  // ==========================================================================
  // 7. 정밀 벡터 인쇄 실행 및 외부 인터페이스
  // ==========================================================================
  function printReport() {
    if (state.subTab !== 'analytics') {
      switchSubTab('analytics');
    }
    setTimeout(() => {
      HubPrint.printWorkspace('mogo', 'landscape');
    }, 100);
  }

  function render() {
    if (!state.mounted) mount();
    if (state.subTab === 'analytics') renderAnalytics();
    else if (state.subTab === 'entry') { populateEntrySelectors(); renderRecentList(); }
    else if (state.subTab === 'students') renderStudentsTable();
    else if (state.subTab === 'ledger') renderLedgerTable();
  }

  global.MogoMod = {
    render,
    switchSubTab,
    setCohortMode,
    setExamTypeFilter,
    setReportMode,
    setChartSubject,
    onVisChange,
    setEntryMode,
    resetEntryForm,
    deleteRecord,
    openDetailModal,
    closeDetailModal,
    saveComment,
    downloadCSVTemplate,
    exportAllCSV,
    handleCSVUpload,
    renderStudentsTable,
    renderLedgerTable,
    jumpToStudent,
    printReport
  };
})(window);