/**
 * providerClients.ts — native LLM provider routing for 1qlik.
 *
 * Routes each request to the provider's own API based on the model ID prefix
 * (e.g. "openai/gpt-4o" → OpenAI, "anthropic/claude-3.5-sonnet" → Anthropic).
 *
 * All messages are kept in OpenAI-compatible format internally.
 * The Anthropic adapter converts to/from the Anthropic Messages API format.
 *
 * Supported providers
 * ─────────────────────────────────────────────────────────────────
 * openai      → api.openai.com           (OpenAI API key)
 * anthropic   → api.anthropic.com        (Anthropic API key)
 * google      → generativelanguage.googleapis.com  (Gemini API key)
 * groq        → api.groq.com             (Groq API key)
 * x-ai        → api.x.ai                 (xAI / Grok API key)
 * mistralai   → api.mistral.ai           (Mistral API key)
 * deepseek    → api.deepseek.com         (DeepSeek API key)
 * cohere      → api.cohere.com           (Cohere API key)
 * perplexity  → api.perplexity.ai        (Perplexity API key)
 * together    → api.together.xyz         (Together AI API key)
 * openrouter  → openrouter.ai            (OpenRouter API key — gateway for all others)
 * ollama      → localhost:11434          (no key required, runs locally)
 * azure       → {resource}.openai.azure.com  (Azure API key; endpoint configured in Settings)
 * vertexai    → aiplatform.googleapis.com    (GCP access token; endpoint configured in Settings)
 * bedrock     → bedrock-runtime.{region}.amazonaws.com  (accessKeyId::secretAccessKey; region in Settings)
 */

import * as https from 'node:https';
import * as http from 'node:http';
import * as crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';

// ── Canonical (OpenAI-format) types used as the internal wire format ──────────

export interface OAIToolDef {
  type: 'function';
  function: { name: string; description: string; parameters: object };
}

export interface OAIToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface OAIMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: OAIToolCall[];
  tool_call_id?: string;
}

export interface OAIResponse {
  choices?: Array<{
    message?: { role?: string; content?: string | null; tool_calls?: OAIToolCall[] };
    finish_reason?: string;
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  error?: { message?: string };
}

// ── Provider configuration ────────────────────────────────────────────────────

type ApiFormat = 'openai' | 'anthropic';

interface ProviderConfig {
  protocol: 'https' | 'http';
  host: string;
  port?: number;
  path: string;
  format: ApiFormat;
  /** false for providers that run locally without authentication (e.g. Ollama) */
  requiresApiKey: boolean;
  /** When true the full "provider/model" ID is passed to the API unchanged (used for OpenRouter) */
  keepFullModelId?: boolean;
  /** Custom auth scheme (default = Bearer token) */
  authScheme?: 'azure-api-key' | 'aws-sigv4' | 'bearer';
  /** Host and path are constructed from the user-configured endpoint at runtime */
  dynamicEndpoint?: boolean;
}

const PROVIDERS: Record<string, ProviderConfig> = {
  openai: {
    protocol: 'https', host: 'api.openai.com', path: '/v1/chat/completions',
    format: 'openai', requiresApiKey: true,
  },
  anthropic: {
    protocol: 'https', host: 'api.anthropic.com', path: '/v1/messages',
    format: 'anthropic', requiresApiKey: true,
  },
  google: {
    // Google exposes an OpenAI-compatible endpoint for Gemini models
    protocol: 'https', host: 'generativelanguage.googleapis.com',
    path: '/v1beta/openai/chat/completions',
    format: 'openai', requiresApiKey: true,
  },
  groq: {
    protocol: 'https', host: 'api.groq.com', path: '/openai/v1/chat/completions',
    format: 'openai', requiresApiKey: true,
  },
  'x-ai': {
    protocol: 'https', host: 'api.x.ai', path: '/v1/chat/completions',
    format: 'openai', requiresApiKey: true,
  },
  mistralai: {
    protocol: 'https', host: 'api.mistral.ai', path: '/v1/chat/completions',
    format: 'openai', requiresApiKey: true,
  },
  deepseek: {
    protocol: 'https', host: 'api.deepseek.com', path: '/v1/chat/completions',
    format: 'openai', requiresApiKey: true,
  },
  cohere: {
    // Cohere's OpenAI-compatibility endpoint
    protocol: 'https', host: 'api.cohere.com', path: '/compatibility/v1/chat/completions',
    format: 'openai', requiresApiKey: true,
  },
  perplexity: {
    protocol: 'https', host: 'api.perplexity.ai', path: '/chat/completions',
    format: 'openai', requiresApiKey: true,
  },
  together: {
    protocol: 'https', host: 'api.together.xyz', path: '/v1/chat/completions',
    format: 'openai', requiresApiKey: true,
  },
  openrouter: {
    // Universal gateway — accepts any model ID in "provider/model" format
    protocol: 'https', host: 'openrouter.ai', path: '/api/v1/chat/completions',
    format: 'openai', requiresApiKey: true,
  },
  ollama: {
    // Local Ollama server — no API key needed
    protocol: 'http', host: 'localhost', port: 11434, path: '/v1/chat/completions',
    format: 'openai', requiresApiKey: false,
  },
  azure: {
    // Azure OpenAI — host+path built from user-configured endpoint
    // Endpoint format: https://{resource}.openai.azure.com
    // API key: Azure API key (stored as normal, uses api-key header)
    protocol: 'https', host: 'placeholder.openai.azure.com',
    path: '/openai/deployments/placeholder/chat/completions?api-version=2024-12-01-preview',
    format: 'openai', requiresApiKey: true,
    authScheme: 'azure-api-key', dynamicEndpoint: true,
  },
  vertexai: {
    // Google Cloud Vertex AI — OpenAI-compatible endpoint
    // Endpoint format: https://us-central1-aiplatform.googleapis.com/v1/projects/{PROJECT}/locations/{REGION}/endpoints/openapi
    // API key: short-lived GCP access token (Bearer)
    protocol: 'https', host: 'us-central1-aiplatform.googleapis.com',
    path: '/v1/projects/placeholder/locations/us-central1/endpoints/openapi/chat/completions',
    format: 'openai', requiresApiKey: true,
    authScheme: 'bearer', dynamicEndpoint: true,
  },
  bedrock: {
    // AWS Bedrock — uses Sigv4 auth
    // Endpoint (region): e.g. "us-east-1"
    // API key: "accessKeyId::secretAccessKey" (combined secret)
    protocol: 'https', host: 'bedrock-runtime.us-east-1.amazonaws.com',
    path: '/model/placeholder/converse',
    format: 'openai', requiresApiKey: true,
    authScheme: 'aws-sigv4', dynamicEndpoint: true,
  },
};

// ── Public helpers ────────────────────────────────────────────────────────────

/** Extract provider ID from a model ID such as "openai/gpt-4o" → "openai". */
export function providerFromModelId(modelId: string): string {
  return modelId.includes('/') ? modelId.split('/')[0].toLowerCase() : '';
}

/** Whether a stored API key is required for this provider. */
export function providerRequiresApiKey(provider: string): boolean {
  return PROVIDERS[provider]?.requiresApiKey ?? true;
}

/**
 * Returns a human-readable string listing all supported providers.
 * Useful in error messages when an unknown provider is encountered.
 */
export function supportedProvidersList(): string {
  return Object.keys(PROVIDERS).join(', ');
}

// ── Main entry point ──────────────────────────────────────────────────────────

/**
 * Send a chat-completion request to the correct native provider endpoint.
 *
 * @param apiKey    The user's stored API key for this provider (may be empty for Ollama).
 * @param modelId   Full model ID including provider prefix, e.g. "openai/gpt-4o".
 * @param messages  Conversation history in OpenAI message format.
 * @param tools     Tool definitions in OpenAI function format.
 * @returns         Normalised OpenAI-format response.
 */
export function callProvider(
  apiKey: string,
  modelId: string,
  messages: OAIMessage[],
  tools: OAIToolDef[],
  endpoint?: string
): Promise<OAIResponse> {
  const provider = providerFromModelId(modelId);
  const config = PROVIDERS[provider];

  if (!config) {
    const supported = supportedProvidersList();
    return Promise.reject(
      new Error(
        `No direct integration for provider "${provider}". ` +
        `Supported providers: ${supported}. ` +
        `For other providers, pick a model whose ID starts with "openrouter/" and use your OpenRouter API key.`
      )
    );
  }

  // Strip the "provider/" prefix for native API calls (OpenRouter keeps the full ID)
  const nativeModelId = config.keepFullModelId ? modelId : modelId.slice(provider.length + 1);

  // ── Dynamic-endpoint providers ──
  if (config.dynamicEndpoint) {
    return callDynamicProvider(apiKey, nativeModelId, messages, tools, provider, config, endpoint ?? '');
  }

  if (config.format === 'anthropic') {
    return callAnthropic(apiKey, nativeModelId, messages, tools, config);
  }
  // Some OpenAI models (codex, o1/o3/o4 reasoning series) require /v1/responses
  if (provider === 'openai' && needsResponsesEndpoint(nativeModelId)) {
    return callOpenAiResponses(apiKey, nativeModelId, messages, tools);
  }
  return callOpenAiCompat(apiKey, nativeModelId, messages, tools, config);
}

// ── Dynamic endpoint providers (Azure, Vertex AI, Bedrock) ───────────────────

function callDynamicProvider(
  apiKey: string,
  model: string,
  messages: OAIMessage[],
  tools: OAIToolDef[],
  provider: string,
  config: ProviderConfig,
  endpoint: string
): Promise<OAIResponse> {
  if (provider === 'azure') {
    if (!endpoint) return Promise.reject(new Error('Azure endpoint not configured. Set it in Settings › Model.'));
    // endpoint = "https://myresource.openai.azure.com"
    const parsed = new URL(endpoint.startsWith('http') ? endpoint : `https://${endpoint}`);
    const azConfig: ProviderConfig = {
      protocol: 'https', host: parsed.hostname,
      path: `/openai/deployments/${model}/chat/completions?api-version=2024-12-01-preview`,
      format: 'openai', requiresApiKey: true,
    };
    const payload: Record<string, unknown> = { model, messages, max_tokens: 4096, temperature: 0.2 };
    if (tools.length > 0) { payload['tools'] = tools; payload['tool_choice'] = 'auto'; }
    const body = JSON.stringify(payload);
    const headers: Record<string, string> = {
      'api-key': apiKey,
      'Content-Type': 'application/json',
      'Content-Length': String(Buffer.byteLength(body)),
    };
    return request<OAIResponse>(azConfig, headers, body);
  }

  if (provider === 'vertexai') {
    if (!endpoint) return Promise.reject(new Error('Vertex AI endpoint not configured. Set it in Settings › Model.'));
    // endpoint = "https://us-central1-aiplatform.googleapis.com/v1/projects/MY-PROJECT/locations/us-central1/endpoints/openapi"
    const parsed = new URL(endpoint.startsWith('http') ? endpoint : `https://${endpoint}`);
    const vxConfig: ProviderConfig = {
      protocol: 'https', host: parsed.hostname,
      path: parsed.pathname + '/chat/completions',
      format: 'openai', requiresApiKey: true,
    };
    const payload: Record<string, unknown> = { model, messages, max_tokens: 4096, temperature: 0.2 };
    if (tools.length > 0) { payload['tools'] = tools; payload['tool_choice'] = 'auto'; }
    const body = JSON.stringify(payload);
    const headers: Record<string, string> = {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'Content-Length': String(Buffer.byteLength(body)),
    };
    return request<OAIResponse>(vxConfig, headers, body);
  }

  if (provider === 'bedrock') {
    // endpoint = region, e.g. "us-east-1"
    // apiKey = "accessKeyId::secretAccessKey" or "accessKeyId::secretAccessKey::sessionToken"
    const region = endpoint || 'us-east-1';
    const parts = apiKey.split('::');
    const accessKeyId = parts[0] ?? '';
    const secretKey = parts[1] ?? '';
    const sessionToken = parts[2];
    if (!accessKeyId || !secretKey) {
      return Promise.reject(new Error('Bedrock API key must be formatted as "accessKeyId::secretAccessKey".'));
    }
    return callBedrock(accessKeyId, secretKey, sessionToken, model, messages, tools, region);
  }

  return Promise.reject(new Error(`Unknown dynamic provider: "${provider}".`));
}

// ── AWS Bedrock (Converse API + Sigv4) ────────────────────────────────────────

interface BedrockMessage {
  role: 'user' | 'assistant';
  content: Array<{ text: string } | { toolUse: { toolUseId: string; name: string; input: unknown } } | { toolResult: { toolUseId: string; content: Array<{ text: string }> } }>;
}
interface BedrockResponse {
  output?: { message?: { role?: string; content?: Array<{ text?: string; toolUse?: { toolUseId: string; name: string; input: unknown } }> } };
  stopReason?: string;
}

function callBedrock(
  accessKeyId: string,
  secretKey: string,
  sessionToken: string | undefined,
  model: string,
  oaiMessages: OAIMessage[],
  tools: OAIToolDef[],
  region: string
): Promise<OAIResponse> {
  const host = `bedrock-runtime.${region}.amazonaws.com`;
  const path = `/model/${encodeURIComponent(model)}/converse`;

  // Convert OpenAI messages → Bedrock Converse format
  let systemText = '';
  const bedrockMessages: BedrockMessage[] = [];
  for (let i = 0; i < oaiMessages.length; i++) {
    const msg = oaiMessages[i];
    if (msg.role === 'system') { systemText += (systemText ? '\n' : '') + (msg.content ?? ''); continue; }
    if (msg.role === 'user') {
      bedrockMessages.push({ role: 'user', content: [{ text: msg.content ?? '' }] });
      continue;
    }
    if (msg.role === 'assistant') {
      const content: BedrockMessage['content'] = [];
      if (msg.content) content.push({ text: msg.content });
      for (const tc of msg.tool_calls ?? []) {
        let input: unknown = {};
        try { input = JSON.parse(tc.function.arguments); } catch { /* empty */ }
        content.push({ toolUse: { toolUseId: tc.id, name: tc.function.name, input } });
      }
      bedrockMessages.push({ role: 'assistant', content });
      continue;
    }
    if (msg.role === 'tool') {
      // Collect consecutive tool results into one user message
      const results: BedrockMessage['content'] = [];
      while (i < oaiMessages.length && oaiMessages[i].role === 'tool') {
        results.push({ toolResult: { toolUseId: oaiMessages[i].tool_call_id ?? '', content: [{ text: oaiMessages[i].content ?? '' }] } });
        i++;
      }
      i--;
      bedrockMessages.push({ role: 'user', content: results });
    }
  }

  const payload: Record<string, unknown> = {
    messages: bedrockMessages,
    inferenceConfig: { maxTokens: 4096, temperature: 0.2 },
  };
  if (systemText) payload['system'] = [{ text: systemText }];
  if (tools.length > 0) {
    payload['toolConfig'] = {
      tools: tools.map((t) => ({
        toolSpec: {
          name: t.function.name,
          description: t.function.description,
          inputSchema: { json: t.function.parameters },
        },
      })),
    };
  }

  const body = JSON.stringify(payload);
  const sigHeaders = signAwsSigv4('POST', host, path, body, region, 'bedrock', accessKeyId, secretKey, sessionToken);
  const bdConfig: ProviderConfig = { protocol: 'https', host, path, format: 'openai', requiresApiKey: true };

  return request<BedrockResponse>(bdConfig, sigHeaders, body).then((res) => {
    const msg = res.output?.message;
    if (!msg) return { choices: [{ message: { role: 'assistant', content: '' }, finish_reason: 'stop' }] };
    const content = msg.content ?? [];
    const text = content.filter((c): c is { text: string } => 'text' in c).map((c) => c.text).join('');
    const toolUses = content.filter((c): c is { toolUse: { toolUseId: string; name: string; input: unknown } } => 'toolUse' in c);
    if (toolUses.length > 0) {
      return {
        choices: [{
          message: {
            role: 'assistant', content: text || null,
            tool_calls: toolUses.map((tu) => ({
              id: tu.toolUse.toolUseId,
              type: 'function' as const,
              function: { name: tu.toolUse.name, arguments: JSON.stringify(tu.toolUse.input) },
            })),
          },
          finish_reason: 'tool_calls',
        }],
      };
    }
    return { choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }] };
  });
}

// ── AWS Signature Version 4 ───────────────────────────────────────────────────

function signAwsSigv4(
  method: string,
  host: string,
  path: string,
  body: string,
  region: string,
  service: string,
  accessKeyId: string,
  secretKey: string,
  sessionToken?: string
): Record<string, string> {
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]/g, '').replace(/\.\d{3}/, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = crypto.createHash('sha256').update(body).digest('hex');

  const canonicalHeaders = `content-type:application/json\nhost:${host}\nx-amz-date:${amzDate}\n` +
    (sessionToken ? `x-amz-security-token:${sessionToken}\n` : '');
  const signedHeaders = 'content-type;host;x-amz-date' + (sessionToken ? ';x-amz-security-token' : '');

  const canonicalRequest = [method, path, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope,
    crypto.createHash('sha256').update(canonicalRequest).digest('hex')].join('\n');

  const kDate = crypto.createHmac('sha256', 'AWS4' + secretKey).update(dateStamp).digest();
  const kRegion = crypto.createHmac('sha256', kDate).update(region).digest();
  const kService = crypto.createHmac('sha256', kRegion).update(service).digest();
  const kSigning = crypto.createHmac('sha256', kService).update('aws4_request').digest();
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Content-Length': String(Buffer.byteLength(body)),
    'x-amz-date': amzDate,
    'Authorization': `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
  if (sessionToken) headers['x-amz-security-token'] = sessionToken;
  return headers;
}

// ── OpenAI Responses API (codex and o-series reasoning models) ────────────────

function needsResponsesEndpoint(model: string): boolean {
  const m = model.toLowerCase();
  // codex models and o-series reasoning models (o1, o3, o4, ...) use /v1/responses
  return m.includes('codex') || /^o\d/.test(m) || m === 'computer-use-preview';
}

function isReasoningModel(model: string): boolean {
  // o-series reasoning models and codex models do not support the temperature parameter
  const m = model.toLowerCase();
  return /^o\d/.test(m) || m.includes('codex');
}

type ResponsesInputItem =
  | { role: 'user' | 'assistant'; content: string }
  | { type: 'function_call'; id: string; call_id: string; name: string; arguments: string }
  | { type: 'function_call_output'; call_id: string; output: string };

interface ResponsesOutputItem {
  type: string;
  // message
  role?: string;
  content?: Array<{ type: string; text: string }>;
  // function_call
  id?: string;
  call_id?: string;
  name?: string;
  arguments?: string;
}

interface ResponsesApiResponse {
  output?: ResponsesOutputItem[];
  status?: string;
  error?: { message?: string };
}

function callOpenAiResponses(
  apiKey: string,
  model: string,
  messages: OAIMessage[],
  tools: OAIToolDef[]
): Promise<OAIResponse> {
  let instructions = '';
  const inputItems: ResponsesInputItem[] = [];

  for (const msg of messages) {
    if (msg.role === 'system') {
      instructions += (instructions ? '\n' : '') + (msg.content ?? '');
      continue;
    }
    if (msg.role === 'user') {
      inputItems.push({ role: 'user', content: msg.content ?? '' });
      continue;
    }
    if (msg.role === 'assistant') {
      if (msg.content) {
        inputItems.push({ role: 'assistant', content: msg.content });
      }
      for (const tc of msg.tool_calls ?? []) {
        inputItems.push({
          type: 'function_call',
          id: tc.id,
          call_id: tc.id,
          name: tc.function.name,
          arguments: tc.function.arguments,
        });
      }
      continue;
    }
    if (msg.role === 'tool') {
      inputItems.push({
        type: 'function_call_output',
        call_id: msg.tool_call_id ?? '',
        output: msg.content ?? '',
      });
      continue;
    }
  }

  const payload: Record<string, unknown> = {
    model,
    input: inputItems,
  };
  if (instructions) payload['instructions'] = instructions;
  if (tools.length > 0) {
    payload['tools'] = tools.map((t) => ({
      type: 'function',
      name: t.function.name,
      description: t.function.description,
      parameters: t.function.parameters,
    }));
  }
  payload['max_output_tokens'] = 4096;

  const body = JSON.stringify(payload);
  const responsesConfig: ProviderConfig = {
    protocol: 'https',
    host: 'api.openai.com',
    path: '/v1/responses',
    format: 'openai',
    requiresApiKey: true,
  };
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
    'Content-Length': String(Buffer.byteLength(body)),
  };

  return request<ResponsesApiResponse>(responsesConfig, headers, body).then(
    normaliseResponsesApiResponse
  );
}

function normaliseResponsesApiResponse(res: ResponsesApiResponse): OAIResponse {
  const output = res.output ?? [];
  const textItems = output.filter((o) => o.type === 'message');
  const callItems = output.filter((o) => o.type === 'function_call');

  const text = textItems
    .flatMap((m) => m.content ?? [])
    .filter((c) => c.type === 'output_text')
    .map((c) => c.text)
    .join('');

  if (callItems.length > 0) {
    return {
      choices: [{
        message: {
          role: 'assistant',
          content: text || null,
          tool_calls: callItems.map((fc) => ({
            id: fc.call_id ?? fc.id ?? `call_${Date.now()}`,
            type: 'function' as const,
            function: { name: fc.name ?? '', arguments: fc.arguments ?? '{}' },
          })),
        },
        finish_reason: 'tool_calls',
      }],
    };
  }

  return {
    choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
  };
}

// ── OpenAI-compatible request (used by all except Anthropic) ──────────────────

function callOpenAiCompat(
  apiKey: string,
  model: string,
  messages: OAIMessage[],
  tools: OAIToolDef[],
  config: ProviderConfig
): Promise<OAIResponse> {
  // Newer OpenAI models use max_completion_tokens; other providers still use max_tokens.
  const isOpenAiNative = config.host === 'api.openai.com';
  const payload: Record<string, unknown> = {
    model,
    messages,
    ...(isOpenAiNative
      ? { max_completion_tokens: 4096 }
      : { max_tokens: 4096 }),
  };
  // OpenAI native models increasingly reject non-default temperature values;
  // only send temperature for non-OpenAI providers.
  if (!isOpenAiNative) {
    payload['temperature'] = 0.2;
  }
  if (tools.length > 0) {
    payload['tools'] = tools;
    payload['tool_choice'] = 'auto';
  }

  const body = JSON.stringify(payload);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Content-Length': String(Buffer.byteLength(body)),
  };
  if (apiKey) {
    headers['Authorization'] = `Bearer ${apiKey}`;
  }
  // OpenRouter attribution headers (required for free-tier models)
  if (config.host === 'openrouter.ai') {
    headers['HTTP-Referer'] = 'https://github.com/valtech/1qlik-qa-vs';
    headers['X-Title'] = '1qlik';
  }

  return request<OAIResponse>(config, headers, body);
}

// ── Anthropic Messages API ────────────────────────────────────────────────────

type AnthropicContent =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; tool_use_id: string; content: string };

interface AnthropicMessage {
  role: 'user' | 'assistant';
  content: string | AnthropicContent[];
}

interface AnthropicResponse {
  content?: AnthropicContent[];
  stop_reason?: 'end_turn' | 'tool_use' | 'max_tokens';
  error?: { message?: string };
}

function callAnthropic(
  apiKey: string,
  model: string,
  oaiMessages: OAIMessage[],
  tools: OAIToolDef[],
  config: ProviderConfig
): Promise<OAIResponse> {
  // Convert OpenAI messages → Anthropic format
  let systemPrompt = '';
  const anthropicMessages: AnthropicMessage[] = [];

  let i = 0;
  while (i < oaiMessages.length) {
    const msg = oaiMessages[i];

    if (msg.role === 'system') {
      systemPrompt += (systemPrompt ? '\n' : '') + (msg.content ?? '');
      i++;
      continue;
    }

    if (msg.role === 'user') {
      anthropicMessages.push({ role: 'user', content: msg.content ?? '' });
      i++;
      continue;
    }

    if (msg.role === 'assistant') {
      if (msg.tool_calls && msg.tool_calls.length > 0) {
        const content: AnthropicContent[] = [];
        if (msg.content) content.push({ type: 'text', text: msg.content });
        for (const tc of msg.tool_calls) {
          let input: Record<string, unknown> = {};
          try { input = JSON.parse(tc.function.arguments) as Record<string, unknown>; } catch { /* empty args */ }
          content.push({ type: 'tool_use', id: tc.id, name: tc.function.name, input });
        }
        anthropicMessages.push({ role: 'assistant', content });
      } else {
        anthropicMessages.push({ role: 'assistant', content: msg.content ?? '' });
      }
      i++;
      continue;
    }

    if (msg.role === 'tool') {
      // Group all consecutive tool-result messages into one Anthropic user message
      const results: AnthropicContent[] = [];
      while (i < oaiMessages.length && oaiMessages[i].role === 'tool') {
        results.push({
          type: 'tool_result',
          tool_use_id: oaiMessages[i].tool_call_id ?? '',
          content: oaiMessages[i].content ?? '',
        });
        i++;
      }
      anthropicMessages.push({ role: 'user', content: results });
      continue;
    }

    i++;
  }

  const requestPayload: Record<string, unknown> = {
    model,
    max_tokens: 4096,
    temperature: 0.2,
    messages: anthropicMessages,
  };
  if (systemPrompt) requestPayload['system'] = systemPrompt;
  if (tools.length > 0) {
    requestPayload['tools'] = tools.map((t) => ({
      name: t.function.name,
      description: t.function.description,
      input_schema: t.function.parameters,
    }));
  }

  const body = JSON.stringify(requestPayload);
  const headers: Record<string, string> = {
    'x-api-key': apiKey,
    'anthropic-version': '2023-06-01',
    'Content-Type': 'application/json',
    'Content-Length': String(Buffer.byteLength(body)),
  };

  return request<AnthropicResponse>(config, headers, body).then(normaliseAnthropicResponse);
}

function normaliseAnthropicResponse(res: AnthropicResponse): OAIResponse {
  const content = res.content ?? [];
  const text = content
    .filter((c): c is { type: 'text'; text: string } => c.type === 'text')
    .map((c) => c.text)
    .join('');
  const toolUses = content.filter(
    (c): c is { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> } => c.type === 'tool_use'
  );

  if (toolUses.length > 0) {
    return {
      choices: [
        {
          message: {
            role: 'assistant',
            content: text || null,
            tool_calls: toolUses.map((tu) => ({
              id: tu.id,
              type: 'function' as const,
              function: {
                name: tu.name,
                arguments: JSON.stringify(tu.input),
              },
            })),
          },
          finish_reason: 'tool_calls',
        },
      ],
    };
  }

  return {
    choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
  };
}

// ── HTTP helper ───────────────────────────────────────────────────────────────

/** Buffered (non-streaming) request. */
function request<T>(config: ProviderConfig, headers: Record<string, string>, body: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: config.host,
      port: config.port,
      path: config.path,
      method: 'POST' as const,
      headers,
    };

    const callback = (res: IncomingMessage) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let parsed: T;
        try {
          parsed = JSON.parse(raw) as T;
        } catch {
          reject(new Error(`Invalid JSON from provider (HTTP ${res.statusCode ?? '?'}): ${raw.slice(0, 300)}`));
          return;
        }
        const status = res.statusCode ?? 0;
        if (status < 200 || status >= 300) {
          const errMsg = (parsed as { error?: { message?: string } }).error?.message ?? `HTTP ${status}`;
          reject(new Error(errMsg));
          return;
        }
        resolve(parsed);
      });
      res.on('error', reject);
    };

    const req =
      config.protocol === 'http'
        ? http.request(options, callback)
        : https.request(options, callback);

    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

// ── SSE streaming ─────────────────────────────────────────────────────────────

/**
 * Stream an LLM response, calling onDelta for every text token received.
 * Returns the fully-assembled OAIResponse (including any tool calls) once done.
 * Falls back to a regular buffered call for models that don't support SSE
 * (e.g. the OpenAI /v1/responses endpoint).
 */
export function streamProvider(
  apiKey: string,
  modelId: string,
  messages: OAIMessage[],
  tools: OAIToolDef[],
  onDelta: (text: string) => void,
  signal?: AbortSignal,
  endpoint?: string
): Promise<OAIResponse> {
  const provider = providerFromModelId(modelId);
  const config = PROVIDERS[provider];

  if (!config) {
    return callProvider(apiKey, modelId, messages, tools, endpoint);
  }

  // Dynamic-endpoint providers (Azure, Vertex AI, Bedrock) — fall back to non-streaming
  if (config.dynamicEndpoint) {
    return callProvider(apiKey, modelId, messages, tools, endpoint);
  }

  const nativeModelId = config.keepFullModelId ? modelId : modelId.slice(provider.length + 1);

  // Responses-endpoint models don't support SSE streaming — fall back
  if (provider === 'openai' && needsResponsesEndpoint(nativeModelId)) {
    return callOpenAiResponses(apiKey, nativeModelId, messages, tools);
  }

  if (config.format === 'anthropic') {
    return streamAnthropic(apiKey, nativeModelId, messages, tools, config, onDelta, signal);
  }
  return streamOpenAiCompat(apiKey, nativeModelId, messages, tools, config, onDelta, signal);
}

// ── OpenAI SSE streaming ──────────────────────────────────────────────────────

interface OAIStreamDelta {
  content?: string;
  tool_calls?: Array<{
    index: number;
    id?: string;
    function?: { name?: string; arguments?: string };
  }>;
}

interface OAIStreamChunk {
  choices?: Array<{ delta?: OAIStreamDelta; finish_reason?: string | null }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
}

function streamOpenAiCompat(
  apiKey: string,
  model: string,
  messages: OAIMessage[],
  tools: OAIToolDef[],
  config: ProviderConfig,
  onDelta: (text: string) => void,
  signal?: AbortSignal
): Promise<OAIResponse> {
  const isOpenAiNative = config.host === 'api.openai.com';
  const payload: Record<string, unknown> = {
    model,
    messages,
    stream: true,
    stream_options: { include_usage: true },
    ...(isOpenAiNative ? { max_completion_tokens: 4096 } : { max_tokens: 4096 }),
  };
  if (!isOpenAiNative) payload['temperature'] = 0.2;
  if (tools.length > 0) { payload['tools'] = tools; payload['tool_choice'] = 'auto'; }

  const body = JSON.stringify(payload);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Content-Length': String(Buffer.byteLength(body)),
  };
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
  if (config.host === 'openrouter.ai') {
    headers['HTTP-Referer'] = 'https://github.com/valtech/1qlik-qa-vs';
    headers['X-Title'] = '1qlik';
  }

  return new Promise<OAIResponse>((resolve, reject) => {
    // Accumulate streaming state
    let textContent = '';
    const toolCallMap = new Map<number, { id: string; name: string; arguments: string }>();
    let finishReason = 'stop';
    let streamUsage: OAIResponse['usage'] | undefined;

    requestSse(config, headers, body, (line) => {
      if (!line.startsWith('data: ')) return;
      const payload = line.slice(6).trim();
      if (payload === '[DONE]') return;
      let chunk: OAIStreamChunk;
      try { chunk = JSON.parse(payload) as OAIStreamChunk; } catch { return; }
      if (chunk.usage) streamUsage = chunk.usage;
      const choice = chunk.choices?.[0];
      if (!choice) return;
      if (choice.finish_reason) finishReason = choice.finish_reason;
      const delta = choice.delta;
      if (!delta) return;
      if (delta.content) {
        textContent += delta.content;
        onDelta(delta.content);
      }
      if (delta.tool_calls) {
        for (const tc of delta.tool_calls) {
          const idx = tc.index;
          if (!toolCallMap.has(idx)) {
            toolCallMap.set(idx, { id: '', name: '', arguments: '' });
          }
          const entry = toolCallMap.get(idx)!;
          if (tc.id) entry.id = tc.id;
          if (tc.function?.name) entry.name += tc.function.name;
          if (tc.function?.arguments) entry.arguments += tc.function.arguments;
        }
      }
    }, signal)
      .then(() => {
        const toolCalls = [...toolCallMap.values()].map((tc, i) => ({
          id: tc.id || `call_${i}`,
          type: 'function' as const,
          function: { name: tc.name, arguments: tc.arguments },
        }));
        if (toolCalls.length > 0) {
          resolve({
            choices: [{
              message: { role: 'assistant', content: textContent || null, tool_calls: toolCalls },
              finish_reason: 'tool_calls',
            }],
            usage: streamUsage,
          });
        } else {
          resolve({
            choices: [{ message: { role: 'assistant', content: textContent }, finish_reason: finishReason }],
            usage: streamUsage,
          });
        }
      })
      .catch(reject);
  });
}

// ── Anthropic SSE streaming ───────────────────────────────────────────────────

interface AnthropicStreamEvent {
  type: string;
  index?: number;
  delta?: { type: string; text?: string; partial_json?: string; stop_reason?: string };
  content_block?: { type: string; id?: string; name?: string };
  message?: { usage?: { input_tokens?: number; output_tokens?: number } };
  usage?: { input_tokens?: number; output_tokens?: number };
}

function streamAnthropic(
  apiKey: string,
  model: string,
  oaiMessages: OAIMessage[],
  tools: OAIToolDef[],
  config: ProviderConfig,
  onDelta: (text: string) => void,
  signal?: AbortSignal
): Promise<OAIResponse> {
  // Build Anthropic request — same as callAnthropic but with stream:true
  let systemPrompt = '';
  const anthropicMessages: AnthropicMessage[] = [];
  let i = 0;
  while (i < oaiMessages.length) {
    const msg = oaiMessages[i];
    if (msg.role === 'system') { systemPrompt += (systemPrompt ? '\n' : '') + (msg.content ?? ''); i++; continue; }
    if (msg.role === 'user') { anthropicMessages.push({ role: 'user', content: msg.content ?? '' }); i++; continue; }
    if (msg.role === 'assistant') {
      if (msg.tool_calls?.length) {
        const content: AnthropicContent[] = [];
        if (msg.content) content.push({ type: 'text', text: msg.content });
        for (const tc of msg.tool_calls) {
          let input: Record<string, unknown> = {};
          try { input = JSON.parse(tc.function.arguments) as Record<string, unknown>; } catch { /* */ }
          content.push({ type: 'tool_use', id: tc.id, name: tc.function.name, input });
        }
        anthropicMessages.push({ role: 'assistant', content });
      } else {
        anthropicMessages.push({ role: 'assistant', content: msg.content ?? '' });
      }
      i++; continue;
    }
    if (msg.role === 'tool') {
      const results: AnthropicContent[] = [];
      while (i < oaiMessages.length && oaiMessages[i].role === 'tool') {
        results.push({ type: 'tool_result', tool_use_id: oaiMessages[i].tool_call_id ?? '', content: oaiMessages[i].content ?? '' });
        i++;
      }
      anthropicMessages.push({ role: 'user', content: results }); continue;
    }
    i++;
  }

  const requestPayload: Record<string, unknown> = {
    model, max_tokens: 4096, temperature: 0.2, messages: anthropicMessages, stream: true,
  };
  if (systemPrompt) requestPayload['system'] = systemPrompt;
  if (tools.length > 0) {
    requestPayload['tools'] = tools.map((t) => ({
      name: t.function.name, description: t.function.description, input_schema: t.function.parameters,
    }));
  }

  const body = JSON.stringify(requestPayload);
  const headers: Record<string, string> = {
    'x-api-key': apiKey, 'anthropic-version': '2023-06-01',
    'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(body)),
  };

  return new Promise<OAIResponse>((resolve, reject) => {
    let textContent = '';
    // tool use accumulation: index → {id, name, input_json}
    const toolBlocks = new Map<number, { id: string; name: string; input: string }>();
    let stopReason = 'end_turn';
    let anthropicInputTokens = 0;
    let anthropicOutputTokens = 0;

    requestSse(config, headers, body, (line) => {
      if (!line.startsWith('data: ')) return;
      let event: AnthropicStreamEvent;
      try { event = JSON.parse(line.slice(6)) as AnthropicStreamEvent; } catch { return; }

      if (event.type === 'message_start' && event.message?.usage) {
        anthropicInputTokens = event.message.usage.input_tokens ?? 0;
        anthropicOutputTokens = event.message.usage.output_tokens ?? 0;
      }
      if (event.type === 'message_delta' && event.usage) {
        anthropicOutputTokens = event.usage.output_tokens ?? anthropicOutputTokens;
      }
      if (event.type === 'content_block_start' && event.content_block?.type === 'tool_use') {
        const idx = event.index ?? 0;
        toolBlocks.set(idx, { id: event.content_block.id ?? '', name: event.content_block.name ?? '', input: '' });
      }
      if (event.type === 'content_block_delta') {
        const idx = event.index ?? 0;
        if (event.delta?.type === 'text_delta' && event.delta.text) {
          textContent += event.delta.text;
          onDelta(event.delta.text);
        }
        if (event.delta?.type === 'input_json_delta' && event.delta.partial_json) {
          const block = toolBlocks.get(idx);
          if (block) block.input += event.delta.partial_json;
        }
      }
      if (event.type === 'message_delta' && event.delta?.stop_reason) {
        stopReason = event.delta.stop_reason;
      }
    }, signal)
      .then(() => {
        const oaiRes = normaliseAnthropicResponse({
          content: [
            ...(textContent ? [{ type: 'text' as const, text: textContent }] : []),
            ...[...toolBlocks.values()].map((b) => {
              let input: Record<string, unknown> = {};
              try { input = JSON.parse(b.input) as Record<string, unknown>; } catch { /* */ }
              return { type: 'tool_use' as const, id: b.id, name: b.name, input };
            }),
          ],
          stop_reason: stopReason as 'end_turn' | 'tool_use' | 'max_tokens',
        });
        if (anthropicInputTokens > 0 || anthropicOutputTokens > 0) {
          oaiRes.usage = { prompt_tokens: anthropicInputTokens, completion_tokens: anthropicOutputTokens };
        }
        resolve(oaiRes);
      })
      .catch(reject);
  });
}

// ── SSE line reader ───────────────────────────────────────────────────────────

function requestSse(
  config: ProviderConfig,
  headers: Record<string, string>,
  body: string,
  onLine: (line: string) => void,
  signal?: AbortSignal
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
      return;
    }

    const options = {
      hostname: config.host, port: config.port,
      path: config.path, method: 'POST' as const, headers,
    };

    const callback = (res: IncomingMessage) => {
      if (res.statusCode && (res.statusCode < 200 || res.statusCode >= 300)) {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          let errMsg = `HTTP ${res.statusCode ?? '?'}`;
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { error?: { message?: string } };
            if (parsed.error?.message) errMsg = parsed.error.message;
          } catch { /* */ }
          reject(new Error(errMsg));
        });
        return;
      }

      let buf = '';
      res.on('data', (chunk: Buffer) => {
        buf += chunk.toString('utf8');
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const line of lines) onLine(line);
      });
      res.on('end', () => {
        if (buf) onLine(buf);
        resolve();
      });
      res.on('error', reject);
    };

    const req = config.protocol === 'http'
      ? http.request(options, callback)
      : https.request(options, callback);

    if (signal) {
      signal.addEventListener('abort', () => {
        req.destroy();
        reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
      }, { once: true });
    }

    req.on('error', (err: Error) => {
      if (signal?.aborted) return; // already rejected above
      reject(err);
    });
    req.write(body);
    req.end();
  });
}
