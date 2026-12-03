export async function generateWithOllama({
  model,
  prompt,
  temperature = 0.7,
  topP = 0.9,
  seed = undefined,
  numPredict = 128,
  baseUrl = process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434',
  timeoutMs = 90000,
}) {
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const options = {
    temperature,
    top_p: topP,
    num_predict: numPredict,
  };
  if (seed !== undefined && seed !== null) {
    options.seed = Number(seed);
  }

  try {
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        stream: false,
        messages: [
          {
            role: 'system',
            content:
              'You solve constrained shopping cart tasks. Reply ONLY with a single JSON array of item IDs, with zero extra text.',
          },
          { role: 'user', content: prompt },
        ],
        options,
      }),
    });

    const latency_ms = Date.now() - startedAt;
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        raw_output: null,
        model_error: {
          code: `HTTP_${res.status}`,
          message: errText.slice(0, 300) || `Ollama HTTP ${res.status}`,
        },
        latency_ms,
        ollama_meta: null,
      };
    }

    const data = await res.json();
    const raw_output = data?.message?.content ?? '';
    return {
      raw_output,
      model_error: null,
      latency_ms,
      ollama_meta: {
        model: data.model || model,
        prompt_eval_count: data.prompt_eval_count ?? null,
        eval_count: data.eval_count ?? null,
        total_duration_ns: data.total_duration ?? null,
      },
    };
  } catch (err) {
    const latency_ms = Date.now() - startedAt;
    return {
      raw_output: null,
      model_error: {
        code: err.name === 'AbortError' ? 'MODEL_TIMEOUT' : 'MODEL_CONNECTION_ERROR',
        message: err.message || String(err),
      },
      latency_ms,
      ollama_meta: null,
    };
  } finally {
    clearTimeout(timer);
  }
}
