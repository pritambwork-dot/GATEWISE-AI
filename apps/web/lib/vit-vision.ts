/**
 * Google Vision Transformer (google/vit-base-patch16-224) Non-Blocking Visual Intelligence
 *
 * IMPORTANT:
 * - Official preprocessing: 224x224 RGB, rescale 1/255, normalize mean=[0.5,0.5,0.5], std=[0.5,0.5,0.5].
 * - Used ONLY for non-blocking scene/attribute classification (e.g. attire/obstruction/vehicle context).
 * - NEVER used for facial identity verification, matching, or authentication
 *   (dedicated SSD MobileNetV1 + Landmark68 + ResNet-34 128-D handles identity).
 */

export const VIT_MODEL_ID = 'google/vit-base-patch16-224';
export const VIT_INPUT_SIZE = 224;

export interface VitClassificationResult {
  ok: boolean;
  model: string;
  labels?: Array<{ label: string; score: number }>;
  latencyMs?: number;
  skipped?: boolean;
  reason?: string;
}

/**
 * Official google/vit-base-patch16-224 preprocessing:
 * Resizes to 224x224 RGB and computes normalized Float32Array (CHW) with mean=0.5, std=0.5.
 */
export async function preprocessForViT224(dataUrl: string): Promise<Float32Array | null> {
  if (typeof window === 'undefined' || !dataUrl.startsWith('data:image/')) return null;
  const img = await new Promise<HTMLImageElement | null>((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = dataUrl;
  });
  if (!img || !img.naturalWidth) return null;

  const canvas = document.createElement('canvas');
  canvas.width = VIT_INPUT_SIZE;
  canvas.height = VIT_INPUT_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.drawImage(img, 0, 0, VIT_INPUT_SIZE, VIT_INPUT_SIZE);
  const { data } = ctx.getImageData(0, 0, VIT_INPUT_SIZE, VIT_INPUT_SIZE);
  const tensor = new Float32Array(3 * VIT_INPUT_SIZE * VIT_INPUT_SIZE);
  const planeSize = VIT_INPUT_SIZE * VIT_INPUT_SIZE;

  for (let i = 0; i < planeSize; i++) {
    const r = (data[i * 4] / 255 - 0.5) / 0.5;
    const g = (data[i * 4 + 1] / 255 - 0.5) / 0.5;
    const b = (data[i * 4 + 2] / 255 - 0.5) / 0.5;
    tensor[i] = r;
    tensor[planeSize + i] = g;
    tensor[2 * planeSize + i] = b;
  }
  return tensor;
}

/**
 * Non-blocking ViT inference call.
 * Runs only if NEXT_PUBLIC_VIT_INFERENCE_URL is configured; fails gracefully within 3000ms
 * and never blocks registration or scanning.
 */
export async function classifySceneWithViTNonBlocking(
  dataUrl: string,
): Promise<VitClassificationResult> {
  const endpoint = process.env.NEXT_PUBLIC_VIT_INFERENCE_URL;
  if (!endpoint) {
    return {
      ok: false,
      model: VIT_MODEL_ID,
      skipped: true,
      reason: 'NEXT_PUBLIC_VIT_INFERENCE_URL not configured (non-blocking skip).',
    };
  }

  const t0 = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: VIT_MODEL_ID, image: dataUrl }),
      signal: controller.signal,
    });
    if (!res.ok) {
      return { ok: false, model: VIT_MODEL_ID, reason: `HTTP ${res.status}` };
    }
    const json = await res.json();
    return {
      ok: true,
      model: VIT_MODEL_ID,
      labels: Array.isArray(json.labels) ? json.labels : [],
      latencyMs: Math.round(performance.now() - t0),
    };
  } catch (err: any) {
    return {
      ok: false,
      model: VIT_MODEL_ID,
      reason: err?.name === 'AbortError' ? 'Timeout (3000ms)' : err?.message || 'Inference error',
    };
  } finally {
    clearTimeout(timer);
  }
}
