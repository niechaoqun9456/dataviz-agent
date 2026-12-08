/** The DeepSeek client, shared by the CLI and the web app. */
import OpenAI from 'openai';

export const MODEL = process.env.DEEPSEEK_MODEL ?? 'deepseek-flash';

/** DeepSeek's API is OpenAI-compatible, so the OpenAI SDK works with a different base URL. */
export function createClient(): OpenAI {
  if (!process.env.DEEPSEEK_API_KEY) {
    throw new Error('DEEPSEEK_API_KEY is not set. Copy .env.example to .env and add your key.');
  }
  return new OpenAI({ apiKey: process.env.DEEPSEEK_API_KEY, baseURL: 'https://api.deepseek.com' });
}
