import codex from "../../assets/desktop-pets/codex.webp";
import claude from "../../assets/desktop-pets/claude.webp";
import gemini from "../../assets/desktop-pets/gemini.webp";
import whale from "../../assets/desktop-pets/whale.webp";
import type { PetEntry } from "./petLibrary";

export type PetDefinition = {
  id: string;
  name: string;
  image: string;
  sprite: boolean;
  scale: number;
  pixel: boolean;
  sink: number;
  origin: number;
};

export const bundledPets = [
  {
    id: "codex",
    name: "Codex",
    image: codex,
    sprite: true,
    scale: 1.1,
    pixel: true,
    sink: 0.075,
    origin: 95,
  },
  {
    id: "claude",
    name: "Clawd",
    image: claude,
    sprite: true,
    scale: 1.125,
    pixel: true,
    sink: 0.114,
    origin: 92,
  },
  {
    id: "gemini",
    name: "Moffy",
    image: gemini,
    sprite: true,
    scale: 1,
    pixel: false,
    sink: 0.105,
    origin: 93,
  },
  {
    id: "whale",
    name: "Dafeiyu",
    image: whale,
    sprite: true,
    scale: 0.95,
    pixel: false,
    sink: 0.066,
    origin: 97,
  },
] as const satisfies readonly PetDefinition[];

export function providerPet(driver: string | undefined) {
  if (driver === "codex") return "codex";
  if (driver === "claudeAgent" || driver === "claude") return "claude";
  if (driver === "antigravity" || driver === "gemini") return "gemini";
  return "whale";
}

export function resolvePet(id: string, library: readonly PetEntry[]): PetDefinition {
  const entry = library.find((pet) => pet.id === id);
  if (entry) return { ...entry, sink: 0.075, origin: 95 };
  const legacy = id === "robot" ? "codex" : id === "bird" ? "gemini" : id === "cat" ? "claude" : id;
  return bundledPets.find((pet) => pet.id === legacy) ?? bundledPets[3];
}
