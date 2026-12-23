/**
 * Strips sensitive connection/credential fields from imported third-party JSON
 * while preserving all unknown creative, prompt, sampling, and extension fields verbatim.
 */

const CONNECTION_KEYS = new Set([
  'apikey',
  'apitoken',
  'accesskey',
  'secretkey',
  'keysecret',
  'clientsecret',
  'password',
  'proxypassword',
  'reverseproxy',
  'proxyurl',
  'token',
  'accesstoken',
  'refreshtoken',
  'authtoken',
  'authkey',
  'bearertoken',
  'secret',
  'authorization',
  'proxyauthorization',
  'auth',
  'credentials',
  'cookie',
  'cookies',
  'headers',
  'customincludeheaders',
  'requestheaders',
  'customurl',
  'apiurl',
  'endpoint',
  'baseurl',
  'bearer',
  'apibase',
  'apibaseurl',
  'apihost',
  'serverurl',
  'serviceurl',
  'proxyhost',
  'openaiapikey',
  'authheader',
  'requestheader',
  'privatekey',
  'apikeys',
  'secretaccesskey',
  'openaiurl',
  'requesturl',
  'apiaddress',
]);

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isSensitiveConnectionKey(key: string): boolean {
  const norm = normalizeKey(key);
  if (CONNECTION_KEYS.has(norm) || CONNECTION_KEYS.has(norm.replace(/[0-9]/g, ''))) return true;
  // Tavern connection exports also use api_key_openai, apiKeyClaude,
  // api_key_custom, etc. Do not remove similarly named creative settings
  // such as token_budget, max_tokens or unrelated extension keys.
  if (
    /^(?:apikey|apitoken|accesstoken|authkey|bearertoken|refreshtoken|secretkey|clientsecret)(?:openai|openrouter|google|makersuite|gemini|claude|anthropic|mistral(?:ai)?|cohere|custom|azure(?:openai)?|deepseek|qwen|groq|xai|perplexity|zai|zhipu|novel(?:ai)?|horde|kobold(?:ai)?|ai21|aihubmix|vertexai|nanogpt|electronhub|chutes|pollinations|moonshot|siliconflow|volcengine|ollama|textgenerationwebui|togetherai|stability|replicate)$/.test(
      norm,
    )
  )
    return true;
  if (
    /^(?:api[_ .-]?key|access[_ .-]?token|client[_ .-]?secret|api[_ .-]?token)[_ .-]+[\w.-]+$/i.test(
      key.trim(),
    )
  )
    return true;
  return (
    norm.endsWith('apikey') ||
    norm.endsWith('password') ||
    norm.endsWith('secretkey') ||
    norm.endsWith('apitoken') ||
    norm.endsWith('accesstoken') ||
    norm.endsWith('authkey') ||
    norm.endsWith('bearertoken') ||
    norm.endsWith('clientsecret') ||
    norm.endsWith('refreshtoken') ||
    norm.endsWith('authtoken')
  );
}

export interface SanitizeResult<T> {
  value: T;
  strippedKeys: string[];
}

export function stripConnectionCredentials<T>(input: T): SanitizeResult<T> {
  const strippedKeys: string[] = [];

  function walk(node: unknown, pathPrefix: string): unknown {
    if (Array.isArray(node)) {
      return node.map((item, idx) => walk(item, `${pathPrefix}[${idx}]`));
    }
    if (node && typeof node === 'object') {
      const out: Record<string, unknown> = {};
      for (const [key, val] of Object.entries(node as Record<string, unknown>)) {
        const fullPath = pathPrefix ? `${pathPrefix}.${key}` : key;
        if (isSensitiveConnectionKey(key)) {
          strippedKeys.push(fullPath);
          continue;
        }
        // Chat Completion presets can encode the custom body as JSON *inside*
        // a string. Sanitize the original too, not just the request projection.
        let clean: unknown;
        if (normalizeKey(key) === 'customincludebody' && typeof val === 'string') {
          clean = val;
          try {
            const start = strippedKeys.length;
            const body = walk(JSON.parse(val), fullPath);
            if (strippedKeys.length !== start) clean = JSON.stringify(body);
          } catch {
            // Keep unsupported syntax unless it declares connection credentials.
            if (
              val.split(/[\r\n,{]/).some((line) => {
                const [name, ...value] = line.split(/[:=]/);
                return value.length > 0 && isSensitiveConnectionKey(name);
              })
            ) {
              strippedKeys.push(fullPath);
              continue;
            }
          }
        } else clean = walk(val, fullPath);
        // An own "__proto__" key is extension data, never a prototype setter.
        Object.defineProperty(out, key, {
          value: clean,
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
      return out;
    }
    return node;
  }

  return {
    value: walk(input, '') as T,
    strippedKeys,
  };
}
