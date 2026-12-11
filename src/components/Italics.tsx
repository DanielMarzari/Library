import { italicParts } from "@/lib/quotes";

/** Text with its *italics* shown. */
export function Italics({ children }: { children: string }) {
  return <>{italicParts(children).map((p, i) => (p.italic ? <em key={i}>{p.text}</em> : p.text))}</>;
}
