export interface ScenarioLearningContent {
  kind: 'scenario';
  id: string;
  version: string;
  title: string;
  fingerprint: `sha256-${string}`;
  entry: 'content/scenario.json';
}

/** Implemented kinds today; future kinds extend this union without changing host/package lifecycle. */
export type LearningContent = ScenarioLearningContent;

export interface LearningContentHandler<
  TContent extends LearningContent = LearningContent,
  TResult = unknown,
> {
  kind: TContent['kind'];
  load(content: TContent): Promise<TResult>;
}

export function resolveLearningContentHandler<TResult>(
  content: { kind: string },
  handlers: readonly LearningContentHandler<LearningContent, TResult>[]
): LearningContentHandler<LearningContent, TResult> {
  const handler = handlers.find((candidate) => candidate.kind === content.kind);
  if (!handler) throw new Error(`Unsupported learning content kind: ${content.kind}`);
  return handler;
}
