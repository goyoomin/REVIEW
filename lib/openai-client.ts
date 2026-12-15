import OpenAI from "openai";
import { getOpenAIApiKey } from "@/lib/config/openai";

// Same server-side client and credentials for feedback and answer coaching.
export const feedbackAIClient = new OpenAI({ apiKey: getOpenAIApiKey() });
