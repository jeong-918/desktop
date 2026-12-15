/* ============================================================================
 * EduHub 2028 — 통합 학생 마스터 DB · GitHub 자동 동기화 · 정밀 인쇄 엔진
 * 경로: desktop/hub/js/core_store.js
 * ============================================================================ */

(function (global) {
  'use strict';

  // ==========================================================================
  // 1. 공통 도메인 상수 및 매핑 테이블
  // ==========================================================================
  const SUBJECTS_6 = ['국어', '수학', '영어', '통합사회', '통합과학', '한국사'];
  const SUBJECTS_50PT = ['통합사회', '통합과학', '한국사'];

  const SUBJECT_COLORS = {
    '국어': '#ef4444',
    '수학': '#3b82f6',
    '영어': '#f59e0b',
    '통합사회': '#10b981',
    '통합과학': '#8b5cf6',
    '한국사': '#64748b'
  };

  const DEFAULT_GOALS = {
    '국어': 90,
    '수학': 92,
    '영어': 90,
    '통합사회': 45,
    '통합과학': 46,
    '한국사': 45
  };

  // Mogo 과목명 <-> Curri:Fit 2028 과목명 브릿지
  const MOGO_TO_CURRI_SUBJECT = {
    '국어': '공통국어',
    '수학': '공통수학',
    '영어': '영어',
    '통합사회': '통합사회',
    '통합과학': '통합과학',
    '한국사': '한국사'
  };

  const CURRI_TO_MOGO_SUBJECT = {
    '공통국어': '국어',
    '공통수학': '수학',
    '영어': '영어',
    '통합사회': '통합사회',
    '통합과학': '통합과학',
    '한국사': '한국사'
  };

  const STORAGE_KEY = 'eduhub_unified_v1_state';
  const GITHUB_SYNC = {
    owner: 'jeong-918',
    repo: 'desktop',
    branch: 'main',
    path: 'json/hub-backup.json'
  };
  const SERVER_JSON_URL = 'https://jeong-918.github.io/desktop/json/hub-backup.json';

  // 기존 desktop 저장소 공용 토큰 키 그대로 재사용
  const SYNC_KEY_TOKEN = 'sync_github_token';
  const SYNC_KEY_AUTO = 'sync_hub_auto';
  const SYNC_KEY_LAST = 'sync_hub_last_upload';
  const SYNC_KEY_LOCAL = 'sync_hub_local_updated';

  // ==========================================================================
  // 2. 공통 UI 유틸리티 (HubUI: native alert/confirm 완전 대체)
  // ==========================================================================
  const HubUI = {
    escapeHtml(str) {
      return String(str == null ? '' : str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    },

    toast(message, type = 'success') {
      const container = document.getElementById('hub-toast-container');
      if (!container) return;
      const styles = {
        success: 'bg-slate-900 text-white border-emerald-400',
        error: 'bg-rose-700 text-white border-rose-950',
        info: 'bg-indigo-700 text-white border-indigo-950'
      };
      const icon = type === 'error'
        ? 'fa-circle-exclamation text-rose-200'
        : (type === 'info' ? 'fa-circle-info text-indigo-200' : 'fa-circle-check text-emerald-400');

      const el = document.createElement('div');
      el.className = `px-4 py-2.5 rounded-xl shadow-xl border-l-4 text-xs font-bold flex items-center gap-2 animate-fade-in ${styles[type] || styles.success}`;
      el.innerHTML = `<i class="fa-solid ${icon}"></i><span>${this.escapeHtml(message)}</span>`;
      container.appendChild(el);

      setTimeout(() => {
        el.style.opacity = '0';
        el.style.transition = 'opacity 0.25s ease';
        setTimeout(() => el.remove(), 260);
      }, 3000);
    },

    confirm(title, message, onOk) {
      const modal = document.getElementById('hub-confirm-modal');
      if (!modal) return;
      document.getElementById('hub-confirm-title').textContent = title;
      document.getElementById('hub-confirm-msg').textContent = message;
      modal.classList.remove('hidden');
      modal.classList.add('flex');

      const okBtn = document.getElementById('hub-confirm-ok');
      const cancelBtn = document.getElementById('hub-confirm-cancel');
      const cleanup = () => {
        modal.classList.add('hidden');
        modal.classList.remove('flex');
        okBtn.onclick = null;
        cancelBtn.onclick = null;
      };
      okBtn.onclick = () => {
        cleanup();
        if (typeof onOk === 'function') onOk();
      };
      cancelBtn.onclick = cleanup;
    },

    copyText(text, successMsg = '클립보드에 복사되었습니다.') {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text)
          .then(() => this.toast(successMsg, 'success'))
          .catch(() => this._fallbackCopy(text, successMsg));
      } else {
        this._fallbackCopy(text, successMsg);
      }
    },

    _fallbackCopy(text, successMsg) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        this.toast(successMsg, 'success');
      } catch (_) {
        this.toast('복사에 실패했습니다. 직접 선택해 복사해 주세요.', 'error');
      }
      document.body.removeChild(ta);
    },

    downloadJSON(obj, filename) {
      try {
        const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        this.toast(`${filename} 파일이 다운로드되었습니다.`);
      } catch (e) {
        this.toast('JSON 파일 생성 중 오류가 발생했습니다.', 'error');
      }
    }
  };

  // ==========================================================================
  // 3. 정밀 벡터 인쇄 엔진 (HubPrint)
  // - 워크스페이스별 A4 가로(mogo) / 세로(saga, curri) 동적 @page 주입
  // - Chart.js <canvas> 고해상도 스냅샷 치환 -> 인쇄 후 원상 복구
  // ==========================================================================
  const HubPrint = {
    _snapshots: [],

    printWorkspace(mode, orientation = 'portrait') {
      // 1) 동적 @page 방향 스타일 주입
      let styleEl = document.getElementById('hub-dynamic-page-rule');
      if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.id = 'hub-dynamic-page-rule';
        document.head.appendChild(styleEl);
      }
      const margin = orientation === 'landscape' ? '8mm' : '10mm';
      styleEl.textContent = `@page { size: A4 ${orientation}; margin: ${margin}; }`;

      // 2) 인쇄 대상 워크스페이스 격리 플래그 설정
      document.body.dataset.printMode = mode;

      // 3) 대상 워크스페이스 내 활성 Canvas를 고해상도 PNG 스냅샷으로 치환
      this._snapshots = [];
      const wsEl = document.getElementById(`ws-${mode}`);
      if (wsEl) {
        const canvases = wsEl.querySelectorAll('canvas');
        canvases.forEach(canvas => {
          if (!canvas.width || !canvas.height) return;
          try {
            const dataUrl = canvas.toDataURL('image/png', 1.0);
            const img = document.createElement('img');
            img.src = dataUrl;
            img.className = 'print-chart-snapshot';
            img.alt = '차트 인쇄 스냅샷';
            canvas.style.display = 'none';
            canvas.parentNode.insertBefore(img, canvas.nextSibling);
            this._snapshots.push({ canvas, img });
          } catch (_) {
            // CORS 또는 빈 캔버스 예외 무시
          }
        });
      }

      const restore = () => {
        this._snapshots.forEach(({ canvas, img }) => {
          if (img && img.parentNode) img.parentNode.removeChild(img);
          if (canvas) canvas.style.display = '';
        });
        this._snapshots = [];
        delete document.body.dataset.printMode;
        window.removeEventListener('afterprint', restore);
      };

      window.addEventListener('afterprint', restore);

      // 스냅샷 렌더링 대기 후 인쇄 다이얼로그 실행
      setTimeout(() => {
        window.print();
        // 일부 모바일/임베디드 브라우저에서 afterprint 미발생 대비 안전 복구
        setTimeout(() => {
          if (this._snapshots.length > 0) restore();
        }, 1500);
      }, 120);
    }
  };

  // ==========================================================================
  // 4. 통합 데이터 저장소 & GitHub 동기화 (HubStore)
  // ==========================================================================
  function createDefaultCurriSubjects(track = '이과') {
    return {
      '공통국어': { grade: 3, goal: 1, weaknesses: ['독서·구조독해'], approach: '균형형', pacing: '보통', vibe: '무관', time: '보통', dropout: false, includePending: false, teamPref: '무관' },
      '공통수학': { grade: 3, goal: 1, weaknesses: ['실전개념정립'], approach: '균형형', pacing: '보통', vibe: '무관', time: '보통', dropout: false, includePending: false, teamPref: '무관' },
      '영어': { grade: 3, goal: 1, weaknesses: ['구문·긴문장해석'], approach: '균형형', pacing: '보통', vibe: '무관', time: '보통', dropout: false, includePending: false, teamPref: '무관' },
      '통합사회': { grade: 3, goal: 1, weaknesses: ['기출패턴·실전스킬'], approach: '균형형', pacing: '보통', vibe: '무관', time: '보통', dropout: false, includePending: false, teamPref: '무관' },
      '통합과학': { grade: 3, goal: 1, weaknesses: track === '문과' ? ['노베기초·용어독해'] : ['물화·역학화학취약'], approach: '균형형', pacing: '보통', vibe: '무관', time: '보통', dropout: false, includePending: false, teamPref: '무관' },
      '한국사': { grade: 2, goal: 1, weaknesses: ['초단기압축(7~10강)'], approach: '무관', pacing: '컴팩트압축형', vibe: '무관', time: '부족', dropout: false, includePending: false, teamPref: '무관' }
    };
  }

  function createDefaultCurriProfile(name, grade, track) {
    const gradeMap = {
      '고1': '예비고3 (고2→3)',
      '고2': '예비고3 (고2→3)',
      '고3': '고3 현역',
      'N수': 'N수생 (재수+)'
    };
    const trackMap = {
      '이과': '자연·이공·메디컬 지망',
      '문과': '인문·상경·사회 지망',
      '미정': '무전공·통합 탐색'
    };
    return {
      common: {
        name: name || '임시학생',
        gradeLabel: gradeMap[grade] || '예비고3 (고2→3)',
        track: trackMap[track] || '무전공·통합 탐색',
        period: '겨울방학 시작 (12~2월)',
        consultant: '입시·학습 컨설팅 센터',
        platforms: ['메가스터디', 'EBSi'],
        recommendPass: true
      },
      subjects: createDefaultCurriSubjects(track),
      overrides: {},
      memo: '겨울방학 내 과목별 핵심 개념 1회독을 완료하고, 8월 모의평가 조기 시행 일정에 맞춰 실전 문풀 전환 시기를 앞당겨 관리합니다.'
    };
  }

  function buildInitialSeedState() {
    const stu1 = {
      id: 'STU-101',
      name: '김민준',
      grade: '고2',
      track: '이과',
      memo: '이과 성향, 비문학 독해 시간 안배 보완 중',
      mogo: {
        goals: { '국어': 88, '수학': 94, '영어': 92, '통합사회': 44, '통합과학': 48, '한국사': 45 },
        initialRecord: {
          basis: '입학 배치고사 (26.02)',
          scores: {
            '국어': { score: 74, grade: 3 },
            '수학': { score: 84, grade: 2 },
            '영어': { score: 88, grade: 2 },
            '통합사회': { score: 39, grade: 3 },
            '통합과학': { score: 42, grade: 2 },
            '한국사': { score: 42, grade: 1 }
          }
        },
        comment: '입학 배치고사 대비 전 과목이 고르게 성장 중입니다. 통합과학과 수학은 목표선에 도달했으며 국어 비문학 독해 속도를 보완하면 최상위권 안착이 가능합니다.'
      },
      saga: {
        targetScore: 46,
        counselorNote: '통합과학 물리/화학 자료해석 문항 위주로 오답 복습 진행.'
      },
      curri: createDefaultCurriProfile('김민준', '고2', '이과')
    };

    const stu2 = {
      id: 'STU-102',
      name: '이서연',
      grade: '고2',
      track: '문과',
      memo: '국어·영어·통합사회 강점, 수학·통합과학 보완 중',
      mogo: {
        goals: { '국어': 94, '수학': 82, '영어': 95, '통합사회': 47, '통합과학': 42, '한국사': 45 },
        initialRecord: {
          basis: '고1 11월 학평 기준',
          scores: {
            '국어': { score: 88, grade: 2 },
            '수학': { score: 68, grade: 4 },
            '영어': { score: 92, grade: 1 },
            '통합사회': { score: 43, grade: 2 },
            '통합과학': { score: 35, grade: 3 },
            '한국사': { score: 45, grade: 1 }
          }
        },
        comment: '최초 성적(수학 68점·4등급)에서 최근 84점까지 크게 도약했습니다. 국어·영어·통합사회는 목표치를 안정적으로 상회합니다.'
      },
      saga: {
        targetScore: 45,
        counselorNote: '통합사회 경제/도표 선지 판별 정확도 향상 중.'
      },
      curri: createDefaultCurriProfile('이서연', '고2', '문과')
    };

    const sampleExams = [
      { date: '2026-03-26', type: '교육청', title: '3월 전국연합학력평가', memo: '[등급: 국2/수1/탐1] 신학기 첫 정기 평가' },
      { date: '2026-06-04', type: '평가원', title: '6월 모의평가', memo: '[등급: 국1/수1/탐1] [백분위/컷: 1컷 국89 수84] 상반기 핵심 기준 시험' },
      { date: '2026-09-02', type: '교육청', title: '9월 전국연합학력평가', memo: '[등급: 국1/수1/탐1] 여름방학 보완 후 성적 상승' }
    ];

    const profiles = {
      'STU-101': { '국어': [78, 84, 89], '수학': [88, 92, 96], '영어': [91, 93, 96], '통합사회': [41, 43, 45], '통합과학': [45, 47, 49], '한국사': [45, 48, 50] },
      'STU-102': { '국어': [92, 94, 96], '수학': [72, 78, 84], '영어': [95, 96, 98], '통합사회': [45, 47, 49], '통합과학': [38, 40, 43], '한국사': [48, 49, 50] }
    };

    const mogoScores = [];
    let seq = 1;
    sampleExams.forEach((ex, idx) => {
      [stu1, stu2].forEach(stu => {
        SUBJECTS_6.forEach(subj => {
          mogoScores.push({
            id: `MOGO-${seq++}`,
            studentId: stu.id,
            date: ex.date,
            examType: ex.type,
            examTitle: ex.title,
            subject: subj,
            score: profiles[stu.id][subj][idx],
            memo: ex.memo,
            sourceSagaId: null
          });
        });
      });
    });

    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      students: [stu1, stu2],
      mogoScores,
      sagaRecords: [],
      sagaCustomExams: [],
      sagaCustomQuestions: [],
      tempCurri: createDefaultCurriProfile('임시상담학생', '고2', '미정')
    };
  }

  let autoPushTimer = null;
  let suppressAutoPush = false;

  const HubStore = {
    SUBJECTS_6,
    SUBJECTS_50PT,
    SUBJECT_COLORS,
    DEFAULT_GOALS,
    MOGO_TO_CURRI_SUBJECT,
    CURRI_TO_MOGO_SUBJECT,

    state: null,
    activeStudentId: 'STU-101', // 'TEMP_CURRI' | 'STU-...'
    activeWorkspace: 'mogo',    // 'mogo' | 'saga' | 'curri'
    listeners: [],

    is50Pt(subj) {
      return SUBJECTS_50PT.includes(subj);
    },

    getMaxScore(subj) {
      return this.is50Pt(subj) ? 50 : 100;
    },

    getScoreRate(score, subj) {
      if (score === null || score === undefined || isNaN(Number(score))) return null;
      const max = this.getMaxScore(subj);
      return +((Number(score) / max) * 100).toFixed(1);
    },

    getEnglishGrade(score) {
      if (score === null || score === undefined) return '-';
      if (score >= 90) return 1;
      if (score >= 80) return 2;
      if (score >= 70) return 3;
      if (score >= 60) return 4;
      if (score >= 50) return 5;
      if (score >= 40) return 6;
      if (score >= 30) return 7;
      if (score >= 20) return 8;
      return 9;
    },

    getHistoryGrade(score) {
      if (score === null || score === undefined) return '-';
      if (score >= 40) return 1;
      if (score >= 35) return 2;
      if (score >= 30) return 3;
      if (score >= 25) return 4;
      if (score >= 20) return 5;
      if (score >= 15) return 6;
      if (score >= 10) return 7;
      if (score >= 5) return 8;
      return 9;
    },

    // 원점수 -> 2028 5등급제 추정 환산 브릿지 (100점/50점 자동 정규화)
    scoreToGrade5(score, subject) {
      if (score === null || score === undefined || isNaN(Number(score))) return 3;
      const pct = this.is50Pt(subject) ? (Number(score) / 50) * 100 : Number(score);
      if (pct >= 90) return 1;
      if (pct >= 78) return 2;
      if (pct >= 62) return 3;
      if (pct >= 45) return 4;
      return 5;
    },

    createDefaultCurriProfile,

    subscribe(fn) {
      this.listeners.push(fn);
    },

    notify(reason = 'update') {
      this.listeners.forEach(fn => {
        try { fn(reason); } catch (e) { console.error('HubStore listener error:', e); }
      });
    },

    load() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && Array.isArray(parsed.students)) {
            this.state = {
              version: 1,
              exportedAt: parsed.exportedAt || new Date().toISOString(),
              students: parsed.students,
              mogoScores: Array.isArray(parsed.mogoScores) ? parsed.mogoScores : [],
              sagaRecords: Array.isArray(parsed.sagaRecords) ? parsed.sagaRecords : [],
              sagaCustomExams: Array.isArray(parsed.sagaCustomExams) ? parsed.sagaCustomExams : [],
              sagaCustomQuestions: Array.isArray(parsed.sagaCustomQuestions) ? parsed.sagaCustomQuestions : [],
              tempCurri: parsed.tempCurri || createDefaultCurriProfile('임시상담학생', '고2', '미정')
            };
          }
        }
      } catch (e) {
        console.error('로컬 상태 복원 오류:', e);
      }

      if (!this.state) {
        this.state = buildInitialSeedState();
        this.save(true);
      }

      if (this.state.students.length > 0) {
        this.activeStudentId = this.state.students[0].id;
      } else {
        this.activeStudentId = 'TEMP_CURRI';
      }
    },

    save(skipAutoPush = false) {
      this.state.exportedAt = new Date().toISOString();
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
        localStorage.setItem(SYNC_KEY_LOCAL, String(Date.now()));
      } catch (e) {
        HubUI.toast('브라우저 저장 공간이 부족합니다.', 'error');
      }
      if (!skipAutoPush) {
        this.scheduleAutoPush();
      }
      this.notify('save');
    },

    getActiveStudent() {
      if (this.activeStudentId === 'TEMP_CURRI') return null;
      return this.state.students.find(s => s.id === this.activeStudentId) || null;
    },

    getStudentById(id) {
      return this.state.students.find(s => s.id === id) || null;
    },

    // ========================================================================
    // 정밀진단(5과목: 국·영·수·통사·통과) -> Mogo 중복 방지 자동 연동 (Upsert)
    // - 시험구분은 '진단(기출)'으로 분리 저장하여 정기 모의고사와 필터 구분 가능
    // - 학생의 실제 응시일(date)을 타임라인 기준으로 기록
    // ========================================================================
    upsertMogoFromSaga(diagRec, summaryMemo = '') {
      if (!diagRec || !diagRec.studentId || !diagRec.id) return;
      const existingIdx = this.state.mogoScores.findIndex(r => r.sourceSagaId === diagRec.id);
      const baseLabel = diagRec.examLabel || diagRec.examCode;
      const examTitle = baseLabel.startsWith('[진단]') ? baseLabel : `[진단] ${baseLabel}`;
      const totalQ = diagRec.totalCount || (this.is50Pt(diagRec.subject) ? 25 : (diagRec.subject === '수학' ? 30 : 45));
      const recordObj = {
        id: existingIdx >= 0 ? this.state.mogoScores[existingIdx].id : `MOGO-DIAG-${Date.now()}`,
        studentId: diagRec.studentId,
        date: diagRec.date || new Date().toISOString().slice(0, 10),
        examType: '진단(기출)',
        examTitle,
        subject: diagRec.subject,
        score: Number(diagRec.totalScore),
        memo: summaryMemo || `[정밀진단 자동연동] 정답 ${diagRec.correctCount}/${totalQ}`,
        sourceSagaId: diagRec.id,
        isPartial: Boolean(diagRec.isPartial)
      };
      if (existingIdx >= 0) {
        this.state.mogoScores[existingIdx] = recordObj;
      } else {
        this.state.mogoScores.push(recordObj);
      }
    },

    upsertMogoFromDiag(diagRec, summaryMemo = '') {
      return this.upsertMogoFromSaga(diagRec, summaryMemo);
    },

    removeMogoBySagaId(sagaId) {
      if (!sagaId) return;
      this.state.mogoScores = this.state.mogoScores.filter(r => r.sourceSagaId !== sagaId);
    },

    // ========================================================================
    // GitHub 자동 동기화 엔진 (jeong-918/desktop -> json/hub-backup.json)
    // ========================================================================
    getSyncToken() {
      return localStorage.getItem(SYNC_KEY_TOKEN) || '';
    },

    isAutoUpload() {
      return localStorage.getItem(SYNC_KEY_AUTO) === 'true';
    },

    _utf8ToBase64(str) {
      const bytes = new TextEncoder().encode(str);
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      return btoa(binary);
    },

    scheduleAutoPush() {
      if (suppressAutoPush || !this.isAutoUpload() || !this.getSyncToken()) return;
      if (autoPushTimer) clearTimeout(autoPushTimer);
      autoPushTimer = setTimeout(() => this.pushToGitHub(true), 5000);
    },

    async pushToGitHub(silent = false) {
      const token = this.getSyncToken();
      if (!token) {
        if (!silent) HubUI.toast('먼저 GitHub 토큰을 입력하고 설정을 저장해 주세요.', 'error');
        return;
      }
      const apiUrl = `https://api.github.com/repos/${GITHUB_SYNC.owner}/${GITHUB_SYNC.repo}/contents/${GITHUB_SYNC.path}`;
      const headers = {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json'
      };
      try {
        if (!silent) HubUI.toast('GitHub 저장소에 통합 백업 업로드 중...', 'info');
        let sha;
        try {
          const checkRes = await fetch(`${apiUrl}?ref=${GITHUB_SYNC.branch}`, { headers });
          if (checkRes.ok) sha = (await checkRes.json()).sha;
        } catch (_) {}

        const payload = Object.assign({ app: 'eduhub_unified_v1' }, this.state);
        const putRes = await fetch(apiUrl, {
          method: 'PUT',
          headers,
          body: JSON.stringify({
            message: `EduHub 통합 자동 동기화 - ${new Date().toLocaleString('ko-KR')}`,
            content: this._utf8ToBase64(JSON.stringify(payload, null, 2)),
            branch: GITHUB_SYNC.branch,
            ...(sha ? { sha } : {})
          })
        });

        if (putRes.ok) {
          localStorage.setItem(SYNC_KEY_LAST, String(Date.now()));
          this.updateSyncUI();
          if (!silent) HubUI.toast('GitHub 통합 백업 업로드를 완료했습니다.', 'success');
        } else if (putRes.status === 401 || putRes.status === 403) {
          if (!silent) HubUI.toast('토큰 오류: 권한이 없거나 만료되었습니다.', 'error');
        } else if (putRes.status === 409) {
          if (!silent) HubUI.toast('충돌: 서버 파일이 변경되었습니다. 불러오기 후 다시 시도하세요.', 'error');
        } else {
          if (!silent) HubUI.toast(`GitHub 업로드 실패 (${putRes.status})`, 'error');
        }
      } catch (e) {
        console.error('GitHub push error:', e);
        if (!silent) HubUI.toast('업로드 실패: 인터넷 연결을 확인하세요.', 'error');
      }
    },

    async pullFromGitHub(silent = false) {
      try {
        const res = await fetch(`${SERVER_JSON_URL}?t=${Date.now()}`);
        if (!res.ok) {
          if (!silent) HubUI.toast('서버에 아직 json/hub-backup.json 백업 파일이 없습니다.', 'error');
          return;
        }
        const parsed = await res.json();
        if (!parsed || !Array.isArray(parsed.students)) {
          if (!silent) HubUI.toast('올바른 통합 허브 백업 JSON 형식이 아닙니다.', 'error');
          return;
        }
        const when = parsed.exportedAt ? new Date(parsed.exportedAt).toLocaleString('ko-KR') : '시점 미상';
        const applyData = () => {
          suppressAutoPush = true;
          try {
            this.state = {
              version: 1,
              exportedAt: parsed.exportedAt || new Date().toISOString(),
              students: parsed.students,
              mogoScores: Array.isArray(parsed.mogoScores) ? parsed.mogoScores : [],
              sagaRecords: Array.isArray(parsed.sagaRecords) ? parsed.sagaRecords : [],
              sagaCustomExams: Array.isArray(parsed.sagaCustomExams) ? parsed.sagaCustomExams : [],
              sagaCustomQuestions: Array.isArray(parsed.sagaCustomQuestions) ? parsed.sagaCustomQuestions : [],
              tempCurri: parsed.tempCurri || createDefaultCurriProfile('임시상담학생', '고2', '미정')
            };
            if (this.state.students.length > 0 && !this.state.students.some(s => s.id === this.activeStudentId)) {
              this.activeStudentId = this.state.students[0].id;
            }
            this.save(true);
            localStorage.setItem(SYNC_KEY_LOCAL, String(parsed.exportedAt ? new Date(parsed.exportedAt).getTime() : Date.now()));
            HubApp.refreshAll();
          } finally {
            suppressAutoPush = false;
          }
          if (!silent) HubUI.toast('서버 통합 데이터를 성공적으로 불러왔습니다.', 'success');
        };

        if (silent) {
          applyData();
        } else {
          HubUI.confirm('서버 데이터 불러오기', `서버 백업(${when})으로 현재 기기의 데이터를 교체할까요?`, applyData);
        }
      } catch (e) {
        console.error('GitHub pull error:', e);
        if (!silent) HubUI.toast('서버 불러오기 실패: 인터넷 연결을 확인하세요.', 'error');
      }
    },

    async autoSyncOnStart() {
      if (!this.getSyncToken()) return;
      try {
        const res = await fetch(`${SERVER_JSON_URL}?t=${Date.now()}`);
        if (!res.ok) return;
        const parsed = await res.json();
        if (!parsed || !Array.isArray(parsed.students)) return;
        const serverTime = parsed.exportedAt ? new Date(parsed.exportedAt).getTime() : 0;
        const localTime = Number(localStorage.getItem(SYNC_KEY_LOCAL) || 0);
        if (serverTime > localTime) {
          HubUI.confirm(
            '최신 서버 데이터 감지',
            'GitHub 서버에 더 최신 통합 데이터가 있습니다. 지금 이 기기로 가져올까요?',
            () => this.pullFromGitHub(true)
          );
        } else if (localTime > serverTime && this.isAutoUpload()) {
          this.pushToGitHub(true);
        }
      } catch (_) {}
    },

    saveSyncSettings() {
      const tokenEl = document.getElementById('sync-gh-token');
      const autoEl = document.getElementById('sync-gh-auto');
      if (tokenEl) localStorage.setItem(SYNC_KEY_TOKEN, tokenEl.value.trim());
      if (autoEl) localStorage.setItem(SYNC_KEY_AUTO, String(autoEl.checked));
      this.updateSyncUI();
      HubUI.toast('GitHub 동기화 설정이 저장되었습니다.', 'success');
      if (this.getSyncToken() && this.isAutoUpload()) {
        this.pushToGitHub(false);
      }
    },

    updateSyncUI() {
      const dot = document.getElementById('hub-sync-dot');
      const label = document.getElementById('hub-sync-label');
      const lastEl = document.getElementById('sync-last-text');
      const last = Number(localStorage.getItem(SYNC_KEY_LAST) || 0);

      if (lastEl) {
        lastEl.textContent = last
          ? `마지막 업로드: ${new Date(last).toLocaleString('ko-KR')}`
          : '마지막 업로드: 기록 없음';
      }
      if (dot && label) {
        if (this.isAutoUpload() && this.getSyncToken()) {
          dot.className = 'w-2 h-2 rounded-full bg-emerald-500 animate-pulse';
          label.textContent = 'GitHub 자동동기화';
        } else if (this.getSyncToken()) {
          dot.className = 'w-2 h-2 rounded-full bg-amber-500';
          label.textContent = '동기화 준비됨';
        } else {
          dot.className = 'w-2 h-2 rounded-full bg-slate-400';
          label.textContent = '동기화 설정';
        }
      }
    },

    exportBackupJSON() {
      const dt = new Date().toISOString().slice(0, 10);
      HubUI.downloadJSON(Object.assign({ app: 'eduhub_unified_v1' }, this.state), `eduhub_backup_${dt}.json`);
    },

    importBackupJSON(event) {
      const file = event.target.files && event.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(reader.result);
          if (!parsed || !Array.isArray(parsed.students)) {
            throw new Error('올바른 통합 허브 백업 JSON 형식이 아닙니다.');
          }
          suppressAutoPush = true;
          try {
            this.state = {
              version: 1,
              exportedAt: new Date().toISOString(),
              students: parsed.students,
              mogoScores: Array.isArray(parsed.mogoScores) ? parsed.mogoScores : [],
              sagaRecords: Array.isArray(parsed.sagaRecords) ? parsed.sagaRecords : [],
              sagaCustomExams: Array.isArray(parsed.sagaCustomExams) ? parsed.sagaCustomExams : [],
              sagaCustomQuestions: Array.isArray(parsed.sagaCustomQuestions) ? parsed.sagaCustomQuestions : [],
              tempCurri: parsed.tempCurri || createDefaultCurriProfile('임시상담학생', '고2', '미정')
            };
            this.activeStudentId = this.state.students[0]?.id || 'TEMP_CURRI';
            this.save(true);
            HubApp.refreshAll();
          } finally {
            suppressAutoPush = false;
          }
          HubUI.toast('JSON 파일에서 통합 데이터를 복원했습니다.');
          HubApp.closeSyncModal();
        } catch (err) {
          HubUI.toast(`복원 실패: ${err.message}`, 'error');
        }
      };
      reader.readAsText(file, 'utf-8');
      event.target.value = '';
    }
  };

  // ==========================================================================
  // 5. 글로벌 앱 컨트롤러 (HubApp: 라우팅·학생 모달·빠른 강사검색)
  // ==========================================================================
  const HubApp = {
    switchWorkspace(wsKey) {
      if (!['mogo', 'saga', 'curri'].includes(wsKey)) wsKey = 'mogo';
      HubStore.activeWorkspace = wsKey;

      document.querySelectorAll('.ws-switch-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.ws === wsKey);
      });
      document.querySelectorAll('.workspace-panel').forEach(sec => {
        sec.classList.toggle('hidden', sec.id !== `ws-${wsKey}`);
      });

      this.renderActiveWorkspace();
    },

    renderActiveWorkspace() {
      const ws = HubStore.activeWorkspace;
      if (ws === 'mogo' && global.MogoMod && typeof global.MogoMod.render === 'function') {
        global.MogoMod.render();
      } else if (ws === 'saga' && global.SagaMod && typeof global.SagaMod.render === 'function') {
        global.SagaMod.render();
      } else if (ws === 'curri' && global.CurriMod && typeof global.CurriMod.render === 'function') {
        global.CurriMod.render();
      }
    },

    setActiveStudent(studentId) {
      HubStore.activeStudentId = studentId;
      // 임시 상담 모드를 선택하면 자동으로 Curri:Fit 워크스페이스로 전환
      if (studentId === 'TEMP_CURRI' && HubStore.activeWorkspace !== 'curri') {
        this.switchWorkspace('curri');
      }
      this.renderGlobalStudentBar();
      this.renderActiveWorkspace();
    },

    enterTempCurriMode() {
      HubStore.activeStudentId = 'TEMP_CURRI';
      this.renderGlobalStudentBar();
      this.switchWorkspace('curri');
      HubUI.toast('학생 미등록 [임시 상담 설문 모드]로 전환했습니다.', 'info');
    },

    promoteTempToStudent() {
      const temp = HubStore.state.tempCurri;
      const name = (temp?.common?.name || '').trim() || '신규학생';
      const newStu = {
        id: `STU-${Date.now().toString().slice(-5)}`,
        name,
        grade: '고2',
        track: (temp?.common?.track || '').includes('인문') ? '문과' : '이과',
        memo: '임시 인강 설문 상담에서 정식 학생으로 전환 등록됨',
        mogo: { goals: { ...DEFAULT_GOALS }, initialRecord: null, comment: '' },
        saga: { targetScore: 45, counselorNote: '' },
        curri: JSON.parse(JSON.stringify(temp))
      };
      HubStore.state.students.push(newStu);
      HubStore.activeStudentId = newStu.id;
      HubStore.save();
      this.refreshAll();
      HubUI.toast(`[${newStu.name}] 학생이 정식 명부에 등록되었습니다!`);
    },

    renderGlobalStudentBar() {
      const sel = document.getElementById('global-student-select');
      if (sel) {
        let html = `<option value="TEMP_CURRI">✨ 임시 상담 모드 (학생 미등록)</option>`;
        HubStore.state.students.forEach(s => {
          html += `<option value="${s.id}">👤 ${HubUI.escapeHtml(s.name)} (${s.grade} · ${s.track})</option>`;
        });
        sel.innerHTML = html;
        sel.value = HubStore.activeStudentId;
      }

      const stu = HubStore.getActiveStudent();
      const avatar = document.getElementById('gbanner-avatar');
      const nameEl = document.getElementById('gbanner-name');
      const metaEl = document.getElementById('gbanner-meta');
      const statsEl = document.getElementById('gbanner-stats');
      const editBtn = document.getElementById('gbanner-edit-btn');
      const promoteBtn = document.getElementById('gbanner-promote-btn');

      if (!stu) {
        if (avatar) { avatar.textContent = '임'; avatar.className = 'w-6 h-6 rounded-full bg-emerald-600 text-white font-extrabold flex items-center justify-center text-[11px]'; }
        if (nameEl) nameEl.textContent = '임시 상담 모드 (학생 미등록)';
        if (metaEl) metaEl.textContent = '인강 설문·강사 검색 전용';
        if (statsEl) statsEl.textContent = '학생 명부에 기록을 남기지 않고 6축 인강 처방을 바로 시연할 수 있습니다.';
        if (editBtn) editBtn.classList.add('hidden');
        if (promoteBtn) promoteBtn.classList.remove('hidden');
        return;
      }

      if (avatar) { avatar.textContent = stu.name.charAt(0); avatar.className = 'w-6 h-6 rounded-full bg-indigo-600 text-white font-extrabold flex items-center justify-center text-[11px]'; }
      if (nameEl) nameEl.textContent = stu.name;
      if (metaEl) metaEl.textContent = `${stu.grade} · ${stu.track}`;
      const mogoCnt = HubStore.state.mogoScores.filter(r => r.studentId === stu.id).length;
      const sagaCnt = HubStore.state.sagaRecords.filter(r => r.studentId === stu.id).length;
      if (statsEl) {
        statsEl.textContent = `모의고사 과목기록 ${mogoCnt}건 · 5과목 정밀진단 ${sagaCnt}회${stu.memo ? ' · ' + stu.memo : ''}`;
      }
      if (editBtn) editBtn.classList.remove('hidden');
      if (promoteBtn) promoteBtn.classList.add('hidden');
    },

    // 통합 학생 등록/수정 모달
    openStudentModal(stu = null) {
      document.getElementById('hsm-title').textContent = stu ? `${stu.name} 학생 통합 정보 수정` : '신규 학생 통합 등록';
      document.getElementById('hsm-id').value = stu ? stu.id : '';
      document.getElementById('hsm-name').value = stu ? stu.name : '';
      document.getElementById('hsm-grade').value = stu ? stu.grade : '고2';
      document.getElementById('hsm-track').value = stu ? stu.track : '이과';
      document.getElementById('hsm-memo').value = stu ? (stu.memo || '') : '';

      const goals = (stu && stu.mogo && stu.mogo.goals) ? stu.mogo.goals : DEFAULT_GOALS;
      SUBJECTS_6.forEach(s => {
        document.getElementById(`hsm-goal-${s}`).value = goals[s] ?? DEFAULT_GOALS[s];
      });

      document.getElementById('hsm-init-basis').value = stu?.mogo?.initialRecord?.basis || '';
      SUBJECTS_6.forEach(s => {
        const entry = stu?.mogo?.initialRecord?.scores?.[s];
        const scEl = document.getElementById(`hsm-init-score-${s}`);
        const grEl = document.getElementById(`hsm-init-grade-${s}`);
        if (scEl) scEl.value = (entry && entry.score !== null && entry.score !== undefined) ? entry.score : '';
        if (grEl) grEl.value = (entry && entry.grade) ? entry.grade : '';
      });

      const delBtn = document.getElementById('hsm-delete-btn');
      if (delBtn) delBtn.classList.toggle('hidden', !stu);

      const modal = document.getElementById('hub-student-modal');
      modal.classList.remove('hidden');
      modal.classList.add('flex');
    },

    closeStudentModal() {
      const modal = document.getElementById('hub-student-modal');
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    },

    deleteEditingStudent() {
      const id = document.getElementById('hsm-id').value;
      const stu = HubStore.getStudentById(id);
      if (!stu) return;
      HubUI.confirm(
        '학생 완전 삭제',
        `[${stu.name}] 학생과 연결된 모든 성적·진단·처방 기록을 삭제할까요?`,
        () => {
          HubStore.state.students = HubStore.state.students.filter(s => s.id !== id);
          HubStore.state.mogoScores = HubStore.state.mogoScores.filter(r => r.studentId !== id);
          HubStore.state.sagaRecords = HubStore.state.sagaRecords.filter(r => r.studentId !== id);
          if (HubStore.activeStudentId === id) {
            HubStore.activeStudentId = HubStore.state.students[0]?.id || 'TEMP_CURRI';
          }
          HubStore.save();
          this.closeStudentModal();
          this.refreshAll();
          HubUI.toast(`${stu.name} 학생이 삭제되었습니다.`);
        }
      );
    },

    // GitHub 동기화 모달
    openSyncModal() {
      document.getElementById('sync-gh-token').value = HubStore.getSyncToken();
      document.getElementById('sync-gh-auto').checked = HubStore.isAutoUpload();
      HubStore.updateSyncUI();
      const modal = document.getElementById('hub-sync-modal');
      modal.classList.remove('hidden');
      modal.classList.add('flex');
    },

    closeSyncModal() {
      const modal = document.getElementById('hub-sync-modal');
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    },

    confirmResetAllData() {
      HubUI.confirm(
        '전체 데이터 초기화',
        '저장된 모든 학생, 성적, 채점, 처방 데이터를 비우고 초기 상태로 되돌릴까요?',
        () => {
          HubStore.state = {
            version: 1,
            exportedAt: new Date().toISOString(),
            students: [],
            mogoScores: [],
            sagaRecords: [],
            sagaCustomExams: [],
            sagaCustomQuestions: [],
            tempCurri: createDefaultCurriProfile('임시상담학생', '고2', '미정')
          };
          HubStore.activeStudentId = 'TEMP_CURRI';
          HubStore.save();
          this.closeSyncModal();
          this.refreshAll();
          HubUI.toast('전체 데이터가 초기화되었습니다.');
        }
      );
    },

    // 글로벌 166강사 빠른 검색 모달 (2단계 DB 로드 시 자동 연동)
    openQuickSearchModal() {
      const modal = document.getElementById('hub-search-modal');
      modal.classList.remove('hidden');
      modal.classList.add('flex');
      this.renderQuickSearchList();
      setTimeout(() => {
        const inp = document.getElementById('qsearch-input');
        if (inp) inp.focus();
      }, 60);
    },

    closeQuickSearchModal() {
      const modal = document.getElementById('hub-search-modal');
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    },

    renderQuickSearchList() {
      const listEl = document.getElementById('qsearch-list');
      const cntEl = document.getElementById('qsearch-count');
      if (!listEl || !cntEl) return;

      const db = global.CURRI_INSTRUCTORS_DB;
      const blocked = global.CURRI_BLOCKED_LEGACY || [];
      if (!Array.isArray(db)) {
        cntEl.textContent = '강사 DB 미로드';
        listEl.innerHTML = `<div class="sm:col-span-2 p-6 text-center text-xs text-slate-500 bg-slate-50 rounded-2xl border border-slate-200">2단계에서 <code>hub/data/curri_instructors.js</code>가 추가되면 166강사 실시간 검색이 활성화됩니다.</div>`;
        return;
      }

      const q = (document.getElementById('qsearch-input')?.value || '').trim().toLowerCase();
      const sub = document.getElementById('qsearch-subject')?.value || '전체';
      const plat = document.getElementById('qsearch-platform')?.value || '전체';

      const filtered = db.filter(i => {
        if (sub !== '전체' && i.subject !== sub) return false;
        if (plat !== '전체' && i.platform !== plat) return false;
        if (q) {
          const hay = `${i.name} ${i.subject} ${i.platform} ${i.courses.low} ${i.courses.mid} ${i.courses.high} ${(i.tags || []).join(' ')} ${i.summary}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      const blockedHits = q
        ? blocked.filter(b => `${b.name} ${b.subject} ${b.platform}`.toLowerCase().includes(q))
        : [];

      cntEl.textContent = `활성 ${filtered.length} / ${db.length}개${blockedHits.length ? ` · ⛔ 차단 레거시 ${blockedHits.length}건 일치` : ''}`;

      let html = '';
      blockedHits.forEach(b => {
        html += `
          <div class="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs space-y-1">
            <div class="flex items-center justify-between gap-2">
              <strong class="text-rose-700">⛔ ${HubUI.escapeHtml(b.name)} (${b.platform} · ${b.subject})</strong>
              <span class="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold">2028 차단</span>
            </div>
            <div class="text-slate-700 text-[11px]">${HubUI.escapeHtml(b.reason)}</div>
            <div class="text-blue-700 font-bold text-[11px]">→ 대체: ${HubUI.escapeHtml(b.alternative)}</div>
          </div>
        `;
      });

      if (filtered.length === 0 && blockedHits.length === 0) {
        listEl.innerHTML = `<div class="sm:col-span-2 py-8 text-center text-xs text-slate-400">검색 조건과 일치하는 강사가 없습니다.</div>`;
        return;
      }

      html += filtered.slice(0, 60).map(inst => `
        <div class="p-3 rounded-xl bg-slate-50 border border-slate-200 hover:border-blue-500 transition space-y-1 text-xs">
          <div class="flex items-center justify-between gap-2">
            <strong class="text-slate-900 truncate">${HubUI.escapeHtml(inst.name)} <span class="font-medium text-slate-500">(${inst.subject})</span></strong>
            <span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-white border border-slate-200 text-slate-700 shrink-0">${inst.platform} · ${inst.status}</span>
          </div>
          <div class="text-[11px] text-slate-500">${inst.approach} · ${inst.pacing} · 볼륨:${inst.volume}</div>
          <div class="text-[11px] font-semibold text-indigo-700 truncate">${HubUI.escapeHtml(inst.courses.mid)}</div>
          <div class="text-[11px] text-slate-600 line-clamp-2">${HubUI.escapeHtml(inst.summary)}</div>
        </div>
      `).join('');

      listEl.innerHTML = html;
    },

    refreshAll() {
      this.renderGlobalStudentBar();
      HubStore.updateSyncUI();
      this.renderActiveWorkspace();
    },

    handleHashRoute() {
      const hash = (window.location.hash || '').toLowerCase();
      if (hash === '#search') {
        this.openQuickSearchModal();
      } else if (hash === '#curri-quick') {
        this.enterTempCurriMode();
      } else if (hash === '#saga') {
        this.switchWorkspace('saga');
      } else if (hash === '#curri') {
        this.switchWorkspace('curri');
      } else if (hash === '#mogo') {
        this.switchWorkspace('mogo');
      }
    },

    init() {
      HubStore.load();

      // 통합 학생 등록/수정 폼 바인딩
      const stuForm = document.getElementById('hub-student-form');
      if (stuForm) {
        stuForm.addEventListener('submit', e => {
          e.preventDefault();
          const id = document.getElementById('hsm-id').value;
          const name = document.getElementById('hsm-name').value.trim();
          const grade = document.getElementById('hsm-grade').value;
          const track = document.getElementById('hsm-track').value;
          const memo = document.getElementById('hsm-memo').value.trim();
          if (!name) return;

          const goals = {};
          SUBJECTS_6.forEach(s => {
            const v = document.getElementById(`hsm-goal-${s}`).value;
            goals[s] = v !== '' ? Number(v) : DEFAULT_GOALS[s];
          });

          const basis = document.getElementById('hsm-init-basis').value.trim();
          const initScores = {};
          let hasAnyInit = false;
          SUBJECTS_6.forEach(s => {
            const scEl = document.getElementById(`hsm-init-score-${s}`);
            const grEl = document.getElementById(`hsm-init-grade-${s}`);
            const sc = scEl ? scEl.value.trim() : '';
            const gr = grEl ? grEl.value.trim() : '';
            if (sc !== '') {
              hasAnyInit = true;
              const maxPt = HubStore.is50Pt(s) ? 50 : 100;
              initScores[s] = {
                score: Math.max(0, Math.min(maxPt, Number(sc))),
                grade: gr !== '' ? Number(gr) : null
              };
            }
          });
          const initialRecord = hasAnyInit ? { basis: basis || '최초 기준 성적', scores: initScores } : null;

          if (id) {
            const idx = HubStore.state.students.findIndex(s => s.id === id);
            if (idx >= 0) {
              const prev = HubStore.state.students[idx];
              prev.name = name;
              prev.grade = grade;
              prev.track = track;
              prev.memo = memo;
              prev.mogo = prev.mogo || { goals: { ...DEFAULT_GOALS }, initialRecord: null, comment: '' };
              prev.mogo.goals = goals;
              prev.mogo.initialRecord = initialRecord;
              if (prev.curri && prev.curri.common) prev.curri.common.name = name;
            }
            HubUI.toast(`[${name}] 학생 정보가 수정되었습니다.`);
          } else {
            const newId = `STU-${Date.now().toString().slice(-5)}`;
            const newStu = {
              id: newId,
              name,
              grade,
              track,
              memo,
              mogo: { goals, initialRecord, comment: '' },
              saga: { targetScore: goals['통합사회'] || 45, counselorNote: '' },
              curri: createDefaultCurriProfile(name, grade, track)
            };
            HubStore.state.students.push(newStu);
            HubStore.activeStudentId = newId;
            HubUI.toast(`[${name}] 학생이 통합 허브에 등록되었습니다!`);
          }

          HubStore.save();
          this.closeStudentModal();
          this.refreshAll();
        });
      }

      // ESC 키 모달 닫기
      document.addEventListener('keydown', e => {
        if (e.key === 'Escape') {
          this.closeStudentModal();
          this.closeSyncModal();
          this.closeQuickSearchModal();
        }
      });

      this.refreshAll();
      this.handleHashRoute();
      window.addEventListener('hashchange', () => this.handleHashRoute());

      // 페이지 진입 시 GitHub 최신 데이터 자동 비교
      HubStore.autoSyncOnStart();
    }
  };

  // 전역 노출
  global.HubUI = HubUI;
  global.HubPrint = HubPrint;
  global.HubStore = HubStore;
  global.HubApp = HubApp;

  document.addEventListener('DOMContentLoaded', () => {
    HubApp.init();
  });
})(window);