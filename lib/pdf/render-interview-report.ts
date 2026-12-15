import PDFDocument from "pdfkit";
import path from "node:path";
import type { InterviewReport } from "./interview-report-data";
import { INTERVIEW_REPORT_TEMPLATE_VERSION } from "./report-version";

// Existing result-page palette. 57pt = 20.1mm; Noto body leading = 1.59.
const GREEN = "#047857", INK = "#17251e", MUTED = "#58675f", LINE = "#dce5df", MINT = "#edf7f2";
const MARGIN = 57, TOP = 66, BOTTOM = 62, BODY = 10.5, GAP = 1.5;
const LABEL_GAP = 5, BLOCK_GAP = 8, HEADING_SPACE = 22;
const format = (n: number) => new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 1 }).format(n);
const value = (score: number | null) => score === null ? "미측정" : format(score) + "점";
type BlockOptions = { title?: string; size?: number; color?: string; shaded?: boolean; after?: number; keepWithPrevious?: boolean };

/** Explicit flow pagination: text, labels and backgrounds split together.
 * All text is measured with the embedded font; nothing is ellipsized or clipped.
 */
export async function renderInterviewReport(report: InterviewReport): Promise<Buffer> {
  const doc = new PDFDocument({
    size: "A4", margins: { top: TOP, left: MARGIN, right: MARGIN, bottom: BOTTOM }, bufferPages: true,
    info: { Title: "RE:VIEW AI 면접 분석 보고서", Author: "RE:VIEW", Subject: "저장된 개별 면접 분석 결과", Creator: "RE:VIEW", Keywords: INTERVIEW_REPORT_TEMPLATE_VERSION },
  });
  const chunks: Buffer[] = [];
  const completed = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", chunk => chunks.push(Buffer.from(chunk)));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  try {
    doc.font(path.join(process.cwd(), "assets", "fonts", "NotoSansKR-Regular.otf"));
    const width = doc.page.width - MARGIN * 2, bottom = doc.page.height - BOTTOM, capacity = bottom - TOP;
    let y = TOP, section = "면접 분석", questionContext = "";
    const options = (area: number) => ({ width: area, lineGap: GAP });
    const height = (copy: string, size = BODY, area = width) => doc.fontSize(size).heightOfString(copy, options(area));
    const draw = (copy: string, x: number, top: number, area = width, size = BODY, color = INK) => {
      doc.fontSize(size).fillColor(color).text(copy, x, top, options(area));
    };
    const pageHeader = () => {
      draw("RE:VIEW", MARGIN, 28, 90, 11, GREEN);
      doc.fontSize(8).fillColor(MUTED).text(questionContext || "AI 면접 분석 보고서", MARGIN + 100, 31, { width: width - 100, align: "right", lineBreak: false });
      doc.moveTo(MARGIN, 51).lineTo(MARGIN + width, 51).strokeColor(LINE).lineWidth(0.6).stroke();
    };
    const newPage = () => { doc.addPage(); y = TOP; pageHeader(); };
    const ensure = (space: number) => { if (y + space > bottom + 0.01 && y > TOP) newPage(); };
    pageHeader();

    // Measure Unicode word boundaries, with grapheme fallback for oversized tokens.
    // Prefer sentence/paragraph ends when this still uses most of the available space.
    const prefixThatFits = (copy: string, available: number, size: number, area: number) => {
      const fit = (ends: number[]) => {
        let lo = 0, hi = ends.length - 1, best = 0;
        while (lo <= hi) {
          const mid = (lo + hi) >>> 1;
          if (height(copy.slice(0, ends[mid]), size, area) <= available + 0.01) { best = ends[mid]; lo = mid + 1; }
          else hi = mid - 1;
        }
        return best;
      };
      const boundaries = Array.from(new Intl.Segmenter("ko", { granularity: "word" }).segment(copy), item => item.index + item.segment.length);
      let end = fit(boundaries);
      if (!end) end = fit(Array.from(new Intl.Segmenter("ko", { granularity: "grapheme" }).segment(copy), item => item.index + item.segment.length));
      const preferred = [...copy.slice(0, end).matchAll(/\n[ \t]*\n|[.!?。！？](?:[”」"])?\s+/gu)].map(match => match.index! + match[0].length).pop();
      if (preferred && height(copy.slice(0, preferred), size, area) >= available * 0.65) end = preferred;
      return end;
    };
    const block = (copy: string, settings: BlockOptions = {}) => {
      if (!copy) return;
      const { title, size = BODY, color = INK, shaded = false, after = 0, keepWithPrevious = false } = settings;
      const padding = shaded ? 13 : 0, area = width - padding * 2;
      let rest = copy, continued = false;
      while (rest) {
        const label = title ? title + (continued ? " · 계속" : "") : continued ? section + " · 계속" : "";
        const labelHeight = label ? height(label, 11.5, area) + LABEL_GAP : 0;
        const overhead = padding * 2 + labelHeight, total = height(rest, size, area) + overhead;
        // Do not carry a very tall prose block wholesale and strand half a page.
        if (total + after <= capacity * 0.6 && !(keepWithPrevious && !continued)) ensure(total + after);
        else ensure(overhead + height("가\n가", size, area) + after);
        const available = bottom - y - overhead - after;
        const end = height(rest, size, area) <= available + 0.01 ? rest.length : prefixThatFits(rest, available, size, area);
        if (!end) { newPage(); continue; }
        const part = rest.slice(0, end), cardHeight = overhead + height(part, size, area);
        if (shaded) doc.roundedRect(MARGIN, y, width, cardHeight, 7).fill(MINT);
        if (label) draw(label, MARGIN + padding, y + padding, area, 11.5, GREEN);
        draw(part, MARGIN + padding, y + padding + labelHeight, area, size, color);
        y += cardHeight + BLOCK_GAP;
        rest = rest.slice(end);
        if (!rest.trim()) break;
        continued = true;
        newPage();
      }
    };
    const paragraph = (copy: string, size = BODY, color = INK) => block(copy, { size, color });
    const heading = (title: string, firstContent = 65) => {
      ensure(height(title, 16) + HEADING_SPACE + firstContent);
      section = title;
      doc.moveTo(MARGIN, y + 3).lineTo(MARGIN + width, y + 3).strokeColor(LINE).lineWidth(0.7).stroke();
      y += 13;
      draw(title, MARGIN, y, width, 16, GREEN);
      y += height(title, 16) + 9;
    };
    const feedbackGroup = (title: string, items: string[]) => {
      items.forEach((item, index) => item.split(/\n[ \t]*\n/u).forEach((part, paragraphIndex) => block(part, {
        title: paragraphIndex === 0 ? title + (items.length > 1 ? " " + (index + 1) : "") : undefined,
      })));
    };
    const bar = (title: string, score: number | null, meaning?: string) => {
      const descriptionHeight = meaning ? height(meaning, 9) + 5 : 0;
      ensure(41 + descriptionHeight);
      draw(title, MARGIN, y, width - 85, 11);
      doc.fontSize(11).fillColor(score === null ? MUTED : GREEN).text(value(score), MARGIN + width - 85, y, { width: 85, align: "right", lineBreak: false });
      if (score !== null) {
        doc.roundedRect(MARGIN, y + 22, width, 4, 2).fill(LINE);
        if (score > 0) doc.rect(MARGIN, y + 22, width * Math.min(100, score) / 100, 4).fill(GREEN);
      }
      y += score === null ? 24 : 32;
      if (meaning) { draw(meaning, MARGIN, y, width, 9, MUTED); y += descriptionHeight; }
      y += 6;
    };
    const stats = (items: Array<{ label: string; display: string }>) => {
      for (let start = 0; start < items.length; start += 2) {
        const row = items.slice(start, start + 2), cell = (width - 14) / 2;
        const rowHeight = Math.max(...row.map(item => height(item.label, 10, cell - 24) + height(item.display, 17, cell - 24))) + 32;
        ensure(rowHeight + 8);
        row.forEach((item, index) => {
          const x = MARGIN + index * (cell + 14);
          doc.roundedRect(x, y, cell, rowHeight, 6).fill(MINT);
          draw(item.label, x + 12, y + 10, cell - 24, 10, MUTED);
          draw(item.display, x + 12, y + 15 + height(item.label, 10, cell - 24), cell - 24, 17, GREEN);
        });
        y += rowHeight + 8;
      }
    };

    paragraph("AI 면접 분석 보고서", 25);
    paragraph(report.title, 14);
    paragraph(report.dateTime + "\n" + report.interviewType + " · " + report.status, 9.5, MUTED);
    if (report.sourceName) paragraph("원본 파일  " + report.sourceName, 9, MUTED);
    if (report.generatedByRules) paragraph("저장된 기본 발화 분석 결과가 포함된 보고서입니다.", 9, MUTED);
    heading("01. 면접 종합 평가", 138);
    const totalLabel = report.scores.overall === null ? report.scores.state === "hidden" ? report.status : "산출 불가" : value(report.scores.overall);
    block(totalLabel, { title: "종합 점수 · 100점 만점", shaded: true, size: report.scores.overall === null ? 24 : 37, color: GREEN });
    report.scores.domains.forEach(domain => bar(domain.label + " 점수", domain.score));
    paragraph(report.scores.message, 9, MUTED);
    report.scores.domains.filter(domain => domain.state !== "included").forEach(domain => paragraph(domain.label + " · " + domain.reason, 9, MUTED));
    block(report.summary || "저장된 종합 평가가 없습니다.", { title: "종합 평가" });
    feedbackGroup("잘한 점", report.strengths.length ? report.strengths : ["저장된 강점 피드백이 없습니다."]);
    feedbackGroup("개선할 점", report.improvements.length ? report.improvements : ["저장된 개선 피드백이 없습니다."]);

    heading("02. 역량 및 말하기 습관", 90);
    paragraph("역량별 분석 · 각 항목 100점 만점. 미측정 항목은 0점과 구분합니다.", 9, MUTED);
    const meanings: Record<string, string> = {
      relevance: "질문의 의도와 답변 내용의 연결", structure: "결론과 근거, 경험을 전개하는 순서",
      specificity: "행동과 결과를 뒷받침하는 구체적인 사례", delivery: "답변에서 핵심을 명확하게 전달하는 정도",
      fluency: "말의 흐름과 이어지는 표현", speakingPace: "발화 속도에 대한 기존 분석 점수",
    };
    report.competencies.forEach(metric => bar(metric.label, metric.score, meanings[metric.key]));
    heading("음성 및 말하기 습관", 100);
    stats([
      { label: "음성 점수 / 100점", display: value(report.scores.domains.find(domain => domain.key === "voice")?.score ?? null) },
      { label: "말하기 속도", display: report.speech.spm === null ? "미측정" : report.speech.spm + " SPM" },
      { label: "필러워드 총횟수", display: report.speech.fillerAvailable && report.speech.fillerCount !== null ? report.speech.fillerCount + "회" : "미측정" },
      { label: "침묵 시간 합계", display: report.speech.silenceSeconds === null ? "미측정" : report.speech.silenceSeconds + "초" },
    ]);
    paragraph("SPM: 발화 시간 1분당 한국어 음절 수. 필러워드: 분석된 추임새 횟수. 침묵 시간: 분석된 무음 구간의 합계(초).", 9, MUTED);
    if (report.speech.fillerStatus === "text_only") paragraph("필러워드는 텍스트 기준 분석입니다.", 9, MUTED);
    if (report.speech.fillers.length) paragraph(report.speech.fillers.map(item => item.word + " " + item.count + "회").join(" · "));
    if (report.speech.speedFeedback.length) block(report.speech.speedFeedback.join("\n"), { title: "말하기 속도 해석" });
    block(report.speech.feedback || "저장된 음성 피드백이 없습니다.", { title: "음성 피드백" });
    heading("비언어 관찰", 75);
    if (report.nonverbal.available) {
      report.nonverbal.metrics.forEach(metric => bar(metric.label, metric.score));
      block(report.nonverbal.feedback || "별도의 비언어 설명형 피드백은 저장되어 있지 않습니다.", { title: "저장된 관찰 해석" });
      paragraph("표정·시선·머리·자세·제스처는 저장된 관찰 지표입니다. 감정, 자신감, 성격을 직접 측정하거나 단정하지 않습니다.", 9, MUTED);
    } else paragraph(report.nonverbal.message, BODY, MUTED);

    heading("03. 질문별 면접 피드백", report.questions.length ? 135 : 30);
    if (!report.questions.length) paragraph("저장된 질문과 답변이 없습니다.", BODY, MUTED);
    report.questions.forEach((question, position) => {
      questionContext = "질문 " + String(question.index).padStart(2, "0") + " · 피드백 계속";
      if (position) { ensure(150); y += 10; }
      const questionLabel = "질문 " + String(question.index).padStart(2, "0") + "  ·  질문 점수 " + value(question.score);
      const answer = question.answer || "저장된 실제 답변이 없습니다.";
      const leadHeight = height(question.question, 13) + height(questionLabel, 11.5) + LABEL_GAP + BLOCK_GAP;
      const answerHeight = height(answer, BODY, width - 26) + height("실제 답변", 11.5, width - 26) + 26 + LABEL_GAP + BLOCK_GAP;
      if (leadHeight + answerHeight <= capacity) ensure(leadHeight + answerHeight);
      block(question.question, { title: questionLabel, size: 13, after: 90 });
      block(answer, { title: "실제 답변", shaded: true, keepWithPrevious: true });
      feedbackGroup("답변 평가", question.feedback);
      feedbackGroup("잘한 점", question.strengths);
      feedbackGroup("개선할 점", question.improvements);
      feedbackGroup("수정 예시·코칭", question.coaching);
      if (!question.feedback.length && !question.strengths.length && !question.improvements.length && !question.coaching.length) paragraph("저장된 질문별 피드백이 없습니다.", 9, MUTED);
      question.followUps.forEach(followUp => {
        block(followUp.question, { title: "추가 질문", after: 90 });
        block(followUp.skipped ? "이 추가 질문은 건너뛰었습니다." : followUp.answer || "저장된 추가 답변이 없습니다.", { title: "추가 답변", shaded: true, keepWithPrevious: true });
        if (followUp.feedback) block(followUp.feedback, { title: "추가 질문 평가" });
      });
    });
    if (report.nextActions.length) {
      questionContext = "";
      const guideHeight = height("04. 다음 면접 연습 가이드", 16) + HEADING_SPACE + report.nextActions.reduce((sum, item) => sum + height("연습 01", 11.5) + LABEL_GAP + height(item) + BLOCK_GAP, 0);
      if (guideHeight <= capacity) ensure(guideHeight);
      heading("04. 다음 면접 연습 가이드", Math.min(height(report.nextActions[0]) + height("연습 01", 11.5) + LABEL_GAP + BLOCK_GAP, 90));
      report.nextActions.forEach((item, index) => block(item, { title: "연습 " + String(index + 1).padStart(2, "0") }));
    }
    const pages = doc.bufferedPageRange();
    for (let i = pages.start; i < pages.start + pages.count; i++) {
      doc.switchToPage(i);
      const savedBottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc.moveTo(MARGIN, doc.page.height - 47).lineTo(MARGIN + width, doc.page.height - 47).strokeColor(LINE).lineWidth(0.6).stroke();
      doc.fontSize(8).fillColor(MUTED).text("RE:VIEW · " + report.code + " · " + INTERVIEW_REPORT_TEMPLATE_VERSION + "     " + (i + 1) + " / " + pages.count, MARGIN, doc.page.height - 34, { width, align: "right", lineBreak: false });
      doc.page.margins.bottom = savedBottom;
    }
    doc.end();
  } catch (error) { doc.destroy(error instanceof Error ? error : new Error("PDF generation failed")); }
  return completed;
}
