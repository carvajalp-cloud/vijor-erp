export function JsonLd({ data }: { data: Record<string, unknown> }) {
  // JSON.stringify output is safe to embed: "<" is escaped so a stray </script> in content cannot break out.
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: json }} />;
}
