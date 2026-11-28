import type { Parser } from "../types";
import { docxParser } from "./docx";
import { textParser } from "./text";

/** Order matters: the first parser claiming the file wins, so the permissive
 *  text parser is last. */
const PARSERS: Parser[] = [docxParser, textParser];

export function parserFor(mimeType: string, fileName: string): Parser | null {
  return PARSERS.find((p) => p.supports(mimeType, fileName)) ?? null;
}

export const SUPPORTED_EXTENSIONS = [".docx", ".txt", ".md", ".markdown"] as const;

export function isSupportedUpload(mimeType: string, fileName: string): boolean {
  return parserFor(mimeType, fileName) !== null;
}
