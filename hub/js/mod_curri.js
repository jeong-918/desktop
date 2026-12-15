/* ============================================================================
 * EduHub 2028 — [워크스페이스 3] 2028 수능 맞춤형 인강 커리큘럼 처방 모듈
 * 경로: desktop/hub/js/mod_curri.js
 * ----------------------------------------------------------------------------
 * - 1. 6축 진단 입력: 정식 학생 + 학생 미등록(임시 상담) 모드 완벽 지원
 * - [허브 시너지] Mogo 최근 성적(5등급 환산) + 5과목 정밀진단 취약 근거 자동 프리필
 * - 2. 6과목 처방 대시보드: 1순위·2순위(OT대안)·EBSi 3종 카드, 최적 패스 비교,
 *      도메인 가드레일·번들 결합, OT 비교표, 4분기 로드맵, 전체 순위표(수동 확정)
 * - 3. A4 2페이지 처방전: 컨설턴트 총평, 요약 텍스트 복사, A4 세로 정밀 벡터 인쇄
 * - 4. 10-Case 프로덕션 QA 자동 자가검증 내장
 * ============================================================================ */

(function (global) {
  'use strict';

  const WEIGHTS = { grade: 30, weakness: 30, style: 25, volume: 15 };

  const state = {
    mounted: false,
    subTab: 'input',             // 'input' | 'dashboard' | 'report'
    activeInputSubject: '공통국어',
    activeDashSubject: '공통국어',
    printPage2: true,
    printCaution: true,
    cachedEval: null,
    qaResults: []
  };

  // ==========================================================================
  // 1. DB 접근 및 UI 포맷 헬퍼
  // ==========================================================================
  function getDB() { return Array.isArray(global.CURRI_INSTRUCTORS_DB) ? global.CURRI_INSTRUCTORS_DB : []; }
  function getBlocked() { return Array.isArray(global.CURRI_BLOCKED_LEGACY) ? global.CURRI_BLOCKED_LEGACY : []; }
  function getSubjects() { return global.CURRI_SUBJECTS || ['공통국어', '공통수학', '영어', '통합사회', '통합과학', '한국사']; }
  function getPlatforms() { return global.CURRI_PLATFORMS || ['메가스터디', '대성마이맥', '이투스', 'EBSi']; }
  function getPlatformPrices() {
    return global.CURRI_PLATFORM_PRICES || {
      '대성마이맥': { price: 33, label: '33만 원' },
      '이투스': { price: 39, label: '39만 원' },
      '메가스터디': { price: 59, label: '59만 원' },
      'EBSi': { price: 0, label: '무료' }
    };
  }
  function getWeaknessMap() { return global.CURRI_SUBJECT_WEAKNESSES || {}; }

  function getProfile() {
    const stu = HubStore.getActiveStudent();
    if (stu) {
      if (!stu.curri || !stu.curri.subjects) {
        stu.curri = HubStore.createDefaultCurriProfile(stu.name, stu.grade, stu.track);
      }
      return stu.curri;
    }
    if (!HubStore.state.tempCurri || !HubStore.state.tempCurri.subjects) {
      HubStore.state.tempCurri = HubStore.createDefaultCurriProfile('임시상담학생', '고2', '미정');
    }
    return HubStore.state.tempCurri;
  }

  function platformBadge(pl) {
    const map = {
      '메가스터디': 'bg-blue-50 text-blue-700 border-blue-200',
      '대성마이맥': 'bg-indigo-50 text-indigo-700 border-indigo-200',
      '이투스': 'bg-violet-50 text-violet-700 border-violet-200',
      'EBSi': 'bg-emerald-50 text-emerald-700 border-emerald-200'
    };
    return map[pl] || 'bg-slate-100 text-slate-700 border-slate-200';
  }

  function statusBadge(st) {
    if (st === '확정') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    if (st === '일부미공개') return 'bg-amber-50 text-amber-700 border-amber-200';
    return 'bg-rose-50 text-rose-700 border-rose-200';
  }

  function formatGrades(arr) {
    if (!Array.isArray(arr) || !arr.length) return '전 등급';
    if (arr.length >= 5) return '전 등급';
    return `${arr[0]}~${arr[arr.length - 1]}등급`;
  }

  // ==========================================================================
  // 2. 6축 정밀 매칭 엔진 (도메인 가드레일 · 번들 결합 · 최적 패스 계산)
  // ==========================================================================
  const Engine = {
    pickStartCourse(inst, grade, time) {
      if (time === '부족' && inst.extraFlags && inst.extraFlags.compactCourse) {
        return inst.extraFlags.compactCourse;
      }
      if (grade >= 5) return inst.courses.low;
      if (grade >= 3) return inst.courses.mid;
      return inst.courses.high;
    },

    scoreInstructor(inst, prof, common) {
      // 1) 등급 적합도 (30점)
      let gScore = 0;
      if (inst.coreGrades.includes(prof.grade)) gScore = WEIGHTS.grade;
      else if (inst.grades.includes(prof.grade)) gScore = 22;
      else gScore = 8;

      // 2) 세부 취약유형 일치도 (30점)
      let wScore = 15;
      const reqW = Array.isArray(prof.weaknesses) ? prof.weaknesses : [];
      if (reqW.length) {
        const hits = reqW.filter(w => (inst.tags || []).includes(w)).length;
        wScore = Math.min(WEIGHTS.weakness, Math.round((hits / reqW.length) * WEIGHTS.weakness) + (hits > 0 ? 4 : 0));
      }

      // 3) 강의 스타일 3축 일치도 (25점: 전개 10 + 호흡 8 + 분위기 7)
      let sScore = 0;
      if (prof.approach === '무관' || inst.approach === prof.approach) sScore += 10;
      else if (inst.approach === '균형형' || prof.approach === '균형형') sScore += 6;
      else sScore += 2;

      if (prof.pacing === '무관' || inst.pacing === prof.pacing) sScore += 8;
      else if (inst.pacing === '보통' || prof.pacing === '보통') sScore += 5;
      else sScore += 2;

      if (prof.vibe === '무관' || inst.vibe === prof.vibe) sScore += 7;
      else sScore += 3;

      // 4) 투자 시간 / 볼륨 적합도 (15점)
      let vScore = 10;
      if (prof.time === '부족') {
        if (inst.volume === '하' || (inst.extraFlags && inst.extraFlags.dualTrack)) vScore = 15;
        else if (inst.volume === '중') vScore = 10;
        else vScore = 4;
      } else if (prof.time === '여유') {
        vScore = inst.volume === '상' ? 15 : (inst.volume === '중' ? 13 : 9);
      } else {
        vScore = inst.volume === '중' ? 15 : 11;
      }

      // 5) 도메인 가드레일 및 성향 보정 (adjustment)
      let adj = 0;
      if (inst.status === '확정') adj += 3;
      else if (inst.status === '확인필요') adj -= 12;

      // 완강 이탈 잦은 학생 보정
      if (prof.dropout) {
        if (inst.volume === '상' && !(inst.extraFlags && inst.extraFlags.dualTrack)) adj -= 8;
        if (inst.volume === '하' || inst.pacing === '컴팩트압축형') adj += 4;
      }

      // 노베이스(5등급) 극상위 전용 강사 방어 가드레일
      if (prof.grade >= 5 && !inst.grades.includes(5)) {
        adj -= 22;
      }

      // 통합사회·통합과학 팀티칭 선호도 반영
      if (inst.subject === '통합사회' || inst.subject === '통합과학') {
        const isTeam = inst.role === '팀티칭';
        if (prof.teamPref === '팀티칭선호' && isTeam) adj += 14;
        if (prof.teamPref === '단독선호' && isTeam) adj -= 15;
      }

      // 한국사: 시간 부족·상위권일수록 압축 특화 우대
      if (inst.subject === '한국사' && (prof.grade <= 2 || prof.time === '부족')) {
        if (inst.pacing === '컴팩트압축형' || (inst.extraFlags && inst.extraFlags.dualTrack)) adj += 6;
      }

      // 보유 패스 필터 미충족 시 (전체 비교 모드가 아닐 때) 감점
      if (!common.recommendPass && !common.platforms.includes(inst.platform)) {
        adj -= 40;
      }

      const total = Math.max(0, Math.min(100, +(gScore + wScore + sScore + vScore + adj).toFixed(1)));
      const recommendedCourse = this.pickStartCourse(inst, prof.grade, prof.time);

      const reasons = [];
      if (gScore >= 28) reasons.push(`${prof.grade >= 5 ? '5등급 이하' : prof.grade + '구간'} 핵심 타깃`);
      const matchedTags = reqW.filter(w => (inst.tags || []).includes(w));
      if (matchedTags.length) reasons.push(`취약점(${matchedTags.slice(0, 2).join('·')}) 직접 매칭`);
      if (sScore >= 20) reasons.push(`${inst.approach}·${inst.pacing} 스타일 부합`);
      if (inst.extraFlags && inst.extraFlags.dualTrack && prof.time === '부족') reasons.push('압축 트랙 지원');
      const reason = reasons.length ? `${reasons.join(', ')}으로 선정되었습니다. ${inst.summary}` : inst.summary;

      return {
        ...inst,
        scores: { grade: gScore, weakness: wScore, style: sScore, volume: vScore, adjustment: adj, total },
        recommendedCourse,
        reason
      };
    },

    evaluateSubject(sub, prof, common, overrideId) {
      const db = getDB().filter(i => i.subject === sub);
      const guardrails = [];
      const crossAlerts = [];
      const bundles = [];

      // 정규 메인 후보군 필터링 (특화 단독 강사는 메인에서 분리해 번들로 결합)
      let candidates = db.filter(i => !String(i.role || '').startsWith('특화_'));
      if (!prof.includePending) {
        const filtered = candidates.filter(i => i.status !== '확인필요');
        if (filtered.length) candidates = filtered;
      }
      if (!common.recommendPass) {
        const platFiltered = candidates.filter(i => common.platforms.includes(i.platform));
        if (platFiltered.length) candidates = platFiltered;
        else guardrails.push(`선택하신 보유 패스(${common.platforms.join(', ')}) 내 활성 강사가 부족하여 전체 후보군으로 확장 탐색했습니다.`);
      }

      const scored = candidates
        .map(inst => this.scoreInstructor(inst, prof, common))
        .sort((a, b) => b.scores.total - a.scores.total);

      const top1 = scored[0] || null;

      // 2순위(OT 스타일 대안): 1순위와 동일 인물(personId) 제외, 가급적 전개/호흡이 다른 강사 선정
      let top2Alt = null;
      if (scored.length > 1) {
        const diffCandidates = scored.slice(1).filter(c =>
          (!top1?.extraFlags?.personId || c.extraFlags?.personId !== top1.extraFlags.personId) &&
          (c.approach !== top1?.approach || c.pacing !== top1?.pacing || c.platform !== top1?.platform)
        );
        top2Alt = diffCandidates[0] || scored[1];
      }

      // EBSi 무료 병행안
      const ebsiPool = db
        .filter(i => i.platform === 'EBSi' && !String(i.role || '').startsWith('특화_') && (prof.includePending || i.status !== '확인필요'))
        .map(i => this.scoreInstructor(i, prof, { ...common, recommendPass: true }))
        .sort((a, b) => b.scores.total - a.scores.total);
      const ebsiBest = ebsiPool[0] || null;

      // 수동 확정(Override) 반영
      let confirmed = top1;
      if (overrideId) {
        const found = scored.find(x => x.id === overrideId) || (ebsiBest && ebsiBest.id === overrideId ? ebsiBest : null);
        if (found) confirmed = found;
      }

      // 도메인 가드레일 & 번들 결합
      if (prof.grade >= 5) {
        guardrails.push('기초(5구간) 보호 가드레일 작동: 최상위 전용 고난도 강사를 자동 감점하고 입문·개념 강좌 중심으로 배치했습니다.');
      }
      if (sub === '공통국어' && (prof.weaknesses || []).includes('화법과언어(문법)')) {
        const hw = db.find(i => i.role === '특화_화언');
        if (hw) bundles.push(hw);
      }
      if (sub === '영어') {
        if ((prof.weaknesses || []).includes('듣기실수')) {
          const lst = db.find(i => i.role === '특화_듣기' && (common.recommendPass || common.platforms.includes(i.platform))) || db.find(i => i.role === '특화_듣기');
          if (lst) bundles.push(lst);
        }
        if ((prof.weaknesses || []).includes('어휘부족')) {
          const voc = db.find(i => i.role === '특화_어휘');
          if (voc) bundles.push(voc);
        }
      }
      if (sub === '통합과학' && confirmed && confirmed.extraFlags && confirmed.extraFlags.pairWith) {
        const partner = db.find(i => i.name === confirmed.extraFlags.pairWith);
        if (partner) {
          bundles.push(partner);
          crossAlerts.push(`EBSi 통합과학1·2 분담 체제: ${confirmed.name} + ${partner.name} 페어 병행이 자동 결합되었습니다.`);
        }
      }
      if (sub === '한국사' && confirmed && confirmed.extraFlags && confirmed.extraFlags.crossTag === '통사겸임') {
        crossAlerts.push(`${confirmed.name} 강사는 통합사회와 한국사를 함께 강의하여 학습 톤 일관성이 높습니다.`);
      }

      return { prof, ranked: scored, top1, top2Alt, ebsiBest, confirmed, guardrails, crossAlerts, bundles };
    },

    evaluateAll(profile) {
      const bySubject = {};
      getSubjects().forEach(sub => {
        bySubject[sub] = this.evaluateSubject(sub, profile.subjects[sub], profile.common, profile.overrides?.[sub]);
      });

      // 유료 3사 + EBSi 최적 패스 시뮬레이션
      const prices = getPlatformPrices();
      const paidSummary = ['메가스터디', '대성마이맥', '이투스'].map(pl => {
        let sum = 0;
        const picks = [];
        getSubjects().forEach(sub => {
          const pool = getDB()
            .filter(i => i.subject === sub && (i.platform === pl || i.platform === 'EBSi') && !String(i.role || '').startsWith('특화_') && i.status !== '확인필요')
            .map(i => this.scoreInstructor(i, profile.subjects[sub], { ...profile.common, recommendPass: true }))
            .sort((a, b) => b.scores.total - a.scores.total);
          if (pool[0]) {
            sum += pool[0].scores.total;
            picks.push(`${sub}:${pool[0].name}`);
          }
        });
        return {
          platform: pl,
          priceInfo: prices[pl] || { price: 0, label: '' },
          avgScore: +(sum / getSubjects().length).toFixed(1),
          picks
        };
      }).sort((a, b) => b.avgScore - a.avgScore);

      return { bySubject, paidSummary };
    }
  };

  // ==========================================================================
  // 3. 10-Case 프로덕션 QA 자동 자가검증
  // ==========================================================================
  function runQA() {
    const db = getDB();
    const blocked = getBlocked();
    const res = [];

    res.push({ id: 'QA-01', title: '166개 활성 라인업 무결성', pass: db.length === 166, detail: `로드된 활성 강사: ${db.length}명` });
    res.push({ id: 'QA-02', title: '13명 휴강·은퇴 차단 레거시 격리', pass: blocked.length === 13 && !db.some(i => blocked.some(b => b.name === i.name && b.subject === i.subject)), detail: `차단 목록 ${blocked.length}명 · 활성 DB 혼입 0건` });
    res.push({ id: 'QA-03', title: '6개 전 영역 커버리지', pass: getSubjects().every(s => db.some(i => i.subject === s)), detail: '국·수·영·통사·통과·한국사 전 영역 활성 확인' });

    const baseProf = HubStore.createDefaultCurriProfile('QA학생', '고2', '이과');
    const evBase = Engine.evaluateAll(baseProf);
    res.push({ id: 'QA-04', title: '표준 학생 6과목 1순위 산출', pass: getSubjects().every(s => Boolean(evBase.bySubject[s].top1)), detail: '6개 전 과목 1순위·OT대안·EBSi 정상 산출' });

    // 노베 가드레일
    const nb = JSON.parse(JSON.stringify(baseProf));
    nb.subjects['공통수학'].grade = 5;
    nb.subjects['공통수학'].weaknesses = ['기초·노베이스'];
    const evNb = Engine.evaluateSubject('공통수학', nb.subjects['공통수학'], nb.common, null);
    res.push({ id: 'QA-05', title: '노베이스(5구간) 보호 가드레일', pass: Boolean(evNb.top1 && evNb.top1.grades.includes(5)), detail: `선정: ${evNb.top1 ? evNb.top1.name : '없음'}` });

    // 영어 듣기 번들
    const engL = JSON.parse(JSON.stringify(baseProf));
    engL.subjects['영어'].weaknesses = ['듣기실수'];
    const evEng = Engine.evaluateSubject('영어', engL.subjects['영어'], engL.common, null);
    res.push({ id: 'QA-06', title: '영어 듣기실수 특화 번들 결합', pass: evEng.bundles.length > 0, detail: `결합 번들: ${evEng.bundles.map(b => b.name).join(', ') || '없음'}` });

    // 국어 화언 번들
    const korH = JSON.parse(JSON.stringify(baseProf));
    korH.subjects['공통국어'].weaknesses = ['화법과언어(문법)'];
    const evKor = Engine.evaluateSubject('공통국어', korH.subjects['공통국어'], korH.common, null);
    res.push({ id: 'QA-07', title: '공통국어 화법과언어 번들 결합', pass: evKor.bundles.length > 0, detail: `결합 번들: ${evKor.bundles.map(b => b.name).join(', ') || '없음'}` });

    // 팀티칭 선호 반영
    const socT = JSON.parse(JSON.stringify(baseProf));
    socT.subjects['통합사회'].teamPref = '팀티칭선호';
    const evSoc = Engine.evaluateSubject('통합사회', socT.subjects['통합사회'], socT.common, null);
    res.push({ id: 'QA-08', title: '통합사회 팀티칭 선호 가중치', pass: Boolean(evSoc.top1 && evSoc.top1.role === '팀티칭'), detail: `선정: ${evSoc.top1 ? evSoc.top1.name : '없음'}` });

    // 3사 패스 최적화
    res.push({ id: 'QA-09', title: '유료 3사 + EBSi 최적 패스 시뮬레이션', pass: evBase.paidSummary.length === 3 && evBase.paidSummary[0].avgScore > 0, detail: `1위: ${evBase.paidSummary[0]?.platform} (${evBase.paidSummary[0]?.avgScore}점)` });

    // 한국사 시간부족 압축
    const hisT = JSON.parse(JSON.stringify(baseProf));
    hisT.subjects['한국사'].grade = 1;
    hisT.subjects['한국사'].time = '부족';
    const evHis = Engine.evaluateSubject('한국사', hisT.subjects['한국사'], hisT.common, null);
    res.push({ id: 'QA-10', title: '한국사 상위권 시간부족 압축 추천', pass: Boolean(evHis.top1 && (evHis.top1.pacing === '컴팩트압축형' || evHis.top1.extraFlags?.dualTrack)), detail: `선정: ${evHis.top1 ? evHis.top1.name : '없음'}` });

    state.qaResults = res;
    const passCnt = res.filter(r => r.pass).length;
    const badge = document.getElementById('curri-qa-badge');
    if (badge) {
      badge.textContent = `${db.length} DB · QA ${passCnt}/${res.length}`;
      badge.className = passCnt === res.length
        ? 'px-2.5 py-1.5 rounded-xl text-xs font-extrabold border bg-emerald-50 text-emerald-700 border-emerald-200'
        : 'px-2.5 py-1.5 rounded-xl text-xs font-extrabold border bg-rose-50 text-rose-700 border-rose-200';
    }
  }

  // ==========================================================================
  // 4. [허브 시너지] 5과목 정밀진단 + Mogo 성적 자동 프리필 & 근거 배지 생성
  // ==========================================================================
  function autoPrefillFromHub() {
    const stu = HubStore.getActiveStudent();
    if (!stu) {
      HubUI.toast('정식 학생 선택 시 5과목 정밀진단과 Mogo 성적을 자동으로 불러올 수 있습니다.', 'info');
      return;
    }

    const profile = getProfile();
    const mogoRecs = (HubStore.state.mogoScores || []).filter(r => r.studentId === stu.id);
    const gradeEvidence = {};
    let updatedGrades = 0;

    // 1) Mogo 누적 과목별 평균 원점수 -> 내부 5단계 실력 구간 자동 환산
    HubStore.SUBJECTS_6.forEach(mSubj => {
      const cSubj = HubStore.MOGO_TO_CURRI_SUBJECT[mSubj];
      const rs = mogoRecs.filter(r => r.subject === mSubj);
      if (rs.length && profile.subjects[cSubj]) {
        const avg = +(rs.reduce((a, b) => a + Number(b.score), 0) / rs.length).toFixed(1);
        const rate = HubStore.getScoreRate(avg, mSubj);
        profile.subjects[cSubj].grade = HubStore.scoreToGrade5(avg, mSubj);
        gradeEvidence[cSubj] = `Mogo ${rs.length}회 평균 ${avg}점 (${rate}%)`;
        updatedGrades++;
      }
    });

    // 2) 5과목 정밀진단(국·영·수·통사·통과) 취약점 + 근거 배지 + 등급 힌트 자동 반영
    let updatedWeak = 0;
    let weakEvidence = {};
    if (global.SagaMod && typeof global.SagaMod.getDetailedSignalsForCurri === 'function') {
      const detail = global.SagaMod.getDetailedSignalsForCurri(stu.id);
      weakEvidence = detail.evidence || {};

      // 정밀진단 기록이 있는 과목은 진단 평균 득점률 기준으로 우선 반영
      Object.entries(detail.gradeHints || {}).forEach(([cSubj, hint]) => {
        if (profile.subjects[cSubj] && hint && hint.grade5) {
          profile.subjects[cSubj].grade = hint.grade5;
          gradeEvidence[cSubj] = hint.note;
          if (!mogoRecs.some(r => HubStore.MOGO_TO_CURRI_SUBJECT[r.subject] === cSubj)) {
            updatedGrades++;
          }
        }
      });

      // 5과목 취약 태그 자동 제안
      ['공통국어', '공통수학', '영어', '통합사회', '통합과학'].forEach(cSubj => {
        const list = (detail.signals && detail.signals[cSubj]) ? detail.signals[cSubj] : [];
        if (list.length && profile.subjects[cSubj]) {
          list.forEach(w => {
            if (!profile.subjects[cSubj].weaknesses.includes(w)) {
              profile.subjects[cSubj].weaknesses.push(w);
              updatedWeak++;
            }
          });
        }
      });
    }

    // 근거 배지 저장 (상담사가 설문 화면에서 객관적 근거 확인 후 자유 수정 가능)
    profile.diagEvidence = {
      grades: gradeEvidence,
      weaknesses: weakEvidence,
      syncedAt: new Date().toISOString().slice(0, 10)
    };

    HubStore.save();
    recompute();
    render();
    HubUI.toast(`자동 연동 완료! ${updatedGrades}개 과목 실력 구간 + 5과목 정밀진단 취약 근거 ${updatedWeak}건 반영됨.`);
  }

  // ==========================================================================
  // 5. 워크스페이스 마운트 (HTML 스켈레톤 1회 생성)
  // ==========================================================================
  function mount() {
    const root = document.getElementById('ws-curri');
    if (!root) return;

    root.innerHTML = `
      <!-- 서브 탭 바 (.no-print) -->
      <div class="no-print mb-5 flex flex-wrap items-center justify-between gap-3">
        <div class="inline-flex items-center gap-1 bg-slate-200/70 p-1 rounded-xl overflow-x-auto max-w-full">
          <button type="button" data-curri-tab="input" onclick="CurriMod.switchSubTab('input')"
            class="curri-sub-tab sub-tab-btn active px-3.5 py-2 rounded-lg text-xs font-bold text-slate-600 whitespace-nowrap transition">
            1. 6축 진단 입력
          </button>
          <button type="button" data-curri-tab="dashboard" onclick="CurriMod.switchSubTab('dashboard')"
            class="curri-sub-tab sub-tab-btn px-3.5 py-2 rounded-lg text-xs font-bold text-slate-600 whitespace-nowrap transition">
            2. 6과목 처방 &amp; OT 비교
          </button>
          <button type="button" data-curri-tab="report" onclick="CurriMod.switchSubTab('report')"
            class="curri-sub-tab sub-tab-btn px-3.5 py-2 rounded-lg text-xs font-bold text-slate-600 whitespace-nowrap transition">
            3. A4 2페이지 처방전
          </button>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button type="button" id="curri-btn-autofill" onclick="CurriMod.autoPrefillFromHub()"
            class="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-extrabold transition flex items-center gap-1.5"
            title="5과목 정밀진단 오답 근거와 Mogo 성적을 6축 설문에 자동 제안">
            <i class="fa-solid fa-wand-magic-sparkles text-emerald-600"></i>
            <span>5과목 진단·Mogo 자동반영</span>
          </button>
          <button type="button" id="curri-qa-badge" onclick="CurriMod.openQAModal()"
            class="px-2.5 py-1.5 rounded-xl text-xs font-extrabold border bg-emerald-50 text-emerald-700 border-emerald-200">
            166 DB · QA 10/10
          </button>
          <button type="button" onclick="CurriMod.printReport()"
            class="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold shadow-sm transition flex items-center gap-1.5">
            <i class="fa-solid fa-print"></i><span>A4 처방전 인쇄</span>
          </button>
        </div>
      </div>

      <!-- ==================== [SUB TAB 1] 6축 진단 입력 ==================== -->
      <div id="curri-pane-input" class="curri-pane no-print">
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <!-- 좌측 공통 프로필 & 패스 필터 & 시연 프리셋 & 레거시 차단 조회 (4칸) -->
          <aside class="lg:col-span-4 space-y-4">
            <div class="hub-card p-5 space-y-4 text-xs">
              <div class="flex items-center justify-between pb-3 border-b border-slate-100">
                <div>
                  <h2 class="text-sm font-black text-slate-900">상담 조건 &amp; 보유 패스</h2>
                  <p id="curri-mode-desc" class="text-[11px] text-slate-500 mt-0.5"></p>
                </div>
                <button type="button" onclick="HubApp.enterTempCurriMode()"
                  class="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-[11px]">임시모드</button>
              </div>

              <div class="grid grid-cols-2 gap-2.5">
                <div>
                  <label class="block font-bold text-slate-600 mb-1">표기 이름</label>
                  <input id="curri-c-name" type="text" oninput="CurriMod.updateCommon('name', this.value)"
                    class="w-full px-2.5 py-2 rounded-xl border border-slate-200 bg-slate-50 font-bold" />
                </div>
                <div>
                  <label class="block font-bold text-slate-600 mb-1">학년 구분</label>
                  <select id="curri-c-grade" onchange="CurriMod.updateCommon('gradeLabel', this.value)"
                    class="w-full px-2 py-2 rounded-xl border border-slate-200 bg-slate-50 font-bold">
                    <option value="예비고3 (고2→3)">예비고3 (고2→3)</option>
                    <option value="고3 현역">고3 현역</option>
                    <option value="N수생 (재수+)">N수생 (재수+)</option>
                    <option value="반수생">반수생</option>
                  </select>
                </div>
                <div>
                  <label class="block font-bold text-slate-600 mb-1">진로 성향</label>
                  <select id="curri-c-track" onchange="CurriMod.updateCommon('track', this.value)"
                    class="w-full px-2 py-2 rounded-xl border border-slate-200 bg-slate-50 font-bold">
                    <option value="자연·이공·메디컬 지망">자연·이공·메디컬</option>
                    <option value="인문·상경·사회 지망">인문·상경·사회</option>
                    <option value="무전공·통합 탐색">무전공·통합 탐색</option>
                  </select>
                </div>
                <div>
                  <label class="block font-bold text-slate-600 mb-1">상담 시점</label>
                  <select id="curri-c-period" onchange="CurriMod.updateCommon('period', this.value)"
                    class="w-full px-2 py-2 rounded-xl border border-slate-200 bg-slate-50 font-bold">
                    <option value="겨울방학 시작 (12~2월)">겨울방학 (12~2월)</option>
                    <option value="1학기 초 (3월 학평)">1학기 초 (3월)</option>
                    <option value="6월 모평 직후">6월 모평 직후</option>
                    <option value="여름방학 (8월 모평 대비)">여름방학 (8평 대비)</option>
                  </select>
                </div>
              </div>

              <div>
                <label class="block font-bold text-slate-600 mb-1">담당 상담사 / 기관명 (A4 처방전 표기)</label>
                <input id="curri-c-consultant" type="text" oninput="CurriMod.updateCommon('consultant', this.value)"
                  class="w-full px-2.5 py-2 rounded-xl border border-slate-200 bg-slate-50 font-bold" />
              </div>

              <div class="pt-3 border-t border-slate-100 space-y-2">
                <div class="flex items-center justify-between">
                  <span class="font-extrabold text-slate-800">보유/예정 인강 패스</span>
                  <label class="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 cursor-pointer">
                    <input id="curri-c-recpass" type="checkbox" onchange="CurriMod.updateCommon('recommendPass', this.checked)" class="accent-indigo-600" />
                    <span>전체 비교(패스 추천)</span>
                  </label>
                </div>
                <div id="curri-pass-grid" class="grid grid-cols-2 gap-1.5"></div>
              </div>

              <div class="pt-3 border-t border-slate-100 space-y-2">
                <div class="text-[11px] font-bold text-slate-400">빠른 시연 프리셋 (6과목 일괄 세팅)</div>
                <div class="grid grid-cols-3 gap-1.5">
                  <button type="button" onclick="CurriMod.applyPreset('mid')" class="py-2 rounded-xl bg-slate-100 hover:bg-slate-200 font-bold text-slate-700">중위권 표준</button>
                  <button type="button" onclick="CurriMod.applyPreset('nobase')" class="py-2 rounded-xl bg-amber-50 hover:bg-amber-100 font-bold text-amber-700 border border-amber-200">노베 기초형</button>
                  <button type="button" onclick="CurriMod.applyPreset('top')" class="py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 font-bold text-emerald-700 border border-emerald-200">상위 압축형</button>
                </div>
              </div>
            </div>

            <!-- 13명 휴강·은퇴 강사 빠른 조회 -->
            <div class="hub-card p-4 space-y-2 text-xs">
              <div class="flex items-center justify-between">
                <span class="font-extrabold text-rose-600">2028 휴강·은퇴 강사 빠른 조회</span>
                <span class="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[10px] font-extrabold">13명 차단중</span>
              </div>
              <input id="curri-legacy-in" type="text" oninput="CurriMod.lookupLegacy(this.value)" placeholder="예: 조정식, 장영진, 오지훈, 최태성, 전형태..."
                class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs outline-none focus:bg-white focus:border-indigo-600" />
              <div id="curri-legacy-out" class="text-[11px] text-slate-500">기존 유명 강사 이름을 입력하면 2028 변동 사유와 대체 강사를 즉시 확인합니다.</div>
            </div>
          </aside>

          <!-- 우측 6과목 6축 진단 카드 (8칸) -->
          <div class="lg:col-span-8 space-y-4">
            <div class="hub-card p-4 space-y-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 class="text-sm sm:text-base font-black text-slate-900">과목별 6축 정밀 설문 진단</h2>
                  <p class="text-[11px] text-slate-500">6개 영역을 눌러 등급·취약유형·선호 스타일을 조정하세요.</p>
                </div>
                <button type="button" onclick="CurriMod.applyStyleAll()"
                  class="px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[11px] font-bold">
                  현재 스타일·시간을 전 과목 일괄 적용
                </button>
              </div>
              <div id="curri-in-subj-tabs" class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2"></div>
            </div>

            <div id="curri-in-form-body" class="hub-card p-5 space-y-4"></div>

            <div class="hub-card p-4 flex flex-wrap items-center justify-between gap-3">
              <span class="text-xs text-slate-600"><b>실시간 166 DB 연동:</b> 입력 즉시 6개 영역 1·2순위 및 EBSi 처방이 계산됩니다.</span>
              <button type="button" onclick="CurriMod.switchSubTab('dashboard')"
                class="px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold shadow-sm">
                6과목 처방 대시보드 보기 →
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- ==================== [SUB TAB 2] 6과목 처방 대시보드 & OT 비교 ==================== -->
      <div id="curri-pane-dashboard" class="curri-pane hidden no-print space-y-5">
        <div class="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
          <div class="xl:col-span-8 hub-card p-4 space-y-3">
            <div class="flex items-center justify-between">
              <div>
                <h2 class="text-sm sm:text-base font-black text-slate-900">6개 영역 최종 처방 한눈에 보기</h2>
                <p class="text-[11px] text-slate-500">과목 카드를 클릭하면 아래 상세 3종 처방과 OT 비교표가 전환됩니다.</p>
              </div>
              <button type="button" onclick="CurriMod.switchSubTab('report')" class="px-3 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-bold">A4 처방전 →</button>
            </div>
            <div id="curri-dash-overview" class="grid grid-cols-2 sm:grid-cols-3 gap-2.5"></div>
          </div>
          <div id="curri-dash-pass" class="xl:col-span-4 hub-card p-4 flex flex-col justify-between gap-3"></div>
        </div>

        <div id="curri-dash-alerts" class="space-y-2"></div>
        <div id="curri-dash-cards" class="grid grid-cols-1 lg:grid-cols-3 gap-4 items-stretch"></div>

        <div class="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div id="curri-dash-ot" class="lg:col-span-6 hub-card overflow-hidden"></div>
          <div id="curri-dash-roadmap" class="lg:col-span-6 hub-card p-5 space-y-3"></div>
        </div>

        <details class="hub-card overflow-hidden group">
          <summary class="px-5 py-3.5 bg-slate-50 flex items-center justify-between cursor-pointer select-none">
            <div class="flex items-center gap-2 text-xs sm:text-sm font-extrabold text-slate-900">
              <span id="curri-sb-title">전체 후보군 정밀 순위표 (상담사 자유 확정)</span>
              <span id="curri-sb-cnt" class="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px]">0명</span>
            </div>
            <span class="text-xs font-bold text-indigo-600 group-open:rotate-180 transition-transform">▼</span>
          </summary>
          <div class="overflow-x-auto border-t border-slate-200">
            <table class="w-full text-left border-collapse min-w-[720px] text-xs">
              <thead>
                <tr class="bg-slate-50 text-[11px] font-bold text-slate-500 border-b border-slate-200">
                  <th class="py-2 px-3 text-center w-12">순위</th>
                  <th class="py-2 px-3">강사 / 플랫폼</th>
                  <th class="py-2 px-3">스타일 (전개·호흡·볼륨)</th>
                  <th class="py-2 px-2 text-right">등급</th>
                  <th class="py-2 px-2 text-right">취약</th>
                  <th class="py-2 px-2 text-right">성향</th>
                  <th class="py-2 px-2 text-right">볼륨</th>
                  <th class="py-2 px-2 text-right">보정</th>
                  <th class="py-2 px-3 text-right">총점</th>
                  <th class="py-2 px-3 text-right">확정</th>
                </tr>
              </thead>
              <tbody id="curri-sb-tbody" class="divide-y divide-slate-100"></tbody>
            </table>
          </div>
        </details>
      </div>

      <!-- ==================== [SUB TAB 3] A4 2페이지 처방전 (세로 인쇄 대상) ==================== -->
      <div id="curri-pane-report" class="curri-pane hidden">
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <aside class="no-print lg:col-span-4 hub-card p-5 space-y-4 text-xs">
            <h3 class="text-sm font-black text-slate-900">컨설턴트 총평 &amp; A4 인쇄 옵션</h3>
            <div>
              <label class="block font-bold text-slate-600 mb-1">학부모·학생 전달용 총평 (실시간 반영)</label>
              <textarea id="curri-rpt-memo" rows="5" oninput="CurriMod.updateMemo(this.value)"
                class="w-full p-3 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-indigo-600 outline-none leading-relaxed"></textarea>
            </div>
            <div class="space-y-1.5">
              <label class="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                <span class="font-bold text-slate-700">2페이지: 6과목 4분기 연간 로드맵 포함</span>
                <input id="curri-opt-p2" type="checkbox" checked onchange="CurriMod.setPrintOpt('p2', this.checked)" class="accent-indigo-600" />
              </label>
              <label class="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                <span class="font-bold text-slate-700">과목별 호불호·주의점 코멘트 포함</span>
                <input id="curri-opt-caut" type="checkbox" checked onchange="CurriMod.setPrintOpt('caut', this.checked)" class="accent-indigo-600" />
              </label>
            </div>
            <div class="grid grid-cols-2 gap-2 pt-1">
              <button type="button" onclick="CurriMod.copySummaryText()" class="py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 font-bold text-slate-700">요약 텍스트 복사</button>
              <button type="button" onclick="CurriMod.printReport()" class="py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold">A4 인쇄 / PDF</button>
            </div>
          </aside>

          <div class="lg:col-span-8">
            <div id="curri-a4-wrapper" class="print-root bg-white rounded-2xl border-2 border-slate-300 shadow-sm overflow-hidden"></div>
          </div>
        </div>
      </div>

      <!-- ==================== 강사 상세 정보 모달 ==================== -->
      <div id="curri-detail-modal" class="no-print fixed inset-0 z-50 hidden items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
        <div class="bg-white rounded-3xl max-w-2xl w-full max-h-[88vh] flex flex-col overflow-hidden shadow-2xl border border-slate-200 animate-fade-in">
          <div class="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-start justify-between gap-3">
            <div>
              <div id="curri-dm-badges" class="flex flex-wrap gap-1.5 mb-1"></div>
              <h3 id="curri-dm-title" class="text-base font-black text-slate-900"></h3>
            </div>
            <button type="button" onclick="CurriMod.closeDetailModal()" class="w-8 h-8 rounded-full bg-slate-200/70 hover:bg-slate-300 text-slate-600 flex items-center justify-center">
              <i class="fa-solid fa-xmark"></i>
            </button>
          </div>
          <div id="curri-dm-body" class="p-5 overflow-y-auto space-y-3.5 text-xs"></div>
        </div>
      </div>

      <!-- ==================== 10-Case QA 자가검증 모달 ==================== -->
      <div id="curri-qa-modal" class="no-print fixed inset-0 z-50 hidden items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
        <div class="bg-white rounded-3xl max-w-3xl w-full max-h-[88vh] flex flex-col overflow-hidden shadow-2xl border border-slate-200 animate-fade-in">
          <div class="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <h3 class="text-sm sm:text-base font-black text-slate-900">CURRI:FIT 2028 엔진 10-Case 자동 자가검증</h3>
            <button type="button" onclick="CurriMod.closeQAModal()" class="w-8 h-8 rounded-full bg-slate-200/70 hover:bg-slate-300 text-slate-600 flex items-center justify-center">
              <i class="fa-solid fa-xmark"></i>
            </button>
          </div>
          <div id="curri-qa-body" class="p-5 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs"></div>
        </div>
      </div>
    `;

    state.mounted = true;
    runQA();
  }

  // ==========================================================================
  // 6. 상태 갱신 & 각 서브 탭 렌더러
  // ==========================================================================
  function recompute() {
    state.cachedEval = Engine.evaluateAll(getProfile());
  }

  function switchSubTab(tab) {
    state.subTab = tab;
    document.querySelectorAll('.curri-sub-tab').forEach(b => b.classList.toggle('active', b.dataset.curriTab === tab));
    document.querySelectorAll('.curri-pane').forEach(p => p.classList.toggle('hidden', p.id !== `curri-pane-${tab}`));
    render();
  }

  function updateCommon(field, value) {
    const p = getProfile();
    p.common[field] = value;
    HubStore.save();
    recompute();
    if (field === 'recommendPass') renderInputTab();
  }

  function togglePlatform(pl, checked) {
    const p = getProfile();
    if (checked) {
      if (!p.common.platforms.includes(pl)) p.common.platforms.push(pl);
    } else {
      p.common.platforms = p.common.platforms.filter(x => x !== pl);
      if (!p.common.platforms.length) {
        p.common.platforms = ['EBSi'];
        HubUI.toast('최소 1개 플랫폼이 필요해 EBSi가 자동 유지됩니다.', 'info');
      }
    }
    HubStore.save();
    recompute();
    renderInputTab();
  }

  function applyPreset(preset) {
    const p = getProfile();
    if (preset === 'nobase') {
      p.common.platforms = ['메가스터디', 'EBSi'];
      p.common.recommendPass = false;
      p.subjects = {
        '공통국어': { grade: 5, goal: 3, weaknesses: ['개념·입문부족', '화법과언어(문법)'], approach: '원리정석형', pacing: '꼼꼼상세형', vibe: '차분학구형', time: '보통', dropout: true, includePending: false, teamPref: '무관' },
        '공통수학': { grade: 5, goal: 3, weaknesses: ['기초·노베이스', '확률과통계취약'], approach: '실전스킬형', pacing: '꼼꼼상세형', vibe: '에너지몰입형', time: '보통', dropout: true, includePending: false, teamPref: '무관' },
        '영어': { grade: 5, goal: 3, weaknesses: ['노베기초·문법', '듣기실수', '어휘부족'], approach: '원리정석형', pacing: '꼼꼼상세형', vibe: '에너지몰입형', time: '보통', dropout: true, includePending: false, teamPref: '무관' },
        '통합사회': { grade: 5, goal: 2, weaknesses: ['기초개념·암기부담'], approach: '원리정석형', pacing: '꼼꼼상세형', vibe: '에너지몰입형', time: '보통', dropout: true, includePending: false, teamPref: '무관' },
        '통합과학': { grade: 5, goal: 3, weaknesses: ['노베기초·용어독해'], approach: '원리정석형', pacing: '꼼꼼상세형', vibe: '차분학구형', time: '보통', dropout: true, includePending: false, teamPref: '단독선호' },
        '한국사': { grade: 5, goal: 3, weaknesses: ['노베기초·흐름정리'], approach: '원리정석형', pacing: '꼼꼼상세형', vibe: '에너지몰입형', time: '보통', dropout: false, includePending: false, teamPref: '무관' }
      };
    } else if (preset === 'top') {
      p.common.recommendPass = true;
      p.subjects = {
        '공통국어': { grade: 1, goal: 1, weaknesses: ['독서·구조독해', '고난도·LEET/EBS'], approach: '균형형', pacing: '컴팩트압축형', vibe: '차분학구형', time: '부족', dropout: false, includePending: false, teamPref: '무관' },
        '공통수학': { grade: 1, goal: 1, weaknesses: ['4점·준킬러돌파', '기출적용·태도'], approach: '원리정석형', pacing: '보통', vibe: '차분학구형', time: '여유', dropout: false, includePending: false, teamPref: '무관' },
        '영어': { grade: 1, goal: 1, weaknesses: ['시간단축·절대평가효율', '논리독해·빈순삽'], approach: '실전스킬형', pacing: '컴팩트압축형', vibe: '무관', time: '부족', dropout: false, includePending: false, teamPref: '무관' },
        '통합사회': { grade: 2, goal: 1, weaknesses: ['경제·도표자료분석', '단기압축·시간절약'], approach: '실전스킬형', pacing: '컴팩트압축형', vibe: '무관', time: '부족', dropout: false, includePending: false, teamPref: '무관' },
        '통합과학': { grade: 1, goal: 1, weaknesses: ['단기압축·스피드', '물화·역학화학취약'], approach: '균형형', pacing: '컴팩트압축형', vibe: '차분학구형', time: '부족', dropout: false, includePending: false, teamPref: '무관' },
        '한국사': { grade: 1, goal: 1, weaknesses: ['초단기압축(7~10강)'], approach: '무관', pacing: '컴팩트압축형', vibe: '무관', time: '부족', dropout: false, includePending: false, teamPref: '무관' }
      };
    } else {
      p.common.recommendPass = true;
      p.subjects = HubStore.createDefaultCurriProfile(p.common.name, '고2', '이과').subjects;
    }
    p.overrides = {};
    HubStore.save();
    recompute();
    render();
    HubUI.toast('선택한 시연 프리셋이 6개 전 영역에 적용되었습니다.');
  }

  function applyStyleAll() {
    const p = getProfile();
    const src = p.subjects[state.activeInputSubject];
    getSubjects().forEach(s => {
      p.subjects[s].approach = src.approach;
      p.subjects[s].pacing = src.pacing;
      p.subjects[s].vibe = src.vibe;
      p.subjects[s].time = src.time;
      p.subjects[s].dropout = src.dropout;
    });
    HubStore.save();
    recompute();
    renderInputTab();
    HubUI.toast(`${state.activeInputSubject}의 스타일·가용시간을 전 과목에 일괄 적용했습니다.`);
  }

  function setInputSubject(sub) {
    state.activeInputSubject = sub;
    renderInputTab();
  }

  function updateSubjField(field, value) {
    const p = getProfile();
    p.subjects[state.activeInputSubject][field] = value;
    HubStore.save();
    recompute();
    renderInputTab();
  }

  function toggleWeakness(w, checked) {
    const p = getProfile();
    const diag = p.subjects[state.activeInputSubject];
    if (checked) {
      if (!diag.weaknesses.includes(w)) diag.weaknesses.push(w);
    } else {
      diag.weaknesses = diag.weaknesses.filter(x => x !== w);
    }
    HubStore.save();
    recompute();
    renderInputTab();
  }

  function lookupLegacy(q) {
    const box = document.getElementById('curri-legacy-out');
    if (!box) return;
    const kw = q.trim();
    if (!kw) {
      box.innerHTML = '기존 유명 강사 이름을 입력하면 2028 변동 사유와 대체 강사를 즉시 확인합니다.';
      return;
    }
    const hits = getBlocked().filter(b => b.name.includes(kw) || b.subject.includes(kw) || b.platform.includes(kw));
    if (!hits.length) {
      const act = getDB().find(i => i.name.includes(kw));
      box.innerHTML = act
        ? `<div class="p-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold">✓ ${HubUI.escapeHtml(act.name)} (${act.platform}·${act.subject}) — 2028 활성(${act.status})</div>`
        : `<div class="p-2 rounded-xl bg-slate-50 text-slate-400">"${HubUI.escapeHtml(kw)}" 검색 결과 없음</div>`;
      return;
    }
    box.innerHTML = hits.map(m => `
      <div class="p-2 rounded-xl bg-rose-50 border border-rose-200 space-y-0.5 mt-1">
        <div class="font-extrabold text-rose-700">⛔ ${HubUI.escapeHtml(m.name)} (${m.platform}·${m.subject}) — 2028 차단</div>
        <div class="text-slate-700">${HubUI.escapeHtml(m.reason)}</div>
        <div class="font-bold text-indigo-700">→ 대체: ${HubUI.escapeHtml(m.alternative)}</div>
      </div>
    `).join('');
  }

  function renderInputTab() {
    const p = getProfile();
    const stu = HubStore.getActiveStudent();
    const descEl = document.getElementById('curri-mode-desc');
    if (descEl) {
      descEl.textContent = stu
        ? `[${stu.name}] 정식 학생 프로필에 자동 저장 중`
        : '✨ 임시 상담 모드 (명부에 남지 않고 설문만 진행)';
    }

    document.getElementById('curri-c-name').value = p.common.name || '';
    document.getElementById('curri-c-grade').value = p.common.gradeLabel || '예비고3 (고2→3)';
    document.getElementById('curri-c-track').value = p.common.track || '무전공·통합 탐색';
    document.getElementById('curri-c-period').value = p.common.period || '겨울방학 시작 (12~2월)';
    document.getElementById('curri-c-consultant').value = p.common.consultant || '입시·학습 컨설팅 센터';
    document.getElementById('curri-c-recpass').checked = Boolean(p.common.recommendPass);

    document.getElementById('curri-pass-grid').innerHTML = getPlatforms().map(pl => {
      const dis = p.common.recommendPass;
      const chk = dis || p.common.platforms.includes(pl);
      return `
        <label class="flex items-center justify-between px-2.5 py-1.5 rounded-xl border text-xs font-bold ${dis ? 'opacity-50 bg-slate-100 border-slate-200' : (chk ? 'bg-indigo-50 border-indigo-400 text-indigo-800 cursor-pointer' : 'bg-slate-50 border-slate-200 text-slate-600 cursor-pointer')}">
          <span>${pl}</span>
          <input type="checkbox" ${chk ? 'checked' : ''} ${dis ? 'disabled' : ''} onchange="CurriMod.togglePlatform('${pl}', this.checked)" class="accent-indigo-600" />
        </label>
      `;
    }).join('');

    // 6과목 탭
    const ev = state.cachedEval;
    const diagEv = p.diagEvidence || { grades: {}, weaknesses: {} };
    document.getElementById('curri-in-subj-tabs').innerHTML = getSubjects().map(sub => {
      const act = state.activeInputSubject === sub;
      const d = p.subjects[sub];
      const topName = ev?.bySubject[sub]?.confirmed?.name || '미배정';
      const evCnt = Object.keys((diagEv.weaknesses && diagEv.weaknesses[sub]) || {}).length;
      return `
        <button type="button" onclick="CurriMod.setInputSubject('${sub}')"
          class="text-left p-2.5 rounded-xl border transition ${act ? 'bg-slate-900 border-slate-900 text-white shadow-sm' : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-slate-100'}">
          <div class="flex items-center justify-between text-xs font-extrabold">
            <span>${sub}${evCnt > 0 ? ' 📌' : ''}</span>
            <span class="text-[10px] px-1.5 py-0.5 rounded ${act ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'}">${d.grade >= 5 ? '5↓' : d.grade}→${d.goal}</span>
          </div>
          <div class="text-[10px] mt-1 truncate ${act ? 'text-indigo-200' : 'text-slate-500'}">${HubUI.escapeHtml(topName)}</div>
        </button>
      `;
    }).join('');

    // 활성 과목 폼
    const sub = state.activeInputSubject;
    const diag = p.subjects[sub];
    const res = ev.bySubject[sub];
    const wOpts = getWeaknessMap()[sub] || [];
    const showTeam = sub === '통합사회' || sub === '통합과학';
    const subGradeEv = (diagEv.grades && diagEv.grades[sub]) ? diagEv.grades[sub] : '';
    const subWeakEvMap = (diagEv.weaknesses && diagEv.weaknesses[sub]) ? diagEv.weaknesses[sub] : {};
    const hasAnySubEv = Boolean(subGradeEv || Object.keys(subWeakEvMap).length);

    document.getElementById('curri-in-form-body').innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
        <div>
          <span class="px-2 py-0.5 rounded bg-indigo-600 text-white text-[11px] font-extrabold">${sub}</span>
          <span class="ml-1.5 text-xs font-bold text-slate-400">DB ${getDB().filter(i => i.subject === sub).length}개 라인업</span>
        </div>
        <div class="text-xs font-extrabold px-3 py-1 rounded-xl bg-indigo-50 text-indigo-700 border border-indigo-200">
          실시간 1순위: ${res.top1 ? `${HubUI.escapeHtml(res.top1.name)} (${res.top1.scores.total}점)` : '조건 불일치'}
        </div>
      </div>

      ${hasAnySubEv ? `
        <div class="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 text-[11px] text-emerald-900 flex flex-wrap items-center justify-between gap-2">
          <div>
            <span class="font-extrabold">📌 정밀진단·성적 객관 근거 연동됨</span>
            <span class="text-emerald-700 ml-1">아래 자동 제안 항목은 상담 중 학생 성향에 맞게 자유롭게 체크·해제할 수 있습니다.</span>
          </div>
          ${diagEv.syncedAt ? `<span class="text-[10px] font-bold text-emerald-700">연동일 ${diagEv.syncedAt}</span>` : ''}
        </div>
      ` : ''}

      <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
        <div>
          <label class="block font-bold text-slate-600 mb-1">현재 실력 구간 (5구간 환산)</label>
          <select onchange="CurriMod.updateSubjField('grade', Number(this.value))" class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-bold">
            ${[1, 2, 3, 4, 5].map(g => `<option value="${g}" ${diag.grade === g ? 'selected' : ''}>${g === 5 ? '5구간 (기초·노베)' : g + '구간 (추정 ' + g + '등급)'}</option>`).join('')}
          </select>
          ${subGradeEv ? `<div class="mt-1 text-[10px] font-bold text-emerald-700">📌 ${HubUI.escapeHtml(subGradeEv)}</div>` : ''}
        </div>
        <div>
          <label class="block font-bold text-slate-600 mb-1">목표 구간</label>
          <select onchange="CurriMod.updateSubjField('goal', Number(this.value))" class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-bold">
            ${[1, 2, 3].map(g => `<option value="${g}" ${diag.goal === g ? 'selected' : ''}>${g}구간 목표</option>`).join('')}
          </select>
        </div>
        <div>
          <span class="block font-bold text-slate-600 mb-1">주간 투자 가능 시간</span>
          <div class="grid grid-cols-3 gap-1">
            ${['여유', '보통', '부족'].map(t => `
              <button type="button" onclick="CurriMod.updateSubjField('time', '${t}')"
                class="py-2 rounded-xl border text-[11px] font-bold ${diag.time === t ? 'bg-indigo-50 border-indigo-500 text-indigo-700' : 'bg-slate-50 border-slate-200 text-slate-600'}">${t}</button>
            `).join('')}
          </div>
        </div>
      </div>

      <div class="space-y-2 text-xs">
        <div class="font-extrabold text-slate-800">세부 취약 유형 및 학습 니즈 (다중 선택 · 📌 진단 근거 자동 표시)</div>
        <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
          ${wOpts.map(w => {
            const chk = diag.weaknesses.includes(w);
            const evReason = subWeakEvMap[w] || '';
            return `
              <label class="flex items-start gap-2 px-3 py-2 rounded-xl border font-bold cursor-pointer ${chk ? 'bg-indigo-50 border-indigo-400 text-indigo-800' : 'bg-slate-50 border-slate-200 text-slate-600'}">
                <input type="checkbox" ${chk ? 'checked' : ''} onchange="CurriMod.toggleWeakness('${w}', this.checked)" class="accent-indigo-600 mt-0.5 shrink-0" />
                <div class="min-w-0">
                  <div class="leading-tight">${w}</div>
                  ${evReason ? `<div class="text-[10px] font-bold text-rose-600 mt-0.5 leading-snug">📌 ${HubUI.escapeHtml(evReason)}</div>` : ''}
                </div>
              </label>
            `;
          }).join('')}
        </div>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100 text-xs">
        <div>
          <label class="block font-bold text-slate-600 mb-1">선호 전개 방식</label>
          <select onchange="CurriMod.updateSubjField('approach', this.value)" class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-bold">
            ${['무관', '원리정석형', '균형형', '실전스킬형'].map(v => `<option value="${v}" ${diag.approach === v ? 'selected' : ''}>${v}</option>`).join('')}
          </select>
        </div>
        <div>
          <label class="block font-bold text-slate-600 mb-1">선호 설명 호흡</label>
          <select onchange="CurriMod.updateSubjField('pacing', this.value)" class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-bold">
            ${['무관', '꼼꼼상세형', '보통', '컴팩트압축형'].map(v => `<option value="${v}" ${diag.pacing === v ? 'selected' : ''}>${v}</option>`).join('')}
          </select>
        </div>
        <div>
          <label class="block font-bold text-slate-600 mb-1">선호 강의 분위기</label>
          <select onchange="CurriMod.updateSubjField('vibe', this.value)" class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-bold">
            ${['무관', '차분학구형', '에너지몰입형', '직설동기부여형'].map(v => `<option value="${v}" ${diag.vibe === v ? 'selected' : ''}>${v}</option>`).join('')}
          </select>
        </div>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-100 text-xs">
        <label class="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 font-bold cursor-pointer">
          <span>인강 완강 이탈 잦음 (컴팩트·듀얼 우선)</span>
          <input type="checkbox" ${diag.dropout ? 'checked' : ''} onchange="CurriMod.updateSubjField('dropout', this.checked)" class="accent-indigo-600" />
        </label>
        <label class="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 font-semibold cursor-pointer">
          <span>2028 '확인필요' 대기 강사 포함</span>
          <input type="checkbox" ${diag.includePending ? 'checked' : ''} onchange="CurriMod.updateSubjField('includePending', this.checked)" class="accent-indigo-600" />
        </label>
        ${showTeam ? `
          <div class="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-indigo-50/70 border border-indigo-200">
            <span class="font-extrabold text-indigo-800">${sub} 협업 팀티칭 선호도</span>
            <select onchange="CurriMod.updateSubjField('teamPref', this.value)" class="px-3 py-1 rounded-lg border border-slate-200 bg-white font-bold">
              <option value="무관" ${diag.teamPref === '무관' ? 'selected' : ''}>무관</option>
              <option value="팀티칭선호" ${diag.teamPref === '팀티칭선호' ? 'selected' : ''}>전공 협업 팀 선호 (+14점)</option>
              <option value="단독선호" ${diag.teamPref === '단독선호' ? 'selected' : ''}>단일 강사 선호 (팀 -15점)</option>
            </select>
          </div>
        ` : ''}
      </div>
    `;
  }

  // ==========================================================================
  // 7. [SUB TAB 2] 6과목 처방 대시보드 & OT 비교
  // ==========================================================================
  function setDashSubject(sub) {
    state.activeDashSubject = sub;
    renderDashboard();
  }

  function confirmPick(sub, instId) {
    const p = getProfile();
    p.overrides = p.overrides || {};
    p.overrides[sub] = instId;
    HubStore.save();
    recompute();
    renderDashboard();
    HubUI.toast(`[${sub}] 최종 처방 강사가 확정되었습니다.`);
  }

  function resetOverride(sub) {
    const p = getProfile();
    if (p.overrides) delete p.overrides[sub];
    HubStore.save();
    recompute();
    renderDashboard();
    HubUI.toast(`[${sub}] 수동 확정을 해제하고 1순위로 복귀했습니다.`);
  }

  function renderDashCard(item, rankTitle, slotKey, confirmedId, subName) {
    if (!item) {
      return `<div class="hub-card p-5 flex items-center justify-center text-xs text-slate-400 border-dashed">[${rankTitle}] 조건에 맞는 강사 없음</div>`;
    }
    const isCf = confirmedId === item.id;
    const s = item.scores;
    const pillCls = slotKey === 'top1' ? 'bg-slate-900 text-white' : (slotKey === 'alt' ? 'bg-indigo-600 text-white' : 'bg-emerald-600 text-white');

    return `
      <article class="hub-card flex flex-col justify-between overflow-hidden ${isCf ? 'ring-2 ring-indigo-600' : ''}">
        <div class="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 ${isCf ? 'bg-indigo-50/70' : 'bg-slate-50'}">
          <div class="flex flex-wrap items-center gap-1">
            <span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold ${pillCls}">${rankTitle}</span>
            <span class="px-1.5 py-0.5 rounded text-[10px] font-bold border ${platformBadge(item.platform)}">${item.platform}</span>
            <span class="px-1.5 py-0.5 rounded text-[10px] font-bold border ${statusBadge(item.status)}">${item.status}</span>
          </div>
          <span class="text-base font-black text-indigo-700 tabular-nums">${s.total.toFixed(1)}<span class="text-[10px] text-slate-400">/100</span></span>
        </div>

        <div class="p-4 space-y-3 flex-1 flex flex-col justify-between text-xs">
          <div class="space-y-2.5">
            <div class="flex items-start justify-between gap-2">
              <div>
                <h3 class="text-base font-black text-slate-900">${HubUI.escapeHtml(item.name)}</h3>
                <div class="text-[11px] text-slate-500 font-semibold">${item.approach} · ${item.pacing} · ${item.vibe} · 볼륨:${item.volume}</div>
              </div>
              <button type="button" onclick="CurriMod.openDetailModal('${item.id}')" class="text-[11px] font-bold text-indigo-600 hover:underline shrink-0">DB 상세</button>
            </div>
            <p class="text-slate-600 leading-relaxed break-safe">${HubUI.escapeHtml(item.reason)}</p>
            <div class="grid grid-cols-4 gap-1.5 p-2 rounded-xl bg-slate-50 border border-slate-200 text-[10px] font-bold tabular-nums text-center">
              <div><div class="text-slate-400">등급</div><div>${s.grade}</div></div>
              <div><div class="text-slate-400">취약</div><div>${s.weakness}</div></div>
              <div><div class="text-slate-400">성향</div><div>${s.style}</div></div>
              <div><div class="text-slate-400">소화</div><div>${s.volume}</div></div>
            </div>
            <div class="p-2.5 rounded-xl bg-indigo-50/70 border border-indigo-100">
              <div class="text-[10px] font-extrabold text-indigo-600">겨울방학 추천 시작 강좌</div>
              <div class="font-extrabold text-slate-900 mt-0.5 break-safe">${HubUI.escapeHtml(item.recommendedCourse)}</div>
            </div>
            <div class="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-[11px] text-slate-700 break-safe">
              <strong class="text-rose-700">주의:</strong> ${HubUI.escapeHtml(item.caution)}
            </div>
          </div>

          <button type="button" onclick="CurriMod.confirmPick('${subName}', '${item.id}')"
            class="w-full py-2 rounded-xl text-xs font-extrabold transition ${isCf ? 'bg-indigo-600 text-white' : 'bg-slate-100 hover:bg-slate-200 text-slate-800'}">
            ${isCf ? '✓ 최종 A4 처방 강사로 확정됨' : '이 강사로 최종 처방 변경'}
          </button>
        </div>
      </article>
    `;
  }

  function renderDashboard() {
    const ev = state.cachedEval;
    const p = getProfile();
    const sub = state.activeDashSubject;
    const res = ev.bySubject[sub];

    // 6과목 개요
    document.getElementById('curri-dash-overview').innerHTML = getSubjects().map(s => {
      const r = ev.bySubject[s];
      const act = s === sub;
      return `
        <button type="button" onclick="CurriMod.setDashSubject('${s}')"
          class="text-left p-3 rounded-xl border transition ${act ? 'bg-indigo-50 border-indigo-500 shadow-sm' : 'bg-slate-50 border-slate-200 hover:bg-slate-100'}">
          <div class="flex items-center justify-between text-xs font-extrabold">
            <span class="text-slate-900">${s}</span>
            <span class="tabular-nums ${act ? 'text-indigo-700' : 'text-slate-400'}">${r.confirmed ? r.confirmed.scores.total + '점' : '-'}</span>
          </div>
          <div class="mt-1 flex items-center gap-1.5">
            <strong class="text-sm text-slate-900 truncate">${r.confirmed ? HubUI.escapeHtml(r.confirmed.name) : '미배정'}</strong>
            ${r.confirmed ? `<span class="px-1.5 py-0.5 rounded text-[9px] font-bold border ${platformBadge(r.confirmed.platform)} shrink-0">${r.confirmed.platform}</span>` : ''}
          </div>
          <div class="text-[10px] text-slate-500 mt-0.5 truncate">${r.confirmed ? HubUI.escapeHtml(r.confirmed.recommendedCourse) : '-'}</div>
        </button>
      `;
    }).join('');

    // 최적 패스 비교
    const best = ev.paidSummary[0];
    document.getElementById('curri-dash-pass').innerHTML = `
      <div>
        <div class="flex items-center justify-between mb-1.5">
          <h3 class="text-sm font-black text-slate-900">전 과목 최적 패스 분석</h3>
          <span class="px-2 py-0.5 rounded-full bg-slate-900 text-white text-[10px] font-extrabold">6과목 합산</span>
        </div>
        <p class="text-[11px] text-slate-600">현재 기준 <strong class="text-indigo-700">${best.platform} + EBSi(무료)</strong> 조합이 평균 <b>${best.avgScore}점</b>으로 최적입니다.</p>
      </div>
      <div class="space-y-1.5 text-xs">
        ${ev.paidSummary.map((x, idx) => `
          <div class="p-2.5 rounded-xl border ${idx === 0 ? 'bg-indigo-50 border-indigo-300' : 'bg-slate-50 border-slate-200'}">
            <div class="flex justify-between font-extrabold">
              <span>${idx === 0 ? '★ ' : ''}${x.platform} <span class="text-[10px] text-slate-400">(${x.priceInfo.price}만)</span></span>
              <span class="tabular-nums text-indigo-700">${x.avgScore}점</span>
            </div>
            <div class="text-[10px] text-slate-500 truncate mt-0.5">${HubUI.escapeHtml(x.picks.join(' · '))}</div>
          </div>
        `).join('')}
      </div>
    `;

    // 가드레일·크로스팁·번들 알림
    let alertsHtml = `
      <div class="flex flex-wrap items-center justify-between gap-2 px-1">
        <h3 class="text-base font-black text-slate-900">${sub} 정밀 처방 결과 <span class="text-xs font-semibold text-slate-500 ml-1">(${res.prof.grade >= 5 ? '5등급↓' : res.prof.grade + '등급'} → 목표 ${res.prof.goal}등급)</span></h3>
        ${(p.overrides && p.overrides[sub]) ? `<button type="button" onclick="CurriMod.resetOverride('${sub}')" class="text-xs font-bold text-rose-600 hover:underline">수동 확정 해제</button>` : ''}
      </div>
    `;
    res.guardrails.forEach(g => {
      alertsHtml += `<div class="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-900"><span class="px-1.5 py-0.5 rounded bg-amber-600 text-white text-[10px] font-extrabold mr-1.5">GUARDRAIL</span>${HubUI.escapeHtml(g)}</div>`;
    });
    res.crossAlerts.forEach(c => {
      alertsHtml += `<div class="p-3 rounded-xl bg-indigo-50 border border-indigo-200 text-xs font-semibold text-indigo-900"><span class="px-1.5 py-0.5 rounded bg-indigo-600 text-white text-[10px] font-extrabold mr-1.5">CROSS TIP</span>${HubUI.escapeHtml(c)}</div>`;
    });
    if (res.bundles.length) {
      alertsHtml += `<div class="p-3 rounded-xl bg-cyan-50 border border-cyan-200 text-xs space-y-1.5">
        <div class="font-extrabold text-cyan-900"><span class="px-1.5 py-0.5 rounded bg-cyan-700 text-white text-[10px] mr-1.5">BUNDLE</span>자동 결합 취약 보완 강좌</div>
        <div class="flex flex-wrap gap-2">${res.bundles.map(b => `<button type="button" onclick="CurriMod.openDetailModal('${b.id}')" class="px-2.5 py-1 rounded-lg bg-white border border-cyan-200 font-bold text-slate-800 hover:border-cyan-500">${HubUI.escapeHtml(b.name)} (${b.platform}·${b.role})</button>`).join('')}</div>
      </div>`;
    }
    document.getElementById('curri-dash-alerts').innerHTML = alertsHtml;

    // 3컬럼 카드
    const cfId = res.confirmed ? res.confirmed.id : null;
    document.getElementById('curri-dash-cards').innerHTML =
      renderDashCard(res.top1, '1순위 · 최적 처방', 'top1', cfId, sub) +
      renderDashCard(res.top2Alt, '2순위 · OT 스타일 대안', 'alt', cfId, sub) +
      renderDashCard(res.ebsiBest, 'EBSi · 무료 병행안', 'ebsi', cfId, sub);

    // OT 비교표
    const t1 = res.top1, t2 = res.top2Alt;
    document.getElementById('curri-dash-ot').innerHTML = `
      <div class="px-4 py-3 bg-slate-50 border-b border-slate-200">
        <h3 class="text-sm font-black text-slate-900">OT 비교 시청 가이드 (1순위 vs 2순위)</h3>
      </div>
      ${t1 && t2 ? `
        <table class="w-full text-left border-collapse text-xs">
          <thead><tr class="bg-slate-50/70 border-b border-slate-200"><th class="py-2 px-3 w-20 text-slate-500">항목</th><th class="py-2 px-3 font-extrabold text-indigo-700">1순위: ${HubUI.escapeHtml(t1.name)}</th><th class="py-2 px-3 font-extrabold text-slate-700">2순위: ${HubUI.escapeHtml(t2.name)}</th></tr></thead>
          <tbody class="divide-y divide-slate-100">
            <tr><td class="py-2 px-3 font-bold text-slate-500">전개/호흡</td><td class="py-2 px-3 font-semibold">${t1.approach} · ${t1.pacing}</td><td class="py-2 px-3 font-semibold">${t2.approach} · ${t2.pacing}</td></tr>
            <tr><td class="py-2 px-3 font-bold text-slate-500">분위기/볼륨</td><td class="py-2 px-3">${t1.vibe} · ${t1.volume}</td><td class="py-2 px-3">${t2.vibe} · ${t2.volume}</td></tr>
            <tr><td class="py-2 px-3 font-bold text-slate-500">시작 강좌</td><td class="py-2 px-3 font-bold">${HubUI.escapeHtml(t1.recommendedCourse)}</td><td class="py-2 px-3 font-bold">${HubUI.escapeHtml(t2.recommendedCourse)}</td></tr>
            <tr><td class="py-2 px-3 font-bold text-slate-500">주의점</td><td class="py-2 px-3 text-[11px] text-slate-600">${HubUI.escapeHtml(t1.caution)}</td><td class="py-2 px-3 text-[11px] text-slate-600">${HubUI.escapeHtml(t2.caution)}</td></tr>
          </tbody>
        </table>
      ` : `<div class="p-6 text-center text-xs text-slate-400">비교할 2순위 강사가 없습니다.</div>`}
    `;

    // 4분기 로드맵
    const cf = res.confirmed;
    const periods = ['Q1 · 겨울방학 (12~2월)', 'Q2 · 1학기 (3~6월)', 'Q3 · 여름방학 (7~8월 · 8평 대비)', 'Q4 · 파이널 (9~11월)'];
    document.getElementById('curri-dash-roadmap').innerHTML = cf ? `
      <div class="flex items-center justify-between border-b border-slate-100 pb-2.5">
        <h3 class="text-sm font-black text-slate-900">연간 4단계 로드맵 (${HubUI.escapeHtml(cf.name)} · ${cf.platform})</h3>
        <span class="px-2 py-0.5 rounded text-[10px] font-bold border ${statusBadge(cf.status)}">2028 ${cf.status}</span>
      </div>
      <div class="space-y-2 text-xs">
        ${cf.roadmap.map((txt, i) => `
          <div class="flex items-start gap-2.5 p-2.5 rounded-xl bg-slate-50 border border-slate-100">
            <span class="w-5 h-5 rounded-full text-[10px] font-extrabold text-white flex items-center justify-center shrink-0 mt-0.5 ${i === 2 ? 'bg-amber-600' : 'bg-indigo-600'}">${i + 1}</span>
            <div><div class="text-[10px] font-extrabold text-indigo-700">${periods[i]}</div><div class="font-bold text-slate-800 mt-0.5">${HubUI.escapeHtml(txt)}</div></div>
          </div>
        `).join('')}
      </div>
    ` : `<div class="text-xs text-slate-400">확정된 강사가 없습니다.</div>`;

    // 전체 순위표
    document.getElementById('curri-sb-title').textContent = `${sub} 전체 후보군 정밀 순위표`;
    document.getElementById('curri-sb-cnt').textContent = `${res.ranked.length}명`;
    document.getElementById('curri-sb-tbody').innerHTML = res.ranked.map((it, idx) => {
      const s = it.scores;
      const isSel = cfId === it.id;
      return `
        <tr class="${isSel ? 'bg-indigo-50/70' : 'hover:bg-slate-50'}">
          <td class="py-2 px-3 text-center font-extrabold ${idx < 3 ? 'text-indigo-600' : 'text-slate-400'}">${idx + 1}</td>
          <td class="py-2 px-3"><button type="button" onclick="CurriMod.openDetailModal('${it.id}')" class="font-extrabold text-slate-900 hover:underline">${HubUI.escapeHtml(it.name)}</button> <span class="text-[10px] text-slate-500">(${it.platform})</span></td>
          <td class="py-2 px-3 text-[11px] text-slate-600">${it.approach} · ${it.pacing} · ${it.volume}</td>
          <td class="py-2 px-2 text-right tabular-nums">${s.grade.toFixed(1)}</td>
          <td class="py-2 px-2 text-right tabular-nums">${s.weakness.toFixed(1)}</td>
          <td class="py-2 px-2 text-right tabular-nums">${s.style.toFixed(1)}</td>
          <td class="py-2 px-2 text-right tabular-nums">${s.volume.toFixed(1)}</td>
          <td class="py-2 px-2 text-right tabular-nums font-bold ${s.adjustment < 0 ? 'text-rose-600' : (s.adjustment > 0 ? 'text-emerald-600' : 'text-slate-400')}">${s.adjustment > 0 ? '+' : ''}${s.adjustment.toFixed(1)}</td>
          <td class="py-2 px-3 text-right tabular-nums font-black text-slate-900">${s.total.toFixed(1)}</td>
          <td class="py-2 px-3 text-right">
            <button type="button" onclick="CurriMod.confirmPick('${sub}','${it.id}')" class="px-2 py-1 rounded-lg text-[11px] font-bold ${isSel ? 'bg-indigo-600 text-white' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'}">${isSel ? '✓ 확정' : '선택'}</button>
          </td>
        </tr>
      `;
    }).join('');
  }

  // ==========================================================================
  // 8. [SUB TAB 3] A4 2페이지 처방전 & 인쇄
  // ==========================================================================
  function updateMemo(val) {
    getProfile().memo = val;
    HubStore.save();
    renderReportTab();
  }

  function setPrintOpt(key, val) {
    if (key === 'p2') state.printPage2 = Boolean(val);
    if (key === 'caut') state.printCaution = Boolean(val);
    renderReportTab();
  }

  function renderReportTab() {
    const p = getProfile();
    const ev = state.cachedEval;
    const c = p.common;
    const best = ev.paidSummary[0];
    const today = new Date().toISOString().slice(0, 10);

    const memoEl = document.getElementById('curri-rpt-memo');
    if (memoEl && memoEl.value !== (p.memo || '')) memoEl.value = p.memo || '';

    const periodsShort = ['겨울(12~2)', '1학기(3~6)', '여름(7~8·8평)', '파이널(9~11)'];
    const p1 = `
      <div class="h-2 bg-gradient-to-r from-indigo-900 via-blue-600 to-emerald-600"></div>
      <div class="p-6 sm:p-7 space-y-5 text-slate-900">
        <div class="flex flex-wrap items-start justify-between gap-3 border-b-2 border-slate-900 pb-3.5">
          <div>
            <div class="inline-block px-2 py-0.5 rounded bg-blue-50 text-indigo-900 text-[10px] font-extrabold mb-1">2028학년도 대입 수능 맞춤형 인강 커리큘럼 처방전</div>
            <h2 class="text-2xl font-black text-slate-900 tracking-tight">CURRI:FIT 2028</h2>
            <p class="text-[11px] text-slate-500">6개 전 영역 166강사 정밀 진단 · 8월 모평 조기시행 반영</p>
          </div>
          <div class="text-right text-[11px] text-slate-600 space-y-0.5">
            <div class="inline-block px-2.5 py-1 rounded-lg bg-slate-900 text-white font-extrabold text-xs mb-1">${HubUI.escapeHtml(c.consultant || '입시·학습 컨설팅 센터')}</div>
            <div>발행일: <b>${today}</b></div>
          </div>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
          <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-200"><span class="block text-[10px] text-slate-400 font-bold">학생 / 구분</span><b>${HubUI.escapeHtml(c.name || '미입력')} · ${HubUI.escapeHtml(c.gradeLabel)}</b></div>
          <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-200"><span class="block text-[10px] text-slate-400 font-bold">진로 / 시점</span><b>${HubUI.escapeHtml(c.track)}</b><div class="text-[10px] text-slate-500">${HubUI.escapeHtml(c.period)}</div></div>
          <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-200"><span class="block text-[10px] text-slate-400 font-bold">패스 조건</span><b>${c.recommendPass ? '전 사 비교' : HubUI.escapeHtml(c.platforms.join(', '))}</b></div>
          <div class="p-2.5 rounded-xl bg-blue-50 border border-blue-200"><span class="block text-[10px] text-blue-700 font-bold">6과목 최적 패스</span><b class="text-indigo-900">${best.platform} + EBSi</b><div class="text-[10px] text-blue-700">평균 ${best.avgScore}점 (${best.priceInfo.price}만 원)</div></div>
        </div>

        <div>
          <h3 class="text-sm font-black text-slate-900 mb-2">1. 2028 수능 6개 영역 최종 처방 요약표</h3>
          <table class="w-full text-left border-collapse text-[11px] border border-slate-300">
            <thead>
              <tr class="bg-slate-100 text-slate-700 font-extrabold border-b border-slate-300">
                <th class="py-2 px-2.5 w-20">영역(등급)</th>
                <th class="py-2 px-2.5 w-36">최종 처방 강사</th>
                <th class="py-2 px-2.5">겨울방학 추천 시작 강좌</th>
                <th class="py-2 px-2.5 w-32">OT 대안 / EBSi</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-200">
              ${getSubjects().map(s => {
                const r = ev.bySubject[s], cf = r.confirmed;
                const bNote = r.bundles.length ? `<div class="text-[10px] text-cyan-700 font-bold mt-0.5">+ 번들: ${r.bundles.map(b => HubUI.escapeHtml(b.name)).join(', ')}</div>` : '';
                return `
                  <tr>
                    <td class="py-2 px-2.5 font-extrabold">${s}<div class="text-[10px] text-slate-500">${r.prof.grade >= 5 ? '5↓' : r.prof.grade}→${r.prof.goal}등급</div></td>
                    <td class="py-2 px-2.5">${cf ? `<div class="font-extrabold text-indigo-900">${HubUI.escapeHtml(cf.name)} <span class="text-[10px] text-slate-500">(${cf.platform})</span></div><div class="text-[10px] text-slate-500">${cf.approach} · ${cf.scores.total}점</div>` : '-'}</td>
                    <td class="py-2 px-2.5 font-semibold break-safe">${cf ? HubUI.escapeHtml(cf.recommendedCourse) : '-'}${bNote}</td>
                    <td class="py-2 px-2.5 text-[10px] text-slate-600"><div>대안: <b>${r.top2Alt ? HubUI.escapeHtml(r.top2Alt.name) : '-'}</b></div><div>EBSi: <b>${r.ebsiBest ? HubUI.escapeHtml(r.ebsiBest.name) : '-'}</b></div></td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>

        <div class="p-4 rounded-xl bg-slate-50 border border-slate-300 print-block">
          <h3 class="text-xs font-extrabold text-slate-900 mb-1">2. 컨설턴트 총평 및 겨울방학 학습 관리 지침</h3>
          <p class="text-xs text-slate-700 leading-relaxed whitespace-pre-line break-safe">${HubUI.escapeHtml(p.memo || '')}</p>
        </div>
      </div>
    `;

    const p2 = state.printPage2 ? `
      <div class="print-page-break border-t-4 border-dashed border-slate-200 p-6 sm:p-7 space-y-4 text-slate-900">
        <div class="flex items-center justify-between border-b-2 border-slate-900 pb-2.5">
          <div>
            <div class="text-[10px] font-extrabold text-indigo-700">CURRI:FIT 2028 · PAGE 2</div>
            <h3 class="text-lg font-black text-slate-900">과목별 4단계 연간 로드맵 &amp; 상담 주의점 상세</h3>
          </div>
          <div class="text-right text-[11px] text-slate-500">학생: <b>${HubUI.escapeHtml(c.name || '')}</b></div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          ${getSubjects().map(s => {
            const cf = ev.bySubject[s].confirmed;
            if (!cf) return '';
            return `
              <div class="print-block p-3 rounded-xl border border-slate-300 bg-white space-y-1.5 text-[11px]">
                <div class="flex justify-between border-b border-slate-200 pb-1 font-extrabold text-indigo-900">
                  <span>${s} · ${HubUI.escapeHtml(cf.name)} (${cf.platform})</span>
                  <span class="text-[10px] text-slate-500">2028 ${cf.status}</span>
                </div>
                <div class="space-y-1">
                  ${cf.roadmap.map((rm, idx) => `<div class="flex gap-1.5 text-[10px]"><span class="font-extrabold text-blue-800 shrink-0 w-16">${periodsShort[idx]}</span><span class="text-slate-800 break-safe">${HubUI.escapeHtml(rm)}</span></div>`).join('')}
                </div>
                ${state.printCaution ? `<div class="pt-1 border-t border-slate-100 text-[10px] text-rose-700 break-safe"><b>주의:</b> ${HubUI.escapeHtml(cf.caution)}</div>` : ''}
              </div>
            `;
          }).join('')}
        </div>
      </div>
    ` : '';

    document.getElementById('curri-a4-wrapper').innerHTML = p1 + p2;
  }

  function copySummaryText() {
    const p = getProfile(), ev = state.cachedEval, best = ev.paidSummary[0];
    const lines = [
      `[CURRI:FIT 2028 · 2028 수능 맞춤형 인강 처방 요약]`,
      `- 상담: ${p.common.consultant} | 학생: ${p.common.name} (${p.common.gradeLabel})`,
      `- 6과목 최적 추천 패스: ${best.platform} + EBSi 무료 (평균 ${best.avgScore}점)`,
      ''
    ];
    getSubjects().forEach(s => {
      const r = ev.bySubject[s], cf = r.confirmed;
      lines.push(`[${s}] ${cf ? `${cf.name}(${cf.platform}, ${cf.scores.total}점)` : '미배정'} → 시작: ${cf ? cf.recommendedCourse : '-'} | OT대안: ${r.top2Alt ? r.top2Alt.name : '-'} / EBSi: ${r.ebsiBest ? r.ebsiBest.name : '-'}`);
    });
    if (p.memo) lines.push('', '[컨설턴트 총평]', p.memo);
    HubUI.copyText(lines.join('\n'), '6과목 인강 처방 요약 텍스트가 복사되었습니다.');
  }

  function printReport() {
    if (state.subTab !== 'report') switchSubTab('report');
    setTimeout(() => HubPrint.printWorkspace('curri', 'portrait'), 100);
  }

  // ==========================================================================
  // 9. 강사 상세 모달 & QA 모달
  // ==========================================================================
  function openDetailModal(instId) {
    const inst = getDB().find(i => i.id === instId);
    if (!inst) return;
    document.getElementById('curri-dm-badges').innerHTML = `
      <span class="px-2 py-0.5 rounded text-[11px] font-bold border ${platformBadge(inst.platform)}">${inst.platform}</span>
      <span class="px-2 py-0.5 rounded text-[11px] font-bold bg-slate-100 text-slate-700">${inst.subject}</span>
      <span class="px-2 py-0.5 rounded text-[11px] font-bold border ${statusBadge(inst.status)}">2028 ${inst.status}</span>
    `;
    document.getElementById('curri-dm-title').textContent = `${inst.name} — 2028 커리큘럼 DB 상세`;
    const periods = ['겨울방학 (12~2월)', '1학기 (3~6월)', '여름방학 (7~8월 · 8평 대비)', '파이널 (9~11월)'];
    document.getElementById('curri-dm-body').innerHTML = `
      <div class="p-3 rounded-xl bg-slate-50 border border-slate-200 leading-relaxed">${HubUI.escapeHtml(inst.summary)}</div>
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-200"><div class="text-[10px] text-slate-400">전개</div><b>${inst.approach}</b></div>
        <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-200"><div class="text-[10px] text-slate-400">호흡</div><b>${inst.pacing}</b></div>
        <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-200"><div class="text-[10px] text-slate-400">분위기</div><b>${inst.vibe}</b></div>
        <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-200"><div class="text-[10px] text-slate-400">볼륨·등급</div><b>${inst.volume} · ${formatGrades(inst.grades)}</b></div>
      </div>
      <div class="space-y-1.5">
        <div class="font-extrabold text-slate-900">등급대별 겨울방학 시작 강좌</div>
        <div class="p-2 rounded-xl bg-slate-50 border border-slate-200"><b>5등급 이하:</b> ${HubUI.escapeHtml(inst.courses.low)}</div>
        <div class="p-2 rounded-xl bg-slate-50 border border-slate-200"><b class="text-indigo-700">3~4등급:</b> ${HubUI.escapeHtml(inst.courses.mid)}</div>
        <div class="p-2 rounded-xl bg-slate-50 border border-slate-200"><b class="text-emerald-700">1~2등급:</b> ${HubUI.escapeHtml(inst.courses.high)}</div>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
        ${inst.roadmap.map((r, i) => `<div class="p-2.5 rounded-xl bg-slate-50 border border-slate-200"><div class="text-[10px] font-extrabold text-indigo-700">${periods[i]}</div><div class="font-semibold mt-0.5">${HubUI.escapeHtml(r)}</div></div>`).join('')}
      </div>
      <div class="p-3 rounded-xl bg-rose-50 border border-rose-200"><strong class="text-rose-700">주의점:</strong> ${HubUI.escapeHtml(inst.caution)}</div>
    `;
    const m = document.getElementById('curri-detail-modal');
    m.classList.remove('hidden'); m.classList.add('flex');
  }

  function closeDetailModal() {
    const m = document.getElementById('curri-detail-modal');
    if (m) { m.classList.add('hidden'); m.classList.remove('flex'); }
  }

  function openQAModal() {
    runQA();
    document.getElementById('curri-qa-body').innerHTML = state.qaResults.map(r => `
      <div class="p-3 rounded-xl border ${r.pass ? 'border-emerald-200 bg-emerald-50/50' : 'border-rose-300 bg-rose-50'} space-y-1">
        <div class="flex items-center justify-between gap-2">
          <span class="font-extrabold text-slate-900">${r.id} · ${HubUI.escapeHtml(r.title)}</span>
          <span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold ${r.pass ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'}">${r.pass ? 'PASS' : 'FAIL'}</span>
        </div>
        <div class="text-[11px] font-semibold ${r.pass ? 'text-emerald-700' : 'text-rose-700'}">${HubUI.escapeHtml(r.detail)}</div>
      </div>
    `).join('');
    const m = document.getElementById('curri-qa-modal');
    m.classList.remove('hidden'); m.classList.add('flex');
  }

  function closeQAModal() {
    const m = document.getElementById('curri-qa-modal');
    if (m) { m.classList.add('hidden'); m.classList.remove('flex'); }
  }

  // ==========================================================================
  // 10. 메인 렌더 엔트리 & 외부 인터페이스
  // ==========================================================================
  function render() {
    if (!state.mounted) mount();
    recompute();
    const stu = HubStore.getActiveStudent();
    const autoBtn = document.getElementById('curri-btn-autofill');
    if (autoBtn) autoBtn.classList.toggle('hidden', !stu);

    if (state.subTab === 'input') renderInputTab();
    else if (state.subTab === 'dashboard') renderDashboard();
    else if (state.subTab === 'report') renderReportTab();
  }

  global.CurriMod = {
    render,
    switchSubTab,
    autoPrefillFromHub,
    updateCommon,
    togglePlatform,
    applyPreset,
    applyStyleAll,
    setInputSubject,
    updateSubjField,
    toggleWeakness,
    lookupLegacy,
    setDashSubject,
    confirmPick,
    resetOverride,
    updateMemo,
    setPrintOpt,
    copySummaryText,
    printReport,
    openDetailModal,
    closeDetailModal,
    openQAModal,
    closeQAModal
  };
})(window);