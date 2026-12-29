// SPDX-License-Identifier: AGPL-3.0-only
// Pinned to the importer's verified filenames. No URL, model or graph from a query string.
export const files = {
  moss: [
    "f601c1e1161915fb3fea003da0c1782e374dd960fbb3978bc0e4e3fa1f2d8e6f",
    "4cc6a1543ad2061806da46f35f90cadb4801dcba246c44782cf42ec0feb6407c",
    "d8d52ba036475f5fb07c8b435e176d3d97ebfa82f0d1a1c317f9cc1e25bd013b",
  ],
  qwen: [
    "cb74113cb03faecd79611b01fd7fd642f0aa60d6f0b95086abee214d75eaa57d",
    "7754425e55e7bea2bfde4dde59a4cc236cb44e5ee9c215ea66ef8d47012824eb",
    "bb21f7473051e1ac368515dd3f2e15cd44d7a11748ee8823e1ddca3e4876b7c9",
  ],
  sdxl: ["31e35c80fc4829d14f90153f4c74cd59c90b779f6afe05a74cd6120b893f7e5b"],
  krea: [
    "8e4eeda70dd5037ab1ba2bef6b417f9f901e26093117cf397f741fc1fdaaf3f1",
    "54bd5144df0bbc25dd6ccadfcb826b521445a1b06ae5a42570bdd2974ca87094",
    "a70580f0213e67967ee9c95f05bb400e8fb08307e017a924bf3441223e023d1f",
  ],
  kroma: [
    "3cfb5bc847c804ea8e8f894677f7e16ebe4c9ff0f978896cc5e7eb1e64fc7d82",
    "54bd5144df0bbc25dd6ccadfcb826b521445a1b06ae5a42570bdd2974ca87094",
    "a70580f0213e67967ee9c95f05bb400e8fb08307e017a924bf3441223e023d1f",
  ],
};
export const titles = {
  moss: "MOSS-Image Base",
  qwen: "Qwen Image 2.1",
  sdxl: "SDXL Base 1.0",
  krea: "Krea 2 Turbo",
  kroma: "Kroma 0.3.1 Turbo",
};
const filename = (hash) => "lukas/" + hash + ".safetensors";
export function installed(key, lists) {
  const loaders =
    key === "sdxl" ? ["ckpt_name"] : ["unet_name", "clip_name", "vae_name"];
  return (
    Object.hasOwn(files, key) &&
    files[key].every((v, i) => lists[loaders[i]]?.includes(filename(v)))
  );
}
const sizes = {
  portrait: [720, 1280],
  photo: [896, 1120],
  square: [1024, 1024],
  wide: [1280, 720],
};
export function settings(key, format, quality) {
  if (!Object.hasOwn(sizes, format) || !Object.hasOwn(files, key))
    throw Error("Ungültige Auswahl.");
  const q = ["draft", "normal", "fine"].indexOf(quality);
  if (q < 0) throw Error("Qualität wählen.");
  const turbo = ["krea", "kroma"].includes(key);
  const [width, height] = sizes[format].map(
    (v) => Math.round((v * [0.75, 1, 1.125][q]) / 16) * 16,
  );
  const steps = (turbo ? [6, 8, 10] : [16, 25, 32])[q];
  return { width, height, steps, turbo };
}
export function workflow(
  { key, format, quality, prompt, negative = "", seed, change = 0.65 },
  uploads = [],
) {
  const { width, height, steps, turbo } = settings(key, format, quality);
  const moss = key === "moss",
    qwen = key === "qwen",
    sd = key === "sdxl";
  if (
    !Number.isSafeInteger(seed) ||
    seed < 0 ||
    seed > 999999999999 ||
    !prompt.trim() ||
    prompt.length > 4000 ||
    negative.length > 1500 ||
    ![0.35, 0.65, 0.85].includes(change)
  )
    throw Error("Bitte Bildtext und Einstellungen prüfen.");
  if (
    uploads.length > (qwen ? 3 : 1) ||
    uploads.some((v) => !/^lukas-[a-f0-9-]{36}\.png$/.test(v))
  )
    throw Error("Referenzbild prüfen.");
  const [model, encoder, decoder] = files[key].map(filename);
  const graph = {};
  function add(id, class_type, inputs) {
    graph[id] = { class_type, inputs };
    return [String(id), 0];
  }
  const net = sd
    ? add(1, "CheckpointLoaderSimple", { ckpt_name: model })
    : add(1, "UNETLoader", { unet_name: model, weight_dtype: "default" });
  const clip = sd
    ? ["1", 1]
    : add(2, "CLIPLoader", {
        clip_name: encoder,
        type: moss ? "moss_image" : qwen ? "qwen_image" : "krea2",
      });
  const vae = sd ? ["1", 2] : add(3, "VAELoader", { vae_name: decoder });
  const refs = uploads.map((image, i) => add(10 + i, "LoadImage", { image }));
  let pos, neg;
  if (qwen) {
    const inputs = {
      clip,
      prompt,
      negative_prompt: negative,
      resolution: 1024,
      vae,
    };
    refs.forEach((v, i) => (inputs["images.image_" + (i + 1)] = v));
    pos = add(4, "TextEncodeQwenImage21", inputs);
    neg = ["4", 1];
  } else {
    pos = add(4, "CLIPTextEncode", { clip, text: prompt });
    neg = turbo
      ? add(5, "ConditioningZeroOut", { conditioning: pos })
      : add(5, "CLIPTextEncode", { clip, text: negative });
  }
  const img2img = refs.length > 0 && !qwen;
  const latent = img2img
    ? add(6, "VAEEncode", { pixels: refs[0], vae })
    : add(6, moss ? "EmptyFlux2LatentImage" : "EmptyLatentImage", {
        width,
        height,
        batch_size: 1,
      });
  const samples = add(7, "KSampler", {
    model: net,
    positive: pos,
    negative: neg,
    latent_image: latent,
    seed,
    steps,
    cfg: sd ? 6 : moss ? 2.5 : 1,
    sampler_name: moss ? "er_sde" : "euler",
    scheduler: sd ? "normal" : "simple",
    denoise: img2img ? change : 1,
  });
  const images = add(8, "VAEDecode", { samples, vae });
  add(9, "SaveImage", { images, filename_prefix: "LUKAS_" + key });
  return graph;
}
