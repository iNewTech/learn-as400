import type manifestJson from '@/content/ai-track.json';
import type { RevisionBite } from '../quick-revision';

export type AiManifest = typeof manifestJson;
export type AiManifestUnit = AiManifest['units'][number];
export type AiCapstone = AiManifest['track']['capstone'];

export type AiLink = { label: string; url: string };
export type AiReference = { label: string; url: string; why: string };
export type AiDeeperLink = { label: string; url: string; why?: string };
export type AiCompare = {
  label: string;
  left: { label: string; code: string };
  right: { label: string; code: string };
  note?: string;
};
export type AiDiagram = {
  type: 'loop' | 'lanes' | 'layers' | 'ladder';
  label: string;
  caption?: string;
  nodes: string[];
};
export type AiSection = {
  id: string;
  heading: string;
  summary: string;
  paragraphs: string[];
  bullets?: string[];
  callout?: { label: string; text: string };
  code?: string;
  codeLabel?: string;
  codeNote?: string;
  compare?: AiCompare;
  flow?: string[];
  flowLabel?: string;
  diagram?: AiDiagram;
  ibmiLens?: { title: string; text: string };
  links?: AiLink[];
};
export type AiQuizVariant = { id: string; question: string; code?: string; options: string[] };
export type AiQuizSlot = { id: string; sectionId: string; variants: AiQuizVariant[] };
export type AiUnit = {
  id: string;
  intro: string;
  outcomes: string[];
  takeaways: string[];
  sections: AiSection[];
  tryIt: { title: string; steps: string[]; check: string };
  references: AiReference[];
  goDeeper?: AiDeeperLink[];
  hinglish?: string;
  revision: RevisionBite;
  quiz: { slots: AiQuizSlot[] };
};
