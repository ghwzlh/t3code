import * as Schema from "effect/Schema";
import { randomUUID } from "../../lib/utils";
import { setLocalStorageItem, useLocalStorage } from "../../hooks/useLocalStorage";

const PetEntry = Schema.Struct({
  id: Schema.String,
  name: Schema.String.check(Schema.isMaxLength(80)),
  image: Schema.String.check(
    Schema.isMaxLength(700_000),
    Schema.isPattern(new RegExp("^data:image/png;base64,[A-Za-z0-9+/=]+$")),
  ),
  sprite: Schema.Boolean,
  scale: Schema.Number.check(Schema.isBetween({ minimum: 0.5, maximum: 2 })),
  pixel: Schema.Boolean,
});
export type PetEntry = typeof PetEntry.Type;
const decodePet = Schema.decodeSync(PetEntry);
const PetLibrary = Schema.Array(PetEntry).check(Schema.isMaxLength(10));
const STORAGE_KEY = "t3code:pets:library";
const MAX_IMAGE_BYTES = 8_000_000;

export async function readPetImageResponse(response: Response, name: string): Promise<File> {
  if (!response.ok || !response.body) throw new Error("Image unavailable");
  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > MAX_IMAGE_BYTES) throw new Error("Pet image is too large");
      chunks.push(new Uint8Array(chunk.value));
    }
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
  const type = /\.png$/i.test(name)
    ? "image/png"
    : /\.webp$/i.test(name)
      ? "image/webp"
      : "image/jpeg";
  return new File(chunks, name, { type });
}

export function usePetLibrary() {
  const [library] = useLocalStorage(STORAGE_KEY, [] as readonly PetEntry[], PetLibrary);
  const save = (next: readonly PetEntry[]) => {
    // Keep this device's library below the shared localStorage budget.
    if (next.reduce((size, pet) => size + pet.image.length, 0) > 3_000_000)
      throw new Error("Pet library is full");
    setLocalStorageItem(STORAGE_KEY, next, PetLibrary);
    window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEY }));
  };
  return [library, save] as const;
}

export async function importPetImage(file: File): Promise<PetEntry> {
  if (!["image/png", "image/webp", "image/jpeg"].includes(file.type) || file.size > MAX_IMAGE_BYTES)
    throw new Error("Unsupported pet image");
  const bitmap = await createImageBitmap(file);
  try {
    const sprite = bitmap.width === 1536 && bitmap.height === 2288;
    const canvas = document.createElement("canvas");
    const ratio = sprite ? 0.5 : Math.min(1, 256 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas unavailable");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return decodePet({
      id: randomUUID(),
      name: file.name.slice(0, 80),
      image: canvas.toDataURL("image/png"),
      sprite,
      scale: 1,
      pixel: sprite,
    });
  } finally {
    bitmap.close();
  }
}
