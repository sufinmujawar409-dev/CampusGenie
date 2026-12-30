import { env } from '../config/env';
import { getRepository } from '../repositories';
import { PersonalNoteEntity } from '../types/domain';
import { AppError } from '../utils/apiResponse';
import { mapAiError, withAiRetry } from './aiErrors';
import { getGeminiClient, resolveGenerationModel } from './geminiClient';
import { buildNotesSystemInstruction } from './systemPrompt';

export interface NoteAssistResult {
  result: string;
  model: string;
  isOfficialSource: false;
  citations: [];
}

/**
 * Generates a summary or explanation strictly from a single verified-owner personal note.
 * Personal notes are wrapped as untrusted data and NEVER mixed into official RAG sources.
 */
export async function assistWithPersonalNote(params: {
  note: PersonalNoteEntity;
  mode: 'summarize' | 'explain';
}): Promise<NoteAssistResult> {
  const ai = getGeminiClient();
  const modelConfig = await getRepository().getModelConfig();
  const model = resolveGenerationModel(modelConfig.notesModel);
  const systemInstruction = buildNotesSystemInstruction(params.mode);

  const safeNotePayload = JSON.stringify(
    {
      title: params.note.title,
      subject: params.note.subject,
      tags: params.note.tags,
      content: params.note.content,
    },
    null,
    2,
  );

  const userPrompt = [
    params.mode === 'summarize'
      ? 'Summarize the private personal study note below.'
      : 'Explain the concepts in the private personal study note below in simple steps.',
    '<student_personal_note>',
    safeNotePayload,
    '</student_personal_note>',
  ].join('\n');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('AI request timed out')), env.aiRequestTimeoutMs);

  try {
    const interaction = await withAiRetry(
      () =>
        ai.interactions.create(
          {
            model,
            input: userPrompt,
            system_instruction: systemInstruction,
            generation_config: { thinking_level: 'minimal' },
            store: false,
          },
          { signal: controller.signal },
        ),
      { signal: controller.signal },
    );

    const text = (interaction.output_text ?? '').trim();
    if (!text) {
      throw new AppError(502, 'INVALID_AI_OUTPUT', 'Gemini returned an empty note response.');
    }

    return {
      result: text,
      model,
      isOfficialSource: false,
      citations: [],
    };
  } catch (err) {
    throw mapAiError(err);
  } finally {
    clearTimeout(timer);
  }
}
