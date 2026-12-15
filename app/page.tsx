import DirectionIcon from "./components/DirectionIcon";
import Image from "next/image";
import Link from "next/link";
import logo from "./assets/main_icon/logo.png";
import micIcon from "./assets/main_icon/mic_green.png";
import analysisIcon from "./assets/main_icon/result_green.png";
import growthIcon from "./assets/main_icon/graph.png";
import { LandingHeader, LandingStartLink, SectionLink } from "./_landing/LandingNavigation";
import { AnalysisPreview, GrowthPreview, LivePreview, ResultPreview } from "./_landing/ProductPreviews";
import styles from "./_landing/landing.module.css";

const values = [
  { icon: micIcon, title: "실전처럼 연습하고", text: "질문을 선택하고 직접 답변하며, 나만의 면접 페이스를 만들어 보세요." },
  { icon: analysisIcon, title: "근거를 보고 개선하고", text: "답변 내용과 말하기 습관, 영상에서 관측된 비언어 신호를 함께 확인하세요." },
  { icon: growthIcon, title: "지난 나와 비교하세요", text: "쌓이는 면접 기록과 점수 변화를 보며 다음 연습의 방향을 찾으세요." },
];

export default function StartPage() {
  return (
    <div className={styles.site}>
      <a className={styles.skipLink} href="#main-content">본문으로 바로가기</a>
      <LandingHeader />
      <main id="main-content">
        <section id="about" className={`${styles.container} ${styles.hero}`} aria-labelledby="hero-title">
          <div className={styles.heroCopy}>
            <p className={styles.eyebrow}><span aria-hidden="true" />나를 알아가는 AI 면접 연습</p>
            <h1 id="hero-title">면접 준비의<br />새로운 기준,<br /><span>AI</span>와 함께 성장하는 <span>RE:VIEW</span></h1>
            <p className={styles.heroDescription}>실전처럼 면접을 연습하고, 답변 내용부터 목소리와 표정까지 분석해 보세요. AI가 제공하는 맞춤형 피드백으로 부족한 부분을 발견하고, 다음 면접을 더 자신 있게 준비할 수 있습니다.</p>
            <div className={styles.actions}>
              <LandingStartLink className={styles.primaryButton}>무료로 면접 시작하기 <DirectionIcon /></LandingStartLink>
              <SectionLink href="#features" className={styles.secondaryButton}>서비스 살펴보기 <span aria-hidden="true">↓</span></SectionLink>
            </div>
            <ul className={styles.heroKeywords} aria-label="주요 기능"><li>실시간 모의면접</li><li>답변 영상 업로드</li><li>맞춤형 분석</li></ul>
          </div>
          <div className={styles.heroProduct}><ResultPreview /><p className={styles.previewCaption}>연습의 끝이, 다음 성장의 시작이 되도록.</p></div>
        </section>

        <section className={`${styles.container} ${styles.valueSection}`} aria-labelledby="value-title">
          <div className={styles.sectionHeading}><h2 id="value-title">혼자 준비하는 면접,<br className={styles.mobileBreak} /> 이제 AI와 함께하세요.</h2><p>실전 연습부터 맞춤형 피드백까지,<br className={styles.desktopBreak} /> 면접 준비에 필요한 과정을 하나의 서비스에서 경험할 수 있습니다.</p></div>
          <div className={styles.valueGrid}>{values.map(value => <div key={value.title} className={styles.valueItem}><Image src={value.icon} alt="" width={28} height={28} /><h3>{value.title}</h3><p>{value.text}</p></div>)}</div>
        </section>

        <section id="features" className={`${styles.container} ${styles.features}`} aria-labelledby="features-title">
          <div className={styles.featureHeading}><p className={styles.sectionLabel}>연습부터 분석까지, 한곳에서</p><h2 id="features-title">잘 준비하는 방법을,<br />직접 경험해 보세요.</h2></div>
          <article className={styles.featureRow} aria-labelledby="live-title">
            <div className={styles.featureCopy}>
              <p className={styles.featureNumber}>01 <span>실전 연습</span></p>
              <h3 id="live-title">면접장에 들어가기 전,<br />먼저 연습해 보세요.</h3>
              <p>실제 면접처럼 질문을 받고 답변을 연습하세요. 기본 질문이나 이력서 기반 질문을 선택해, 준비하는 직무와 경험을 말로 풀어낼 수 있습니다.</p>
              <ul className={styles.featureList}><li>카메라와 마이크로 진행하는 실시간 AI 모의면접</li><li>답변에 따라 이어지는 꼬리질문 · 심층 · 압박면접</li><li>시선·자세·손 움직임을 살펴보는 실시간 코칭</li></ul>
              <LandingStartLink className={styles.textLink}>실시간 면접 시작하기 <DirectionIcon /></LandingStartLink>
            </div>
            <LivePreview />
          </article>
          <article className={`${styles.featureRow} ${styles.reversed}`} aria-labelledby="analysis-title">
            <div className={styles.featureCopy}>
              <p className={styles.featureNumber}>02 <span>답변 및 비언어적 분석</span></p>
              <h3 id="analysis-title">느낌으로 끝내지 않고,<br />근거로 돌아보세요.</h3>
              <p>면접 답변의 내용뿐 아니라 말하기 습관과 표정 등 다양한 요소를 분석하여 개선 방향을 제안합니다. 잘한 점과 보완할 점을 함께 확인하세요.</p>
              <ul className={styles.featureList}><li>답변의 질문 적합도·구조·구체성 분석</li><li>말하기 속도, 추임새, 침묵 구간 확인</li><li>영상의 표정·고개 방향·자세·제스처 분석</li></ul>
              <p className={styles.featureNote}>비언어 분석은 영상에서 관측된 신호를 바탕으로 하며, 관측이 어려운 항목은 분석 제한으로 표시합니다.</p>
            </div>
            <AnalysisPreview />
          </article>
          <article className={styles.featureRow} aria-labelledby="growth-title">
            <div className={styles.featureCopy}>
              <p className={styles.featureNumber}>03 <span>면접 기록과 성장 추적</span></p>
              <h3 id="growth-title">한 번의 연습을 넘어,<br />쌓이는 나의 성장.</h3>
              <p>연습할 때마다 쌓이는 면접 기록을 확인하고, 점수 변화와 보완할 부분을 한눈에 살펴보세요. 이전 기록과 비교하며 다음 연습의 목표를 세울 수 있습니다.</p>
              <ul className={styles.featureList}><li>실시간 면접과 업로드 답변을 모아 보는 기록</li><li>대시보드의 최근 점수 추이 확인</li><li>이전 기록과 역량별 점수 비교</li></ul>
              <LandingStartLink className={styles.textLink}>나의 첫 연습 기록 만들기 <DirectionIcon /></LandingStartLink>
            </div>
            <GrowthPreview />
          </article>
        </section>

        <section id="how-it-works" className={`${styles.container} ${styles.howSection}`} aria-labelledby="how-title">
          <div className={styles.sectionHeading}><h2 id="how-title">단 3단계로 시작하는 면접 준비</h2><p>준비하고, 연습하고, 돌아보세요.<br />다음 면접을 위한 변화는 여기서 시작됩니다.</p></div>
          <ol className={styles.steps}>{[
            { title: "면접 준비", text: "계정을 만들고 직무와 경력을 설정해 면접 연습을 준비합니다.", icon: analysisIcon },
            { title: "면접 연습", text: "실시간 면접 또는 답변 영상 업로드로 나의 답변을 남깁니다.", icon: micIcon },
            { title: "AI 분석 및 개선", text: "분석 결과를 확인하고 부족한 부분을 다음 연습에서 보완합니다.", icon: growthIcon },
          ].map((step, index) => <li key={step.title}><div className={styles.stepTop}><span>0{index + 1}</span><Image src={step.icon} alt="" width={24} height={24} /></div><h3>{step.title}</h3><p>{step.text}</p></li>)}</ol>
        </section>

        <section className={styles.finalCta} aria-labelledby="cta-title"><div className={styles.container}><p className={styles.sectionLabel}>연습할수록, 더 나다운 답변</p><h2 id="cta-title">다음 면접은,<br className={styles.mobileBreak} /> 지금보다 더 자신 있게.</h2><p>RE:VIEW와 함께 연습하고 분석하며<br className={styles.desktopBreak} /> 자신만의 면접 경쟁력을 만들어 보세요.</p><LandingStartLink className={styles.primaryButton}>지금 면접 연습 시작하기 <DirectionIcon /></LandingStartLink></div></section>
      </main>
      <footer className={`${styles.container} ${styles.footer}`}>
        <div><Link href="/" className={styles.brand}><Image src={logo} alt="" width={32} height={32} /><span>RE:VIEW</span></Link><p>나를 돌아보고, 다음 면접을 준비하는<br />AI 기반 모의면접 연습 서비스</p></div>
        <div className={styles.footerLinks}><SectionLink href="#features">주요 기능</SectionLink><SectionLink href="#how-it-works">이용 방법</SectionLink><Link href="/terms">가입 및 개인정보 동의 안내</Link><span>음성 분석과 개인정보 동의는 로그인 후 가입 과정에서 확인할 수 있습니다.</span></div>
        <p className={styles.copyright}>Copyright © RE:VIEW</p>
      </footer>
    </div>
  );
}
