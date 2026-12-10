/* ============================================================================
 * EduHub 2028 — [워크스페이스 3] 2028 수능 맞춤형 인강 커리큘럼 처방 모듈
 * 경로: desktop/hub/js/mod_curri.js
 * ----------------------------------------------------------------------------
 * - 1. 6축 진단 입력: 정식 학생 + 학생 미등록(임시 상담) 모드 완벽 지원
 * - [허브 시너지] Mogo 최근 성적(5등급 환산) + SAGA 오답 취약점 원클릭 자동 프리필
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
  // 1. 정적 DB & 현재 프로필 조회 헬퍼
  // ==========================================================================
  function getDB() { return global.CURRI_INSTRUCTORS_DB || []; }
  function getBlocked() { return global.CURRI_BLOCKED_LEGACY || []; }
  function getSubjects() { return global.CURRI_SUBJECTS || ['공통국어', '공통수학', '영어', '통합사회', '통합과학', '한국사']; }
  function getPlatforms() { return global.CURRI_PLATFORMS || ['메가스터디', '대성마이맥', '이투스', 'EBSi']; }
  function getPrices() { return global.CURRI_PLATFORM_PRICES || {}; }
  function getWeaknessMap() { return global.CURRI_SUBJECT_WEAKNESSES || {}; }

  // 정식 학생이면 student.curri, 임시 모드면 HubStore.state.tempCurri 반환
  function getProfile() {
    const stu = HubStore.getActiveStudent();
    if (stu) {
      if (!stu.curri) {
        stu.curri = HubStore.createDefaultCurriProfile(stu.name, stu.grade, stu.track);
      }
      return stu.curri;
    }
    if (!HubStore.state.tempCurri) {
      HubStore.state.tempCurri = HubStore.createDefaultCurriProfile('임시상담학생', '고2', '미정');
    }
    return HubStore.state.tempCurri;
  }

  function platformBadge(p) {
    if (p === '메가스터디') return 'bg-blue-50 text-blue-700 border-blue-200';
    if (p === '대성마이맥') return 'bg-rose-50 text-rose-700 border-rose-200';
    if (p === '이투스') return 'bg-cyan-50 text-cyan-700 border-cyan-200';
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  }

  function statusBadge(s) {
    if (s === '확정') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    if (s === '일부미공개') return 'bg-amber-50 text-amber-700 border-amber-200';
    return 'bg-slate-100 text-slate-600 border-slate-200';
  }

  function formatGrades(arr) {
    if (!arr || !arr.length) return '-';
    if (arr.length === 5) return '전 등급';
    const mn = Math.min(...arr), mx = Math.max(...arr);
    return mx === 5 ? `${mn}~5등급 이하` : `${mn}~${mx}등급`;
  }

  // ==========================================================================
  // 2. 2028 6축 코어 매칭 엔진 (100% 원형 보존)
  // ==========================================================================
  const Engine = {
    getRecommendedCourse(inst, prof) {
      const g = Number(prof.grade);
      if (inst.extraFlags.dualTrack && inst.extraFlags.compactCourse) {
        if ((g <= 2 && prof.time === '부족') || (inst.subject === '한국사' && g <= 2)) {
          return inst.extraFlags.compactCourse;
        }
        if (inst.subject === '통합과학' && g <= 2 && (prof.time === '부족' || prof.weaknesses.includes('단기압축·스피드'))) {
          return inst.extraFlags.compactCourse;
        }
      }
      if (g >= 5) return inst.courses.low;
      if (g >= 3) return inst.courses.mid;
      return inst.courses.high;
    },

    scoreInstructor(inst, prof) {
      const { grade: wG, weakness: wW, style: wS, volume: wV } = WEIGHTS;
      const g = Number(prof.grade);
      const goal = Number(prof.goal);

      // 1) Grade Fit (30)
      let gradeScore = 0;
      if (inst.coreGrades.includes(g)) gradeScore = wG * 0.85;
      else if (inst.grades.includes(g)) gradeScore = wG * 0.58;
      else {
        const minG = Math.min(...inst.grades), maxG = Math.max(...inst.grades);
        const dist = g < minG ? minG - g : g - maxG;
        gradeScore = Math.max(0, wG * (0.28 - dist * 0.14));
      }
      const minCovered = Math.min(...inst.grades);
      if (minCovered <= goal) gradeScore += wG * 0.15;
      else if (minCovered === goal + 1) gradeScore += wG * 0.07;

      // 2) Weakness Fit (30)
      let weakScore = 0;
      const selW = prof.weaknesses || [];
      if (selW.length === 0) weakScore = wW * 0.65;
      else {
        let hits = 0;
        selW.forEach(w => {
          if (inst.tags.includes(w) ||
            (w === '화법과언어(문법)' && inst.extraFlags.crossTag === '화언보완') ||
            (w === '확률과통계취약' && inst.extraFlags.crossTag === '확통특화') ||
            (w === '경제·도표자료분석' && inst.extraFlags.crossTag === '경제특화') ||
            (w === '통합사회겸임연계' && inst.extraFlags.crossTag === '통사겸임')) hits += 1;
        });
        weakScore = wW * (0.22 + 0.78 * (hits / selW.length));
        if (hits >= 2) weakScore = Math.min(wW, weakScore + 1.5);
      }

      // 3) Style Fit (25)
      const wApp = wS * 0.44, wPac = wS * 0.32, wVib = wS * 0.24;
      let appScore = inst.approach === '미확정' ? wApp * 0.2 : wApp * 0.68;
      if (prof.approach !== '무관' && inst.approach !== '미확정') {
        appScore = inst.approach === prof.approach ? wApp : inst.approach === '균형형' ? wApp * 0.62 : wApp * 0.22;
      }
      let pacScore = inst.pacing === '미확정' ? wPac * 0.2 : wPac * 0.68;
      if (prof.pacing !== '무관' && inst.pacing !== '미확정') {
        pacScore = inst.pacing === prof.pacing ? wPac : inst.pacing === '보통' ? wPac * 0.6 : (inst.extraFlags.dualTrack && prof.pacing === '컴팩트압축형') ? wPac * 0.85 : wPac * 0.2;
      }
      let vibScore = inst.vibe === '미확정' ? wVib * 0.2 : wVib * 0.68;
      if (prof.vibe !== '무관' && inst.vibe !== '미확정') {
        vibScore = inst.vibe === prof.vibe ? wVib : wVib * 0.32;
      }
      const styleScore = appScore + pacScore + vibScore;

      // 4) Volume Fit (15)
      let volScore = wV * 0.65;
      if (inst.volume === '미확정') volScore = wV * 0.2;
      else if (prof.time === '부족') volScore = inst.volume === '하' ? wV : inst.extraFlags.dualTrack ? wV * 0.92 : inst.volume === '중' ? wV * 0.62 : wV * 0.18;
      else if (prof.time === '보통') volScore = inst.volume === '중' ? wV : inst.volume === '하' ? wV * 0.82 : wV * 0.68;
      else volScore = inst.volume === '상' ? wV : inst.volume === '중' ? wV * 0.88 : wV * 0.62;

      // 5) Domain Guardrails
      let adj = 0;
      const flags = [];
      if (prof.dropout) {
        if (inst.volume === '상' && !inst.extraFlags.dualTrack) { adj -= 10; flags.push('완강이탈 위험(-10)'); }
        else if (inst.volume === '하' || inst.extraFlags.dualTrack) { adj += 4; flags.push('완강 친화(+4)'); }
      }
      if (inst.status === '확정') adj += 2;
      else if (inst.status === '확인필요') { adj -= 12; flags.push('미확인(-12)'); }

      if (inst.subject === '공통수학' && g >= 5 && inst.approach === '실전스킬형') { adj -= 35; flags.push('노베 스킬 차단(-35)'); }
      if (inst.subject === '공통수학' && g >= 5 && !inst.grades.includes(5)) { adj -= 18; flags.push('노베 진입장벽(-18)'); }

      if (inst.subject === '한국사') {
        if (g <= 2 && prof.time === '부족') {
          if (inst.volume === '하' || inst.extraFlags.dualTrack) { adj += 15; flags.push('한국사 초압축(+15)'); }
          else if (inst.volume === '상') { adj -= 20; flags.push('상위권 대볼륨(-20)'); }
        }
        if (g >= 5 && inst.volume === '하' && !inst.extraFlags.dualTrack) { adj -= 25; flags.push('노베 초압축 주의(-25)'); }
      }

      if (inst.subject === '통합사회' || inst.subject === '통합과학') {
        if (prof.teamPref === '팀티칭선호' && inst.role === '팀티칭') { adj += 14; flags.push('팀티칭 선호(+14)'); }
        if (prof.teamPref === '단독선호' && inst.role === '팀티칭') { adj -= 15; flags.push('단독 선호(-15)'); }
      }

      if (inst.subject === '통합과학' && g <= 2 && prof.time === '부족' && inst.extraFlags.dualTrack) { adj += 10; flags.push('듀얼 압축(+10)'); }
      if (inst.subject === '공통국어' && inst.role === '특화_비문학' && g >= 4) { adj -= 20; flags.push('LEET 장벽(-20)'); }

      const total = Math.max(0, Math.min(100, Math.round((gradeScore + weakScore + styleScore + volScore + adj) * 10) / 10));
      return {
        ...inst,
        recommendedCourse: this.getRecommendedCourse(inst, prof),
        scores: {
          grade: Math.round(gradeScore * 10) / 10,
          weakness: Math.round(weakScore * 10) / 10,
          style: Math.round(styleScore * 10) / 10,
          volume: Math.round(volScore * 10) / 10,
          adjustment: Math.round(adj * 10) / 10,
          total
        },
        flags
      };
    },

    buildReason(item, prof, rankType) {
      const gLabel = Number(prof.grade) >= 5 ? '5등급 이하 기초' : `${prof.grade}등급`;
      const matchedW = (prof.weaknesses || []).filter(w =>
        item.tags.includes(w) ||
        (w === '화법과언어(문법)' && item.extraFlags.crossTag === '화언보완') ||
        (w === '확률과통계취약' && item.extraFlags.crossTag === '확통특화') ||
        (w === '경제·도표자료분석' && item.extraFlags.crossTag === '경제특화') ||
        (w === '통합사회겸임연계' && item.extraFlags.crossTag === '통사겸임')
      );
      const weakTxt = matchedW.length > 0 ? `[${matchedW.join(', ')}] 보완에 직접 부합하며` : `${gLabel}→목표 ${prof.goal}등급 구간을 안정적으로 커버하며`;
      const lead = rankType === 'alt' ? '1순위와 호흡·전개가 다른 OT 비교 대안으로, ' : rankType === 'ebsi' ? '비용 부담 없는 무료 연계·병행 최적안으로, ' : '';
      return `${lead}${weakTxt}, ${item.approach}·${item.pacing}(볼륨:${item.volume}) 스타일로 「${item.recommendedCourse}」 시작을 권장합니다.`;
    },

    evaluateSubject(subject, common, subDiag, overrideId) {
      const prof = { subject, platforms: common.platforms, recommendPass: common.recommendPass, ...subDiag };
      const subAll = getDB().filter(i => i.subject === subject);
      const isSub = r => ['특화_듣기', '특화_어휘', '특화_화언'].includes(r);
      const activePlatforms = prof.recommendPass ? getPlatforms().slice() : (prof.platforms.length ? prof.platforms : ['EBSi']);

      const scored = subAll
        .filter(i => !isSub(i.role) && (prof.includePending || i.status !== '확인필요') && activePlatforms.includes(i.platform))
        .map(i => this.scoreInstructor(i, prof))
        .sort((a, b) => b.scores.total - a.scores.total);

      const top1 = scored[0] || null;
      const top2Alt = top1 ? (scored.find((c, idx) => idx > 0 && (c.approach !== top1.approach || c.pacing !== top1.pacing)) || scored[1] || null) : null;

      const ebsiScored = subAll
        .filter(i => i.platform === 'EBSi' && !isSub(i.role) && (prof.includePending || i.status !== '확인필요'))
        .map(i => this.scoreInstructor(i, prof))
        .sort((a, b) => b.scores.total - a.scores.total);
      const ebsiBest = ebsiScored[0] || null;

      if (top1) top1.reason = this.buildReason(top1, prof, 'top1');
      if (top2Alt) top2Alt.reason = this.buildReason(top2Alt, prof, 'alt');
      if (ebsiBest) ebsiBest.reason = this.buildReason(ebsiBest, prof, 'ebsi');

      let confirmed = top1;
      if (overrideId) {
        const found = scored.find(x => x.id === overrideId) || ebsiScored.find(x => x.id === overrideId);
        if (found) {
          if (!found.reason) found.reason = this.buildReason(found, prof, 'top1');
          confirmed = found;
        }
      }

      const guardrails = [];
      const crossAlerts = [];
      const bundles = [];
      const g = Number(prof.grade);

      if (subject === '공통수학' && g >= 5 && (prof.approach === '실전스킬형' || scored.some(s => s.flags.some(f => f.includes('노베 스킬'))))) {
        guardrails.push('5등급 노베이스 실전스킬형(-35점) 차단 가드레일 적용: 개념 정립 우선 강사를 1순위로 배치했습니다.');
      }
      if (subject === '공통국어') {
        if (prof.weaknesses.includes('화법과언어(문법)') && confirmed && confirmed.extraFlags.crossTag !== '화언보완') {
          const gSub = subAll.find(i => i.role === '특화_화언');
          if (gSub) bundles.push(gSub);
          crossAlerts.push('화법과 언어(문법) 교차 보완: 김상태(EBSi 무료)·유대종·정담온·김동욱 문법 강좌 병행을 권장합니다.');
        }
        if (confirmed && confirmed.role === '특화_비문학') {
          crossAlerts.push('비문학 특화(이원준) 처방 주의: 문학·화법과 언어는 타 강좌를 반드시 병행하세요.');
        }
      }
      if (subject === '영어') {
        if (prof.weaknesses.includes('듣기실수')) {
          const l1 = subAll.find(i => i.id === 'eng_ebsi_08');
          const l2 = subAll.find(i => i.id === 'eng_mega_09');
          if (l1) bundles.push(l1);
          if (l2 && activePlatforms.includes('메가스터디')) bundles.push(l2);
        }
        if (prof.weaknesses.includes('어휘부족')) {
          const v1 = subAll.find(i => i.id === 'eng_mega_08');
          if (v1) bundles.push(v1);
        }
        if (confirmed && ebsiBest && confirmed.id !== ebsiBest.id && confirmed.extraFlags.personId && confirmed.extraFlags.personId === ebsiBest.extraFlags.personId) {
          crossAlerts.push('겸임 강사 안내: 이투스(균형·압축)와 EBSi(원리·꼼꼼) 모두 주혜연 강사입니다. 중복 수강을 피하세요.');
        }
        crossAlerts.push('2028 학사 보정: 하반기 모의평가 8월 조기 시행으로 여름~파이널 전환을 3~4주 앞당겨 운영하세요.');
      }
      if (subject === '통합사회' && confirmed && confirmed.role === '팀티칭') {
        crossAlerts.push(`협업 팀티칭(${confirmed.name}): 단원별 강사 전환 톤을 OT에서 미리 확인하세요.`);
      }
      if (subject === '통합과학') {
        const pairTarget = (confirmed && confirmed.extraFlags.pairWith)
          ? confirmed
          : (ebsiBest && ebsiBest.extraFlags.pairWith ? ebsiBest : null);
        if (pairTarget) {
          crossAlerts.push(`EBSi 분할 트랙 페어링: ${pairTarget.name}(${pairTarget.role})과 파트너 ${pairTarget.extraFlags.pairWith} 강좌를 묶음 수강하세요.`);
        }
        if (confirmed && confirmed.extraFlags.dualTrack && g <= 2 && prof.time === '부족') {
          guardrails.push(`듀얼 트랙 자동 분기: 상위권·시간 부족 조건에 맞춰 ${confirmed.name} 압축 트랙(「${confirmed.recommendedCourse}」)을 지정했습니다.`);
        }
      }
      if (subject === '한국사') {
        if (g <= 2 && prof.time === '부족') {
          guardrails.push('한국사 1~2등급·시간부족 전략: 겨울방학 생략 후 1학기·여름방학 초압축(3~10강) 완강을 권고합니다.');
        }
        if (g >= 5) {
          guardrails.push('한국사 5등급 노베이스 가드레일: 단일 초압축(-25점)을 억제하고 흐름 중심 개념/퍼팩트 트랙을 우선 배치했습니다.');
        }
        crossAlerts.push('외부 무료 대안(최태성): 이투스 퇴사 후 비상 온리원·유튜브 최태성TV 무료 강의로 전환되어 병행 활용 가능합니다.');
      }

      return { subject, prof, ranked: scored, top1, top2Alt, ebsiBest, confirmed, guardrails, crossAlerts, bundles };
    },

    evaluateAll(profile) {
      const bySubject = {};
      getSubjects().forEach(s => {
        bySubject[s] = this.evaluateSubject(s, profile.common, profile.subjects[s], (profile.overrides || {})[s]);
      });

      const prices = getPrices();
      const paidSummary = ['대성마이맥', '이투스', '메가스터디'].map(pl => {
        let sumTop = 0;
        const picks = [];
        getSubjects().forEach(s => {
          const subAll = getDB().filter(
            i => i.subject === s && i.platform === pl && !['특화_듣기', '특화_어휘', '특화_화언'].includes(i.role) && i.status !== '확인필요'
          );
          const prof = { subject: s, platforms: [pl], recommendPass: false, ...profile.subjects[s] };
          const best = subAll.map(i => this.scoreInstructor(i, prof)).sort((a, b) => b.scores.total - a.scores.total)[0];
          if (best) {
            sumTop += best.scores.total;
            picks.push(`${s.replace('공통', '')} ${best.name}`);
          }
        });
        return {
          platform: pl,
          avgScore: Math.round((sumTop / Math.max(1, picks.length)) * 10) / 10,
          priceInfo: prices[pl] || { price: 0, label: '' },
          picks
        };
      }).sort((a, b) => b.avgScore - a.avgScore);

      return { bySubject, paidSummary };
    }
  };

  // ==========================================================================
  // 3. 10-Case 프로덕션 QA 자동 자가검증
  // ==========================================================================
  const QA_TESTS = [
    {
      id: 'QA-01', title: '6개 영역 166개 DB 수량 및 레거시 13명 0% 유출 검증',
      run() {
        const db = getDB(), blk = getBlocked();
        const exp = { '공통국어': 27, '공통수학': 35, '영어': 31, '통합사회': 27, '통합과학': 33, '한국사': 13 };
        const countsOk = Object.keys(exp).every(s => db.filter(i => i.subject === s).length === exp[s]);
        const noLeak = blk.every(b => !db.some(i => i.name === b.name && i.subject === b.subject));
        return { pass: db.length === 166 && blk.length === 13 && countsOk && noLeak, detail: `활성 ${db.length}/166 · 차단 ${blk.length}명 유출 0건` };
      }
    },
    {
      id: 'QA-02', title: '수학 5등급 노베이스 × 실전스킬형(-35점) 1순위 차단',
      run() {
        const res = Engine.evaluateSubject('공통수학', { platforms: getPlatforms().slice(), recommendPass: false },
          { grade: 5, goal: 3, weaknesses: ['기초·노베이스'], approach: '실전스킬형', pacing: '무관', vibe: '무관', time: '보통', dropout: false, includePending: false, teamPref: '무관' }, null);
        return { pass: Boolean(res.top1 && res.top1.approach !== '실전스킬형' && res.guardrails.length > 0), detail: `1순위: ${res.top1 ? res.top1.name + '(' + res.top1.approach + ')' : '없음'}` };
      }
    },
    {
      id: 'QA-03', title: '국어 화법과 언어(문법) 취약 시 교차 추천 & EBSi 번들 결합',
      run() {
        const res = Engine.evaluateSubject('공통국어', { platforms: ['메가스터디'], recommendPass: false },
          { grade: 2, goal: 1, weaknesses: ['독서·구조독해', '문학선지판별', '화법과언어(문법)'], approach: '균형형', pacing: '꼼꼼상세형', vibe: '에너지몰입형', time: '여유', dropout: false, includePending: false, teamPref: '무관' }, null);
        return { pass: Boolean(res.top1 && res.top1.name === '강민철' && res.bundles.some(b => b.role === '특화_화언')), detail: `메인: ${res.top1?.name} + 번들 ${res.bundles.map(b => b.name).join(', ')}` };
      }
    },
    {
      id: 'QA-04', title: '영어 듣기·어휘 특화 모듈 분리 및 자동 번들 결합',
      run() {
        const res = Engine.evaluateSubject('영어', { platforms: ['메가스터디', 'EBSi'], recommendPass: false },
          { grade: 4, goal: 2, weaknesses: ['구문·긴문장해석', '듣기실수', '어휘부족'], approach: '원리정석형', pacing: '꼼꼼상세형', vibe: '차분학구형', time: '보통', dropout: false, includePending: false, teamPref: '무관' }, null);
        return { pass: Boolean(res.top1 && res.top1.role === '정규' && res.bundles.some(b => b.role === '특화_듣기') && res.bundles.some(b => b.role === '특화_어휘')), detail: `메인: ${res.top1?.name} + 번들 ${res.bundles.length}개` };
      }
    },
    {
      id: 'QA-05', title: '주혜연(EBSi vs 이투스) 이중 소속 성향 분리 및 중복 방지',
      run() {
        const res = Engine.evaluateSubject('영어', { platforms: ['이투스', 'EBSi'], recommendPass: false },
          { grade: 2, goal: 1, weaknesses: ['시간단축·절대평가효율', '논리독해·빈순삽'], approach: '균형형', pacing: '컴팩트압축형', vibe: '차분학구형', time: '부족', dropout: false, includePending: false, teamPref: '무관' }, null);
        const cnt = getDB().filter(i => i.extraFlags.personId === 'joo_hyeyeon').length;
        return { pass: Boolean(res.top1 && res.top1.name === '주혜연(이투스)' && cnt === 2), detail: `1순위: ${res.top1?.name} · 분리 엔트리 ${cnt}개` };
      }
    },
    {
      id: 'QA-06', title: '통합사회 협업 팀티칭 선호 시 전공 협업 팀 우선 매칭',
      run() {
        const res = Engine.evaluateSubject('통합사회', { platforms: ['메가스터디', '이투스'], recommendPass: false },
          { grade: 2, goal: 1, weaknesses: ['영역별전공심화(팀)', '경제·도표자료분석'], approach: '원리정석형', pacing: '보통', vibe: '차분학구형', time: '보통', dropout: false, includePending: false, teamPref: '팀티칭선호' }, null);
        return { pass: Boolean(res.top1 && res.top1.role === '팀티칭'), detail: `1순위: ${res.top1?.name} (${res.top1?.scores.total}점)` };
      }
    },
    {
      id: 'QA-07', title: '통합과학 상위권·시간부족 시 25강 듀얼 압축트랙 자동 분기',
      run() {
        const res = Engine.evaluateSubject('통합과학', { platforms: ['메가스터디'], recommendPass: false },
          { grade: 1, goal: 1, weaknesses: ['단기압축·스피드', '물화·역학화학취약'], approach: '균형형', pacing: '보통', vibe: '차분학구형', time: '부족', dropout: false, includePending: false, teamPref: '무관' }, null);
        return { pass: Boolean(res.top1 && res.top1.extraFlags.dualTrack && res.top1.recommendedCourse.includes('25강')), detail: `1순위: ${res.top1?.name} → ${res.top1?.recommendedCourse}` };
      }
    },
    {
      id: 'QA-08', title: '통합과학 EBSi 분할 트랙(통1↔통2) 자동 파트너 페어링 알림',
      run() {
        const res = Engine.evaluateSubject('통합과학', { platforms: ['EBSi'], recommendPass: false },
          { grade: 5, goal: 3, weaknesses: ['노베기초·용어독해', '물화·역학화학취약'], approach: '원리정석형', pacing: '꼼꼼상세형', vibe: '차분학구형', time: '보통', dropout: false, includePending: false, teamPref: '무관' }, null);
        return { pass: Boolean(res.top1 && res.top1.extraFlags.pairWith && res.crossAlerts.some(a => a.includes('분할 트랙 페어링'))), detail: `1순위: ${res.top1?.name} ↔ 파트너 ${res.top1?.extraFlags.pairWith}` };
      }
    },
    {
      id: 'QA-09', title: '한국사 1~2등급 초압축 우선 & 노베 초압축 차단',
      run() {
        const topRes = Engine.evaluateSubject('한국사', { platforms: getPlatforms().slice(), recommendPass: false },
          { grade: 1, goal: 1, weaknesses: ['초단기압축(7~10강)'], approach: '무관', pacing: '컴팩트압축형', vibe: '무관', time: '부족', dropout: false, includePending: false, teamPref: '무관' }, null);
        const lowRes = Engine.evaluateSubject('한국사', { platforms: ['대성마이맥', 'EBSi'], recommendPass: false },
          { grade: 5, goal: 3, weaknesses: ['노베기초·흐름정리'], approach: '무관', pacing: '꼼꼼상세형', vibe: '무관', time: '보통', dropout: false, includePending: false, teamPref: '무관' }, null);
        const ok = Boolean(topRes.top1 && (topRes.top1.volume === '하' || topRes.top1.extraFlags.dualTrack) && lowRes.top1 && (lowRes.top1.volume !== '하' || lowRes.top1.extraFlags.dualTrack));
        return { pass: ok, detail: `상위: ${topRes.top1?.name} · 노베: ${lowRes.top1?.name}` };
      }
    },
    {
      id: 'QA-10', title: '미확정(강주하) 보수적 감점 & 전 후보군 수동 확정(Override)',
      run() {
        const res = Engine.evaluateSubject('공통국어', { platforms: ['대성마이맥'], recommendPass: false },
          { grade: 3, goal: 1, weaknesses: ['독서·구조독해'], approach: '무관', pacing: '무관', vibe: '무관', time: '보통', dropout: false, includePending: true, teamPref: '무관' }, 'kor_ds_04');
        const gang = res.ranked.find(x => x.id === 'kor_ds_05');
        return { pass: Boolean(gang && res.top1 && gang.scores.total < res.top1.scores.total && res.confirmed && res.confirmed.id === 'kor_ds_04'), detail: `강주하 ${gang?.scores.total}점 < 1순위 · 수동확정(${res.confirmed?.name}) 정상` };
      }
    }
  ];

  function runQA() {
    let passCount = 0;
    state.qaResults = QA_TESTS.map(t => {
      try {
        const r = t.run();
        if (r.pass) passCount++;
        return { id: t.id, title: t.title, ...r };
      } catch (e) {
        return { id: t.id, title: t.title, pass: false, detail: e.message };
      }
    });
    const pill = document.getElementById('curri-qa-badge');
    if (pill) {
      pill.textContent = `166 DB · QA ${passCount}/${QA_TESTS.length}`;
      pill.className = `px-2.5 py-1.5 rounded-xl text-xs font-extrabold border cursor-pointer tabular-nums ${
        passCount === QA_TESTS.length ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-rose-50 text-rose-700 border-rose-200'
      }`;
    }
  }

  // ==========================================================================
  // 4. [허브 시너지] Mogo 성적 + SAGA 오답 취약점 자동 프리필(Pre-fill)
  // ==========================================================================
  function autoPrefillFromHub() {
    const stu = HubStore.getActiveStudent();
    if (!stu) {
      HubUI.toast('정식 학생 선택 시 Mogo 성적과 SAGA 오답 취약점을 자동으로 불러올 수 있습니다.', 'info');
      return;
    }

    const profile = getProfile();
    const mogoRecs = (HubStore.state.mogoScores || []).filter(r => r.studentId === stu.id);
    let updatedGrades = 0;

    // 1) Mogo 최근 과목별 평균 원점수 -> 2028 5등급제 자동 환산
    HubStore.SUBJECTS_6.forEach(mSubj => {
      const cSubj = HubStore.MOGO_TO_CURRI_SUBJECT[mSubj];
      const rs = mogoRecs.filter(r => r.subject === mSubj);
      if (rs.length && profile.subjects[cSubj]) {
        const avg = rs.reduce((a, b) => a + Number(b.score), 0) / rs.length;
        profile.subjects[cSubj].grade = HubStore.scoreToGrade5(avg, mSubj);
        updatedGrades++;
      }
    });

    // 2) SAGA 누적 오답 분석 -> 통사/통과 취약 태그 자동 반영
    let updatedWeak = 0;
    if (global.SagaMod && typeof global.SagaMod.getWeaknessSignalsForCurri === 'function') {
      const sig = global.SagaMod.getWeaknessSignalsForCurri(stu.id);
      ['통합사회', '통합과학'].forEach(s => {
        if (sig[s] && sig[s].length && profile.subjects[s]) {
          sig[s].forEach(w => {
            if (!profile.subjects[s].weaknesses.includes(w)) {
              profile.subjects[s].weaknesses.push(w);
              updatedWeak++;
            }
          });
        }
      });
    }

    HubStore.save();
    recompute();
    render();
    HubUI.toast(`자동 연동 완료! Mogo ${updatedGrades}개 과목 추정 5등급 + SAGA 취약유형 ${updatedWeak}건 반영됨.`);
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
            title="Mogo 모의고사 성적과 SAGA 오답 취약점을 6축 설문에 자동 채움">
            <i class="fa-solid fa-wand-magic-sparkles text-emerald-600"></i>
            <span>Mogo·SAGA 성적/취약점 자동반영</span>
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
    document.getElementById('curri-in-subj-tabs').innerHTML = getSubjects().map(sub => {
      const act = state.activeInputSubject === sub;
      const d = p.subjects[sub];
      const topName = ev?.bySubject[sub]?.confirmed?.name || '미배정';
      return `
        <button type="button" onclick="CurriMod.setInputSubject('${sub}')"
          class="text-left p-2.5 rounded-xl border transition ${act ? 'bg-slate-900 border-slate-900 text-white shadow-sm' : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-slate-100'}">
          <div class="flex items-center justify-between text-xs font-extrabold">
            <span>${sub}</span>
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

      <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
        <div>
          <label class="block font-bold text-slate-600 mb-1">현재 모의고사 등급 (5등급제)</label>
          <select onchange="CurriMod.updateSubjField('grade', Number(this.value))" class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-bold">
            ${[1, 2, 3, 4, 5].map(g => `<option value="${g}" ${diag.grade === g ? 'selected' : ''}>${g === 5 ? '5등급 이하 (기초·노베)' : g + '등급'}</option>`).join('')}
          </select>
        </div>
        <div>
          <label class="block font-bold text-slate-600 mb-1">수능 목표 등급</label>
          <select onchange="CurriMod.updateSubjField('goal', Number(this.value))" class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-bold">
            ${[1, 2, 3].map(g => `<option value="${g}" ${diag.goal === g ? 'selected' : ''}>${g}등급 목표</option>`).join('')}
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
        <div class="font-extrabold text-slate-800">세부 취약 유형 및 학습 니즈 (다중 선택)</div>
        <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
          ${wOpts.map(w => {
            const chk = diag.weaknesses.includes(w);
            return `
              <label class="flex items-center gap-2 px-3 py-2 rounded-xl border font-bold cursor-pointer ${chk ? 'bg-indigo-50 border-indigo-400 text-indigo-800' : 'bg-slate-50 border-slate-200 text-slate-600'}">
                <input type="checkbox" ${chk ? 'checked' : ''} onchange="CurriMod.toggleWeakness('${w}', this.checked)" class="accent-indigo-600" />
                <span>${w}</span>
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