/* ============================================================================
 * EduHub 2028 — [워크스페이스 2] 통합사회·통합과학 500문항 정밀진단 모듈 (SAGA)
 * 경로: desktop/hub/js/mod_saga.js
 * ----------------------------------------------------------------------------
 * - 1. 채점 입력: 선지 자동채점 <-> O/X 직접 체크, 전체 O 채우기, 오답사유
 * - 2. 회차별 상세 진단: 배점별(1.5/2/2.5) 정답률, 영역/출제형태 차트, 오답리스트
 * - 3. 회차별 누적 분석: '미학습 단원' 제외 토글, 추이 차트, 숙달도, 오답키워드 Top10
 * - 4. 학습 상담 리포트: 계열 맞춤 제언, 카톡 복사, A4 세로 정밀 벡터 인쇄
 * - 5. 문항 DB 열람/확장: 500문항 검색 + 신규 회차/문항 추가
 * - [허브 시너지] 채점 저장 시 Mogo 원장 자동 Upsert + Curri:Fit 취약점 시그널 제공
 * ============================================================================ */

(function (global) {
  'use strict';

  const WRONG_REASONS = ['', '개념 부족', '자료 해석 오류', '선지 함정/실수', '미학습 단원', '시간 부족'];
  const CHOICE_SYMBOLS = { 1: '①', 2: '②', 3: '③', 4: '④', 5: '⑤' };

  const state = {
    mounted: false,
    subTab: 'grading',          // 'grading' | 'session' | 'cumulative' | 'report' | 'db'
    gradingSubject: '통합사회',
    gradingExamCode: '2025-G1-06',
    gradingMode: 'choice',      // 'choice' | 'ox'
    gradingDraft: {},           // { [no]: { selectedChoice, isCorrect, wrongReason } }
    selectedSessionId: '',
    cumSubject: '통합사회',
    excludeUnlearned: false,
    reportSubject: 'ALL',
    charts: {
      sessionDomain: null,
      sessionQtype: null,
      cumTrend: null,
      cumQtype: null
    }
  };

  // ==========================================================================
  // 1. 정적 500문항 DB + 사용자 커스텀 DB 조회 헬퍼
  // ==========================================================================
  function getAllExams() {
    const map = new Map();
    const builtin = (global.SAGA_BUILTIN_DB && global.SAGA_BUILTIN_DB.exams) ? global.SAGA_BUILTIN_DB.exams : [];
    builtin.forEach(e => map.set(e.code, e));
    (HubStore.state.sagaCustomExams || []).forEach(e => map.set(e.code, e));
    return Array.from(map.values());
  }

  function getAllQuestions() {
    const builtin = (global.SAGA_BUILTIN_DB && global.SAGA_BUILTIN_DB.questions) ? global.SAGA_BUILTIN_DB.questions : [];
    return [...builtin, ...(HubStore.state.sagaCustomQuestions || [])];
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

  function getStudentSagaRecords(studentId, subject = null) {
    if (!studentId) return [];
    return (HubStore.state.sagaRecords || [])
      .filter(r => r.studentId === studentId && (!subject || r.subject === subject))
      .sort((a, b) => (a.examCode > b.examCode ? 1 : -1));
  }

  function destroyChart(key) {
    if (state.charts[key]) {
      state.charts[key].destroy();
      state.charts[key] = null;
    }
  }

  // 계열 표기 정규화 ('이과' -> '자연', '문과' -> '인문')
  function normalizeTrackLabel(track) {
    if (track === '이과' || track === '자연') return '자연';
    if (track === '문과' || track === '인문') return '인문';
    return '통합';
  }

  // ==========================================================================
  // 2. 워크스페이스 마운트 (HTML 스켈레톤 1회 생성)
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
            <i class="fa-solid fa-pen-to-square"></i><span>1. 채점 입력</span>
          </button>
          <button type="button" data-saga-tab="session" onclick="SagaMod.switchSubTab('session')"
            class="saga-sub-tab sub-tab-btn px-3.5 py-2 rounded-lg text-xs font-bold text-slate-600 whitespace-nowrap transition flex items-center gap-1.5">
            <i class="fa-solid fa-magnifying-glass-chart"></i><span>2. 회차별 상세 진단</span>
          </button>
          <button type="button" data-saga-tab="cumulative" onclick="SagaMod.switchSubTab('cumulative')"
            class="saga-sub-tab sub-tab-btn px-3.5 py-2 rounded-lg text-xs font-bold text-slate-600 whitespace-nowrap transition flex items-center gap-1.5">
            <i class="fa-solid fa-layer-group"></i><span>3. 회차별 누적 분석</span>
          </button>
          <button type="button" data-saga-tab="report" onclick="SagaMod.switchSubTab('report')"
            class="saga-sub-tab sub-tab-btn px-3.5 py-2 rounded-lg text-xs font-bold text-slate-600 whitespace-nowrap transition flex items-center gap-1.5">
            <i class="fa-solid fa-file-lines"></i><span>4. 학습 상담 리포트</span>
          </button>
          <button type="button" data-saga-tab="db" onclick="SagaMod.switchSubTab('db')"
            class="saga-sub-tab sub-tab-btn px-3.5 py-2 rounded-lg text-xs font-bold text-slate-600 whitespace-nowrap transition flex items-center gap-1.5">
            <i class="fa-solid fa-database"></i><span>5. 500문항 DB·확장</span>
          </button>
        </div>

        <div class="flex items-center gap-2">
          <button type="button" onclick="SagaMod.printReport()"
            class="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-sm transition flex items-center gap-1.5">
            <i class="fa-solid fa-print"></i><span>A4 세로 리포트 인쇄 / PDF</span>
          </button>
        </div>
      </div>

      <!-- 학생 미선택(임시모드) 안내 배너 -->
      <div id="saga-no-student-alert" class="hidden no-print mb-4 p-4 rounded-2xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div class="flex items-center gap-2.5 text-amber-900 font-bold">
          <i class="fa-solid fa-circle-info text-amber-600 text-base"></i>
          <span>현재 [임시 상담 모드]입니다. 채점 저장 및 누적 진단을 위해 상단에서 정식 학생을 선택하거나 새로 등록해 주세요.</span>
        </div>
        <button type="button" onclick="HubApp.openStudentModal(null)" class="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold">+ 학생 등록하기</button>
      </div>

      <!-- ==================== [SUB TAB 1] 채점 입력 ==================== -->
      <div id="saga-pane-grading" class="saga-pane no-print space-y-4">
        <div class="hub-card p-4 space-y-4">
          <div class="flex flex-wrap items-end justify-between gap-4">
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-1 min-w-[260px]">
              <div>
                <label class="block text-xs font-bold text-slate-600 mb-1">진행 과목</label>
                <div class="grid grid-cols-2 gap-1.5 bg-slate-100 p-1 rounded-xl">
                  <button type="button" data-saga-subj="통합사회" onclick="SagaMod.setGradingSubject('통합사회')"
                    class="saga-subj-btn py-1.5 rounded-lg text-xs font-bold bg-white text-indigo-700 shadow-sm transition">통합사회</button>
                  <button type="button" data-saga-subj="통합과학" onclick="SagaMod.setGradingSubject('통합과학')"
                    class="saga-subj-btn py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:text-slate-900 transition">통합과학</button>
                </div>
              </div>
              <div>
                <label for="saga-exam-select" class="block text-xs font-bold text-slate-600 mb-1">진행 회차 선택 (10회차+)</label>
                <select id="saga-exam-select" onchange="SagaMod.setGradingExam(this.value)"
                  class="w-full px-3 py-2 text-xs font-bold border border-slate-300 rounded-xl bg-white focus:outline-none focus:border-indigo-600"></select>
              </div>
              <div>
                <label for="saga-date-input" class="block text-xs font-bold text-slate-600 mb-1">응시 / 입력 일자</label>
                <input id="saga-date-input" type="date"
                  class="w-full px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-xl bg-white focus:outline-none focus:border-indigo-600" />
              </div>
            </div>

            <div class="flex flex-col items-start sm:items-end gap-1">
              <span class="text-xs font-bold text-slate-600">채점 입력 방식</span>
              <div class="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200">
                <button type="button" id="saga-mode-choice" onclick="SagaMod.setGradingMode('choice')"
                  class="px-3 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 text-white shadow-sm transition">
                  <i class="fa-solid fa-list-ol mr-1"></i>선지 입력 (자동채점)
                </button>
                <button type="button" id="saga-mode-ox" onclick="SagaMod.setGradingMode('ox')"
                  class="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:text-slate-900 transition">
                  <i class="fa-solid fa-check-double mr-1"></i>O / X 직접 체크
                </button>
              </div>
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
            <div class="flex flex-wrap items-center gap-2.5 text-xs">
              <div class="px-3 py-1.5 rounded-xl bg-indigo-50 border border-indigo-100">
                <span class="text-indigo-600 font-semibold">예상 점수</span>
                <span id="saga-live-score" class="ml-1.5 text-base font-black text-indigo-900 tabular-nums">0</span>
                <span class="text-indigo-600">/ 50점</span>
              </div>
              <div class="px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-100">
                <span class="text-emerald-700 font-semibold">정답 문항</span>
                <span id="saga-live-correct" class="ml-1.5 text-base font-black text-emerald-900 tabular-nums">0</span>
                <span class="text-emerald-700">/ 25</span>
              </div>
              <div class="px-3 py-1.5 rounded-xl bg-slate-100 border border-slate-200">
                <span class="text-slate-600 font-semibold">입력 완료</span>
                <span id="saga-live-filled" class="ml-1.5 font-bold text-slate-800 tabular-nums">0 / 25</span>
              </div>
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <button type="button" onclick="SagaMod.markAllCorrect()"
                class="px-3 py-1.5 rounded-xl bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 text-xs font-bold transition">
                <i class="fa-solid fa-check mr-1"></i>전체 O 채우기
              </button>
              <button type="button" onclick="SagaMod.resetDraft()"
                class="px-3 py-1.5 rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200 text-xs font-bold transition">
                <i class="fa-solid fa-rotate-left mr-1"></i>초기화
              </button>
              <button type="button" onclick="SagaMod.saveGrading()"
                class="px-4 py-1.5 rounded-xl bg-indigo-600 text-white hover:bg-indigo-700 text-xs font-extrabold shadow-sm transition">
                <i class="fa-solid fa-floppy-disk mr-1"></i>진단 저장 (+Mogo 자동연동)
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
                  <th class="py-2.5 px-2 w-12 text-center">정답</th>
                  <th class="py-2.5 px-3 min-w-[185px]">학생 응답 / 채점</th>
                  <th class="py-2.5 px-2 w-14 text-center">결과</th>
                  <th class="py-2.5 px-2.5 min-w-[140px]">오답 사유</th>
                  <th class="py-2.5 px-3 min-w-[260px]">문항 DB 메타 (분과·단원·출제형태·키워드)</th>
                  <th class="py-2.5 px-2 w-24 text-center">원문 링크</th>
                </tr>
              </thead>
              <tbody id="saga-grading-tbody" class="divide-y divide-slate-100 text-xs"></tbody>
            </table>
          </div>
        </div>
      </div>

      <!-- ==================== [SUB TAB 2] 회차별 상세 진단 ==================== -->
      <div id="saga-pane-session" class="saga-pane hidden no-print space-y-5">
        <div class="hub-card p-4 flex flex-wrap items-center justify-between gap-3">
          <div class="flex flex-wrap items-center gap-2.5">
            <label for="saga-session-select" class="text-xs font-extrabold text-slate-800">진단할 응시 회차:</label>
            <select id="saga-session-select" onchange="SagaMod.setSelectedSession(this.value)"
              class="px-3 py-2 text-xs font-bold border border-slate-300 rounded-xl bg-white min-w-[260px] focus:outline-none focus:border-indigo-600"></select>
          </div>
          <button type="button" onclick="SagaMod.deleteSelectedSession()"
            class="px-3 py-1.5 rounded-xl bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200 text-xs font-bold transition">
            <i class="fa-solid fa-trash-can mr-1"></i>이 회차 기록 삭제
          </button>
        </div>

        <div id="saga-session-empty" class="hidden hub-card p-10 text-center text-slate-500">
          <i class="fa-regular fa-folder-open text-3xl mb-2 text-slate-400"></i>
          <p class="text-sm font-bold text-slate-700">선택한 학생의 통사·통과 정밀 채점 기록이 없습니다.</p>
          <p class="text-xs mt-1">[1. 채점 입력] 탭에서 과목과 회차를 선택해 채점 결과를 저장해 주세요.</p>
        </div>

        <div id="saga-session-content" class="space-y-5">
          <div class="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div class="hub-card p-4">
              <p class="text-[11px] font-bold text-slate-500">총점 (50점 만점)</p>
              <p id="saga-kpi-score" class="text-2xl font-black text-indigo-700 mt-1 tabular-nums">-</p>
              <p id="saga-kpi-rate" class="text-[11px] text-slate-500 mt-0.5">-</p>
            </div>
            <div class="hub-card p-4">
              <p class="text-[11px] font-bold text-slate-500">배점별 정답률 (1.5 / 2.0 / 2.5점)</p>
              <div id="saga-kpi-pts" class="text-xs font-semibold text-slate-800 mt-1.5 space-y-0.5">-</div>
            </div>
            <div class="hub-card p-4">
              <p class="text-[11px] font-bold text-slate-500">가장 강한 영역</p>
              <p id="saga-kpi-strong" class="text-sm font-extrabold text-emerald-700 mt-1.5">-</p>
            </div>
            <div class="hub-card p-4">
              <p class="text-[11px] font-bold text-slate-500">최우선 보완 영역</p>
              <p id="saga-kpi-weak" class="text-sm font-extrabold text-rose-700 mt-1.5">-</p>
            </div>
          </div>

          <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div class="hub-card p-4">
              <h3 id="saga-s-chart1-title" class="text-xs sm:text-sm font-extrabold text-slate-800 mb-3">영역별 정답률 (%)</h3>
              <div class="relative h-64"><canvas id="saga-chart-s-domain"></canvas></div>
            </div>
            <div class="hub-card p-4">
              <h3 class="text-xs sm:text-sm font-extrabold text-slate-800 mb-3">문제 출제형태별 정답률 (%)</h3>
              <div class="relative h-64"><canvas id="saga-chart-s-qtype"></canvas></div>
            </div>
          </div>

          <div class="hub-card p-4">
            <div class="flex items-center justify-between mb-3">
              <h3 class="text-sm font-extrabold text-slate-800"><i class="fa-solid fa-circle-xmark text-rose-500 mr-1.5"></i>회차 오답 문항 정밀 분석</h3>
              <span id="saga-s-wrong-badge" class="text-xs font-bold px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-700"></span>
            </div>
            <div id="saga-s-wrong-list" class="space-y-2.5"></div>
          </div>
        </div>
      </div>

      <!-- ==================== [SUB TAB 3] 회차별 누적 분석 ==================== -->
      <div id="saga-pane-cumulative" class="saga-pane hidden no-print space-y-5">
        <div class="hub-card p-4 flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2">
            <span class="text-xs font-extrabold text-slate-800 mr-1">과목 필터:</span>
            <button type="button" data-saga-cum="통합사회" onclick="SagaMod.setCumSubject('통합사회')"
              class="saga-cum-btn px-3 py-1.5 rounded-xl text-xs font-bold bg-indigo-600 text-white transition">통합사회 누적</button>
            <button type="button" data-saga-cum="통합과학" onclick="SagaMod.setCumSubject('통합과학')"
              class="saga-cum-btn px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 transition">통합과학 누적</button>
          </div>
          <label class="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer select-none">
            <input id="saga-exclude-unlearned" type="checkbox" onchange="SagaMod.setExcludeUnlearned(this.checked)" class="rounded accent-indigo-600" />
            <span>'미학습 단원' 오답 제외하고 실력 진단</span>
          </label>
        </div>

        <div id="saga-cum-empty" class="hidden hub-card p-10 text-center text-slate-500">
          <i class="fa-solid fa-chart-area text-3xl mb-2 text-slate-400"></i>
          <p class="text-sm font-bold text-slate-700">해당 과목의 누적 응시 기록이 없습니다.</p>
        </div>

        <div id="saga-cum-content" class="space-y-5">
          <div class="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div class="hub-card p-4">
              <p class="text-[11px] font-bold text-slate-500">누적 응시 회차 / 문항</p>
              <p id="saga-cum-exams" class="text-xl font-black text-slate-900 mt-1">-</p>
            </div>
            <div class="hub-card p-4">
              <p class="text-[11px] font-bold text-slate-500">누적 평균 점수</p>
              <p id="saga-cum-avg" class="text-xl font-black text-indigo-700 mt-1">-</p>
            </div>
            <div class="hub-card p-4">
              <p class="text-[11px] font-bold text-slate-500">최근 점수 변화</p>
              <p id="saga-cum-trend" class="text-xl font-black mt-1">-</p>
            </div>
            <div class="hub-card p-4">
              <p class="text-[11px] font-bold text-slate-500">최다 오답 사유</p>
              <p id="saga-cum-reason" class="text-sm font-extrabold text-amber-700 mt-1.5">-</p>
            </div>
          </div>

          <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div class="hub-card p-4">
              <h3 class="text-xs sm:text-sm font-extrabold text-slate-800 mb-3">회차별 점수 추이 (50점 만점)</h3>
              <div class="relative h-60"><canvas id="saga-chart-c-trend"></canvas></div>
            </div>
            <div class="hub-card p-4">
              <h3 class="text-xs sm:text-sm font-extrabold text-slate-800 mb-3">누적 출제형태별 정답률 (%)</h3>
              <div class="relative h-60"><canvas id="saga-chart-c-qtype"></canvas></div>
            </div>
          </div>

          <div class="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div class="lg:col-span-2 hub-card p-4">
              <h3 class="text-sm font-extrabold text-slate-800 mb-3">누적 영역별 문항 습득 경험</h3>
              <div class="overflow-x-auto">
                <table class="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr class="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                      <th class="py-2 px-3">영역 (대단원 / 세부분과)</th>
                      <th class="py-2 px-2 text-center">풀이</th>
                      <th class="py-2 px-2 text-center">정답</th>
                      <th class="py-2 px-2 text-center">정답률</th>
                      <th class="py-2 px-3 text-center">숙달 상태</th>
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

      <!-- ==================== [SUB TAB 4] 학습 상담 리포트 (A4 세로 인쇄 대상) ==================== -->
      <div id="saga-pane-report" class="saga-pane hidden space-y-4">
        <div class="no-print hub-card p-4 flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2.5">
            <label for="saga-rpt-subject" class="text-xs font-extrabold text-slate-800">리포트 대상 과목:</label>
            <select id="saga-rpt-subject" onchange="SagaMod.setReportSubject(this.value)"
              class="px-3 py-1.5 text-xs font-bold border border-slate-300 rounded-xl bg-white">
              <option value="ALL">통합사회 + 통합과학 종합</option>
              <option value="통합사회">통합사회 중심</option>
              <option value="통합과학">통합과학 중심</option>
            </select>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <button type="button" onclick="SagaMod.copyKakaoReport()"
              class="px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-900 text-xs font-extrabold shadow-sm transition">
              <i class="fa-solid fa-comment-dots mr-1"></i>카톡·문자 요약 복사
            </button>
            <button type="button" onclick="SagaMod.printReport()"
              class="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold shadow-sm transition">
              <i class="fa-solid fa-print mr-1"></i>A4 세로 인쇄 / PDF
            </button>
          </div>
        </div>

        <div id="saga-printable-report" class="print-root hub-card p-6 sm:p-8 space-y-5 bg-white">
          <div class="border-b-2 border-slate-900 pb-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p class="text-[11px] font-extrabold text-indigo-600 tracking-wider uppercase">EduHub SAGA Diagnostic Report</p>
              <h2 class="text-xl sm:text-2xl font-black text-slate-900 mt-0.5">통합사회·통합과학 정밀 학습 진단 리포트</h2>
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
              placeholder="학생과의 상담 내용, 차기 목표 회차 및 주간 보완 과제를 입력하세요. (인쇄 시 그대로 반영됩니다)"
              class="w-full p-3 text-xs sm:text-sm border border-slate-300 rounded-xl focus:outline-none focus:border-indigo-600"></textarea>
          </div>
        </div>
      </div>

      <!-- ==================== [SUB TAB 5] 500문항 DB 열람 및 신규 문항 추가 ==================== -->
      <div id="saga-pane-db" class="saga-pane hidden no-print space-y-4">
        <div class="hub-card p-5 space-y-3.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 class="text-sm sm:text-base font-black text-slate-900">
                <i class="fa-solid fa-table-list text-indigo-600 mr-1.5"></i>내장 문항 출제유형 DB 열람 (기본 500문항 + 사용자 추가)
              </h3>
              <p class="text-xs text-slate-500">키워드, 대단원, 출제형태로 문항을 검색하거나 추후 신규 모의고사 문항을 추가할 수 있습니다.</p>
            </div>
            <button type="button" onclick="SagaMod.openAddQuestionModal()"
              class="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-sm">
              <i class="fa-solid fa-plus mr-1"></i>신규 문항 / 회차 추가
            </button>
          </div>

          <div class="flex flex-wrap gap-2">
            <select id="saga-db-subj" onchange="SagaMod.renderDBViewer()" class="px-2.5 py-1.5 text-xs font-bold border border-slate-300 rounded-xl bg-white">
              <option value="ALL">전체 과목 (500+)</option>
              <option value="통합사회">통합사회</option>
              <option value="통합과학">통합과학</option>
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
                  <th class="py-2 px-2">분과</th>
                  <th class="py-2 px-2">대단원 · 중단원</th>
                  <th class="py-2 px-2">출제형태 · 제시자료</th>
                  <th class="py-2 px-2">핵심 키워드</th>
                </tr>
              </thead>
              <tbody id="saga-db-tbody" class="divide-y divide-slate-100"></tbody>
            </table>
          </div>
        </div>
      </div>

      <!-- ==================== 신규 문항/회차 추가 모달 ==================== -->
      <div id="saga-addq-modal" class="no-print fixed inset-0 z-50 hidden items-center justify-center p-4 bg-slate-900/55 backdrop-blur-sm">
        <div class="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 max-h-[90vh] overflow-y-auto animate-fade-in space-y-4">
          <div class="flex items-center justify-between pb-3 border-b border-slate-100">
            <h3 class="text-base font-black text-slate-900">신규 문항 / 모의고사 회차 추가</h3>
            <button type="button" onclick="SagaMod.closeAddQuestionModal()" class="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center">
              <i class="fa-solid fa-xmark"></i>
            </button>
          </div>
          <form id="saga-addq-form" class="space-y-3 text-xs">
            <div class="grid grid-cols-2 gap-3">
              <div>
                <label class="block font-bold text-slate-600 mb-1">과목 *</label>
                <select id="saga-nq-subject" class="w-full px-2.5 py-2 border border-slate-300 rounded-xl bg-white font-bold">
                  <option value="통합사회">통합사회</option>
                  <option value="통합과학">통합과학</option>
                </select>
              </div>
              <div>
                <label class="block font-bold text-slate-600 mb-1">회차코드 *</label>
                <input id="saga-nq-code" type="text" required placeholder="예: 2027-G1-03" class="w-full px-2.5 py-2 border border-slate-300 rounded-xl" />
              </div>
              <div>
                <label class="block font-bold text-slate-600 mb-1">회차 표시명 *</label>
                <input id="saga-nq-label" type="text" required placeholder="예: 2027년 3월 고1" class="w-full px-2.5 py-2 border border-slate-300 rounded-xl" />
              </div>
              <div>
                <label class="block font-bold text-slate-600 mb-1">문항 번호 *</label>
                <input id="saga-nq-no" type="number" min="1" max="50" required value="1" class="w-full px-2.5 py-2 border border-slate-300 rounded-xl" />
              </div>
              <div>
                <label class="block font-bold text-slate-600 mb-1">배점 *</label>
                <select id="saga-nq-pts" class="w-full px-2.5 py-2 border border-slate-300 rounded-xl bg-white">
                  <option value="1.5">1.5점</option>
                  <option value="2" selected>2.0점</option>
                  <option value="2.5">2.5점</option>
                </select>
              </div>
              <div>
                <label class="block font-bold text-slate-600 mb-1">정답 (1~5) *</label>
                <select id="saga-nq-ans" class="w-full px-2.5 py-2 border border-slate-300 rounded-xl bg-white">
                  <option value="1">① (1)</option>
                  <option value="2">② (2)</option>
                  <option value="3">③ (3)</option>
                  <option value="4">④ (4)</option>
                  <option value="5">⑤ (5)</option>
                </select>
              </div>
              <div>
                <label class="block font-bold text-slate-600 mb-1">세부분과 (과학 기준)</label>
                <select id="saga-nq-branch" class="w-full px-2.5 py-2 border border-slate-300 rounded-xl bg-white">
                  <option value="통합사회">통합사회</option>
                  <option value="물리학">물리학</option>
                  <option value="화학">화학</option>
                  <option value="생명과학">생명과학</option>
                  <option value="지구과학">지구과학</option>
                  <option value="융합">융합</option>
                </select>
              </div>
              <div>
                <label class="block font-bold text-slate-600 mb-1">문제출제형태</label>
                <select id="saga-nq-qtype" class="w-full px-2.5 py-2 border border-slate-300 rounded-xl bg-white">
                  <option value="단독 지문/개념형">단독 지문/개념형</option>
                  <option value="자료 분석형">자료 분석형</option>
                  <option value="시각 자료형">시각 자료형</option>
                  <option value="비교/대화형">비교/대화형</option>
                </select>
              </div>
            </div>
            <div class="grid grid-cols-2 gap-3">
              <div>
                <label class="block font-bold text-slate-600 mb-1">대단원 *</label>
                <input id="saga-nq-unit1" type="text" required placeholder="예: Ⅱ. 물질과 규칙성" class="w-full px-2.5 py-2 border border-slate-300 rounded-xl" />
              </div>
              <div>
                <label class="block font-bold text-slate-600 mb-1">중단원</label>
                <input id="saga-nq-unit2" type="text" placeholder="예: 1. 우주 초기의 원소" class="w-full px-2.5 py-2 border border-slate-300 rounded-xl" />
              </div>
            </div>
            <div>
              <label class="block font-bold text-slate-600 mb-1">제시자료 세부형태</label>
              <input id="saga-nq-mat" type="text" placeholder="예: 그래프 및 실험 모식도" class="w-full px-2.5 py-2 border border-slate-300 rounded-xl" />
            </div>
            <div>
              <label class="block font-bold text-slate-600 mb-1">공식 출제의도</label>
              <input id="saga-nq-intent" type="text" placeholder="예: [출제의도] ..." class="w-full px-2.5 py-2 border border-slate-300 rounded-xl" />
            </div>
            <div>
              <label class="block font-bold text-slate-600 mb-1">핵심개념 키워드 (쉼표 구분)</label>
              <input id="saga-nq-kw" type="text" placeholder="예: 스펙트럼, 빅뱅 우주론" class="w-full px-2.5 py-2 border border-slate-300 rounded-xl" />
            </div>
            <div class="flex justify-end gap-2 pt-2">
              <button type="button" onclick="SagaMod.closeAddQuestionModal()" class="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 font-bold">취소</button>
              <button type="submit" class="px-4 py-2 rounded-xl bg-indigo-600 text-white font-bold">문항 추가</button>
            </div>
          </form>
        </div>
      </div>
    `;

    document.getElementById('saga-date-input').value = new Date().toISOString().slice(0, 10);

    // 채점 테이블 이벤트 위임
    document.getElementById('saga-grading-tbody').addEventListener('click', e => {
      const btn = e.target.closest('button[data-sact]');
      if (!btn) return;
      const act = btn.dataset.sact;
      const no = parseInt(btn.dataset.no, 10);
      const q = getQuestionsForExam(state.gradingSubject, state.gradingExamCode).find(x => x.no === no);
      if (!q) return;

      if (!state.gradingDraft[no]) state.gradingDraft[no] = { selectedChoice: null, isCorrect: null, wrongReason: '' };
      if (act === 'choice') {
        const val = parseInt(btn.dataset.val, 10);
        state.gradingDraft[no].selectedChoice = val;
        state.gradingDraft[no].isCorrect = (val === q.ans);
        if (val === q.ans) state.gradingDraft[no].wrongReason = '';
      } else if (act === 'ox') {
        const ok = btn.dataset.val === 'true';
        state.gradingDraft[no].isCorrect = ok;
        state.gradingDraft[no].selectedChoice = ok ? q.ans : null;
        if (ok) state.gradingDraft[no].wrongReason = '';
      }
      renderGradingTable();
    });

    document.getElementById('saga-grading-tbody').addEventListener('change', e => {
      const sel = e.target.closest('select[data-sact="reason"]');
      if (!sel) return;
      const no = parseInt(sel.dataset.no, 10);
      if (!state.gradingDraft[no]) state.gradingDraft[no] = { selectedChoice: null, isCorrect: false, wrongReason: '' };
      state.gradingDraft[no].wrongReason = sel.value;
    });

    // 신규 문항 추가 폼 제출
    document.getElementById('saga-addq-form').addEventListener('submit', handleAddQuestionSubmit);
    state.mounted = true;
  }

  // ==========================================================================
  // 3. 서브 탭 & 채점 입력 로직
  // ==========================================================================
  function switchSubTab(tab) {
    state.subTab = tab;
    document.querySelectorAll('.saga-sub-tab').forEach(b => b.classList.toggle('active', b.dataset.sagaTab === tab));
    document.querySelectorAll('.saga-pane').forEach(p => p.classList.toggle('hidden', p.id !== `saga-pane-${tab}`));
    render();
  }

  function populateExamDropdowns() {
    const exams = getAllExams();
    const gSel = document.getElementById('saga-exam-select');
    if (gSel) {
      gSel.innerHTML = exams.map(e => `<option value="${e.code}" ${e.code === state.gradingExamCode ? 'selected' : ''}>${HubUI.escapeHtml(e.label)} (${e.code})</option>`).join('');
    }
    const dbSel = document.getElementById('saga-db-exam');
    if (dbSel) {
      const prev = dbSel.value || 'ALL';
      dbSel.innerHTML = `<option value="ALL">전체 회차</option>` + exams.map(e => `<option value="${e.code}">${HubUI.escapeHtml(e.label)} (${e.code})</option>`).join('');
      if (prev === 'ALL' || exams.some(e => e.code === prev)) dbSel.value = prev;
    }
  }

  function loadDraftFromExisting() {
    state.gradingDraft = {};
    const stu = HubStore.getActiveStudent();
    if (!stu) return;
    const found = (HubStore.state.sagaRecords || []).find(
      r => r.studentId === stu.id && r.subject === state.gradingSubject && r.examCode === state.gradingExamCode
    );
    if (found && found.answers) {
      state.gradingDraft = JSON.parse(JSON.stringify(found.answers));
      if (found.date) document.getElementById('saga-date-input').value = found.date;
    }
  }

  function setGradingSubject(subj) {
    state.gradingSubject = subj;
    document.querySelectorAll('.saga-subj-btn').forEach(b => {
      b.className = b.dataset.sagaSubj === subj
        ? 'saga-subj-btn py-1.5 rounded-lg text-xs font-bold bg-white text-indigo-700 shadow-sm transition'
        : 'saga-subj-btn py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:text-slate-900 transition';
    });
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

  function updateGradingLiveKPIs() {
    const qs = getQuestionsForExam(state.gradingSubject, state.gradingExamCode);
    let score = 0, correct = 0, filled = 0;
    qs.forEach(q => {
      const e = state.gradingDraft[q.no];
      if (e && e.isCorrect !== null && e.isCorrect !== undefined) {
        filled++;
        if (e.isCorrect) { correct++; score += q.pts; }
      }
    });
    document.getElementById('saga-live-score').textContent = score.toFixed(1).replace(/\.0$/, '');
    document.getElementById('saga-live-correct').textContent = correct;
    document.getElementById('saga-live-filled').textContent = `${filled} / ${qs.length}`;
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

      let inputHtml = '';
      if (state.gradingMode === 'choice') {
        inputHtml = `<div class="flex items-center gap-1">` + [1, 2, 3, 4, 5].map(num => {
          let cls = 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100';
          if (e.selectedChoice === num) cls = num === q.ans ? 'selected-correct' : 'selected-wrong';
          return `<button type="button" data-sact="choice" data-no="${q.no}" data-val="${num}" class="choice-btn w-7 h-7 rounded-md border text-xs font-semibold ${cls}">${CHOICE_SYMBOLS[num]}</button>`;
        }).join('') + `</div>`;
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

      const branchTag = q.subject === '통합과학'
        ? `<span class="px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 font-bold">${HubUI.escapeHtml(q.branch)}</span>`
        : `<span class="px-1.5 py-0.5 rounded bg-violet-100 text-violet-800 font-bold">${HubUI.escapeHtml(q.course)}</span>`;

      const links = `<div class="flex items-center justify-center gap-1">
        ${q.qUrl ? `<a href="${HubUI.escapeHtml(q.qUrl)}" target="_blank" rel="noopener noreferrer" class="px-1.5 py-1 rounded bg-slate-100 hover:bg-indigo-100 text-slate-700 hover:text-indigo-700 text-[11px] font-bold">문제</a>` : ''}
        ${q.aUrl ? `<a href="${HubUI.escapeHtml(q.aUrl)}" target="_blank" rel="noopener noreferrer" class="px-1.5 py-1 rounded bg-slate-100 hover:bg-emerald-100 text-slate-700 hover:text-emerald-700 text-[11px] font-bold">해설</a>` : ''}
      </div>`;

      return `
        <tr class="${rowBg}">
          <td class="py-2 px-2.5 text-center font-bold text-slate-800">${q.no}</td>
          <td class="py-2 px-2 text-center text-slate-600">${q.pts}</td>
          <td class="py-2 px-2 text-center font-bold text-indigo-700">${q.ansSymbol || CHOICE_SYMBOLS[q.ans]}</td>
          <td class="py-2 px-3">${inputHtml}</td>
          <td class="py-2 px-2 text-center">${resBadge}</td>
          <td class="py-2 px-2.5">${reasonSel}</td>
          <td class="py-2 px-3 leading-relaxed">
            <div class="flex flex-wrap items-center gap-1 mb-0.5">
              ${branchTag}
              <span class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">${HubUI.escapeHtml(q.qType)}</span>
              <span class="font-bold text-slate-700">${HubUI.escapeHtml(q.unit1)}</span>
            </div>
            <div class="text-slate-500 text-[11px] truncate max-w-xs" title="${HubUI.escapeHtml(q.keywords)}">${HubUI.escapeHtml(q.unit2)} · ${HubUI.escapeHtml(q.keywords)}</div>
          </td>
          <td class="py-2 px-2 text-center">${links}</td>
        </tr>
      `;
    }).join('');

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
    let filled = 0, totalScore = 0, correctCount = 0;
    const wrongDomains = {};
    const wrongQtypes = {};

    qs.forEach(q => {
      const e = state.gradingDraft[q.no];
      if (e && e.isCorrect !== null && e.isCorrect !== undefined) {
        filled++;
        if (e.isCorrect) {
          correctCount++;
          totalScore += q.pts;
        } else {
          const dKey = q.subject === '통합과학' ? q.branch : q.unit1;
          wrongDomains[dKey] = (wrongDomains[dKey] || 0) + 1;
          wrongQtypes[q.qType] = (wrongQtypes[q.qType] || 0) + 1;
        }
      }
    });

    if (filled === 0) {
      HubUI.toast('최소 1문항 이상 채점 결과를 입력해 주세요.', 'error');
      return;
    }

    const dateVal = document.getElementById('saga-date-input').value || new Date().toISOString().slice(0, 10);
    const list = HubStore.state.sagaRecords || [];
    const existingIdx = list.findIndex(r => r.studentId === stu.id && r.subject === state.gradingSubject && r.examCode === state.gradingExamCode);
    const examObj = getAllExams().find(e => e.code === state.gradingExamCode);

    const recObj = {
      id: existingIdx >= 0 ? list[existingIdx].id : `SAGA-${Date.now()}`,
      studentId: stu.id,
      subject: state.gradingSubject,
      examCode: state.gradingExamCode,
      examLabel: examObj ? examObj.label : state.gradingExamCode,
      date: dateVal,
      mode: state.gradingMode,
      answers: JSON.parse(JSON.stringify(state.gradingDraft)),
      totalScore: +totalScore.toFixed(1),
      correctCount
    };

    if (existingIdx >= 0) list[existingIdx] = recObj;
    else list.push(recObj);
    HubStore.state.sagaRecords = list;
    state.selectedSessionId = recObj.id;

    // [허브 시너지] Mogo 전과목 성적 원장에 중복 없이 자동 Upsert 연동
    const topWeakD = Object.entries(wrongDomains).sort((a, b) => b[1] - a[1])[0];
    const topWeakQ = Object.entries(wrongQtypes).sort((a, b) => b[1] - a[1])[0];
    const autoMemo = `[SAGA 정밀진단 자동연동] 정답 ${correctCount}/${qs.length} (${recObj.totalScore}점)` +
      (topWeakD ? ` · 주요 오답영역: ${topWeakD[0]}(${topWeakD[1]}문항)` : ' · 전 문항 정답') +
      (topWeakQ ? ` · 취약유형: ${topWeakQ[0]}` : '');
    HubStore.upsertMogoFromSaga(recObj, autoMemo);

    HubStore.save();
    HubApp.renderGlobalStudentBar();
    HubUI.toast(`[${recObj.subject} ${recObj.examCode}] ${recObj.totalScore}점 저장 완료! (전과목 성적관리 자동 반영됨)`);
  }

  // ==========================================================================
  // 4. [SUB TAB 2] 회차별 상세 진단
  // ==========================================================================
  function setSelectedSession(id) {
    state.selectedSessionId = id;
    renderSessionTab();
  }

  function deleteSelectedSession() {
    const id = state.selectedSessionId;
    if (!id) return;
    HubUI.confirm('응시 기록 삭제', '선택한 회차의 채점 기록과 Mogo 연동 성적을 함께 삭제할까요?', () => {
      HubStore.state.sagaRecords = (HubStore.state.sagaRecords || []).filter(r => r.id !== id);
      HubStore.removeMogoBySagaId(id);
      state.selectedSessionId = '';
      HubStore.save();
      HubApp.renderGlobalStudentBar();
      renderSessionTab();
      HubUI.toast('응시 기록이 삭제되었습니다.');
    });
  }

  function renderSessionTab() {
    const stu = HubStore.getActiveStudent();
    const sel = document.getElementById('saga-session-select');
    const emptyEl = document.getElementById('saga-session-empty');
    const contentEl = document.getElementById('saga-session-content');
    if (!sel) return;

    const recs = stu ? getStudentSagaRecords(stu.id) : [];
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
    sel.innerHTML = recs.map(r => `<option value="${r.id}" ${r.id === state.selectedSessionId ? 'selected' : ''}>[${r.subject}] ${HubUI.escapeHtml(getExamLabel(r.examCode))} — ${r.totalScore}점 (${r.correctCount}/25)</option>`).join('');

    const rec = recs.find(r => r.id === state.selectedSessionId);
    const qs = getQuestionsForExam(rec.subject, rec.examCode);
    const pct = qs.length ? Math.round((rec.correctCount / qs.length) * 100) : 0;

    document.getElementById('saga-kpi-score').textContent = `${rec.totalScore}점`;
    document.getElementById('saga-kpi-rate').textContent = `정답 ${rec.correctCount}/${qs.length} (${pct}%) · ${rec.date}`;

    const ptsStat = { 1.5: [0, 0], 2: [0, 0], 2.5: [0, 0] };
    const domStat = {};
    const qtStat = {};
    const wrongs = [];

    qs.forEach(q => {
      const ans = rec.answers[q.no] || { isCorrect: false };
      const ok = ans.isCorrect === true;
      if (!ptsStat[q.pts]) ptsStat[q.pts] = [0, 0];
      ptsStat[q.pts][1]++; if (ok) ptsStat[q.pts][0]++;

      const dKey = rec.subject === '통합과학' ? q.branch : q.unit1;
      if (!domStat[dKey]) domStat[dKey] = [0, 0];
      domStat[dKey][1]++; if (ok) domStat[dKey][0]++;

      if (!qtStat[q.qType]) qtStat[q.qType] = [0, 0];
      qtStat[q.qType][1]++; if (ok) qtStat[q.qType][0]++;

      if (!ok) wrongs.push({ q, ans });
    });

    document.getElementById('saga-kpi-pts').innerHTML = [1.5, 2, 2.5].map(p => {
      const [c, t] = ptsStat[p] || [0, 0];
      return `<div><span class="text-slate-500">${p}점:</span> <b>${c}/${t}</b> (${t ? Math.round((c / t) * 100) : 0}%)</div>`;
    }).join('');

    const domArr = Object.entries(domStat).map(([name, [c, t]]) => ({ name, c, t, rate: t ? Math.round((c / t) * 100) : 0 })).sort((a, b) => b.rate - a.rate);
    if (domArr.length) {
      document.getElementById('saga-kpi-strong').textContent = `${domArr[0].name} (${domArr[0].rate}%, ${domArr[0].c}/${domArr[0].t})`;
      const wk = domArr[domArr.length - 1];
      document.getElementById('saga-kpi-weak').textContent = `${wk.name} (${wk.rate}%, ${wk.c}/${wk.t})`;
    }

    document.getElementById('saga-s-chart1-title').textContent = rec.subject === '통합과학' ? '세부 분과별(물·화·생·지·융합) 정답률 (%)' : '대단원별 정답률 (%)';
    destroyChart('sessionDomain');
    state.charts.sessionDomain = new Chart(document.getElementById('saga-chart-s-domain'), {
      type: 'bar',
      data: {
        labels: domArr.map(d => d.name.length > 12 ? d.name.slice(0, 12) + '…' : d.name),
        datasets: [{ label: '정답률 (%)', data: domArr.map(d => d.rate), backgroundColor: domArr.map(d => d.rate >= 80 ? '#10b981' : (d.rate >= 60 ? '#4f46e5' : '#ef4444')), borderRadius: 6 }]
      },
      options: { responsive: true, maintainAspectRatio: false, scales: { y: { beginAtZero: true, max: 100 } }, plugins: { legend: { display: false } } }
    });

    const qtArr = Object.entries(qtStat).map(([name, [c, t]]) => ({ name, rate: t ? Math.round((c / t) * 100) : 0 }));
    destroyChart('sessionQtype');
    state.charts.sessionQtype = new Chart(document.getElementById('saga-chart-s-qtype'), {
      type: 'bar',
      data: { labels: qtArr.map(d => d.name), datasets: [{ label: '정답률 (%)', data: qtArr.map(d => d.rate), backgroundColor: '#6366f1', borderRadius: 6 }] },
      options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, scales: { x: { beginAtZero: true, max: 100 } }, plugins: { legend: { display: false } } }
    });

    document.getElementById('saga-s-wrong-badge').textContent = `오답 ${wrongs.length}문항`;
    const listEl = document.getElementById('saga-s-wrong-list');
    listEl.innerHTML = !wrongs.length
      ? `<p class="text-sm text-emerald-700 font-bold py-4 text-center">만점입니다! 오답 문항이 없습니다.</p>`
      : wrongs.map(({ q, ans }) => `
        <div class="p-3 rounded-xl border border-rose-200 bg-rose-50/40 flex flex-wrap items-start justify-between gap-2 text-xs">
          <div class="space-y-1 flex-1 min-w-[240px]">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="px-2 py-0.5 rounded bg-rose-600 text-white font-bold">${q.no}번 (${q.pts}점)</span>
              ${q.subject === '통합과학' ? `<span class="px-2 py-0.5 rounded bg-sky-100 text-sky-800 font-bold">${HubUI.escapeHtml(q.branch)}</span>` : ''}
              <span class="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700 font-semibold">${HubUI.escapeHtml(q.qType)}</span>
              <span class="font-bold text-slate-800">${HubUI.escapeHtml(q.unit1)} · ${HubUI.escapeHtml(q.unit2)}</span>
              ${ans.wrongReason ? `<span class="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-bold">${HubUI.escapeHtml(ans.wrongReason)}</span>` : ''}
            </div>
            <p class="text-slate-700"><b>출제의도:</b> ${HubUI.escapeHtml(q.intent)} <span class="text-slate-400">|</span> <b>제시자료:</b> ${HubUI.escapeHtml(q.matType)}</p>
            <p class="text-indigo-700 font-semibold"><i class="fa-solid fa-key mr-1"></i>${HubUI.escapeHtml(q.keywords)}</p>
          </div>
          <div class="flex items-center gap-1.5">
            <span class="text-slate-500">정답 ${q.ansSymbol}${ans.selectedChoice ? ` (선택 ${CHOICE_SYMBOLS[ans.selectedChoice]})` : ''}</span>
            ${q.qUrl ? `<a href="${HubUI.escapeHtml(q.qUrl)}" target="_blank" rel="noopener noreferrer" class="px-2 py-1 rounded bg-white border border-slate-300 font-bold">문제지</a>` : ''}
            ${q.aUrl ? `<a href="${HubUI.escapeHtml(q.aUrl)}" target="_blank" rel="noopener noreferrer" class="px-2 py-1 rounded bg-white border border-slate-300 font-bold">해설지</a>` : ''}
          </div>
        </div>
      `).join('');
  }

  // ==========================================================================
  // 5. [SUB TAB 3] 회차별 누적 분석 + Curri:Fit 취약점 시그널 브릿지
  // ==========================================================================
  function computeCumulative(studentId, subject, excludeUnlearned = false) {
    const recs = getStudentSagaRecords(studentId, subject);
    if (!recs.length) return null;

    const domainMap = {};
    const qtypeMap = {};
    const reasonMap = {};
    const keywordMap = {};
    const branchMap = {};
    const trend = [];
    let totalQ = 0, totalCorrect = 0, sumScore = 0;

    recs.forEach(r => {
      const qs = getQuestionsForExam(r.subject, r.examCode);
      let recScore = 0;
      qs.forEach(q => {
        const ans = r.answers[q.no] || { isCorrect: false, wrongReason: '' };
        const ok = ans.isCorrect === true;
        if (!ok && excludeUnlearned && ans.wrongReason === '미학습 단원') return;

        totalQ++;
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

        const dKey = subject === '통합과학' ? `${q.branch} (${q.unit1})` : q.unit1;
        if (!domainMap[dKey]) domainMap[dKey] = { total: 0, correct: 0 };
        domainMap[dKey].total++; if (ok) domainMap[dKey].correct++;

        if (!branchMap[q.branch]) branchMap[q.branch] = { total: 0, correct: 0 };
        branchMap[q.branch].total++; if (ok) branchMap[q.branch].correct++;

        if (!qtypeMap[q.qType]) qtypeMap[q.qType] = { total: 0, correct: 0 };
        qtypeMap[q.qType].total++; if (ok) qtypeMap[q.qType].correct++;
      });

      const sc = excludeUnlearned ? +recScore.toFixed(1) : r.totalScore;
      sumScore += sc;
      trend.push({ examCode: r.examCode, label: r.examCode, score: sc });
    });

    const domains = Object.entries(domainMap).map(([name, v]) => ({
      name, total: v.total, correct: v.correct, rate: v.total ? Math.round((v.correct / v.total) * 100) : 0
    })).sort((a, b) => a.rate - b.rate);

    const qtypes = Object.entries(qtypeMap).map(([name, v]) => ({
      name, total: v.total, correct: v.correct, rate: v.total ? Math.round((v.correct / v.total) * 100) : 0
    }));

    const topKeywords = Object.entries(keywordMap).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([kw, cnt]) => ({ kw, cnt }));
    const topReason = Object.entries(reasonMap).sort((a, b) => b[1] - a[1])[0];

    return {
      examCount: recs.length,
      totalQ,
      totalCorrect,
      avgScore: (sumScore / recs.length).toFixed(1),
      trend,
      domains,
      branchMap,
      qtypes,
      topKeywords,
      topReason: topReason ? `${topReason[0]} (${topReason[1]}회)` : '오답 없음'
    };
  }

  // [허브 시너지] Curri:Fit 2028 모듈이 통사·통과 취약점을 자동 프리필할 수 있도록 시그널 반환
  function getWeaknessSignalsForCurri(studentId) {
    const signals = { '통합사회': [], '통합과학': [] };
    if (!studentId) return signals;

    const soc = computeCumulative(studentId, '통합사회', true);
    if (soc) {
      const qtData = soc.qtypes.find(q => q.name === '자료 분석형');
      if (qtData && qtData.rate < 75) signals['통합사회'].push('경제·도표자료분석');
      if (soc.domains.some(d => d.name.includes('시장 경제') && d.rate < 75)) {
        if (!signals['통합사회'].includes('경제·도표자료분석')) signals['통합사회'].push('경제·도표자료분석');
      }
      if (soc.domains.some(d => (d.name.includes('정의') || d.name.includes('문화')) && d.rate < 75)) {
        signals['통합사회'].push('윤리·심화선지');
      }
      if (Number(soc.avgScore) < 35) signals['통합사회'].push('기초개념·암기부담');
    }

    const sci = computeCumulative(studentId, '통합과학', true);
    if (sci) {
      const phy = sci.branchMap['물리학'];
      const chm = sci.branchMap['화학'];
      const phyRate = phy && phy.total ? (phy.correct / phy.total) * 100 : 100;
      const chmRate = chm && chm.total ? (chm.correct / chm.total) * 100 : 100;
      if (phyRate < 75 || chmRate < 75) signals['통합과학'].push('물화·역학화학취약');
      const qtData = sci.qtypes.find(q => q.name === '자료 분석형');
      if (qtData && qtData.rate < 75) signals['통합과학'].push('자료해석·실험탐구');
      if (Number(sci.avgScore) < 35) signals['통합과학'].push('노베기초·용어독해');
    }
    return signals;
  }

  function setCumSubject(subj) {
    state.cumSubject = subj;
    document.querySelectorAll('.saga-cum-btn').forEach(b => {
      b.className = b.dataset.sagaCum === subj
        ? 'saga-cum-btn px-3 py-1.5 rounded-xl text-xs font-bold bg-indigo-600 text-white transition'
        : 'saga-cum-btn px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 transition';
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
    document.getElementById('saga-cum-avg').textContent = `${data.avgScore}점 / 50점`;
    document.getElementById('saga-cum-reason').textContent = data.topReason;

    const trEl = document.getElementById('saga-cum-trend');
    if (data.trend.length >= 2) {
      const diff = data.trend[data.trend.length - 1].score - data.trend[data.trend.length - 2].score;
      trEl.textContent = diff > 0 ? `+${diff.toFixed(1)}점 상승` : (diff < 0 ? `${diff.toFixed(1)}점 하락` : '변동 없음');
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
        datasets: [{ label: '점수 (50점 만점)', data: data.trend.map(t => t.score), borderColor: '#4f46e5', backgroundColor: 'rgba(79,70,229,0.12)', fill: true, tension: 0.25, pointRadius: 4.5 }]
      },
      options: { responsive: true, maintainAspectRatio: false, scales: { y: { beginAtZero: true, max: 50 } } }
    });

    destroyChart('cumQtype');
    state.charts.cumQtype = new Chart(document.getElementById('saga-chart-c-qtype'), {
      type: 'bar',
      data: {
        labels: data.qtypes.map(q => q.name),
        datasets: [{ label: '누적 정답률 (%)', data: data.qtypes.map(q => q.rate), backgroundColor: data.qtypes.map(q => q.rate >= 80 ? '#10b981' : (q.rate >= 60 ? '#6366f1' : '#ef4444')), borderRadius: 6 }]
      },
      options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, scales: { x: { beginAtZero: true, max: 100 } }, plugins: { legend: { display: false } } }
    });

    document.getElementById('saga-cum-mastery-tbody').innerHTML = data.domains.map(d => {
      const badge = d.rate >= 80
        ? `<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-[11px]">숙달</span>`
        : (d.rate >= 60 ? `<span class="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold text-[11px]">보통</span>` : `<span class="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 font-bold text-[11px]">집중 보완</span>`);
      return `<tr>
        <td class="py-2 px-3 font-semibold text-slate-800">${HubUI.escapeHtml(d.name)}</td>
        <td class="py-2 px-2 text-center text-slate-600">${d.total}</td>
        <td class="py-2 px-2 text-center font-bold">${d.correct}</td>
        <td class="py-2 px-2 text-center font-black ${d.rate < 60 ? 'text-rose-600' : 'text-indigo-700'}">${d.rate}%</td>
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
  // 6. [SUB TAB 4] 학습 상담 리포트 (카톡 복사 + A4 세로 정밀 벡터 인쇄)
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
    const subjects = state.reportSubject === 'ALL' ? ['통합사회', '통합과학'] : [state.reportSubject];
    const trackLbl = normalizeTrackLabel(stu.track);
    const sections = [];
    subjects.forEach(subj => {
      const data = computeCumulative(stu.id, subj, false);
      if (!data) return;
      const weakest = data.domains[0];
      const strongest = data.domains[data.domains.length - 1];
      const weakQtype = [...data.qtypes].sort((a, b) => a.rate - b.rate)[0];
      let advice = '';
      if (trackLbl === '인문' && subj === '통합과학') {
        advice = '인문계열 학생으로 통합과학 내 물리학·화학 계산 및 원리 문항에서 실수가 누적되기 쉬우므로 핵심 개념어와 공식 적용 패턴을 우선 안정화해야 합니다.';
      } else if (trackLbl === '자연' && subj === '통합사회') {
        advice = '자연계열 학생으로 통합사회 도표·통계 해석 및 윤리/경제 사상가 비교 문항에서 선지 함정을 주의해야 합니다. 제시자료 읽기 루틴을 고정하세요.';
      } else {
        advice = `${trackLbl}계열 주력 영역인 만큼 고난도(2.5점) 문항의 자료 해석 정확도를 끌어올려 안정적 1등급대 점수를 확보하는 것이 핵심입니다.`;
      }
      sections.push({ subj, data, weakest, strongest, weakQtype, advice, trackLbl });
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
      bodyEl.innerHTML = `<p class="text-sm text-slate-500 py-6 text-center">분석할 채점 기록이 없습니다. [1. 채점 입력]에서 기록을 저장해 주세요.</p>`;
      return;
    }

    bodyEl.innerHTML = sections.map(sec => {
      const kws = sec.data.topKeywords.slice(0, 5).map(k => k.kw).join(', ') || '없음';
      const pct = sec.data.totalQ ? Math.round((sec.data.totalCorrect / sec.data.totalQ) * 100) : 0;
      return `
        <div class="print-block border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3 bg-slate-50/40">
          <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
            <h3 class="text-base font-black text-slate-900">${sec.subj} 누적 진단 (${sec.data.examCount}회차 · 평균 ${sec.data.avgScore}점 / 50점)</h3>
            <span class="text-xs font-bold px-2.5 py-0.5 rounded-full bg-indigo-100 text-indigo-800">정답률 ${pct}%</span>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div class="bg-white p-3 rounded-xl border border-slate-200">
              <p class="font-extrabold text-emerald-700 mb-1"><i class="fa-solid fa-thumbs-up mr-1"></i>강점 영역</p>
              <p class="text-slate-700 font-semibold">${sec.strongest ? `${HubUI.escapeHtml(sec.strongest.name)} (${sec.strongest.rate}%)` : '-'}</p>
            </div>
            <div class="bg-white p-3 rounded-xl border border-slate-200">
              <p class="font-extrabold text-rose-700 mb-1"><i class="fa-solid fa-triangle-exclamation mr-1"></i>최우선 보완 영역</p>
              <p class="text-slate-700 font-semibold">${sec.weakest ? `${HubUI.escapeHtml(sec.weakest.name)} (${sec.weakest.rate}%)` : '-'}</p>
            </div>
          </div>
          <div class="text-xs text-slate-700 space-y-1.5 leading-relaxed bg-white p-3.5 rounded-xl border border-slate-200">
            <p><b>1. 출제형태 진단:</b> <span class="font-bold text-indigo-700">${sec.weakQtype ? HubUI.escapeHtml(sec.weakQtype.name) : '-'}</span> 유형의 정답률이 ${sec.weakQtype ? sec.weakQtype.rate : 0}%로 가장 낮습니다. 제시자료 독해 및 선지 소거 훈련이 필요합니다.</p>
            <p><b>2. ${sec.trackLbl}계열 맞춤 제언:</b> ${HubUI.escapeHtml(sec.advice)}</p>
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
    if (!sections.length) { HubUI.toast('복사할 응시 기록이 없습니다.', 'error'); return; }

    const lines = [`[모의고사 학습 진단 리포트] ${stu.name} (${stu.grade} · ${stu.track})`];
    sections.forEach(sec => {
      const kws = sec.data.topKeywords.slice(0, 5).map(k => k.kw).join(', ') || '없음';
      lines.push('', `▶ ${sec.subj} (${sec.data.examCount}회 누적 평균 ${sec.data.avgScore}점/50점)`);
      if (sec.strongest) lines.push(`- 강점 영역: ${sec.strongest.name} (${sec.strongest.rate}%)`);
      if (sec.weakest) lines.push(`- 보완 영역: ${sec.weakest.name} (${sec.weakest.rate}%)`);
      if (sec.weakQtype) lines.push(`- 취약 출제형태: ${sec.weakQtype.name} (${sec.weakQtype.rate}%)`);
      lines.push(`- 핵심 복습 키워드: ${kws}`);
    });
    const note = (stu.saga?.counselorNote || '').trim();
    if (note) lines.push('', '▶ 상담 종합 소견', note);
    HubUI.copyText(lines.join('\n'), '카톡·문자용 상담 요약이 복사되었습니다.');
  }

  function printReport() {
    if (state.subTab !== 'report') switchSubTab('report');
    setTimeout(() => HubPrint.printWorkspace('saga', 'portrait'), 100);
  }

  // ==========================================================================
  // 7. [SUB TAB 5] 500문항 DB 열람 및 신규 문항 추가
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
        (x.intent || '').toLowerCase().includes(q) ||
        (x.qType || '').toLowerCase().includes(q)
      );
    }

    if (cntEl) cntEl.textContent = `검색 결과: ${items.length}문항 (최대 150문항 표시)`;
    tbody.innerHTML = items.slice(0, 150).map(item => `
      <tr class="hover:bg-slate-50">
        <td class="py-1.5 px-2 font-bold">${HubUI.escapeHtml(item.subject)}</td>
        <td class="py-1.5 px-2 text-slate-600">${HubUI.escapeHtml(item.examCode)}</td>
        <td class="py-1.5 px-2 text-center font-bold">${item.no}</td>
        <td class="py-1.5 px-2 text-center">${item.pts}</td>
        <td class="py-1.5 px-2 text-center font-bold text-indigo-700">${item.ansSymbol || CHOICE_SYMBOLS[item.ans]}</td>
        <td class="py-1.5 px-2">${HubUI.escapeHtml(item.branch)}</td>
        <td class="py-1.5 px-2">${HubUI.escapeHtml(item.unit1)} · <span class="text-slate-500">${HubUI.escapeHtml(item.unit2)}</span></td>
        <td class="py-1.5 px-2">${HubUI.escapeHtml(item.qType)} <span class="text-slate-400">(${HubUI.escapeHtml(item.matType)})</span></td>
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
    const branch = subject === '통합사회' ? '통합사회' : document.getElementById('saga-nq-branch').value;
    const qType = document.getElementById('saga-nq-qtype').value;
    const unit1 = document.getElementById('saga-nq-unit1').value.trim();
    const unit2 = document.getElementById('saga-nq-unit2').value.trim();
    const matType = document.getElementById('saga-nq-mat').value.trim();
    const intent = document.getElementById('saga-nq-intent').value.trim();
    const keywords = document.getElementById('saga-nq-kw').value.trim();

    if (!getAllExams().some(x => x.code === examCode)) {
      HubStore.state.sagaCustomExams.push({ code: examCode, label: examLabel, year: 2027, grade: '고1', month: '' });
    }
    HubStore.state.sagaCustomQuestions.push({
      id: `CUSTOM-${subject}-${examCode}-${no}-${Date.now()}`,
      subject, examCode, no, pts, ans,
      ansSymbol: CHOICE_SYMBOLS[ans],
      branch, qType,
      matType: matType || '-',
      course: subject === '통합사회' ? '통합사회1' : '통합과학1',
      unit1,
      unit2: unit2 || '-',
      intent: intent || '-',
      keywords: keywords || '-',
      qUrl: '', aUrl: ''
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
    getWeaknessSignalsForCurri
  };
})(window);