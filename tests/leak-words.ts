/** The leak list, shared with the static-build check (lib/perspectives/leak-words.ts). */
import { LEAK_WORDS } from "@/lib/perspectives/leak-words";

export const FORBIDDEN_WORDS: string[] = [...LEAK_WORDS];
