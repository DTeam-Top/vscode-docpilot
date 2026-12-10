import { Prompts } from './prompts';

/**
 * Returns the bare Mermaid source from a model answer. Models wrap it in a ```mermaid fence,
 * a bare ``` fence, or nothing at all; a stray fence left in breaks rendering wherever the
 * result is shown inside another ```mermaid block (chat, exported markdown).
 */
export function extractMermaid(text: string): string {
  const fenced = text.match(/```[ \t]*(?:mermaid)?[ \t]*\r?\n([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : text;
  // An unclosed or leftover fence line at either end
  return body
    .trim()
    .replace(/^```[^\n]*\n?/, '')
    .replace(/\n?```$/, '')
    .trim();
}

export interface ProcessingStrategy {
  getPrompt(type: 'singleChunk' | 'chunk' | 'consolidation' | 'fallback', ...args: any[]): string;
  formatResult(result: string, type: 'mindmap' | 'summary'): string;
}

export class SummarizationStrategy implements ProcessingStrategy {
  getPrompt(type: 'singleChunk' | 'chunk' | 'consolidation' | 'fallback', ...args: any[]): string {
    switch (type) {
      case 'singleChunk':
        return Prompts.summarize.singleChunk(args[0], args[1]);
      case 'chunk':
        return Prompts.summarize.chunk(args[0], args[1]);
      case 'consolidation':
        return Prompts.summarize.consolidation(args[0], args[1], args[2]);
      case 'fallback':
        return Prompts.summarize.fallback(args[0]);
    }
  }

  formatResult(result: string): string {
    return result.trim();
  }
}

export class MindmapStrategy implements ProcessingStrategy {
  getPrompt(type: 'singleChunk' | 'chunk' | 'consolidation' | 'fallback', ...args: any[]): string {
    switch (type) {
      case 'singleChunk':
        return Prompts.mindmap.singleChunk(args[0], args[1]);
      case 'chunk':
        return Prompts.mindmap.chunk(args[0], args[1]);
      case 'consolidation':
        return Prompts.mindmap.consolidation(args[0], args[1], args[2]);
      case 'fallback':
        return Prompts.mindmap.fallback(args[0]);
    }
  }

  formatResult(result: string): string {
    return extractMermaid(result);
  }
}
