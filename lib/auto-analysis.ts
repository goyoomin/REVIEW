export type LiveAutoAnalysisInput = {
  isLiveRecord: boolean;
  hasTranscript: boolean;
  hasVideo: boolean;
  hasFeedback: boolean;
  hasNonverbal: boolean;
};

export function getLiveAutoAnalysisPlan(input: LiveAutoAnalysisInput) {
  if (!input.isLiveRecord || !input.hasTranscript) {
    return { feedback: false, nonverbal: false };
  }

  return {
    feedback: !input.hasFeedback,
    nonverbal: input.hasVideo && !input.hasNonverbal,
  };
}
