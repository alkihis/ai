import * as ai from '@nestjs/ai';
import { AiTextStream, type AiEmbeddingModels, type AiModels, type AiService, type AiTools } from '@nestjs/ai';
import type { AiAgents } from '@nestjs/ai/workflows';

// Compile-time checks against the built declarations in `dist`, as a consumer
// sees them. Verified by `tsc -p tests/declarations` after `npm run build`.

// What the package marks as internal is not in its declarations.
export function internals(service: AiService, models: AiModels, embeddings: AiEmbeddingModels, tools: AiTools, agents: AiAgents) {
  // @ts-expect-error internal: one step of a durable run
  service.callModel;
  // @ts-expect-error internal
  models.injected;
  // @ts-expect-error internal
  models.resolve;
  // @ts-expect-error internal
  embeddings.resolve;
  // @ts-expect-error internal: how a durable run continues
  agents.resume;
  // @ts-expect-error internal options of select() are not offered
  tools.select(['billing'], { onExecute() {} });
  // @ts-expect-error internal helper, no longer exported with the errors
  ai.describeModel;
  // @ts-expect-error a stream is built by AiService, never by hand
  new AiTextStream();

  tools.select(['billing'], { caller: {} });
  service.generateText;
  agents.run;
}
