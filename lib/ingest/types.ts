/** Heading-aware intermediate representation every parser produces. */
export interface ParsedBlock {
  /** 0 = body paragraph, 1-6 = heading level. */
  level: number;
  text: string;
}

export interface ParsedDocument {
  blocks: ParsedBlock[];
  /** Parser-reported title, if the format carries one. */
  title?: string;
}

export interface Parser {
  key: string;
  supports(mimeType: string, fileName: string): boolean;
  parse(bytes: Buffer): Promise<ParsedDocument>;
}
