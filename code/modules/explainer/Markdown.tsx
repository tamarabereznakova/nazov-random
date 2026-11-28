import { parseMarkdown, type Inline } from "./parse-markdown";

/**
 * Renders the output of parseMarkdown as React elements. Text goes in as React
 * children, which React escapes, so model-written content cannot inject markup.
 * There is intentionally no dangerouslySetInnerHTML anywhere in this module.
 */
function InlineText({ inline }: { inline: Inline[] }) {
  return (
    <>
      {inline.map((part, i) => {
        switch (part.type) {
          case "bold":
            return <strong key={i}>{part.text}</strong>;
          case "italic":
            return <em key={i}>{part.text}</em>;
          case "code":
            return (
              <code
                key={i}
                className="rounded bg-neutral-100 px-1 py-0.5 text-[0.85em] dark:bg-neutral-800"
              >
                {part.text}
              </code>
            );
          default:
            return <span key={i}>{part.text}</span>;
        }
      })}
    </>
  );
}

export function Markdown({ source }: { source: string }) {
  const blocks = parseMarkdown(source);

  return (
    <div className="space-y-3 text-sm leading-relaxed text-neutral-700 dark:text-neutral-300">
      {blocks.map((block, i) => {
        if (block.type === "heading") {
          return (
            <h4 key={i} className="pt-1 font-medium text-neutral-900 dark:text-neutral-100">
              <InlineText inline={block.inline} />
            </h4>
          );
        }
        if (block.type === "list") {
          const List = block.ordered ? "ol" : "ul";
          return (
            <List
              key={i}
              className={
                block.ordered
                  ? "list-decimal space-y-1 pl-5"
                  : "list-disc space-y-1 pl-5"
              }
            >
              {block.items.map((item, j) => (
                <li key={j}>
                  <InlineText inline={item} />
                </li>
              ))}
            </List>
          );
        }
        return (
          <p key={i}>
            <InlineText inline={block.inline} />
          </p>
        );
      })}
    </div>
  );
}
