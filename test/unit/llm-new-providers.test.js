/**
 * Verifies all newly added OpenAI-compatible LLM providers (Moonshot, GLM,
 * Qwen, xAI, Mistral, Groq, Together AI, Doubao, Fireworks AI, Perplexity,
 * NVIDIA NIM) are wired consistently across LLMConfigManager, ConfigManager,
 * ProviderConnectionTests, ProviderModelCatalog, and index.html, with no
 * Anthropic/Claude provider present.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const LLMConfigManager = require('../../src/renderer/modules/LLMConfigManager.js');
const ProviderModelCatalog = require('../../src/renderer/modules/llm/ProviderModelCatalog.js');
const configManagerSrc = fs.readFileSync(path.join(process.cwd(), 'src/renderer/modules/ConfigManager.js'), 'utf-8');
// eslint-disable-next-line no-new-func
const ConfigManager = new Function(`${configManagerSrc}\nreturn ConfigManager;`)();

const NEW_PROVIDERS = [
  { key: 'moonshot', defaultBaseUrl: 'https://api.moonshot.cn/v1', model: 'kimi-k2.5' },
  { key: 'glm', defaultBaseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4.6' },
  { key: 'qwen', defaultBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen3.5-plus' },
  { key: 'xai', defaultBaseUrl: 'https://api.x.ai/v1', model: 'grok-4' },
  { key: 'mistral', defaultBaseUrl: 'https://api.mistral.ai/v1', model: 'mistral-large-latest' },
  { key: 'groq', defaultBaseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile' },
  {
    key: 'together',
    defaultBaseUrl: 'https://api.together.xyz/v1',
    model: 'meta-llama/Llama-4-Maverick-17B-128E-Instruct-FP8',
  },
  { key: 'doubao', defaultBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3', model: 'doubao-seed-1-6-250615' },
  {
    key: 'fireworks',
    defaultBaseUrl: 'https://api.fireworks.ai/inference/v1',
    model: 'accounts/fireworks/models/deepseek-v3p1',
  },
  { key: 'perplexity', defaultBaseUrl: 'https://api.perplexity.ai', model: 'sonar-pro' },
  { key: 'nvidia', defaultBaseUrl: 'https://integrate.api.nvidia.com/v1', model: 'meta/llama-3.3-70b-instruct' },
];

const cap = key => key.charAt(0).toUpperCase() + key.slice(1);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Additional OpenAI-compatible LLM providers', () => {
  const html = fs.readFileSync(path.join(process.cwd(), 'src/renderer/index.html'), 'utf-8');
  const defaultConfig = ConfigManager.prototype.getDefaultConfig();

  it('never registers Anthropic/Claude as a provider', () => {
    const manager = new LLMConfigManager({}, null);
    expect(manager.providers.anthropic).toBeUndefined();
    expect(defaultConfig.llm.providers.anthropic).toBeUndefined();
    expect(html).not.toContain('data-provider="anthropic"');
  });

  it.each(NEW_PROVIDERS)(
    'registers $key across config, catalog, and settings markup',
    ({ key, defaultBaseUrl, model }) => {
      const manager = new LLMConfigManager({}, null);
      expect(manager.providers[key]).toMatchObject({ baseUrl: defaultBaseUrl, model, enabled: false });
      expect(defaultConfig.llm.providers[key]).toMatchObject({ baseUrl: defaultBaseUrl, model, enabled: false });

      const req = manager.buildModelListRequest(key, { apiKey: 'sk-test' });
      expect(req).toEqual({
        url: `${defaultBaseUrl}/models`,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer sk-test' },
      });

      const C = cap(key);
      expect(html).toContain(`data-provider="${key}"`);
      expect(html).toContain(`id="${key}-config"`);
      expect(html).toContain(`id="${key}Enabled"`);
      expect(html).toContain(`id="${key}ApiKey"`);
      expect(html).toContain(`id="paste${C}ApiKeyBtn"`);
      expect(html).toContain(`id="${key}BaseUrl"`);
      expect(html).toContain(`id="${key}Model"`);
      expect(html).toContain(`id="refresh${C}ModelsBtn"`);
      expect(html).toContain(`id="${key}ModelsStatus"`);
      expect(html).toContain(`id="${key}ModelOtherGroup"`);
      expect(html).toContain(`id="${key}ModelOther"`);
      expect(html).toContain(`id="${key}EnabledModels"`);
      expect(html).toContain(`id="save${C}ProviderBtn"`);
      expect(html).toContain(`<option value="${key}">`);
    }
  );

  it.each(NEW_PROVIDERS)(
    'runs connection test with default baseUrl fallback for $key',
    async ({ key, defaultBaseUrl, model }) => {
      const calls = [];
      vi.stubGlobal('fetch', async (url, init) => {
        calls.push({ url, init });
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          json: async () => ({ choices: [{ message: { content: 'ok' } }] }),
          text: async () => '',
        };
      });

      const manager = new LLMConfigManager({}, { get: (_k, fallback) => fallback });
      const result = await manager.makeTestRequest(key, { apiKey: 'sk-test', model });

      expect(result).toEqual({ success: true });
      expect(calls[0].url).toBe(`${defaultBaseUrl}/chat/completions`);
      expect(calls[0].init.headers.Authorization).toBe('Bearer sk-test');
    }
  );

  it('clamps temperature to 1 for Moonshot and GLM', () => {
    const manager = new LLMConfigManager({}, { get: (_k, fallback) => fallback });
    expect(manager.getRequestTemperature({ temperatureOverride: 1.5 }, 'moonshot')).toBe(1);
    expect(manager.getRequestTemperature({ temperatureOverride: 1.5 }, 'glm')).toBe(1);
    expect(manager.getRequestTemperature({ temperatureOverride: 1.5 }, 'xai')).toBe(1.5);
  });

  it('recognizes vision capabilities for newly added multimodal models', () => {
    const mockManager = { providers: {}, getProviderCredentialFingerprint: () => 'fp' };
    expect(ProviderModelCatalog.supportsVision(mockManager, 'moonshot', 'kimi-k2.5')).toBe(true);
    expect(ProviderModelCatalog.supportsVision(mockManager, 'glm', 'glm-4.5v')).toBe(true);
    expect(ProviderModelCatalog.supportsVision(mockManager, 'qwen', 'qwen-vl-max')).toBe(true);
    expect(ProviderModelCatalog.supportsVision(mockManager, 'xai', 'grok-4')).toBe(true);
    expect(ProviderModelCatalog.supportsVision(mockManager, 'xai', 'grok-2-vision-1212')).toBe(true);
    expect(ProviderModelCatalog.supportsVision(mockManager, 'mistral', 'pixtral-large-latest')).toBe(true);
    expect(ProviderModelCatalog.supportsVision(mockManager, 'doubao', 'doubao-seed-1-6-250615')).toBe(true);
  });
});
