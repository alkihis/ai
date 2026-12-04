/**
 * Tools loaded on demand: the provider options of an agent function's tool definition (Anthropic's `deferLoading`),
 * and tools the provider runs (Anthropic's tool search). Fake models, and the Anthropic provider on a fake `fetch`.
 */
import { anthropic, createAnthropic } from '@ai-sdk/anthropic';
import { Injectable } from '@nestjs/common';
import type { TestingModule } from '@nestjs/testing';
import { tool, type LanguageModel } from 'ai';
import * as z from 'zod';
import { AgentFunction, AiConfigurationError, AiTools } from '../lib/index.js';
import { FakeModel } from '../lib/testing/index.js';
import { createAi } from './support/module.js';

@Injectable()
class OrderTools {
  readonly found: string[] = [];

  @AgentFunction({
    name: 'find-order',
    description: 'Find an order by its id',
    inputSchema: z.object({ orderId: z.string() }),
    providerOptions: { anthropic: { deferLoading: true } },
  })
  find({ orderId }: { orderId: string }) {
    this.found.push(orderId);
    return { orderId, status: 'shipped' };
  }

  @AgentFunction({ name: 'list-orders', description: 'List the latest orders' })
  list() {
    return [];
  }
}

/** A Messages API answer. */
function anthropicMessage(content: unknown[], stopReason: string) {
  return new Response(
    JSON.stringify({
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      model: 'claude-haiku-5-5',
      content,
      stop_reason: stopReason,
      stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 10 },
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

describe('tools loaded on demand', () => {
  let moduleRef: TestingModule | undefined;

  afterEach(async () => {
    await moduleRef?.close();
    moduleRef = undefined;
  });

  describe("an agent function's providerOptions", () => {
    it('reach the provider with its tool definition, and only its own', async () => {
      const model = new FakeModel(['Hello']);
      const { moduleRef: ref, ai } = await createAi({ models: { default: model } }, { providers: [OrderTools] });
      moduleRef = ref;

      await ai.generateText({ prompt: 'Where is my order?', tools: [OrderTools] });

      expect(model.lastCall!.options.tools).toEqual([
        expect.objectContaining({ type: 'function', name: 'find-order', providerOptions: { anthropic: { deferLoading: true } } }),
        expect.not.objectContaining({ providerOptions: expect.anything() }),
      ]);
    });

    it('are part of the `ai` tools of select(), for code that calls `ai` itself', async () => {
      const { moduleRef: ref } = await createAi({ models: { default: new FakeModel() } }, { providers: [OrderTools] });
      moduleRef = ref;

      const tools = moduleRef.get(AiTools).select([OrderTools]);

      expect(tools['find-order']).toMatchObject({ providerOptions: { anthropic: { deferLoading: true } } });
      expect(tools['list-orders']).not.toHaveProperty('providerOptions');
    });
  });

  describe('providerTools', () => {
    it('are offered next to the agent functions', async () => {
      const model = new FakeModel(['Hello']);
      const { moduleRef: ref, ai } = await createAi({ models: { default: model } }, { providers: [OrderTools] });
      moduleRef = ref;

      await ai.generateText({
        prompt: 'Where is my order?',
        tools: ['find-order'],
        providerTools: { toolSearch: anthropic.tools.toolSearchBm25_20251119() },
      });

      expect(model.lastCall!.tools).toEqual(['find-order', 'toolSearch']);
      expect(model.lastCall!.options.tools).toContainEqual(
        expect.objectContaining({ type: 'provider', id: 'anthropic.tool_search_bm25_20251119', name: 'toolSearch' }),
      );
    });

    it('may come without agent functions', async () => {
      const model = new FakeModel(['Hello']);
      const { moduleRef: ref, ai } = await createAi({ models: { default: model } });
      moduleRef = ref;

      await ai.generateText({ prompt: 'Hi', providerTools: { toolSearch: anthropic.tools.toolSearchRegex_20251119() } });

      expect(model.lastCall!.tools).toEqual(['toolSearch']);
    });

    it('refuse a tool the application would run, and a name an agent function has', async () => {
      const model = new FakeModel(['Hello']);
      const { moduleRef: ref, ai } = await createAi({ models: { default: model } }, { providers: [OrderTools] });
      moduleRef = ref;

      const own = tool({ description: 'Runs here', inputSchema: z.object({}), execute: async () => 'done' });
      await expect(ai.generateText({ prompt: 'Hi', providerTools: { own } as never })).rejects.toThrow(AiConfigurationError);
      await expect(ai.generateText({ prompt: 'Hi', providerTools: { own } as never })).rejects.toThrow(
        '`providerTools` takes tools the provider runs, and "own" is not one.',
      );
      // Provider-defined, run by the application: an agent function's job.
      const bash = anthropic.tools.bash_20250124({ execute: async () => '' });
      await expect(ai.generateText({ prompt: 'Hi', providerTools: { bash } as never })).rejects.toThrow('"bash" is not one');
      await expect(
        ai.generateText({
          prompt: 'Hi',
          tools: ['find-order'],
          providerTools: { 'find-order': anthropic.tools.toolSearchBm25_20251119() },
        }),
      ).rejects.toThrow('"find-order" is both an agent function in `tools` and a provider tool.');
      await expect(ai.generateText({ prompt: 'Hi', providerTools: [] as never })).rejects.toThrow(
        '`providerTools` maps names to tools the provider runs',
      );
      expect(model.calls).toEqual([]);
    });
  });

  it("with Anthropic: sends the deferred agent functions and the tool search, and runs what the model finds", async () => {
    const requests: Array<Record<string, any>> = [];
    const answers = [
      anthropicMessage(
        [
          { type: 'server_tool_use', id: 'srvtoolu_1', name: 'tool_search_tool_bm25', input: { query: 'order status' } },
          {
            type: 'tool_search_tool_result',
            tool_use_id: 'srvtoolu_1',
            content: {
              type: 'tool_search_tool_search_result',
              tool_references: [{ type: 'tool_reference', tool_name: 'find-order' }],
            },
          },
          { type: 'tool_use', id: 'toolu_1', name: 'find-order', input: { orderId: 'ord_1' } },
        ],
        'tool_use',
      ),
      anthropicMessage([{ type: 'text', text: 'Your order has shipped.' }], 'end_turn'),
    ];
    const provider = createAnthropic({
      apiKey: 'test',
      fetch: async (_url, init) => {
        requests.push(JSON.parse(String(init!.body)));
        return answers.shift()!;
      },
    });
    // As a LanguageModel: the provider may be built on a newer @ai-sdk/provider than the `ai` installed.
    const { moduleRef: ref, ai } = await createAi(
      { models: { default: provider('claude-haiku-5-5') as unknown as LanguageModel } },
      { providers: [OrderTools] },
    );
    moduleRef = ref;

    const result = await ai.generateText({
      prompt: 'Where is order ord_1?',
      tools: [OrderTools],
      providerTools: { toolSearch: anthropic.tools.toolSearchBm25_20251119() },
    });

    expect(result.text).toBe('Your order has shipped.');
    expect(moduleRef.get(OrderTools).found).toEqual(['ord_1']);
    expect(requests).toHaveLength(2);
    expect(requests[0]!.tools).toEqual([
      expect.objectContaining({ name: 'find-order', defer_loading: true }),
      expect.not.objectContaining({ defer_loading: expect.anything() }),
      { type: 'tool_search_tool_bm25_20251119', name: 'tool_search_tool_bm25' },
    ]);
    // The next model call carries the search and its result back, with the deferred tools still defined.
    expect(requests[1]!.tools).toEqual(requests[0]!.tools);
    const [, assistant, toolResults] = requests[1]!.messages;
    expect(assistant.content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'server_tool_use', id: 'srvtoolu_1', name: 'tool_search_tool_bm25' }),
        expect.objectContaining({ type: 'tool_search_tool_result', tool_use_id: 'srvtoolu_1' }),
        expect.objectContaining({ type: 'tool_use', id: 'toolu_1', name: 'find-order' }),
      ]),
    );
    expect(toolResults.content).toEqual([expect.objectContaining({ type: 'tool_result', tool_use_id: 'toolu_1' })]);
  });
});
